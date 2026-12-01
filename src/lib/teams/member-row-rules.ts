import { can, type TeamActor } from "./capability-rules";
import { assignRoleProblem, inviteProblem, removeMemberProblem, type RoleGrant } from "./role-admin-rules";
import { assignableRoles, type AssignableRole, type TeamRole } from "./roles";

/**
 * Pure rules for the Members table: which roles the viewer may pick for each
 * person, and whether they may remove them. They ask the same rules the
 * server actions ask (role-admin-rules.ts); the server checks again.
 * Client-safe.
 */

/** A team role the table can offer. */
export interface RoleOption extends RoleGrant {
  name: string;
}

/** The viewer and one person row, as the Members table sees them. */
export interface MemberRowInput {
  viewer: TeamActor & { userId: string; personal: boolean };
  /** The row's member. Agent rows set `isAgent`, and get no role controls (agents keep the Agent role). */
  member: { userId: string; roleKey: string; isAgent?: boolean };
  /** Every role in the team, built-in and custom. */
  roles: readonly RoleOption[];
  /** How many owners the team has. */
  ownerCount: number;
}

/** What the viewer may do to one person: the roles they may give (the current one first) and whether they may remove them. */
export function memberRowControls(input: MemberRowInput): { roleOptions: RoleOption[]; canRemove: boolean } {
  const current = input.roles.find((role) => role.key === input.member.roleKey);
  if (input.viewer.personal || !current) return { roleOptions: [], canRemove: false };
  const target = { roleKey: current.key, capabilities: current.capabilities, isAgent: input.member.isAgent ?? false, isSelf: input.member.userId === input.viewer.userId };
  const others = input.roles.filter((role) => role.key !== current.key && assignRoleProblem(input.viewer, target, role, input.ownerCount) === null);
  return {
    roleOptions: others.length > 0 ? [current, ...others] : [],
    canRemove: removeMemberProblem(input.viewer, target, input.ownerCount) === null,
  };
}

/** The role to resend an invitation with, or null when it cannot be resent from the team page. */
export function resendableRole(role: TeamRole): AssignableRole | null {
  return assignableRoles.find((item) => item === role) ?? null;
}

/** What the viewer may do with one unanswered invitation on the Members list. */
export interface InvitationRowActions {
  /** Send it again at its role (a new invitation once it expired). */
  resend: boolean;
  /** Cancel it (remove it once it expired). */
  cancel: boolean;
}

/**
 * Whether the viewer sees a team's unanswered invitations (the Members
 * list on the team page, and `invitations_list` over MCP): a person who
 * may invite people, in a shared team. Agents never may.
 */
export function managesInvitations(viewer: TeamActor & { personal: boolean }): boolean {
  return !viewer.personal && viewer.kind === "person" && can(viewer, "members.invite");
}

/**
 * What the viewer may do with one unanswered invitation: the checks the
 * invite and cancel actions make (`inviteProblem` at the invitation's role,
 * and "invite people"), in a shared team, as a person. `roles` is every role
 * in the team; a role missing from it grants nothing. The server checks again.
 */
export function invitationRowActions(viewer: TeamActor & { personal: boolean }, role: TeamRole, roles: readonly RoleGrant[]): InvitationRowActions {
  if (!managesInvitations(viewer)) return { resend: false, cancel: false };
  return { resend: resendableRole(role) !== null && inviteProblem(viewer, roleGrant(roles, role)) === null, cancel: true };
}

/** A role's grant from the team's roles; a role missing from them grants nothing. */
export function roleGrant(roles: readonly RoleGrant[], key: string): RoleGrant {
  return roles.find((item) => item.key === key) ?? { key, capabilities: [] };
}
