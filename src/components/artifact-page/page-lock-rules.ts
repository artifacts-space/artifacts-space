import type { ArtifactKind } from "@/lib/artifact-types";
import type { FileDto } from "@/lib/files/types";
import type { SyntaxLine } from "@/lib/syntax/tokens";

/**
 * The artifact page is locked to its read view before its editable copy first
 * loads (there is no saved copy yet), and again after the page was put away
 * and came back (edit-surface.tsx). Only loading that copy unlocks it.
 */

/**
 * What a save's answer makes of the saved copy. It never unlocks a page:
 * a page with no copy yet stays without one, since only loading the
 * editable copy unlocks it. A page locked again holds its lock apart from
 * the copy (usePageEditor), so there the copy takes the answer and the
 * page stays locked: a save sent as the page was put away can answer after
 * it came back, and unlocking on it would show the old draft just before
 * the loaded copy replaces it, dropping whatever was typed in between.
 */
export function savedCopyAfterSave<T>(current: T | null, answer: T): T | null {
  return current === null ? null : answer;
}

/**
 * The formats with no editor of their own in place. Each shows its rendered
 * view under Edit source, and most hold something a second draw would lose
 * or load again: a web page's frame, a diagram's drawing, a board's place,
 * a file's player, where the reader was in long JSON.
 */
const keptKinds: ReadonlySet<string> = new Set(["html", "json", "svg", "mermaid", "canvas", "file"]);

/**
 * Whether a format keeps its rendered view when editing unlocks. The locked
 * page then draws that view where the unlocked one will, under an Edit
 * source that waits, so on the first unlock the view is not drawn a second
 * time (a web page would load again, and lose what the reader did in it)
 * and nothing under it moves. A page that was put away and came back
 * (Back) is locked again, and draws what it showed when it was put away
 * (lockedBodyCopy), so the view stays through that too.
 * An interface is not one: whether it opens in the block editor depends on
 * its content.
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
  /**
   * JSON only: the lines of its pretty print as the server colored them (WaitingBody). A view drawn in a client
   * component has no highlighter and would start plain; with these it is colored from the first draw, for as
   * long as the content is the one the server read.
   */
  lines?: SyntaxLine[] | undefined;
}

/**
 * The copy the artifact page hands the body to draw until the editable copy
 * has loaded, or null when the server's own view shows. Only someone who
 * may edit, and is served the latest save, waits for an editable copy;
 * everyone else gets the server's view, and never the copy. Among editors,
 * only a format that keeps its rendered view is drawn from the copy: the
 * formats edited in place, and an interface, keep the server's view.
 */
export function lockedReadCopy(viewer: { canEdit: boolean; versionId: string | null }, copy: BodyReadCopy): BodyReadCopy | null {
  if (!viewer.canEdit || viewer.versionId !== null) return null;
  return keepsRenderedView(copy.kind) ? copy : null;
}

/**
 * What a locked body draws. Before the page first unlocks: what the server
 * read (`read`; null when the body is the server's own view, and then
 * nothing is drawn from a copy). Locked again, after the page was put away
 * and came back: what it showed when it was put away (`shown`: the draft,
 * with the saved copy's files), never the server's copy, which can be
 * older than the draft. The view then stays exactly as the reader left it
 * until the editable copy arrives, and a web page loads again only when
 * that copy differs. A draft whose format no longer keeps its rendered
 * view falls back to what the server read. The server's colors (`lines`)
 * stay for as long as the content is the content the server colored.
 */
export function lockedBodyCopy(read: BodyReadCopy | null | undefined, shown: BodyReadCopy | null): BodyReadCopy | null {
  if (!read) return null;
  if (!shown || !keepsRenderedView(shown.kind)) return read;
  return { ...shown, lines: shown.content === read.content ? read.lines : undefined };
}
