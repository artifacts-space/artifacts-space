/**
 * What an account loses when its address is confirmed after it was not:
 * every way in that someone made before anyone proved they hold the inbox.
 *
 * An account can exist unconfirmed (`email_verified` false): until GitHub
 * sign-in was refused for unverified addresses, a GitHub profile with an
 * address its holder never confirmed made one. Whoever made it could add API
 * tokens, agents and their tokens, MCP connections, app grants, browser
 * notifications, and invitations to its teams. When the owner of the inbox
 * later proves it (an emailed sign-in link, an invitation link, or a
 * provider that now reports the address verified), Better Auth's emailed-link
 * check deletes only social logins and sessions
 * (`revokeUnprovenAccountAccess`). Everything else is revoked here.
 *
 * The revocation runs in Postgres, in a trigger on `"user"` (migration
 * 0057_revoke_unproven_access.sql), because only there is the change itself
 * visible: Better Auth's update hooks never see the old value (the before
 * hook gets only the changed fields, without the user's id; the after hook
 * gets only the new row, and may run after the transaction), and production
 * talks to Neon over HTTP, where a hook cannot make its deletes one
 * transaction with the change. A trigger sees the old and new row in the
 * same statement, so no path can confirm an address without it: Better Auth,
 * the owner's scripts, and older code during a deploy alike. It runs before
 * the confirming sign-in makes its new session, so that session is kept.
 *
 * This file is the trigger's source of truth: `unproven-access-rules.test.ts`
 * checks the migration holds `confirmationCondition` and every statement
 * below word for word, and that every column that points at a user is
 * listed here as revoked or kept, with a reason, so a new kind of grant
 * cannot be added without a decision. `unproven-access.db.test.ts` runs it.
 */

/** The trigger's condition: the update turned an unconfirmed address into a confirmed one. */
export const confirmationCondition = "OLD.email_verified = false AND NEW.email_verified = true";

/** One kind of access the trigger takes away, the column that ties it to the account, and its statement. */
export interface RevokedGrant {
  /** `table.column` that names the account. */
  column: string;
  what: string;
  /** The statement in the trigger, with `NEW.id` for the account. */
  statement: string;
}

/** Everything confirming an address revokes, in the trigger's order. */
export const revokedOnConfirmation: readonly RevokedGrant[] = [
  { column: "session.user_id", what: "web sessions (the confirming sign-in makes its own after)", statement: "DELETE FROM session WHERE user_id = NEW.id" },
  {
    column: "agent.owner_id",
    what: "API tokens of the account and of the agents it added, and their MCP connection records (cascade)",
    statement: "DELETE FROM api_token WHERE user_id = NEW.id OR user_id IN (SELECT user_id FROM agent WHERE owner_id = NEW.id)",
  },
  { column: "api_token.user_id", what: "the account's API tokens (the statement above)", statement: "DELETE FROM api_token WHERE user_id = NEW.id OR user_id IN (SELECT user_id FROM agent WHERE owner_id = NEW.id)" },
  { column: "oauth_client.user_id", what: "OAuth apps the account registered, with every grant made through them (cascade)", statement: "DELETE FROM oauth_client WHERE user_id = NEW.id" },
  { column: "oauth_access_token.user_id", what: "MCP apps' access tokens", statement: "DELETE FROM oauth_access_token WHERE user_id = NEW.id" },
  { column: "oauth_refresh_token.user_id", what: "MCP apps' refresh tokens", statement: "DELETE FROM oauth_refresh_token WHERE user_id = NEW.id" },
  { column: "oauth_consent.user_id", what: "approvals that let an app skip the consent page", statement: "DELETE FROM oauth_consent WHERE user_id = NEW.id" },
  { column: "mcp_connection.user_id", what: "MCP connection records", statement: "DELETE FROM mcp_connection WHERE user_id = NEW.id" },
  { column: "push_subscription.user_id", what: "browsers that receive the account's notifications", statement: "DELETE FROM push_subscription WHERE user_id = NEW.id" },
  {
    column: "team_invitation.inviter_id",
    what: "open invitations the account sent, which would let their holders join its teams",
    statement: "UPDATE team_invitation SET status = 'canceled' WHERE inviter_id = NEW.id AND status = 'pending'",
  },
  {
    column: "verification.value",
    // A text search, never a JSON cast: it cannot raise, so a value it cannot read never blocks the confirmation (Better
    // Auth has deleted the logins and sessions by then), and it needs no particular Postgres version. Better Auth writes
    // these values with JSON.stringify, so the account appears as `"userId":"<id>"`; inside a JSON string a quote is
    // escaped, so text a person typed cannot match.
    what: "OAuth authorization codes and pending approvals made for the account (values that name it as userId)",
    statement: `DELETE FROM verification WHERE strpos(value, '"userId":' || to_json(NEW.id)::text) > 0`,
  },
];

