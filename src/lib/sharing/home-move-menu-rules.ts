import { canShareArtifact } from "@/lib/access-rules";
import type { ArtifactVisibility } from "@/lib/artifact-types";

import { homeTeamOf, type HomeSubject, type HomeTeam } from "./home-move-rules";

/**
 * "Move to team" in a sidebar row's menu: the places an artifact can move
 * to, and the sharing change that moves it there. The change is the Share
 * dialog's (shareArtifactAction, requestArtifactSharing), so the server's
 * sharing rule decides again: it applies, waits for an approval, or is
 * refused. Pure and client-safe.
 */

/** One place in the menu: a shared team, or Personal (`team` null). `current` marks the artifact's home. */
export interface HomeDestination<T extends HomeTeam> {
  team: T | null;
  current: boolean;
}

/** The fields of a row that decide whether the viewer may move it. */
export interface MoverSubject {
  authorId: string;
  actsForAuthor?: boolean | undefined;
}

/**
 * True when the viewer may move the artifact between workspaces: whoever
 * may change who reads it (canShareArtifact), its author or the person who
 * added the agent that wrote it. Teammates who only edit it never move it.
 */
export function mayMoveHome(subject: MoverSubject, viewerId: string): boolean {
  return canShareArtifact({ userId: subject.authorId }, { userId: viewerId, isTeamMember: false, actsForAuthor: subject.actsForAuthor === true });
}

/**
 * The places the menu lists: Personal, then each shared team the viewer is
 * in, with the artifact's home marked. Empty when the viewer is in no
 * shared team, since there is nowhere to move it.
 */
export function homeDestinations<T extends HomeTeam>(subject: HomeSubject, teams: readonly T[]): HomeDestination<T>[] {
  const shared = teams.filter((team) => !team.personal);
  if (shared.length === 0) return [];
  const homeId = homeTeamOf(subject, teams)?.id ?? null;
  return [{ team: null, current: homeId === null }, ...shared.map((team) => ({ team, current: team.id === homeId }))];
}

/** A sharing change, as the Share dialog saves it. */
export interface MoveChoice {
  visibility: ArtifactVisibility;
  teamId: string | null;
}

/**
 * The sharing change that moves an artifact to a place and keeps who can
 * read it where it can. Into a team: a private or team artifact is shared
 * with that team; a link or public one keeps its level, with that team as
 * its approver. Back to Personal: a team artifact turns private; a link or
 * public one keeps its level, with the viewer's personal team as its
 * approver (private when there is none). So a move never takes a page
 * offline that people already read by its link.
 */
export function homeMoveChoice(subject: { visibility: ArtifactVisibility }, target: HomeTeam | null, teams: readonly HomeTeam[]): MoveChoice {
  const open = subject.visibility === "link" || subject.visibility === "public";
  if (target) return { visibility: open ? subject.visibility : "team", teamId: target.id };
  const personal = teams.find((team) => team.personal);
  if (open && personal) return { visibility: subject.visibility, teamId: personal.id };
  return { visibility: "private", teamId: null };
}

/** The name of a place in the menu. */
export function destinationLabel(team: HomeTeam | null): string {
  return team ? team.name : "Personal";
}
