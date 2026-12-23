import type { ChannelEventSource } from "./event-source.js";
import type { ChannelMessage } from "./message.js";

/** An async iterable feed with buffering and an explicit close. */
export interface ChannelMessageFeed extends AsyncIterable<ChannelMessage> {
  close(): void;
}

/**
 * A pull-based inbox for one or more subscribers.
 *
 * The event listener only enqueues and returns; a consumer may await arbitrary
 * work without blocking transport event delivery. This is the basic building
 * block for a full-duplex, multi-agent plugin layered above the channel.
 */
export class MessageFeed implements ChannelMessageFeed {
  readonly #queue: ChannelMessage[] = [];
  readonly #waiters: Array<(result: IteratorResult<ChannelMessage>) => void> = [];
  readonly #unsubscribe: () => void;
  #closed = false;

  constructor(source: Pick<ChannelEventSource, "on">, filter?: (message: ChannelMessage) => boolean) {
    this.#unsubscribe = source.on("message", (message) => {
      if (this.#closed) return;
      if (filter !== undefined && !filter(message)) return;
      const waiter = this.#waiters.shift();
      if (waiter !== undefined) waiter({ value: message, done: false });
      else this.#queue.push(message);
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#unsubscribe();
    for (const waiter of this.#waiters.splice(0)) waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<ChannelMessage> {
    return {
      next: (): Promise<IteratorResult<ChannelMessage>> => {
        const value = this.#queue.shift();
        if (value !== undefined) return Promise.resolve({ value, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.#waiters.push(resolve));
      },
      return: (): Promise<IteratorResult<ChannelMessage>> => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
