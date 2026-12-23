import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { NormalizedMessage, SendInput, SendOptions } from "@larksuiteoapi/node-sdk";
import type { ChannelBlock, ChannelContent } from "../src/content.js";
import { ChannelMessage } from "../src/message.js";
import { LarkChannel, type LarkSdkChannel } from "../src/lark/index.js";
import { markdownCard, renderLarkBlocks } from "../src/lark/card.js";

interface FakeSdk {
  readonly sdk: LarkSdkChannel;
  readonly emitter: EventEmitter;
  readonly sent: Array<{ target: string; input: SendInput; options?: SendOptions }>;
  readonly updates: Array<{ messageId: string; card: object }>;
  readonly images: Uint8Array[];
  readonly messageResourceGets: Array<{ path: { message_id: string; file_key: string }; params: { type: string } }>;
  connectCount: number;
  disconnectCount: number;
}

function createFakeSdk(): FakeSdk {
  const emitter = new EventEmitter();
  const sent: Array<{ target: string; input: SendInput; options?: SendOptions }> = [];
  const updates: Array<{ messageId: string; card: object }> = [];
  const images: Uint8Array[] = [];
  const messageResourceGets: FakeSdk["messageResourceGets"] = [];
  const state = { connectCount: 0, disconnectCount: 0 };

  const sdk = {
    rawClient: {
      im: {
        v1: {
          image: {
            create: async (payload: { data: { image: Buffer } }) => {
              images.push(Buffer.from(payload.data.image));
              return { image_key: `img_${images.length}` };
            },
          },
          messageResource: {
            get: async (payload: { path: { message_id: string; file_key: string }; params: { type: string } }) => {
              messageResourceGets.push(payload);
              return {
                headers: {},
                writeFile: async () => undefined,
                getReadableStream: () => Readable.from([Buffer.from(`resource:${payload.path.file_key}`)]),
              };
            },
          },
        },
      },
    },
    on(event: string, handler: (...args: unknown[]) => void) {
      emitter.on(event, handler);
      return () => emitter.off(event, handler);
    },
    async connect() {
      state.connectCount += 1;
    },
    async disconnect() {
      state.disconnectCount += 1;
    },
    async send(target: string, input: SendInput, options?: SendOptions) {
      sent.push({ target, input, options });
      return { messageId: `message_${sent.length}` };
    },
    async updateCard(messageId: string, card: object) {
      updates.push({ messageId, card });
    },
    async editMessage() {},
    async addReaction() {
      return "reaction_1";
    },
    async removeReaction() {},
    async downloadResource(fileKey: string) {
      return Buffer.from(fileKey);
    },
    async getChatInfo() {
      return { chatId: "oc_test", chatType: "group" as const };
    },
    async getChatMode() {
      return "group" as const;
    },
  } as unknown as LarkSdkChannel;

  return {
    sdk,
    emitter,
    sent,
    updates,
    images,
    messageResourceGets,
    get connectCount() {
      return state.connectCount;
    },
    set connectCount(value: number) {
      state.connectCount = value;
    },
    get disconnectCount() {
      return state.disconnectCount;
    },
    set disconnectCount(value: number) {
      state.disconnectCount = value;
    },
  };
}

function normalized(overrides: Partial<NormalizedMessage> = {}): NormalizedMessage {
  return {
    messageId: "om_1",
    chatId: "oc_test",
    chatType: "group",
    senderId: "ou_sender",
    content: "hello",
    rawContentType: "text",
    resources: [],
    mentions: [],
    mentionAll: false,
    mentionedBot: true,
    createTime: 1_700_000_000_000,
    ...overrides,
  };
}

test("LarkChannel normalizes messages and attachments into ChannelMessage", () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });
  const received: ChannelMessage[] = [];
  channel.on("message", (message) => {
    received.push(message);
  });

  fake.emitter.emit("message", normalized({
    threadId: "omt_thread",
    rootId: "om_root",
    senderName: "Example User",
    resources: [
      { type: "image", fileKey: "file_1", fileName: "screen.png" },
      { type: "file", fileKey: "file_2", fileName: "report.log" },
    ],
    mentions: [{ key: "@_user_1", openId: "ou_bot", name: "Bot", isBot: true }],
  }));

  assert.equal(received.length, 1);
  const message = received[0]!;
  assert.equal(message.id, "om_1");
  assert.equal(message.channelId, "lark:cli_test");
  assert.equal(message.conversationId, "oc_test");
  assert.equal(message.conversationKind, "thread");
  assert.equal(message.senderId, "ou_sender");
  assert.equal(message.senderName, "Example User");
  assert.equal(message.text, "hello");
  assert.equal(message.contentType, "text");
  assert.equal(message.threadId, "omt_thread");
  assert.equal(message.attachments.length, 2);
  assert.deepEqual(message.attachments[0], {
    id: "file_1",
    kind: "image",
    name: "screen.png",
    providerData: { type: "image", fileKey: "file_1", fileName: "screen.png" },
  });
  assert.equal(message.providerData, received[0]!.providerData);
});

test("Lark card actions become portable action events", () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });
  const actions: Array<{ conversationId: string; operatorId: string; value: unknown; tag?: string }> = [];
  channel.on("action", (event) => {
    actions.push({
      conversationId: event.conversationId,
      operatorId: event.operatorId,
      value: event.action.value,
      ...(event.action.tag === undefined ? {} : { tag: event.action.tag }),
    });
  });

  fake.emitter.emit("cardAction", {
    messageId: "om_card",
    chatId: "oc_test",
    operator: { openId: "ou_admin", name: "Admin" },
    action: { value: { approvalId: 42 }, tag: "button", name: "approve" },
  });

  assert.deepEqual(actions, [{
    conversationId: "oc_test",
    operatorId: "ou_admin",
    value: { approvalId: 42 },
    tag: "button",
  }]);
});

