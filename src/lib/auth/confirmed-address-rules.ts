/**
 * Who may create access, as pure rules: only an account whose address is
 * confirmed. An unconfirmed account (one that GitHub made before unverified
 * addresses were refused) carries no proof that its holder owns the inbox,
 * so it cannot add a way in that the inbox's real owner would later inherit:
 * API tokens, agents and their tokens, MCP apps' approvals and codes, OAuth
 * apps it owns, shared teams, or team invitations. Nothing it already holds
 * is revoked or disabled, and confirming the address deletes nothing beyond
 * what Better Auth already does (`revokeUnprovenAccountAccess`).
 *
 * The guard (confirmed-address.ts) reads the address's state from the
 * database, never from the session cookie, which keeps the user for five
 * minutes.
 */

/** The code every refusal carries, so a page can offer the confirmation control. */
export const unconfirmedAddressCode = "EMAIL_NOT_CONFIRMED";

/** What a refusal says: what is wrong and what to do. */
export const unconfirmedAddressMessage = "Confirm your email address first. Open the sign-in link we email to it, then try again.";

/** An account as the guard reads it, or null when there is none. */
export interface AddressState {
  emailVerified: boolean;
}

/** True only when the account exists and its address is confirmed. */
export function mayCreateAccess(account: AddressState | null): boolean {
  return account?.emailVerified === true;
}

/**
 * The OAuth server's routes that make a grant for the signed-in person:
 * an authorization (a code, or the consent page), the consent itself, a
 * change to it, the step after sign-in that can issue a code, and an app
 * owned by the person. Registration takes no session from an app, so it is
 * checked only when a person's session comes with it (the app would be
 * theirs); without one it owns nothing and passes.
 */
const grantRoutes = new Set(["/oauth2/authorize", "/oauth2/continue", "/oauth2/consent", "/oauth2/update-consent", "/oauth2/create-client", "/oauth2/register"]);

/** True when a request to this OAuth route must come from a confirmed account. */
export function oauthRouteNeedsConfirmedAddress(path: string): boolean {
  return grantRoutes.has(path);
}

/** The authorization route, which a browser follows; it is answered with a page, not an error. */
export const authorizePath = "/oauth2/authorize";

/** The query parameters the OAuth server adds when it signs a request for the consent page. */
const signatureParams = ["sig", "exp", "ba_iat", "ba_param"];

/**
 * The address that starts an app's authorization again, from the query
 * the consent page was given (signed or not): the same request without the
 * signature, under Better Auth's base path. After the person confirms their
 * address, following it asks for their approval as if for the first time.
 */
export function authorizationRetryPath(search: string, basePath = "/api/auth"): string {
  const query = new URLSearchParams(search);
  for (const name of signatureParams) query.delete(name);
  return `${basePath}${authorizePath}?${query.toString()}`;
}
