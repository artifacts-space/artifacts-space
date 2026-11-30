import { applySetCookies } from "better-auth/cookies";

import { catchSignInLink } from "@/lib/auth/sign-in-link-capture";

/** The two Better Auth calls an invitation link's sign-in makes: its sign-in link request and that link's check. */
export interface ProvenAddressAuth {
  signInMagicLink: (input: { body: { email: string }; headers: Headers }) => Promise<unknown>;
  magicLinkVerify: (input: { query: { token: string }; headers: Headers; returnHeaders: true }) => Promise<{ headers: Headers }>;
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
 * `revokeUnprovenAccountAccess`); and the new session's cookie is set on the
 * response. The caller must already have proved the person holds the inbox
 * (an invitation link used once) and must pass the address it was sent to,
 * never one from the request.
 *
 * Returns headers that carry the new session, for calls later in the same
 * request, or null when no link was made: Better Auth makes none for an
 * account that signs in with a password or for an agent's address.
 */
export async function signInAsProvenAddress(auth: ProvenAddressAuth, email: string, requestHeaders: Headers): Promise<Headers | null> {
  const signedOut = withoutCookies(requestHeaders);
  const url = await catchSignInLink(() => auth.signInMagicLink({ body: { email }, headers: signedOut }));
  const token = url ? new URL(url).searchParams.get("token") : null;
  if (!token) return null;
  const answer = await auth.magicLinkVerify({ query: { token }, headers: signedOut, returnHeaders: true });
  const sessionHeaders = new Headers(signedOut);
  applySetCookies(sessionHeaders, answer.headers.getSetCookie());
  return sessionHeaders;
}
