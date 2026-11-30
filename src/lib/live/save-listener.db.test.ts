import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * Live saves against a real Postgres: the trigger from
 * drizzle/0052_artifact_save_notify.sql announces every save as it commits,
 * and the listener hands each one to the streams of that artifact only. It
 * runs only when TEST_DATABASE_URL names a throwaway local database with the
 * migrations applied; never a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) {
  process.env.DATABASE_URL = databaseUrl;
  delete process.env.DATABASE_URL_UNPOOLED;
}

describe.runIf(Boolean(databaseUrl))("live saves with a database", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { artifact, user } = await import("@/db/schema");
  const { listenForSaves } = await import("./save-listener");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `live-${tag}-${name}`;
  const author = id("author");
  const watched = id("watched");
  const other = id("other");
  const row = (artifactId: string) => ({ id: artifactId, userId: author, updatedBy: author, title: `${tag} ${artifactId}`, content: "", kind: "text" as const, visibility: "private" as const, shareId: randomUUID().replaceAll("-", "") });

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values({ id: author, name: author, email: `${author}@example.com` });
    await db.insert(artifact).values([row(watched), row(other)]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(artifact).where(inArray(artifact.id, [watched, other]));
    await db.delete(user).where(eq(user.id, author));
  });

  /** Saves an artifact as every save path does: a new save time, later than the last. */
  async function save(artifactId: string, at: Date) {
    await getDb().update(artifact).set({ updatedAt: at, title: `${tag} ${at.toISOString()}` }).where(eq(artifact.id, artifactId));
  }

  it("should hear each save of the artifact as it commits, with its save time, and none of another artifact's", async () => {
    const heard: string[] = [];
    const stop = await listenForSaves(watched, { onSave: (savedAt) => { heard.push(savedAt); }, onLost: () => undefined });
    try {
      const first = new Date("2030-01-01T00:00:01.234Z");
      const second = new Date("2030-01-01T00:00:02.345Z");
      await save(other, new Date("2030-01-01T00:00:01.500Z"));
      await save(watched, first);
      await save(watched, second);
      await vi.waitFor(() => { expect(heard).toEqual([first.toISOString(), second.toISOString()]); });
    } finally {
      stop();
    }
  });

  it("should hear nothing of an update that leaves the save time as it is", async () => {
    const heard: string[] = [];
    const stop = await listenForSaves(watched, { onSave: (savedAt) => { heard.push(savedAt); }, onLost: () => undefined });
    try {
      await getDb().update(artifact).set({ title: `${tag} renamed without a save` }).where(eq(artifact.id, watched));
      // A save after it is heard, so the update before it has been passed by.
      const marker = new Date("2030-01-01T00:00:09.000Z");
      await save(watched, marker);
      await vi.waitFor(() => { expect(heard).toEqual([marker.toISOString()]); });
    } finally {
      stop();
    }
  });

  it("should hand one save to every stream of the artifact, and stop handing it to a stream that left", async () => {
    const first: string[] = [];
    const second: string[] = [];
    const stopFirst = await listenForSaves(watched, { onSave: (savedAt) => { first.push(savedAt); }, onLost: () => undefined });
    const stopSecond = await listenForSaves(watched, { onSave: (savedAt) => { second.push(savedAt); }, onLost: () => undefined });
    try {
      const both = new Date("2030-01-01T00:00:10.000Z");
      await save(watched, both);
      await vi.waitFor(() => { expect([first, second]).toEqual([[both.toISOString()], [both.toISOString()]]); });
      stopFirst();
      const onlySecond = new Date("2030-01-01T00:00:11.000Z");
      await save(watched, onlySecond);
      await vi.waitFor(() => { expect(second).toEqual([both.toISOString(), onlySecond.toISOString()]); });
      expect(first).toEqual([both.toISOString()]);
    } finally {
      stopSecond();
    }
  });
});
