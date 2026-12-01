import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Join and Decline for a signed-in person. Before Better Auth runs, the
 * invitation may be readdressed to the account's own spelling of the same
 * inbox (addressInvitationTo), and only for an account whose address is
 * confirmed: the emailed link signs in as the stored address, so an
 * unconfirmed account at another Gmail spelling must never move it. The
 * session, the queries, and Better Auth are mocked at their boundaries.
 */

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  invitationFor: vi.fn(),
  addressInvitationTo: vi.fn(),
  acceptInvitation: vi.fn(),
  rejectInvitation: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); }, unstable_rethrow: () => undefined }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/teams/queries", () => ({ getInvitationForEmail: mocks.invitationFor }));
vi.mock("@/lib/teams/invitation-queries", () => ({ addressInvitationTo: mocks.addressInvitationTo }));
vi.mock("@/lib/auth/server", () => ({ getAuth: () => ({ api: { acceptInvitation: mocks.acceptInvitation, rejectInvitation: mocks.rejectInvitation } }) }));

const { acceptInvitationAction, declineInvitationAction } = await import("./actions");

const signedInAs = (email: string, emailVerified: boolean) => ({ user: { id: "u-kim", email, emailVerified }, session: { token: "t" } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.invitationFor.mockResolvedValue({ id: "inv-1", teamSlug: "northwind" });
  mocks.acceptInvitation.mockResolvedValue({});
  mocks.rejectInvitation.mockResolvedValue({});
});

describe("acceptInvitationAction and declineInvitationAction", () => {
  it("should readdress the invitation to the account before Better Auth runs when the account's address is confirmed", async () => {
    mocks.session.mockResolvedValue(signedInAs("kimsmith@gmail.com", true));

    expect(await acceptInvitationAction("inv-1")).toEqual({ success: true, data: { slug: "northwind" } });
    await declineInvitationAction("inv-1");

    expect(mocks.addressInvitationTo).toHaveBeenNthCalledWith(1, "inv-1", "u-kim");
    expect(mocks.addressInvitationTo).toHaveBeenNthCalledWith(2, "inv-1", "u-kim");
    expect(mocks.addressInvitationTo.mock.invocationCallOrder[0]).toBeLessThan(mocks.acceptInvitation.mock.invocationCallOrder[0] ?? 0);
  });

  it("should never readdress the invitation when the account's address is not confirmed, on accept or decline", async () => {
    mocks.session.mockResolvedValue(signedInAs("kimsmith@gmail.com", false));
    mocks.acceptInvitation.mockRejectedValue(new Error("not confirmed"));

    await acceptInvitationAction("inv-1");
    await declineInvitationAction("inv-1");

    expect(mocks.addressInvitationTo).not.toHaveBeenCalled();
  });

  it("should change nothing when the invitation is not addressed to the account's inbox", async () => {
    mocks.session.mockResolvedValue(signedInAs("someone@example.com", true));
    mocks.invitationFor.mockResolvedValue(null);

    expect(await acceptInvitationAction("inv-1")).toEqual({ success: false, error: "This invitation is no longer open." });
    expect(mocks.addressInvitationTo).not.toHaveBeenCalled();
    expect(mocks.acceptInvitation).not.toHaveBeenCalled();
  });
});
