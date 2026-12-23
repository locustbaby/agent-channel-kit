import { readFile } from "node:fs/promises";
import {
  createLarkChannel as createSdkLarkChannel,
  type ChatInfo,
  type LarkChannel as SdkLarkChannel,
  type LarkChannelOptions as SdkLarkChannelOptions,
  type NormalizedMessage,
  type ResourceDescriptor,
  type SendInput,
  type SendOptions,
  type SendResult,
} from "@larksuiteoapi/node-sdk";
import {
  Channel,
  type ChannelCapabilities,
  type ChannelSendOptions,
  type SentMessage,
} from "../channel.js";
import type {
  ChannelActionEvent,
  ChannelAttachment,
  ChannelConnectionStateEvent,
  ChannelJoinedEvent,
  ChannelMention,
  ChannelReactionEvent,
  ChannelRejectedEvent,
} from "../message.js";
import { ChannelMessage } from "../message.js";
import type { ChannelBlock, ChannelContent, ChannelImageSource } from "../content.js";
import { renderLarkBlocks, markdownCard } from "./card.js";

export type LarkSdkChannel = Pick<
  SdkLarkChannel,
  | "on"
  | "connect"
  | "disconnect"
  | "send"
  | "updateCard"
  | "editMessage"
  | "addReaction"
  | "removeReaction"
  | "downloadResource"
  | "getChatInfo"
  | "getChatMode"
> & {
  readonly rawClient: SdkLarkChannel["rawClient"];
};

export type LarkChannelOptions = SdkLarkChannelOptions & {
  /** Stable id for this channel instance; defaults to `lark:<appId>`. */
  readonly id?: string;
  /** Advanced: inject a pre-built SDK channel (primarily for tests/embedding). */
  readonly sdk?: LarkSdkChannel;
};

/** Outgoing content accepted by the Lark channel (portable blocks or Lark-native input). */
export type LarkContent = ChannelContent | SendInput;

const CAPABILITIES: ChannelCapabilities = Object.freeze({
  editMessages: true,
  reactions: true,
  threads: true,
  attachments: true,
  actions: true,
  richBlocks: Object.freeze(["text", "markdown", "code", "table", "keyValue", "divider", "image"] as const),
});

function resourceKind(type: ResourceDescriptor["type"]): ChannelAttachment["kind"] {
  return type;
}

function normalizeMessage(message: NormalizedMessage, channelId: string): ChannelMessage {
  const mentions: ChannelMention[] = [];
  for (const mention of message.mentions) {
    const id = mention.openId ?? mention.userId;
    if (id === undefined) continue;
    mentions.push({
      id,
      ...(mention.name === undefined ? {} : { name: mention.name }),
      ...(mention.isBot === undefined ? {} : { isBot: mention.isBot }),
    });
  }
  return new ChannelMessage({
    id: message.messageId,
    channelId,
    conversationId: message.chatId,
    conversationKind: message.chatType === "p2p" ? "direct" : message.threadId === undefined ? "group" : "thread",
    senderId: message.senderId,
    senderName: message.senderName,
    text: message.content,
    contentType: message.rawContentType,
    blocks: message.content === "" ? [] : [{ type: "text", text: message.content }],
    attachments: message.resources.map((resource) => ({
      id: resource.fileKey,
      kind: resourceKind(resource.type),
      name: resource.fileName,
      providerData: resource,
    })),
    replyToId: message.replyToMessageId,
    rootId: message.rootId,
    threadId: message.threadId,
    timestamp: message.createTime,
    mentions,
    providerData: message,
  });
}

function actionEvent(event: {
  messageId: string;
  chatId: string;
  operator: { openId: string; name?: string };
  action: { value: unknown; tag?: string; name?: string; option?: string };
}, channelId: string): ChannelActionEvent {
  return {
    channelId,
    messageId: event.messageId,
    conversationId: event.chatId,
    operatorId: event.operator.openId,
    operatorName: event.operator.name,
    action: {
      ...(event.action.name === undefined ? {} : { id: event.action.name }),
      value: event.action.value,
      ...(event.action.tag === undefined ? {} : { tag: event.action.tag }),
      ...(event.action.option === undefined ? {} : { option: event.action.option }),
    },
    providerData: event,
  };
}

