import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * A person's label in SQL (name, else @handle) against a real Postgres, and
 * through the invitation read an unnamed inviter reaches the page by. Runs
 * only when TEST_DATABASE_URL names a throwaway local database with the
 * migrations applied; never point it at a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("person label in SQL with a database", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { alias } = await import("drizzle-orm/pg-core");
  const { getDb } = await import("@/db");
  const { team, teamInvitation, user } = await import("@/db/schema");
  const { getInvitationRecord } = await import("@/lib/teams/invitation-queries");
  const { personLabelSql } = await import("./person-label-sql");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `plsql-${tag}-${name}`;
  const ids = ["named", "blank", "spaces", "nohandle"].map(id);
  const teamId = id("team");

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([
      { id: id("named"), name: "Ada Lovelace", email: `${id("named")}@example.com`, username: id("ada") },
      { id: id("blank"), name: "", email: `${id("blank")}@example.com`, username: id("chazz") },
      { id: id("spaces"), name: "  \t ", email: `${id("spaces")}@example.com`, username: id("kim") },
      { id: id("nohandle"), name: "", email: `${id("nohandle")}@example.com` },
    ]);
    await db.insert(team).values({ id: teamId, name: "Label team", slug: teamId, personal: false });
    await db.insert(teamInvitation).values({ id: id("invite"), teamId, email: "someone@example.com", role: "member", status: "pending", expiresAt: new Date(Date.now() + 86_400_000), inviterId: id("blank") });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(team).where(eq(team.id, teamId));
    await db.delete(user).where(inArray(user.id, ids));
  });

  async function labels(fallback?: string) {
    const rows = await getDb()
      .select({ id: user.id, label: fallback === undefined ? personLabelSql(user) : personLabelSql(user, fallback) })
      .from(user)
      .where(inArray(user.id, ids));
    return Object.fromEntries(rows.map((row) => [row.id, row.label]));
  }

  it("should give the name when there is one and the handle when the name is empty or only whitespace", async () => {
    const found = await labels();
    expect(found[id("named")]).toBe("Ada Lovelace");
    expect(found[id("blank")]).toBe(`@${id("chazz")}`);
    expect(found[id("spaces")]).toBe(`@${id("kim")}`);
  });

  it("should give null without a fallback, and the fallback with one, when there is neither name nor handle", async () => {
    expect((await labels())[id("nohandle")]).toBeNull();
    expect((await labels("A team member"))[id("nohandle")]).toBe("A team member");
  });

  it("should work on an alias and give null for a left join that found no one", async () => {
    const owner = alias(user, "label_owner");
    const rows = await getDb()
      .select({ id: user.id, ownerLabel: personLabelSql(owner) })
      .from(user)
      .leftJoin(owner, eq(owner.id, id("nothing")))
      .where(eq(user.id, id("named")));
    expect(rows).toEqual([{ id: id("named"), ownerLabel: null }]);
  });

  it("should show an unnamed inviter by handle on the invitation record, never blank", async () => {
    const record = await getInvitationRecord(id("invite"));
    expect(record?.inviterName).toBe(`@${id("chazz")}`);
  });
});
