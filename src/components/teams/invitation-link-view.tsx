"use client";

import { IconCheck, IconLoader2, IconSwitchHorizontal } from "@tabler/icons-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { joinWithInvitationLinkAction, type InvitationLinkView } from "@/app/invitations/link-actions";
import { unsubscribeThisBrowser } from "@/components/notifications/push/push-client";
import { Button } from "@/components/ui/button";
import { forgetInvitationLinkToken, tabStore } from "@/lib/teams/invitation-link-tab-store";
import { teamWorkspacePath } from "@/lib/teams/invitation-rules";
import { roleLabel } from "@/lib/teams/roles";
import { withNextPath } from "@/lib/safe-next";

import { Body, closedCopy, Heading, invitationPath, Inviter, MemberState, teamsLink, type InvitationTeamView } from "./invitation-view";

interface LinkProps {
  invitationId: string;
  token: string;
  view: InvitationLinkView;
  /** Called after a Join that did not work, so the page reads the link again. */
  onRefused: () => void;
}

/**
 * Turns notifications off in this browser once a switch of accounts went
 * through, so a shared computer stops showing the earlier account's. Only
 * the browser can do it now: the earlier session has ended, and the
 * server drops that account's record of this browser when the push service
 * next says the subscription is gone. Never throws.
 */
async function stopEarlierAccountNotifications(): Promise<void> {
  try {
    await unsubscribeThisBrowser();
  } catch {
    // Joining matters more; the push service drops the subscription anyway.
  }
}

/**
 * The Join press: signs in as the invited address when needed and joins, in
 * one server action, then opens the team's workspace with a full page load,
 * so every part of the page reads the new session. `switchAccount` is the
 * person's own choice to leave the account they are signed in with; this
 * browser forgets that account's notifications only once the server says
 * the switch went through. The tab forgets the link's secret once it joined.
 */
function JoinButton({ invitationId, token, switchAccount, label, onRefused }: { invitationId: string; token: string; switchAccount: boolean; label: string; onRefused: () => void }) {
  const [pending, setPending] = useState(false);

  async function join() {
    setPending(true);
    try {
      const result = await joinWithInvitationLinkAction({ invitationId, token, switchAccount });
      if (!result.success) {
        toast.error(result.error);
        setPending(false);
        onRefused();
        return;
      }
      forgetInvitationLinkToken(tabStore(), invitationId);
      if (switchAccount) await stopEarlierAccountNotifications();
      // Stays pending while the workspace loads, so a second press cannot send the link again.
      window.location.assign(teamWorkspacePath(result.data.slug));
    } catch {
      toast.error("Something went wrong. Check your connection and try again.");
      setPending(false);
    }
  }

  return (
    <Button size="sm" disabled={pending} onClick={() => void join()}>
      {pending ? <IconLoader2 className="animate-spin" /> : switchAccount ? <IconSwitchHorizontal /> : <IconCheck />} {label}
    </Button>
  );
}

function JoinState({ team, view, ...props }: LinkProps & { team: InvitationTeamView }) {
  const signedOut = view.viewerEmail === null;
  return (
    <>
      <Heading>Join {team.teamName}</Heading>
      <Body>
        <Inviter team={team} /> invited {view.invitedEmail} as {roleLabel(team.role).toLowerCase()}. You can edit the team&apos;s artifacts as soon as you join, with no approval needed inside the team.
        {signedOut ? " Joining signs you in with this address. You need no password and no other email." : null}
      </Body>
      <JoinButton {...props} switchAccount={false} label="Join team" />
    </>
  );
}

/** Signed in as another address: the person chooses. Nothing changes until they press Switch. */
function SwitchState({ team, view, ...props }: LinkProps & { team: InvitationTeamView }) {
  return (
    <>
      <Heading>This invitation is for {view.invitedEmail}</Heading>
      <Body>
        <Inviter team={team} /> invited {view.invitedEmail} to {team.teamName}. You are signed in as {view.viewerEmail}. Switch to {view.invitedEmail} to join, or stay signed in as you are.
      </Body>
      <div className="flex flex-wrap items-center gap-2">
        <JoinButton {...props} switchAccount label="Switch account and join" />
        <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/app" />}>Stay as {view.viewerEmail}</Button>
      </div>
    </>
  );
}

function signInLink(invitationId: string) {
  return <Button size="sm" nativeButton={false} render={<Link href={withNextPath("/sign-in", invitationPath(invitationId))} />}>Sign in</Button>;
}

/** A link that opens nothing, for someone signed out: the way on is signing in, as for an invitation without a link. */
export function DeadLinkState({ invitationId }: { invitationId: string }) {
  return (
    <>
      <Heading>This link no longer works</Heading>
      <Body>It was used already, or a newer invitation email replaced it. Sign in with the address the invitation went to, and you come back here to join.</Body>
      {signInLink(invitationId)}
    </>
  );
}

/**
 * What an invitation link shows once the page has read it (invitation-link-rules.ts).
 * Team details come only from a link that matched its invitation. Null for a
 * dead link, where the page shows the signed-in view or DeadLinkState.
 */
export function InvitationLinkContent(props: LinkProps) {
  const { view, invitationId } = props;
  const team = view.team;
  if (!team) return null;
  if (view.state === "join") return <JoinState {...props} team={team} />;
  if (view.state === "switch") return <SwitchState {...props} team={team} />;
  if (view.state === "member") return <MemberState team={team} />;
  const closed = closedCopy(view.state, team);
  if (!closed) return null;
  return (
    <>
      <Heading>{closed.title}</Heading>
      <Body>{closed.body}</Body>
      {view.viewerEmail === null ? signInLink(invitationId) : teamsLink}
    </>
  );
}
