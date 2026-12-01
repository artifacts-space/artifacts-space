"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";

import { actionErrorMessage, apiErrorCode } from "@/lib/action-errors";
import type { ActionResult } from "@/lib/artifact-types";
import { getAuth } from "@/lib/auth/server";
import { cleanHandleInput } from "@/lib/handles";
import type { TeamRoleView } from "@/lib/teams/capabilities";
import { can, type TeamCapability } from "@/lib/teams/capability-rules";
import { assignRoleProblem, countOwners, inviteProblem, leaveProblem, removeMemberProblem } from "@/lib/teams/role-admin-rules";
import { changeMemberRole } from "@/lib/teams/role-store";
import { getInvitationTeamId, listTeamMemberActors, type TeamMemberActor, type TeamMembership } from "@/lib/teams/queries";
import { assignableRoles, type AssignableRole, type TeamRole } from "@/lib/teams/roles";
import { deleteUnsentInvitation, isEmailInTeam, openInvitation, recordInvitationDelivery } from "@/lib/teams/invitation-queries";
import { invitationRefusal, inviteMode, type SentInvitation } from "@/lib/teams/invitation-rules";
import { assertCanInvite } from "@/lib/teams/invitation-limits";
import { assertCanInviteAs } from "@/lib/teams/guards";
import { withInvitationSendRefusal } from "@/lib/teams/invitation-send-refusal";
import { withPrecheckedInvite } from "@/lib/teams/invite-precheck";
import { UserFacingError } from "@/lib/user-facing-error";

import { guardTeam, idSchema, requireUser } from "./team-guard";

const roleKeySchema = z.string().trim().min(1).max(40);


/** A person (never an agent's token) in a shared team who holds `capability`. */
function holds(capability: TeamCapability) {
  return (membership: TeamMembership) => membership.kind === "person" && !membership.personal && can(membership, capability);
}

const createTeamSchema = z.object({
  name: z.string().trim().min(1, "Give the team a name.").max(80, "Use 80 characters or fewer for the name."),
  slug: z.string().transform(cleanHandleInput),
  teamSharingNeedsApproval: z.boolean(),
});

/** Creates a team with the viewer as owner. The guards check the slug. */
export async function createTeamAction(input: z.input<typeof createTeamSchema>): Promise<ActionResult<{ slug: string }>> {
  try {
    await requireUser();
    const parsed = createTeamSchema.parse(input);
    const created = await getAuth().api.createOrganization({
      body: { ...parsed, keepCurrentActiveOrganization: true },
      headers: await headers(),
    });
    revalidatePath("/teams");
    return { success: true, data: { slug: created.slug } };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The team could not be created. Please try again.") };
  }
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email address.").max(320).transform((value) => value.toLowerCase()),
  role: z.enum(assignableRoles),
});

/**
 * Notes on the invitation whether its email went out, and returns that. A
 * failed note is logged, never fatal: the invitation itself was created.
 */
async function recordDelivery(invitationId: string, delivered: boolean): Promise<boolean> {
  await recordInvitationDelivery(invitationId, delivered).catch((error: unknown) => {
    console.error("[teams] Recording an invitation's delivery failed", error instanceof Error ? error.name : "unknown error");
  });
  return delivered;
}

/**
 * Creates the invitation through Better Auth, which sends its email, and
 * returns whether the email went out. Better Auth swallows a failed email
 * (invitation-send-refusal.ts), so the failure is read back here. A refusal
 * is thrown: an address that cannot receive mail, or the daily budget. A new
 * invitation whose email was refused is deleted, so no link exists that
 * nobody received; a resend keeps the open invitation it sent again, as it
 * was already listed for the inviter. Any other failure (Sendir down) keeps
 * the invitation, marked as not delivered, so the inviter can resend it or
 * copy its link.
 */
async function createAndSendInvitation(scope: { inviterId: string; teamId: string }, body: { email: string; role: AssignableRole; resend: boolean }): Promise<boolean> {
  const requestHeaders = await headers();
  const { result, refusal, failed } = await withInvitationSendRefusal(() => withPrecheckedInvite(scope, () => getAuth().api.createInvitation({
    body: { ...body, organizationId: scope.teamId },
    headers: requestHeaders,
  })));
  if (!refusal) return recordDelivery(result.id, !failed);
  if (!body.resend) {
    await deleteUnsentInvitation(result.id).catch((error: unknown) => {
      console.error("[teams] Deleting an unsent invitation failed", error instanceof Error ? error.name : "unknown error");
    });
  }
  throw refusal;
}

