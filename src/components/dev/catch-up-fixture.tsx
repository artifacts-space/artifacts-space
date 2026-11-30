"use client";

import { useCallback, useRef, type ReactNode } from "react";

import { CatchUpProvider, type CatchUpLoader, type SaveListen } from "@/components/app/artifact-editor/use-catch-up";
import { useNoteOwnSave } from "@/components/artifact-page/page-editor-chrome";
import type { ArtifactDto } from "@/lib/artifact-types";
import type { ChangedBy } from "@/lib/edits/edit-conflict-rules";

import { fixtureArtifact, shortUi } from "./fixture-content";

/*
 * Development only: "did it move on?" answered without a server, for
 * e2e/catch-up.spec.ts and e2e/live-saves.spec.ts. The first check finds
 * that an agent saved the artifact; later checks find nothing newer. Every
 * check is counted on the window, and `fixtureAnnounceSave` stands in for
 * the server's live stream saying a save landed.
 */

declare global {
  interface Window {
    /** How many times a fixture's editor asked whether its artifact moved on. */
    fixtureCatchUpChecks?: number;
    /** Says to the fixture's editor that a save landed now, as the live stream of saves would; undefined while nothing listens. */
    fixtureAnnounceSave?: (() => void) | undefined;
    /** How many times a fixture's editor opened its live stream of saves. */
    fixtureLiveStreams?: number;
  }
}

const byAgent: ChangedBy = { handle: "fixture", harness: { id: "claude-code", name: "Claude Code" } };

/**
 * A loader whose first check for an artifact `saveOf` knows returns the
 * agent's save of it (`saveOf(id, 1)`). With `again`, every check finds a
 * newer one (`saveOf(id, 2)`, then 3, and so on).
 */
function useAgentSave(saveOf: (artifactId: string, count: number) => ArtifactDto | null, again = false): CatchUpLoader {
  const saves = useRef(0);
  return useCallback((artifactId) => {
    window.fixtureCatchUpChecks = (window.fixtureCatchUpChecks ?? 0) + 1;
    const saved = again || saves.current === 0 ? saveOf(artifactId, saves.current + 1) : null;
    if (!saved) return Promise.resolve(null);
    saves.current += 1;
    return Promise.resolve({ artifact: { ...saved, updatedAt: new Date().toISOString() }, changedBy: byAgent });
  }, [saveOf, again]);
}

/** Stands in for the live stream: the test calls window.fixtureAnnounceSave() to say a save landed now. */
const listenInWindow: SaveListen = (_publicId, onSaved) => {
  window.fixtureLiveStreams = (window.fixtureLiveStreams ?? 0) + 1;
  const announce = () => { onSaved(new Date(Date.now() + 1000).toISOString()); };
  window.fixtureAnnounceSave = announce;
  return () => { if (window.fixtureAnnounceSave === announce) window.fixtureAnnounceSave = undefined; };
};

/** The paragraph the fixture's "agent" adds to the end of a document. */
export const AGENT_PARAGRAPH = "The agent added this paragraph.";

/** The paragraph the fixture's "agent" adds on its `count`th save of a document: the first is AGENT_PARAGRAPH. */
export function agentParagraph(count: number): string {
  return count === 1 ? AGENT_PARAGRAPH : `The agent added paragraph ${String(count)}.`;
}

/** What the fixture's "agent" does to an artifact it knows: a canvas loses a frame and renames another, a document gains a paragraph per save. */
function agentSaveOf(artifact: ArtifactDto, count: number): ArtifactDto | null {
  if (artifact.kind === "canvas") return { ...artifact, content: canvasAfterAgent(artifact.content) };
  if (artifact.kind !== "markdown") return null;
  const added = Array.from({ length: count }, (_, index) => agentParagraph(index + 1)).join("\n\n");
  return { ...artifact, content: `${artifact.content.trimEnd()}\n\n${added}\n` };
}

