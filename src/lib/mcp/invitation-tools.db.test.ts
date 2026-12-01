import { randomUUID } from "node:crypto";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type * as NextCache from "next/cache";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * invitations_list through the real MCP server against a real Postgres,
 * from the side of each caller: the invited person (confirmed and not), the
 * people who manage a team's invitations, a plain member, an agent, and the
 * manager of another team. Each refusal is checked by what the caller must
 * not get: another address's invitation, a team's details before the
 * address is confirmed, another team's pending invitations, an address, an
 * invitation's id or link, a name to someone who is not a teammate. Runs
 * only when TEST_DATABASE_URL names a throwaway local database with the
 * migrations applied; never a shared one.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) {
  process.env.DATABASE_URL = databaseUrl;
  process.env.BETTER_AUTH_URL ??= "https://artifacts.test";
}

vi.mock("next/cache", async (importOriginal) => ({ ...(await importOriginal<typeof NextCache>()), cacheLife: () => undefined, cacheTag: () => undefined, revalidateTag: () => undefined, updateTag: () => undefined }));

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

interface Actor { handle: string | null; kind: string }
interface InviteeRow { team: { name: { untrustedText: string } }; role: string; invitedBy: Actor | null; expiresAt: string; can: string[] }
interface TeamRow { email: string; role: string; status: string; emailSent: boolean; invitedBy: Actor | null; invitedAt: string; expiresAt: string; can: string[] }
interface Listed {
  url: string;
  invitedYou: { kind: "none" } | { kind: "verify"; email: string; message: string } | { kind: "open"; invitations: InviteeRow[] };
  teams: { slug: string; name: string; url: string; invitations: TeamRow[] }[];
  people: Record<string, { kind: string; name?: { untrustedText: string } }>;
}

