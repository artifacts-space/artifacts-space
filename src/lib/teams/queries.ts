import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { getDb } from "@/db";
import { teamRole, teamRoleAssignment } from "@/db/roles-schema";
import { agent, team, teamInvitation, teamMember, user } from "@/db/schema";
import { mailboxKey } from "@/lib/auth/mailbox-key-rules";
import { personLabelSql } from "@/lib/person-label-sql";

import { effectiveRoleKey, loadTeamRoles, resolveActor, type TeamRoleView } from "./capabilities";
import { builtInRoleNames, type ActorKind, type TeamActor, type TeamCapability } from "./capability-rules";
import { EXPIRED_INVITATION_DAYS, inviteeNotice, visibleInvitations, type InviteeNotice } from "./invitation-rules";
import type { TeamHeadcount } from "./member-counts";
import { parseTeamRole, type TeamRole } from "./roles";
import { teamIconUrl } from "./team-icon-rules";

/** A team as one member sees it. */
export interface TeamMembership {
  id: string;
  slug: string;
  name: string;
  personal: boolean;
  teamSharingNeedsApproval: boolean;
  createdBy: string | null;
  /** The built-in role Better Auth stores: owner, admin, or member. */
  role: TeamRole;
  memberId: string;
  /** The member's user id: a person, or an agent acting over MCP. */
  userId: string;
  /** The role that applies (capability-rules.ts): a built-in key, "agent", or a custom role's key. */
  roleKey: string;
  roleName: string;
  kind: ActorKind;
  capabilities: readonly TeamCapability[];
  /** The access-checked URL of the team's icon, or null when it has none. The storage key stays on the server. */
  iconUrl: string | null;
}

const assignedRole = alias(teamRole, "assigned_role");

const membershipColumns = {
  id: team.id,
  slug: team.slug,
  name: team.name,
  personal: team.personal,
  teamSharingNeedsApproval: team.teamSharingNeedsApproval,
  createdBy: team.createdBy,
  role: teamMember.role,
  memberId: teamMember.id,
  userId: teamMember.userId,
  agentId: agent.userId,
  customKey: assignedRole.key,
  logo: team.logo,
};

type MembershipRow = Omit<TeamMembership, "role" | "roleKey" | "roleName" | "kind" | "capabilities" | "iconUrl"> & { role: string; agentId: string | null; customKey: string | null; logo: string | null };

/**
 * The user's membership rows joined to the team, the member's agent row
 * (agents act as the Agent role), and their custom role in the same team,
 * narrowed by `only` when given. The user filter is always part of the
 * WHERE clause, and the builder is not dynamic, so a caller cannot replace
 * it with a second `.where()`. Joins only, never correlated subqueries (see
 * AGENTS.md). Exported for its `.toSQL()` test.
 */
export function membershipQuery(db: Pick<ReturnType<typeof getDb>, "select">, userId: string, only?: SQL) {
  return db
    .select(membershipColumns)
    .from(teamMember)
    .innerJoin(team, eq(team.id, teamMember.teamId))
    .leftJoin(agent, eq(agent.userId, teamMember.userId))
    .leftJoin(teamRoleAssignment, eq(teamRoleAssignment.memberId, teamMember.id))
    .leftJoin(assignedRole, and(eq(assignedRole.id, teamRoleAssignment.roleId), eq(assignedRole.teamId, teamMember.teamId)))
    .where(and(eq(teamMember.userId, userId), only));
}

/** One membership with its role and capabilities, from its team's roles. */
function toMembership({ agentId, customKey, logo, ...row }: MembershipRow, roles: ReadonlyMap<string, TeamRoleView> | undefined): TeamMembership {
  const role = parseTeamRole(row.role);
  const actor = resolveActor({ role, isAgent: agentId !== null, customKey }, roles);
  const iconUrl = row.personal ? null : teamIconUrl(row.id, logo);
  return { ...row, role, roleKey: actor.roleKey, roleName: actor.roleName, kind: actor.kind, capabilities: [...actor.capabilities], iconUrl };
}

/** Fills in each membership's role and capabilities from its team's roles. */
async function toMemberships(rows: readonly MembershipRow[]): Promise<TeamMembership[]> {
  const roles = await loadTeamRoles([...new Set(rows.map((row) => row.id))]);
  return rows.map((row) => toMembership(row, roles.get(row.id)));
}

