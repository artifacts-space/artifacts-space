import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sendMagicLinkEmail } from "@/lib/auth/magic-link-email";
import { sendMentionEmail } from "@/lib/comments/mention-email";
import { sendReportEmail } from "@/lib/reports/email";
import { type EmailMessage, sendEmail } from "@/lib/sendir";
import { sendTeamInvitationEmail } from "@/lib/teams/invitation-email";

// The send boundary is mocked: these tests never reach Sendir.
vi.mock("@/lib/sendir", () => ({
  isSendirConfigured: () => true,
  sendEmail: vi.fn(() => Promise.resolve({ data: { id: "sent" }, error: null })),
}));

// The daily email budget always has room here; budget.test.ts covers refusals.
vi.mock("@/lib/email/budget", () => ({ reserveBudgetedEmail: () => Promise.resolve(true) }));

// Where an invitation link's hash is saved; invitation-link-queries.db.test.ts covers the database.
const storeLinkHash = vi.hoisted(() => vi.fn((invitationId: string, hash: string) => Promise.resolve([invitationId, hash])));
vi.mock("@/lib/teams/invitation-link-queries", () => ({ storeInvitationLinkHash: storeLinkHash }));

const LOGO = '<img src="https://artifacts.space/email/artifacts-space-icon.png"';
const HOSTILE = `<script>alert("x")</script>`;
const EXPIRES = new Date("2026-11-18T12:00:00.000Z");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function lastSend(): { message: EmailMessage; key: string } {
  const call = vi.mocked(sendEmail).mock.calls.at(-1);
  if (!call) throw new Error("No email was sent");
  return { message: call[0], key: call[1].idempotencyKey };
}

async function sendEach() {
  await sendMagicLinkEmail({ email: "ann@example.com", url: "https://artifacts.space/api/auth/magic-link/verify?token=t1", token: "t1" });
  const magic = lastSend();
  await sendTeamInvitationEmail({ invitationId: "inv1", email: "ann@example.com", teamName: HOSTILE, inviterName: HOSTILE, expiresAt: EXPIRES });
  const invitation = lastSend();
  await sendMentionEmail({ mentionId: "m1", email: "ann@example.com", authorLabel: HOSTILE, artifactTitle: HOSTILE, publicId: "pub1", commentId: "c1" });
  const mention = lastSend();
  await sendReportEmail({
    reportId: "r1", operatorEmail: "operator@example.com", team: { name: HOSTILE, slug: "acme" },
    artifactTitle: HOSTILE, publicId: "pub1", reasonLabel: HOSTILE, details: HOSTILE,
  });
  const report = lastSend();
  return { magic, invitation, mention, report };
}

