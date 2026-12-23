import type { AnyChannel } from "./channel.js";
import type { ChannelMessage } from "./message.js";
import { ChannelEventSource } from "./event-source.js";
import { MessageFeed, type ChannelMessageFeed } from "./feed.js";
import {
  ConversationHandle,
  conversationRefFromMessage,
  type ConversationChannel,
  type ConversationRef,
} from "./chat/conversation.js";

export interface ChannelPluginOptions {
  readonly channels: readonly AnyChannel[];
}

/**
 * Single entry point for one or more channels.
 *
 * It owns lifecycle ordering and multiplexes normalized channel events. Future
 * releases can add routing, persistence, approvals and agent adapters on top
 * without changing the Channel/provider contract.
 */
export class ChannelPlugin extends ChannelEventSource {
  readonly channels: readonly AnyChannel[];
  #started = false;
  #starting: Promise<void> | undefined;

  constructor(options: ChannelPluginOptions) {
    super();
    if (options.channels.length === 0) {
      throw new TypeError("ChannelPlugin requires at least one channel");
    }
    const ids = new Set<string>();
    for (const channel of options.channels) {
      if (ids.has(channel.id)) {
        throw new TypeError(`Duplicate channel id: ${channel.id}`);
      }
      ids.add(channel.id);
    }
    this.channels = Object.freeze([...options.channels]);
    for (const channel of this.channels) {
      channel.on("message", (message) => this.emit("message", message));
      channel.on("action", (event) => this.emit("action", event));
      channel.on("reaction", (event) => this.emit("reaction", event));
      channel.on("joined", (event) => this.emit("joined", event));
      channel.on("rejected", (event) => this.emit("rejected", event));
      channel.on("error", (error) => this.emit("error", error));
      channel.on("connectionState", (event) => this.emit("connectionState", event));
    }
  }

  /**
   * Open an async feed of inbound messages. Unlike a listener awaiting a long
   * handler, this feed only buffers: consuming it slowly does not block other
   * events, and callers can send at any time through a ConversationHandle.
   */
  messages(filter?: (message: ChannelMessage) => boolean): ChannelMessageFeed {
    return new MessageFeed(this, filter);
  }

  /**
   * Address one conversation so a higher-level plugin can send independently.
   * It accepts either an inbound message or an explicit conversation reference.
   */
  conversation(message: ChannelMessage): ConversationHandle;
  conversation(ref: ConversationRef): ConversationHandle;
  conversation(target: ChannelMessage | ConversationRef): ConversationHandle {
    const ref = "senderId" in target ? conversationRefFromMessage(target) : target;
    const channel = this.channels.find((candidate) => candidate.id === ref.channelId);
    if (channel === undefined) throw new TypeError(`Unknown channel: ${ref.channelId}`);
    return new ConversationHandle(channel as unknown as ConversationChannel, ref);
  }

  get started(): boolean {
    return this.#started;
  }

  /** Starts each channel in order. A failed start stops channels already started. */
  async start(): Promise<void> {
    if (this.#started) return;
    if (this.#starting !== undefined) return this.#starting;

    const starting = (async () => {
      const started: AnyChannel[] = [];
      try {
        for (const channel of this.channels) {
          await channel.start();
          started.push(channel);
        }
        this.#started = true;
      } catch (error: unknown) {
        for (const channel of started.reverse()) {
          await channel.stop().catch(() => {});
        }
        throw error;
      }
    })();

    this.#starting = starting;
    try {
      await starting;
    } finally {
      if (this.#starting === starting) this.#starting = undefined;
    }
  }

  /** Stops channels in reverse order and attempts every stop even if one fails. */
  async stop(): Promise<void> {
    if (this.#starting !== undefined) {
      await this.#starting.catch(() => {});
    }
    if (!this.#started) return;

    const failures: unknown[] = [];
    for (const channel of [...this.channels].reverse()) {
      try {
        await channel.stop();
      } catch (error: unknown) {
        failures.push(error);
      }
    }
    this.#started = false;
    if (failures.length > 0) {
      throw new AggregateError(failures, "Failed to stop one or more channels");
    }
  }
}