/** A membership together with every role of its team, so callers need no second role query. */
export interface TeamAccess {
  membership: TeamMembership;
  roles: ReadonlyMap<string, TeamRoleView>;
}

async function toAccess(rows: readonly MembershipRow[]): Promise<TeamAccess | null> {
  const [row] = rows;
  if (!row) return null;
  const roles = (await loadTeamRoles([row.id])).get(row.id) ?? new Map<string, TeamRoleView>();
  return { membership: toMembership(row, roles), roles };
}

/** Every team the user belongs to: the personal team first, then by name. */
export async function listTeamsForUser(userId: string): Promise<TeamMembership[]> {
  const rows = await membershipQuery(getDb(), userId).orderBy(desc(team.personal), asc(team.name));
  return toMemberships(rows);
}

/** Every team the user belongs to, as listTeamsForUser orders them, each with its team's roles: one roles query for all of them. */
export async function listTeamAccessForUser(userId: string): Promise<TeamAccess[]> {
  const rows = await membershipQuery(getDb(), userId).orderBy(desc(team.personal), asc(team.name));
  const roles = await loadTeamRoles([...new Set(rows.map((row) => row.id))]);
  return rows.map((row) => {
    const teamRoles = roles.get(row.id) ?? new Map<string, TeamRoleView>();
    return { membership: toMembership(row, teamRoles), roles: teamRoles };
  });
}

/** The ids of every team the user belongs to. */
export async function listTeamIdsForUser(userId: string): Promise<Set<string>> {
  const rows = await getDb().select({ teamId: teamMember.teamId }).from(teamMember).where(eq(teamMember.userId, userId));
  return new Set(rows.map((row) => row.teamId));
}

/**
 * Looks up a team by slug for one user. Returns null when the team does not
 * exist or the user is not a member, so callers never reveal other teams.
 */
export async function getTeamForMember(userId: string, slug: string): Promise<TeamMembership | null> {
  const rows = await membershipQuery(getDb(), userId, eq(team.slug, slug)).limit(1);
  const [membership] = await toMemberships(rows);
  return membership ?? null;
}

/** Same as getTeamForMember, with the team's roles. */
export async function getTeamAccessForMember(userId: string, slug: string): Promise<TeamAccess | null> {
  return toAccess(await membershipQuery(getDb(), userId, eq(team.slug, slug)).limit(1));
}

/** Same as getTeamMembershipById, with the team's roles. */
export async function getTeamAccessById(userId: string, teamId: string): Promise<TeamAccess | null> {
  return toAccess(await membershipQuery(getDb(), userId, eq(team.id, teamId)).limit(1));
}

/** Same as getTeamForMember, by team id. */
export async function getTeamMembershipById(userId: string, teamId: string): Promise<TeamMembership | null> {
  const rows = await membershipQuery(getDb(), userId, eq(team.id, teamId)).limit(1);
  const [membership] = await toMemberships(rows);
  return membership ?? null;
}

/** The user's personal team, or null when it has not been created yet. */
export async function findPersonalTeam(userId: string) {
  const [row] = await getDb()
    .select({ id: team.id, slug: team.slug })
    .from(team)
    .where(and(eq(team.personal, true), eq(team.createdBy, userId)))
    .limit(1);
  return row ?? null;
}

/** A team member as the team page lists them. */
export interface TeamMemberView {
  memberId: string;
  userId: string;
  name: string;
  email: string;
  username: string | null;
  /** The built-in role Better Auth stores. */
  role: TeamRole;
  /** The role that applies: the built-in role, or a custom role's key. */
  roleKey: string;
  roleName: string;
  joinedAt: string;
}

/**
 * The query behind listTeamMembers: people in one team, with their custom
 * role in the same team. Agents are left out with a join and `is null`, not
 * a correlated subquery (AGENTS.md tripwire). Exported for its `.toSQL()` test.
 */
export function listTeamMembersQuery(db: Pick<ReturnType<typeof getDb>, "select">, teamId: string) {
  return db
    .select({
      memberId: teamMember.id,
      userId: teamMember.userId,
      name: user.name,
      email: user.email,
      username: user.username,
      role: teamMember.role,
      customKey: assignedRole.key,
      customName: assignedRole.name,
      joinedAt: teamMember.createdAt,
    })
    .from(teamMember)
    .innerJoin(user, eq(user.id, teamMember.userId))
    .leftJoin(agent, eq(agent.userId, teamMember.userId))
    .leftJoin(teamRoleAssignment, eq(teamRoleAssignment.memberId, teamMember.id))
    .leftJoin(assignedRole, and(eq(assignedRole.id, teamRoleAssignment.roleId), eq(assignedRole.teamId, teamMember.teamId)))
    .where(and(eq(teamMember.teamId, teamId), isNull(agent.userId)))
    .orderBy(asc(teamMember.createdAt));
}

