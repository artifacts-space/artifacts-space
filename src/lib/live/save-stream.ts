import { LIVE_FAILED_RETRY_MS, LIVE_STREAM_MS, sseEvent, sseRetry } from "./save-event-rules";
import type { SaveSubscriber } from "./save-listener";

/** What a stream needs from the server: the listener, and the artifact's newest save time. Tests pass stand-ins. */
export interface SaveStreamDeps {
  listen: (artifactId: string, subscriber: SaveSubscriber) => Promise<() => void>;
  newestSave: (artifactId: string) => Promise<string | null>;
  lifetimeMs?: number;
}

const encoder = new TextEncoder();

/**
 * The live stream of one artifact's saves, for an editor that passed the
 * edit check. It says how long to wait before reconnecting, starts listening,
 * then says the newest save (`ready`), so a save made while the browser was
 * reconnecting is never missed, and then says each save as it lands
 * (`saved`). Only save times go out: the editor reads the content through
 * the usual edit check. It ends when the browser leaves, when the listener's
 * connection drops, and after `lifetimeMs`; the browser then opens a new one.
 * When listening could not start, it says to wait LIVE_FAILED_RETRY_MS first.
 */
export function saveStream(artifactId: string, signal: AbortSignal, deps: SaveStreamDeps): ReadableStream<Uint8Array> {
  let closed = false;
  let stop: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let close: () => void = () => undefined;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => { if (!closed) controller.enqueue(encoder.encode(text)); };
      close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        stop();
        try {
          controller.close();
        } catch {
          // The browser already went away.
        }
      };
      if (signal.aborted) {
        close();
        return;
      }
      signal.addEventListener("abort", close, { once: true });
      timer = setTimeout(close, deps.lifetimeMs ?? LIVE_STREAM_MS);
      send(sseRetry());
      try {
        const unsubscribe = await deps.listen(artifactId, { onSave: (savedAt) => { send(sseEvent("saved", { savedAt })); }, onLost: close });
        if (closed) {
          unsubscribe();
          return;
        }
        stop = unsubscribe;
        const newest = await deps.newestSave(artifactId);
        if (newest) send(sseEvent("ready", { savedAt: newest }));
      } catch (error) {
        console.error("[live] Save stream failed", error instanceof Error ? error.name : "unknown error");
        // The browser waits longer before it asks again, so a database that cannot be reached is not asked every few seconds.
        send(sseRetry(LIVE_FAILED_RETRY_MS));
        close();
      }
    },
    cancel() {
      close();
    },
  });
}
