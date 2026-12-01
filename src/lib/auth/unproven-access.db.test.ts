import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

/*
 * Confirming an unconfirmed account's address against a real Postgres: the
 * trigger from drizzle/0057_revoke_unproven_access.sql (rules in
 * unproven-access-rules.ts) revokes every credential and grant made before
 * the inbox was proved, through Better Auth's own emailed-link sign-in (the
 * path an invitation link takes) and through any other update, and keeps
 * the session the confirming sign-in makes and everything other accounts
 * hold. Runs only when TEST_DATABASE_URL names a throwaway local database
 * with the migrations applied.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("revoking unproven access with a database", async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "unproven-access-db-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", "https://artifacts.space");

  const { eq, inArray, like, or, sql } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { agent, apiToken, session, team, teamInvitation, user, verification } = await import("@/db/schema");
  const { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } = await import("@/db/oauth-schema");
  const { mcpConnection } = await import("@/db/connection-schema");
  const { pushSubscription } = await import("@/db/notification-schema");
  const { getAuth } = await import("@/lib/auth/server");
  const { signInAsProvenAddress } = await import("@/lib/auth/invitation-sign-in");

  const tag = randomUUID().slice(0, 8);
  const made = { users: [] as string[], teams: [] as string[] };
  const in1h = () => new Date(Date.now() + 3_600_000);

  /** One person with every kind of grant: what an unconfirmed account's holder could make. */
  async function personWithGrants(name: string, emailVerified: boolean) {
    const db = getDb();
    const id = `upa-${tag}-${name}`;
    const agentId = `${id}-agent`;
    const teamId = `${id}-team`;
    const email = `${id}@example.com`;
    made.users.push(id, agentId);
    made.teams.push(teamId);
    await db.insert(user).values([
      { id, name, email, emailVerified },
      { id: agentId, name: `${name} bot`, email: `${agentId}@agents.example.com` },
    ]);
    await db.insert(team).values({ id: teamId, name: `${name} team`, slug: teamId, createdBy: id });
    await db.insert(agent).values({ userId: agentId, teamId, ownerId: id });
    await db.insert(session).values({ id: `${id}-session`, token: `${id}-session-token`, userId: id, expiresAt: in1h() });
    await db.insert(apiToken).values([
      { id: `${id}-token`, userId: id, name: "laptop", prefix: "as_", tokenHash: `${id}-token-hash` },
      { id: `${id}-agent-token`, userId: agentId, name: "bot", prefix: "as_", tokenHash: `${id}-agent-token-hash` },
    ]);
    const clientId = `${id}-app`;
    const ownedClientId = `${id}-own-app`;
    await db.insert(oauthClient).values([
      { id: clientId, clientId, name: "Assistant", redirectUris: ["https://assistant.example/callback"] },
      { id: ownedClientId, clientId: ownedClientId, name: "Own app", redirectUris: ["https://own.example/callback"], userId: id },
    ]);
    await db.insert(oauthRefreshToken).values({ id: `${id}-refresh`, token: `${id}-refresh-token`, clientId, userId: id, scopes: ["artifacts:read"] });
    await db.insert(oauthAccessToken).values({ id: `${id}-access`, token: `${id}-access-token`, clientId, userId: id, refreshId: `${id}-refresh`, scopes: ["artifacts:read"] });
    await db.insert(oauthConsent).values({ id: `${id}-consent`, clientId, userId: id, scopes: ["artifacts:read"] });
    await db.insert(mcpConnection).values([
      { id: `${id}-mcp-app`, userId: id, oauthClientId: clientId },
      { id: `${id}-mcp-token`, userId: agentId, apiTokenId: `${id}-agent-token` },
    ]);
    await db.insert(pushSubscription).values({ id: `${id}-push`, userId: id, endpoint: `https://push.example/${id}`, p256dh: "key", auth: "auth" });
    await db.insert(teamInvitation).values({ id: `${id}-invite`, teamId, email: `${id}-friend@example.com`, role: "member", status: "pending", expiresAt: in1h(), inviterId: id });
    const code = JSON.stringify({ type: "authorization_code", userId: id, query: { client_id: clientId } });
    await db.insert(verification).values([
      { id: `${id}-code`, identifier: `${id}-code-hash`, value: code, expiresAt: in1h() },
      // Not JSON: never an error that blocks the confirmation, and not the account's.
      { id: `${id}-plain`, identifier: `${id}-plain`, value: `{not json ${id}`, expiresAt: in1h() },
      // A sign-in link whose name was typed to look like the account's code: inside JSON its quotes are escaped.
      { id: `${id}-typed`, identifier: `${id}-typed`, value: JSON.stringify({ type: "magic-link", email, name: `"userId":"${id}"` }), expiresAt: in1h() },
    ]);
    return { id, email };
  }

  /** How many of each grant a person still holds, by the ids personWithGrants gave them. */
  async function grantsOf(id: string) {
    const db = getDb();
    const count = async (rows: Promise<unknown[]>) => (await rows).length;
    const invite = await db.select({ status: teamInvitation.status }).from(teamInvitation).where(eq(teamInvitation.id, `${id}-invite`));
    return {
      session: await count(db.select().from(session).where(eq(session.id, `${id}-session`))),
      apiToken: await count(db.select().from(apiToken).where(eq(apiToken.id, `${id}-token`))),
      agentToken: await count(db.select().from(apiToken).where(eq(apiToken.id, `${id}-agent-token`))),
      ownApp: await count(db.select().from(oauthClient).where(eq(oauthClient.clientId, `${id}-own-app`))),
      accessToken: await count(db.select().from(oauthAccessToken).where(eq(oauthAccessToken.id, `${id}-access`))),
      refreshToken: await count(db.select().from(oauthRefreshToken).where(eq(oauthRefreshToken.id, `${id}-refresh`))),
      consent: await count(db.select().from(oauthConsent).where(eq(oauthConsent.id, `${id}-consent`))),
      mcpConnections: await count(db.select().from(mcpConnection).where(inArray(mcpConnection.id, [`${id}-mcp-app`, `${id}-mcp-token`]))),
      push: await count(db.select().from(pushSubscription).where(eq(pushSubscription.id, `${id}-push`))),
      invitation: invite[0]?.status,
      code: await count(db.select().from(verification).where(eq(verification.id, `${id}-code`))),
      notJson: await count(db.select().from(verification).where(eq(verification.id, `${id}-plain`))),
      typedName: await count(db.select().from(verification).where(eq(verification.id, `${id}-typed`))),
    };
  }

  const allKept = { session: 1, apiToken: 1, agentToken: 1, ownApp: 1, accessToken: 1, refreshToken: 1, consent: 1, mcpConnections: 2, push: 1, invitation: "pending", code: 1, notJson: 1, typedName: 1 };
  const allRevoked = { session: 0, apiToken: 0, agentToken: 0, ownApp: 0, accessToken: 0, refreshToken: 0, consent: 0, mcpConnections: 0, push: 0, invitation: "canceled", code: 0, notJson: 1, typedName: 1 };

  afterAll(async () => {
    const db = getDb();
    await db.delete(oauthClient).where(like(oauthClient.clientId, `upa-${tag}-%`));
    await db.delete(verification).where(or(like(verification.id, `upa-${tag}-%`), sql`${verification.value} like ${`%upa-${tag}-%`}`));
    await db.delete(team).where(inArray(team.id, made.teams));
    await db.delete(user).where(inArray(user.id, made.users));
  });

  it("should revoke every grant made before the inbox was proved when an invitation link's sign-in confirms the address", async () => {
    const unproven = await personWithGrants("unproven", false);
    const other = await personWithGrants("other", true);

    const signedIn = await signInAsProvenAddress(getAuth().api, unproven.email, new Headers());

    expect(signedIn?.userId).toBe(unproven.id);
    expect(await grantsOf(unproven.id)).toEqual(allRevoked);
    expect(await grantsOf(other.id)).toEqual(allKept);
    const [row] = await getDb().select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, unproven.id));
    expect(row?.emailVerified).toBe(true);
    // The session the confirming sign-in made is kept.
    const sessions = await getDb().select({ id: session.id }).from(session).where(eq(session.userId, unproven.id));
    expect(sessions).toHaveLength(1);
  });

  it("should revoke every grant when any other update confirms the address", async () => {
    const unproven = await personWithGrants("updated", false);

    await getDb().update(user).set({ emailVerified: true }).where(eq(user.id, unproven.id));

    expect(await grantsOf(unproven.id)).toEqual(allRevoked);
  });

  it("should keep every grant when an update leaves an address unconfirmed or already confirmed", async () => {
    const unconfirmed = await personWithGrants("still-unconfirmed", false);
    const confirmed = await personWithGrants("confirmed", true);

    await getDb().update(user).set({ name: "Renamed", emailVerified: false }).where(eq(user.id, unconfirmed.id));
    await getDb().update(user).set({ name: "Renamed", emailVerified: true }).where(eq(user.id, confirmed.id));

    expect(await grantsOf(unconfirmed.id)).toEqual(allKept);
    expect(await grantsOf(confirmed.id)).toEqual(allKept);
  });
});
