import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "@/db";
import { agent, mention, teamMember, user } from "@/db/schema";
import type { ArtifactMetaRecord } from "@/lib/artifact-columns";
import type { Actor } from "@/lib/agents/identity";
import { listTeamIdsForUser } from "@/lib/teams/queries";

import { MAX_MENTIONABLES } from "./config";
import { mentionFacts, namesSharedTeam } from "./delivery";
import type { Mentionable, MentionDirectory } from "./mention-autocomplete";
import type { ResolvedMention } from "./mentions";
import { mentionRefusal, mentionTeamOf } from "./rules";
import { threadMutedAgentIds, type Thread } from "./thread";

/**
 * The users the rule then decides on: the members of the team that holds
 * the artifact's mentions (mentionTeamOf), else of every team the writer is
 * in. The query is scoped to that one team, so MAX_MENTIONABLES caps one
 * team's size there. Asked of every team and filtered after, the cap could
 * fill with other teams' members and leave the artifact's own team short.
 *
 * None for a private artifact (the owner, 2 Dec 2026: the "@" of a private
 * draft "should have message like this artifact is private"): it is shared
 * inside no team, so the lists offer nobody from the writer's teams and the
 * hint says it is private (privateNote). Only its author stays to mention,
 * for someone who writes in it for them.
 */
async function teammateIds(writerId: string, artifact: ArtifactMetaRecord) {
  if (artifact.visibility === "private") return [];
  const [writerTeams, teamIsShared] = await Promise.all([listTeamIdsForUser(writerId), namesSharedTeam(artifact)]);
  const teamIds = [...writerTeams];
  const held = mentionTeamOf(artifact, teamIsShared, new Set(teamIds));
  const from = held ? [held] : teamIds;
  if (from.length === 0) return [];
  const rows = await getDb().select({ userId: teamMember.userId }).from(teamMember).where(inArray(teamMember.teamId, from)).limit(MAX_MENTIONABLES);
  return rows.map((row) => row.userId);
}

async function namesById(ids: string[]) {
  if (ids.length === 0) return new Map<string, string>();
  const rows = await getDb().select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Everyone the thread's actor can mention on this artifact, for the composer's
 * suggestions: the artifact's author and the actor's teammates, kept only when
 * a mention would land under the same rule the server applies on post. The
 * actor is left out. Names come only for teammates. Sorted by handle.
 */
export async function listMentionables(thread: Thread): Promise<Mentionable[]> {
  const writerId = thread.actor.userId;
  const [teammates, threadMutes] = await Promise.all([teammateIds(writerId, thread.artifact), threadMutedAgentIds(thread.artifact.id)]);
  const ids = [...new Set([thread.artifact.userId, ...teammates])].filter((id) => id !== writerId);
  const facts = await mentionFacts(ids, thread.artifact, writerId, threadMutes);
  const reachable = facts.filter((fact) => mentionRefusal(fact, false) === null);
  // Names only for teammates: a reader outside the author's teams sees the author's handle, never their name.
  const names = await namesById(reachable.flatMap((fact) => (fact.sharesTeamWithWriter && fact.userId ? [fact.userId] : [])));
  return reachable
    .flatMap((fact) => (fact.userId ? [{ userId: fact.userId, handle: fact.handle, name: names.get(fact.userId) ?? "", kind: fact.kind }] : []))
    .sort((a, b) => a.handle.localeCompare(b.handle));
}

/** The actor as a mentionable entry, for highlighting their own handle. Null without a handle. */
function selfMentionable(thread: Thread): Mentionable | null {
  const { actor } = thread;
  return actor.handle ? { userId: actor.userId, handle: actor.handle, name: actor.name, kind: actor.kind } : null;
}

/** `isPrivate` for a directory, set only while the artifact is private. */
function privateNote(artifact: ArtifactMetaRecord): { isPrivate?: true } {
  return artifact.visibility === "private" ? { isPrivate: true } : {};
}

/** What the composer needs to suggest and highlight mentions: reachable people and agents, and the actor. */
export async function mentionDirectory(thread: Thread): Promise<MentionDirectory> {
  return { candidates: await listMentionables(thread), self: selfMentionable(thread), ...privateNote(thread.artifact) };
}

/**
 * The mentions each comment delivered, by comment id. Only these handles are
 * highlighted, so unknown or refused @text stays plain.
 */
export async function resolvedMentions(commentIds: string[]): Promise<Map<string, ResolvedMention[]>> {
  const byComment = new Map<string, ResolvedMention[]>();
  if (commentIds.length === 0) return byComment;
  const rows = await getDb()
    .select({ commentId: mention.commentId, handle: user.username, agentId: agent.userId })
    .from(mention)
    .innerJoin(user, eq(user.id, mention.recipientId))
    .leftJoin(agent, eq(agent.userId, user.id))
    .where(inArray(mention.commentId, commentIds));
  for (const row of rows) {
    if (!row.handle || !row.commentId) continue;
    const list = byComment.get(row.commentId) ?? [];
    list.push({ handle: row.handle, kind: row.agentId ? "agent" : "person" });
    byComment.set(row.commentId, list);
  }
  return byComment;
}

/**
 * Who the writer can name in a document's own text, for the editor's
 * suggestions and chips: the artifact's author and the writer's teammates,
 * without muted agents. Unlike a comment's list, someone who cannot read the
 * artifact yet is kept: a mention on an artifact shared in a team reaches a
 * member once they can read it (document-mentions.ts). A private artifact
 * offers none of the writer's teammates and says so (`isPrivate`); a handle
 * typed in full there still reaches its owner once the artifact is shared
 * with them. Names come only for teammates.
 */
export async function documentMentionDirectory(artifact: ArtifactMetaRecord, writer: Actor): Promise<MentionDirectory> {
  const [teammates, threadMutes] = await Promise.all([teammateIds(writer.userId, artifact), threadMutedAgentIds(artifact.id)]);
  const ids = [...new Set([artifact.userId, ...teammates])].filter((id) => id !== writer.userId);
  const facts = await mentionFacts(ids, artifact, writer.userId, threadMutes, "document");
  // The save's own rule (document-mentions.ts), except that reading the artifact is not required yet.
  const nameable = facts.filter((fact) => mentionRefusal({ ...fact, canView: true }, false) === null);
  const names = await namesById(nameable.flatMap((fact) => (fact.sharesTeamWithWriter && fact.userId ? [fact.userId] : [])));
  const candidates = nameable
    .flatMap((fact) => (fact.userId ? [{ userId: fact.userId, handle: fact.handle, name: names.get(fact.userId) ?? "", kind: fact.kind }] : []))
    .sort((a, b) => a.handle.localeCompare(b.handle));
  return { candidates, self: writer.handle ? { userId: writer.userId, handle: writer.handle, name: writer.name, kind: writer.kind } : null, ...privateNote(artifact) };
}

/**
 * The handles an artifact's own text mentioned and delivered, with their
 * kind: the ones a read view shows as chips. Unknown or unreachable @text
 * stays plain, as in a comment.
 */
export async function documentMentionHandles(artifactId: string): Promise<Map<string, ResolvedMention["kind"]>> {
  const rows = await getDb()
    .select({ handle: user.username, agentId: agent.userId })
    .from(mention)
    .innerJoin(user, eq(user.id, mention.recipientId))
    .leftJoin(agent, eq(agent.userId, user.id))
    .where(and(eq(mention.artifactId, artifactId), isNull(mention.commentId)));
  return new Map(rows.flatMap((row) => (row.handle ? [[row.handle, row.agentId ? "agent" : "person"] as const] : [])));
}
