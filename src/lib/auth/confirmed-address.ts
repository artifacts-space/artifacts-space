import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";

import { addressStateOf } from "@/lib/auth/address-state-query";
import { authorizePath, mayCreateAccess, oauthRouteNeedsConfirmedAddress, unconfirmedAddressCode, unconfirmedAddressMessage, type AddressState } from "@/lib/auth/confirmed-address-rules";
import { oauthPages } from "@/lib/auth/oauth-plugins";

/** Reads whether an account's address is confirmed. */
export type AddressStateFinder = (userId: string) => Promise<AddressState | null>;

/** The refusal for an account whose address is not confirmed: a 403 whose message says what to do. */
export function unconfirmedAddressError(): APIError {
  return new APIError("FORBIDDEN", { code: unconfirmedAddressCode, message: unconfirmedAddressMessage });
}

/**
 * Throws the refusal unless `userId`'s address is confirmed. Every path that
 * creates access calls this first (confirmed-address-rules.ts lists them).
 */
export async function assertAddressConfirmed(userId: string, find: AddressStateFinder = addressStateOf): Promise<void> {
  if (!mayCreateAccess(await find(userId))) throw unconfirmedAddressError();
}

/** The query of an authorization request, as the browser sent it. */
function authorizationSearch(ctx: { request?: Request | undefined; query?: unknown }): string {
  if (ctx.request) return new URL(ctx.request.url).search.slice(1);
  const query = typeof ctx.query === "object" && ctx.query !== null ? Object.entries(ctx.query) : [];
  return new URLSearchParams(query.filter((entry): entry is [string, string] => typeof entry[1] === "string")).toString();
}

/**
 * A Better Auth plugin: the OAuth server's grant routes
 * (`oauthRouteNeedsConfirmedAddress`) refuse a signed-in account whose
 * address is not confirmed, read from the database. The authorization route
 * sends the browser to the consent page, which asks the person to confirm
 * their address and start again, so no code is issued; the other routes
 * answer 403. A request without a session goes on: Better Auth sends it to
 * sign in, and an app registering itself owns nothing. Runs on HTTP and on
 * direct server calls alike.
 */
export function confirmedAddressGuard(find: AddressStateFinder = addressStateOf) {
  return {
    id: "confirmed-address-guard",
    hooks: {
      before: [
        {
          matcher: (context) => oauthRouteNeedsConfirmedAddress(context.path ?? ""),
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx);
            if (!session || mayCreateAccess(await find(session.user.id))) return;
            if (ctx.path === authorizePath) throw ctx.redirect(`${oauthPages.consent}?${authorizationSearch(ctx)}`);
            throw unconfirmedAddressError();
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
