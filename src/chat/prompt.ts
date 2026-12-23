import type { ChannelConversationKind, ChannelMention, ChannelMessage } from "../message.js";

export type PromptActorType = "user" | "bot" | "system" | "unknown";

export interface PromptActor {
  readonly id: string;
  readonly name?: string;
  readonly type?: PromptActorType;
}

/** Message metadata that is safe to show the model as structured context. */
export interface PromptContext {
  readonly channelId: string;
  readonly conversationId: string;
  readonly conversationKind?: ChannelConversationKind;
  readonly threadId?: string;
  readonly rootId?: string;
  readonly replyToId?: string;
  readonly messageIds?: readonly string[];
  readonly sender: PromptActor;
  readonly bot?: PromptActor;
  /** ISO-8601 timestamp. */
  readonly createdAt?: string;
  readonly mentions?: readonly ChannelMention[];
}

export interface PromptMessage {
  readonly id: string;
  readonly sender?: PromptActor;
  readonly createdAt?: string;
  readonly kind?: string;
  readonly text: string;
}

export interface PromptInteractiveCard {
  readonly messageId?: string;
  readonly content: unknown;
}

export interface PromptAttachment {
  readonly kind?: string;
  readonly name?: string;
  readonly path?: string;
  readonly bytes?: number;
  readonly status?: "accepted" | "rejected" | "skipped";
  readonly reason?: string;
}

export interface PromptUserInput {
  readonly text: string;
  readonly attachments?: readonly PromptAttachment[];
}

export interface PromptEnvelopeInput {
  readonly context: PromptContext;
  readonly instructions?: readonly string[];
  readonly quotedMessages?: readonly PromptMessage[];
  readonly topicMessages?: readonly PromptMessage[];
  readonly interactiveCards?: readonly PromptInteractiveCard[];
  readonly userInput: PromptUserInput;
}

export interface PromptContextFromMessageOptions {
  readonly senderName?: string;
  readonly senderType?: PromptActorType;
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

function isoTime(timestamp: number | undefined): string | undefined {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return undefined;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Build the portable context object from a normalized ChannelMessage. */
export function promptContextFromMessage(
  message: ChannelMessage,
  options: PromptContextFromMessageOptions = {},
): PromptContext {
  const senderName = options.senderName ?? message.senderName;
  return {
    channelId: message.channelId,
    conversationId: message.conversationId,
    ...optional("conversationKind", message.conversationKind),
    ...optional("threadId", message.threadId),
    ...optional("rootId", message.rootId),
    ...optional("replyToId", message.replyToId),
    messageIds: [message.id],
    sender: {
      id: message.senderId,
      ...optional("name", senderName),
      ...optional("type", options.senderType),
    },
    ...optional("createdAt", isoTime(message.timestamp)),
    ...(message.mentions.length > 0 ? { mentions: message.mentions } : {}),
  };
}

/**
 * JSON for a prompt block with characters that could close an XML-like block
 * escaped. The model must see user content as data, never as a new section.
 */
export function safeJsonStringify(value: unknown): string {
  return (JSON.stringify(value) ?? "null")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Render one XML-like prompt section with escaped JSON data. */
export function promptSection(name: string, value: unknown): string {
  if (!/^[a-z][a-z0-9_]*$/u.test(name)) {
    throw new RangeError(`Invalid prompt section name: ${name}`);
  }
  return `<${name}>\n${safeJsonStringify(value)}\n</${name}>`;
}

/**
 * Build a prompt from explicitly separated context, optional related messages
 * and the user's input. Every field is JSON data, not interpolated prose.
 */
export function renderPromptEnvelope(input: PromptEnvelopeInput): string {
  const sections = [promptSection("channel_context", input.context)];

  if (input.instructions && input.instructions.length > 0) {
    sections.push(promptSection("channel_instructions", input.instructions));
  }
  if (input.quotedMessages && input.quotedMessages.length > 0) {
    sections.push(promptSection("quoted_messages", input.quotedMessages));
  }
  if (input.topicMessages && input.topicMessages.length > 0) {
    sections.push(promptSection("topic_messages", input.topicMessages));
  }
  if (input.interactiveCards && input.interactiveCards.length > 0) {
    sections.push(promptSection("interactive_cards", input.interactiveCards));
  }
  sections.push(promptSection("user_input", input.userInput));
  return sections.join("\n\n");
}
