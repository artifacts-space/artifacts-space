"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";

import type { InvitationTeamView } from "@/components/teams/invitation-view";
import { enforceRateLimit } from "@/lib/abuse/rate-limit";
import { networkPrefixKey } from "@/lib/abuse/network-key";
import { actionErrorMessage, apiErrorCode } from "@/lib/action-errors";
import type { ActionResult } from "@/lib/artifact-types";
import { signInAsProvenAddress } from "@/lib/auth/invitation-sign-in";
import { getAuth } from "@/lib/auth/server";
import { getSession } from "@/lib/session";
import { addressSignsInWithPassword, findInvitationByLink, consumeInvitationLink, type LinkedInvitation } from "@/lib/teams/invitation-link-queries";
import { invitationLinkPlan, invitationLinkRefusal, invitationLinkState, isInvitationLinkToken, type InvitationLinkState, type InvitationLinkViewer } from "@/lib/teams/invitation-link-rules";
import { hashInvitationLinkToken } from "@/lib/teams/invitation-link-token";
import { isInTeam } from "@/lib/teams/invitation-queries";
import { invitationRefusal } from "@/lib/teams/invitation-rules";

import type { JoinedTeam } from "./actions";

/*
 * The invitation email's link (invitation-link-rules.ts). These actions are
 * the only server paths a signed-out person reaches with it, so the link's
 * secret is their authorization: every call names the invitation and the
 * secret together, and nothing is shown or done unless both match.
 */

const linkSchema = z.object({
  invitationId: z.string().trim().min(1).max(200),
  token: z.string().refine(isInvitationLinkToken),
});

const joinSchema = linkSchema.extend({ switchAccount: z.boolean() });

/** What the link page shows. Team details only when the link matched an invitation. */
export interface InvitationLinkView {
  state: InvitationLinkState;
  /** The address the invitation went to, for the account choice. Null for a link that opens nothing. */
  invitedEmail: string | null;
  /** The signed-in address, or null when signed out. */
  viewerEmail: string | null;
  team: InvitationTeamView | null;
}

/** The invitation the link opens, the signed-in viewer, and what the link shows them. Counts one try for the network. */
async function readLink(input: z.input<typeof linkSchema>) {
  const { invitationId, token } = linkSchema.parse(input);
  const requestHeaders = await headers();
  await enforceRateLimit("invitationLinkByNetwork", networkPrefixKey(requestHeaders));
  const tokenHash = hashInvitationLinkToken(token);
  const [invitation, session] = await Promise.all([findInvitationByLink(invitationId, tokenHash), getSession()]);
  const viewer: InvitationLinkViewer | null = session
    ? { email: session.user.email, emailVerified: session.user.emailVerified, isMember: invitation ? await isInTeam(session.user.id, invitation.teamId) : false }
    : null;
  return { invitationId, tokenHash, requestHeaders, invitation, viewer, state: invitationLinkState(invitation, viewer, new Date()) };
}

function teamView(invitation: LinkedInvitation): InvitationTeamView {
  return { teamName: invitation.teamName, teamSlug: invitation.teamSlug, inviterId: invitation.inviterId, inviterName: invitation.inviterName, role: invitation.role };
}

/**
 * What an invitation link shows to whoever opened it. Reads only: it never
 * uses the link up, so a mail scanner that runs the page changes nothing.
 */
export async function previewInvitationLinkAction(input: z.input<typeof linkSchema>): Promise<ActionResult<InvitationLinkView>> {
  try {
    const { invitation, viewer, state } = await readLink(input);
    const opened = state === "dead" ? null : invitation;
    return { success: true, data: { state, invitedEmail: opened?.email ?? null, viewerEmail: viewer?.email ?? null, team: opened ? teamView(opened) : null } };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The invitation could not be opened. Please try again.") };
  }
}

/**
 * Headers for the join: the current session's when the viewer is already
 * the confirmed invited address, else a new session for the invited
 * address, ending the current one first when asked. Null when no session
 * could be made.
 */
async function sessionForJoin(plan: { kind: "accept" } | { kind: "sign-in"; endCurrentSession: boolean }, email: string, requestHeaders: Headers): Promise<Headers | null> {
  if (plan.kind === "accept") return requestHeaders;
  if (plan.endCurrentSession) await getAuth().api.signOut({ headers: requestHeaders });
  return signInAsProvenAddress(getAuth().api, email, requestHeaders);
}

/**
 * Joins the team with an invitation link, in one press: signs in as the
 * invited address when needed (creating the account, confirming the
 * address), uses the link up, and accepts the invitation through Better
 * Auth. Signed in as another address, it does nothing unless the person
 * chose to switch (`switchAccount`); then it ends that session first. The
 * address signed in is always the one the invitation went to, read from
 * the database, never from the request.
 */
export async function joinWithInvitationLinkAction(input: z.input<typeof joinSchema>): Promise<ActionResult<JoinedTeam>> {
  try {
    const { switchAccount } = joinSchema.parse(input);
    const link = await readLink(input);
    const plan = invitationLinkPlan(link.state, link.viewer, switchAccount);
    if (plan.kind === "refuse" || !link.invitation) return { success: false, error: invitationLinkRefusal(plan.kind === "refuse" ? plan.state : "dead") };
    if (plan.kind === "sign-in" && (await addressSignsInWithPassword(link.invitation.email))) {
      return { success: false, error: "This address signs in with a password. Sign in, then join from this page." };
    }
    const email = await consumeInvitationLink(link.invitationId, link.tokenHash, new Date());
    if (!email) return { success: false, error: invitationLinkRefusal("dead") };
    const joinHeaders = await sessionForJoin(plan, email, link.requestHeaders);
    if (!joinHeaders) return { success: false, error: "We could not sign you in with this link. Sign in, then join from this page." };
    await getAuth().api.acceptInvitation({ body: { invitationId: link.invitationId }, headers: joinHeaders });
    revalidatePath("/teams");
    return { success: true, data: { slug: link.invitation.teamSlug } };
  } catch (error) {
    return { success: false, error: invitationRefusal(apiErrorCode(error)) ?? actionErrorMessage(error, "The invitation could not be accepted. Please try again.") };
  }
}
