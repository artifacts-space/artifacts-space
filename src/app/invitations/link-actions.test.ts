import { beforeEach, describe, expect, it, vi } from "vitest";

import { hashInvitationLinkToken, newInvitationLinkToken } from "@/lib/teams/invitation-link-token";
import type { LinkedInvitation } from "@/lib/teams/invitation-link-queries";

/*
 * The invitation link's server actions. Every refusal must stop before the
 * link is used up, before any session ends, and before anyone is signed in
 * or joined, so a link that wrongly opens something fails these tests: a
 * link used twice, a secret for another invitation, an expired or closed
 * invitation, and someone signed in as another address who did not choose
 * to switch. The session, the queries, the limits, and Better Auth are
 * mocked at their boundaries; the decisions are the real rules.
 */

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  find: vi.fn(),
  consume: vi.fn(),
  passwordAccount: vi.fn(),
  isInTeam: vi.fn(),
  signIn: vi.fn(),
  deleteSession: vi.fn(),
  acceptInvitation: vi.fn(),
  rateLimit: vi.fn(),
  addressInvitationTo: vi.fn(),
  release: vi.fn(),
}));

const requestHeaders = new Headers({ cookie: "better-auth.session_token=viewer", origin: "https://artifacts.space" });
const invitedHeaders = new Headers({ cookie: "better-auth.session_token=invited" });

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(requestHeaders) }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/abuse/rate-limit", () => ({ enforceRateLimit: mocks.rateLimit }));
vi.mock("@/lib/abuse/network-key", () => ({ networkPrefixKey: () => "network" }));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ api: { acceptInvitation: mocks.acceptInvitation }, $context: Promise.resolve({ internalAdapter: { deleteSession: mocks.deleteSession } }) }),
}));
vi.mock("@/lib/auth/invitation-sign-in", () => ({ signInAsProvenAddress: (_api: unknown, email: string, headers: Headers) => mocks.signIn(email, headers) as unknown }));
vi.mock("@/lib/teams/invitation-queries", () => ({ isInTeam: mocks.isInTeam, addressInvitationTo: mocks.addressInvitationTo }));
vi.mock("@/lib/teams/invitation-link-queries", () => ({
  findInvitationByLink: mocks.find,
  consumeInvitationLink: mocks.consume,
  addressSignsInWithPassword: mocks.passwordAccount,
  releaseInvitationLink: mocks.release,
}));

const { joinWithInvitationLinkAction, previewInvitationLinkAction } = await import("./link-actions");

const token = newInvitationLinkToken();
const invitation: LinkedInvitation = {
  id: "inv-1",
  email: "ann@example.com",
  status: "pending",
  expiresAt: new Date(Date.now() + 86_400_000),
  role: "member",
  teamId: "team-1",
  teamName: "Northwind",
  teamSlug: "northwind",
  inviterId: "u-dana",
  inviterName: "Dana",
  linkUsed: false,
};

const signedInAs = (email: string, emailVerified = true) => ({ user: { id: `u-${email}`, email, emailVerified }, session: { token: "viewer-token" } });

/** The link's secret matches this invitation only. */
function linkOpens(found: LinkedInvitation | null) {
  mocks.find.mockImplementation((id: string, hash: string) => Promise.resolve(id === "inv-1" && hash === hashInvitationLinkToken(token) ? found : null));
}

function expectNothingHappened() {
  expect(mocks.consume).not.toHaveBeenCalled();
  expect(mocks.deleteSession).not.toHaveBeenCalled();
  expect(mocks.signIn).not.toHaveBeenCalled();
  expect(mocks.acceptInvitation).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(null);
  mocks.isInTeam.mockResolvedValue(false);
  mocks.passwordAccount.mockResolvedValue(false);
  mocks.consume.mockResolvedValue("ann@example.com");
  mocks.signIn.mockResolvedValue({ headers: invitedHeaders, userId: "u-ann", email: "ann@example.com" });
  mocks.acceptInvitation.mockResolvedValue({});
  mocks.rateLimit.mockResolvedValue(undefined);
  linkOpens(invitation);
});

