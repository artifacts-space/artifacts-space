import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { localDatabaseEnabled, localDatabaseSkipReason } from "./local-db";

/**
 * Database helpers for the invitation checks: invitations in any state,
 * what an invitation and a membership look like afterwards, and whether an
 * edit waited for approval. Local throwaway database only, like local-db.ts;
 * deleting the seeded team removes its invitations and members.
 */

let pool: Pool | null = null;

function db(): Pool {
  if (!localDatabaseEnabled()) throw new Error(localDatabaseSkipReason);
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

/**
 * Opens an invitation to `email` in a state, expiring `expiresInDays` from
 * now (negative: already expired). `emailFailed` marks its email as not
 * sent, as a send that Sendir failed does. Returns its id.
 */
export async function seedInvitation(input: { teamId: string; inviterId: string; email: string; role?: "member" | "admin"; status?: "pending" | "canceled" | "accepted" | "rejected"; expiresInDays?: number; emailFailed?: boolean }): Promise<string> {
  const id = randomUUID();
  await db().query(
    `insert into team_invitation (id, team_id, email, role, status, expires_at, inviter_id, email_failed_at) values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), $7, case when $8 then now() end)`,
    [id, input.teamId, input.email, input.role ?? "member", input.status ?? "pending", input.expiresInDays ?? 7, input.inviterId, input.emailFailed ?? false],
  );
  return id;
}

/** Whether an invitation's latest email is marked as not sent. */
export async function invitationEmailFailed(id: string): Promise<boolean> {
  const result = await db().query<{ failed: boolean }>(`select email_failed_at is not null as failed from team_invitation where id = $1`, [id]);
  return result.rows[0]?.failed ?? false;
}

/** Marks a user's address confirmed or not, as an account that never confirmed it would be. Put it back when the test ends. */
export async function setEmailVerified(userId: string, verified: boolean): Promise<void> {
  await db().query(`update "user" set email_verified = $2 where id = $1`, [userId, verified]);
}

/** Cancels an invitation a test left open, so no later page offers it. */
export async function cancelTestInvitation(id: string): Promise<void> {
  await db().query(`update team_invitation set status = 'canceled' where id = $1`, [id]);
}

/** An invitation's stored status and role. */
export async function invitationState(id: string): Promise<{ status: string; role: string | null }> {
  const result = await db().query<{ status: string; role: string | null }>(`select status, role from team_invitation where id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw new Error("No such invitation.");
  return row;
}

/** The open invitations to an address in a team: their roles and expiry times, newest first. */
export async function openInvitations(teamId: string, email: string): Promise<{ id: string; role: string | null; expiresAt: Date }[]> {
  const result = await db().query<{ id: string; role: string | null; expires_at: Date }>(
    `select id, role, expires_at from team_invitation where team_id = $1 and lower(email) = lower($2) and status = 'pending' and expires_at > now() order by created_at desc`,
    [teamId, email],
  );
  return result.rows.map((row) => ({ id: row.id, role: row.role, expiresAt: row.expires_at }));
}

/** The stored (Better Auth) role a user holds in a team, or null when they are not in it. */
export async function storedTeamRole(teamId: string, userId: string): Promise<string | null> {
  const result = await db().query<{ role: string }>(`select role from team_member where team_id = $1 and user_id = $2`, [teamId, userId]);
  return result.rows[0]?.role ?? null;
}

/** Whether a member closed the team's welcome card (team_welcome_dismissal). */
export async function welcomeDismissed(teamId: string, userId: string): Promise<boolean> {
  const result = await db().query(`select 1 from team_welcome_dismissal where team_id = $1 and user_id = $2`, [teamId, userId]);
  return result.rowCount === 1;
}

/** Removes a user from a team, so the dev user can join it again in the next run. */
export async function leaveTestTeam(teamId: string, userId: string): Promise<void> {
  await db().query(`delete from team_member where team_id = $1 and user_id = $2`, [teamId, userId]);
}

/** How many sharing requests and edit reviews wait for an artifact: zero when a team edit applied directly. */
export async function waitingReviews(publicId: string): Promise<number> {
  const result = await db().query<{ n: string }>(
    `select count(*) as n from sharing_request r join artifact a on a.id = r.artifact_id where a.public_id = $1 and r.status = 'pending'`,
    [publicId],
  );
  return Number(result.rows[0]?.n ?? 0);
}

/**
 * Fills a team's daily invitation limit (teamInviteByTeamDay, 100 a day), in
 * this window and the one before, so its next invitation is refused. Only
 * this team's bucket changes; deleting the team does not remove it, but it
 * names a team id that is never reused.
 */
export async function useUpTeamInvitations(teamId: string): Promise<void> {
  const dayMs = 86_400_000;
  const current = Math.floor(Date.now() / dayMs) * dayMs;
  await db().query(
    `insert into rate_limit_bucket (key, window_start, count) values ($1, $2, 1000), ($1, $3, 1000)
     on conflict (key, window_start) do update set count = 1000`,
    [`teamInviteByTeamDay:${teamId}`, new Date(current), new Date(current - dayMs)],
  );
}

/** An invitation's status and whether its emailed link holds a secret and was used. */
export async function invitationLinkFacts(id: string): Promise<{ status: string; hasLink: boolean; linkUsed: boolean }> {
  const result = await db().query<{ status: string; has_link: boolean; link_used: boolean }>(
    `select status, link_token_hash is not null as has_link, link_used_at is not null as link_used from team_invitation where id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw new Error("No such invitation.");
  return { status: row.status, hasLink: row.has_link, linkUsed: row.link_used };
}

/** The newest invitation to an address in a team, in any state. */
export async function newestInvitationId(teamId: string, email: string): Promise<string> {
  const result = await db().query<{ id: string }>(`select id from team_invitation where team_id = $1 and lower(email) = lower($2) order by created_at desc limit 1`, [teamId, email]);
  const id = result.rows[0]?.id;
  if (!id) throw new Error("No invitation to that address.");
  return id;
}

/** The account with this address: its id, whether the address is confirmed, and whether it has its personal team. Null when there is none. */
export async function accountFor(email: string): Promise<{ id: string; emailVerified: boolean; hasPersonalTeam: boolean } | null> {
  const result = await db().query<{ id: string; email_verified: boolean; personal: boolean }>(
    `select u.id, u.email_verified, exists (select 1 from team t join team_member m on m.team_id = t.id where t.personal and m.user_id = u.id) as personal
     from "user" u where lower(u.email) = lower($1)`,
    [email],
  );
  const row = result.rows[0];
  return row ? { id: row.id, emailVerified: row.email_verified, hasPersonalTeam: row.personal } : null;
}

/** The name stored on an account ("" for one made by an emailed link that has not taken the first step). */
export async function storedName(userId: string): Promise<string | null> {
  const result = await db().query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
  return result.rows[0]?.name ?? null;
}

/**
 * An account made before the first step asked for a name: no name, a chosen
 * handle, a confirmed address. Returns its id and handle; `email` is for the
 * deleteReviewerAccounts clean-up.
 */
export async function createUnnamedTestUser(label: string): Promise<{ id: string; email: string; handle: string }> {
  const id = randomUUID();
  const handle = `unnamed-${label}-${id.slice(0, 6)}`;
  const email = `${handle}@example.com`;
  await db().query(`insert into "user" (id, name, email, email_verified, username, username_confirmed) values ($1, '', $2, true, $3, true)`, [id, email, handle]);
  return { id, email, handle };
}

/** How many sessions an account has. */
export async function sessionCount(userId: string): Promise<number> {
  const result = await db().query<{ n: string }>(`select count(*) as n from session where user_id = $1`, [userId]);
  return Number(result.rows[0]?.n ?? 0);
}

/**
 * Clears the invitation-link limits for every network and invitation.
 * Locally every request comes from one "unknown" network, so the whole run
 * would share one 15-minute allowance; each test starts with a fresh one.
 */
export async function resetInvitationLinkLimit(): Promise<void> {
  await db().query(`delete from rate_limit_bucket where key like 'invitationLinkByNetwork:%' or key like 'invitationLinkByInvitation:%'`);
}

/** Clears one inviter's invitation limits (teamInviteByUserHour and teamInviteByUserDay), so a local run of many invitations is not refused at 20 an hour. */
export async function resetInviterLimits(userId: string): Promise<void> {
  await db().query(`delete from rate_limit_bucket where key = any($1)`, [[`teamInviteByUserHour:${userId}`, `teamInviteByUserDay:${userId}`]]);
}

/**
 * A confirmed account at a Gmail address, for the checks that Gmail spellings
 * of one inbox reach one account: Gmail rules apply only to gmail.com, so
 * these rows cannot use @example.com. The address starts with `e2e.` and
 * deleteGmailTestUsers removes it, with its personal team.
 */
export async function createGmailTestUser(): Promise<{ id: string; email: string; local: string }> {
  const id = randomUUID();
  const local = `e2e.kim.${id.slice(0, 8)}`;
  const email = `${local}@gmail.com`;
  await db().query(`insert into "user" (id, name, email, email_verified) values ($1, 'Gmail e2e', $2, true)`, [id, email]);
  return { id, email, local };
}

/** Deletes Gmail test accounts made by createGmailTestUser (and their personal teams), by id; only `e2e.` Gmail addresses. */
export async function deleteGmailTestUsers(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db().query(`delete from team where personal and created_by = any($1)`, [ids]);
  await db().query(`delete from "user" where id = any($1) and email like 'e2e.%@gmail.com'`, [ids]);
}

/** Every account whose address reaches this inbox (its mailbox key). */
export async function accountsAtInbox(email: string): Promise<{ id: string; email: string }[]> {
  const result = await db().query<{ id: string; email: string }>(`select id, email from "user" where mailbox_key = mailbox_key($1) order by created_at`, [email]);
  return result.rows;
}

/** Closes this file's pool. */
export async function closeInviteDb(): Promise<void> {
  await pool?.end();
  pool = null;
}
