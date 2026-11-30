import { toast } from "sonner";

import type { ArtifactDto, ShareableArtifactDto } from "@/lib/artifact-types";
import { homeMove, movedMessage, type HomeTeam } from "@/lib/sharing/home-move-rules";

import type { WorkspaceHome } from "./home-moves";

/** The toast after a save that moved nothing: sent for approval, or saved. Undo's toast says the same (home-moves.tsx). */
export function savedText(status: "applied" | "pending"): string {
  return status === "pending" ? "Request sent. An owner or admin will review it." : "Sharing saved.";
}

interface ShareSave {
  /** The artifact's sharing before the save. */
  before: ShareableArtifactDto;
  status: "applied" | "pending";
  /** The artifact as the server answered, or null when nothing needed saving. */
  saved: ArtifactDto | null;
  teams: readonly HomeTeam[];
  /** The workspace around the control, or null on a page with no list (the artifact's own page). */
  workspace: WorkspaceHome | null;
  /** A second line for the toast, such as who can comment now (commentsNote). */
  detail?: string | null;
}

/**
 * Says what a sharing save did, for the Share dialog and a row's "Move to
 * team". A save that moved the artifact says where it went; in a workspace,
 * the workspace says it, with Open in and Undo. A request that waits moves
 * nothing and says it was sent.
 */
export function announceShareSave({ before, status, saved, teams, workspace, detail = null }: ShareSave): void {
  const made = saved ? homeMove(before, saved, teams) : null;
  const description = detail ? { description: detail } : {};
  if (!saved || !made) {
    toast.success(savedText(status), description);
    return;
  }
  if (workspace) workspace.moved(before, saved, made, detail);
  else toast.success(movedMessage(saved.title, made), description);
  // The move applied, and opening its comments to anyone signed in still waits.
  if (status === "pending") toast.success(savedText("pending"));
}
