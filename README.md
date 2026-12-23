# agent-channel-kit

Provider-neutral messaging channel abstractions with a first-party Lark/Feishu adapter.

The kit defines a small, class-based entry point for inbound messages, outgoing content,
interactive actions and connection lifecycle. A provider adapter owns the wire protocol;
application code consumes normalized messages and never imports provider SDK event types.

**Status:** `0.1.0` — core channel abstraction, channel plugin entry and the Lark adapter.
Durable routing, approvals, identity mapping and full rich-card coverage are follow-up work.

## Install

```sh
npm install agent-channel-kit @larksuiteoapi/node-sdk
```

Node.js 22 or newer is required. The SDK is only needed when using the `agent-channel-kit/lark`
entry point.

## Quick start (Lark)

```ts
import { ChannelPlugin } from "agent-channel-kit";
import { LarkChannel } from "agent-channel-kit/lark";

const lark = new LarkChannel({
  appId: process.env.LARK_APP_ID!,
  appSecret: process.env.LARK_APP_SECRET!,
  brand: "lark",
});

const channels = new ChannelPlugin({ channels: [lark] });

channels.on("message", async (message) => {
  console.log(message.conversationId, message.senderId, message.text);
  await lark.send(
    message.conversationId,
    { markdown: "Working on it..." },
    { replyTo: message.id },
  );
});

await channels.start();
```

## Core model

### `Channel`

An abstract base class implemented by every provider. Its output type is a type parameter, `Channel<TContent>`:

- `start()` / `stop()` — connection lifecycle
- `send(target, content, options?)` — send a message; returns `{ messageId }`
- `update(messageId, content)` — update an existing message
- optional `addReaction` / `removeReaction`
- typed `on(event, listener)` for `message`, `action`, `reaction`, `joined`, `rejected`,
  `error` and `connectionState`

Each channel exposes `capabilities`, including whether it supports edits, reactions, threads,
attachments and which rich content blocks it can render.

`ChannelContent` is the default portable content type. A provider declares its own content type
and associates it with its channel: `LarkChannel extends Channel<LarkContent>`, where
`LarkContent = ChannelContent | LarkSendInput`. Another provider can define `WeComContent` or
`SlackContent` without forcing its output into a lowest common denominator shape.

### `ChannelMessage`

Normalized inbound data:

- `id`, `channelId`, `conversationId`, `conversationKind`
- `senderId`, optional `senderName`
- `text`
- `blocks` — normalized content blocks
- `attachments` — provider resource references
- `replyToId`, `rootId`, `threadId`, `timestamp`
- `providerData` — raw provider data for adapter-private use; do not feed it to a model by default

### Content blocks

`send` and `update` accept a string or a `ChannelContent` value:

```ts
await lark.send(chatId, {
  blocks: [
    { type: "markdown", text: "Deployment status" },
    {
      type: "table",
      columns: [
        { key: "service", label: "Service" },
        { key: "status", label: "Status" },
      ],
      rows: [
        { service: "api", status: "healthy" },
        { service: "worker", status: "degraded" },
      ],
    },
    { type: "image", source: { type: "key", key: "img_example" }, alt: "Dashboard" },
  ],
});
```

The AST also includes `text`, `code`, `keyValue` and `divider`. `{ markdown: "..." }` and
`{ text: "..." }` are accepted as shorthand. Important:

- Model output is untrusted content. Do not let a model construct provider-native card JSON,
  approval actions or identity fields.
- The Lark adapter maps tables to Card JSON 2.0 table components and images to image components.
  Unsupported blocks are rejected by the adapter or must be degraded by the caller.
- `{ provider: "lark", data: ... }` is an escape hatch for provider-native payloads. Prefer
  the portable blocks.

### Formatting Markdown

Use the built-in Markdown bridge to turn ordinary model output into portable blocks before an
update. GFM tables become native table blocks; fenced code blocks are preserved:

```ts
import { markdownToBlocks } from "agent-channel-kit";

await lark.update(messageId, { blocks: markdownToBlocks(finalMarkdown) });
```

The same helper can be used with `send`. It only translates recognized Markdown structures;
unrecognized content stays in a Markdown block and is handled by the provider adapter.

### Duplex hooks for higher-level plugins

The kit does not own an agent loop or assume one message = one reply. A higher-level plugin can
consume a buffered inbound feed and send through a conversation handle at any time:

```ts
import { ChannelPlugin } from "agent-channel-kit";

const plugin = new ChannelPlugin({ channels: [lark] });
const feed = plugin.messages((message) => message.conversationId === "oc_team");

for await (const message of feed) {
  const conversation = plugin.conversation(message);
  // Receiving stays independent of how long this handler works.
  void replyLater(conversation, message);
}

async function replyLater(conversation, message) {
  await conversation.reply(message, { markdown: "Working on it" });
  await conversation.send({ markdown: "Still running..." });
}
```