/**
 * How an invitation relates to the open one for the same inbox, and the
 * address Better Auth is given: a resend goes to the address the open
 * invitation was sent to, which may be another Gmail spelling of the inbox
 * (mailbox-key-rules.ts), so Better Auth finds and resends that invitation.
 */
async function inviteTarget(teamId: string, email: string, role: AssignableRole) {
  const open = await openInvitation(teamId, email);
  const mode = inviteMode(open?.role ?? null, role);
  return { mode, sendTo: mode === "resend" && open ? open.email : email };
}

/**
 * Invites someone by email, to a role that does no more than the inviter's.
 * Never to a personal team. Inviting an address that already has an open
 * invitation sends it again (same link, fresh expiry), or replaces it when
 * the role changed. Every path is checked and counted once, here, before
 * Better Auth touches the open invitation.
 */
export async function inviteMemberAction(teamId: string, input: z.input<typeof inviteSchema>): Promise<ActionResult<SentInvitation>> {
  let email = "";
  try {
    const checked = await guardTeam(teamId, holds("members.invite"), "You cannot invite people to this team.");
    if (!checked.ok) return checked.result;
    const parsed = inviteSchema.parse(input);
    email = parsed.email;
    const { role } = parsed;
    const grant = checked.roles.get(role);
    if (!grant) return { success: false, error: "That role does not exist in this team." };
    const problem = inviteProblem(checked.membership, { key: grant.key, capabilities: grant.capabilities });
    if (problem) return { success: false, error: problem };
    const scope = { inviterId: checked.membership.userId, teamId: checked.membership.id };
    // Said before the limits are counted, so a mistyped teammate does not use up an invitation.
    if (await isEmailInTeam(scope.teamId, email)) return { success: false, error: invitationRefusal("USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", email) ?? "That person is already in this team." };
    const { mode, sendTo } = await inviteTarget(scope.teamId, email, role);
    // Every check runs before Better Auth is called. Its replace path cancels the open invitation
    // before its hook runs, so a refusal there would leave the person with no working link.
    // Its resend path skips the hook entirely. The marker stops the hook counting the limits twice.
    await assertCanInviteAs(scope.inviterId, scope.teamId, role);
    await assertCanInvite(scope.inviterId, scope.teamId);
    const delivered = await createAndSendInvitation(scope, { email: sendTo, role, resend: mode === "resend" });
    revalidatePath(`/teams/${checked.membership.slug}`);
    return { success: true, data: { email, resent: mode === "resend", delivered } };
  } catch (error) {
    return { success: false, error: invitationRefusal(apiErrorCode(error), email) ?? actionErrorMessage(error, "The invitation could not be sent. Please try again.") };
  }
}

/** Cancels an open invitation. Needs "invite people". */
export async function cancelInvitationAction(teamId: string, invitationId: string): Promise<ActionResult<null>> {
  try {
    const checked = await guardTeam(teamId, holds("members.invite"), "You cannot cancel invitations in this team.");
    if (!checked.ok) return checked.result;
    // The guard checked this team, so the invitation must belong to it.
    const id = idSchema.parse(invitationId);
    if ((await getInvitationTeamId(id)) !== checked.membership.id) return { success: false, error: "That invitation is not in this team." };
    await getAuth().api.cancelInvitation({ body: { invitationId: id }, headers: await headers() });
    revalidatePath(`/teams/${checked.membership.slug}`);
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The invitation could not be canceled. Please try again.") };
  }
}

/** The member being changed and how many owners the team has. Unknown members read as not found. */
async function loadTarget(membership: TeamMembership, roles: ReadonlyMap<string, TeamRoleView>, memberId: string) {
  const members = await listTeamMemberActors(membership.id, roles);
  const target = members.find((member) => member.memberId === memberId);
  if (!target) throw new UserFacingError("Member not found.");
  return { target, ownerCount: countOwners(members), targetRole: { roleKey: target.actor.roleKey, capabilities: target.actor.capabilities, isAgent: target.isAgent, isSelf: target.userId === membership.userId } };
}