describe.runIf(Boolean(databaseUrl))("invitations_list over MCP", async () => {
  const { and, eq, inArray } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { teamRole, teamRoleAssignment, teamRoleCapability } = await import("@/db/roles-schema");
  const { agent, team, teamInvitation, teamMember, user } = await import("@/db/schema");
  const { seedBuiltInRoles } = await import("@/lib/teams/role-store");
  const { registerAllTools } = await import("./register-tools");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `invmcp-${tag}-${name}`;
  const handle = (name: string) => `${name}-${tag}`;
  const email = (name: string) => `${id(name)}@example.com`;
  const ids = { ada: id("ada"), rae: id("rae"), bob: id("bob"), bot: id("bot"), kim: id("kim"), una: id("una"), olga: id("olga"), fern: id("fern"), crew: id("crew"), press: id("press"), lab: id("lab") };
  const people = [ids.ada, ids.rae, ids.bob, ids.bot, ids.kim, ids.una, ids.olga, ids.fern];
  const invitationIds = { crewKim: id("i-crew-kim"), crewUna: id("i-crew-una"), crewLate: id("i-crew-late"), crewCanceled: id("i-crew-canceled"), pressKim: id("i-press-kim"), pressZed: id("i-press-zed") };
  const clients: Client[] = [];
  const day = 86_400_000;
  const at = (days: number) => new Date(Date.now() + days * day);

  async function connect(userId: string) {
    const server = new McpServer({ name: "test", version: "1.0.0" });
    registerAllTools(server, userId, "read");
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    clients.push(client);
    return async () => {
      const result = (await client.callTool({ name: "invitations_list", arguments: {} })) as ToolResult;
      const text = result.content[0]?.text ?? "";
      if (result.isError) throw new Error(`invitations_list failed: ${text}`);
      return { text, json: JSON.parse(text) as Listed };
    };
  }

  /** Every SQL statement a tool call sends, counted at the driver. */
  async function statementsOf(work: () => Promise<unknown>): Promise<number> {
    let count = 0;
    const client = getDb().$client;
    const real = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(client, "query").mockImplementation(((...args: unknown[]) => {
      count += 1;
      return real(...args);
    }) as never);
    try {
      await work();
    } finally {
      spy.mockRestore();
    }
    return count;
  }

  /** Every invitation id and invitation link, which no caller ever gets. */
  function expectNoInvitationRefs(text: string) {
    for (const invitationId of Object.values(invitationIds)) expect(text).not.toContain(invitationId);
    expect(text).not.toContain("/invitations/");
  }

  beforeAll(async () => {
    const db = getDb();
    const person = (key: keyof typeof ids, name: string, verified = true) => ({ id: ids[key], name, email: email(key), emailVerified: verified, username: handle(key), usernameConfirmed: true });
    await db.insert(user).values([
      person("ada", "Ada Lovelace"),
      person("rae", "Rae Recruiter"),
      person("bob", "Bob Builder"),
      person("kim", "Kim Invited"),
      person("una", "Una Unconfirmed", false),
      person("olga", "Olga Outside"),
      person("fern", "Fern Former"),
      { id: ids.bot, name: "Bob Bot", email: `agent-${ids.bot}@agents.artifacts.invalid`, username: handle("bot"), usernameConfirmed: true },
    ]);
    await db.insert(team).values([
      { id: ids.crew, name: "Crew", slug: ids.crew, personal: false },
      { id: ids.press, name: "Press", slug: ids.press, personal: false },
      { id: ids.lab, name: "Lab", slug: ids.lab, personal: false },
    ]);
    await Promise.all([seedBuiltInRoles(ids.crew), seedBuiltInRoles(ids.press), seedBuiltInRoles(ids.lab)]);
    await db.insert(teamMember).values([
      { id: id("m-ada"), teamId: ids.crew, userId: ids.ada, role: "owner" },
      { id: id("m-rae"), teamId: ids.crew, userId: ids.rae, role: "member" },
      { id: id("m-bob"), teamId: ids.crew, userId: ids.bob, role: "member" },
      { id: id("m-bot"), teamId: ids.crew, userId: ids.bot, role: "member" },
      { id: id("m-olga"), teamId: ids.press, userId: ids.olga, role: "owner" },
    ]);
    await db.insert(agent).values({ userId: ids.bot, teamId: ids.crew, ownerId: ids.bob });
    // Rae may invite people and nothing else, so she covers no built-in role: she may cancel, never resend.
    const recruiter = id("role-recruiter");
    await db.insert(teamRole).values({ id: recruiter, teamId: ids.crew, key: "recruiter", name: "Recruiter", builtIn: false });
    await db.insert(teamRoleCapability).values({ roleId: recruiter, capability: "members.invite" });
    await db.insert(teamRoleAssignment).values({ memberId: id("m-rae"), roleId: recruiter });
    // Crew's Agent role lists "invite people": agents still never see a team's invitations.
    const [agentRole] = await db.select({ id: teamRole.id }).from(teamRole).where(and(eq(teamRole.teamId, ids.crew), eq(teamRole.key, "agent")));
    if (agentRole) await db.insert(teamRoleCapability).values({ roleId: agentRole.id, capability: "members.invite" });

    const invite = (key: keyof typeof invitationIds, teamId: string, address: string, inviterId: string, expiresIn: number, extra: { role?: string; status?: string; emailFailedAt?: Date } = {}) =>
      ({ id: invitationIds[key], teamId, email: address, inviterId, role: extra.role ?? "member", status: extra.status ?? "pending", expiresAt: at(expiresIn), createdAt: at(expiresIn - 7), emailFailedAt: extra.emailFailedAt ?? null });
    await db.insert(teamInvitation).values([
      // Kim's address in other letters: the notice matches it whatever the case.
      invite("crewKim", ids.crew, email("kim").toUpperCase(), ids.ada, 5),
      invite("crewUna", ids.crew, email("una"), ids.ada, 6, { role: "admin", emailFailedAt: new Date() }),
      // Sent by someone who left Crew and shares no team with its managers now.
      invite("crewLate", ids.crew, `late-${tag}@example.com`, ids.fern, -3),
      invite("crewCanceled", ids.crew, `cancel-${tag}@example.com`, ids.ada, 5, { status: "canceled" }),
      invite("pressKim", ids.press, email("kim"), ids.olga, 4),
      invite("pressZed", ids.press, `zed-${tag}@example.com`, ids.olga, 4),
    ]);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close()));
    const db = getDb();
    await db.delete(team).where(inArray(team.id, [ids.crew, ids.press, ids.lab]));
    await db.delete(agent).where(eq(agent.userId, ids.bot));
    await db.delete(user).where(inArray(user.id, people));
  });

  it("should show a confirmed invitee each open invitation to their address with team, inviter, role, and expiry, and nothing else", async () => {
    const { json, text } = await (await connect(ids.kim))();
    expect(json.invitedYou.kind).toBe("open");
    const rows = json.invitedYou.kind === "open" ? json.invitedYou.invitations : [];
    expect(rows.map((row) => row.team.name.untrustedText).sort()).toEqual(["Crew", "Press"]);
    expect(rows.find((row) => row.team.name.untrustedText === "Crew")).toEqual({ team: { name: { untrustedText: "Crew" } }, role: "member", invitedBy: { handle: handle("ada"), kind: "person" }, expiresAt: expect.any(String) as unknown, can: ["join", "decline"] });
    // The notice names whoever invited them, teammate or not.
    expect(json.people[handle("olga")]).toEqual({ kind: "person", name: { untrustedText: "Olga Outside" } });
    expect(json.people[handle("ada")]).toEqual({ kind: "person", name: { untrustedText: "Ada Lovelace" } });
    expect(json.teams).toEqual([]);
    // No address at all, not even their own, no slug of a team they are not in, and no invitation id or link.
    expect(text).not.toContain("@example.com");
    expect(text).not.toContain("@EXAMPLE.COM");
    expect(text).not.toContain(ids.crew);
    expectNoInvitationRefs(text);
  });

  it("should tell an unconfirmed address only that a team invited it, with no team, inviter, or role", async () => {
    const { json, text } = await (await connect(ids.una))();
    expect(json.invitedYou).toEqual({ kind: "verify", email: email("una"), message: expect.any(String) as unknown });
    expect(json.teams).toEqual([]);
    expect(json.people).toEqual({});
    for (const leak of ["Crew", ids.crew, handle("ada"), "Ada Lovelace", "admin"]) expect(text).not.toContain(leak);
    expectNoInvitationRefs(text);
  });

  it("should show a plain member no team's invitations and no address", async () => {
    const { json, text } = await (await connect(ids.bob))();
    expect(json.invitedYou).toEqual({ kind: "none" });
    expect(json.teams).toEqual([]);
    expect(text).not.toContain("@example.com");
  });

  it("should show an agent no invitation, its owner's or its team's, even when its role lists invite people", async () => {
    const { json, text } = await (await connect(ids.bot))();
    expect(json.invitedYou).toEqual({ kind: "none" });
    expect(json.teams).toEqual([]);
    expect(text).not.toContain("@example.com");
    expect(text).not.toContain("Crew");
  });

  it("should show a team's owner its Members list's invitations with address, sender, time, delivery, and actions, and no other team's", async () => {
    const { json, text } = await (await connect(ids.ada))();
    expect(json.invitedYou).toEqual({ kind: "none" });
    expect(json.teams.map((entry) => entry.slug)).toEqual([ids.crew]);
    const [crew] = json.teams;
    expect(crew?.url).toBe(`https://artifacts.test/teams/${ids.crew}?tab=members`);
    const rows = new Map((crew?.invitations ?? []).map((row) => [row.email.toLowerCase(), row]));
    expect([...rows.keys()].sort()).toEqual([email("kim"), `late-${tag}@example.com`, email("una")].sort());
    expect(rows.get(email("kim"))).toEqual({ email: email("kim").toUpperCase(), role: "member", status: "open", emailSent: true, invitedBy: { handle: handle("ada"), kind: "person" }, invitedAt: expect.any(String) as unknown, expiresAt: expect.any(String) as unknown, can: ["resend", "cancel"] });
    expect(rows.get(email("una"))).toMatchObject({ role: "admin", status: "open", emailSent: false, can: ["resend", "cancel"] });
    expect(rows.get(`late-${tag}@example.com`)).toMatchObject({ status: "expired", invitedBy: { handle: handle("fern"), kind: "person" } });
    // Fern left and shares no team with Ada: her handle, never her name.
    expect(json.people[handle("fern")]).toEqual({ kind: "person" });
    expect(text).not.toContain("Fern Former");
    for (const leak of [`cancel-${tag}`, `zed-${tag}`, ids.press, "Olga"]) expect(text).not.toContain(leak);
    expectNoInvitationRefs(text);
  });

  it("should let a role that may invite but covers no role cancel and never resend", async () => {
    const { json } = await (await connect(ids.rae))();
    const crew = json.teams.find((entry) => entry.slug === ids.crew);
    expect(crew?.invitations.length).toBe(3);
    for (const row of crew?.invitations ?? []) expect(row.can).toEqual(["cancel"]);
  });

  it("should show another team's manager only that team's invitations", async () => {
    const { json, text } = await (await connect(ids.olga))();
    expect(json.teams.map((entry) => entry.slug)).toEqual([ids.press]);
    expect(json.teams[0]?.invitations.map((row) => row.email).sort()).toEqual([email("kim"), `zed-${tag}@example.com`].sort());
    expect(text).not.toContain(email("una"));
    expect(text).not.toContain(`late-${tag}`);
    expect(text).not.toContain("Crew");
  });

  it("should send the same number of statements whatever the number of invitations, inviters, and teams", async () => {
    const call = await connect(ids.ada);
    const before = await statementsOf(call);
    const db = getDb();
    await db.insert(teamMember).values({ id: id("m-ada-lab"), teamId: ids.lab, userId: ids.ada, role: "owner" });
    await db.insert(teamInvitation).values([
      { id: id("i-more-1"), teamId: ids.crew, email: `more1-${tag}@example.com`, inviterId: ids.rae, role: "member", expiresAt: at(5) },
      { id: id("i-more-2"), teamId: ids.lab, email: `more2-${tag}@example.com`, inviterId: ids.ada, role: "admin", expiresAt: at(5) },
      { id: id("i-more-3"), teamId: ids.lab, email: `more3-${tag}@example.com`, inviterId: ids.olga, role: "member", expiresAt: at(5) },
    ]);
    const after = await statementsOf(call);
    const { json } = await call();
    expect(json.teams.map((entry) => entry.slug).sort()).toEqual([ids.crew, ids.lab].sort());
    expect(after).toBe(before);
    expect(after).toBeLessThanOrEqual(8);
  });
});
