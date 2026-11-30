import { createHash } from "node:crypto";

import { APIError } from "better-auth/api";

import { reserveBudgetedEmail } from "@/lib/email/budget";
import { INVITATION_BUDGET_CODE, INVITATION_BUDGET_MESSAGE } from "@/lib/email/budget-rules";
import { html, renderEmail } from "@/lib/email/layout";
import { refuseUndeliverableAddress } from "@/lib/email/undeliverable-refusal";
import { isSendirConfigured, sendEmail } from "@/lib/sendir";
import { siteUrl } from "@/lib/site-origin";

import { storeInvitationLinkHash } from "./invitation-link-queries";
import { invitationLinkPath } from "./invitation-link-rules";
import { hashInvitationLinkToken, newInvitationLinkToken } from "./invitation-link-token";

interface TeamInvitationEmail {
  invitationId: string;
  email: string;
  teamName: string;
  inviterName: string;
  /** When the link stops working. A resend moves it, which gives the resent email its own idempotency key. */
  expiresAt: Date;
}

/**
 * One key per email sent: the invitation and its expiry. Sendir keeps a key
 * for good, so a key from the id alone would swallow every resend; a resend
 * moves the expiry, so it sends. A retry of the same send keeps the key.
 */
export function invitationIdempotencyKey(invitationId: string, expiresAt: Date) {
  return `team-invitation:${createHash("sha256").update(`${invitationId}:${expiresAt.toISOString()}`).digest("hex")}`;
}

/** The invitation page with no link secret: what the inviter copies from the Members list. Never built from the request. */
export function invitationUrl(invitationId: string) {
  return siteUrl(`/invitations/${encodeURIComponent(invitationId)}`);
}

/** The invitation email's link: the invitation page with its one-use secret in the fragment (invitation-link-rules.ts). */
export function invitationEmailUrl(invitationId: string, token: string) {
  return siteUrl(invitationLinkPath(invitationId, token));
}

/** The team invitation in the shared layout. Team and inviter names are escaped. */
export function renderTeamInvitationEmail(url: string, teamName: string, inviterName: string, email: string) {
  return renderEmail({
    title: `Join ${teamName} on artifacts.space`,
    preview: `${inviterName} invited you to the team. Join with one click and start editing its artifacts.`,
    heading: html`Join ${teamName} on artifacts.space`,
    paragraphs: [
      html`${inviterName} invited you to the team. Join to read and edit the artifacts the team shares, with no approval needed inside the team.`,
      html`The button signs you in as ${email} and adds you to the team. You need no password and no other email. The link works once, only for this address, and it expires in 7 days.`,
    ],
    action: { label: "Join the team", url },
    note: html`If you did not expect this email, you can ignore it. Do not forward it: the link signs in as you.`,
    reason: "You got this email because someone invited this address to a team on artifacts.space.",
    text: `${inviterName} invited you to join ${teamName} on artifacts.space. Join to read and edit the artifacts the team shares.\n\nJoin the team:\n${url}\n\nThe link signs you in as ${email} and adds you to the team. You need no password and no other email. It works once, only for this address, and it expires in 7 days. Do not forward this email: the link signs in as you. If you did not expect it, you can ignore it.`,
  });
}

/**
 * Invitation links "sent" in development without Sendir, so local checks can
 * follow them (/api/dev/invitation-link). Kept on `globalThis`: the server
 * action that sends and the route that reads load this module separately.
 */
declare global {
  var devInvitationLinks: Map<string, string> | undefined;
}

function devOutbox(): Map<string, string> {
  globalThis.devInvitationLinks ??= new Map<string, string>();
  return globalThis.devInvitationLinks;
}

/** Returns and forgets the last development invitation link for an email address. */
export function takeDevInvitationLink(email: string) {
  const key = email.toLowerCase();
  const url = devOutbox().get(key);
  devOutbox().delete(key);
  return url;
}

/**
 * Sends a team invitation with Sendir. Each email carries a new one-use
 * link secret; once the email went out, its hash replaces the one before,
 * so a resend makes the earlier email's link stop working, and a failed
 * send leaves the earlier link working. In local development without
 * Sendir keys, it prints the link to the server log and keeps it for
 * /api/dev/invitation-link instead. Each send uses one email of the shared
 * daily budget, so invitations can never use up the quota sign-in links
 * need; over budget it refuses with a message to show. An address Sendir
 * says cannot receive mail is refused with a 422 and the
 * `EMAIL_UNDELIVERABLE` code. Better Auth swallows what this throws, so the
 * teams plugin hands those refusals to the caller (invitation-send-refusal.ts).
 */
export async function sendTeamInvitationEmail(input: TeamInvitationEmail) {
  if (!(await reserveBudgetedEmail("team-invitation"))) throw new APIError("TOO_MANY_REQUESTS", { code: INVITATION_BUDGET_CODE, message: INVITATION_BUDGET_MESSAGE });
  const token = newInvitationLinkToken();
  const url = invitationEmailUrl(input.invitationId, token);
  if (!isSendirConfigured()) {
    if (process.env.NODE_ENV === "production") throw new Error("Sendir is not configured, so invitations cannot be sent.");
    await storeInvitationLinkHash(input.invitationId, hashInvitationLinkToken(token));
    devOutbox().set(input.email.toLowerCase(), url);
    console.info(`[teams] Invitation to ${input.teamName} for ${input.email}: ${url}`);
    return;
  }

  const { error } = await sendEmail(
    {
      to: input.email,
      fromName: "artifacts.space",
      subject: `Join ${input.teamName} on artifacts.space`,
      ...renderTeamInvitationEmail(url, input.teamName, input.inviterName, input.email),
    },
    { idempotencyKey: invitationIdempotencyKey(input.invitationId, input.expiresAt) },
  );
  refuseUndeliverableAddress(error);
  if (error) throw new Error(`Sendir could not send the invitation: ${error.name} (${String(error.statusCode ?? "no answer")})`);
  await storeInvitationLinkHash(input.invitationId, hashInvitationLinkToken(token));
}
