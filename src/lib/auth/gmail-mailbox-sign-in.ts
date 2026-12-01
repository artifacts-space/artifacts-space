import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { asc, desc, eq, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { user } from "@/db/schema";
import { isGmailAddress, mailboxKey, mailboxSpelling, type MailboxAccount } from "@/lib/auth/mailbox-key-rules";

/**
 * One account per Gmail inbox at sign-in (mailbox-key-rules.ts). Better Auth
 * looks a person up by their exact address, apart from letter case, so a
 * sign-in as `kimsmith@gmail.com` would make a second, empty account next to
 * a confirmed `kim.smith@gmail.com`. These hooks hand Better Auth the
 * existing confirmed account's spelling first (a sign-in link request,
 * Google's profile, GitHub's user info), and Better Auth then signs in to it
 * with every check it already makes. Only a confirmed account is
 * ever chosen, and only for gmail.com and googlemail.com addresses; it wins
 * over an unconfirmed account at the exact address (mailboxSpelling).
 */

/** Finds the accounts whose address reaches the same inbox as `email`, oldest first. */
export type MailboxAccountFinder = (email: string) => Promise<MailboxAccount[]>;

/**
 * The accounts at `email`'s inbox, from the `mailbox_key` column, in the
 * order mailboxSpelling relies on: confirmed ones first, the account with
 * exactly this address first among them, then oldest. So the cap never
 * hides a confirmed account behind unconfirmed ones, and a confirmed
 * account at the exact address always comes first. On an inbox that
 * already has two confirmed accounts (made before this rule), each exact
 * address reaches its own account and every other spelling reaches the
 * older one; an unconfirmed account at the exact address gives way to the
 * oldest confirmed one.
 */
export async function accountsAtMailbox(email: string): Promise<MailboxAccount[]> {
  return getDb()
    .select({ email: user.email, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.mailboxKey, mailboxKey(email)))
    .orderBy(desc(user.emailVerified), desc(sql`lower(${user.email}) = ${email.toLowerCase()}`), asc(user.createdAt))
    .limit(10);
}

/**
 * The address to sign in with instead of `email`: a confirmed account's
 * other spelling of the same Gmail inbox, or null to keep `email`. Looks
 * nothing up for any other address.
 */
export async function signInSpelling(email: string, find: MailboxAccountFinder): Promise<string | null> {
  if (!isGmailAddress(email)) return null;
  return mailboxSpelling(email, await find(email));
}

const signInLinkPath = "/sign-in/magic-link";

/** A sign-in link request's body and the email it names, or null when it names none. */
function requestedEmail(body: unknown): { body: object; email: string } | null {
  if (typeof body !== "object" || body === null || !("email" in body)) return null;
  return typeof body.email === "string" ? { body, email: body.email } : null;
}

/**
 * A Better Auth plugin: a request for a sign-in link to a Gmail address
 * that no confirmed account has exactly, while a confirmed account has
 * another spelling of the same inbox, asks for that account's spelling instead. The
 * email still reaches the same inbox, and following the link signs in to
 * the existing account rather than making a new one. It runs on the HTTP
 * route and on direct server calls (an invitation link's sign-in) alike.
 */
export function gmailMailboxSignIn(find: MailboxAccountFinder = accountsAtMailbox) {
  return {
    id: "gmail-mailbox-sign-in",
    hooks: {
      before: [
        {
          matcher: (context) => context.path === signInLinkPath,
          handler: createAuthMiddleware(async (ctx) => {
            const requested = requestedEmail(ctx.body);
            const spelling = requested ? await signInSpelling(requested.email, find) : null;
            if (!requested || !spelling) return;
            return { context: { body: { ...requested.body, email: spelling } } };
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Google's `mapProfileToUser`: a Google sign-in whose Gmail address no
 * confirmed account has exactly, while a confirmed account has another spelling of
 * the same inbox, signs in with that account's spelling. Better Auth then
 * finds the account and links Google to it under its usual rules (Google
 * verified the address, the account's address is confirmed, no password
 * login; social-auth-options.ts). Any other address is left as Google sent it.
 */
export function googleMailboxProfile(find: MailboxAccountFinder = accountsAtMailbox) {
  return async (profile: { email?: string | undefined; email_verified?: boolean | undefined }): Promise<{ email?: string }> => {
    // Only an address Google verified may borrow an account's spelling; validateUserInfo refuses the rest anyway.
    if (!profile.email || profile.email_verified !== true) return {};
    const spelling = await signInSpelling(profile.email, find);
    return spelling ? { email: spelling } : {};
  };
}

/** A provider's answer to `getUserInfo`, as far as the inbox rule reads it. */
interface ProviderUserInfo {
  user: { email?: string | null | undefined; emailVerified?: boolean | undefined };
}

/**
 * GitHub's `getUserInfo`, wrapped: a GitHub sign-in whose Gmail address
 * GitHub reports verified, which no confirmed account has exactly while a
 * confirmed account has another spelling of the same inbox, signs in with
 * that account's spelling. Better Auth then finds the account and links
 * GitHub to it under its usual rules (social-auth-options.ts).
 *
 * It wraps `getUserInfo` rather than using `mapProfileToUser`, as Google
 * does, because GitHub's verified flag is not in the profile that mapping
 * is given: Better Auth reads it from GitHub's `/user/emails` inside
 * `getUserInfo` and puts it on the returned user as `emailVerified`. So the
 * wrapped call is Better Auth's own GitHub provider, unchanged, and only
 * its answer is read. An unverified address borrows nothing and looks
 * nothing up; any other address is left as GitHub sent it.
 */
export function githubMailboxUserInfo<Token, Info extends ProviderUserInfo>(
  getUserInfo: (token: Token) => Promise<Info | null>,
  find: MailboxAccountFinder = accountsAtMailbox,
): (token: Token) => Promise<Info | null> {
  return async (token) => {
    const info = await getUserInfo(token);
    const email = info?.user.email;
    if (!info || !email || info.user.emailVerified !== true) return info;
    const spelling = await signInSpelling(email, find);
    return spelling ? { ...info, user: { ...info.user, email: spelling } } : info;
  };
}
