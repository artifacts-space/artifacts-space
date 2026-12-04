import type { ArtifactKind } from "@/lib/artifact-types";
import type { FileDto } from "@/lib/files/types";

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

/**
 * The formats whose rendered view the locked page draws itself, as the
 * unlocked page does. Each holds something a second draw would lose or load
 * again: a web page's frame, a diagram's drawing, a board's place, a
 * file's player.
 */
const keptKinds: ReadonlySet<string> = new Set(["html", "svg", "mermaid", "canvas", "file"]);

/**
 * Whether a format keeps its rendered view when editing unlocks. The locked
 * page then draws that view where the unlocked one will, under an Edit
 * source that waits, so on the first unlock the view is not drawn a second
 * time (a web page would load again, and lose what the reader did in it)
 * and nothing under it moves. Only the first unlock: a page that was put
 * away and came back (Back) is locked again on the copy the server read for
 * it, which can be older than the last save, so a web page there still
 * loads again for each copy that differs, as it did before this rule.
 * An interface is not one: whether it opens in the block editor depends on
 * its content. Nor is JSON: see lockedBodyFor.
 */
export function keepsRenderedView(kind: string): boolean {
  return keptKinds.has(kind);
}

/** The artifact as the server read it for a page: what the body of a locked page draws from. */
export interface BodyReadCopy {
  kind: ArtifactKind;
  content: string;
  language: string;
  title: string;
  files: readonly FileDto[];
  /** The artifact's public id. */
  pageKey: string;
}

/** How the artifact page draws the body until the editable copy has loaded (InlineBody's `read` and `underSource`). */
export interface LockedBody {
  /** Set when the page draws the view itself from this copy, through the unlocked page's components (keepsRenderedView). Null when the server's own view shows. */
  read: BodyReadCopy | null;
  /** The view sits under an Edit source that waits, where the unlocked page has it, so nothing moves when editing unlocks. */
  underSource: boolean;
}

const serverView: LockedBody = { read: null, underSource: false };

/**
 * How the artifact page draws this viewer's body until the editable copy
 * has loaded. Only someone who may edit, and is served the latest save,
 * waits for one; everyone else gets the server's view alone, and never the
 * copy. A format that keeps its rendered view is drawn from the copy. JSON
 * keeps the server's view, which arrives colored (the browser's own draw
 * starts plain), with the row of Edit source held above it. The formats
 * edited in place, and an interface, keep the server's view as it is.
 */
export function lockedBodyFor(viewer: { canEdit: boolean; versionId: string | null }, copy: BodyReadCopy): LockedBody {
  if (!viewer.canEdit || viewer.versionId !== null) return serverView;
  if (keepsRenderedView(copy.kind)) return { read: copy, underSource: true };
  return copy.kind === "json" ? { read: null, underSource: true } : serverView;
}
