import { pageMessages } from "@/lib/page-host/rules";

/**
 * A frame document's "ready" that nobody heard.
 *
 * The site's side of a page frame listens from effects (usePageHandshake in
 * page-frame.tsx), and the router turns a page's effects off while it keeps
 * that page, hidden, for Back. A frame that loads its document again then
 * (a browser without `moveBefore` does, when React moves the hidden page:
 * page-frame-moves.ts; a page can also reload itself) says "ready" to
 * nobody, and waits for a page that never comes: the reader came back to a
 * blank frame.
 *
 * So one listener for the whole document, which no effect turns off, keeps
 * note of each page frame whose "ready" came while its own side was not
 * listening. When that side listens again, it takes the note and answers
 * as it would have. Only "ready" counts: a frame also fires `load` when a
 * slow image of the page arrives, and that is no new document.
 */

/** A running page's frame (PageWindow in page-frame.tsx draws it). */
const pageFrameSelector = "iframe[data-slot=page-frame]";

/** The page frames whose own side listens now. */
const listened = new WeakSet<HTMLIFrameElement>();
/** The page frames whose frame document said "ready" while their own side did not listen. */
const unheard = new WeakSet<HTMLIFrameElement>();
/** Whether the document's listener is on. Per module: a dev reload starts again with empty notes, and the old listener's notes are read by nobody. */
let noting = false;

/** Whether a message is a frame document's "ready". */
function isReady(data: unknown): boolean {
  return typeof data === "object" && data !== null && "type" in data && data.type === pageMessages.ready;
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
 * Notes the page frame a "ready" came from, when its own side is not
 * listening. From that frame's window and its page host's origin only, as
 * the site's side takes it (the page shares both, and could say "ready"
 * itself: it then gets its own HTML again, which it can do anyway).
 */
function noteUnheard(event: MessageEvent<unknown>) {
  if (!isReady(event.data)) return;
  for (const frame of document.querySelectorAll<HTMLIFrameElement>(pageFrameSelector)) {
    if (frame.contentWindow === event.source && !listened.has(frame) && originOf(frame) === event.origin) unheard.add(frame);
  }
}

/**
 * The site's side of `frame` listens from now on. True when the frame
 * document said "ready" while it did not: the caller answers that now.
 */
export function listenToFrame(frame: HTMLIFrameElement): boolean {
  if (!noting) {
    noting = true;
    window.addEventListener("message", noteUnheard);
  }
  listened.add(frame);
  return unheard.delete(frame);
}

/** The site's side of `frame` stops listening: its page of the site was put away, or the frame is gone. */
export function stopListeningToFrame(frame: HTMLIFrameElement): void {
  listened.delete(frame);
}
