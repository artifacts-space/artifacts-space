import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Catches a sign-in link that the server asks Better Auth for itself, so the
 * link is followed in the same call and never emailed (invitation-sign-in.ts).
 * Only code that runs inside `catchSignInLink` can catch one: an HTTP
 * request for a sign-in link never runs there, so its link is always
 * emailed as usual. Server only.
 */

interface CaughtLink {
  url: string | null;
}

const catcher = new AsyncLocalStorage<CaughtLink>();

/**
 * Keeps `url` when the current call runs inside `catchSignInLink`, and says
 * whether it did. The sign-in email sender asks this first; on true it sends
 * nothing.
 */
export function keepCaughtSignInLink(url: string): boolean {
  const caught = catcher.getStore();
  if (!caught) return false;
  caught.url = url;
  return true;
}

/**
 * Runs `request` (a server call to Better Auth's sign-in link endpoint) and
 * returns the link it made, or null when none was made: Better Auth makes
 * none for an account that signs in with a password, or for an agent's
 * address.
 */
export async function catchSignInLink(request: () => Promise<unknown>): Promise<string | null> {
  const caught: CaughtLink = { url: null };
  await catcher.run(caught, request);
  return caught.url;
}
