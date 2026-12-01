import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TeamRoleView } from "@/lib/teams/capabilities";
import { builtInRoleNames, defaultActor, defaultRoleCapabilities, type BuiltInRoleKey, type TeamActor, type TeamCapability } from "@/lib/teams/capability-rules";
import type { TeamMemberActor, TeamMembership } from "@/lib/teams/queries";

/*
 * Team member actions on the server: inviting, canceling, removing, changing
 * roles, and the sharing rule. Every refusal must stop before Better Auth or
 * the role store is reached, so a wrongly granted action fails these tests.
 * The session, the membership lookups, Better Auth, and the store are mocked
 * at their boundaries; the decisions are the real capability rules.
 */

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  membership: vi.fn(),
  members: vi.fn(),
  invitationTeamId: vi.fn(),
  createInvitation: vi.fn(),
  cancelInvitation: vi.fn(),
  removeMember: vi.fn(),
  updateMemberRole: vi.fn(),
  updateOrganization: vi.fn(),
  leaveOrganization: vi.fn(),
  changeMemberRole: vi.fn(),
  openInvitationRole: vi.fn(),
  isEmailInTeam: vi.fn(),
  deleteUnsentInvitation: vi.fn(),
  recordInvitationDelivery: vi.fn(),
  assertCanInvite: vi.fn(),
  assertCanInviteAs: vi.fn(),
  precheckedDuringCreate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({
    api: {
      createInvitation: mocks.createInvitation,
      cancelInvitation: mocks.cancelInvitation,
      removeMember: mocks.removeMember,
      updateMemberRole: mocks.updateMemberRole,
      updateOrganization: mocks.updateOrganization,
      leaveOrganization: mocks.leaveOrganization,
    },
  }),
}));
// The viewer's membership comes with the team's roles, as getTeamAccessById loads them.
vi.mock("@/lib/teams/queries", () => ({
  getTeamAccessById: async (userId: string, teamId: string) => {
    const membership: unknown = await mocks.membership(userId, teamId);
    return membership ? { membership, roles: teamRoles } : null;
  },
  listTeamMemberActors: mocks.members,
  getInvitationTeamId: mocks.invitationTeamId,
}));
vi.mock("@/lib/teams/role-store", () => ({ changeMemberRole: mocks.changeMemberRole }));
vi.mock("@/lib/teams/invitation-queries", () => ({
  // The open invitation, at the role the test sets, sent to the address the inviter typed.
  openInvitation: async (teamId: string, email: string) => {
    const role = (await mocks.openInvitationRole(teamId, email)) as string | null;
    return role === null ? null : { role, email };
  },
  isEmailInTeam: mocks.isEmailInTeam, deleteUnsentInvitation: mocks.deleteUnsentInvitation, recordInvitationDelivery: mocks.recordInvitationDelivery }));
vi.mock("@/lib/teams/invitation-limits", () => ({ assertCanInvite: mocks.assertCanInvite }));
vi.mock("@/lib/teams/guards", () => ({ assertCanInviteAs: mocks.assertCanInviteAs }));

const actions = await import("./actions");

const designerCapabilities: TeamCapability[] = ["themes.manage", "members.roles", "members.remove", "members.invite", "analytics.view"];

function builtIn(key: BuiltInRoleKey): TeamRoleView {
  return { id: `role-${key}`, key, name: builtInRoleNames[key], builtIn: true, capabilities: [...defaultRoleCapabilities[key]] };
}

const teamRoles = new Map<string, TeamRoleView>([
  ...(["owner", "admin", "member", "agent"] as const).map((key): [string, TeamRoleView] => [key, builtIn(key)]),
  ["designer", { id: "role-designer", key: "designer", name: "Designer", builtIn: false, capabilities: designerCapabilities }],
]);