test("LarkChannel maps markdown, blocks and provider payloads to SDK send input", async () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });

  await channel.send("oc_test", { markdown: "hello" }, { replyTo: "om_1" });
  await channel.send("oc_test", "plain");
  await channel.send("oc_test", {
    blocks: [{ type: "table", columns: [{ key: "service", label: "Service" }], rows: [{ service: "api" }] }],
  });
  await channel.send("oc_test", { provider: "lark", data: { card: { schema: "2.0", body: { elements: [] } } } });

  assert.deepEqual(fake.sent[0], {
    target: "oc_test",
    input: { markdown: "hello" },
    options: { replyTo: "om_1" },
  });
  assert.deepEqual(fake.sent[1]?.input, { text: "plain" });
  const card = fake.sent[2]?.input as { card: { schema: string; body: { elements: Array<{ tag: string }> } } };
  assert.equal(card.card.schema, "2.0");
  assert.equal(card.card.body.elements[0]?.tag, "table");
  assert.deepEqual(fake.sent[3]?.input, { card: { schema: "2.0", body: { elements: [] } } });
});

test("LarkChannel sends image blocks by uploading the bytes", async () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });
  const blocks: ChannelBlock[] = [{ type: "image", source: { type: "bytes", data: new Uint8Array([1, 2, 3]) }, alt: "chart" }];

  await channel.send("oc_test", { blocks });

  assert.equal(fake.images.length, 1);
  const input = fake.sent[0]?.input as { card: { body: { elements: Array<{ tag: string; img_key?: string }> } } };
  assert.equal(input.card.body.elements[0]?.tag, "img");
  assert.equal(input.card.body.elements[0]?.img_key, "img_1");
});

test("LarkChannel returns the listener promise so the SDK waits for async handling", async () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });
  let finished = false;
  channel.on("message", async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    finished = true;
  });

  const handler = fake.emitter.listeners("message")[0] as (message: NormalizedMessage) => Promise<void>;
  const pending = handler(normalized());
  assert.equal(finished, false);
  await pending;
  assert.equal(finished, true);
});

test("LarkChannel.update writes a card and start/stop emits connection states", async () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ id: "lark:test", appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });
  const states: string[] = [];
  channel.on("connectionState", (event) => {
    states.push(event.state);
  });

  await channel.start();
  await channel.start();
  fake.emitter.emit("reconnecting");
  fake.emitter.emit("reconnected");
  await channel.stop();
  await channel.update("om_1", "updated");

  assert.equal(fake.connectCount, 1);
  assert.equal(fake.disconnectCount, 1);
  assert.deepEqual(states, ["connected", "reconnecting", "reconnected", "disconnected"]);
  assert.deepEqual(fake.updates[0], { messageId: "om_1", card: markdownCard("updated") });
});

test("renderLarkBlocks renders text, code, key/value, divider and image key blocks", async () => {
  const card = await renderLarkBlocks([
    { type: "text", text: "plain" },
    { type: "markdown", text: "**bold**" },
    { type: "code", text: "a```b", language: "txt" },
    { type: "keyValue", items: [{ label: "Owner", value: "Ada" }] },
    { type: "divider" },
    { type: "image", source: { type: "key", key: "img_key" }, alt: "diagram" },
  ], {
    uploadImage: async () => {
      throw new Error("key sources must not upload");
    },
  });

  assert.equal(card.schema, "2.0");
  assert.equal(card.body.elements.length, 6);
  assert.deepEqual(card.body.elements[0], {
    tag: "div",
    text: { tag: "plain_text", content: "plain" },
  });
  assert.deepEqual(card.body.elements[1], { tag: "markdown", content: "**bold**" });
  assert.match(String(card.body.elements[2]?.content), /^````txt\n/);
  assert.deepEqual(card.body.elements[4], { tag: "hr" });
  assert.equal(card.body.elements[5]?.img_key, "img_key");
});

test("renderLarkBlocks enforces Lark table limits", async () => {
  await assert.rejects(
    renderLarkBlocks([{ type: "table", columns: [], rows: [] }], { uploadImage: async () => "unused" }),
    /needs at least one column/,
  );
  const columns = Array.from({ length: 51 }, (_, index) => ({ key: `c${index}` }));
  await assert.rejects(
    renderLarkBlocks([{ type: "table", columns, rows: [] }], { uploadImage: async () => "unused" }),
    /at most 50 columns/,
  );
  const table: ChannelBlock = {
    type: "table",
    columns: [{ key: "a" }],
    rows: [{ a: "x" }],
  };
  await assert.rejects(
    renderLarkBlocks(Array.from({ length: 6 }, () => table), { uploadImage: async () => "unused" }),
    /at most five tables/,
  );
});

test("LarkChannel downloads received message images through the message resource endpoint", async () => {
  const fake = createFakeSdk();
  const channel = new LarkChannel({ appId: "cli_test", appSecret: "secret_test", sdk: fake.sdk });

  const bytes = await channel.downloadMessageResource("om_1", "img_from_message", "image");

  assert.equal(bytes.toString(), "resource:img_from_message");
  assert.deepEqual(fake.messageResourceGets, [{
    path: { message_id: "om_1", file_key: "img_from_message" },
    params: { type: "image" },
  }]);
});
