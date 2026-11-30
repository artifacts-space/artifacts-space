"use client";

import { IconCheck, IconLoader2 } from "@tabler/icons-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { acceptInvitationAction, declineInvitationAction } from "@/app/invitations/actions";
import { Button } from "@/components/ui/button";
import { teamWorkspacePath } from "@/lib/teams/invitation-rules";

/**
 * Accept or decline one invitation. Accepting opens the team's workspace,
 * where a welcome card waits until the member closes it. Declining opens
 * `declinedHref` (the teams page), or stays and reloads the page's data when
 * it is null, as the workspace's invitation notice does. `teamName` names
 * the buttons' group when several invitations show at once.
 */
export function InvitationButtons({ invitationId, declinedHref = "/teams", teamName }: { invitationId: string; declinedHref?: string | null; teamName?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<"accept" | "decline" | null>(null);

  async function accept() {
    setPending("accept");
    try {
      const result = await acceptInvitationAction(invitationId);
      if (!result.success) {
        toast.error(result.error);
        setPending(null);
        return;
      }
      // Stays pending while the workspace opens, so a second click cannot send the invitation again.
      router.push(teamWorkspacePath(result.data.slug));
    } catch {
      toast.error("Something went wrong. Check your connection and try again.");
      setPending(null);
    }
  }

  async function decline() {
    setPending("decline");
    try {
      const result = await declineInvitationAction(invitationId);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success("Invitation declined.");
      if (declinedHref === null) router.refresh();
      else router.push(declinedHref);
    } catch {
      toast.error("Something went wrong. Check your connection and try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div role={teamName ? "group" : undefined} aria-label={teamName ? `Invitation to ${teamName}` : undefined} className="flex gap-2">
      <Button size="sm" disabled={pending !== null} onClick={() => void accept()}>
        {pending === "accept" ? <IconLoader2 className="animate-spin" /> : <IconCheck />} Join team
      </Button>
      <Button size="sm" variant="ghost" disabled={pending !== null} onClick={() => void decline()}>
        {pending === "decline" ? <IconLoader2 className="animate-spin" /> : null} Decline
      </Button>
    </div>
  );
}
