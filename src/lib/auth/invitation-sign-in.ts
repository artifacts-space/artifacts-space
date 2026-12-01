import { applySetCookies } from "better-auth/cookies";

import { sameMailbox } from "@/lib/auth/mailbox-key-rules";
import { catchSignInLink } from "@/lib/auth/sign-in-link-capture";

/**
 * The Better Auth calls an invitation link's sign-in makes: its sign-in link
 * request, that link's check, and a sign-out for a session it must not keep.
 */
export interface ProvenAddressAuth {
  signInMagicLink: (input: { body: { email: string }; headers: Headers }) => Promise<unknown>;
  magicLinkVerify: (input: { query: { token: string }; headers: Headers; returnHeaders: true }) => Promise<{ headers: Headers; response: { user: { id: string; email: string } } }>;
  signOut: (input: { headers: Headers }) => Promise<unknown>;
}

/** A session signInAsProvenAddress made: headers that carry it, and its account. */
export interface ProvenSession {
  headers: Headers;
  userId: string;
  email: string;
}

/** The request's headers with no cookies, so nothing the browser sent stands in for the new session. */
function withoutCookies(requestHeaders: Headers): Headers {
  const copy = new Headers(requestHeaders);
  copy.delete("cookie");
  return copy;
}

/**
 * Signs in as `email` through Better Auth's own emailed-link sign-in, run in
 * this call: it asks for a sign-in link for the address, catches the link
 * before any email goes out (sign-in-link-capture.ts), and follows it. So an
 * invitation link signs in exactly as a sign-in link does: an account is
 * created when there is none, through the same user hooks (personal team,
 * username), with the address confirmed; an unconfirmed account is
 * confirmed and loses the access it gained before (Better Auth's
 * `revokeUnprovenAccountAccess`, and the trigger unproven-access-rules.ts
 * describes); and the new session's cookie is set on the
 * response. The caller must already have proved the person holds the inbox
 * (an invitation link used once) and must pass the address it was sent to,
 * never one from the request.
 *
 * A Gmail address whose inbox already has a confirmed account under another
 * spelling signs in to that account (gmailMailboxSignIn), so the address
 * signed in can differ from `email` in its spelling, never in its inbox.
 *
 * Returns headers that carry the new session, for calls later in the same
 * request, and the id and address of the account signed in; or null when no link
 * was made (Better Auth makes none for an account that signs in with a
 * password or for an agent's address), or when the account signed in does
 * not reach the same inbox as `email` (that session is ended at once, and
 * since its cookie was already set, the browser ends up signed out).
 */
export async function signInAsProvenAddress(auth: ProvenAddressAuth, email: string, requestHeaders: Headers): Promise<ProvenSession | null> {
  const signedOut = withoutCookies(requestHeaders);
  const url = await catchSignInLink(() => auth.signInMagicLink({ body: { email }, headers: signedOut }));
  const token = url ? new URL(url).searchParams.get("token") : null;
  if (!token) return null;
  const answer = await auth.magicLinkVerify({ query: { token }, headers: signedOut, returnHeaders: true });
  const sessionHeaders = new Headers(signedOut);
  applySetCookies(sessionHeaders, answer.headers.getSetCookie());
  // The link proved one inbox: a session for any other is ended at once and never used.
  // Its cookie already replaced the browser's, so this leaves the browser signed out.
  // Unreachable today: every spelling Better Auth or gmailMailboxSignIn picks passes sameMailbox.
  if (!sameMailbox(answer.response.user.email, email)) {
    await auth.signOut({ headers: sessionHeaders });
    return null;
  }
  return { headers: sessionHeaders, userId: answer.response.user.id, email: answer.response.user.email };
}
