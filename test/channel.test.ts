import assert from "node:assert/strict";
import test from "node:test";
import { Channel, type ChannelCapabilities, type ChannelSendOptions, type SentMessage } from "../src/channel.js";
import type { ChannelContent } from "../src/content.js";
import { ChannelMessage, type ChannelActionEvent } from "../src/message.js";
import { ChannelPlugin } from "../src/plugin.js";

class FakeChannel extends Channel {
  readonly id: string;
  readonly provider = "fake";
  readonly capabilities: ChannelCapabilities = {
    editMessages: true,
    reactions: true,
    threads: true,
    attachments: true,
    actions: true,
    richBlocks: ["text", "markdown"],
  };

  readonly lifecycle: string[] = [];
  readonly sends: Array<{ target: string; content: ChannelContent; options?: ChannelSendOptions }> = [];

  constructor(id: string) {
    super();
    this.id = id;
  }

  async start(): Promise<void> {
    this.lifecycle.push("start");
  }

  async stop(): Promise<void> {
    this.lifecycle.push("stop");
  }

  async send(target: string, content: ChannelContent, options?: ChannelSendOptions): Promise<SentMessage> {
    this.sends.push({ target, content, options });
    return { messageId: `sent:${this.sends.length}` };
  }

  async update(): Promise<void> {}

  message(message: ChannelMessage): void {
    this.emit("message", message);
  }

  action(event: ChannelActionEvent): void {
    this.emit("action", event);
  }

  error(error: unknown): void {
    this.emit("error", error);
  }
}

test("ChannelPlugin multiplexes channel events", async () => {
  const one = new FakeChannel("one");
  const two = new FakeChannel("two");
  const plugin = new ChannelPlugin({ channels: [one, two] });
  const received: string[] = [];
  const actions: string[] = [];

  plugin.on("message", (message) => {
    received.push(`${message.channelId}:${message.id}`);
  });
  plugin.on("action", (event) => {
    actions.push(`${event.channelId}:${event.operatorId}:${String(event.action.value)}`);
  });

  one.message(new ChannelMessage({
    id: "m1",
    channelId: "one",
    conversationId: "c1",
    senderId: "u1",
    text: "hello",
  }));
  two.action({
    channelId: "two",
    messageId: "m2",
    conversationId: "c2",
    operatorId: "u2",
    action: { value: { approvalId: 7 } },
  });

  assert.deepEqual(received, ["one:m1"]);
  assert.deepEqual(actions, ["two:u2:[object Object]"]);
});

test("ChannelPlugin starts in order and stops in reverse order", async () => {
  const calls: string[] = [];
  class OrderedChannel extends FakeChannel {
    override async start(): Promise<void> {
      calls.push(`${this.id}:start`);
      await super.start();
    }

    override async stop(): Promise<void> {
      calls.push(`${this.id}:stop`);
      await super.stop();
    }
  }
  const plugin = new ChannelPlugin({ channels: [new OrderedChannel("one"), new OrderedChannel("two")] });

  await plugin.start();
  assert.equal(plugin.started, true);
  await plugin.stop();
  assert.equal(plugin.started, false);
  assert.deepEqual(calls, ["one:start", "two:start", "two:stop", "one:stop"]);
});

test("ChannelPlugin rejects duplicate ids and empty channel lists", () => {
  const one = new FakeChannel("same");
  assert.throws(() => new ChannelPlugin({ channels: [one, new FakeChannel("same")] }), /Duplicate channel id/);
  assert.throws(() => new ChannelPlugin({ channels: [] }), /at least one channel/);
});

test("a rejecting async listener is reported through the error event", async () => {
  const channel = new FakeChannel("one");
  const errors: unknown[] = [];
  const expected = new Error("listener failed");
  channel.on("error", (error) => {
    errors.push(error);
  });
  channel.on("message", async () => {
    throw expected;
  });

  channel.message(new ChannelMessage({
    id: "m1",
    channelId: "one",
    conversationId: "c1",
    senderId: "u1",
    text: "hi",
  }));
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.deepEqual(errors, [expected]);
});

test("unsubscribe stops delivery", async () => {
  const channel = new FakeChannel("one");
  const received: string[] = [];
  const unsubscribe = channel.on("message", (message) => {
    received.push(message.id);
  });

  channel.message(new ChannelMessage({ id: "a", channelId: "one", conversationId: "c", senderId: "u", text: "" }));
  unsubscribe();
  unsubscribe();
  channel.message(new ChannelMessage({ id: "b", channelId: "one", conversationId: "c", senderId: "u", text: "" }));

  assert.deepEqual(received, ["a"]);
});

test("ChannelPlugin message feed buffers while a consumer works, without blocking sends", async () => {
  const channel = new FakeChannel("one");
  const plugin = new ChannelPlugin({ channels: [channel] });
  const feed = plugin.messages((message) => message.conversationId === "c1");
  const iterator = feed[Symbol.asyncIterator]();
  const first = iterator.next();

  channel.message(new ChannelMessage({ id: "m1", channelId: "one", conversationId: "c1", senderId: "u1", text: "one" }));
  assert.equal((await first).value?.id, "m1");

  // The caller is busy after taking m1. A new inbound message is buffered and
  // an outbound message can still be sent through the conversation handle.
  channel.message(new ChannelMessage({ id: "m2", channelId: "one", conversationId: "c1", senderId: "u2", text: "two" }));
  channel.message(new ChannelMessage({ id: "ignored", channelId: "one", conversationId: "c2", senderId: "u1", text: "" }));
  const handle = plugin.conversation(new ChannelMessage({ id: "m1", channelId: "one", conversationId: "c1", senderId: "u1", text: "one" }));
  await handle.send({ markdown: "outbound while busy" });
  assert.deepEqual(channel.sends.at(-1), {
    target: "c1",
    content: { markdown: "outbound while busy" },
    options: undefined,
  });

  assert.equal((await iterator.next()).value?.id, "m2");
  const pending = iterator.next();
  feed.close();
  assert.equal((await pending).done, true);
});

test("ConversationHandle sends independently and replies in the message's thread", async () => {
  const channel = new FakeChannel("one");
  const plugin = new ChannelPlugin({ channels: [channel] });
  const message = new ChannelMessage({
    id: "om_1",
    channelId: "one",
    conversationId: "oc_1",
    conversationKind: "thread",
    threadId: "omt_1",
    senderId: "ou_1",
    text: "hello",
  });
  const handle = plugin.conversation(message);
  const byRef = plugin.conversation({ channelId: "one", conversationId: "oc_1", threadId: "omt_1" });
  assert.equal(byRef.key, handle.key);

  await handle.reply(message, { markdown: "reply" });
  assert.deepEqual(channel.sends.at(-1), {
    target: "oc_1",
    content: { markdown: "reply" },
    options: { replyTo: "om_1", replyInThread: true },
  });
  await handle.send({ text: "independent send" });
  assert.equal(channel.sends.at(-1)?.options, undefined);

  const other = new ChannelMessage({ id: "om_2", channelId: "one", conversationId: "oc_2", senderId: "ou_1", text: "" });
  assert.throws(() => handle.reply(other, { text: "wrong" }), /does not belong/u);
  assert.throws(() => plugin.conversation(new ChannelMessage({
    id: "om_3", channelId: "missing", conversationId: "oc_1", senderId: "ou_1", text: "",
  })), /Unknown channel/u);
});