/** The viewer's membership with a built-in role, or a custom one by key. */
function viewer(roleKey: string, overrides: Partial<TeamMembership> = {}): TeamMembership {
  const role = teamRoles.get(roleKey);
  const betterAuthRole = roleKey === "owner" || roleKey === "admin" ? roleKey : "member";
  return { id: "team-1", slug: "acme", name: "Acme", personal: false, teamSharingNeedsApproval: true, createdBy: "viewer-1", role: betterAuthRole, memberId: "m-viewer", userId: "viewer-1", roleKey, roleName: role?.name ?? roleKey, kind: "person", capabilities: role?.capabilities ?? [], iconUrl: null, ...overrides };
}

function member(memberId: string, actor: TeamActor, extra: Partial<TeamMemberActor> = {}): TeamMemberActor {
  const storedRole = actor.roleKey === "owner" || actor.roleKey === "admin" ? actor.roleKey : "member";
  return { userId: `user-${memberId}`, name: `Person ${memberId}`, memberId, isAgent: actor.kind === "agent", storedRole, actor, ...extra };
}

/** The team: the viewer, a second owner, an admin, a member, a designer, and an agent. */
function teamWith(viewerRole: TeamActor) {
  return [
    member("m-viewer", viewerRole, { userId: "viewer-1" }),
    member("m-owner", defaultActor("owner")),
    member("m-admin", defaultActor("admin")),
    member("m-member", defaultActor("member")),
    member("m-designer", { roleKey: "designer", kind: "person", capabilities: designerCapabilities }),
    member("m-agent", defaultActor("agent")),
  ];
}

function signInAs(membership: TeamMembership) {
  mocks.membership.mockResolvedValue(membership);
  mocks.members.mockResolvedValue(teamWith(membership));
}

const writes = [mocks.createInvitation, mocks.cancelInvitation, mocks.removeMember, mocks.updateMemberRole, mocks.updateOrganization, mocks.leaveOrganization, mocks.changeMemberRole];

function expectNothingWritten() {
  for (const write of writes) expect(write).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "viewer-1" } });
  for (const write of writes) write.mockResolvedValue(undefined);
  mocks.invitationTeamId.mockResolvedValue("team-1");
  mocks.openInvitationRole.mockResolvedValue(null);
  mocks.isEmailInTeam.mockResolvedValue(false);
  mocks.deleteUnsentInvitation.mockResolvedValue(undefined);
  mocks.recordInvitationDelivery.mockResolvedValue(undefined);
  // Better Auth answers with the invitation it created or sent again.
  mocks.createInvitation.mockResolvedValue({ id: "invite-new" });
  mocks.assertCanInvite.mockResolvedValue(undefined);
  mocks.assertCanInviteAs.mockResolvedValue(undefined);
});