/** People in a team (agents are listed separately). Callers must check the viewer's membership first. */
export async function listTeamMembers(teamId: string): Promise<TeamMemberView[]> {
  const rows = await listTeamMembersQuery(getDb(), teamId);
  return rows.map(({ customKey, customName, ...row }) => {
    const role = parseTeamRole(row.role);
    // The same rule as resolveActor, so the table always shows the role `can` uses.
    const roleKey = effectiveRoleKey({ role, isAgent: false, customKey });
    return { ...row, role, roleKey, roleName: roleKey === customKey && customName ? customName : builtInRoleNames[role], joinedAt: row.joinedAt.toISOString() };
  });
}

/** An invitation nobody answered: still open, or expired in the last EXPIRED_INVITATION_DAYS days. */
export interface PendingInvitationView {
  id: string;
  email: string;
  role: TeamRole;
  expiresAt: string;
  /** True once the link stopped working; the inviter can send a new one. */
  expired: boolean;
  /** False when the invitation's latest email did not go out (`email_failed_at`); the inviter can resend it or copy its link. */
  delivered: boolean;
}

/** A pending invitation with who sent it and when, for readers that name the sender (MCP `invitations_list`). */
export interface PendingInvitationDetail extends PendingInvitationView {
  teamId: string;
  inviterId: string;
  createdAt: string;
}

const MS_PER_DAY = 86_400_000;

/**
 * The query behind the pending invitations: pending rows of these teams
 * that expired no earlier than `shownSince`. One table, no subquery, so
 * nothing can compare a column with itself (AGENTS.md tripwire). Exported
 * for its `.toSQL()` test.
 */
export function pendingInvitationsQuery(db: Pick<ReturnType<typeof getDb>, "select">, teamIds: readonly string[], shownSince: Date) {
  return db
    .select({ id: teamInvitation.id, teamId: teamInvitation.teamId, email: teamInvitation.email, role: teamInvitation.role, inviterId: teamInvitation.inviterId, expiresAt: teamInvitation.expiresAt, createdAt: teamInvitation.createdAt, emailFailedAt: teamInvitation.emailFailedAt })
    .from(teamInvitation)
    .where(and(inArray(teamInvitation.teamId, [...teamIds]), eq(teamInvitation.status, "pending"), gt(teamInvitation.expiresAt, shownSince)));
}

type PendingRow = Awaited<ReturnType<typeof pendingInvitationsQuery>>[number];

function toPendingDetail(row: PendingRow & { expired: boolean }): PendingInvitationDetail {
  return { id: row.id, teamId: row.teamId, email: row.email, role: parseTeamRole(row.role), inviterId: row.inviterId, expiresAt: row.expiresAt.toISOString(), createdAt: row.createdAt.toISOString(), expired: row.expired, delivered: row.emailFailedAt === null };
}

/** The value of `key` in `map`, set to `empty()` first when it is missing. */
function entryOf<K, V>(map: Map<K, V>, key: K, empty: () => V): V {
  const found = map.get(key);
  if (found !== undefined) return found;
  const created = empty();
  map.set(key, created);
  return created;
}

/**
 * Unanswered invitations for several teams in two queries, whatever the
 * number of teams: every open one, then recently expired ones the inviter
 * may want to send again (visibleInvitations decides, team by team). Every
 * team asked for has an entry. Callers must check the viewer may invite
 * people in each team (`can(member, "members.invite")`).
 */
