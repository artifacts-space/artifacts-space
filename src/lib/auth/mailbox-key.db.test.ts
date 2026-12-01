import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { mailboxKeyCases } from "./mailbox-key-cases";
import { mailboxKey, mailboxSpelling } from "./mailbox-key-rules";

/*
 * Gmail spellings of one inbox against a real Postgres: the SQL function and
 * the generated `mailbox_key` columns agree with mailboxKey on every case,
 * and every place an invitation is matched to a person (the invitee's
 * notice and page, accept and decline, already in the team, already
 * invited, one open invitation per inbox, sign-in lookups) matches Gmail
 * spellings of one inbox and nothing else: never `a.b@` with `ab@` at any
 * other domain. Runs only when TEST_DATABASE_URL names a throwaway local
 * database with the migrations applied.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("mailbox keys with a database", async () => {
  const { eq, inArray, sql } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { team, teamInvitation, teamMember, user } = await import("@/db/schema");
  const { addressInvitationTo, cancelOlderOpenInvitations, isEmailInTeam, openInvitation } = await import("@/lib/teams/invitation-queries");
  const { getInvitationForEmail, inviteeNoticeFor, listInvitationsForViewer, listPendingInvitationsByTeam } = await import("@/lib/teams/queries");
  const { accountsAtMailbox } = await import("./gmail-mailbox-sign-in");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `mbx-${tag}-${name}`;
  const teamId = id("team");
  const owner = id("owner");
  const kim = id("kim");
  const ab = id("ab");
  // Unique per run, so other rows in a shared test database never match.
  const kimLocal = `kim.smith.${tag}`;
  const kimGmail = `${kimLocal}@gmail.com`;
  const company = `a.b.${tag}@company.example`;
  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day);
  const invite = (name: string, email: string, createdIn = 0) => ({ id: id(name), teamId, email, role: "member", status: "pending", expiresAt: at(5), inviterId: owner, createdAt: at(createdIn) });

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([
      { id: owner, name: "Owner", email: `${owner}@example.com` },
      { id: kim, name: "Kim", email: kimGmail, emailVerified: true, createdAt: at(-2) },
      { id: ab, name: "AB", email: company, emailVerified: true },
    ]);
    await db.insert(team).values({ id: teamId, name: "Mailbox team", slug: teamId, personal: false });
    await db.insert(teamMember).values([{ id: id("m-owner"), teamId, userId: owner, role: "owner" }, { id: id("m-ab"), teamId, userId: ab, role: "member" }]);
    await db.insert(teamInvitation).values([
      // Sent to another spelling of Kim's inbox.
      invite("kim", `${kimLocal.replaceAll(".", "")}+team@googlemail.com`, -3),
      // Sent to a.b's colleague ab@ at the same company: another person.
      invite("colleague", company.replace("a.b.", "ab.")),
      invite("dup-old", `${kimLocal}+one@gmail.com`, -2),
      invite("dup-new", `${kimLocal}+two@gmail.com`, -1),
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(team).where(eq(team.id, teamId));
    await db.delete(user).where(inArray(user.id, [owner, kim, ab]));
  });

  it("should compute the same key in SQL as mailboxKey for every case", async () => {
    for (const [address] of mailboxKeyCases) {
      const result = await getDb().execute(sql`select mailbox_key(${address}) as key`);
      expect(result.rows[0]?.key, address).toBe(mailboxKey(address));
    }
  });

  it("should keep the generated columns equal to mailboxKey of the stored address", async () => {
    const users = await getDb().select({ email: user.email, key: user.mailboxKey }).from(user).where(inArray(user.id, [kim, ab]));
    const invitations = await getDb().select({ email: teamInvitation.email, key: teamInvitation.mailboxKey }).from(teamInvitation).where(eq(teamInvitation.teamId, teamId));
    for (const row of [...users, ...invitations]) expect(row.key, row.email).toBe(mailboxKey(row.email));
  });

  it("should show Kim, under any Gmail spelling, the invitation sent to another spelling of the inbox", async () => {
    for (const spelling of [kimGmail, `${kimLocal.replaceAll(".", "")}@gmail.com`, `${kimLocal}+work@googlemail.com`]) {
      expect(await getInvitationForEmail(id("kim"), spelling), spelling).toMatchObject({ id: id("kim"), teamId });
      const notice = await inviteeNoticeFor({ id: kim, email: spelling, emailVerified: true });
      expect(notice.kind === "open" ? notice.invitations.map((row) => row.id) : [], spelling).toContain(id("kim"));
    }
  });

  it("should never give a.b@ the invitation sent to ab@ at another domain, nor to a.b+x@", async () => {
    for (const other of [company, company.replace("@", "+x@")]) {
      expect(await getInvitationForEmail(id("colleague"), other), other).toBeNull();
      const notice = await inviteeNoticeFor({ id: ab, email: other, emailVerified: true });
      expect(notice.kind === "open" ? notice.invitations.map((row) => row.id) : [], other).not.toContain(id("colleague"));
    }
  });

  it("should list for Kim's own account, as MCP invitations_list reads it, the invitation sent to another spelling", async () => {
    const notice = await listInvitationsForViewer(kim);
    expect(notice.kind === "open" ? notice.invitations.map((row) => row.id) : []).toContain(id("kim"));
    const colleague = await listInvitationsForViewer(ab);
    expect(colleague.kind === "open" ? colleague.invitations.map((row) => row.id) : []).not.toContain(id("colleague"));
  });

  it("should hide an expired invitation from the Members list once a newer one went to another spelling of the inbox", async () => {
    const lapsed = { ...invite("lapsed", `${kimLocal}+old@gmail.com`, -9), expiresAt: at(-2) };
    const lapsedElsewhere = { ...invite("lapsed-ab", company.replace("a.b.", "ab+old."), -9), expiresAt: at(-2) };
    const lapsedOtherInbox = { ...invite("lapsed-gmail", `other.person.${tag}+x@gmail.com`, -9), expiresAt: at(-2) };
    await getDb().insert(teamInvitation).values([lapsed, lapsedElsewhere, lapsedOtherInbox]);
    const listed = (await listPendingInvitationsByTeam([teamId])).get(teamId)?.map((row) => row.id) ?? [];
    await getDb().delete(teamInvitation).where(inArray(teamInvitation.id, [id("lapsed"), id("lapsed-ab"), id("lapsed-gmail")]));
    expect(listed, "a newer invitation reached Kim's inbox").not.toContain(id("lapsed"));
    expect(listed, "nothing newer went to that company address").toContain(id("lapsed-ab"));
    expect(listed, "nothing newer went to that other Gmail inbox, however it is spelled").toContain(id("lapsed-gmail"));
  });

  it("should never give another Gmail inbox the invitation", async () => {
    expect(await getInvitationForEmail(id("kim"), `${kimLocal}2@gmail.com`)).toBeNull();
  });

  it("should say an inbox is already in the team under any Gmail spelling, and only that inbox elsewhere", async () => {
    await getDb().insert(teamMember).values({ id: id("m-kim"), teamId, userId: kim, role: "member" });
    expect(await isEmailInTeam(teamId, `${kimLocal.replaceAll(".", "")}+x@googlemail.com`)).toBe(true);
    expect(await isEmailInTeam(teamId, company.toUpperCase())).toBe(true);
    expect(await isEmailInTeam(teamId, company.replace("a.b.", "ab."))).toBe(false);
    await getDb().delete(teamMember).where(eq(teamMember.id, id("m-kim")));
  });

  it("should find the open invitation to an inbox under another Gmail spelling, with the address it was sent to", async () => {
    expect(await openInvitation(teamId, kimGmail)).toEqual({ role: "member", email: expect.stringContaining("@") as string });
    expect(await openInvitation(teamId, company)).toBeNull();
  });

  it("should leave one open invitation per inbox when a newer one goes to another spelling", async () => {
    await cancelOlderOpenInvitations(id("dup-new"));
    const rows = await getDb().select({ id: teamInvitation.id, status: teamInvitation.status }).from(teamInvitation).where(inArray(teamInvitation.id, [id("kim"), id("dup-old"), id("dup-new"), id("colleague")]));
    const status = Object.fromEntries(rows.map((row) => [row.id, row.status]));
    expect(status).toEqual({ [id("kim")]: "canceled", [id("dup-old")]: "canceled", [id("dup-new")]: "pending", [id("colleague")]: "pending" });
  });

  it("should readdress an invitation only to another spelling of its own inbox", async () => {
    await addressInvitationTo(id("dup-new"), `${kimLocal}2@gmail.com`);
    await addressInvitationTo(id("colleague"), company);
    const before = await getDb().select({ id: teamInvitation.id, email: teamInvitation.email }).from(teamInvitation).where(inArray(teamInvitation.id, [id("dup-new"), id("colleague")]));
    expect(Object.fromEntries(before.map((row) => [row.id, row.email]))).toEqual({ [id("dup-new")]: `${kimLocal}+two@gmail.com`, [id("colleague")]: company.replace("a.b.", "ab.") });

    await addressInvitationTo(id("dup-new"), kimGmail);
    const [after] = await getDb().select({ email: teamInvitation.email }).from(teamInvitation).where(eq(teamInvitation.id, id("dup-new")));
    expect(after?.email).toBe(kimGmail);
  });

  it("should look up sign-in accounts by inbox for Gmail and exactly for every other domain", async () => {
    expect(await accountsAtMailbox(`${kimLocal.replaceAll(".", "")}@googlemail.com`)).toEqual([{ email: kimGmail, emailVerified: true }]);
    expect(await accountsAtMailbox(company.replace("a.b.", "ab."))).toEqual([]);
  });

  it("should keep the exact and the confirmed accounts in the capped lookup behind more older spellings than the cap", async () => {
    const lee = `lee.${tag}`;
    const older = Array.from({ length: 11 }, (_, index) => ({ id: id(`lee-${String(index)}`), name: "Lee", email: `${lee}+${String(index)}@gmail.com`, createdAt: at(-20 + index) }));
    const confirmed = { id: id("lee-confirmed"), name: "Lee", email: `${lee}@gmail.com`, emailVerified: true, createdAt: at(-1) };
    await getDb().insert(user).values([...older, confirmed]);
    const found = await accountsAtMailbox(`${lee.replaceAll(".", "")}@googlemail.com`);
    const exact = `${lee}+10@gmail.com`;
    const foundExact = await accountsAtMailbox(exact);
    await getDb().delete(user).where(inArray(user.id, [...older.map((row) => row.id), confirmed.id]));
    expect(found[0]).toEqual({ email: confirmed.email, emailVerified: true });
    expect(found).toHaveLength(10);
    expect(foundExact[0], "the exact address comes first, past the cap").toEqual({ email: exact, emailVerified: false });
    expect(mailboxSpelling(exact, foundExact), "an address an account holds is never rewritten").toBeNull();
  });
});
