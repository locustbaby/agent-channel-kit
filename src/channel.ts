import type { ChannelBlock, ChannelContent } from "./content.js";
import { ChannelEventSource } from "./event-source.js";
import type { ChannelAttachment } from "./message.js";

export interface ChannelCapabilities {
  readonly editMessages: boolean;
  readonly reactions: boolean;
  readonly threads: boolean;
  readonly attachments: boolean;
  readonly actions: boolean;
  readonly richBlocks: readonly ChannelBlock["type"][];
}

export interface ChannelSendOptions {
  readonly replyTo?: string;
  readonly replyInThread?: boolean;
}

export interface SentMessage {
  readonly messageId: string;
  readonly chunkIds?: readonly string[];
}

/**
 * Abstract contract for one communication provider (a channel instance).
 *
 * Provider adapters subclass this and normalize provider events into
 * ChannelEventMap. Application code should program against this class instead
 * of importing provider SDK event types.
 */
export abstract class Channel<TContent = ChannelContent> extends ChannelEventSource {
  abstract readonly id: string;
  abstract readonly provider: string;
  abstract readonly capabilities: ChannelCapabilities;

  abstract start(): Promise<void>;
  abstract stop(): Promise<void>;

  abstract send(target: string, content: TContent, options?: ChannelSendOptions): Promise<SentMessage>;
  abstract update(messageId: string, content: TContent): Promise<void>;

  addReaction?(messageId: string, reaction: string): Promise<string>;
  removeReaction?(messageId: string, reactionId: string): Promise<void>;
  downloadAttachment?(attachment: ChannelAttachment): Promise<Uint8Array>;
}

/** Type-erased view for multiplexing channels with different output types. */
export type AnyChannel = Channel<never>;
