import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * The `@` list is built from at most MAX_MENTIONABLES team members. On an
 * artifact shared inside a team the list asks for that team alone, so a
 * writer who is also in a large team still gets every member of the small
 * team the artifact is in. Here the cap is 3 and the large team has 6.
 * It runs only when TEST_DATABASE_URL names a throwaway local database with
 * the migrations applied (`pnpm db:migrate`); never point it at a shared one.
 */

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn() }));
vi.mock("./config", async (importOriginal) => ({ ...(await importOriginal<object>()), MAX_MENTIONABLES: 3 }));

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("the @ list's cap on an artifact shared inside a team", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { artifact, team, teamMember, user } = await import("@/db/schema");
  const { loadActors } = await import("@/lib/agents/queries");
  const { generatePublicId } = await import("@/lib/public-id");
  const { documentMentionDirectory } = await import("./mentionables");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `mentioncap-${tag}-${name}`;
  const handle = (name: string) => `${name}-${tag}`;
  const crowd = ["c1", "c2", "c3", "c4", "c5"];
  const ids = { writer: id("writer"), ada: id("ada"), bo: id("bo"), hall: id("hall"), crew: id("crew"), doc: id("doc") };
  const people = [ids.writer, ids.ada, ids.bo, ...crowd.map(id)];

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([
      { id: ids.writer, name: "Writer", email: `${ids.writer}@example.com`, username: handle("writer") },
      { id: ids.ada, name: "Ada", email: `${ids.ada}@example.com`, username: handle("ada") },
      { id: ids.bo, name: "Bo", email: `${ids.bo}@example.com`, username: handle("bo") },
      ...crowd.map((name) => ({ id: id(name), name, email: `${id(name)}@example.com`, username: handle(name) })),
    ]);
    await db.insert(team).values([{ id: ids.hall, name: "Hall", slug: ids.hall, personal: false }, { id: ids.crew, name: "Crew", slug: ids.crew, personal: false }]);
    // The large team's rows come first, so a query across both teams fills the cap with them.
    await db.insert(teamMember).values([
      { id: id("m-hall-writer"), teamId: ids.hall, userId: ids.writer, role: "owner" },
      ...crowd.map((name) => ({ id: id(`m-hall-${name}`), teamId: ids.hall, userId: id(name), role: "member" as const })),
    ]);
    await db.insert(teamMember).values([
      { id: id("m-crew-writer"), teamId: ids.crew, userId: ids.writer, role: "owner" },
      { id: id("m-crew-ada"), teamId: ids.crew, userId: ids.ada, role: "member" },
      { id: id("m-crew-bo"), teamId: ids.crew, userId: ids.bo, role: "member" },
    ]);
    await db.insert(artifact).values({ id: ids.doc, userId: ids.writer, updatedBy: ids.writer, kind: "markdown", title: "Plan", content: "# Plan\n", visibility: "team", teamId: ids.crew, comments: "team", shareId: randomUUID().replaceAll("-", ""), publicId: generatePublicId() });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(artifact).where(inArray(artifact.id, [ids.doc]));
    // Teams go whole: their members cannot be removed one by one down to none (team_keeps_an_owner).
    await db.delete(team).where(inArray(team.id, [ids.hall, ids.crew]));
    await db.delete(user).where(inArray(user.id, people));
  });

  it("should offer every member of the artifact's team when the writer's other team alone is larger than the cap", async () => {
    const [doc] = await getDb().select().from(artifact).where(inArray(artifact.id, [ids.doc]));
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!doc || !writer) throw new Error("The test artifact or its writer is gone.");

    const directory = await documentMentionDirectory(doc, writer);

    expect(directory.candidates.map((candidate) => candidate.handle)).toEqual([handle("ada"), handle("bo")]);
  });
});
