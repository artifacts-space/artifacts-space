import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it, vi } from "vitest";

/*
 * A confirmed address, against a real Postgres. An account whose address is
 * not confirmed cannot add an agent, an agent token, or a shared team
 * through the real services and Better Auth (confirmed-address-rules.ts);
 * the same calls work for a confirmed account. And confirming an address
 * through Better Auth's emailed-link sign-in (the path an invitation link
 * takes) deletes none of the account's tokens, agents, grants, apps,
 * connections, notifications, or invitations: only what Better Auth itself
 * removes (sign-in logins and sessions). Runs only when TEST_DATABASE_URL
 * names a throwaway local database with the migrations applied.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("a confirmed address with a database", async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "confirmed-address-db-test-secret-0123456789abcdef");
  vi.stubEnv("BETTER_AUTH_URL", "https://artifacts.space");

  const { and, eq, inArray, like } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { agent, apiToken, rateLimitBucket, session, team, teamInvitation, teamMember, user } = await import("@/db/schema");
  const { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken } = await import("@/db/oauth-schema");
  const { mcpConnection } = await import("@/db/connection-schema");
  const { pushSubscription } = await import("@/db/notification-schema");
  const { getAuth } = await import("@/lib/auth/server");
  const { signInAsProvenAddress } = await import("@/lib/auth/invitation-sign-in");
  const { createAgent, createAgentToken } = await import("@/lib/agents/service");

  const tag = randomUUID().slice(0, 8);
  const made = { users: [] as string[], teams: [] as string[] };
  const in1h = () => new Date(Date.now() + 3_600_000);

  /** One person who owns a shared team with an agent, and holds every kind of grant. */
  async function personWithGrants(name: string, emailVerified: boolean) {
    const db = getDb();
    const id = `cad-${tag}-${name}`;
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
    await db.insert(teamMember).values({ id: `${id}-member`, teamId, userId: id, role: "owner" });
    await db.insert(agent).values({ userId: agentId, teamId, ownerId: id });
    await db.insert(session).values({ id: `${id}-session`, token: `${id}-session-token`, userId: id, expiresAt: in1h() });
    await db.insert(apiToken).values([
      { id: `${id}-token`, userId: id, name: "laptop", prefix: "as_", tokenHash: `${id}-token-hash` },
      { id: `${id}-agent-token`, userId: agentId, name: "bot", prefix: "as_", tokenHash: `${id}-agent-token-hash` },
    ]);
    const clientId = `${id}-app`;
    await db.insert(oauthClient).values([
      { id: clientId, clientId, name: "Assistant", redirectUris: ["https://assistant.example/callback"] },
      { id: `${id}-own-app`, clientId: `${id}-own-app`, name: "Own app", redirectUris: ["https://own.example/callback"], userId: id },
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
    return { id, email, agentId, teamId };
  }

  /** Which of the grants personWithGrants made are still there. */
  async function grantsOf(id: string) {
    const db = getDb();
    const has = async (rows: Promise<unknown[]>) => (await rows).length;
    const [invite] = await db.select({ status: teamInvitation.status }).from(teamInvitation).where(eq(teamInvitation.id, `${id}-invite`));
    return {
      apiToken: await has(db.select().from(apiToken).where(eq(apiToken.id, `${id}-token`))),
      agent: await has(db.select().from(agent).where(eq(agent.userId, `${id}-agent`))),
      agentToken: await has(db.select().from(apiToken).where(eq(apiToken.id, `${id}-agent-token`))),
      ownApp: await has(db.select().from(oauthClient).where(eq(oauthClient.clientId, `${id}-own-app`))),
      accessToken: await has(db.select().from(oauthAccessToken).where(eq(oauthAccessToken.id, `${id}-access`))),
      refreshToken: await has(db.select().from(oauthRefreshToken).where(eq(oauthRefreshToken.id, `${id}-refresh`))),
      consent: await has(db.select().from(oauthConsent).where(eq(oauthConsent.id, `${id}-consent`))),
      mcpConnections: await has(db.select().from(mcpConnection).where(inArray(mcpConnection.id, [`${id}-mcp-app`, `${id}-mcp-token`]))),
      push: await has(db.select().from(pushSubscription).where(eq(pushSubscription.id, `${id}-push`))),
      invitation: invite?.status,
    };
  }

  const allKept = { apiToken: 1, agent: 1, agentToken: 1, ownApp: 1, accessToken: 1, refreshToken: 1, consent: 1, mcpConnections: 2, push: 1, invitation: "pending" };

  afterAll(async () => {
    const db = getDb();
    await db.delete(oauthClient).where(like(oauthClient.clientId, `cad-${tag}-%`));
    const agents = await db.select({ userId: agent.userId }).from(agent).where(inArray(agent.teamId, made.teams));
    await db.delete(team).where(inArray(team.id, made.teams));
    await db.delete(team).where(like(team.slug, `cad-${tag}-%`));
    await db.delete(user).where(inArray(user.id, [...made.users, ...agents.map((row) => row.userId)]));
    // The creation limits the allowed calls counted, keyed by these test accounts.
    await db.delete(rateLimitBucket).where(like(rateLimitBucket.key, `%:cad-${tag}-%`));
  });

  it("should keep every token, agent, grant, app, connection, and invitation when the address is confirmed through an emailed link", async () => {
    const person = await personWithGrants("confirming", false);

    const signedIn = await signInAsProvenAddress(getAuth().api, person.email, new Headers());

    expect(signedIn?.userId).toBe(person.id);
    expect(await grantsOf(person.id)).toEqual(allKept);
    const [row] = await getDb().select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, person.id));
    expect(row?.emailVerified).toBe(true);
  });

  it("should refuse a new agent and add none when the manager's address is not confirmed", async () => {
    const person = await personWithGrants("agent-refused", false);

    await expect(createAgent({ actorId: person.id, teamId: person.teamId, handle: `cad${tag}a`, name: "Helper" })).rejects.toMatchObject({ body: { code: "EMAIL_NOT_CONFIRMED" } });
    const agents = await getDb().select().from(agent).where(eq(agent.teamId, person.teamId));
    expect(agents).toHaveLength(1);
  });

  it("should refuse an agent token and make none when the manager's address is not confirmed", async () => {
    const person = await personWithGrants("token-refused", false);

    await expect(createAgentToken({ actorId: person.id, agentId: person.agentId, name: "ci" })).rejects.toMatchObject({ body: { code: "EMAIL_NOT_CONFIRMED" } });
    const tokens = await getDb().select().from(apiToken).where(eq(apiToken.userId, person.agentId));
    expect(tokens).toHaveLength(1);
  });

  it("should add an agent and its token when the manager's address is confirmed", async () => {
    const person = await personWithGrants("agent-allowed", true);

    const created = await createAgent({ actorId: person.id, teamId: person.teamId, handle: `cad${tag}b`, name: "Helper" });
    const token = await createAgentToken({ actorId: person.id, agentId: created.userId, name: "ci" });

    expect(token.token).toBeTruthy();
    expect(await getDb().select().from(apiToken).where(eq(apiToken.userId, created.userId))).toHaveLength(1);
  });

  it("should refuse a shared team and create none when its creator's address is not confirmed", async () => {
    const person = await personWithGrants("team-refused", false);
    const slug = `cad-${tag}-refused`;

    await expect(getAuth().api.createOrganization({ body: { name: "Refused", slug, userId: person.id } })).rejects.toMatchObject({ body: { code: "EMAIL_NOT_CONFIRMED" } });
    expect(await getDb().select().from(team).where(eq(team.slug, slug))).toEqual([]);
  });

  it("should create a shared team when its creator's address is confirmed", async () => {
    const person = await personWithGrants("team-allowed", true);
    const slug = `cad-${tag}-allowed`;

    await getAuth().api.createOrganization({ body: { name: "Allowed", slug, userId: person.id } });

    const created = await getDb().select({ id: team.id }).from(team).where(and(eq(team.slug, slug), eq(team.personal, false)));
    expect(created).toHaveLength(1);
  });
});
