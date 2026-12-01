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
import { addressSignsInWithPassword, consumeInvitationLink, findInvitationByLink, releaseInvitationLink, type LinkedInvitation } from "@/lib/teams/invitation-link-queries";
import { invitationLinkPlan, invitationLinkRefusal, invitationLinkState, isInvitationLinkToken, type InvitationLinkState, type InvitationLinkViewer } from "@/lib/teams/invitation-link-rules";
import { hashInvitationLinkToken } from "@/lib/teams/invitation-link-token";
import { addressInvitationTo, isInTeam } from "@/lib/teams/invitation-queries";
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

/**
 * The invitation the link opens, the signed-in viewer, and what the link
 * shows them. Counts one try for the network, and one for the invitation
 * when the secret opened it: a wrong secret never uses up the real link's
 * tries.
 */
async function readLink(input: z.input<typeof linkSchema>) {
  const { invitationId, token } = linkSchema.parse(input);
  const requestHeaders = await headers();
  await enforceRateLimit("invitationLinkByNetwork", networkPrefixKey(requestHeaders));
  const tokenHash = hashInvitationLinkToken(token);
  const [invitation, session] = await Promise.all([findInvitationByLink(invitationId, tokenHash), getSession()]);
  if (invitation) await enforceRateLimit("invitationLinkByInvitation", invitation.id);
  const viewer: InvitationLinkViewer | null = session
    ? { email: session.user.email, emailVerified: session.user.emailVerified, isMember: invitation ? await isInTeam(session.user.id, invitation.teamId) : false }
    : null;
  const sessionToken = session?.session.token ?? null;
  const viewerId = session?.user.id ?? null;
  return { invitationId, tokenHash, requestHeaders, sessionToken, viewerId, invitation, viewer, state: invitationLinkState(invitation, viewer, new Date()) };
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

/** The session to join with: its headers and its account. */
interface JoinSession {
  headers: Headers;
  userId: string;
}

/** The link as read: the request, and the session it came with. */
type ReadLink = Awaited<ReturnType<typeof readLink>>;

/**
 * Ends the session the browser held before, on the server only. The new
 * session's cookie already replaced it in the browser; a sign-out here
 * would clear that new cookie.
 */
async function endEarlierSession(token: string): Promise<void> {
  const context = await getAuth().$context;
  await context.internalAdapter.deleteSession(token);
}

/**
 * The session for the join: the current one when the viewer is already the
 * confirmed invited inbox, else a new session for the invited address.
 * When asked, the earlier session ends only once the new one exists, so a
 * sign-in that makes no session (an address with a password, an agent's)
 * leaves the person signed in as before. A session for the wrong inbox,
 * which should never happen, is ended and leaves the browser signed out
 * (signInAsProvenAddress). Null when no session could be made.
 */
async function sessionForJoin(plan: { kind: "accept" } | { kind: "sign-in"; endCurrentSession: boolean }, email: string, link: ReadLink): Promise<JoinSession | null> {
  if (plan.kind === "accept") return link.viewerId ? { headers: link.requestHeaders, userId: link.viewerId } : null;
  const signedIn = await signInAsProvenAddress(getAuth().api, email, link.requestHeaders);
  if (signedIn && plan.endCurrentSession && link.sessionToken) await endEarlierSession(link.sessionToken);
  return signedIn;
}

/**
 * Everything after the link was used: the session, then Better Auth's
 * accept. Any failure gives the link back (releaseInvitationLink), so the
 * person can press Join again from the same email. An account that is
 * already in the team (say through an invitation to another spelling of
 * the inbox, sent before one inbox had one invitation) joins nothing new:
 * it lands in the team, and the link stays used.
 */
async function joinWithUsedLink(link: ReadLink, plan: { kind: "accept" } | { kind: "sign-in"; endCurrentSession: boolean }, invitation: LinkedInvitation, email: string): Promise<ActionResult<null>> {
  try {
    const joined = await sessionForJoin(plan, email, link);
    if (!joined) return { success: false, error: "We could not sign you in with this link. Sign in, then join from this page." };
    if (await isInTeam(joined.userId, invitation.teamId)) return { success: true, data: null };
    await addressInvitationTo(link.invitationId, joined.userId);
    await getAuth().api.acceptInvitation({ body: { invitationId: link.invitationId }, headers: joined.headers });
    return { success: true, data: null };
  } catch (error) {
    return { success: false, error: invitationRefusal(apiErrorCode(error)) ?? actionErrorMessage(error, "The invitation could not be accepted. Please try again.") };
  }
}

/** What a press of Join will do, or the words for why it does nothing. Uses nothing up. */
async function planJoin(link: ReadLink, switchAccount: boolean) {
  const plan = invitationLinkPlan(link.state, link.viewer, switchAccount);
  if (plan.kind === "refuse" || !link.invitation) return { refusal: invitationLinkRefusal(plan.kind === "refuse" ? plan.state : "dead") };
  if (plan.kind === "sign-in" && (await addressSignsInWithPassword(link.invitation.email))) {
    return { refusal: "This address signs in with a password. Sign in, then join from this page." };
  }
  return { plan, invitation: link.invitation };
}

/**
 * Joins the team with an invitation link, in one press: signs in as the
 * invited address when needed (creating the account, confirming the
 * address), uses the link up, and accepts the invitation through Better
 * Auth. Signed in as another inbox, it does nothing unless the person
 * chose to switch (`switchAccount`); then the earlier session ends once the
 * new one exists. The address signed in is always the one the invitation
 * went to, read from the database, never from the request, or a confirmed
 * account's other Gmail spelling of that same inbox (addressInvitationTo).
 * A press that used the link but did not join gives the link back.
 */
export async function joinWithInvitationLinkAction(input: z.input<typeof joinSchema>): Promise<ActionResult<JoinedTeam>> {
  try {
    const { switchAccount } = joinSchema.parse(input);
    const link = await readLink(input);
    const planned = await planJoin(link, switchAccount);
    if ("refusal" in planned) return { success: false, error: planned.refusal };
    const email = await consumeInvitationLink(link.invitationId, link.tokenHash, new Date());
    if (!email) return { success: false, error: invitationLinkRefusal("dead") };
    const result = await joinWithUsedLink(link, planned.plan, planned.invitation, email);
    if (!result.success) {
      await releaseInvitationLink(link.invitationId, link.tokenHash);
      return result;
    }
    revalidatePath("/teams");
    return { success: true, data: { slug: planned.invitation.teamSlug } };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The invitation could not be accepted. Please try again.") };
  }
}
