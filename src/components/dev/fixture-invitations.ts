import type { InviteeInvitations } from "@/components/teams/invitation-notice";

const fixtureInvitation = (id: string, teamName: string, inviterName: string, role: "member" | "admin") =>
  ({ id, teamId: `${id}-team`, teamName, teamSlug: `${id}-team`, inviterId: `${id}-inviter`, inviterName, role, expiresAt: "2026-11-20T12:00:00.000Z" });

/**
 * Team invitations waiting for the /dev/workspace viewer, by `?invited=`:
 * two open ones (`open`), five (`many`, more than the workspace lists),
 * one for an unconfirmed address (`verify`), or none. Join and Decline are
 * the real buttons; the fixture's tests never press them
 * (invite-flow-db.spec.ts does, against a database).
 */
export function fixtureInvitations(invited: string | string[] | undefined): InviteeInvitations {
  if (invited === "verify") return { kind: "verify", email: "fixture@example.com" };
  if (invited === "many") {
    const teams = ["Atlas", "Birch", "Cedar", "Delta", "Ember"];
    return { kind: "open", invitations: teams.map((name, index) => fixtureInvitation(`fixture-invite-${String(index)}`, name, "Dana Reyes", "member")) };
  }
  if (invited !== "open") return { kind: "none" };
  return {
    kind: "open",
    invitations: [
      fixtureInvitation("fixture-invite-a", "Caresola Clinic Operations", "Dana Reyes", "member"),
      fixtureInvitation("fixture-invite-b", "Northwind", "Sam Lee", "admin"),
    ],
  };
}