function toJsonObject(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function isSdkSendInput(content: Record<string, unknown>): boolean {
  return (
    "card" in content ||
    "post" in content ||
    "image" in content ||
    "file" in content ||
    "audio" in content ||
    "video" in content ||
    "sticker" in content ||
    "shareChat" in content ||
    "shareUser" in content
  );
}

/**
 * Lark/Feishu provider adapter.
 *
 * Transport, reconnection, deduplication, policy and safety stay in the
 * official SDK channel. This class maps its events to the portable Channel API
 * and maps portable content blocks to Card JSON 2.0.
 */
export class LarkChannel extends Channel<LarkContent> {
  readonly id: string;
  readonly provider = "lark";
  readonly capabilities = CAPABILITIES;
  readonly rawClient: SdkLarkChannel["rawClient"];
  readonly #sdk: LarkSdkChannel;
  #started = false;

  constructor(options: LarkChannelOptions) {
    super();
    const { id, sdk, ...sdkOptions } = options;
    this.id = id ?? `lark:${options.appId}`;
    this.#sdk = sdk ?? createSdkLarkChannel(sdkOptions as SdkLarkChannelOptions);
    this.rawClient = this.#sdk.rawClient;
    this.#subscribe();
  }

  #subscribe(): void {
    this.#sdk.on("message", (message) => {
      return this.emit("message", normalizeMessage(message, this.id));
    });
    this.#sdk.on("cardAction", (event) => {
      return this.emit("action", actionEvent(event, this.id));
    });
    this.#sdk.on("reaction", (event) => {
      const mapped: ChannelReactionEvent = {
        channelId: this.id,
        messageId: event.messageId,
        operatorId: event.operator.openId,
        reaction: event.emojiType,
        action: event.action,
        providerData: event,
      };
      return this.emit("reaction", mapped);
    });
    this.#sdk.on("botAdded", (event) => {
      const mapped: ChannelJoinedEvent = {
        channelId: this.id,
        conversationId: event.chatId,
        operatorId: event.operator.openId,
        botName: event.botName,
        providerData: event,
      };
      return this.emit("joined", mapped);
    });
    this.#sdk.on("reject", (event) => {
      const mapped: ChannelRejectedEvent = {
        channelId: this.id,
        messageId: event.messageId,
        conversationId: event.chatId,
        senderId: event.senderId,
        reason: event.reason,
        providerData: event,
      };
      return this.emit("rejected", mapped);
    });
    this.#sdk.on("error", (error) => this.emit("error", error));
    this.#sdk.on("reconnecting", () => {
      return this.#connection("reconnecting");
    });
    this.#sdk.on("reconnected", () => {
      return this.#connection("reconnected");
    });
  }

  #connection(state: ChannelConnectionStateEvent["state"]): Promise<void> {
    return this.emit("connectionState", { channelId: this.id, state });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    await this.#sdk.connect();
    this.#started = true;
    await this.#connection("connected");
  }

  async stop(): Promise<void> {
    if (!this.#started) return;
    await this.#sdk.disconnect();
    this.#started = false;
    await this.#connection("disconnected");
  }

  override async send(
    target: string,
    content: LarkContent,
    options?: ChannelSendOptions | SendOptions,
  ): Promise<SentMessage> {
    const input = await this.#toSdkInput(content);
    const result: SendResult = await this.#sdk.send(target, input, options as SendOptions | undefined);
    return {
      messageId: result.messageId,
      ...(result.chunkIds === undefined ? {} : { chunkIds: result.chunkIds }),
    };
  }

  async #toSdkInput(content: LarkContent): Promise<SendInput> {
    if (typeof content === "string") return { text: content };
    const value = toJsonObject(content, "Channel content");
    if ("provider" in value) {
      if (value.provider !== "lark") throw new TypeError(`Unsupported provider payload: ${String(value.provider)}`);
      return value.data as SendInput;
    }
    if ("blocks" in value) {
      const blocks = value.blocks;
      if (!Array.isArray(blocks)) throw new TypeError("Channel content blocks must be an array");
      return { card: await this.renderCard(blocks) };
    }
    if ("markdown" in value) return { markdown: String(value.markdown) };
    if ("text" in value) return { text: String(value.text) };
    if (isSdkSendInput(value)) return value as unknown as SendInput;
    throw new TypeError("Unsupported Channel content");
  }

  private async renderCard(blocks: readonly ChannelBlock[]): Promise<object> {
    return renderLarkBlocks(blocks, {
      uploadImage: (source) => this.#uploadImage(source),
    });
  }

  async #uploadImage(source: ChannelImageSource): Promise<string> {
    if (source.type === "key") return source.key;
    const image = source.type === "file" ? await readFile(source.path) : Buffer.from(source.data);
    const response = await this.rawClient.im.v1.image.create({
      data: { image_type: "message", image },
    });
    const imageKey = response?.image_key;
    if (imageKey === undefined || imageKey === "") throw new Error("Lark image upload returned no image_key");
    return imageKey;
  }

  override async update(messageId: string, content: LarkContent): Promise<void> {
    const card = await this.#toCard(content);
    await this.#sdk.updateCard(messageId, card);
  }

  async #toCard(content: LarkContent): Promise<object> {
    if (typeof content === "string") return markdownCard(content);
    const value = toJsonObject(content, "Channel content");
    if ("provider" in value) {
      if (value.provider !== "lark") throw new TypeError(`Unsupported provider payload: ${String(value.provider)}`);
      const payload = toJsonObject(value.data, "Lark provider payload");
      if (!("card" in payload)) throw new TypeError("Lark provider update payload needs { card }");
      return toJsonObject(payload.card, "Lark card");
    }
    if ("blocks" in value) {
      if (!Array.isArray(value.blocks)) throw new TypeError("Channel content blocks must be an array");
      return this.renderCard(value.blocks);
    }
    if ("markdown" in value) return markdownCard(String(value.markdown));
    if ("text" in value) return markdownCard(String(value.text));
    if ("card" in value) return toJsonObject(value.card, "Lark card");
    throw new TypeError("Unsupported Channel content for update");
  }

  /** Provider-native compatibility helpers used by advanced callers. */
  async updateCard(messageId: string, card: object): Promise<void> {
    await this.#sdk.updateCard(messageId, card);
  }

  editMessage(messageId: string, text: string): Promise<void> {
    return this.#sdk.editMessage(messageId, text);
  }

  addReaction(messageId: string, reaction: string): Promise<string> {
    return this.#sdk.addReaction(messageId, reaction);
  }

  removeReaction(messageId: string, reactionId: string): Promise<void> {
    return this.#sdk.removeReaction(messageId, reactionId);
  }

  downloadResource(fileKey: string, type: "image" | "file"): Promise<Buffer> {
    return this.#sdk.downloadResource(fileKey, type);
  }
  /**
   * Downloads an image/file that belongs to a received message. Use this for
   * message resources: their file_key is scoped to the message, so the
   * app-level image.get/file.get endpoints reject them with 400.
   */
  async downloadMessageResource(
    messageId: string,
    fileKey: string,
    type: "image" | "file",
  ): Promise<Buffer> {
    const response = await this.rawClient.im.v1.messageResource.get({
      path: { message_id: messageId, file_key: fileKey },
      params: { type },
    });
    const chunks: Buffer[] = [];
    for await (const chunk of response.getReadableStream()) {
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  }


  async downloadAttachment(attachment: ChannelAttachment): Promise<Uint8Array> {
    const type = attachment.kind === "image" || attachment.kind === "sticker" ? "image" : "file";
    return this.downloadResource(attachment.id, type);
  }

  getChatInfo(chatId: string): Promise<ChatInfo> {
    return this.#sdk.getChatInfo(chatId);
  }

  getChatMode(chatId: string): Promise<"p2p" | "group" | "topic"> {
    return this.#sdk.getChatMode(chatId);
  }
}
