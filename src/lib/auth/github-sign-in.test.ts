import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestAuth, emptyTables, existingUser, expectRefused, invitationPath, origin, signInWith, stubProviders, type Tables, type TestAuth } from "./social-auth-harness";

/*
 * GitHub sign-in through the whole round trip, on a real Better Auth
 * instance with the app's options (social-auth-harness.ts). These tests fail
 * if a GitHub sign-in could create an account for an address GitHub has not
 * verified, or if the rule broke GitHub sign-in to accounts that exist.
 */

describe("GitHub sign-in", () => {
  let tables: Tables;
  let auth: TestAuth;

  beforeEach(() => {
    tables = emptyTables();
    auth = createTestAuth(tables);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should refuse to create an account when GitHub has not verified the address", async () => {
    stubProviders({ github: { id: 7001, verified: false } });

    const location = await signInWith(auth, "github");

    expectRefused(location, ["github_email_not_verified"]);
    expect(tables.user).toEqual([]);
    expect(tables.account).toEqual([]);
    expect(tables.session).toEqual([]);
  });

  it("should create a confirmed account when GitHub verified the address", async () => {
    stubProviders({ github: { id: 7002, verified: true } });

    const location = await signInWith(auth, "github");

    expect(location).toBe(`${origin}${invitationPath}`);
    expect(tables.user).toEqual([expect.objectContaining({ email: "sam@example.com", emailVerified: true })]);
    expect(tables.account).toEqual([expect.objectContaining({ providerId: "github", accountId: "7002" })]);
  });

  it("should keep signing in to an account GitHub is already linked to when its address is still unverified", async () => {
    const userId = existingUser(tables, { verified: false, github: true });
    stubProviders({ github: { id: 4242, verified: false } });

    const location = await signInWith(auth, "github");

    expect(location).toBe(`${origin}${invitationPath}`);
    expect(tables.session.map((row) => row.userId)).toEqual([userId]);
  });

  it("should confirm an account GitHub is linked to when GitHub now reports the address verified", async () => {
    const userId = existingUser(tables, { verified: false, github: true });
    stubProviders({ github: { id: 4242, verified: true } });

    await signInWith(auth, "github");

    expect(tables.user.find((row) => row.id === userId)).toMatchObject({ emailVerified: true });
    expect(tables.session.map((row) => row.userId)).toEqual([userId]);
  });
});
