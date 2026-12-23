import type { ChannelSendOptions, SentMessage } from "../channel.js";
import type { ChannelBlock, ChannelContent } from "../content.js";
import { markdownToBlocks } from "../markdown.js";

/** The subset of a Channel needed to deliver and update one streamed reply. */
export interface ReplyChannel {
  send(target: string, content: ChannelContent, options?: ChannelSendOptions): Promise<SentMessage>;
  update(messageId: string, content: ChannelContent): Promise<void>;
}

export interface ReplyStreamOptions {
  readonly channel: ReplyChannel;
  readonly conversationId: string;
  readonly replyTo?: string;
  readonly replyInThread?: boolean;
  readonly initialText?: string;
  /** The most text to keep in one card; longer replies are sent separately at finish. */
  readonly textLimit?: number;
  readonly overflowNotice?: string;
  readonly throttleMs?: number;
  readonly formatBlocks?: (markdown: string) => readonly ChannelBlock[];
  readonly onFormatError?: (error: unknown) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One live message that can be updated as an agent produces text and finalized
 * with rich blocks. It owns the initial send, per-update throttling, preview
 * limiting and the final Markdown-to-blocks fallback.
 */
export class ReplyStream {
  readonly #channel: ReplyChannel;
  readonly #conversationId: string;
  readonly #sendOptions: ChannelSendOptions;
  readonly #initialText: string;
  readonly #textLimit: number;
  readonly #overflowNotice: string;
  readonly #throttleMs: number;
  readonly #formatBlocks: (markdown: string) => readonly ChannelBlock[];
  readonly #onFormatError: ((error: unknown) => void) | undefined;
  #messageId: string | undefined;
  #displayed: string | undefined;

  constructor(options: ReplyStreamOptions) {
    this.#channel = options.channel;
    this.#conversationId = options.conversationId;
    this.#initialText = options.initialText ?? "…";
    this.#textLimit = options.textLimit ?? Number.POSITIVE_INFINITY;
    this.#overflowNotice = options.overflowNotice ?? "\n\n…";
    this.#throttleMs = options.throttleMs ?? 0;
    this.#formatBlocks = options.formatBlocks ?? markdownToBlocks;
    this.#onFormatError = options.onFormatError;
    this.#sendOptions = {
      ...(options.replyTo === undefined ? {} : { replyTo: options.replyTo }),
      ...(options.replyInThread === undefined ? {} : { replyInThread: options.replyInThread }),
    };
  }

  get messageId(): string | undefined {
    return this.#messageId;
  }

  get started(): boolean {
    return this.#messageId !== undefined;
  }

  #id(): string {
    if (this.#messageId === undefined) throw new Error("ReplyStream has not been started");
    return this.#messageId;
  }

  #preview(text: string): string {
    if (text.length <= this.#textLimit) return text;
    return text.slice(0, this.#textLimit) + this.#overflowNotice;
  }

  /** Send the initial streaming message and remember its id. */
  async start(initialText: string = this.#initialText): Promise<SentMessage> {
    if (this.#messageId !== undefined) throw new Error("ReplyStream has already been started");
    const result = await this.#channel.send(
      this.#conversationId,
      { blocks: [{ type: "markdown", text: initialText }] },
      this.#sendOptions,
    );
    this.#messageId = result.messageId;
    this.#displayed = this.#preview(initialText);
    return result;
  }

  /**
   * Update the card with the latest complete snapshot. Returns false when the
   * preview is unchanged. Throttling happens after a successful update.
   */
  async update(text: string): Promise<boolean> {
    const messageId = this.#id();
    const preview = this.#preview(text);
    if (preview === this.#displayed) return false;
    await this.#channel.update(messageId, { markdown: preview });
    this.#displayed = preview;
    if (this.#throttleMs > 0) await sleep(this.#throttleMs);
    return true;
  }

  /**
   * Finalize the reply. Short replies become rich blocks (table, code, ...);
   * long replies are delivered as one complete Markdown message.
   */
  async finish(finalText: string): Promise<void> {
    const messageId = this.#id();
    if (finalText.length > this.#textLimit) {
      await this.#channel.send(this.#conversationId, { markdown: finalText }, this.#sendOptions);
      return;
    }
    try {
      await this.#channel.update(messageId, { blocks: this.#formatBlocks(finalText) });
    } catch (error: unknown) {
      this.#onFormatError?.(error);
      await this.#channel.update(messageId, { markdown: finalText });
    }
    this.#displayed = finalText;
  }

  /** Send a complete fallback reply when the live card cannot be delivered. */
  async fallback(text: string): Promise<SentMessage> {
    return this.#channel.send(this.#conversationId, { markdown: text }, this.#sendOptions);
  }
}
