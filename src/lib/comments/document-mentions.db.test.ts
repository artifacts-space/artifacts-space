import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * A mention in a document's own text: `@handle` in a Markdown artifact
 * notifies that teammate or agent when a save finds it. Runs the real save
 * path, the delivery, the Inbox, and the bell against a real Postgres. It
 * runs only when TEST_DATABASE_URL names a throwaway local database with the
 * migrations applied (`pnpm db:migrate`); never point it at a shared one.
 */

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn(), updateTag: vi.fn() }));
const sendMentionEmail = vi.fn();
vi.mock("./mention-email", () => ({ sendMentionEmail }));

const databaseUrl = process.env.TEST_DATABASE_URL;
if (databaseUrl) process.env.DATABASE_URL = databaseUrl;

describe.runIf(Boolean(databaseUrl))("mentions in a document's own text", async () => {
  const { and, eq, inArray, isNull, like } = await import("drizzle-orm");
  const { getDb } = await import("@/db");
  const { notification } = await import("@/db/notification-schema");
  const { agent, artifact, artifactVersion, mention, rateLimitBucket, sharingRequest, team, teamMember, user } = await import("@/db/schema");
  const { updateArtifact } = await import("@/lib/artifacts");
  const { decideSharingRequest } = await import("@/lib/sharing/service");
  const { listNotifications, markNotificationsRead } = await import("@/lib/notifications/feed");
  const { generatePublicId } = await import("@/lib/public-id");
  const { deliverDocumentMentions, deliverDocumentMentionsAfterSharing } = await import("./document-mentions");
  const { listInbox, markInboxRead } = await import("./inbox");
  const { loadActors } = await import("@/lib/agents/queries");
  const { getViewableArtifact } = await import("@/lib/access");
  const { readViewMentions } = await import("./document-mention-view");
  const { documentMentionDirectory, documentMentionHandles } = await import("./mentionables");
  const { documentMentionReport } = await import("./document-mention-report");

  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `docmention-${tag}-${name}`;
  const handle = (name: string) => `${name}-${tag}`;
  const ids = { writer: id("writer"), ada: id("ada"), outsider: id("outsider"), claude: id("claude"), helper: id("helper"), pia: id("pia"), crew: id("crew"), press: id("press"), own: id("own") };
  const docs: string[] = [];

  type Row = typeof artifact.$inferSelect;

  /** A Markdown artifact the writer wrote, shared with the crew unless told otherwise. */
  async function makeDoc(content: string, overrides: Partial<Row> = {}): Promise<Row> {
    const docId = id(`doc-${String(docs.length)}`);
    docs.push(docId);
    const [row] = await getDb()
      .insert(artifact)
      .values({ id: docId, userId: ids.writer, updatedBy: ids.writer, kind: "markdown", title: "Plan", content, visibility: "team", teamId: ids.crew, comments: "team", shareId: randomUUID().replaceAll("-", ""), publicId: generatePublicId(), ...overrides })
      .returning();
    if (!row) throw new Error("The test artifact was not created.");
    return row;
  }

  /** A save of new text, as the delivery sees it: the row before and the row after. */
  async function save(before: Row, content: string, editorId: string = ids.writer): Promise<Row> {
    const [after] = await getDb().update(artifact).set({ content, updatedBy: editorId }).where(eq(artifact.id, before.id)).returning();
    if (!after) throw new Error("The test artifact is gone.");
    await deliverDocumentMentions({ before, after, editorId });
    return after;
  }

  const inDocument = (artifactId: string) => and(eq(mention.artifactId, artifactId), isNull(mention.commentId));
  const mentionsOf = async (artifactId: string) =>
    (await getDb().select({ recipientId: mention.recipientId, actorId: mention.actorId, readAt: mention.readAt }).from(mention).where(inDocument(artifactId))).sort((a, b) => a.recipientId.localeCompare(b.recipientId));
  const bellOf = (recipientId: string, artifactId: string) =>
    getDb().select({ type: notification.type, commentId: notification.commentId, actorId: notification.actorId, readAt: notification.readAt }).from(notification).where(and(eq(notification.recipientId, recipientId), eq(notification.artifactId, artifactId)));

  beforeAll(async () => {
    const db = getDb();
    await db.insert(user).values([
      { id: ids.writer, name: "Writer", email: `${ids.writer}@example.com`, username: handle("writer") },
      { id: ids.ada, name: "Ada", email: `${ids.ada}@example.com`, username: handle("ada") },
      // A person with a handle who shares no team with the writer.
      { id: ids.outsider, name: "Outsider", email: `${ids.outsider}@example.com`, username: handle("outsider") },
      { id: ids.claude, name: "Claude", email: `${ids.claude}@example.com`, username: handle("claude") },
      { id: ids.helper, name: "Helper", email: `${ids.helper}@example.com`, username: handle("helper") },
      // The writer's teammate in the press team only.
      { id: ids.pia, name: "Pia", email: `${ids.pia}@example.com`, username: handle("pia") },
    ]);
    // Two shared teams with the writer in both: Ada and the agents are in the crew only, Pia in the press team only.
    // Each reads the other team's public artifacts as an outside reader.
    await db.insert(team).values([
      { id: ids.crew, name: "Crew", slug: ids.crew, personal: false },
      { id: ids.press, name: "Press", slug: ids.press, personal: false },
      // The writer's personal team: an artifact shared through it stays in Personal, where no team holds its mentions.
      { id: ids.own, name: "Writer", slug: ids.own, personal: true, createdBy: ids.writer },
    ]);
    await db.insert(teamMember).values([
      { id: id("m-own"), teamId: ids.own, userId: ids.writer, role: "owner" },
      { id: id("m-press"), teamId: ids.press, userId: ids.writer, role: "owner" },
      { id: id("m-pia"), teamId: ids.press, userId: ids.pia, role: "member" },
      { id: id("m-writer"), teamId: ids.crew, userId: ids.writer, role: "owner" },
      { id: id("m-ada"), teamId: ids.crew, userId: ids.ada, role: "member" },
      { id: id("m-claude"), teamId: ids.crew, userId: ids.claude, role: "member" },
      { id: id("m-helper"), teamId: ids.crew, userId: ids.helper, role: "member" },
    ]);
    await db.insert(agent).values([
      { userId: ids.claude, teamId: ids.crew, ownerId: ids.writer },
      { userId: ids.helper, teamId: ids.crew, ownerId: ids.writer },
    ]);
  });

  beforeEach(() => {
    sendMentionEmail.mockClear();
  });

  afterAll(async () => {
    const db = getDb();
    const people = [ids.writer, ids.ada, ids.outsider, ids.claude, ids.helper, ids.pia];
    if (docs.length > 0) {
      await db.delete(notification).where(inArray(notification.artifactId, docs));
      await db.delete(mention).where(inArray(mention.artifactId, docs));
      await db.delete(artifactVersion).where(inArray(artifactVersion.artifactId, docs));
      await db.delete(artifact).where(inArray(artifact.id, docs));
    }
    await db.delete(agent).where(inArray(agent.userId, people));
    // The team goes whole: its members cannot be removed one by one down to none (team_keeps_an_owner).
    await db.delete(team).where(inArray(team.id, [ids.crew, ids.press, ids.own]));
    await db.delete(rateLimitBucket).where(like(rateLimitBucket.key, `%docmention-${tag}-%`));
    await db.delete(user).where(inArray(user.id, people));
  });

  it("should give a teammate and an agent an inbox entry, and the teammate a bell entry and one email, when a save adds their handles", async () => {
    const doc = await makeDoc("# Plan\n");
    await save(doc, `# Plan\n\nCan @${handle("ada")} check this, and @${handle("claude")} tighten it?\n`);

    expect(await mentionsOf(doc.id)).toEqual([
      { recipientId: ids.ada, actorId: ids.writer, readAt: null },
      { recipientId: ids.claude, actorId: ids.writer, readAt: null },
    ]);
    // The bell is for people; an agent reads its inbox.
    expect(await bellOf(ids.ada, doc.id)).toEqual([{ type: "mention", commentId: null, actorId: ids.writer, readAt: null }]);
    expect(await bellOf(ids.claude, doc.id)).toEqual([]);
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);
    expect(sendMentionEmail.mock.calls[0]?.[0]).toMatchObject({ email: `${ids.ada}@example.com`, publicId: doc.publicId, commentId: undefined });
  });

  it("should tell nobody again when a later save keeps the same handles", async () => {
    const doc = await makeDoc("# Plan\n");
    const first = await save(doc, `Ask @${handle("ada")}.\n`);
    sendMentionEmail.mockClear();

    await save(first, `Ask @${handle("ada")}. More words.\n`);

    expect(await mentionsOf(doc.id)).toHaveLength(1);
    expect(await bellOf(ids.ada, doc.id)).toHaveLength(1);
    expect(sendMentionEmail).not.toHaveBeenCalled();
  });

  it("should tell nobody when the handle is unknown, belongs to someone outside the writer's teams, is the writer's own, or sits in code", async () => {
    const doc = await makeDoc("# Plan\n");
    await save(doc, `@nobody-${tag} @${handle("outsider")} @${handle("writer")} and \`@${handle("ada")}\`\n`);

    expect(await mentionsOf(doc.id)).toEqual([]);
    expect(sendMentionEmail).not.toHaveBeenCalled();
  });

  it("should tell the person again when their handle is added anew after they read the first mention, and not before", async () => {
    const doc = await makeDoc("# Plan\n");
    const mentioned = await save(doc, `Ask @${handle("ada")}.\n`);
    const removed = await save(mentioned, "Ask nobody.\n");
    // Added again while the first one is unread: nothing new.
    const again = await save(removed, `Ask @${handle("ada")} again.\n`);
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);

    await markInboxRead(ids.ada, "all");
    expect((await bellOf(ids.ada, doc.id))[0]?.readAt).not.toBeNull();
    const removedAgain = await save(again, "Ask nobody.\n");
    await save(removedAgain, `Now @${handle("ada")} once more.\n`);

    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.ada, actorId: ids.writer, readAt: null }]);
    expect(await bellOf(ids.ada, doc.id)).toEqual([{ type: "mention", commentId: null, actorId: ids.writer, readAt: null }]);
    expect(sendMentionEmail).toHaveBeenCalledTimes(2);
  });

  it("should notify people but never agents when an agent's save adds the handles", async () => {
    const doc = await makeDoc("# Plan\n");
    await save(doc, `@${handle("ada")} and @${handle("helper")}: done.\n`, ids.claude);

    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.ada, actorId: ids.claude, readAt: null }]);
  });

  it("should tell nobody about a private artifact, then tell them once it is shared with their team, and only once", async () => {
    const doc = await makeDoc("# Draft\n", { visibility: "private", teamId: null, comments: "off" });
    await save(doc, `For @${handle("ada")}.\n`);
    expect(await mentionsOf(doc.id)).toEqual([]);

    await getDb().update(artifact).set({ visibility: "team", teamId: ids.crew }).where(eq(artifact.id, doc.id));
    await deliverDocumentMentionsAfterSharing(doc.id);

    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.ada, actorId: ids.writer, readAt: null }]);
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);

    // Another sharing change tells nobody again.
    await deliverDocumentMentionsAfterSharing(doc.id);
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);
  });

  it("should tell the people the text names when an owner approves the request that shares it with their team", async () => {
    const doc = await makeDoc("# Draft\n", { visibility: "private", teamId: null, comments: "off" });
    await save(doc, `For @${handle("ada")}.\n`);
    expect(await mentionsOf(doc.id)).toEqual([]);
    const requestId = id(`request-${doc.id}`);
    await getDb().insert(sharingRequest).values({ id: requestId, artifactId: doc.id, teamId: ids.crew, requestedBy: ids.writer, kind: "sharing", visibility: "team", comments: "team" });

    await decideSharingRequest({ deciderId: ids.writer, requestId, approve: true });

    // The delivery runs after the response; outside a request it starts at once and is not awaited.
    await vi.waitFor(async () => { expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.ada, actorId: ids.writer, readAt: null }]); }, { timeout: 5000 });
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);
  });

  it("should never tell the writer's teammate from another team about an artifact shared inside a team, though a public page lets them read it", async () => {
    // Public through the press team: Ada, in the crew only, can read it, and the writer shares the crew with her.
    const doc = await makeDoc("# Notes\n", { teamId: ids.press, visibility: "public" });
    expect((await getViewableArtifact(doc.publicId, ids.ada))?.view.kind, "Ada reads the public page").toBe("markdown");

    await save(doc, `Over to @${handle("ada")} and @${handle("pia")}.\n`);

    // The press team's own member hears of it; the teammate from the crew does not.
    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.pia, actorId: ids.writer, readAt: null }]);
    expect(sendMentionEmail).toHaveBeenCalledTimes(1);
    // Nor later, when who is served the text changes.
    await deliverDocumentMentionsAfterSharing(doc.id);
    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.pia, actorId: ids.writer, readAt: null }]);
    expect(await bellOf(ids.ada, doc.id)).toEqual([]);
    // The writer is told why, and never "once they can read it": sharing it is not what holds it back.
    expect(await documentMentionReport(doc.id, ids.writer)).toEqual({
      reaches: [handle("pia")],
      onceTheyCanRead: [],
      notNotified: [{ handle: handle("ada"), message: `@${handle("ada")} will not be notified. They are not in the team this artifact is shared in. A mention here reaches only that team's members and the artifact's author.` }],
    });
  });

  it("should not tell a teammate from another team who cannot read the team's artifact, now or once it is shared wider", async () => {
    const doc = await makeDoc("# Plan\n");
    const saved = await save(doc, `For @${handle("pia")}.\n`);
    expect(await mentionsOf(doc.id)).toEqual([]);
    expect((await documentMentionReport(doc.id, ids.writer))?.onceTheyCanRead).toEqual([]);

    // Public through the same team: Pia can read it now, and it is still the crew's.
    await getDb().update(artifact).set({ visibility: "public" }).where(eq(artifact.id, saved.id));
    await deliverDocumentMentionsAfterSharing(doc.id);

    expect(await mentionsOf(doc.id)).toEqual([]);
    expect(sendMentionEmail).not.toHaveBeenCalled();
  });

  it("should leave a private draft outside the team rule though its row names a team, and hold it to the team once it is shared inside it", async () => {
    // Private, with the crew still named on the row: its home is Personal, so the rule waits for the sharing.
    const draft = await makeDoc("# Draft\n", { visibility: "private", comments: "off" });
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");
    // The list offers nobody and says the draft is private; handles typed in full are still held for the sharing.
    expect(await documentMentionDirectory(draft, writer)).toMatchObject({ candidates: [], isPrivate: true });

    await save(draft, `For @${handle("ada")} and @${handle("pia")}.\n`);
    expect(await mentionsOf(draft.id)).toEqual([]);
    // While it is private nobody can say which team it will be shared in, so both may still hear.
    expect(await documentMentionReport(draft.id, ids.writer)).toEqual({ reaches: [], onceTheyCanRead: [handle("ada"), handle("pia")], notNotified: [] });

    const [shared] = await getDb().update(artifact).set({ visibility: "team" }).where(eq(artifact.id, draft.id)).returning();
    if (!shared) throw new Error("The draft is gone.");
    await deliverDocumentMentionsAfterSharing(draft.id);
    // Shared inside the crew, the list offers the crew and no longer calls it private.
    const afterSharing = await documentMentionDirectory(shared, writer);
    expect(afterSharing.candidates.map((candidate) => candidate.handle)).toEqual([handle("ada"), handle("claude"), handle("helper")]);
    expect(afterSharing.isPrivate).toBeUndefined();

    // Shared inside the crew: its member hears, the teammate from the press team does not, and the report says so from then on.
    expect(await mentionsOf(draft.id)).toEqual([{ recipientId: ids.ada, actorId: ids.writer, readAt: null }]);
    expect(await documentMentionReport(draft.id, ids.writer)).toEqual({
      reaches: [handle("ada")],
      onceTheyCanRead: [],
      notNotified: [{ handle: handle("pia"), message: expect.stringContaining("not in the team this artifact is shared in") as unknown }],
    });
  });

  it("should still tell a teammate from any team about an artifact whose home is Personal, once they can read it", async () => {
    // Public through the writer's personal team: no team holds its mentions.
    const doc = await makeDoc("# Notes\n", { teamId: ids.own, visibility: "public" });

    await save(doc, `Over to @${handle("ada")} and @${handle("pia")}.\n`);

    expect(await mentionsOf(doc.id)).toEqual([
      { recipientId: ids.ada, actorId: ids.writer, readAt: null },
      { recipientId: ids.pia, actorId: ids.writer, readAt: null },
    ]);
  });

  it("should tell the artifact's author though they are not in the team it is shared in", async () => {
    // Pia wrote it; it is shared inside the crew, where the writer edits it. The author is served the latest text, so she hears at the save.
    const doc = await makeDoc("# Plan\n", { userId: ids.pia, visibility: "public" });

    await save(doc, `Back to @${handle("pia")}.\n`);

    expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.pia, actorId: ids.writer, readAt: null }]);
  });

  it("should reach a handle past the look-up window once the handles before it have been told or reach nobody", async () => {
    // Fifty handles that reach nobody fill one save's window; Ada is the fifty-first.
    const unknown = Array.from({ length: 49 }, (_, index) => `@nobody${String(index)}-${tag}`).join(" ");
    const doc = await makeDoc("# Plan\n");
    const first = await save(doc, `${unknown} @${handle("claude")} @${handle("ada")}\n`);
    expect((await mentionsOf(doc.id)).map((row) => row.recipientId)).toEqual([ids.claude]);

    // Claude has been told, so the window now reaches Ada.
    await save(first, `${first.content}\nMore.\n`);
    expect((await mentionsOf(doc.id)).map((row) => row.recipientId)).toEqual([ids.ada, ids.claude]);
  });

  it("should tell nobody when the artifact is not Markdown", async () => {
    const doc = await makeDoc("<p>x</p>", { kind: "html" });
    await save(doc, `<p>@${handle("ada")}</p>`);

    expect(await mentionsOf(doc.id)).toEqual([]);
  });

  it("should list the mention in the inbox and the bell with the block that names the reader, and drop it once the text no longer does", async () => {
    const doc = await makeDoc("# Plan\n");
    const mentioned = await save(doc, `# Plan\n\nIntro.\n\nCan @${handle("ada")} check the numbers?\n\nOutro.\n`);

    const inbox = (await listInbox(ids.ada)).filter((entry) => entry.artifact.publicId === doc.publicId);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ source: "document", block: `Can @${handle("ada")} check the numbers?`, author: { userId: ids.writer } });
    const bell = (await listNotifications(ids.ada)).filter((entry) => entry.artifact.publicId === doc.publicId);
    expect(bell).toHaveLength(1);
    expect(bell[0]).toMatchObject({ type: "mention", inDocument: true, excerpt: `Can @${handle("ada")} check the numbers?`, href: `/app?artifact=${doc.publicId}` });
    // The agent's inbox lists its own mentions only.
    expect((await listInbox(ids.claude)).filter((entry) => entry.artifact.publicId === doc.publicId)).toEqual([]);

    await save(mentioned, "# Plan\n\nIntro.\n\nOutro.\n");

    expect((await listInbox(ids.ada)).filter((entry) => entry.artifact.publicId === doc.publicId)).toEqual([]);
    expect((await listNotifications(ids.ada)).filter((entry) => entry.artifact.publicId === doc.publicId)).toEqual([]);
  });

  it("should mark the inbox entry read when the bell's entry is read", async () => {
    const doc = await makeDoc("# Plan\n");
    await save(doc, `Ask @${handle("ada")}.\n`);
    const [entry] = (await listNotifications(ids.ada)).filter((item) => item.artifact.publicId === doc.publicId);

    await markNotificationsRead(ids.ada, entry ? [entry.id] : []);

    expect((await mentionsOf(doc.id))[0]?.readAt).not.toBeNull();
  });

  it("should offer the writer their teammates and agents from every team on an artifact whose home is Personal, and never an outsider or themselves", async () => {
    // Public through the writer's personal team: no team holds its mentions.
    const doc = await makeDoc("# Notes\n", { teamId: ids.own, visibility: "public" });
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");

    const directory = await documentMentionDirectory(doc, writer);

    expect(directory.candidates.map((candidate) => [candidate.handle, candidate.kind, candidate.name])).toEqual([
      [handle("ada"), "person", "Ada"],
      [handle("claude"), "agent", "Claude"],
      [handle("helper"), "agent", "Helper"],
      [handle("pia"), "person", "Pia"],
    ]);
    expect(directory.self?.handle).toBe(handle("writer"));
    expect(directory.isPrivate).toBeUndefined();
  });

  it("should offer nobody from the writer's teams on a private artifact and say it is private, whether or not its row names a team", async () => {
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");

    for (const teamId of [null, ids.crew, ids.own]) {
      const draft = await makeDoc("# Draft\n", { visibility: "private", teamId, comments: "off" });
      const directory = await documentMentionDirectory(draft, writer);
      expect(directory.candidates, `team ${String(teamId)}`).toEqual([]);
      expect(directory.isPrivate).toBe(true);
      expect(directory.self?.handle).toBe(handle("writer"));
    }
  });

  it("should still offer a private artifact's author to someone who writes in it for them", async () => {
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");
    const draft = await makeDoc("# Draft\n", { userId: ids.pia, visibility: "private", teamId: null, comments: "off" });

    const directory = await documentMentionDirectory(draft, writer);

    expect(directory.candidates.map((candidate) => candidate.handle)).toEqual([handle("pia")]);
    expect(directory.isPrivate).toBe(true);
  });

  it("should offer only the members of the team an artifact is shared in, and never the writer's teammates from another team", async () => {
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");
    const handles = async (doc: Row) => (await documentMentionDirectory(doc, writer)).candidates.map((candidate) => candidate.handle);

    // Shared with the crew: the crew, never Pia from the press team.
    expect(await handles(await makeDoc("# Plan\n"))).toEqual([handle("ada"), handle("claude"), handle("helper")]);
    // By link or in public through a team, it is still that team's.
    expect(await handles(await makeDoc("# Plan\n", { visibility: "link" }))).toEqual([handle("ada"), handle("claude"), handle("helper")]);
    expect(await handles(await makeDoc("# Notes\n", { teamId: ids.press, visibility: "public" }))).toEqual([handle("pia")]);
    // Public through the personal team: its home is Personal, so every teammate.
    expect(await handles(await makeDoc("# Notes\n", { teamId: ids.own, visibility: "public" }))).toEqual([handle("ada"), handle("claude"), handle("helper"), handle("pia")]);
  });

  it("should offer the artifact's author in a team they are not in, beside that team's members", async () => {
    const writer = (await loadActors([ids.writer])).get(ids.writer);
    if (!writer) throw new Error("The writer is gone.");
    const doc = await makeDoc("# Plan\n", { userId: ids.pia });

    const directory = await documentMentionDirectory(doc, writer);

    // Her name still shows: she is the writer's teammate in the press team.
    expect(directory.candidates.map((candidate) => [candidate.handle, candidate.name])).toEqual([[handle("ada"), "Ada"], [handle("claude"), "Claude"], [handle("helper"), "Helper"], [handle("pia"), "Pia"]]);
  });

  it("should show as chips in the read view only the handles the text delivered, by kind", async () => {
    const doc = await makeDoc("# Plan\n");
    const saved = await save(doc, `Over to @${handle("claude")} and @${handle("ada")}, not @${handle("outsider")}.\n`);

    expect([...(await documentMentionHandles(doc.id))].sort()).toEqual([[handle("ada"), "person"], [handle("claude"), "agent"]]);

    const viewable = await getViewableArtifact(saved.publicId, ids.ada);
    if (!viewable) throw new Error("Ada cannot read the artifact.");
    expect([...(await readViewMentions(viewable)).keys()].sort()).toEqual([handle("ada"), handle("claude")]);
    // Text with no @ in it asks the database nothing.
    expect(await readViewMentions({ ...viewable, view: { ...viewable.view, content: "# Plan\n" } })).toEqual(new Map());
  });

  it("should deliver through the real save path when a person saves the artifact", async () => {
    const doc = await makeDoc("# Plan\n");

    await updateArtifact(ids.writer, doc.id, { content: `# Plan\n\nOver to @${handle("claude")}.\n` });

    // The delivery runs after the response; outside a request it starts at once and is not awaited.
    await vi.waitFor(async () => { expect(await mentionsOf(doc.id)).toEqual([{ recipientId: ids.claude, actorId: ids.writer, readAt: null }]); }, { timeout: 5000 });
  });
});
