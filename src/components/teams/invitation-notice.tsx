"use client";

import Link from "next/link";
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

/** How many invitations the workspace's notice lists; the teams page lists every one. */
export const WORKSPACE_NOTICE_LIMIT = 3;

/** The line under a notice that lists only the first `limit`, pointing to the teams page for the rest; nothing when all show. */
function MoreInvitations({ hidden }: { hidden: number }) {
  if (hidden <= 0) return null;
  return (
    <p className="pt-3 text-sm text-muted-foreground">
      <Link href="/teams" className="underline underline-offset-4">{hidden === 1 ? "See 1 more invitation" : `See ${String(hidden)} more invitations`}</Link> on your teams page.
    </p>
  );
}

/**
 * Each open invitation with its team, inviter, and role, and Join and
 * Decline: the invitation page's own buttons and actions. With `limit`,
 * only the first ones, and a link to the teams page for the rest.
 */
function OpenNotice({ invitations, limit }: { invitations: readonly InvitationForInvitee[]; limit: number | undefined }) {
  const titleId = useId();
  const shown = limit === undefined ? invitations : invitations.slice(0, limit);
  return (
    <section aria-labelledby={titleId} data-slot="invitation-notice" className="card-surface px-5 py-4">
      <h2 id={titleId} className="text-md font-medium">{noticeTitle(invitations.length)}</h2>
      <ul className="mt-1 divide-y">
        {shown.map((invitation) => (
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
      <MoreInvitations hidden={invitations.length - shown.length} />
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
 * is told to confirm the address, and comes back to `returnTo`. With
 * `limit`, only that many invitations are listed, with a link to the rest.
 */
export function InvitationNotice({ notice, returnTo, limit }: { notice: InviteeInvitations; returnTo: string; limit?: number }) {
  if (notice.kind === "none") return null;
  if (notice.kind === "verify") return <VerifyNotice email={notice.email} returnTo={returnTo} />;
  return <OpenNotice invitations={notice.invitations} limit={limit} />;
}

/**
 * The notice above the workspace, where everyone lands after signing in,
 * kept to the first few invitations so it never pushes the workspace down
 * far; nothing when no invitation waits.
 */
export function WorkspaceInvitationNotice({ notice }: { notice: InviteeInvitations | undefined }) {
  if (!notice || notice.kind === "none") return null;
  return (
    <div className="border-b bg-background p-3 sm:px-4">
      <InvitationNotice notice={notice} returnTo="/app" limit={WORKSPACE_NOTICE_LIMIT} />
    </div>
  );
}