describe("refusals for every member action", () => {
  const calls = {
    invite: () => actions.inviteMemberAction("team-1", { email: "new@example.com", role: "member" }),
    cancel: () => actions.cancelInvitationAction("team-1", "invite-1"),
    remove: () => actions.removeMemberAction("team-1", "m-member"),
    role: () => actions.updateMemberRoleAction("team-1", "m-member", "designer"),
    sharingRule: () => actions.updateSharingRuleAction("team-1", false),
  };

  it.each(Object.entries(calls))("should refuse %s when the viewer is a plain member", async (_name, call) => {
    signInAs(viewer("member"));
    await expect(call()).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it.each(Object.entries(calls))("should refuse %s when an agent's token holds an owner's membership", async (_name, call) => {
    signInAs(viewer("owner", { kind: "agent" }));
    await expect(call()).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it.each(Object.entries(calls))("should refuse %s in a personal team", async (_name, call) => {
    signInAs(viewer("owner", { personal: true }));
    await expect(call()).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it.each(Object.entries(calls))("should refuse %s when the viewer is not in the team", async (_name, call) => {
    mocks.membership.mockResolvedValue(null);
    await expect(call()).resolves.toEqual({ success: false, error: "Team not found." });
    expectNothingWritten();
  });
});

describe("inviteMemberAction", () => {
  it("should refuse a custom role that may invite when the invitation would be for an Admin", async () => {
    signInAs(viewer("designer"));
    await expect(actions.inviteMemberAction("team-1", { email: "new@example.com", role: "admin" })).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should let a custom role that may invite invite a Member", async () => {
    signInAs(viewer("designer"));
    await expect(actions.inviteMemberAction("team-1", { email: "New@Example.com", role: "member" })).resolves.toEqual({ success: true, data: { email: "new@example.com", resent: false, delivered: true } });
    expect(mocks.createInvitation).toHaveBeenCalledWith(expect.objectContaining({ body: { email: "new@example.com", role: "member", organizationId: "team-1", resend: false } }));
  });

  it("should check the invitation limits itself when it sends an open invitation again", async () => {
    signInAs(viewer("admin"));
    mocks.openInvitationRole.mockResolvedValue("member");
    await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" })).resolves.toEqual({ success: true, data: { email: "ann@example.com", resent: true, delivered: true } });
    expect(mocks.recordInvitationDelivery).toHaveBeenCalledWith("invite-new", true);
    expect(mocks.assertCanInvite).toHaveBeenCalledWith("viewer-1", "team-1");
    expect(mocks.createInvitation.mock.calls[0]?.[0]).toMatchObject({ body: { resend: true } });
  });

  it("should refuse to send again when the invitation limits are used up", async () => {
    signInAs(viewer("admin"));
    mocks.openInvitationRole.mockResolvedValue("member");
    mocks.assertCanInvite.mockRejectedValue(new APIError("TOO_MANY_REQUESTS", { message: "You have sent a lot of invitations in the last hour." }));
    await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" })).resolves.toEqual({ success: false, error: "You have sent a lot of invitations in the last hour." });
    expectNothingWritten();
  });

  it("should replace the open invitation, not resend it, when the role changes", async () => {
    signInAs(viewer("owner"));
    mocks.openInvitationRole.mockResolvedValue("member");
    await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "admin" })).resolves.toMatchObject({ success: true, data: { resent: false } });
    expect(mocks.assertCanInviteAs).toHaveBeenCalledWith("viewer-1", "team-1", "admin");
    expect(mocks.assertCanInvite).toHaveBeenCalledTimes(1);
    expect(mocks.createInvitation.mock.calls[0]?.[0]).toMatchObject({ body: { role: "admin", resend: false } });
  });

  it("should never reach Better Auth, which would cancel the open invitation, when a role change is refused", async () => {
    signInAs(viewer("owner"));
    mocks.openInvitationRole.mockResolvedValue("member");
    mocks.assertCanInvite.mockRejectedValue(new APIError("TOO_MANY_REQUESTS", { message: "This team has sent a lot of invitations today." }));
    await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "admin" })).resolves.toEqual({ success: false, error: "This team has sent a lot of invitations today." });
    expectNothingWritten();

    mocks.assertCanInvite.mockResolvedValue(undefined);
    mocks.assertCanInviteAs.mockRejectedValue(new APIError("BAD_REQUEST", { message: "You cannot invite someone to a role that can do more than yours." }));
    await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "admin" })).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should mark the Better Auth call as already checked, for this inviter and team only", async () => {
    signInAs(viewer("admin"));
    const { wasPrechecked } = await import("@/lib/teams/invite-precheck");
    mocks.createInvitation.mockImplementation(() => {
      mocks.precheckedDuringCreate(wasPrechecked("viewer-1", "team-1"), wasPrechecked("someone-else", "team-1"), wasPrechecked("viewer-1", "team-2"));
      return Promise.resolve(undefined);
    });
    await actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" });
    expect(mocks.precheckedDuringCreate).toHaveBeenCalledWith(true, false, false);
    expect(wasPrechecked("viewer-1", "team-1"), "the marker ends with the call").toBe(false);
  });

  it("should say the person is already in the team without counting an invitation", async () => {
    signInAs(viewer("owner"));
    mocks.isEmailInTeam.mockResolvedValue(true);
    await expect(actions.inviteMemberAction("team-1", { email: "Ann@example.com", role: "member" })).resolves.toEqual({ success: false, error: "ann@example.com is already in this team." });
    expect(mocks.assertCanInvite).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("should name the address when the person is already in the team", async () => {
    signInAs(viewer("owner"));
    mocks.createInvitation.mockRejectedValue(APIError.from("BAD_REQUEST", { code: "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", message: "User is already a member of this organization" }));
    await expect(actions.inviteMemberAction("team-1", { email: "Ann@example.com", role: "member" })).resolves.toEqual({ success: false, error: "ann@example.com is already in this team." });
  });

  describe("when the invitation email is refused", () => {
    /** Better Auth creates the row and swallows the refused email; the teams plugin notes the refusal. */
    async function refuseTheEmail(refusal: unknown) {
      const { noteInvitationSendRefusal } = await import("@/lib/teams/invitation-send-refusal");
      mocks.createInvitation.mockImplementation(() => {
        noteInvitationSendRefusal(refusal);
        return Promise.resolve({ id: "invite-new" });
      });
    }

    const undeliverable = () => new APIError("UNPROCESSABLE_ENTITY", { code: "EMAIL_UNDELIVERABLE", message: "We can't send email to this address. Check it for a typo." });

    it("should name the address to check and delete the new invitation when the address cannot receive mail", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(undeliverable());
      await expect(actions.inviteMemberAction("team-1", { email: "Ann@Exmaple.com", role: "member" })).resolves.toEqual({ success: false, error: "We can't send email to ann@exmaple.com. Check it for a typo." });
      expect(mocks.deleteUnsentInvitation).toHaveBeenCalledWith("invite-new");
    });

    it("should delete the replacement when the role changed and its email is refused", async () => {
      signInAs(viewer("owner"));
      mocks.openInvitationRole.mockResolvedValue("member");
      await refuseTheEmail(undeliverable());
      await expect(actions.inviteMemberAction("team-1", { email: "ann@exmaple.com", role: "admin" })).resolves.toMatchObject({ success: false });
      expect(mocks.deleteUnsentInvitation).toHaveBeenCalledWith("invite-new");
    });

    it("should keep the open invitation when a resend is refused", async () => {
      signInAs(viewer("owner"));
      mocks.openInvitationRole.mockResolvedValue("member");
      await refuseTheEmail(undeliverable());
      await expect(actions.inviteMemberAction("team-1", { email: "ann@exmaple.com", role: "member" })).resolves.toEqual({ success: false, error: "We can't send email to ann@exmaple.com. Check it for a typo." });
      expect(mocks.deleteUnsentInvitation).not.toHaveBeenCalled();
    });

    it("should show the budget message and delete the new invitation when the daily email budget is used up", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(new APIError("TOO_MANY_REQUESTS", { code: "INVITATION_EMAIL_BUDGET", message: "Invitations are paused for today." }));
      await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" })).resolves.toEqual({ success: false, error: "Invitations are paused for today." });
      expect(mocks.deleteUnsentInvitation).toHaveBeenCalledWith("invite-new");
    });

    it("should keep the invitation, mark it not delivered, and say so when the send failed for a reason the inviter cannot fix", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(new Error("Sendir could not send the invitation: unavailable (503)"));
      await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" })).resolves.toEqual({ success: true, data: { email: "ann@example.com", resent: false, delivered: false } });
      expect(mocks.recordInvitationDelivery).toHaveBeenCalledWith("invite-new", false);
      expect(mocks.deleteUnsentInvitation).not.toHaveBeenCalled();
    });

    it("should still report the invitation when marking its delivery fails", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(new APIError("FORBIDDEN", { code: "SOMETHING_ELSE", message: "An internal refusal." }));
      mocks.recordInvitationDelivery.mockRejectedValue(new Error("connection lost"));
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(actions.inviteMemberAction("team-1", { email: "ann@example.com", role: "member" })).resolves.toMatchObject({ success: true, data: { delivered: false } });
      expect(JSON.stringify(log.mock.calls)).not.toContain("ann@");
      log.mockRestore();
    });

    it("should not mark a refused new invitation, which is deleted instead", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(undeliverable());
      await actions.inviteMemberAction("team-1", { email: "ann@exmaple.com", role: "member" });
      expect(mocks.recordInvitationDelivery).not.toHaveBeenCalled();
    });

    it("should still report the refusal when deleting the unsent invitation fails", async () => {
      signInAs(viewer("owner"));
      await refuseTheEmail(undeliverable());
      mocks.deleteUnsentInvitation.mockRejectedValue(new Error("connection lost"));
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(actions.inviteMemberAction("team-1", { email: "ann@exmaple.com", role: "member" })).resolves.toEqual({ success: false, error: "We can't send email to ann@exmaple.com. Check it for a typo." });
      expect(JSON.stringify(log.mock.calls)).not.toContain("exmaple");
      log.mockRestore();
    });
  });

  it("should refuse an invitation as Owner, whatever the viewer's role", async () => {
    signInAs(viewer("owner"));
    // @ts-expect-error -- "owner" is not an assignable role; the server must reject it at run time too.
    await expect(actions.inviteMemberAction("team-1", { email: "new@example.com", role: "owner" })).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });
});

