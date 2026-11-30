"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import type { ArtifactDto, ArtifactListItemDto, ShareableArtifactDto } from "@/lib/artifact-types";
import { elsewhereName, listedInWorkspace, movedMessage, moveHref, openLabel, returnedMessage, undoResult, type HomeMove } from "@/lib/sharing/home-move-rules";

import { useShareActions } from "./share-actions";
import { undoApplies } from "./share-options";
import { useShareTeams, type ShareTeam } from "./share-teams-context";
import { announceSharingChanged } from "./sharing-events";

/**
 * A workspace lists only the artifacts whose home it is
 * (src/lib/sharing/home-move-rules.ts). So a sharing change can move the
 * open artifact out of the list. This is what the workspace tells the
 * pieces under it: which workspace it is, and where a share control reports
 * a move, so the workspace can say where the artifact went.
 */
export interface WorkspaceHome {
  /** The shared team whose workspace this is, or null for Personal. */
  scopeTeamId: string | null;
  viewerId: string;
  /** Called after a save that moved an artifact to another workspace, with its sharing before and the saved artifact. */
  moved: (before: ShareableArtifactDto, after: ArtifactDto, move: HomeMove) => void;
  /**
   * Takes a sharing save made outside the artifact's pane (a row's "Move to
   * team") into the list, and into the pane when that artifact is open, as
   * the pane's own Share dialog would.
   */
  answered: (artifact: ArtifactDto) => void;
}

const WorkspaceHomeContext = createContext<WorkspaceHome | null>(null);

/** Provides the workspace to the list rows and share controls below it. */
export function WorkspaceHomeProvider({ home, children }: { home: WorkspaceHome; children: React.ReactNode }) {
  return <WorkspaceHomeContext value={home}>{children}</WorkspaceHomeContext>;
}

/** The workspace around a share control, or null on a page with no list (the artifact's own page). */
export function useWorkspaceHome(): WorkspaceHome | null {
  return use(WorkspaceHomeContext);
}

/**
 * The other workspace a list row names, or null for a row at home. Only an
 * artifact a link opened here can be from another workspace; its row says
 * which, so a list never seems to hold what it does not.
 */
export function useRowWorkspace(artifact: ArtifactListItemDto): string | null {
  const home = use(WorkspaceHomeContext);
  const teams = useShareTeams();
  if (!home) return null;
  const own = artifact.authorId === home.viewerId || artifact.actsForAuthor === true;
  return elsewhereName({ visibility: artifact.visibility, teamId: artifact.teamId, own }, teams, home.scopeTeamId);
}

const connectionError = "Something went wrong. Check your connection and try again.";

/** The toast after an Undo that moved nothing: the server filed a request this time, or only saved. */
function stayedText(status: "applied" | "pending"): string {
  return status === "pending" ? "Request sent. An owner or admin will review it." : "Sharing saved.";
}

interface HomeMovesOptions {
  teams: readonly ShareTeam[];
  scopeTeam: ShareTeam | null;
  viewerId: string;
  /** The workspace's path: /app, or the fixture's page. */
  listPath: string;
  /** Puts an artifact an undone move brought back into the list again, and opens it. */
  onReturned: (artifact: ArtifactDto) => void;
  /** Takes any other answer of an Undo, or of a row's move, into the list: the artifact as it is now, which may leave this workspace. */
  onChanged: (artifact: ArtifactDto) => void;
}

/**
 * The workspace's side of a move. After a sharing change moved an artifact
 * to another workspace, a toast says where it went, with "Open in <name>"
 * (that workspace, with the artifact open) and Undo where putting the
 * sharing back applies at once. Undo saves the sharing it had through the
 * same action as the Share dialog, so the server decides again, and what
 * the toast then says is read from the server's answer (undoResult).
 * `returned` holds the artifacts Undo brought back, and those a row's menu
 * saved, as the server answered them, until a later save of theirs
 * (`settle`): the pane's own copy is older.
 */
export function useHomeMoves({ teams, scopeTeam, viewerId, listPath, onReturned, onChanged }: HomeMovesOptions) {
  const router = useRouter();
  const actions = useShareActions();
  const scopeTeamId = scopeTeam?.id ?? null;
  const here = scopeTeam?.name ?? null;
  const [returned, setReturned] = useState<ReadonlyMap<string, ArtifactDto>>(() => new Map());

  /** The toast for an artifact that is now in another workspace: where it went, and the way there. */
  const sayMoved = useCallback((artifact: ArtifactDto, move: HomeMove, undo?: () => void) => {
    toast.success(movedMessage(artifact.title, move), {
      duration: 10_000,
      action: { label: openLabel(move), onClick: () => { router.push(moveHref(listPath, move, artifact.publicId)); } },
      ...(undo ? { cancel: { label: "Undo", onClick: undo } } : {}),
    });
  }, [router, listPath]);

  const undo = useCallback(async (before: ShareableArtifactDto, after: ArtifactDto) => {
    try {
      const teamId = before.visibility === "private" ? null : before.teamId;
      const result = await actions.share(before.id, { visibility: before.visibility, teamId, comments: before.comments });
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      const { artifact, status } = result.data;
      // Whatever the status: an undo whose move applied can still report "pending" for its comments (see saveChoice).
      announceSharingChanged(before.publicId);
      const outcome = undoResult(after, artifact, teams, scopeTeamId);
      if (outcome.kind === "returned") {
        setReturned((current) => new Map(current).set(artifact.id, artifact));
        onReturned(artifact);
        toast.success(returnedMessage(artifact.title, here));
        return;
      }
      onChanged(artifact);
      if (outcome.kind === "elsewhere") sayMoved(artifact, outcome.move);
      else toast.success(stayedText(status));
    } catch {
      toast.error(connectionError);
    }
  }, [actions, teams, scopeTeamId, here, onReturned, onChanged, sayMoved]);

  const moved = useCallback((before: ShareableArtifactDto, after: ArtifactDto, move: HomeMove) => {
    const undoable = undoApplies(before, teams) ? () => void undo(before, after) : undefined;
    // An artifact a link opened here can move into this workspace: it is already open, so only Undo is offered.
    if (listedInWorkspace(after, teams, scopeTeamId)) {
      toast.success(movedMessage(after.title, move), { duration: 10_000, ...(undoable ? { action: { label: "Undo", onClick: undoable } } : {}) });
      return;
    }
    sayMoved(after, move, undoable);
  }, [teams, scopeTeamId, undo, sayMoved]);

  const settle = useCallback((id: string) => {
    setReturned((current) => {
      if (!current.has(id)) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }, []);

  const answered = useCallback((artifact: ArtifactDto) => {
    setReturned((current) => new Map(current).set(artifact.id, artifact));
    onChanged(artifact);
  }, [onChanged]);

  const home = useMemo<WorkspaceHome>(() => ({ scopeTeamId, viewerId, moved, answered }), [scopeTeamId, viewerId, moved, answered]);
  return { home, returned, settle };
}