describe("transactional emails", () => {
  beforeEach(() => {
    vi.stubEnv("BETTER_AUTH_URL", "https://artifacts.space");
    vi.mocked(sendEmail).mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("should use the shared layout with an absolute logo URL when any email is sent", async () => {
    const sent = await sendEach();
    for (const { message } of Object.values(sent)) {
      expect(message.html).toContain(LOGO);
      expect(message.html).toContain('class="em-card"');
      expect(message.text).toContain("\n--\n");
    }
  });

  it("should escape user text when an email includes names or titles", async () => {
    const { invitation, mention, report } = await sendEach();
    for (const { message } of [invitation, mention, report]) {
      expect(message.html).not.toContain("<script>");
      expect(message.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    }
  });

  it("should put the action link in the plain text when any email is sent", async () => {
    const { magic, invitation, mention, report } = await sendEach();
    expect(magic.message.text).toContain("https://artifacts.space/api/auth/magic-link/verify?token=t1");
    expect(invitation.message.text).toMatch(/https:\/\/artifacts\.space\/invitations\/inv1#key=[A-Za-z0-9_-]{43}/);
    expect(mention.message.text).toContain("https://artifacts.space/app?artifact=pub1&comment=c1");
    expect(report.message.text).toContain("https://artifacts.space/artifact/pub1");
    expect(report.message.text).toContain("https://artifacts.space/teams/acme");
  });

  it("should keep subjects, links, expiry copy, and idempotency keys when the layout changes", async () => {
    const { magic, invitation, mention, report } = await sendEach();
    expect(magic.message.subject).toBe("Sign in to artifacts.space");
    expect(magic.message.html).toContain('href="https://artifacts.space/api/auth/magic-link/verify?token=t1"');
    expect(magic.message.html).toContain("expires in 10 minutes");
    expect(magic.key).toBe(`magic-link:${sha("t1")}`);
    expect(invitation.message.subject).toBe(`Join ${HOSTILE} on artifacts.space`);
    expect(invitation.message.html).toContain("expires in 7 days");
    expect(invitation.key).toBe(`team-invitation:${sha(`inv1:${EXPIRES.toISOString()}`)}`);
    expect(mention.message.subject).toBe(`${HOSTILE} mentioned you on artifacts.space`);
    expect(mention.key).toBe(`mention:${sha("m1")}`);
    expect(report.message.to).toBe("operator@example.com");
    expect(report.message.subject).toBe(`Report on “${HOSTILE}”`);
    expect(report.key).toBe(`artifact-report:${sha("r1")}`);
  });

  it("should give a resent invitation its own idempotency key, so Sendir sends it again", async () => {
    const first = { invitationId: "inv1", email: "ann@example.com", teamName: "Acme", inviterName: "Dana", expiresAt: EXPIRES };
    await sendTeamInvitationEmail(first);
    const original = lastSend().key;
    await sendTeamInvitationEmail(first);
    expect(lastSend().key, "a retry of the same send keeps its key").toBe(original);
    await sendTeamInvitationEmail({ ...first, expiresAt: new Date("2026-11-19T09:30:00.000Z") });
    expect(lastSend().key, "a resend moves the expiry, so it is a new email").not.toBe(original);
  });

  it("should tell the invited person that the link signs them in as their address and that they can edit", async () => {
    await sendTeamInvitationEmail({ invitationId: "inv1", email: "ann@example.com", teamName: "Acme", inviterName: "Dana", expiresAt: EXPIRES });
    const { message } = lastSend();
    for (const body of [message.html, message.text]) {
      expect(body).toContain("signs you in as ann@example.com and adds you to the team");
      expect(body).toContain("works once, only for this address");
      expect(body).toContain("read and edit the artifacts the team shares");
    }
  });

  it("should send a new link secret each time and save only its hash, after the email went out", async () => {
    storeLinkHash.mockClear();
    const input = { invitationId: "inv1", email: "ann@example.com", teamName: "Acme", inviterName: "Dana", expiresAt: EXPIRES };
    await sendTeamInvitationEmail(input);
    const first = /#key=([A-Za-z0-9_-]{43})/.exec(lastSend().message.text)?.[1] ?? "";
    await sendTeamInvitationEmail(input);
    const second = /#key=([A-Za-z0-9_-]{43})/.exec(lastSend().message.text)?.[1] ?? "";

    expect(first).not.toBe(second);
    expect(storeLinkHash.mock.calls).toEqual([["inv1", sha(first)], ["inv1", sha(second)]]);
    expect(lastSend().message.html, "the link has the secret in its fragment").toContain(`href="https://artifacts.space/invitations/inv1#key=${second}"`);
  });

  it("should keep the earlier link working when the email did not go out", async () => {
    storeLinkHash.mockClear();
    vi.mocked(sendEmail).mockResolvedValueOnce({ data: null, error: { name: "application_error", message: "down", statusCode: 500 } });
    await expect(sendTeamInvitationEmail({ invitationId: "inv1", email: "ann@example.com", teamName: "Acme", inviterName: "Dana", expiresAt: EXPIRES })).rejects.toThrow();
    expect(storeLinkHash).not.toHaveBeenCalled();
  });

  it("should link to the artifact itself and say the mention is in it when the mention is in the document's text", async () => {
    await sendMentionEmail({ mentionId: "m2:1", email: "ann@example.com", authorLabel: HOSTILE, artifactTitle: "Plan", publicId: "pub1" });
    const sent = lastSend();
    expect(sent.message.text).toContain("mentioned you in \"Plan\"");
    expect(sent.message.text).toContain("https://artifacts.space/app?artifact=pub1");
    expect(sent.message.text).not.toContain("comment");
    expect(sent.message.html).not.toContain(HOSTILE);
    expect(sent.key).toBe(`mention:${sha("m2:1")}`);
  });

  it("should render the sign-in heading with a quiet site link when the magic link is sent", async () => {
    const { magic } = await sendEach();
    expect(magic.message.html).toMatch(/<h1[^>]*>Sign in to <a href="https:\/\/artifacts\.space\/"[^>]*text-decoration:none[^>]*>artifacts\.space<\/a><\/h1>/);
  });
});
