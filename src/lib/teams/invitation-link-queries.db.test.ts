import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * The invitation email's link against a real Postgres: a secret opens only
 * its own invitation, works once, stops working when the invitation closes
 * or expires, and a resend replaces it. These are the checks that must fail
 * if a link ever opens more than it should. Runs only when TEST_DATABASE_URL
 * names a throwaway local database with the migrations applied.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("invitation link queries with a database", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { account, team, teamInvitation, user } = await import("@/db/schema");
  const { addressSignsInWithPassword, consumeInvitationLink, findInvitationByLink, releaseInvitationLink, storeInvitationLinkHash } = await import("./invitation-link-queries");
  const { hashInvitationLinkToken, newInvitationLinkToken } = await import("./invitation-link-token");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `invl-${tag}-${name}`;
  const teamId = id("team");
  const owner = id("owner");
  const reviewer = id("reviewer");
  const day = 86_400_000;
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * day);
  const secrets = new Map<string, string>();

  /** Gives an invitation a fresh link, as a sent email does, and returns its secret. */
  async function sendLink(name: string): Promise<string> {
    const token = newInvitationLinkToken();
    await storeInvitationLinkHash(id(name), hashInvitationLinkToken(token));
    secrets.set(name, token);
    return token;
  }

  const hashOf = (name: string) => hashInvitationLinkToken(secrets.get(name) ?? "");

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([
      { id: owner, name: "Owner", email: `${owner}@example.com` },
      { id: reviewer, name: "Reviewer", email: `${reviewer}@example.com`, emailVerified: true },
    ]);
    await db.insert(account).values({ id: id("credential"), userId: reviewer, accountId: reviewer, providerId: "credential", password: "not-a-real-hash" });
    await db.insert(team).values({ id: teamId, name: "Link team", slug: teamId, personal: false });
    const invite = (name: string, email: string, expiresIn = 5) => ({ id: id(name), teamId, email, role: "member", status: "pending", expiresAt: at(expiresIn), inviterId: owner });
    await db.insert(teamInvitation).values([
      invite("ann", "ann@example.com"),
      invite("bob", "bob@example.com"),
      invite("twice", "twice@example.com"),
      invite("late", "late@example.com", -1),
      invite("closed", "closed@example.com"),
      invite("resent", "resent@example.com"),
      invite("again", "again@example.com"),
    ]);
    for (const name of ["ann", "bob", "twice", "late", "closed", "resent", "again"]) await sendLink(name);
    await db.update(teamInvitation).set({ status: "canceled" }).where(eq(teamInvitation.id, id("closed")));
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(team).where(eq(team.id, teamId));
    await db.delete(user).where(inArray(user.id, [owner, reviewer]));
  });

  it("should keep only the secret's hash on the invitation, never the secret", async () => {
    const [row] = await getDb().select({ hash: teamInvitation.linkTokenHash }).from(teamInvitation).where(eq(teamInvitation.id, id("ann")));
    expect(row?.hash).toBe(hashOf("ann"));
    expect(row?.hash).not.toBe(secrets.get("ann"));
  });

  it("should open an invitation only with its own secret", async () => {
    expect(await findInvitationByLink(id("ann"), hashOf("ann"))).toMatchObject({ email: "ann@example.com", teamId, teamName: "Link team", linkUsed: false });
    expect(await findInvitationByLink(id("ann"), hashOf("bob")), "another invitation's secret").toBeNull();
    expect(await findInvitationByLink(id("ann"), hashInvitationLinkToken(newInvitationLinkToken())), "a made-up secret").toBeNull();
    expect(await consumeInvitationLink(id("ann"), hashOf("bob"), new Date())).toBeNull();
    expect(await findInvitationByLink(id("ann"), hashOf("ann")), "the failed try used nothing up").toMatchObject({ linkUsed: false });
  });

  it("should give the invited address once and refuse the same link a second time", async () => {
    const first = await consumeInvitationLink(id("twice"), hashOf("twice"), new Date());
    const second = await consumeInvitationLink(id("twice"), hashOf("twice"), new Date());
    expect(first).toBe("twice@example.com");
    expect(second).toBeNull();
    expect(await findInvitationByLink(id("twice"), hashOf("twice"))).toMatchObject({ linkUsed: true });
  });

  it("should let only one of two presses at the same moment use the link", async () => {
    const results = await Promise.all([consumeInvitationLink(id("bob"), hashOf("bob"), new Date()), consumeInvitationLink(id("bob"), hashOf("bob"), new Date())]);
    expect(results.filter((email) => email !== null)).toEqual(["bob@example.com"]);
  });

  it("should refuse a link when its invitation expired or was canceled", async () => {
    expect(await consumeInvitationLink(id("late"), hashOf("late"), new Date())).toBeNull();
    expect(await consumeInvitationLink(id("closed"), hashOf("closed"), new Date())).toBeNull();
  });

  it("should make the earlier link stop working when a new email replaces it", async () => {
    const earlier = hashOf("resent");
    await sendLink("resent");
    expect(await findInvitationByLink(id("resent"), earlier)).toBeNull();
    expect(await consumeInvitationLink(id("resent"), earlier, new Date())).toBeNull();
    expect(await consumeInvitationLink(id("resent"), hashOf("resent"), new Date())).toBe("resent@example.com");
  });

  it("should give a used link back for another try only while the invitation is open and the link unchanged", async () => {
    const used = hashOf("again");
    expect(await consumeInvitationLink(id("again"), used, new Date())).toBe("again@example.com");
    await releaseInvitationLink(id("again"), hashOf("ann"));
    expect(await findInvitationByLink(id("again"), used), "another invitation's secret gives nothing back").toMatchObject({ linkUsed: true });

    await releaseInvitationLink(id("again"), used);
    expect(await consumeInvitationLink(id("again"), used, new Date()), "released once, it works once more").toBe("again@example.com");

    await sendLink("again");
    await consumeInvitationLink(id("again"), hashOf("again"), new Date());
    await releaseInvitationLink(id("again"), used);
    expect(await findInvitationByLink(id("again"), hashOf("again")), "a replaced secret releases nothing").toMatchObject({ linkUsed: true });

    await getDb().update(teamInvitation).set({ status: "accepted" }).where(eq(teamInvitation.id, id("again")));
    await releaseInvitationLink(id("again"), hashOf("again"));
    expect(await consumeInvitationLink(id("again"), hashOf("again"), new Date()), "a joined invitation's link stays dead").toBeNull();
    expect(await findInvitationByLink(id("again"), hashOf("again"))).toMatchObject({ linkUsed: true });
  });

  it("should never give a closed invitation a working link again", async () => {
    await sendLink("closed");
    expect(await findInvitationByLink(id("closed"), hashOf("closed")), "a closed invitation keeps no new secret").toBeNull();
    expect(await consumeInvitationLink(id("closed"), hashOf("closed"), new Date())).toBeNull();
  });

  it("should tell an address with a password login from any other, whatever the letter case", async () => {
    expect(await addressSignsInWithPassword(`${reviewer.toUpperCase()}@EXAMPLE.COM`)).toBe(true);
    expect(await addressSignsInWithPassword(`${owner}@example.com`)).toBe(false);
    expect(await addressSignsInWithPassword("nobody@example.com")).toBe(false);
  });
});