- `plugin.messages(filter?)` returns a buffered async feed. Its listener only enqueues, so a slow
  consumer cannot block transport events. Call `close()` when done.
- `plugin.conversation(message)` returns a long-lived `ConversationHandle`: `send`, `reply`,
  `update`, `stream` and a stable `key`.
- `ConversationHandle.reply` defaults to the message's thread; `send` is independent of any
  inbound turn.
- No queue, persistence, turn state or agent scheduler is implied. Those belong to a higher-level
  plugin.

### Chat helpers

`agent-channel-kit/chat` contains provider-neutral helpers for turning normalized messages into
model input and for streaming one live reply:

```ts
import { ReplyStream, promptContextFromMessage, renderPromptEnvelope } from "agent-channel-kit/chat";

const prompt = renderPromptEnvelope({
  context: promptContextFromMessage(message, { senderName: "Alice" }),
  userInput: { text: "check the deployment" },
});

const reply = new ReplyStream({
  channel: lark,                 // any Channel with send/update
  conversationId: message.conversationId,
  replyTo: message.id,
  textLimit: 8_000,
  throttleMs: 500,
});

await reply.start("Thinking");
await reply.update(partialMarkdown);
await reply.finish(finalMarkdown);
```

`renderPromptEnvelope` serializes context, optional instructions, related messages, cards and
user input as escaped JSON sections (`<channel_context>`, `<user_input>`, ...). It never
interpolates user text into prose, so a message cannot close a section by containing markup.

`ReplyStream` owns the initial send, duplicate-preview suppression, throttling, preview limits,
the final block-rich update and its Markdown fallback. Long final replies are sent as one
separate Markdown message. The default block formatter is `markdownToBlocks`.

## Portability contract

Agent-facing code should use only these provider-neutral contracts. Provider SDK types stay
inside the adapter (`lark/`, and future `slack/`, `wecom/`, ... modules).

| Contract | What it fixes |
|---|---|
| `Channel<TContent>` | adapter lifecycle (`start`/`stop`), `capabilities`, `send`/`update`, optional reactions/download; `TContent` always includes portable `ChannelContent` so callers can send blocks everywhere |
| `ChannelPlugin` | one agent-facing facade over providers: `start`/`stop`, typed events, `messages()` feed and `conversation()` |
| `ChannelMessage` | stable inbound fields: `id`, `channelId`, `conversationId`, `conversationKind`, `senderId`, `senderName?`, `senderType?`, `text`, `contentType?`, `blocks`, `attachments`, `replyToId?`, `rootId?`, `threadId?`, `timestamp?`, `mentions`, `providerData?` |
| `ChannelContent` / `ChannelBlock` | portable outbound content: `text`, `markdown`, `code`, `table`, `image`, `keyValue`, `divider` |
| `ConversationRef` / `ConversationHandle` | stable conversation identity and independent `send`/`reply`/`update`/`stream` calls |
| `ChannelCapabilities` | which optional operations a provider supports (`editMessages`, `reactions`, `threads`, `attachments`, `actions`, `richBlocks`) |

Rules for adapters:

- fill the fixed `ChannelMessage` fields; provider-specific data belongs only in `providerData`
- accept portable `ChannelContent` in `send`/`update` unconditionally
- advertise unsupported features via `capabilities` and omit optional methods instead of throwing surprises
- do not let SDK ids, card JSON or raw events leak into the prompt: use `PromptEnvelope` and
  `promptContextFromMessage`

`ChannelMessage.contentType` is an optional opaque label from the provider (for example
`text`, `post` or `image`); `ChannelMessage.blocks` remains the canonical agent-facing content.

## Lark adapter

`LarkChannel` is a thin wrapper over the official `@larksuiteoapi/node-sdk` channel:

- WebSocket / webhook transport, reconnection and deduplication stay in the official SDK
- incoming messages are converted to `ChannelMessage`
- card button callbacks become `action` events
- sending uses the official channel sender; updates and reactions are forwarded
- `rawClient`, `getChatInfo`, `getChatMode`, `downloadResource` and `updateCard` are available
  for provider-specific advanced use

Lark messages are requested with the SDK's `createLarkChannel`; its `policy`, `safety`,
`outbound`, `logger` and connection options can be passed through.

### Rich content and streaming

Markdown support in Lark cards is a subset of CommonMark. Do not assume GFM tables, images or
arbitrary HTML render correctly:

- tables become native table components
- images are uploaded (or an existing `img_key` is used) and become image components
- code is rendered as a fenced code block
- streaming continues to use the provider's text/card stream; complex blocks should be rendered
  after their content is complete

Uploaded files and generated HTML are deliberately not auto-converted in `0.1.0`.

## Publish hygiene

This is a public repository. Read [CONTRIBUTING.md](./CONTRIBUTING.md) before adding examples,
fixtures, logs or documentation. Do not include internal organization or project names, customer
data, private URLs, credentials or production logs.

## License

MIT
