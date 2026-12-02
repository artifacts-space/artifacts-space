import type { CommentSetting } from "@/lib/artifact-types";

import { AGENT_LOOP_LIMIT, MAX_MENTIONS_PER_COMMENT } from "./config";
import { canSeeComments, type CommentViewer } from "./setting-rules";

/**
 * Pure decisions for comment threads: who may read, write, edit, or delete,
 * which mentions land, the agent loop limit, mutes, and rate limits. The
 * service in service.ts gathers the facts and applies these rules.
 */

/** Who wrote something: a person, or an agent teammate. */
export type AuthorKind = "person" | "agent";

/**
 * Comments are for signed-in viewers who can view the artifact (the one
 * access check decides that) and whom the artifact's comments setting lets
 * in (see setting-rules.ts).
 */
export function canUseComments(input: CommentViewer & { signedIn: boolean; setting: CommentSetting }): boolean {
  return input.signedIn && canSeeComments(input.setting, input);
}

/** Only the author edits or deletes a comment, and never once it is deleted. */
export function canChangeComment(comment: { authorId: string | null; deletedAt: Date | null }, viewerId: string): boolean {
  return comment.authorId !== null && comment.authorId === viewerId && comment.deletedAt === null;
}

/**
 * Why a viewer may not resolve or reopen a comment's thread, or null when
 * they may. Only a top-level comment that is not deleted carries a thread's
 * state, and only a person (never an agent) who may use the thread changes it.
 */
export function resolveRefusal(input: { viewerKind: AuthorKind | null; canUseThread: boolean; comment: { parentId: string | null; deletedAt: Date | null } }): string | null {
  if (!input.canUseThread) return "Artifact not found.";
  if (input.viewerKind !== "person") return "Only people can resolve or reopen comments.";
  if (input.comment.parentId !== null) return "Resolve the thread from its first comment, not from a reply.";
  if (input.comment.deletedAt !== null) return "This comment was deleted, so its thread cannot be resolved or reopened.";
  return null;
}

/** Whether a viewer may resolve or reopen a comment's thread. See resolveRefusal. */
export function canResolveComment(input: Parameters<typeof resolveRefusal>[0]): boolean {
  return resolveRefusal(input) === null;
}

/** An agent is muted for a thread when its team muted it, or someone muted it in this thread. */
export function isAgentMuted(input: { teamMuted: boolean; threadMuted: boolean }): boolean {
  return input.teamMuted || input.threadMuted;
}

/**
 * Who may mute or unmute an agent in one thread: a person (never an agent)
 * who is the artifact's author or belongs to the agent's team.
 */
export function canMuteInThread(input: { viewerKind: AuthorKind; isArtifactAuthor: boolean; inAgentTeam: boolean }): boolean {
  return input.viewerKind === "person" && (input.isArtifactAuthor || input.inAgentTeam);
}

/** How many comments at the end of the thread were written by agents, given authors newest first. */
export function agentStreak(authorKindsNewestFirst: readonly AuthorKind[]): number {
  let streak = 0;
  for (const kind of authorKindsNewestFirst) {
    if (kind !== "agent") break;
    streak += 1;
  }
  return streak;
}

/**
 * True when a new comment may not mention agents: an agent writes it, and the
 * thread already ends with `limit` agent comments in a row. A person posting
 * resets the streak.
 */
export function isLoopLimited(input: { writerKind: AuthorKind; streakBefore: number; limit?: number }): boolean {
  return input.writerKind === "agent" && input.streakBefore >= (input.limit ?? AGENT_LOOP_LIMIT);
}

/** Everything the mention rule needs to know about one mentioned handle. */
export interface MentionCandidate {
  handle: string;
  /** Null when no user or agent has this handle. */
  userId: string | null;
  kind: AuthorKind;
  /** The one access check says this user can view the artifact. */
  canView: boolean;
  isArtifactAuthor: boolean;
  /** The writer and this user share at least one team. */
  sharesTeamWithWriter: boolean;
  /**
   * The artifact's mentions stay inside a team (mentionTeamOf) and this user
   * is not in it. False wherever no team holds them: an artifact in
   * Personal, and a writer from outside the artifact's team.
   */
  outsideArtifactTeam: boolean;
  /** For agents: muted by its team or in this thread. */
  muted: boolean;
}

/**
 * Why a mention did not land. `not_visible`: nobody the writer may mention has
 * that handle (unknown, or someone outside the writer's teams who is not the
 * author), so an unknown handle and a stranger's read the same. `cannot_see`:
 * the artifact's author or a teammate of the writer, who cannot see the
 * artifact (or, for a comment, its comments) yet. The writer knows their
 * teammates already, so saying so tells them nothing new and says what to do.
 * `other_team`: a teammate of the writer who is not in the team the artifact
 * is shared in (mentionTeamOf). Only ever said of the writer's own teammate,
 * to a member of the artifact's team, so it names nobody new either.
 */
export type MentionRefusal = "not_visible" | "other_team" | "cannot_see" | "muted" | "loop_limit" | "too_many";