describe("removeMemberAction", () => {
  it("should refuse an admin removing an owner", async () => {
    signInAs(viewer("admin"));
    await expect(actions.removeMemberAction("team-1", "m-owner")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse a custom role that may remove people when the target is an Admin", async () => {
    signInAs(viewer("designer"));
    await expect(actions.removeMemberAction("team-1", "m-admin")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse removing an agent from the member list", async () => {
    signInAs(viewer("owner"));
    await expect(actions.removeMemberAction("team-1", "m-agent")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse removing someone who is not in the team", async () => {
    signInAs(viewer("owner"));
    await expect(actions.removeMemberAction("team-1", "m-stranger")).resolves.toEqual({ success: false, error: "Member not found." });
    expectNothingWritten();
  });

  it("should let an admin remove a member", async () => {
    signInAs(viewer("admin"));
    await expect(actions.removeMemberAction("team-1", "m-member")).resolves.toEqual({ success: true, data: null });
    expect(mocks.removeMember).toHaveBeenCalledWith(expect.objectContaining({ body: { memberIdOrEmail: "m-member", organizationId: "team-1" } }));
  });
});

describe("updateMemberRoleAction", () => {
  it("should refuse an admin making someone an owner", async () => {
    signInAs(viewer("admin"));
    await expect(actions.updateMemberRoleAction("team-1", "m-member", "owner")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse a custom role that may change roles when the new role does more than it", async () => {
    signInAs(viewer("designer"));
    await expect(actions.updateMemberRoleAction("team-1", "m-member", "admin")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse a custom role demoting someone who does more than it", async () => {
    signInAs(viewer("designer"));
    await expect(actions.updateMemberRoleAction("team-1", "m-admin", "member")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse changing an agent's role", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-agent", "admin")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse giving a person the Agent role", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-member", "agent")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse the viewer changing their own role", async () => {
    signInAs(viewer("admin"));
    await expect(actions.updateMemberRoleAction("team-1", "m-viewer", "member")).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should refuse a role that does not exist in the team", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-member", "superuser")).resolves.toEqual({ success: false, error: "That role does not exist in this team." });
    expectNothingWritten();
  });

  it("should store a custom role as Member plus the assignment and its audit row, in one store call", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-member", "designer")).resolves.toEqual({ success: true, data: null });
    expect(mocks.updateMemberRole).not.toHaveBeenCalled();
    expect(mocks.changeMemberRole).toHaveBeenCalledTimes(1);
    expect(mocks.changeMemberRole).toHaveBeenCalledWith({
      teamId: "team-1",
      memberId: "m-member",
      storedRole: "member",
      roleId: "role-designer",
      audit: { actorId: "viewer-1", action: "member_role_changed", subject: "Person m-member", before: { role: "Member" }, after: { role: "Designer" } },
    });
  });

  it("should store and log nothing when the person already has that role", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-designer", "designer")).resolves.toEqual({ success: true, data: null });
    expectNothingWritten();
  });

  it("should store a built-in role and clear any custom assignment in the same store call", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateMemberRoleAction("team-1", "m-designer", "admin")).resolves.toEqual({ success: true, data: null });
    expect(mocks.changeMemberRole).toHaveBeenCalledWith(expect.objectContaining({ memberId: "m-designer", storedRole: "admin", roleId: null }));
  });

  it("should report a failure and make no other write when the role change cannot be stored", async () => {
    signInAs(viewer("owner"));
    mocks.changeMemberRole.mockRejectedValue(new Error("connection lost"));
    await expect(actions.updateMemberRoleAction("team-1", "m-admin", "designer")).resolves.toEqual({ success: false, error: "The role could not be changed. Please try again." });
    expect(mocks.changeMemberRole).toHaveBeenCalledTimes(1);
    for (const write of writes.filter((item) => item !== mocks.changeMemberRole)) expect(write).not.toHaveBeenCalled();
  });
});

