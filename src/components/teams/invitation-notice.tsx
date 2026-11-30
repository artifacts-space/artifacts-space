"use client";

import { useId } from "react";

import { PixelAvatar } from "@/components/pixel-avatar";
import type { InviteeNotice } from "@/lib/teams/invitation-rules";
import type { InvitationForInvitee } from "@/lib/teams/queries";
import { roleLabel } from "@/lib/teams/roles";

import { InvitationButtons } from "./invitation-buttons";
import { SwitchAccountButton } from "./switch-account-button";

/** The invitations waiting for the signed-in person, as the server decided them (`listInvitationsForViewer`). */
export type InviteeInvitations = InviteeNotice<InvitationForInvitee>;

function noticeTitle(count: number): string {
  return count === 1 ? "A team invited you" : `${String(count)} teams invited you`;
}

/** Each open invitation with its team, inviter, and role, and Join and Decline: the invitation page's own buttons and actions. */
function OpenNotice({ invitations }: { invitations: readonly InvitationForInvitee[] }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} data-slot="invitation-notice" className="card-surface px-5 py-4">
      <h2 id={titleId} className="text-md font-medium">{noticeTitle(invitations.length)}</h2>
      <ul className="mt-1 divide-y">
        {invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-0">
            <div className="min-w-0 flex-1 basis-60">
              <p className="truncate text-md font-medium">{invitation.teamName}</p>
              <p className="mt-0.5 text-sm leading-5 text-muted-foreground">
                <PixelAvatar seed={invitation.inviterId} size={16} className="mr-1 -mt-px" />
                {invitation.inviterName} invited you as {roleLabel(invitation.role).toLowerCase()}. Join to edit the team&apos;s artifacts with them.
              </p>
            </div>
            {/* Declining stays here and reloads, so the next invitation (or none) shows. */}
            <InvitationButtons invitationId={invitation.id} declinedHref={null} teamName={invitation.teamName} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Something waits for an address this account has not confirmed: no team details, only how to confirm it and come back. */
function VerifyNotice({ email, returnTo }: { email: string; returnTo: string }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} data-slot="invitation-notice" className="card-surface px-5 py-4">
      <h2 id={titleId} className="text-md font-medium">Confirm your email to see your invitation</h2>
      <p className="mt-1 mb-3 max-w-prose text-sm leading-5 text-muted-foreground">
        A team invited {email}. Sign in with an emailed link to that address to confirm it, and you come back here to join.
      </p>
      <SwitchAccountButton returnTo={returnTo} label="Sign in with an email link" />
    </section>
  );
}

/**
 * The invitations waiting for the signed-in person, on the workspace and
 * the teams page, so someone who signed in without opening the email still
 * finds them. Only the confirmed owner of the invited address sees the
 * team, the inviter, and the role (`inviteeNotice`); an unconfirmed account
 * is told to confirm the address, and comes back to `returnTo`.
 */
export function InvitationNotice({ notice, returnTo }: { notice: InviteeInvitations; returnTo: string }) {
  if (notice.kind === "none") return null;
  if (notice.kind === "verify") return <VerifyNotice email={notice.email} returnTo={returnTo} />;
  return <OpenNotice invitations={notice.invitations} />;
}

/** The notice above the workspace, where everyone lands after signing in; nothing when no invitation waits. */
export function WorkspaceInvitationNotice({ notice }: { notice: InviteeInvitations | undefined }) {
  if (!notice || notice.kind === "none") return null;
  return (
    <div className="border-b bg-background p-3 sm:px-4">
      <InvitationNotice notice={notice} returnTo="/app" />
    </div>
  );
}
