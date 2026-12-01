import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { gmailMailboxSignIn } from "./gmail-mailbox-sign-in";
import { signInAsProvenAddress } from "./invitation-sign-in";
import { magicLinkPluginOptions, takeDevMagicLink } from "./magic-link-email";
import { skipLinksForPasswordAccounts } from "./password-sign-in-options";
import { keepCaughtSignInLink } from "./sign-in-link-capture";
import { emptyTables, memoryMailboxFinder, origin, type Tables } from "./social-auth-harness";

/*
 * The invitation link's sign-in against a real Better Auth in memory, with
 * the app's own sign-in link sender: it signs in as the given address
 * through the emailed-link machinery, emails nothing, and never catches a
 * link someone asked for over HTTP. Only the boundaries are swapped: the
 * memory adapter for Postgres and the Sendir client.
 */

const sendEmail = vi.fn();
vi.mock("@/lib/sendir", () => ({ isSendirConfigured: () => false, sendEmail: (...args: unknown[]) => sendEmail(...args) as unknown }));

function createAuth(tables: Tables) {
  return betterAuth({
    baseURL: origin,
    secret: "invitation-sign-in-test-secret-0123456789abcdef",
    database: memoryAdapter(tables),
    plugins: [magicLink({ ...magicLinkPluginOptions, sendMagicLink: skipLinksForPasswordAccounts(magicLinkPluginOptions.sendMagicLink) }), gmailMailboxSignIn(memoryMailboxFinder(tables))],
    advanced: { disableOriginCheck: false },
  });
}

const requestHeaders = () => new Headers({ origin, "user-agent": "vitest" });

async function sessionEmail(auth: ReturnType<typeof createAuth>, signedIn: { headers: Headers } | null) {
  if (!signedIn) return null;
  const session = await auth.api.getSession({ headers: signedIn.headers });
  return session?.user.email ?? null;
}

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