export async function listPendingInvitationsByTeam(teamIds: readonly string[], now = new Date()): Promise<Map<string, PendingInvitationDetail[]>> {
  const byTeam = new Map<string, PendingInvitationDetail[]>(teamIds.map((teamId) => [teamId, []]));
  if (teamIds.length === 0) return byTeam;
  const shownSince = new Date(now.getTime() - EXPIRED_INVITATION_DAYS * MS_PER_DAY);
  // One key per inbox: Gmail spellings of one inbox are one invitee (mailbox-key-rules.ts).
  const email = sql<string>`${teamInvitation.mailboxKey}`;
  const [rows, newest] = await Promise.all([
    pendingInvitationsQuery(getDb(), teamIds, shownSince),
    getDb()
      .select({ teamId: teamInvitation.teamId, email, createdAt: sql<Date>`max(${teamInvitation.createdAt})`.mapWith(teamInvitation.createdAt) })
      .from(teamInvitation)
      .where(inArray(teamInvitation.teamId, [...teamIds]))
      .groupBy(teamInvitation.teamId, email),
  ]);
  // The newest invitation to each inbox (mailbox_key) in any state, and the listed rows, team by team.
  const newestByTeam = new Map<string, Map<string, Date>>();
  for (const row of newest) entryOf(newestByTeam, row.teamId, () => new Map<string, Date>()).set(row.email, row.createdAt);
  const rowsByTeam = new Map<string, (PendingRow & { expired: boolean })[]>();
  for (const row of rows) entryOf(rowsByTeam, row.teamId, () => []).push({ ...row, expired: row.expiresAt <= now });
  for (const [teamId, listed] of byTeam) {
    listed.push(...visibleInvitations(rowsByTeam.get(teamId) ?? [], newestByTeam.get(teamId) ?? new Map<string, Date>()).map(toPendingDetail));
  }
  return byTeam;
}

/**
 * Unanswered invitations for a team: every open one, then recently expired
 * ones the inviter may want to send again (visibleInvitations decides).
 * Callers must check the viewer may invite people (`can(member, "members.invite")`).
 */
export async function listPendingInvitations(teamId: string, now = new Date()): Promise<PendingInvitationView[]> {
  const listed = (await listPendingInvitationsByTeam([teamId], now)).get(teamId) ?? [];
  // Only what the Members list shows, so the page sends the browser no more than it draws.
  return listed.map(({ id, email, role, expiresAt, expired, delivered }) => ({ id, email, role, expiresAt, expired, delivered }));
}

/** The team an invitation belongs to, or null when there is no such invitation. */
export async function getInvitationTeamId(invitationId: string): Promise<string | null> {
  const [row] = await getDb().select({ teamId: teamInvitation.teamId }).from(teamInvitation).where(eq(teamInvitation.id, invitationId)).limit(1);
  return row?.teamId ?? null;
}

/** An invitation as the invited person sees it. */
export interface InvitationForInvitee {
  id: string;
  teamId: string;
  teamName: string;
  teamSlug: string;
  /** Seeds the inviter's pixel avatar. Only people invite. */
  inviterId: string;
  inviterName: string;
  role: TeamRole;
  expiresAt: string;
}

const inviteeColumns = {
  id: teamInvitation.id,
  teamId: team.id,
  teamName: team.name,
  teamSlug: team.slug,
  inviterId: user.id,
  inviterName: personLabelSql(user, "A team member"),
  role: teamInvitation.role,
  expiresAt: teamInvitation.expiresAt,
};

function inviteeCondition(email: string) {
  return and(
    eq(teamInvitation.mailboxKey, mailboxKey(email)),
    eq(teamInvitation.status, "pending"),
    gt(teamInvitation.expiresAt, new Date()),
  );
}

function toInviteeView(row: { id: string; teamId: string; teamName: string; teamSlug: string; inviterId: string; inviterName: string; role: string | null; expiresAt: Date }) {
  return { ...row, role: parseTeamRole(row.role), expiresAt: row.expiresAt.toISOString() };
}

/**
 * The query behind listInvitationsForViewer: open invitations addressed to
 * the viewer's email, less the teams they are already in. Membership is a
 * left join on the viewer's own row and `is null`, never a correlated
 * subquery (see AGENTS.md). Exported for its `.toSQL()` test.
 */
export function viewerInvitationsQuery(db: Pick<ReturnType<typeof getDb>, "select">, viewer: { id: string; email: string }) {
  return db
    .select(inviteeColumns)
    .from(teamInvitation)
    .innerJoin(team, eq(team.id, teamInvitation.teamId))
    .innerJoin(user, eq(user.id, teamInvitation.inviterId))
    .leftJoin(teamMember, and(eq(teamMember.teamId, teamInvitation.teamId), eq(teamMember.userId, viewer.id)))
    .where(and(inviteeCondition(viewer.email), isNull(teamMember.id)))
    .orderBy(desc(teamInvitation.createdAt));
}

/**
 * What a viewer with this address is told about the invitations waiting
 * for it (`inviteeNotice`): the open ones to join or decline, only once the
 * address is confirmed; before that, only that something is waiting, with
 * no team details. `listInvitationsForViewer` passes the stored address.
 */
