import { sameMailbox } from "@/lib/auth/mailbox-key-rules";

/**
 * Pure decisions for the link in a team invitation email: one click signs
 * the invited person in as the invited address (creating the account when
 * there is none), confirms that address, and joins the team. Holding the
 * link proves the inbox, as an emailed sign-in link does. Client-safe.
 *
 * The secret rides in the URL's fragment (`#key=…`), which browsers never
 * send to a server: it stays out of request logs, proxies, and Referer
 * headers, and a mail scanner that fetches the link sends nothing that
 * opens it. The page reads it in the browser and sends it only in the body
 * of a server action, and only a press of Join uses it up.
 */

/** The fragment parameter that carries the link secret. */
export const INVITATION_LINK_KEY = "key";

/** A link secret as newInvitationLinkToken makes it: 32 bytes in base64url. */
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

/** Whether a value has the shape of a link secret. Says nothing about whether it opens anything. */
export function isInvitationLinkToken(value: string): boolean {
  return tokenPattern.test(value);
}

/** The path the invitation email links to, with the secret in the fragment. */
export function invitationLinkPath(invitationId: string, token: string): string {
  return `/invitations/${encodeURIComponent(invitationId)}#${INVITATION_LINK_KEY}=${token}`;
}

/** The link secret in a location's fragment (`#key=…`), or null when there is none or it has the wrong shape. */
export function readInvitationLinkToken(hash: string): string | null {
  const value = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash).get(INVITATION_LINK_KEY);
  return value !== null && isInvitationLinkToken(value) ? value : null;
}

/** An invitation found by its id and its link secret together. */
export interface InvitationLinkFacts {
  email: string;
  status: string;
  expiresAt: Date;
  /** Whether the link was already used to sign in and join. */
  linkUsed: boolean;
}

/** Who opens the link: the signed-in account, or null when signed out. */
export interface InvitationLinkViewer {
  email: string;
  emailVerified: boolean;
  /** Whether the viewer is already in the invitation's team. */
  isMember: boolean;
}

/**
 * What the link shows:
 * - `join`: signed out, signed in as the invited address, or signed in to a confirmed account at
 *   another Gmail spelling of the invited inbox; one press signs in (when needed) and joins.
 * - `switch`: signed in as another address, or to an unconfirmed account at another spelling of the
 *   invited inbox; the person chooses to switch to the invited address and join, or stay.
 * - `member`: the viewer is already in the team.
 * - `used`, `expired`, `canceled`, `declined`: the invitation is closed.
 * - `dead`: the link opens nothing (a wrong or replaced secret, or one already used while the
 *   invitation is still open): the page falls back to signing in, as an invitation without a link does.
 */
export type InvitationLinkState = "join" | "switch" | "member" | "used" | "expired" | "canceled" | "declined" | "dead";

const closedStates: Record<string, InvitationLinkState> = { accepted: "used", canceled: "canceled", rejected: "declined" };

/**
 * Whether a press of Join keeps the viewer in their own account. The
 * invited address itself does, confirmed or not: signing in with the link
 * confirms it. Another spelling of the same inbox does only when its
 * address is confirmed (Join then readdresses the invitation to it):
 * unconfirmed, the link's sign-in would leave it for the invited address's
 * own account, so the person chooses that switch.
 */
function joinsAsViewer(viewer: InvitationLinkViewer, invitedEmail: string): boolean {
  if (viewer.email.toLowerCase() === invitedEmail.toLowerCase()) return true;
  return viewer.emailVerified && sameMailbox(viewer.email, invitedEmail);
}

/**
 * Decides what the link shows. `invitation` is null unless the id and the
 * secret match the same invitation, so a secret never opens another
 * invitation. Closed states come before the viewer, as on the invitation page.
 */
export function invitationLinkState(invitation: InvitationLinkFacts | null, viewer: InvitationLinkViewer | null, now: Date): InvitationLinkState {
  if (!invitation) return "dead";
  if (viewer?.isMember) return "member";
  const closed = closedStates[invitation.status];
  if (closed) return closed;
  if (invitation.status !== "pending" || invitation.linkUsed) return "dead";
  if (invitation.expiresAt.getTime() <= now.getTime()) return "expired";
  if (viewer && !joinsAsViewer(viewer, invitation.email)) return "switch";
  return "join";
}

/**
 * What a press of Join does:
 * - `accept`: the viewer is already signed in as the confirmed invited address; join as them.
 * - `sign-in`: sign in as the invited address (ending the current session first when there is
 *   one), then join. Never chosen for another account unless the person chose to switch.
 * - `refuse`: nothing happens; `state` says why.
 */
export type InvitationLinkPlan = { kind: "accept" } | { kind: "sign-in"; endCurrentSession: boolean } | { kind: "refuse"; state: InvitationLinkState };

/** Decides a press of Join from the link's state, the viewer, and whether they chose to switch accounts. */
export function invitationLinkPlan(state: InvitationLinkState, viewer: InvitationLinkViewer | null, switchAccount: boolean): InvitationLinkPlan {
  if (state === "switch") return switchAccount ? { kind: "sign-in", endCurrentSession: true } : { kind: "refuse", state };
  if (state !== "join") return { kind: "refuse", state };
  if (!viewer) return { kind: "sign-in", endCurrentSession: false };
  // The invited address, not confirmed yet: signing in with the link confirms it.
  return viewer.emailVerified ? { kind: "accept" } : { kind: "sign-in", endCurrentSession: true };
}

/** Why a press of Join did nothing, in words for the person. */
export function invitationLinkRefusal(state: InvitationLinkState): string {
  switch (state) {
    case "switch":
      return "This invitation is for another email address. Choose to switch accounts to join.";
    case "member":
      return "You are already in this team.";
    case "expired":
      return "This invitation expired. Ask the person who invited you to send a new one.";
    case "canceled":
      return "This invitation was canceled. If you got a newer invitation email, use the link in that one.";
    case "declined":
      return "You declined this invitation.";
    case "used":
      return "This invitation was already used.";
    default:
      return "This link no longer works. Sign in to see your invitations.";
  }
}