describe("signInAsProvenAddress", () => {
  let tables: Tables;
  let auth: ReturnType<typeof createAuth>;

  beforeEach(() => {
    tables = emptyTables();
    auth = createAuth(tables);
    sendEmail.mockClear();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });

  it("should create the account with a confirmed address and sign in when nobody has the address", async () => {
    const signedIn = await signInAsProvenAddress(auth.api, "new@example.com", requestHeaders());

    expect(signedIn?.email).toBe("new@example.com");
    expect(tables.user).toEqual([expect.objectContaining({ email: "new@example.com", emailVerified: true })]);
    expect(await sessionEmail(auth, signedIn)).toBe("new@example.com");
  });

  it("should email nothing and keep no link for later when it signs in", async () => {
    await signInAsProvenAddress(auth.api, "quiet@example.com", requestHeaders());

    expect(sendEmail).not.toHaveBeenCalled();
    expect(takeDevMagicLink("quiet@example.com")).toBeUndefined();
    expect(tables.verification, "the in-process link was used up").toEqual([]);
  });

  it("should sign in to the existing account and confirm its address when the account has the address", async () => {
    tables.user.push({ id: "u-old", email: "old@example.com", emailVerified: false, name: "Old", createdAt: new Date(), updatedAt: new Date() });
    tables.session.push({ id: "s-before", userId: "u-old", token: "before-proof", expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), updatedAt: new Date() });

    const signedIn = await signInAsProvenAddress(auth.api, "old@example.com", requestHeaders());

    expect(tables.user).toHaveLength(1);
    expect(tables.user[0]).toMatchObject({ id: "u-old", emailVerified: true });
    expect(tables.session.map((row) => row.id), "a session from before the proof is ended").not.toContain("s-before");
    expect(await sessionEmail(auth, signedIn)).toBe("old@example.com");
  });

  it("should sign in as the given address, never as the account whose cookie the request carried", async () => {
    const other = await signInAsProvenAddress(auth.api, "other@example.com", requestHeaders());
    const carried = new Headers(requestHeaders());
    carried.set("cookie", other?.headers.get("cookie") ?? "");

    const signedIn = await signInAsProvenAddress(auth.api, "invited@example.com", carried);

    expect(await sessionEmail(auth, signedIn)).toBe("invited@example.com");
  });

  it("should sign in to the confirmed account at another Gmail spelling of the inbox and create none", async () => {
    tables.user.push({ id: "u-kim", email: "kim.smith@gmail.com", emailVerified: true, name: "Kim", createdAt: at(10), updatedAt: at(10) });

    for (const spelling of ["kimsmith@gmail.com", "kim.smith+work@gmail.com", "kimsmith@googlemail.com"]) {
      const signedIn = await signInAsProvenAddress(auth.api, spelling, requestHeaders());
      expect(signedIn?.email, spelling).toBe("kim.smith@gmail.com");
      expect(await sessionEmail(auth, signedIn), spelling).toBe("kim.smith@gmail.com");
    }
    expect(tables.user.map((row) => row.id)).toEqual(["u-kim"]);
  });

  it("should sign in to the confirmed account at the same Gmail inbox when an unconfirmed account has the exact address", async () => {
    tables.user.push(
      { id: "u-kim", email: "kim.smith@gmail.com", emailVerified: true, name: "Kim", createdAt: at(10), updatedAt: at(10) },
      { id: "u-planted", email: "kimsmith@gmail.com", emailVerified: false, name: "Not Kim", createdAt: at(5), updatedAt: at(5) },
    );

    const signedIn = await signInAsProvenAddress(auth.api, "kimsmith@gmail.com", requestHeaders());

    expect(signedIn).toMatchObject({ userId: "u-kim", email: "kim.smith@gmail.com" });
    expect(tables.user.find((row) => row.id === "u-planted"), "the unconfirmed account stays unconfirmed").toMatchObject({ emailVerified: false });
    expect(tables.session.map((row) => row.userId)).toEqual(["u-kim"]);
  });

  it("should never sign in to an unconfirmed account at another Gmail spelling", async () => {
    tables.user.push({ id: "u-kim", email: "kim.smith@gmail.com", emailVerified: false, name: "Kim", createdAt: at(10), updatedAt: at(10) });

    const signedIn = await signInAsProvenAddress(auth.api, "kimsmith@gmail.com", requestHeaders());

    expect(signedIn?.email).toBe("kimsmith@gmail.com");
    expect(tables.user.find((row) => row.id === "u-kim")).toMatchObject({ emailVerified: false });
    expect(tables.session.map((row) => row.userId)).not.toContain("u-kim");
  });

  it("should never sign in to an account at another domain when only dots or a + tag differ", async () => {
    tables.user.push({ id: "u-ab", email: "a.b@company.com", emailVerified: true, name: "AB", createdAt: at(10), updatedAt: at(10) });

    for (const spelling of ["ab@company.com", "a.b+x@company.com"]) {
      const signedIn = await signInAsProvenAddress(auth.api, spelling, requestHeaders());
      expect(signedIn?.email, spelling).toBe(spelling);
    }
    expect(tables.session.map((row) => row.userId)).not.toContain("u-ab");
  });

  it("should sign in no one when the account signs in with a password", async () => {
    tables.user.push({ id: "u-pw", email: "reviewer@example.com", emailVerified: true, name: "Reviewer", createdAt: new Date(), updatedAt: new Date() });
    tables.account.push({ id: "a-pw", userId: "u-pw", providerId: "credential", accountId: "u-pw", password: "hash", createdAt: new Date(), updatedAt: new Date() });

    const signedIn = await signInAsProvenAddress(auth.api, "reviewer@example.com", requestHeaders());

    expect(signedIn).toBeNull();
    expect(tables.session).toEqual([]);
  });

  it("should end at once, and hand back nothing, a session for an inbox the link did not prove", async () => {
    const signOut = vi.fn(() => Promise.resolve());
    const stray = {
      signInMagicLink: () => Promise.resolve(keepCaughtSignInLink(`${origin}/api/auth/magic-link/verify?token=t1`)),
      magicLinkVerify: () => Promise.resolve({ headers: new Headers({ "set-cookie": "better-auth.session_token=stray; Path=/" }), response: { user: { id: "u-else", email: "someone-else@example.com" } } }),
      signOut,
    };

    const signedIn = await signInAsProvenAddress(stray, "invited@example.com", requestHeaders());

    expect(signedIn).toBeNull();
    expect(signOut).toHaveBeenCalledWith({ headers: expect.any(Headers) as Headers });
  });

  it("should still send the link as usual when someone asks for a sign-in link over HTTP", async () => {
    const response = await auth.handler(new Request(`${origin}/api/auth/sign-in/magic-link`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ email: "web@example.com" }),
    }));

    expect(response.status).toBe(200);
    expect(takeDevMagicLink("web@example.com")).toMatch(/\/magic-link\/verify\?token=/);
    expect(tables.session).toEqual([]);
  });
});
