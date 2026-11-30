import { describe, expect, it } from "vitest";

import { defaultActor, defaultRoleCapabilities } from "./capability-rules";
import { invitationRowActions, managesInvitations, memberRowControls, resendableRole, type MemberRowInput, type RoleOption } from "./member-row-rules";

const roles: RoleOption[] = [
  { key: "owner", name: "Owner", capabilities: defaultRoleCapabilities.owner },
  { key: "admin", name: "Admin", capabilities: defaultRoleCapabilities.admin },
  { key: "member", name: "Member", capabilities: defaultRoleCapabilities.member },
  { key: "agent", name: "Agent", capabilities: defaultRoleCapabilities.agent },
  { key: "designer", name: "Designer", capabilities: ["themes.manage", "analytics.view"] },
];

function viewer(role: "owner" | "admin" | "member") {
  return { ...defaultActor(role), userId: "viewer", personal: false };
}

const base: MemberRowInput = { viewer: viewer("owner"), member: { userId: "other", roleKey: "member" }, roles, ownerCount: 1 };
const keys = (input: MemberRowInput) => memberRowControls(input).roleOptions.map((role) => role.key);

describe("memberRowControls", () => {
  it("should offer no role change and no Remove for an agent's row, whatever the viewer's role", () => {
    expect(memberRowControls({ ...base, member: { userId: "agent-1", roleKey: "agent", isAgent: true } })).toEqual({ roleOptions: [], canRemove: false });
  });

  it("should offer every role but Agent, current first, when an owner changes a member", () => {
    expect(keys(base)).toEqual(["member", "owner", "admin", "designer"]);
    expect(memberRowControls(base).canRemove).toBe(true);
  });

  it("should never offer Owner when an admin changes a member", () => {
    expect(keys({ ...base, viewer: viewer("admin") })).toEqual(["member", "admin", "designer"]);
  });

  it("should offer nothing when the viewer is a plain member", () => {
    expect(memberRowControls({ ...base, viewer: viewer("member") })).toEqual({ roleOptions: [], canRemove: false });
  });

  it("should offer nothing when the row is the viewer", () => {
    expect(memberRowControls({ ...base, member: { userId: "viewer", roleKey: "owner" }, ownerCount: 3 })).toEqual({ roleOptions: [], canRemove: false });
  });

  it("should never let an admin change or remove an owner", () => {
    expect(memberRowControls({ ...base, viewer: viewer("admin"), member: { userId: "other", roleKey: "owner" }, ownerCount: 2 })).toEqual({ roleOptions: [], canRemove: false });
  });

  it("should keep the last owner an owner", () => {
    expect(memberRowControls({ ...base, member: { userId: "other", roleKey: "owner" }, ownerCount: 1 })).toEqual({ roleOptions: [], canRemove: false });
  });

  it("should let an owner change another owner when the team has two", () => {
    const controls = memberRowControls({ ...base, member: { userId: "other", roleKey: "owner" }, ownerCount: 2 });
    expect(controls.canRemove).toBe(true);
    expect(controls.roleOptions[0]?.key).toBe("owner");
  });

  it("should offer nothing in a personal team", () => {
    expect(memberRowControls({ ...base, viewer: { ...viewer("owner"), personal: true } })).toEqual({ roleOptions: [], canRemove: false });
  });
});

describe("resendableRole", () => {
  it("should resend admin and member invitations and refuse owner ones", () => {
    expect(resendableRole("admin")).toBe("admin");
    expect(resendableRole("member")).toBe("member");
    expect(resendableRole("owner")).toBeNull();
  });
});

describe("managesInvitations", () => {
  it("should let owners and admins of a shared team see its invitations when they hold invite people", () => {
    expect(managesInvitations(viewer("owner"))).toBe(true);
    expect(managesInvitations(viewer("admin"))).toBe(true);
  });

  it("should refuse a plain member, a personal team, and an agent when its role lists invite people", () => {
    expect(managesInvitations(viewer("member"))).toBe(false);
    expect(managesInvitations({ ...viewer("owner"), personal: true })).toBe(false);
    expect(managesInvitations({ roleKey: "agent", kind: "agent", capabilities: ["members.invite"], personal: false })).toBe(false);
  });

  it("should let a person see them when a custom role grants invite people", () => {
    expect(managesInvitations({ roleKey: "recruiter", kind: "person", capabilities: ["members.invite"], personal: false })).toBe(true);
  });
});

describe("invitationRowActions", () => {
  const recruiter = { roleKey: "recruiter", kind: "person" as const, capabilities: ["members.invite" as const], personal: false };

  it("should let an owner resend and cancel when the invitation is to member or admin", () => {
    expect(invitationRowActions(viewer("owner"), "member", roles)).toEqual({ resend: true, cancel: true });
    expect(invitationRowActions(viewer("owner"), "admin", roles)).toEqual({ resend: true, cancel: true });
  });

  it("should only cancel when the invitation is to owner, which the list never resends", () => {
    expect(invitationRowActions(viewer("owner"), "owner", roles)).toEqual({ resend: false, cancel: true });
  });

  it("should only cancel when the invitation's role does more than the viewer's", () => {
    expect(invitationRowActions(recruiter, "member", roles)).toEqual({ resend: false, cancel: true });
  });

  it("should offer nothing when the viewer is a plain member or the team is personal", () => {
    expect(invitationRowActions(viewer("member"), "member", roles)).toEqual({ resend: false, cancel: false });
    expect(invitationRowActions({ ...viewer("owner"), personal: true }, "member", roles)).toEqual({ resend: false, cancel: false });
  });
});
