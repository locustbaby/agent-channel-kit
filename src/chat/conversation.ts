import type { ChannelSendOptions, SentMessage } from "../channel.js";
import type { ChannelContent } from "../content.js";
import type { ChannelMessage } from "../message.js";
import { ReplyStream, type ReplyStreamOptions } from "./reply-stream.js";

/** Minimal channel surface needed by a conversation handle. */
export interface ConversationChannel {
  send(target: string, content: ChannelContent, options?: ChannelSendOptions): Promise<SentMessage>;
  update(messageId: string, content: ChannelContent): Promise<void>;
}

/** Address of one conversation (or one thread inside it). */
export interface ConversationRef {
  readonly channelId: string;
  readonly conversationId: string;
  readonly threadId?: string;
}

export function conversationRefFromMessage(message: ChannelMessage): ConversationRef {
  return {
    channelId: message.channelId,
    conversationId: message.conversationId,
    ...(message.threadId === undefined ? {} : { threadId: message.threadId }),
  };
}

/**
 * An addressable, long-lived duplex endpoint. It does not own an agent, queue,
 * or turn: callers may send from any context and keep receiving new messages.
 */
export class ConversationHandle {
  readonly #channel: ConversationChannel;
  readonly channelId: string;
  readonly conversationId: string;
  readonly threadId: string | undefined;

  constructor(channel: ConversationChannel, ref: ConversationRef) {
    this.#channel = channel;
    this.channelId = ref.channelId;
    this.conversationId = ref.conversationId;
    this.threadId = ref.threadId;
  }

  get key(): string {
    return JSON.stringify([this.channelId, this.conversationId, this.threadId ?? null]);
  }

  send(content: ChannelContent, options?: ChannelSendOptions): Promise<SentMessage> {
    return this.#channel.send(this.conversationId, content, options);
  }

  /** Reply to a message, keeping its thread semantics by default. */
  reply(message: ChannelMessage, content: ChannelContent, options?: ChannelSendOptions): Promise<SentMessage> {
    if (message.channelId !== this.channelId || message.conversationId !== this.conversationId) {
      throw new TypeError("The message does not belong to this conversation");
    }
    const defaults: ChannelSendOptions = {
      replyTo: message.id,
      ...(message.threadId === undefined ? {} : { replyInThread: true }),
    };
    return this.#channel.send(this.conversationId, content, { ...defaults, ...options });
  }

  update(messageId: string, content: ChannelContent): Promise<void> {
    return this.#channel.update(messageId, content);
  }

  /** Create a live reply stream bound to this conversation. */
  stream(options: Omit<ReplyStreamOptions, "channel" | "conversationId"> = {}): ReplyStream {
    return new ReplyStream({ ...options, channel: this.#channel, conversationId: this.conversationId });
  }
}
