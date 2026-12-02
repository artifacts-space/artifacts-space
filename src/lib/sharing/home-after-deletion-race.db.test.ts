import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * Two owners' accounts deleted at the same moment (#219): each deletion's
 * trigger must choose its heir from what the other left, never from a
 * membership the other is about to delete. The trigger locks the account's
 * shared teams first, so the second deletion waits for the first, then hands
 * both owners' artifacts to the owner who stays; without the lock it named
 * the first owner and failed on the foreign key. Two connections, one
 * transaction each. Runs only when TEST_DATABASE_URL names a throwaway local
 * database with the migrations applied; never point it at a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("two owners' accounts deleted at once, with a database", async () => {
  const { inArray } = await import("drizzle-orm");
  const { Client } = await import("pg");
  const { getDb } = await import("@/db");
  const { artifact, team, teamMember, user } = await import("@/db/schema");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `race-${tag}-${name}`;
  const crew = id("crew");
  const first = id("first");
  const second = id("second");
  const stays = id("stays");
  const people = [first, second, stays];
  const keys = ["first-team", "second-team"];

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values(people.map((userId) => ({ id: userId, name: userId, email: `${userId}@example.com` })));
    await db.insert(team).values({ id: crew, name: crew, slug: crew, personal: false });
    // The first owner joined first and the second last: the second deletion, unless it waits, names the first owner (whose
    // deletion is not committed yet) as its heir, and its hand-over then fails on that account's foreign key.
    const joined = [first, stays, second];
    await db.insert(teamMember).values(joined.map((userId, index) => ({ id: `${crew}-${userId}`, teamId: crew, userId, role: "owner", createdAt: new Date(Date.UTC(2026, 0, index + 1)) })));
    await db.insert(artifact).values(
      [first, second].map((userId, index) => ({
        id: id(keys[index] ?? "unknown"),
        userId,
        updatedBy: userId,
        title: `${tag} ${String(index)}`,
        content: "",
        kind: "text" as const,
        visibility: "team" as const,
        teamId: crew,
        shareId: randomUUID().replaceAll("-", ""),
      })),
    );
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(artifact).where(inArray(artifact.id, keys.map(id)));
    await db.delete(team).where(inArray(team.id, [crew]));
    await db.delete(user).where(inArray(user.id, people));
  });

  /** Resolves once `pid`'s statement waits on a lock, so the test commits the other transaction only then. */
  async function waitsOnLock(observer: InstanceType<typeof Client>, pid: number) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const result = await observer.query<{ waiting: boolean }>("select wait_event_type = 'Lock' as waiting from pg_stat_activity where pid = $1", [pid]);
      if (result.rows[0]?.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("The second deletion never waited for the first.");
  }

  it("should hand both owners' artifacts to the owner who stays", async () => {
    const [one, two, observer] = [new Client({ connectionString: databaseUrl }), new Client({ connectionString: databaseUrl }), new Client({ connectionString: databaseUrl })];
    await Promise.all([one.connect(), two.connect(), observer.connect()]);
    try {
      await one.query("begin");
      await one.query(`delete from "user" where id = $1`, [first]);
      await two.query("begin");
      const pid = (await two.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? 0;
      const secondDelete = two.query(`delete from "user" where id = $1`, [second]).then(
        () => null,
        (error: unknown) => error,
      );
      await waitsOnLock(observer, pid);
      await one.query("commit");
      expect(await secondDelete).toBeNull();
      await two.query("commit");
    } finally {
      await Promise.all([one.end(), two.end(), observer.end()]);
    }
    const rows = await getDb().select({ id: artifact.id, userId: artifact.userId }).from(artifact).where(inArray(artifact.id, keys.map(id)));
    expect(rows.map((row) => row.userId)).toEqual([stays, stays]);
  });
});
