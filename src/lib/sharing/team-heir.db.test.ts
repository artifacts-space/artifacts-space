import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * The SQL heir (team_heir in drizzle/0057_keep_artifacts_findable.sql), which
 * the account and team deletion triggers use, must name the same person as
 * heirAfterLeaving, which the leave preview names and the hand-over uses.
 * Each member of a mixed team leaves in turn and both must agree. Runs only
 * when TEST_DATABASE_URL names a throwaway local database with the migrations
 * applied; never point it at a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("the team heir in SQL, with a database", async () => {
  const { inArray, sql } = await import("drizzle-orm");
  const { z } = await import("zod");
  const { getDb } = await import("@/db");
  const { agent, team, teamMember, user } = await import("@/db/schema");
  const { loadTransferMembers } = await import("./transfer");
  const { heirAfterLeaving } = await import("./transfer-rules");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `heir-${tag}-${name}`;
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));
  const mixed = id("mixed");
  const adminsOnly = id("admins");
  const membersOnly = id("members");
  const teams = [mixed, adminsOnly, membersOnly];
  const lateOwner = id("late-owner");
  const listedOwner = id("listed-owner");
  const earlyAdmin = id("early-admin");
  const lateAdmin = id("late-admin");
  const firstMember = id("first-member");
  const bot = id("bot");
  const users = [lateOwner, listedOwner, earlyAdmin, lateAdmin, firstMember, bot];

  const member = (teamId: string, userId: string, role: string, joined: number) => ({ id: `${teamId}-${userId}`, teamId, userId, role, createdAt: day(joined) });

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values(users.map((userId) => ({ id: userId, name: userId, email: `${userId}@example.com` })));
    await db.insert(team).values(teams.map((teamId) => ({ id: teamId, name: teamId, slug: teamId, personal: false })));
    await db.insert(teamMember).values([
      member(mixed, firstMember, "member", 1),
      member(mixed, earlyAdmin, "admin", 2),
      // Better Auth may store a list; the highest known role counts.
      member(mixed, listedOwner, "member, owner", 4),
      member(mixed, lateOwner, "owner", 6),
      member(mixed, bot, "member", 0),
      member(adminsOnly, lateAdmin, "admin", 5),
      member(adminsOnly, earlyAdmin, "admin", 3),
      member(adminsOnly, firstMember, "member", 1),
      member(membersOnly, firstMember, "member", 1),
    ]);
    await db.insert(agent).values({ userId: bot, teamId: mixed, ownerId: lateOwner });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(team).where(inArray(team.id, teams));
    await db.delete(user).where(inArray(user.id, users));
  });

  const sqlHeir = async (teamId: string, leaving: string | null) => {
    const result = await getDb().execute(sql`select team_heir(${teamId}, ${leaving}) as heir`);
    return z.array(z.object({ heir: z.string().nullable() })).parse(result.rows)[0]?.heir ?? null;
  };

  it("should name the same heir as heirAfterLeaving whoever leaves", async () => {
    for (const teamId of teams) {
      const members = await loadTransferMembers(teamId);
      for (const leaving of [...members.map((item) => item.userId), null]) {
        const expected = leaving === null ? heirAfterLeaving(members, "") : heirAfterLeaving(members, leaving);
        expect(await sqlHeir(teamId, leaving), `${teamId} without ${String(leaving)}`).toBe(expected);
      }
    }
  });

  it("should pick the longest-standing owner, then the longest-standing admin, then nobody", async () => {
    expect(await sqlHeir(mixed, null)).toBe(listedOwner);
    expect(await sqlHeir(mixed, listedOwner)).toBe(lateOwner);
    expect(await sqlHeir(adminsOnly, null)).toBe(earlyAdmin);
    expect(await sqlHeir(membersOnly, null)).toBeNull();
  });
});
