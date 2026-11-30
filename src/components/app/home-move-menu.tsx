"use client";

import { IconCheck, IconUsersGroup } from "@tabler/icons-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import type { ArtifactListItemDto } from "@/lib/artifact-types";
import { commentsNote, destinationLabel, homeDestinations, homeMoveChoice, mayMoveHome, type HomeDestination } from "@/lib/sharing/home-move-menu-rules";

import { useWorkspaceHome, type WorkspaceHome } from "./home-moves";
import { useShareActions } from "./share-actions";
import { announceShareSave } from "./share-announce";
import { choiceOutcome } from "./share-options";
import { useShareTeams, type ShareTeam } from "./share-teams-context";
import { announceSharingChanged } from "./sharing-events";

const connectionError = "Something went wrong. Check your connection and try again.";

/**
 * Moves an artifact to another workspace through the Share dialog's action,
 * so the server's sharing rule decides: it applies, waits for an approval,
 * or is refused. The answer goes into the list and the open pane, and a
 * toast says what happened (announceShareSave).
 */
function useMoveHome(artifact: ArtifactListItemDto, teams: readonly ShareTeam[], home: WorkspaceHome | null) {
  const actions = useShareActions();
  const [saving, setSaving] = useState(false);

  async function move(target: ShareTeam | null) {
    if (!home) return;
    setSaving(true);
    try {
      const result = await actions.share(artifact.id, homeMoveChoice(artifact, target, teams));
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      const { status, artifact: saved } = result.data;
      announceSharingChanged(artifact.publicId);
      home.answered(saved);
      // Read from the server's answer: who can comment, when the move changed that.
      announceShareSave({ before: artifact, status, saved, teams, workspace: home, detail: commentsNote(artifact, saved, teams) });
    } catch {
      toast.error(connectionError);
    } finally {
      setSaving(false);
    }
  }

  return { saving, move };
}

/** Whether moving there applies at once or waits for an approval, by the team's rule and the viewer's role. */
function waitsForApproval(artifact: ArtifactListItemDto, target: ShareTeam | null, teams: readonly ShareTeam[]): boolean {
  const choice = homeMoveChoice(artifact, target, teams);
  const team = teams.find((item) => item.id === choice.teamId);
  return choiceOutcome(choice.visibility, team) === "pending";
}

interface PlaceItemProps {
  place: HomeDestination<ShareTeam>;
  waits: boolean;
  onPick: (team: ShareTeam | null) => void;
}

/** One place: pick it to move there. The current home is checked; a move that waits says so. */
function PlaceItem({ place, waits, onPick }: PlaceItemProps) {
  const { team, current } = place;
  return (
    <DropdownMenuItem disabled={current} onClick={() => { onPick(team); }} className="flex-col items-start gap-0.5 py-1.5">
      <span className="flex w-full min-w-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate">{destinationLabel(team)}</span>
        {current ? <IconCheck aria-label="Current workspace" className="ml-auto" /> : null}
      </span>
      {waits && !current ? <span className="text-xs text-muted-foreground">Needs approval first</span> : null}
    </DropdownMenuItem>
  );
}

/**
 * "Move to team" in a sidebar row's menu: Personal and the viewer's shared
 * teams, with the artifact's home checked. Only for whoever may change who
 * reads it (mayMoveHome), and only with somewhere to move it that the
 * server takes (homeDestinations leaves out what it would refuse).
 */
export function HomeMoveSubmenu({ artifact }: { artifact: ArtifactListItemDto }) {
  const teams = useShareTeams();
  const home = useWorkspaceHome();
  const { saving, move } = useMoveHome(artifact, teams, home);
  if (!home || !mayMoveHome(artifact, home.viewerId)) return null;
  const places = homeDestinations(artifact, teams);
  if (places.length === 0) return null;
  const current = places.find((place) => place.current);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        {/* Screen readers hear where it is now; sighted people see the check inside. The name starts with the visible words. */}
        <DropdownMenuSubTrigger disabled={saving} aria-label={`Move to team, now in ${destinationLabel(current?.team ?? null)}`}>
          <IconUsersGroup aria-hidden /> Move to team
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-h-80 w-auto min-w-44 max-w-64 overflow-y-auto">
          {places.map((place) => (
            <PlaceItem key={place.team?.id ?? "personal"} place={place} waits={waitsForApproval(artifact, place.team, teams)} onPick={(team) => void move(team)} />
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}
