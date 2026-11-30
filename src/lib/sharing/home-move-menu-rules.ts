import { canShareArtifact } from "@/lib/access-rules";
import type { ArtifactVisibility, CommentSetting } from "@/lib/artifact-types";
import { decideCommentSetting } from "@/lib/comments/setting-rules";
import type { TeamActor } from "@/lib/teams/capability-rules";

import { homeTeamOf, type HomeSubject, type HomeTeam } from "./home-move-rules";
import type { SharingTeamRule } from "./rules";

/**
 * "Move to team" in a sidebar row's menu: the places an artifact can move
 * to, and the sharing change that moves it there. The change is the Share
 * dialog's (shareArtifactAction, requestArtifactSharing), so the server's
 * sharing rule decides again: it applies, waits for an approval, or is
 * refused. Pure and client-safe.
 */

/** A team as the menu reads it: its place, its sharing rule, and the viewer's role in it. */
export type MoveTeam = HomeTeam & SharingTeamRule & TeamActor;

/** One place in the menu: a shared team, or Personal (`team` null). `current` marks the artifact's home. */
export interface HomeDestination<T extends HomeTeam> {
  team: T | null;
  current: boolean;
}

/** The fields of a row that decide whether the viewer may move it, and where. */
export interface MoverSubject {
  authorId: string;
  actsForAuthor?: boolean | undefined;
  /** With actsForAuthor: the agent's team, the only team its artifact may be shared through. */
  agentTeamId?: string | undefined;
}

/** The fields of a row a move reads. */
export interface MoveSubject extends HomeSubject, MoverSubject {
  visibility: ArtifactVisibility;
  comments: CommentSetting;
}

/** A sharing change, as the Share dialog saves it, with the comments setting it asks for. */
export interface MoveChoice {
  visibility: ArtifactVisibility;
  teamId: string | null;
  comments: CommentSetting;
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
 * Whether the server takes this change from the viewer. The same rule as
 * teamForAgentArtifact in src/lib/sharing/service.ts: the person who added
 * an agent shares its artifact only through the agent's team, or makes it
 * private. The author shares through any team they are in.
 */
export function agentAllowsChoice(subject: MoverSubject, choice: Pick<MoveChoice, "visibility" | "teamId">): boolean {
  if (subject.actsForAuthor !== true || choice.visibility === "private") return true;
  return subject.agentTeamId !== undefined && choice.teamId === subject.agentTeamId;
}

/**
 * The comments setting a move asks for: the one the artifact has, wherever
 * the server's rule lets it apply with the move. Only "anyone signed in"
 * can need an approval in a shared team (decideCommentSetting); where it
 * would wait, the move asks for "team members" instead, so the move itself
 * is never held back by its comments. The toast then says who can comment
 * (commentsNote).
 */
function keptComments(subject: MoveSubject, next: { visibility: ArtifactVisibility; teamId: string | null }, teams: readonly MoveTeam[]): CommentSetting {
  if (subject.comments !== "signed_in" || next.visibility === "private") return subject.comments;
  const team = teams.find((item) => item.id === next.teamId) ?? null;
  const sameTeam = next.teamId === subject.teamId;
  const outcome = decideCommentSetting({ current: subject.comments, next: "signed_in", sameTeam, team, member: team, actor: "person" });
  return outcome === "apply" ? "signed_in" : "team";
}

/** Who can read the artifact after the move: see homeMoveChoice. */
function movedSharing(subject: MoveSubject, target: HomeTeam | null, teams: readonly HomeTeam[]): { visibility: ArtifactVisibility; teamId: string | null } {
  const open = subject.visibility === "link" || subject.visibility === "public";
  if (target) return { visibility: open ? subject.visibility : "team", teamId: target.id };
  const personal = teams.find((team) => team.personal);
  if (open && personal) return { visibility: subject.visibility, teamId: personal.id };
  return { visibility: "private", teamId: null };
}

/**
 * The sharing change that moves an artifact to a place and keeps who can
 * read it where it can. Into a team: a private or team artifact is shared
 * with that team; a link or public one keeps its level, with that team as
 * its approver. Back to Personal: a team artifact turns private; a link or
 * public one keeps its level, with the viewer's personal team as its
 * approver (private when there is none). So a move never takes a page
 * offline that people already read by its link. It keeps the comments
 * setting too, where the server lets it (keptComments).
 */
export function homeMoveChoice(subject: MoveSubject, target: HomeTeam | null, teams: readonly MoveTeam[]): MoveChoice {
  const next = movedSharing(subject, target, teams);
  return { ...next, comments: keptComments(subject, next, teams) };
}

/**
 * The places the menu lists: Personal, then each shared team the viewer is
 * in, with the artifact's home marked. A place the server would refuse
 * (agentAllowsChoice) is left out. Empty when there is nowhere to move it:
 * no shared team, or only the place it is in.
 */
export function homeDestinations<T extends MoveTeam>(subject: MoveSubject, teams: readonly T[]): HomeDestination<T>[] {
  const shared = teams.filter((team) => !team.personal);
  if (shared.length === 0) return [];
  const homeId = homeTeamOf(subject, teams)?.id ?? null;
  const places = [null, ...shared].map((team) => ({ team, current: (team?.id ?? null) === homeId }));
  const open = places.filter((place) => place.current || agentAllowsChoice(subject, homeMoveChoice(subject, place.team, teams)));
  return open.some((place) => !place.current) ? open : [];
}

/** The name of a place in the menu. */
export function destinationLabel(team: HomeTeam | null): string {
  return team ? team.name : "Personal";
}

/** The fields that decide who can read and write an artifact's comments. */
export interface CommentsSubject extends HomeSubject {
  comments: CommentSetting;
}

/**
 * Who can read and write an artifact's comments, as one key: nobody, only
 * the author, the members of its shared team, or anyone signed in who can
 * read it (canSeeComments). "team" in Personal, and anything on a private
 * artifact, is only the author; "anyone signed in" on a team artifact is
 * the team, since only the team can read it.
 */
export function commentAudience(subject: CommentsSubject, teams: readonly HomeTeam[]): string {
  if (subject.comments === "off") return "nobody";
  if (subject.visibility === "private") return "author";
  if (subject.comments === "signed_in" && subject.visibility !== "team") return "signed_in";
  const team = homeTeamOf(subject, teams);
  return team ? `team:${team.id}` : "author";
}

/** The sentence for who can comment now. */
function audienceSentence(audience: string, teams: readonly HomeTeam[]): string {
  if (audience === "nobody") return "Comments are off.";
  if (audience === "author") return "Only you can read and write its comments now.";
  if (audience === "signed_in") return "Anyone signed in who can read it can comment now.";
  const team = teams.find((item) => `team:${item.id}` === audience);
  return `People in ${team?.name ?? "the team"} can read and write its comments now.`;
}

/**
 * What a move did to who can read and write the artifact's comments, read
 * from the server's answer, or null when that stayed the same. A move into
 * a team opens a "team" thread to the team, and one back to Personal closes
 * it to the author, so the toast says it.
 */
export function commentsNote(before: CommentsSubject, after: CommentsSubject, teams: readonly HomeTeam[]): string | null {
  const was = commentAudience(before, teams);
  const now = commentAudience(after, teams);
  return was === now ? null : audienceSentence(now, teams);
}
