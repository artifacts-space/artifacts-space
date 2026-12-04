import { pageMessages } from "./rules";

/** What a frame document says once it has loaded and waits for the site: "ready" for the page itself, "opened" at another page of its site. */
export type WaitingWord = "ready" | "opened";

/** A message as the note taker reads it: what was said, by which window, from which origin. */
export interface HeardMessage {
  data: unknown;
  source: unknown;
  origin: string;
}

/** How the note taker reads a frame: the window it holds now, and the origin it loads from (null when it has none). */
export interface FrameReader<Frame> {
  windowOf: (frame: Frame) => unknown;
  originOf: (frame: Frame) => string | null;
}

/** The word a message from a frame document waits on, or null for any other message. */
export function waitingWord(data: unknown): WaitingWord | null {
  if (typeof data !== "object" || data === null || !("type" in data)) return null;
  if (data.type === pageMessages.ready) return "ready";
  return data.type === pageMessages.opened ? "opened" : null;
}

/**
 * The notes of what frame documents said while nobody heard them, kept
 * apart from the document so the rules are tested without a browser
 * (page-frame-ready.ts wires them to it, and says why they exist).
 *
 * - `note`: a waiting word is noted for a frame only when it came from the
 *   window that frame holds and from the origin it loads from, and only
 *   while that frame's own side does not listen. A later word replaces an
 *   earlier one: each frame document says its word once, so the last word
 *   is the word of the document the frame holds now.
 * - `listen`: the frame's own side listens from now on. Returns the word
 *   noted for it, once, or null.
 * - `stop`: the frame's own side stops listening, so words are noted again.
 */
export function frameNotes<Frame extends object>({ windowOf, originOf }: FrameReader<Frame>) {
  const listened = new WeakSet<Frame>();
  const unheard = new WeakMap<Frame, WaitingWord>();
  return {
    note(frames: Iterable<Frame>, message: HeardMessage): void {
      const word = waitingWord(message.data);
      if (word === null) return;
      for (const frame of frames) {
        if (windowOf(frame) === message.source && !listened.has(frame) && originOf(frame) === message.origin) unheard.set(frame, word);
      }
    },
    listen(frame: Frame): WaitingWord | null {
      listened.add(frame);
      const word = unheard.get(frame) ?? null;
      unheard.delete(frame);
      return word;
    },
    stop(frame: Frame): void {
      listened.delete(frame);
    },
  };
}
