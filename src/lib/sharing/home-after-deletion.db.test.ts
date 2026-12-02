import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * What becomes of an artifact when its author and its home come apart
 * (#219, docs/agents/workspaces-and-teams.md), against a real Postgres: a
 * member leaves, a member is removed, an account is deleted, a team is
 * deleted. After each, no artifact may be where no signed-in person can find
 * it. Account and team deletion have no code path yet, so these tests delete
 * the rows directly, as a careless path would, and the database triggers
 * (drizzle/0057_keep_artifacts_findable.sql) must still keep the rules. The
 * tests are one story and run in order. Runs only when TEST_DATABASE_URL
 * names a throwaway local database with the migrations applied; never point
 * it at a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("an artifact's home after a departure or a deletion, with a database", async () => {
  const { and, eq, inArray, sql } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { agent, apiToken, artifact, artifactVersion, project, team, teamMember, user } = await import("@/db/schema");
  const { getArtifactAccess } = await import("@/lib/access");
  const { listArtifacts } = await import("@/lib/artifacts");
  const { reconcileAfterDeparture } = await import("@/lib/auth/team-departure");
  const { actionErrorMessage } = await import("@/lib/action-errors");
  const { listUnfindableArtifacts } = await import("./unfindable");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `home-${tag}-${name}`;
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));
  const crew = id("crew");
  const lonely = id("lonely");
  const doomed = id("doomed");
  const ownerA = id("owner-a");
  const ownerB = id("owner-b");
  const adminC = id("admin-c");
  const leaver = id("leaver");
  const removed = id("removed");
  const gone = id("gone");
  const solo = id("solo");
  const writer = id("writer");
  const mate = id("mate");
  const former = id("former");
  const removedBot = id("removed-bot");
  const goneBot = id("gone-bot");
  const doomedBot = id("doomed-bot");
  const people = [ownerA, ownerB, adminC, leaver, removed, gone, solo, writer, mate, former];
  const bots = [removedBot, goneBot, doomedBot];
  const doomedProject = id("doomed-project");
  const approved = id("approved");

  type Visibility = "private" | "team" | "link" | "public";
  const keys: string[] = [];
  const row = (key: string, userId: string, visibility: Visibility, teamId: string | null = null, extra: { projectId?: string; showInSearch?: boolean } = {}) => {
    keys.push(key);
    return { id: id(key), userId, updatedBy: userId, title: `${tag} ${key}`, content: "", kind: "text" as const, visibility, teamId, shareId: randomUUID().replaceAll("-", ""), ...extra };
  };
  const member = (teamId: string, userId: string, role: string, joined: number) => ({ id: `${teamId}-${userId}`, teamId, userId, role, createdAt: day(joined) });
  const token = (userId: string) => ({ id: `${userId}-token`, userId, name: "Token", prefix: "artifacts_x", tokenHash: `${userId}-hash` });

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([...people, ...bots].map((userId) => ({ id: userId, name: userId, email: `${userId}@example.com` })));
    await db.insert(team).values([crew, lonely, doomed].map((teamId) => ({ id: teamId, name: teamId, slug: teamId, personal: false })));
    await db.insert(teamMember).values([
      member(crew, adminC, "admin", 1),
      member(crew, ownerA, "owner", 2),
      member(crew, leaver, "member", 3),
      member(crew, removed, "member", 3),
      member(crew, gone, "member", 3),
      member(crew, ownerB, "owner", 5),
      member(crew, removedBot, "member", 6),
      member(crew, goneBot, "member", 6),
      member(lonely, solo, "owner", 1),
      member(doomed, writer, "owner", 1),
      member(doomed, mate, "member", 2),
      member(doomed, doomedBot, "member", 3),
    ]);
    await db.insert(agent).values([
      { userId: removedBot, teamId: crew, ownerId: removed },
      { userId: goneBot, teamId: crew, ownerId: gone },
      { userId: doomedBot, teamId: doomed, ownerId: writer },
    ]);
    await db.insert(apiToken).values(bots.map(token));
    await db.insert(project).values({ id: doomedProject, teamId: doomed, name: "Launch", nameKey: "launch" });
    await db.insert(artifact).values([
      row("leaver-team", leaver, "team", crew),
      row("removed-link", removed, "link", crew),
      row("removed-bot-private", removedBot, "private"),
      row("gone-team", gone, "team", crew),
      row("gone-public", gone, "public", crew, { showInSearch: true }),
      row("gone-private", gone, "private"),
      row("gone-bot-private", goneBot, "private"),
      row("solo-team", solo, "team", lonely),
      row("writer-team", writer, "team", doomed, { projectId: doomedProject }),
      row("writer-public", writer, "public", doomed, { showInSearch: true }),
      // Its author left without the hand-over: the team deletion still returns it to them.
      row("former-team", former, "team", doomed),
      row("doomed-bot-team", doomedBot, "team", doomed),
      row("doomed-bot-private", doomedBot, "private"),
    ]);
    await db.insert(artifactVersion).values({ id: approved, artifactId: id("writer-public"), title: "v1", content: "", kind: "text" });
    await db.update(artifact).set({ approvedVersionId: approved }).where(eq(artifact.id, id("writer-public")));
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(artifact).where(inArray(artifact.id, keys.map(id)));
    // Teams before people: with no memberships or agents left, deleting a person hands nothing over.
    await db.delete(team).where(inArray(team.id, [crew, lonely, doomed]));
    await db.delete(user).where(inArray(user.id, [...people, ...bots]));
  });

  const read = async (key: string) => {
    const [found] = await getDb()
      .select({ userId: artifact.userId, originalAuthorId: artifact.originalAuthorId, visibility: artifact.visibility, teamId: artifact.teamId, projectId: artifact.projectId, approvedVersionId: artifact.approvedVersionId, showInSearch: artifact.showInSearch, publicId: artifact.publicId })
      .from(artifact)
      .where(eq(artifact.id, id(key)));
    return found ?? null;
  };
  const botState = async (botId: string) => {
    const [found] = await getDb()
      .select({ ownerId: agent.ownerId, handedOver: sql<boolean>`${agent.handedOverAt} is not null`, revoked: sql<boolean>`${apiToken.revokedAt} is not null` })
      .from(apiToken)
      .leftJoin(agent, eq(agent.userId, apiToken.userId))
      .where(eq(apiToken.userId, botId));
    return found ?? null;
  };
  const personal = async (viewerId: string) => (await listArtifacts(viewerId, { scope: { kind: "personal" } })).map((item) => item.id);
  const readable = async (key: string, viewerId: string | null) => {
    const found = await read(key);
    return found ? (await getArtifactAccess(found.publicId, viewerId)) !== null : false;
  };
  const leaves = async (teamId: string, userId: string) => {
    await getDb().delete(teamMember).where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)));
    await reconcileAfterDeparture(teamId);
  };
  const expectEveryArtifactFindable = async () => {
    expect(await listUnfindableArtifacts()).toEqual([]);
  };

  it("should give a leaver's team artifact to the longest-standing owner, keeping the leaver as first author", async () => {
    await leaves(crew, leaver);
    expect(await read("leaver-team")).toMatchObject({ userId: ownerA, originalAuthorId: leaver, visibility: "team", teamId: crew });
    await expectEveryArtifactFindable();
  });

  it("should give a removed member's artifacts and agent to the longest-standing owner", async () => {
    await leaves(crew, removed);
    expect(await read("removed-link")).toMatchObject({ userId: ownerA, originalAuthorId: removed, visibility: "link" });
    expect(await botState(removedBot)).toEqual({ ownerId: ownerA, handedOver: true, revoked: true });
    expect(await personal(ownerA)).toContain(id("removed-bot-private"));
    await expectEveryArtifactFindable();
  });

  it("should keep a team's artifacts when their author's account is deleted without a hand-over", async () => {
    await getDb().delete(user).where(eq(user.id, gone));
    expect(await read("gone-team")).toMatchObject({ userId: ownerA, visibility: "team", teamId: crew });
    // The account and its name are gone, so it is not kept as first author; nor is the search opt-in it made.
    expect(await read("gone-public")).toMatchObject({ userId: ownerA, originalAuthorId: null, visibility: "public", showInSearch: false });
    expect(await read("gone-private")).toBeNull();
    await expectEveryArtifactFindable();
  });

  it("should hand a deleted account's agent to the team's longest-standing owner with its tokens revoked", async () => {
    expect(await botState(goneBot)).toEqual({ ownerId: ownerA, handedOver: true, revoked: true });
    expect(await personal(ownerA)).toContain(id("gone-bot-private"));
  });

  it("should keep a team's artifact readable by the team after its author's account is deleted", async () => {
    expect(await readable("gone-team", ownerB)).toBe(true);
    expect(await readable("gone-team", adminC)).toBe(true);
  });

  it("should refuse to delete the account of a team's only owner while their artifacts live there", async () => {
    const refusal = await getDb()
      .delete(user)
      .where(eq(user.id, solo))
      .then(() => null, (error: unknown) => error);
    // 23001 is this rule's refusal (23514 would be the last-owner trigger's, which comes later), in words the app already shows.
    expect(refusal).toMatchObject({ cause: { code: "23001" } });
    expect(actionErrorMessage(refusal, "Something went wrong.")).toBe("A team always keeps at least one owner.");
    expect(await read("solo-team")).toMatchObject({ userId: solo, visibility: "team", teamId: lonely });
  });

  it("should return each artifact of a deleted team to its author's Personal as private", async () => {
    await getDb().delete(team).where(eq(team.id, doomed));
    const returned = { visibility: "private", teamId: null, approvedVersionId: null, showInSearch: false };
    expect(await read("writer-team")).toMatchObject({ ...returned, userId: writer, projectId: null });
    expect(await read("writer-public")).toMatchObject({ ...returned, userId: writer });
    expect(await read("former-team")).toMatchObject({ ...returned, userId: former });
    expect(await personal(writer)).toEqual(expect.arrayContaining([id("writer-team"), id("writer-public")]));
    expect(await personal(former)).toContain(id("former-team"));
    await expectEveryArtifactFindable();
  });

  it("should give a deleted team's agent's artifacts to the person who added it and revoke its tokens", async () => {
    for (const key of ["doomed-bot-team", "doomed-bot-private"]) {
      expect(await read(key)).toMatchObject({ userId: writer, originalAuthorId: doomedBot, visibility: "private", teamId: null });
    }
    expect(await botState(doomedBot)).toEqual({ ownerId: null, handedOver: false, revoked: true });
    expect(await personal(writer)).toEqual(expect.arrayContaining([id("doomed-bot-team"), id("doomed-bot-private")]));
  });

  it("should keep a returned artifact private to its author and unreadable by the former team", async () => {
    for (const key of ["writer-team", "writer-public", "doomed-bot-team"]) {
      expect(await readable(key, writer), key).toBe(true);
      expect(await readable(key, mate), key).toBe(false);
      expect(await readable(key, null), key).toBe(false);
    }
    expect(await personal(mate)).toEqual([]);
  });

  it("should let the only owner's account go once their team is deleted", async () => {
    await getDb().delete(team).where(eq(team.id, lonely));
    expect(await read("solo-team")).toMatchObject({ userId: solo, visibility: "private", teamId: null });
    await getDb().delete(user).where(eq(user.id, solo));
    expect(await read("solo-team")).toBeNull();
    await expectEveryArtifactFindable();
  });
});
