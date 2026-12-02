import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestAuth, emptyTables, env, existingUser, invitationPath, origin, signInWith, stubProviders, type Tables, type TestAuth } from "./social-auth-harness";
import { socialProviders } from "./social-auth-options";

/*
 * One account per Gmail inbox for GitHub sign-in, through the whole round
 * trip on a real Better Auth instance with the app's options
 * (social-auth-harness.ts). A GitHub sign-in at another spelling of a
 * confirmed account's Gmail inbox lands in that account, only when GitHub
 * verified the address, only at gmail.com and googlemail.com, and never in
 * an unconfirmed account.
 */

describe("GitHub sign-in at another spelling of a Gmail inbox", () => {
  let tables: Tables;
  let auth: TestAuth;

  beforeEach(() => {
    tables = emptyTables();
    auth = createTestAuth(tables);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const githubAccounts = () => tables.account.filter((row) => row.providerId === "github");

  it("should land a verified GitHub Gmail sign-in in the confirmed account at the same inbox and create none", async () => {
    for (const [id, spelling] of [[101, "firstlast@gmail.com"], [102, "first.last+code@gmail.com"], [103, "firstlast@googlemail.com"]] as const) {
      tables = emptyTables();
      auth = createTestAuth(tables);
      const userId = existingUser(tables, { verified: true, address: "first.last@gmail.com" });
      stubProviders({ github: { id, verified: true, email: spelling } });

      const location = await signInWith(auth, "github");

      expect(location, spelling).toBe(`${origin}${invitationPath}`);
      expect(tables.user.map((row) => row.email), spelling).toEqual(["first.last@gmail.com"]);
      expect(githubAccounts(), spelling).toEqual([expect.objectContaining({ userId, accountId: String(id) })]);
      expect(tables.session.map((row) => row.userId), spelling).toEqual([userId]);
      vi.restoreAllMocks();
    }
  });

  it("should land in the confirmed account when an unconfirmed account has the exact address", async () => {
    const userId = existingUser(tables, { verified: true, address: "firstlast@gmail.com" });
    const now = new Date();
    tables.user.push({ id: "planted", email: "first.last@gmail.com", emailVerified: false, name: "Not Sam", image: null, createdAt: now, updatedAt: now });
    stubProviders({ github: { id: 104, verified: true, email: "first.last@gmail.com" } });

    await signInWith(auth, "github");

    expect(githubAccounts()).toEqual([expect.objectContaining({ userId })]);
    expect(tables.session.map((row) => row.userId)).toEqual([userId]);
  });

  it("should never reach the confirmed account when GitHub has not verified the address", async () => {
    const userId = existingUser(tables, { verified: true, address: "first.last@gmail.com" });
    stubProviders({ github: { id: 105, verified: false, email: "firstlast@gmail.com" } });

    await signInWith(auth, "github");

    expect(githubAccounts().map((row) => row.userId)).not.toContain(userId);
    expect(tables.session.map((row) => row.userId)).not.toContain(userId);
  });

  it("should never join an unconfirmed account at the same Gmail inbox under another spelling", async () => {
    const userId = existingUser(tables, { verified: false, address: "firstlast@gmail.com" });
    stubProviders({ github: { id: 106, verified: true, email: "first.last@gmail.com" } });

    await signInWith(auth, "github");

    expect(githubAccounts().map((row) => row.userId)).not.toContain(userId);
    expect(tables.session.map((row) => row.userId)).not.toContain(userId);
    expect(tables.user.find((row) => row.id === userId)).toMatchObject({ email: "firstlast@gmail.com", emailVerified: false });
  });

  it("should never join an account at another domain when only dots or a + tag differ", async () => {
    const userId = existingUser(tables, { verified: true, address: "first.last@example.com" });
    for (const [id, spelling] of [[107, "firstlast@example.com"], [108, "first.last+x@example.com"]] as const) {
      stubProviders({ github: { id, verified: true, email: spelling } });
      await signInWith(auth, "github");
      vi.restoreAllMocks();
    }

    expect(githubAccounts().map((row) => row.userId)).not.toContain(userId);
    expect(tables.session.map((row) => row.userId)).not.toContain(userId);
  });

  it("should use Better Auth's own GitHub profile reading when no account lookup is given", () => {
    expect(socialProviders(env).github).not.toHaveProperty("getUserInfo");
  });
});