/** What the fixture's "agent" does to a canvas: renames the second frame and removes the third. */
function canvasAfterAgent(content: string): string {
  const canvas = JSON.parse(content) as { frames: { id: string; name: string }[] };
  const frames = canvas.frames.filter((frame) => frame.id !== "ticket").map((frame) => (frame.id === "inbox" ? { ...frame, name: "2. Inbox, triaged" } : frame));
  return JSON.stringify({ ...canvas, frames }, null, 2);
}

/** Which stand-in the artifact page's fixture uses: an agent's save (`agent-again`: a newer one on every check), or a server that holds this tab's own cover save. */
export type FixtureCatchUp = "agent" | "agent-again" | "own-save" | null;

/** When the fixture's "cover save" happened: after the copy the editor holds. */
const coverSavedAt = "2026-11-07T12:20:00.000Z";

/**
 * A server whose newest save of the artifact is this tab's own cover save:
 * the content is the same, only the time moved on. A check from that time
 * finds nothing newer; a check from any other time gets the row back, as
 * the real action would answer.
 */
function useServerWithCoverSave(artifact: ArtifactDto): CatchUpLoader {
  return useCallback((artifactId, knownUpdatedAt) => {
    window.fixtureCatchUpChecks = (window.fixtureCatchUpChecks ?? 0) + 1;
    if (artifactId !== artifact.id || knownUpdatedAt === coverSavedAt) return Promise.resolve(null);
    return Promise.resolve({ artifact: { ...artifact, updatedAt: coverSavedAt }, changedBy: { handle: "fixture", harness: null } });
  }, [artifact]);
}

/** Stands in for the cover picker: tells the page that this tab saved the cover, as the real action does. */
function SaveCoverButton({ artifact }: { artifact: ArtifactDto }) {
  const noteOwnSave = useNoteOwnSave();
  return <button type="button" className="mb-4 rounded-md border px-3 py-1 text-sm" onClick={() => { noteOwnSave({ savedFrom: artifact.updatedAt, savedAt: coverSavedAt }); }}>Save a cover (fixture)</button>;
}

function OwnCoverSave({ artifact, children }: { artifact: ArtifactDto; children: ReactNode }) {
  const loader = useServerWithCoverSave(artifact);
  return <CatchUpProvider loader={loader}><SaveCoverButton artifact={artifact} />{children}</CatchUpProvider>;
}

function AgentSave({ artifact, again, children }: { artifact: ArtifactDto; again: boolean; children: ReactNode }) {
  const saveOf = useCallback((artifactId: string, count: number) => (artifactId === artifact.id ? agentSaveOf(artifact, count) : null), [artifact]);
  const loader = useAgentSave(saveOf, again);
  return <CatchUpProvider loader={loader} listen={listenInWindow}>{children}</CatchUpProvider>;
}

/**
 * The artifact page's fixture. `agent`: an agent's save of this canvas or
 * document waits for the editor's first check, and the test can announce it. `own-save`: the server holds this
 * tab's own cover save, and a button makes that save. null: no loader, as
 * on a page that never turned catching up on.
 */
export function PageCatchUp({ artifact, mode, children }: { artifact: ArtifactDto; mode: FixtureCatchUp; children: ReactNode }) {
  if (mode === "agent" || mode === "agent-again") return <AgentSave artifact={artifact} again={mode === "agent-again"}>{children}</AgentSave>;
  if (mode === "own-save") return <OwnCoverSave artifact={artifact}>{children}</OwnCoverSave>;
  return children;
}

/** The interface the workspace fixture's "agent" saves over the Long ui fixture: a short launch plan. */
function workspaceAgentSave(artifactId: string): ArtifactDto | null {
  if (artifactId !== "fixture-ui") return null;
  return fixtureArtifact({ id: "fixture-ui", kind: "ui", title: "Long ui fixture", content: shortUi(), publicId: "fixtureworkspace0000ui" });
}

/** The /app fixture: an agent's save of the Long ui fixture waits for its editor's first check. */
export function WorkspaceAgentSave({ children }: { children: ReactNode }) {
  const loader = useAgentSave(workspaceAgentSave);
  return <CatchUpProvider loader={loader}>{children}</CatchUpProvider>;
}