/** Columns that point at a user but grant no way in to the account, and why each is kept. */
export const keptOnConfirmation: Readonly<Record<string, string>> = {
  "account.user_id":
    "Sign-in logins. Better Auth's emailed-link check deletes them before it confirms; a provider that confirms the address is the login proving it.",
  "agent.user_id": "An agent's own user row. Its tokens go with its owner (agent.owner_id).",
  "agent.muted_by": "Who muted an agent: a record, not access.",
  "artifact.user_id": "Content the account wrote, which the owner of the inbox now holds.",
  "artifact.original_author_id": "Authorship record.",
  "artifact.updated_by": "Authorship record.",
  "artifact_edit_lease.user_id": "A short editing lock; it lets no one in.",
  "artifact_file.uploader_id": "Authorship record.",
  "artifact_file_copy.uploader_id": "Authorship record.",
  "artifact_file_copy.replaced_by": "Authorship record.",
  "artifact_report.reporter_id": "A report the account made.",
  "artifact_report.resolved_by": "A record of who resolved a report.",
  "artifact_version.created_by": "Authorship record.",
  "comment.author_id": "Content the account wrote.",
  "comment.resolved_by": "A record of who resolved a thread.",
  "confirmation_skip.user_id": "A preference: which confirmations the account turned off.",
  "frame_capture.captured_by": "Authorship record.",
  "mention.recipient_id": "Mentions of the account, which the owner of the inbox now reads.",
  "mention.actor_id": "A record of who mentioned someone.",
  "notification.recipient_id": "The account's notifications, which the owner of the inbox now reads.",
  "notification.actor_id": "A record of who caused a notification.",
  "notification_setting.user_id": "A preference.",
  "project.user_id": "The account's own projects.",
  "project.created_by": "Authorship record.",
  "sharing_request.requested_by": "A request the account made; an owner or admin still decides it.",
  "sharing_request.decided_by": "A record of who decided a request.",
  "team.created_by": "Who created a team. Its members are kept: see team_member.user_id.",
  "team.default_theme_set_by": "Audit record.",
  "team_member.user_id":
    "Memberships. An unconfirmed account cannot accept an invitation (requireEmailVerificationOnInvitation), so these are its own teams; people already in a team it created stay, as removing other people is the team owner's call.",
  "team_permission_audit.actor_id": "Audit record.",
  "team_role_assignment.assigned_by": "Audit record.",
  "team_theme_preset.created_by": "Authorship record.",
  "team_theme_preset.updated_by": "Authorship record.",
  "team_theme_revision.created_by": "Authorship record.",
  "team_welcome_dismissal.user_id": "A preference.",
  "thread_mute.agent_id": "An agent muted in a thread: a setting, not access.",
  "thread_mute.muted_by": "A record of who muted an agent.",
};

/** The `table.column` names in `columns` that are neither revoked nor kept, so they still need a decision. */
export function unclassifiedUserColumns(columns: readonly string[]): string[] {
  const revoked = new Set(revokedOnConfirmation.map((grant) => grant.column));
  return columns.filter((column) => !revoked.has(column) && !Object.hasOwn(keptOnConfirmation, column));
}

/** The trigger's statements, each once, in order. */
export function revocationStatements(): string[] {
  return [...new Set(revokedOnConfirmation.map((grant) => grant.statement))];
}
