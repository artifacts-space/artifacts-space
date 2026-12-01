import type { Metadata } from "next";
import { z } from "zod";

import { AuthShell } from "@/components/auth/auth-shell";
import { InvitationLinkGate } from "@/components/teams/invitation-link-gate";
import { InvitationView, type InvitationTeamView } from "@/components/teams/invitation-view";
import { getSession } from "@/lib/session";
import { getInvitationRecord, isInTeam, type InvitationRecord } from "@/lib/teams/invitation-queries";
import { invitationPageState, showsTeam } from "@/lib/teams/invitation-rules";

// The invitation email's link carries a secret in its fragment: never let it leak to another site.
export const metadata: Metadata = { title: "Team invitation", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const instant = false;

const idSchema = z.string().trim().min(1).max(200);

/** The invitation, or null for an id that cannot be one. */
async function loadInvitation(id: string): Promise<InvitationRecord | null> {
  const parsed = idSchema.safeParse(id);
  return parsed.success ? getInvitationRecord(parsed.data) : null;
}

function teamView(invitation: InvitationRecord | null): InvitationTeamView | null {
  if (!invitation) return null;
  return { teamName: invitation.teamName, teamSlug: invitation.teamSlug, inviterId: invitation.inviterId, inviterName: invitation.inviterName, role: invitation.role };
}

/** The invitation as the signed-in person sees it without the email's link (invitation-rules.ts). */
async function SignedInView({ id, user }: { id: string; user: { id: string; email: string; emailVerified: boolean } }) {
  const invitation = await loadInvitation(id);
  const isMember = invitation ? await isInTeam(user.id, invitation.teamId) : false;
  const state = invitationPageState(invitation, { email: user.email, emailVerified: user.emailVerified, isMember }, new Date());
  return <InvitationView invitationId={id} state={state} viewerEmail={user.email} team={showsTeam(state, user.emailVerified) ? teamView(invitation) : null} />;
}

/**
 * The invitation page. The email's link opens it with a one-use secret in
 * the fragment, which the browser reads (InvitationLinkGate): one press of
 * Join then signs in as the invited address and joins. Without the secret,
 * a signed-in person sees the invitation as their account may, and a
 * signed-out one is sent to sign in and comes back here. Nothing here
 * changes anything on a GET.
 */
export default async function InvitationPage({ params }: PageProps<"/invitations/[id]">) {
  const { id } = await params;
  const session = await getSession();

  return (
    <AuthShell>
      <InvitationLinkGate invitationId={id} signedIn={session !== null}>
        {session ? <SignedInView id={id} user={session.user} /> : null}
      </InvitationLinkGate>
    </AuthShell>
  );
}
