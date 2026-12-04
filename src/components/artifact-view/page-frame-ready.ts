import { frameNotes, type WaitingWord } from "@/lib/page-host/frame-notes";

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

/** A running page's frame (PageWindow in page-frame.tsx draws it). */
const pageFrameSelector = "iframe[data-slot=page-frame]";

/** The origin a frame's `src` loads from, or null when it has none. */
function originOf(frame: HTMLIFrameElement): string | null {
  try {
    return new URL(frame.src).origin;
  } catch {
    return null;
  }
}

/**
 * The notes, by page frame. A word counts from that frame's window and its
 * page host's origin only, as the site's side takes it (the page shares
 * both, and could say the word itself: it then gets its own HTML, or its
 * own files address, again, which it has anyway). The rules are in
 * frame-notes.ts, with their tests.
 */
const notes = frameNotes<HTMLIFrameElement>({ windowOf: (frame) => frame.contentWindow, originOf });
/** Whether the document's listener is on. Per module: a dev reload starts again with empty notes, and the old listener's notes are read by nobody. */
let noting = false;

/** Notes the page frame a waiting word came from, when its own side is not listening. */
function noteUnheard(event: MessageEvent<unknown>) {
  notes.note(document.querySelectorAll<HTMLIFrameElement>(pageFrameSelector), event);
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
  return notes.listen(frame);
}

/** The site's side of `frame` stops listening: its page of the site was put away, or the frame is gone. */
export function stopListeningToFrame(frame: HTMLIFrameElement): void {
  notes.stop(frame);
}
