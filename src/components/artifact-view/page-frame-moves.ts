/**
 * A running page keeps running when its frame is moved in the document.
 *
 * The router keeps the pages a reader left, hidden, for Back and Forward
 * (the layout router draws them as a list, the one on screen first). Each
 * time the reader goes to a page it kept, that list changes its order, and
 * React moves the pages in front of it with `insertBefore`. A frame that
 * is taken out of the document and put back loads again: the page starts
 * over, with nobody listening for it, and what the reader did in it is
 * gone. The owner's artifact page came back from Back, Forward, Back with
 * its page closed ("This page stopped answering") in December 2026.
 *
 * `moveBefore` moves a part of the document without taking it out, so a
 * frame inside keeps its page. React does not use it yet, so this makes
 * the two calls React moves with use it, for one case only: a part that
 * is in the document already (a move, never a first insert), is going to
 * an element of the same document, and holds a running page's frame.
 * Every other call, and every browser without `moveBefore`, is untouched;
 * there a moved frame still loads again, and PageWindow starts the page
 * anew when its page of the site is shown again (usePageHandshake in
 * page-frame.tsx). That covers a move to a parent that is not an element
 * too (the document itself, a shadow root): this site has neither above
 * a page frame, so they are left to the browser's own call.
 *
 * What such a move changes for everything else in the moved part: it is
 * never out of the document, so a custom element in it gets
 * `connectedMoveCallback` where it got `disconnectedCallback` and
 * `connectedCallback`, focus and running animations stay, and other
 * frames in it keep their documents as well. A MutationObserver still
 * sees the node removed and added.
 */

/** Set on Node.prototype once the two calls are replaced, so a module loaded twice (a dev reload) replaces them once. */
const installedMark = Symbol.for("artifacts.space/pages-kept-through-moves");

/** The two calls React moves a part of the document with, as functions that take the parent as `this`. */
interface PlainInserts {
  insertBefore: (this: Node, node: Node, child: Node | null) => Node;
  appendChild: (this: Node, node: Node) => Node;
}

/** Every frame in the document, kept up to date by the browser: none on most pages, so most moves are told apart in one step. */
let frames: HTMLCollectionOf<HTMLIFrameElement> | null = null;

/** Whether a part of this document holds a running page's frame (PageWindow in page-frame.tsx draws it). Costs the frames in the document, never the size of the part. */
function holdsRunningPage(part: Element): boolean {
  frames ??= document.getElementsByTagName("iframe");
  for (const frame of frames) {
    if (frame.dataset.slot === "page-frame" && part.contains(frame)) return true;
  }
  return false;
}

/** Whether putting `node` under `parent` only moves, within this document, a part of it that holds a running page. */
function movesRunningPage(parent: Element, node: Node): boolean {
  if (!(node instanceof Element) || !node.isConnected || !parent.isConnected) return false;
  if (node.ownerDocument !== document || parent.ownerDocument !== document) return false;
  return holdsRunningPage(node);
}

/** Moves `node` to before `before` under `parent` without taking it out of the document, when that is a move of a running page. False when it is not, or the browser refused: the caller then inserts as it always did. */
function movedInPlace(parent: Node, node: Node, before: Node | null): boolean {
  if (!(parent instanceof Element) || !movesRunningPage(parent, node)) return false;
  try {
    parent.moveBefore(node, before);
    return true;
  } catch {
    // Not a move the browser allows this way (`before` is not a child of the parent, say): the plain insert reports it as it always did.
    return false;
  }
}

/**
 * Makes a move of a running page in the document keep the page (see the
 * top of this file). Once per document, and for good: called when a page
 * frame is first on screen (PageWindow's layout effect), so a page of the
 * site without one changes nothing. Does nothing in a browser without
 * `moveBefore`.
 */
export function keepPagesThroughMoves(): void {
  if (typeof Element === "undefined" || !("moveBefore" in Element.prototype) || installedMark in Node.prototype) return;
  // The browser's own two calls, read before they are replaced.
  const plain: PlainInserts = Node.prototype;
  const { insertBefore, appendChild } = plain;
  Object.defineProperty(Node.prototype, installedMark, { value: true });
  Node.prototype.insertBefore = function insertBeforeKeepingPages<T extends Node>(this: Node, node: T, child: Node | null): T {
    if (!movedInPlace(this, node, child)) insertBefore.call(this, node, child);
    return node;
  };
  Node.prototype.appendChild = function appendChildKeepingPages<T extends Node>(this: Node, node: T): T {
    if (!movedInPlace(this, node, null)) appendChild.call(this, node);
    return node;
  };
}
