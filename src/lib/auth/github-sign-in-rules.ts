/**
 * GitHub sign-in, as pure rules. Better Auth reads them in
 * `social-auth-options.ts` (`validateUserInfo`).
 *
 * GitHub lets a person put any address on their profile and make it primary
 * before they confirm it. Better Auth reads GitHub's `verified` flag for that
 * address into the incoming user's `emailVerified`, and without this rule it
 * would create an account for an address nobody proved: an account the real
 * owner of the inbox would later find holding tokens, agents, and app grants
 * someone else made.
 */

/** What Better Auth's `user.validateUserInfo` hook is told about an incoming GitHub identity. */
export interface IncomingGithubIdentity {
  user: { emailVerified?: unknown };
  source: {
    method: string;
    action?: string | undefined;
    oauth?: { providerId: string } | undefined;
  };
}

/** The refusal for a GitHub sign-in that would create an account from an address GitHub has not verified. */
export const unverifiedGithubEmail = {
  error: "github_email_not_verified",
  errorDescription: "GitHub has not confirmed this email address. Sign in with an emailed link instead.",
} as const;

/**
 * Refuses a GitHub sign-in that would create an account from an address
 * GitHub does not report verified (Better Auth's `emailVerified`, already
 * read as a boolean; anything but true counts as unverified). Signing in to
 * an account GitHub is already linked to, and linking, pass: Better Auth's
 * own linking rule already refuses an address GitHub did not verify, and an
 * account made before this rule keeps its sign-in. Other providers and
 * methods pass through unchanged.
 */
export function githubIdentityProblem(identity: IncomingGithubIdentity): typeof unverifiedGithubEmail | undefined {
  const { method, action, oauth } = identity.source;
  if (method !== "oauth" || oauth?.providerId !== "github") return undefined;
  if (action !== "create-user") return undefined;
  return identity.user.emailVerified === true ? undefined : unverifiedGithubEmail;
}
