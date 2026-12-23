import type {
  ChannelActionEvent,
  ChannelConnectionStateEvent,
  ChannelJoinedEvent,
  ChannelMessage,
  ChannelReactionEvent,
  ChannelRejectedEvent,
} from "./message.js";

export interface ChannelEventMap {
  message: (message: ChannelMessage) => void | Promise<void>;
  action: (event: ChannelActionEvent) => void | Promise<void>;
  reaction: (event: ChannelReactionEvent) => void | Promise<void>;
  joined: (event: ChannelJoinedEvent) => void | Promise<void>;
  rejected: (event: ChannelRejectedEvent) => void | Promise<void>;
  error: (error: unknown) => void | Promise<void>;
  connectionState: (event: ChannelConnectionStateEvent) => void | Promise<void>;
}
