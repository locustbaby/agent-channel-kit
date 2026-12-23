import type { ChannelBlock } from "./content.js";

export type ChannelConversationKind = "direct" | "group" | "thread" | "broadcast" | "unknown";
export type ChannelSenderType = "user" | "bot" | "system" | "unknown";
export type ChannelAttachmentKind = "image" | "file" | "audio" | "video" | "sticker" | "other";

/** Resource reference from an inbound message. Bytes are fetched separately. */
export interface ChannelAttachment {
  readonly id: string;
  readonly kind: ChannelAttachmentKind;
  readonly name?: string;
  readonly mimeType?: string;
  readonly size?: number;
  readonly providerData?: unknown;
}

export interface ChannelMention {
  readonly id: string;
  readonly name?: string;
  readonly isBot?: boolean;
}

export interface ChannelMessageInit {
  readonly id: string;
  readonly channelId: string;
  readonly conversationId: string;
  readonly conversationKind?: ChannelConversationKind;
  readonly senderId: string;
  readonly senderName?: string;
  readonly senderType?: ChannelSenderType;
  /** Provider-neutral normalized text content. */
  readonly text: string;
  /** Optional provider message-type label, e.g. "text", "image" or "post". */
  readonly contentType?: string;
  readonly blocks?: readonly ChannelBlock[];
  readonly attachments?: readonly ChannelAttachment[];
  readonly replyToId?: string;
  readonly rootId?: string;
  readonly threadId?: string;
  readonly timestamp?: number;
  readonly mentions?: readonly ChannelMention[];
  readonly providerData?: unknown;
}

/** Provider-neutral inbound message handed to channel consumers. */
export class ChannelMessage {
  readonly id: string;
  readonly channelId: string;
  readonly conversationId: string;
  readonly conversationKind: ChannelConversationKind;
  readonly senderId: string;
  readonly senderName?: string;
  readonly senderType?: ChannelSenderType;
  /** Provider-neutral normalized text content. */
  readonly text: string;
  /** Optional provider message-type label, e.g. "text", "image" or "post". */
  readonly contentType?: string;
  readonly blocks: readonly ChannelBlock[];
  readonly attachments: readonly ChannelAttachment[];
  readonly replyToId?: string;
  readonly rootId?: string;
  readonly threadId?: string;
  readonly timestamp?: number;
  readonly mentions: readonly ChannelMention[];
  /** Raw provider data. Keep it out of model-visible context by default. */
  readonly providerData?: unknown;

  constructor(init: ChannelMessageInit) {
    this.id = init.id;
    this.channelId = init.channelId;
    this.conversationId = init.conversationId;
    this.conversationKind = init.conversationKind ?? "unknown";
    this.senderId = init.senderId;
    this.senderName = init.senderName;
    this.senderType = init.senderType;
    this.text = init.text;
    this.contentType = init.contentType;
    this.blocks = Object.freeze([...(init.blocks ?? [])]);
    this.attachments = Object.freeze([...(init.attachments ?? [])]);
    this.replyToId = init.replyToId;
    this.rootId = init.rootId;
    this.threadId = init.threadId;
    this.timestamp = init.timestamp;
    this.mentions = Object.freeze([...(init.mentions ?? [])]);
    this.providerData = init.providerData;
  }
}

export interface ChannelAction {
  readonly id?: string;
  readonly value: unknown;
  readonly tag?: string;
  readonly option?: string;
}

/** A button / callback action on a message. */
export interface ChannelActionEvent {
  readonly channelId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly operatorId: string;
  readonly operatorName?: string;
  readonly action: ChannelAction;
  readonly providerData?: unknown;
}

export interface ChannelReactionEvent {
  readonly channelId: string;
  readonly messageId: string;
  readonly conversationId?: string;
  readonly operatorId: string;
  readonly reaction: string;
  readonly action: "added" | "removed";
  readonly providerData?: unknown;
}

export interface ChannelJoinedEvent {
  readonly channelId: string;
  readonly conversationId: string;
  readonly operatorId?: string;
  readonly operatorName?: string;
  readonly botName?: string;
  readonly providerData?: unknown;
}

export interface ChannelRejectedEvent {
  readonly channelId: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly reason: string;
  readonly providerData?: unknown;
}

export type ChannelConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "reconnected"
  | "disconnected";

export interface ChannelConnectionStateEvent {
  readonly channelId: string;
  readonly state: ChannelConnectionState;
  readonly providerData?: unknown;
}
