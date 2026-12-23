import { EventEmitter } from "node:events";
import type { ChannelEventMap } from "./events.js";

type EventName = keyof ChannelEventMap;

/**
 * Minimal typed event facade shared by channels and the channel plugin.
 *
 * Listener failures are surfaced through the `error` event when a listener is
 * registered. An error listener itself is never allowed to recurse.
 */
export abstract class ChannelEventSource {
  private readonly emitter = new EventEmitter();

  on<K extends EventName>(event: K, listener: ChannelEventMap[K]): () => void {
    let active = true;
    this.emitter.on(event as string, listener as unknown as (...args: unknown[]) => void);
    return () => {
      if (!active) return;
      active = false;
      this.emitter.off(event as string, listener as unknown as (...args: unknown[]) => void);
    };
  }

  protected emit<K extends EventName>(event: K, ...args: Parameters<ChannelEventMap[K]>): void {
    const listeners = this.emitter.listeners(event as string) as unknown as ChannelEventMap[K][];
    for (const listener of listeners) {
      try {
        const invoke = listener as unknown as (...listenerArgs: unknown[]) => unknown;
        const result = invoke(...(args as unknown[]));
        if (result instanceof Promise) {
          if (event === "error") result.catch(() => {});
          else result.catch((error: unknown) => this.emitListenerError(error));
        }
      } catch (error: unknown) {
        if (event !== "error") this.emitListenerError(error);
      }
    }
  }

  private emitListenerError(error: unknown): void {
    const listeners = this.emitter.listeners("error") as unknown as ChannelEventMap["error"][];
    for (const listener of listeners) {
      try {
        const result = listener(error) as unknown;
        if (result instanceof Promise) result.catch(() => {});
      } catch {
        // A failing error listener must not create another unhandled rejection.
      }
    }
  }
}