/** Removes a member below the viewer. Their artifacts shared with the team move to the team. */
export async function removeMemberAction(teamId: string, memberId: string): Promise<ActionResult<null>> {
  try {
    const checked = await guardTeam(teamId, holds("members.remove"), "You cannot remove people from this team.");
    if (!checked.ok) return checked.result;
    const { target, targetRole, ownerCount } = await loadTarget(checked.membership, checked.roles, idSchema.parse(memberId));
    const problem = removeMemberProblem(checked.membership, targetRole, ownerCount);
    if (problem) return { success: false, error: problem };
    // Remove exactly the member the checks above looked at, never the raw input.
    await getAuth().api.removeMember({
      body: { memberIdOrEmail: target.memberId, organizationId: checked.membership.id },
      headers: await headers(),
    });
    revalidatePath(`/teams/${checked.membership.slug}`);
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The member could not be removed. Please try again.") };
  }
}

/** The role Better Auth stores for a role key: Owner or Admin itself, or Member, which every custom role sits on. */
function storedRole(roleKey: string): TeamRole {
  return roleKey === "owner" || roleKey === "admin" ? roleKey : "member";
}

/**
 * Stores a role change in one statement (changeMemberRole): the role on the
 * membership, the custom role assignment, and the audit row land together or
 * not at all, so a failure leaves nothing half applied. The membership row is
 * written directly, not through Better Auth's updateMemberRole, because that
 * call cannot join our statement. The checks Better Auth's route would run
 * already ran here: guardTeam (a person holding "change roles" in a shared
 * team) and assignRoleProblem (escalation, agents, the last owner), and the
 * database refuses demoting the last owner.
 */
async function applyRole(input: { membership: TeamMembership; target: TeamMemberActor; next: TeamRoleView; previousName: string }) {
  const { membership, target, next } = input;
  const audit = { actorId: membership.userId, action: "member_role_changed" as const, subject: target.name, before: { role: input.previousName }, after: { role: next.name } };
  await changeMemberRole({ teamId: membership.id, memberId: target.memberId, storedRole: storedRole(next.key), roleId: next.builtIn ? null : next.id, audit });
}

/** Gives a member another role, built-in or custom. Escalation and the last owner are refused (role-admin-rules.ts); every change is audited. */
export async function updateMemberRoleAction(teamId: string, memberId: string, roleKey: string): Promise<ActionResult<null>> {
  try {
    const checked = await guardTeam(teamId, holds("members.roles"), "You cannot change roles in this team.");
    if (!checked.ok) return checked.result;
    const { membership, roles } = checked;
    const next = roles.get(roleKeySchema.parse(roleKey));
    if (!next) return { success: false, error: "That role does not exist in this team." };
    const { target, targetRole, ownerCount } = await loadTarget(membership, roles, idSchema.parse(memberId));
    // Already in that role: nothing to store, and nothing to log.
    if (next.key === target.actor.roleKey) return { success: true, data: null };
    const problem = assignRoleProblem(membership, targetRole, { key: next.key, capabilities: next.capabilities }, ownerCount);
    if (problem) return { success: false, error: problem };
    await applyRole({ membership, target, next, previousName: roles.get(target.actor.roleKey)?.name ?? target.actor.roleKey });
    revalidatePath(`/teams/${membership.slug}`);
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The role could not be changed. Please try again.") };
  }
}

/** Leaves a team. Artifacts the viewer shared with it stay with the team. The last owner cannot leave. */
export async function leaveTeamAction(teamId: string): Promise<ActionResult<null>> {
  try {
    const checked = await guardTeam(teamId, (m) => !m.personal, "You cannot leave your personal team.");
    if (!checked.ok) return checked.result;
    const problem = leaveProblem(checked.membership, countOwners(await listTeamMemberActors(checked.membership.id, checked.roles)));
    if (problem) return { success: false, error: problem };
    await getAuth().api.leaveOrganization({ body: { organizationId: checked.membership.id }, headers: await headers() });
    revalidatePath("/teams");
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "You could not leave the team. Please try again.") };
  }
}

/** Sets whether sharing with the team needs approval. Needs "change team settings" (owners by default). */
export async function updateSharingRuleAction(teamId: string, teamSharingNeedsApproval: boolean): Promise<ActionResult<null>> {
  try {
    const checked = await guardTeam(teamId, holds("settings.team"), "You cannot change the sharing rule in this team.");
    if (!checked.ok) return checked.result;
    await getAuth().api.updateOrganization({
      body: { organizationId: checked.membership.id, data: { teamSharingNeedsApproval: z.boolean().parse(teamSharingNeedsApproval) } },
      headers: await headers(),
    });
    revalidatePath(`/teams/${checked.membership.slug}`);
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The sharing rule could not be saved. Please try again.") };
  }
}