describe("joinWithInvitationLinkAction", () => {
  it("should sign in as the invited address and join with that session when signed out", async () => {
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result).toEqual({ success: true, data: { slug: "northwind" } });
    expect(mocks.consume).toHaveBeenCalledWith("inv-1", hashInvitationLinkToken(token), expect.any(Date));
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.release, "a join keeps the link used").not.toHaveBeenCalled();
    expect(mocks.signIn).toHaveBeenCalledWith("ann@example.com", requestHeaders);
    expect(mocks.acceptInvitation).toHaveBeenCalledWith({ body: { invitationId: "inv-1" }, headers: invitedHeaders });
  });

  it("should sign in as the address the link was sent to, read from the database, never one from the request", async () => {
    mocks.consume.mockResolvedValue("ann@example.com");
    await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false, email: "mallory@example.com" } as never);

    expect(mocks.signIn).toHaveBeenCalledWith("ann@example.com", expect.any(Headers));
  });

  it("should refuse, using nothing up, when the link was already used", async () => {
    mocks.consume.mockResolvedValue(null);
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
  });

  it("should refuse a link marked used before it tries to use it", async () => {
    linkOpens({ ...invitation, linkUsed: true });
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expectNothingHappened();
  });

  it("should refuse a secret that belongs to another invitation", async () => {
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-2", token, switchAccount: false });

    expect(result).toEqual({ success: false, error: "This link no longer works. Sign in to see your invitations." });
    expectNothingHappened();
  });

  it("should refuse a made-up secret or one of the wrong shape", async () => {
    expect((await joinWithInvitationLinkAction({ invitationId: "inv-1", token: newInvitationLinkToken(), switchAccount: false })).success).toBe(false);
    expect((await joinWithInvitationLinkAction({ invitationId: "inv-1", token: "short", switchAccount: false })).success).toBe(false);
    expectNothingHappened();
  });

  it("should refuse when the invitation expired, was canceled, or was used", async () => {
    for (const closed of [{ expiresAt: new Date(Date.now() - 1000) }, { status: "canceled" }, { status: "accepted" }]) {
      linkOpens({ ...invitation, ...closed });
      expect((await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false })).success).toBe(false);
    }
    expectNothingHappened();
  });

  it("should change nothing when signed in as another address and the person did not choose to switch", async () => {
    mocks.session.mockResolvedValue(signedInAs("bob@example.com"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result).toEqual({ success: false, error: "This invitation is for another email address. Choose to switch accounts to join." });
    expectNothingHappened();
  });

  it("should sign in as the invited address, then end the other session, and join, when the person chose to switch", async () => {
    mocks.session.mockResolvedValue(signedInAs("bob@example.com"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: true });

    expect(result.success).toBe(true);
    expect(mocks.signIn).toHaveBeenCalledWith("ann@example.com", requestHeaders);
    expect(mocks.deleteSession).toHaveBeenCalledWith("viewer-token");
    expect(mocks.signIn.mock.invocationCallOrder[0]).toBeLessThan(mocks.deleteSession.mock.invocationCallOrder[0] ?? 0);
    expect(mocks.acceptInvitation).toHaveBeenCalledWith({ body: { invitationId: "inv-1" }, headers: invitedHeaders });
    expect(mocks.acceptInvitation.mock.calls[0]?.[0]).not.toMatchObject({ headers: requestHeaders });
  });

  it("should join with the current session and still use the link up when already signed in as the confirmed address", async () => {
    mocks.session.mockResolvedValue(signedInAs("ANN@example.com"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(true);
    expect(mocks.consume).toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.acceptInvitation).toHaveBeenCalledWith({ body: { invitationId: "inv-1" }, headers: requestHeaders });
  });

  it("should sign in again to confirm the address when signed in as the invited address unconfirmed", async () => {
    mocks.session.mockResolvedValue(signedInAs("ann@example.com", false));
    await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(mocks.deleteSession).toHaveBeenCalledWith("viewer-token");
    expect(mocks.acceptInvitation).toHaveBeenCalledWith({ body: { invitationId: "inv-1" }, headers: invitedHeaders });
  });

  it("should keep the other account signed in and give the link back when the switch could not sign in", async () => {
    mocks.session.mockResolvedValue(signedInAs("bob@example.com"));
    mocks.signIn.mockResolvedValue(null);
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: true });

    expect(result.success).toBe(false);
    expect(mocks.deleteSession).not.toHaveBeenCalled();
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledWith("inv-1", hashInvitationLinkToken(token));
  });

  it("should give the link back when Better Auth refuses the accept, so the same email can try again", async () => {
    mocks.acceptInvitation.mockRejectedValue(Object.assign(new Error("full"), { body: { code: "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED" } }));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expect(mocks.release).toHaveBeenCalledWith("inv-1", hashInvitationLinkToken(token));
  });

  it("should refuse, using nothing up, when the invited address signs in with a password", async () => {
    mocks.passwordAccount.mockResolvedValue(true);
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expectNothingHappened();
  });

  it("should join as a confirmed account at another Gmail spelling of the invited inbox, addressing the invitation to it first", async () => {
    linkOpens({ ...invitation, email: "ann.smith@gmail.com" });
    mocks.session.mockResolvedValue(signedInAs("annsmith+work@googlemail.com"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(true);
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.addressInvitationTo).toHaveBeenCalledWith("inv-1", "u-annsmith+work@googlemail.com");
    expect(mocks.addressInvitationTo.mock.invocationCallOrder[0]).toBeLessThan(mocks.acceptInvitation.mock.invocationCallOrder[0] ?? 0);
  });

  it("should treat a dotted address at any other domain as another person", async () => {
    linkOpens({ ...invitation, email: "a.b@company.com" });
    for (const other of ["ab@company.com", "a.b+x@company.com"]) {
      mocks.session.mockResolvedValue(signedInAs(other));
      const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });
      expect(result).toEqual({ success: false, error: "This invitation is for another email address. Choose to switch accounts to join." });
    }
    expectNothingHappened();
    expect(mocks.addressInvitationTo).not.toHaveBeenCalled();
  });

  it("should address the invitation to the account the link signed in to before it joins", async () => {
    await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(mocks.addressInvitationTo).toHaveBeenCalledWith("inv-1", "u-ann");
  });

  it("should ask for a choice, changing nothing, when signed in to an unconfirmed account at another Gmail spelling of the invited inbox", async () => {
    linkOpens({ ...invitation, email: "ann.smith@gmail.com" });
    mocks.session.mockResolvedValue(signedInAs("annsmith@gmail.com", false));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result).toEqual({ success: false, error: "This invitation is for another email address. Choose to switch accounts to join." });
    expectNothingHappened();
    expect(mocks.addressInvitationTo).not.toHaveBeenCalled();
  });

  it("should land in the team and keep the link used when the account the link signed in to is already in it", async () => {
    mocks.isInTeam.mockImplementation((userId: string, teamId: string) => Promise.resolve(userId === "u-ann" && teamId === "team-1"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result).toEqual({ success: true, data: { slug: "northwind" } });
    expect(mocks.acceptInvitation, "Better Auth would refuse a second membership").not.toHaveBeenCalled();
    expect(mocks.addressInvitationTo).not.toHaveBeenCalled();
    expect(mocks.release, "the link stays used").not.toHaveBeenCalled();
  });

  it("should not join when no session could be made", async () => {
    mocks.signIn.mockResolvedValue(null);
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalled();
  });

  it("should count a try against the invitation only when the secret opened it", async () => {
    await joinWithInvitationLinkAction({ invitationId: "inv-1", token: newInvitationLinkToken(), switchAccount: false });
    expect(mocks.rateLimit).not.toHaveBeenCalledWith("invitationLinkByInvitation", expect.anything());

    await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });
    expect(mocks.rateLimit).toHaveBeenCalledWith("invitationLinkByInvitation", "inv-1");
  });

  it("should do nothing when the invitation's link is over its limit", async () => {
    mocks.rateLimit.mockImplementation((name: string) => name === "invitationLinkByInvitation" ? Promise.reject(new Error("limited")) : Promise.resolve());
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expectNothingHappened();
  });

  it("should do nothing when the network is over its limit", async () => {
    mocks.rateLimit.mockRejectedValue(new Error("limited"));
    const result = await joinWithInvitationLinkAction({ invitationId: "inv-1", token, switchAccount: false });

    expect(result.success).toBe(false);
    expect(mocks.find).not.toHaveBeenCalled();
    expectNothingHappened();
  });
});

describe("previewInvitationLinkAction", () => {
  it("should show the team to whoever holds the link and use nothing up", async () => {
    const result = await previewInvitationLinkAction({ invitationId: "inv-1", token });

    expect(result).toEqual({ success: true, data: { state: "join", invitedEmail: "ann@example.com", viewerEmail: null, team: { teamName: "Northwind", teamSlug: "northwind", inviterId: "u-dana", inviterName: "Dana", role: "member" } } });
    expectNothingHappened();
  });

  it("should show nothing about the team when the secret opens nothing", async () => {
    const result = await previewInvitationLinkAction({ invitationId: "inv-1", token: newInvitationLinkToken() });

    expect(result).toEqual({ success: true, data: { state: "dead", invitedEmail: null, viewerEmail: null, team: null } });
  });

  it("should offer the choice, using nothing up, when signed in as another address", async () => {
    mocks.session.mockResolvedValue(signedInAs("bob@example.com"));
    const result = await previewInvitationLinkAction({ invitationId: "inv-1", token });

    expect(result).toMatchObject({ success: true, data: { state: "switch", invitedEmail: "ann@example.com", viewerEmail: "bob@example.com" } });
    expectNothingHappened();
  });
});