describe("leaveTeamAction", () => {
  it("should refuse the last owner leaving", async () => {
    mocks.membership.mockResolvedValue(viewer("owner"));
    mocks.members.mockResolvedValue([member("m-viewer", defaultActor("owner"), { userId: "viewer-1" }), member("m-admin", defaultActor("admin"))]);
    await expect(actions.leaveTeamAction("team-1")).resolves.toMatchObject({ success: false, error: expect.stringMatching(/at least one owner/) as unknown });
    expectNothingWritten();
  });

  it("should let an owner leave when another owner stays", async () => {
    signInAs(viewer("owner"));
    await expect(actions.leaveTeamAction("team-1")).resolves.toEqual({ success: true, data: null });
    expect(mocks.leaveOrganization).toHaveBeenCalledWith(expect.objectContaining({ body: { organizationId: "team-1" } }));
  });

  it("should let a member leave", async () => {
    signInAs(viewer("member"));
    await expect(actions.leaveTeamAction("team-1")).resolves.toEqual({ success: true, data: null });
  });
});

describe("updateSharingRuleAction", () => {
  it("should refuse an admin, who does not hold the sharing rule by default", async () => {
    signInAs(viewer("admin"));
    await expect(actions.updateSharingRuleAction("team-1", false)).resolves.toMatchObject({ success: false });
    expectNothingWritten();
  });

  it("should let an owner change the sharing rule", async () => {
    signInAs(viewer("owner"));
    await expect(actions.updateSharingRuleAction("team-1", false)).resolves.toEqual({ success: true, data: null });
    expect(mocks.updateOrganization).toHaveBeenCalledWith(expect.objectContaining({ body: { organizationId: "team-1", data: { teamSharingNeedsApproval: false } } }));
  });
});

describe("cancelInvitationAction", () => {
  it("should refuse an invitation from another team even when the viewer may invite here", async () => {
    signInAs(viewer("owner"));
    mocks.invitationTeamId.mockResolvedValue("team-2");
    await expect(actions.cancelInvitationAction("team-1", "invite-1")).resolves.toEqual({ success: false, error: "That invitation is not in this team." });
    expectNothingWritten();
  });

  it("should cancel an invitation of the viewer's team", async () => {
    signInAs(viewer("admin"));
    await expect(actions.cancelInvitationAction("team-1", "invite-1")).resolves.toEqual({ success: true, data: null });
    expect(mocks.cancelInvitation).toHaveBeenCalledTimes(1);
    expect(mocks.cancelInvitation.mock.calls[0]?.[0]).toMatchObject({ body: { invitationId: "invite-1" } });
  });
});
