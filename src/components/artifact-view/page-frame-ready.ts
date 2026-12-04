import { pageMessages } from "@/lib/page-host/rules";

/**
 * What a frame document said when nobody heard it.
 *
 * The site's side of a page frame listens from effects (usePageHandshake in
 * page-frame.tsx), and the router turns a page's effects off while it keeps
 * that page, hidden, for Back. A frame that loads its document again then
 * (a browser without `moveBefore` does, when React moves the hidden page:
 * page-frame-moves.ts; a page can also reload itself) says "ready" to
 * nobody, or "opened" at another page of its site, and waits for an
 * answer that never comes: the reader came back to a blank frame.
 *
 * So one listener for the whole document, which no effect turns off, keeps
 * note of each page frame whose word came while its own side was not
 * listening. When that side listens again, it takes the note and answers
 * as it would have. Only these two words count: a frame also fires `load`
 * when a slow image of the page arrives, and that is no new document.
 */

/** What a frame document says once it has loaded and waits for the site: "ready" for the page itself, "opened" at another page of its site. */
export type WaitingWord = "ready" | "opened";

/** A running page's frame (PageWindow in page-frame.tsx draws it). */
const pageFrameSelector = "iframe[data-slot=page-frame]";

/** The page frames whose own side listens now. */
const listened = new WeakSet<HTMLIFrameElement>();
/** The page frames whose frame document waits on a word their own side did not hear: the last one it said. */
const unheard = new WeakMap<HTMLIFrameElement, WaitingWord>();
/** Whether the document's listener is on. Per module: a dev reload starts again with empty notes, and the old listener's notes are read by nobody. */
let noting = false;

/** The word a message from a frame document waits on, or null for any other message. */
function waitingWord(data: unknown): WaitingWord | null {
  if (typeof data !== "object" || data === null || !("type" in data)) return null;
  if (data.type === pageMessages.ready) return "ready";
  return data.type === pageMessages.opened ? "opened" : null;
}

/** The origin a frame's `src` loads from, or null when it has none. */
function originOf(frame: HTMLIFrameElement): string | null {
  try {
    return new URL(frame.src).origin;
  } catch {
    return null;
  }
}

/**
 * Notes the page frame a waiting word came from, when its own side is not
 * listening. From that frame's window and its page host's origin only, as
 * the site's side takes it (the page shares both, and could say the word
 * itself: it then gets its own HTML, or its own files address, again,
 * which it has anyway).
 */
function noteUnheard(event: MessageEvent<unknown>) {
  const word = waitingWord(event.data);
  if (word === null) return;
  for (const frame of document.querySelectorAll<HTMLIFrameElement>(pageFrameSelector)) {
    if (frame.contentWindow === event.source && !listened.has(frame) && originOf(frame) === event.origin) unheard.set(frame, word);
  }
}

/**
 * The site's side of `frame` listens from now on. Returns the word the
 * frame document waits on, when it said one while that side did not
 * listen: the caller answers it now. Null when it waits on nothing.
 */
export function listenToFrame(frame: HTMLIFrameElement): WaitingWord | null {
  if (!noting) {
    noting = true;
    window.addEventListener("message", noteUnheard);
  }
  listened.add(frame);
  const word = unheard.get(frame) ?? null;
  unheard.delete(frame);
  return word;
}

/** The site's side of `frame` stops listening: its page of the site was put away, or the frame is gone. */
export function stopListeningToFrame(frame: HTMLIFrameElement): void {
  listened.delete(frame);
}
