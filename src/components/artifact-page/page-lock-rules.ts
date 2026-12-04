/**
 * The artifact page's saved copy is null while the page is locked to its read
 * view: before its editable copy first loads, and again after the page was put
 * away and came back (edit-surface.tsx). Only loading that copy unlocks it.
 */

/**
 * What a save's answer makes of the saved copy. A locked page stays locked: a
 * save sent as the page was put away can answer after it came back, and
 * unlocking on it would show the old draft just before the loaded copy
 * replaces it, dropping whatever was typed in between.
 */
export function savedCopyAfterSave<T>(current: T | null, answer: T): T | null {
  return current === null ? null : answer;
}

/** The formats with no editor of their own in place: each shows its rendered view, with Edit source over it. */
const renderedKinds: ReadonlySet<string> = new Set(["html", "json", "svg", "mermaid", "canvas", "file"]);

/**
 * Whether a format keeps its rendered view when editing unlocks: a web page
 * in its frame, a diagram, a canvas board. The locked page then draws that
 * view where the unlocked one will, under an Edit source that waits, so the
 * view is never drawn a second time (a web page would load again, and lose
 * what the reader did in it) and nothing under it moves. An interface is
 * not one: whether it opens in the block editor depends on its content.
 */
export function keepsRenderedView(kind: string): boolean {
  return renderedKinds.has(kind);
}
