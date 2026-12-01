import { and, desc, eq, gt, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { team, teamInvitation, teamMember, user } from "@/db/schema";
import { mailboxKey } from "@/lib/auth/mailbox-key-rules";
import { personLabelSql } from "@/lib/person-label-sql";

import { parseTeamRole, type TeamRole } from "./roles";

/** An invitation with its team and inviter, whatever its state. The page decides what the viewer may see (invitation-rules.ts). */
export interface InvitationRecord {
  id: string;
  email: string;
  status: string;
  expiresAt: Date;
  role: TeamRole;
  teamId: string;
  teamName: string;
  teamSlug: string;
  inviterId: string;
  inviterName: string;
}

/** One invitation by id, in any state, or null. Callers must not show its team to anyone it is not addressed to. */
export async function getInvitationRecord(id: string): Promise<InvitationRecord | null> {
  const [row] = await getDb()
    .select({
      id: teamInvitation.id,
      email: teamInvitation.email,
      status: teamInvitation.status,
      expiresAt: teamInvitation.expiresAt,
      role: teamInvitation.role,
      teamId: team.id,
      teamName: team.name,
      teamSlug: team.slug,
      inviterId: user.id,
      inviterName: personLabelSql(user, "A team member"),
    })
    .from(teamInvitation)
    .innerJoin(team, eq(team.id, teamInvitation.teamId))
    .innerJoin(user, eq(user.id, teamInvitation.inviterId))
    .where(eq(teamInvitation.id, id))
    .limit(1);
  return row ? { ...row, role: parseTeamRole(row.role) } : null;
}

/** Whether someone whose address reaches the same inbox is already in a team (mailbox-key-rules.ts: letter case, and Gmail spellings). */
export async function isEmailInTeam(teamId: string, email: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: teamMember.id })
    .from(teamMember)
    .innerJoin(user, eq(user.id, teamMember.userId))
    .where(and(eq(teamMember.teamId, teamId), eq(user.mailboxKey, mailboxKey(email))))
    .limit(1);
  return row !== undefined;
}

/** Whether a user is in a team. */
export async function isInTeam(userId: string, teamId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: teamMember.id })
    .from(teamMember)
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)))
    .limit(1);
  return row !== undefined;
}

/**
 * The open (pending, unexpired) invitation to the inbox `email` reaches in a
 * team (mailbox-key-rules.ts), with its role and the address as it was sent,
 * or null when none is open. A resend goes to that stored address, so Better
 * Auth (which matches addresses apart from case only) finds and resends the
 * same invitation even when the inviter typed another Gmail spelling.
 */
export async function openInvitation(teamId: string, email: string): Promise<{ role: string; email: string } | null> {
  const [row] = await getDb()
    .select({ role: teamInvitation.role, email: teamInvitation.email })
    .from(teamInvitation)
    .where(and(
      eq(teamInvitation.teamId, teamId),
      eq(teamInvitation.mailboxKey, mailboxKey(email)),
      eq(teamInvitation.status, "pending"),
      gt(teamInvitation.expiresAt, new Date()),
    ))
    .orderBy(desc(teamInvitation.createdAt))
    .limit(1);
  return row ? { role: row.role ?? "member", email: row.email } : null;
}

/**
 * Before Better Auth accepts or declines an open invitation for an account,
 * writes the account's own spelling of the address on it, only when both
 * reach the same inbox (mailbox-key-rules.ts) and the account's address is
 * confirmed. Better Auth's accept and decline compare the two addresses
 * apart from letter case and nothing else, so without this an account at
 * `kimsmith@gmail.com` could never take an invitation sent to
 * `kim.smith@gmail.com`. Every other check stays Better Auth's (open,
 * unexpired, confirmed address, team not full). For any address but Gmail
 * the key is the lowercased address, so this can only change letter case,
 * which Better Auth ignores anyway.
 *
 * The address and whether it is confirmed are read from the account's row
 * in the same statement, never from a session cookie (which keeps them for
 * minutes) or the caller. An unconfirmed account never changes the address:
 * the invitation link signs in as the address stored here, so an account
 * nobody proved could otherwise move the invited person's sign-in into
 * itself (an unverified GitHub address can make one).
 */
export async function addressInvitationTo(invitationId: string, userId: string): Promise<void> {
  await getDb().execute(sql`
    update team_invitation as invited
    set email = account.email
    from "user" as account
    where account.id = ${userId}
      and account.email_verified
      and invited.id = ${invitationId}
      and invited.status = 'pending'
      and invited.mailbox_key = account.mailbox_key
      and lower(invited.email) <> lower(account.email)
  `);
}

/** The role of the open invitation to the inbox `email` reaches in a team, or null when none is open. */
export async function openInvitationRole(teamId: string, email: string): Promise<string | null> {
  return (await openInvitation(teamId, email))?.role ?? null;
}

/**
 * Cancels every open invitation to the same inbox (`mailbox_key`, so Gmail
 * spellings of one inbox count as one) in the same team that was created
 * before `invitationId`, so one inbox has one working link.
 * Only older rows: when two invitations race, the later one survives and
 * neither cancels the other's replacement. Runs after Better Auth creates an
 * invitation; its own cancel covers just one row from an unordered read.
 */
export async function cancelOlderOpenInvitations(invitationId: string): Promise<void> {
  await getDb().execute(sql`
    update team_invitation as older
    set status = 'canceled'
    from team_invitation as created
    where created.id = ${invitationId}
      and older.team_id = created.team_id
      and older.mailbox_key = created.mailbox_key
      and older.status = 'pending'
      and older.id <> created.id
      and (older.created_at, older.id) < (created.created_at, created.id)
  `);
}

/**
 * Deletes an invitation whose email was refused before it went out (an
 * address that cannot receive mail, or the daily budget), while it is still
 * pending, so no row is left for a link nobody received.
 */
export async function deleteUnsentInvitation(invitationId: string): Promise<void> {
  await getDb().delete(teamInvitation).where(and(eq(teamInvitation.id, invitationId), eq(teamInvitation.status, "pending")));
}

/**
 * Records whether an open invitation's latest email went out: a failed send
 * stamps the time, so the inviter's list says the email was not sent; a sent
 * one (a resend that worked) clears it. Only while the invitation is pending.
 */
export async function recordInvitationDelivery(invitationId: string, delivered: boolean): Promise<void> {
  await getDb()
    .update(teamInvitation)
    .set({ emailFailedAt: delivered ? null : new Date() })
    .where(and(eq(teamInvitation.id, invitationId), eq(teamInvitation.status, "pending")));
}
