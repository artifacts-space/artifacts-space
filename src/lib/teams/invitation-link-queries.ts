import { and, eq, gt, isNull } from "drizzle-orm";

import { getDb } from "@/db";
import { account, team, teamInvitation, user } from "@/db/schema";
import { mailboxKey } from "@/lib/auth/mailbox-key-rules";
import { credentialProviderId } from "@/lib/auth/password-sign-in-rules";
import { personLabelSql } from "@/lib/person-label-sql";

import type { InvitationRecord } from "./invitation-queries";
import { parseTeamRole } from "./roles";

/**
 * Storage for the link in a team invitation email (invitation-link-rules.ts).
 * Only the secret's hash is kept, on the invitation itself, so a secret is
 * bound to one invitation and the address it went to. Every read and write
 * names the invitation and the hash together.
 */

/**
 * Saves the hash of the secret an invitation email just carried, replacing
 * the one before: a resend makes the earlier email's link stop working.
 * Only while the invitation is open.
 */
export async function storeInvitationLinkHash(invitationId: string, tokenHash: string): Promise<void> {
  await getDb()
    .update(teamInvitation)
    .set({ linkTokenHash: tokenHash, linkUsedAt: null })
    .where(and(eq(teamInvitation.id, invitationId), eq(teamInvitation.status, "pending")));
}

/** An invitation found by its link, with whether the link was used. */
export interface LinkedInvitation extends InvitationRecord {
  linkUsed: boolean;
}

/**
 * The invitation whose id and link hash both match, in any state, or null.
 * A secret from one invitation never finds another, and a replaced secret
 * finds nothing.
 */
export async function findInvitationByLink(invitationId: string, tokenHash: string): Promise<LinkedInvitation | null> {
  const [row] = await getDb()
    .select({
      id: teamInvitation.id,
      email: teamInvitation.email,
      status: teamInvitation.status,
      expiresAt: teamInvitation.expiresAt,
      role: teamInvitation.role,
      linkUsedAt: teamInvitation.linkUsedAt,
      teamId: team.id,
      teamName: team.name,
      teamSlug: team.slug,
      inviterId: user.id,
      inviterName: personLabelSql(user, "A team member"),
    })
    .from(teamInvitation)
    .innerJoin(team, eq(team.id, teamInvitation.teamId))
    .innerJoin(user, eq(user.id, teamInvitation.inviterId))
    .where(and(eq(teamInvitation.id, invitationId), eq(teamInvitation.linkTokenHash, tokenHash)))
    .limit(1);
  if (!row) return null;
  const { linkUsedAt, ...record } = row;
  return { ...record, role: parseTeamRole(row.role), linkUsed: linkUsedAt !== null };
}

/**
 * Uses up an invitation's link, once: in one statement, only while the
 * invitation is open and unexpired and the link unused. Returns the address
 * it was sent to, or null when the link opens nothing (used, replaced,
 * expired, closed, or a wrong secret), so two presses at once cannot both
 * sign in.
 */
export async function consumeInvitationLink(invitationId: string, tokenHash: string, now: Date): Promise<string | null> {
  const [row] = await getDb()
    .update(teamInvitation)
    .set({ linkUsedAt: now })
    .where(and(
      eq(teamInvitation.id, invitationId),
      eq(teamInvitation.linkTokenHash, tokenHash),
      isNull(teamInvitation.linkUsedAt),
      eq(teamInvitation.status, "pending"),
      gt(teamInvitation.expiresAt, now),
    ))
    .returning();
  return row?.email ?? null;
}

/**
 * Gives a link back after a press that used it but did not join (no
 * session could be made, or Better Auth refused the accept, say because
 * the team is full), so the same email can try again. Only while the
 * invitation is still open and the link is the one that was used: a joined,
 * closed, or resent invitation keeps its link dead. Two presses at once are
 * still one: the second was refused while the first held the link.
 */
export async function releaseInvitationLink(invitationId: string, tokenHash: string): Promise<void> {
  await getDb()
    .update(teamInvitation)
    .set({ linkUsedAt: null })
    .where(and(eq(teamInvitation.id, invitationId), eq(teamInvitation.linkTokenHash, tokenHash), eq(teamInvitation.status, "pending")));
}

/**
 * Whether an account at this address's inbox, if any, signs in with a
 * password (test logins the owner made). Such accounts never get an emailed
 * sign-in link (skipLinksForPasswordAccounts), so an invitation link does
 * not sign them in either.
 */
export async function addressSignsInWithPassword(email: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: account.id })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(and(eq(user.mailboxKey, mailboxKey(email)), eq(account.providerId, credentialProviderId)))
    .limit(1);
  return row !== undefined;
}