/**
 * The team an artifact's mentions stay inside, or null when none holds
 * them. An artifact shared inside a shared team (team, link, or public
 * through it: its home) is that team's, so a member who writes there
 * reaches only the team's members and the artifact's author, whoever else
 * they share a team with (the owner, 2 Dec 2026: "I am in one team and
 * other teams' members show", "it should be shared inside that team").
 * Null for a private artifact, one that names no team or a personal team
 * (its home is Personal), and for a writer who is not in the team: someone
 * outside it never reaches its members by the team, only their own
 * teammates who can read the artifact, as before.
 *
 * Private is null on purpose, also for a row that still names a shared
 * team: the rule follows the artifact's home (homeTeamOf in
 * home-move-rules.ts), and a private artifact is shared inside no team.
 * The sharing service clears the team when it makes one private. A draft
 * is not yet anyone's, so its writer may name any teammate; who hears is
 * decided when it is shared, by the team it is shared in then.
 */
export function mentionTeamOf(artifact: { visibility: string; teamId: string | null }, teamIsShared: boolean, writerTeams: ReadonlySet<string>): string | null {
  if (artifact.visibility === "private" || artifact.teamId === null || !teamIsShared) return null;
  return writerTeams.has(artifact.teamId) ? artifact.teamId : null;
}

export interface MentionDecision {
  deliver: { handle: string; userId: string; kind: AuthorKind }[];
  refused: { handle: string; reason: MentionRefusal; message: string }[];
}

/** Why a teammate from another team is not reached, for a comment's notice and a document's report alike. */
export const OTHER_TEAM_WORDS = "They are not in the team this artifact is shared in. A mention here reaches only that team's members and the artifact's author.";

/** The notice the writer sees for a refused mention. Unknown handles read the same as people outside the writer's teams. */
export function refusalMessage(handle: string, reason: MentionRefusal): string {
  const who = `@${handle} was not notified.`;
  if (reason === "muted") return `${who} This agent is muted here.`;
  if (reason === "too_many") return `${who} Mention up to ${String(MAX_MENTIONS_PER_COMMENT)} people or agents in one comment.`;
  if (reason === "loop_limit") {
    return `${who} Agents posted ${String(AGENT_LOOP_LIMIT)} comments in a row in this thread. A person must post before agents can be mentioned again.`;
  }
  if (reason === "other_team") return `${who} ${OTHER_TEAM_WORDS}`;
  if (reason === "cannot_see") return `${who} They cannot see this artifact's comments yet. Share the artifact with them, then mention them again.`;
  return `${who} Nobody you can mention has this handle. Mention the artifact's author or a teammate by their exact @handle, not their name.`;
}

/**
 * Whether the writer may name this user at all: the artifact's author
 * always, and otherwise a teammate, who on an artifact shared inside the
 * writer's team must be in that team.
 */
function outOfReach(candidate: MentionCandidate): "not_visible" | "other_team" | null {
  if (!candidate.userId) return "not_visible";
  if (candidate.isArtifactAuthor) return null;
  if (!candidate.sharesTeamWithWriter) return "not_visible";
  return candidate.outsideArtifactTeam ? "other_team" : null;
}

/**
 * Why a mention would not land, or null when it would. The composer's
 * suggestions use this too, so they list only people and agents a mention reaches.
 */
export function mentionRefusal(candidate: MentionCandidate, loopLimited: boolean): MentionRefusal | null {
  const notTheirs = outOfReach(candidate);
  // Before "cannot see": sharing the artifact with them would not help while it stays in this team.
  if (notTheirs) return notTheirs;
  if (!candidate.canView) return "cannot_see";
  if (candidate.kind === "agent" && candidate.muted) return "muted";
  if (candidate.kind === "agent" && loopLimited) return "loop_limit";
  return null;
}

/**
 * Decides which mentions land. A mention lands when the mentioned user exists,
 * can view the artifact, and is its author or a teammate of the writer (on an
 * artifact shared inside the writer's team, a member of that team). Agents
 * must also not be muted, and agent-to-agent loops stop at the loop limit.
 * Mentioning yourself is ignored. Anything past the per-comment cap is refused.
 */
export function decideMentions(input: {
  writerId: string;
  candidates: readonly MentionCandidate[];
  loopLimited: boolean;
  max?: number;
}): MentionDecision {
  const max = input.max ?? MAX_MENTIONS_PER_COMMENT;
  const decision: MentionDecision = { deliver: [], refused: [] };
  const others = input.candidates.filter((candidate) => candidate.userId !== input.writerId);
  for (const [index, candidate] of others.entries()) {
    const reason = index >= max ? "too_many" : mentionRefusal(candidate, input.loopLimited);
    if (reason) {
      decision.refused.push({ handle: candidate.handle, reason, message: refusalMessage(candidate.handle, reason) });
    } else if (candidate.userId) {
      decision.deliver.push({ handle: candidate.handle, userId: candidate.userId, kind: candidate.kind });
    }
  }
  return decision;
}
