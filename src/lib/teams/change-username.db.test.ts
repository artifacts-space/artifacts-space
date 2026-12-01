import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * The first step saves the username and the name in one statement. Runs only
 * when TEST_DATABASE_URL names a throwaway local database with the
 * migrations applied; never point it at a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("changeUsername with a database", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { team, user } = await import("@/db/schema");
  const { changeUsername, ensureUserSetup } = await import("./setup");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `chun-${tag}-${name}`;
  const ids = [id("unnamed"), id("named")];

  beforeAll(async () => {
    await getDb().insert(user).values([
      { id: id("unnamed"), name: "", email: `${id("unnamed")}@example.com`, username: id("start-a") },
      { id: id("named"), name: "Ada Lovelace", email: `${id("named")}@example.com`, username: id("start-b") },
    ]);
    await Promise.all(ids.map((userId, index) => ensureUserSetup({ id: userId, email: `${userId}@example.com`, name: "", username: id(index === 0 ? "start-a" : "start-b") })));
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(team).where(inArray(team.createdBy, ids));
    await db.delete(user).where(inArray(user.id, ids));
  });

  async function stored(userId: string) {
    const [row] = await getDb().select({ name: user.name, username: user.username, confirmed: user.usernameConfirmed }).from(user).where(eq(user.id, userId));
    const [personal] = await getDb().select({ slug: team.slug }).from(team).where(eq(team.createdBy, userId));
    return { ...row, slug: personal?.slug };
  }

  it("should save the name, the username, and the personal team's slug together", async () => {
    const result = await changeUsername(id("unnamed"), id("chosen"), "Charles Howard");
    expect(result).toEqual({ ok: true, username: id("chosen") });
    expect(await stored(id("unnamed"))).toEqual({ name: "Charles Howard", username: id("chosen"), confirmed: true, slug: id("chosen") });
  });

  it("should keep the stored name when no name is passed", async () => {
    await changeUsername(id("named"), id("kept"));
    expect(await stored(id("named"))).toMatchObject({ name: "Ada Lovelace", username: id("kept"), confirmed: true });
  });
});