export async function inviteeNoticeFor(viewer: { id: string; email: string; emailVerified: boolean }): Promise<InviteeNotice<InvitationForInvitee>> {
  const rows = await viewerInvitationsQuery(getDb(), viewer);
  return inviteeNotice(rows.map(toInviteeView), viewer);
}

/**
 * The invitee notice for a signed-in user, from their stored address and
 * whether it is confirmed. Read from `user`, not the session: the session
 * cookie keeps user fields for up to 5 minutes, and someone who just
 * confirmed their address on another device should see their invitation
 * at once.
 */
export async function listInvitationsForViewer(userId: string): Promise<InviteeNotice<InvitationForInvitee>> {
  const [row] = await getDb().select({ email: user.email, emailVerified: user.emailVerified }).from(user).where(eq(user.id, userId)).limit(1);
  if (!row) return { kind: "none" };
  return inviteeNoticeFor({ id: userId, ...row });
}

/** One open invitation, only when it is addressed to the inbox this email address reaches (mailbox-key-rules.ts). */
export async function getInvitationForEmail(id: string, email: string): Promise<InvitationForInvitee | null> {
  const [row] = await getDb()
    .select(inviteeColumns)
    .from(teamInvitation)
    .innerJoin(team, eq(team.id, teamInvitation.teamId))
    .innerJoin(user, eq(user.id, teamInvitation.inviterId))
    .where(and(eq(teamInvitation.id, id), inviteeCondition(email)))
    .limit(1);
  return row ? toInviteeView(row) : null;
}

/**
 * How many people and agents each of these teams has. Agents hold team
 * member rows too, so they are split out here and never counted as people.
 */
export async function countMembers(teamIds: string[]): Promise<Map<string, TeamHeadcount>> {
  if (teamIds.length === 0) return new Map();
  const rows = await getDb()
    .select({
      teamId: teamMember.teamId,
      people: sql<number>`(count(*) filter (where ${agent.userId} is null))::int`,
      agents: sql<number>`count(${agent.userId})::int`,
    })
    .from(teamMember)
    .leftJoin(agent, eq(agent.userId, teamMember.userId))
    .where(inArray(teamMember.teamId, teamIds))
    .groupBy(teamMember.teamId);
  return new Map(rows.map((row) => [row.teamId, { people: row.people, agents: row.agents }]));
}

/** A member of a team with the role that applies to them, for deciding who to notify. */
export interface TeamMemberActor {
  userId: string;
  name: string;
  memberId: string;
  isAgent: boolean;
  /** The built-in role Better Auth stores on the membership row; Member under a custom role. */
  storedRole: TeamRole;
  actor: TeamActor;
}

/** The query behind listTeamMemberActors: joins only, filtered by the team id. Exported for its `.toSQL()` test. */
export function listTeamMemberActorsQuery(db: Pick<ReturnType<typeof getDb>, "select">, teamId: string) {
  return db
    .select({ userId: teamMember.userId, name: user.name, memberId: teamMember.id, role: teamMember.role, agentId: agent.userId, customKey: assignedRole.key })
    .from(teamMember)
    .innerJoin(user, eq(user.id, teamMember.userId))
    .leftJoin(agent, eq(agent.userId, teamMember.userId))
    .leftJoin(teamRoleAssignment, eq(teamRoleAssignment.memberId, teamMember.id))
    .leftJoin(assignedRole, and(eq(assignedRole.id, teamRoleAssignment.roleId), eq(assignedRole.teamId, teamMember.teamId)))
    .where(eq(teamMember.teamId, teamId));
}

/**
 * Every member of one team, people and agents, with their roles resolved.
 * Pass the team's roles when they are already loaded. Callers decide with `can`.
 */
export async function listTeamMemberActors(teamId: string, knownRoles?: ReadonlyMap<string, TeamRoleView>): Promise<TeamMemberActor[]> {
  const [rows, roles] = await Promise.all([listTeamMemberActorsQuery(getDb(), teamId), knownRoles ?? loadTeamRoles([teamId]).then((byTeam) => byTeam.get(teamId))]);
  return rows.map((row) => {
    const isAgent = row.agentId !== null;
    const storedRole = parseTeamRole(row.role);
    return { userId: row.userId, name: row.name, memberId: row.memberId, isAgent, storedRole, actor: resolveActor({ role: storedRole, isAgent, customKey: row.customKey }, roles) };
  });
}
