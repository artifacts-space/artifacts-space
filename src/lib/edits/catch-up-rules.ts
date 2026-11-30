import type { FrameChanges } from "@/lib/canvas/frame-changes";

import type { ChangedBy } from "./edit-conflict-rules";

/*
 * Catching up: an open artifact shows a newer save (an agent's, or the
 * person's own from another tab) without a reload, in every format. The
 * editor asks the server whether the artifact moved on when its tab comes
 * back (focus, or the tab becoming visible) and when the server says a save
 * landed (src/lib/live), never on a timer. A newer save waits while the
 * person has unsaved changes (their own save settles it) and while they are
 * typing (`holdsNewer`). These are the decisions; the hook is
 * src/components/app/artifact-editor/use-catch-up.tsx.
 */

/** Focus and visibility often arrive together: a second signal this soon after a check is dropped. A save the server announced is never dropped. */
export const CATCH_UP_GAP_MS = 5000;

/** A check that has not answered after this long no longer blocks the next one (a hung connection, a tab that slept). */
export const CATCH_UP_STALE_MS = 30_000;

/**
 * How long after their last change a person counts as typing. A newer save
 * that arrives then waits (the notice offers it at once), so the content
 * never changes under the caret mid-sentence; it shows once they pause.
 */
export const ACTIVE_EDIT_MS = 15_000;

export interface CatchUpCheck {
  /** The artifact is saved: a blank page that was never saved has nothing newer. */
  stored: boolean;
  /** The tab is visible. */
  visible: boolean;
  /** The editor holds changes that are not saved, or a save is on its way. */
  unsaved: boolean;
  /** A check is running. */
  running: boolean;
  /** When the last check started (ms since the epoch), or null. */
  lastStartedAt: number | null;
  /** The server announced a newer save: the gap after the last check does not apply. */
  heard?: boolean;
  now: number;
}

/**
 * Whether a return to the tab, or an announced save, starts a check. Never
 * with unsaved changes: a newer save must not replace what the person has
 * typed, and their own save settles it (it goes through over an agent's, or
 * offers the other person's version). An announced save that arrives while
 * a check runs is asked again once that check ends (the hook keeps it).
 */
export function shouldCatchUp(check: CatchUpCheck): boolean {
  if (!check.stored || !check.visible || check.unsaved) return false;
  if (check.lastStartedAt === null) return !check.running;
  const waited = check.now - check.lastStartedAt;
  if (check.running) return waited >= CATCH_UP_STALE_MS;
  return check.heard === true || waited >= CATCH_UP_GAP_MS;
}

/**
 * Whether a newer save waits instead of showing: the person changed the
 * artifact in the last ACTIVE_EDIT_MS in a window that has the focus. A
 * person who went to another window to ask an agent for a change is not
 * typing, so the change shows as it lands.
 */
export function holdsNewer(input: { editedAt: number | null; focused: boolean; now: number }): boolean {
  if (!input.focused || input.editedAt === null) return false;
  return input.now - input.editedAt < ACTIVE_EDIT_MS;
}

/** When a held save should be asked for again: once the person has paused for ACTIVE_EDIT_MS. */
export function holdEndsIn(editedAt: number | null, now: number): number {
  if (editedAt === null) return 0;
  return Math.max(0, editedAt + ACTIVE_EDIT_MS - now);
}

/** What the editor held at one moment: which artifact, the newest save of it this tab knows, and whether it has unsaved changes. */
export interface EditorMoment {
  artifactId: string;
  knownUpdatedAt: string;
  unsaved: boolean;
}

/**
 * Whether an answer may still be taken: the editor is where it was when it
 * asked. An answer that arrives after the person typed, after their own save
 * moved the editor on, or after another artifact opened is dropped; the next
 * return to the tab asks again.
 */
export function takesAnswer(asked: EditorMoment, now: EditorMoment, answeredId: string | null): boolean {
  if (answeredId !== asked.artifactId || now.artifactId !== asked.artifactId) return false;
  return !now.unsaved && now.knownUpdatedAt === asked.knownUpdatedAt;
}

/** Who saved, as the notice names them: the agent's harness, the person's handle, or "Someone". */
function whoSaved(changedBy: ChangedBy | null): string {
  if (changedBy?.harness) return changedBy.harness.name;
  return changedBy?.handle ? `@${changedBy.handle}` : "Someone";
}

/** How many frame names the notice spells out before it counts the rest. */
const NAMED_FRAMES = 3;

function frameCount(count: number): string {
  return count === 1 ? "1 frame" : `${String(count)} frames`;
}

/** "A, B, and C", with the rest counted: frame names are the canvas's own words, shown as plain text. */
function nameList(names: readonly string[]): string {
  const shown = names.slice(0, NAMED_FRAMES).map((name) => `"${name}"`);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")}, and ${String(rest)} more`;
  if (shown.length <= 2) return shown.join(" and ");
  return `${shown.slice(0, -1).join(", ")}, and ${shown[shown.length - 1] ?? ""}`;
}

/** What changed on a canvas, in words, and where to look. */
function canvasWords(who: string, frames: FrameChanges): string {
  const removed = frames.removed > 0 ? `removed ${frameCount(frames.removed)}` : "";
  const names = frames.changed.map((frame) => frame.name);
  if (names.length === 0) return removed ? `${who} ${removed}.` : `${who} changed this canvas. This is the new version.`;
  const changed = names.length === 1 ? `changed the frame ${nameList(names)}` : `changed ${frameCount(names.length)}: ${nameList(names)}`;
  const look = names.length === 1 ? "It is outlined below." : "They are outlined below.";
  return `${who} ${changed}${removed ? `, and ${removed}` : ""}. ${look}`;
}

/** What the notice calls the artifact. */
function kindNoun(kind: string): string {
  if (kind === "ui") return "interface";
  if (kind === "markdown") return "document";
  return kind === "canvas" ? "canvas" : "artifact";
}

/** The notice while a newer save waits for the person to pause typing. */
export function heldWords(changedBy: ChangedBy | null): string {
  return `${whoSaved(changedBy)} saved a newer version while you were typing. It shows when you pause.`;
}

/**
 * The notice a person reads after their open artifact took a newer save:
 * who saved, what changed, and where to look. `frames` is for a canvas.
 */
export function catchUpWords(input: { kind: string; changedBy: ChangedBy | null; frames: FrameChanges | null }): string {
  const who = whoSaved(input.changedBy);
  if (input.kind === "canvas" && input.frames) return canvasWords(who, input.frames);
  return `${who} changed this ${kindNoun(input.kind)}. This is the new version.`;
}
