import { IconPlus } from "@tabler/icons-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { InvitationNotice } from "@/components/teams/invitation-notice";
import { Section } from "@/components/teams/section";
import { TeamIcon } from "@/components/teams/team-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/session";
import { agentCountLabel, headcountFor, peopleCountLabel } from "@/lib/teams/member-counts";
import { countMembers, listInvitationsForViewer, listTeamsForUser } from "@/lib/teams/queries";
import { roleLabel } from "@/lib/teams/roles";

export const metadata: Metadata = { title: "Teams" };
export const instant = false;

export default async function TeamsPage() {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  // Team details only for the confirmed owner of the invited address (inviteeNotice); an unconfirmed account is told to confirm it.
  const [teams, invitations] = await Promise.all([listTeamsForUser(session.user.id), listInvitationsForViewer(session.user.id)]);
  const counts = await countMembers(teams.map((team) => team.id));

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 p-4 py-8 sm:p-6 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-medium tracking-[-0.01em]">Teams</h1>
          <p className="mt-1 text-md leading-6 text-muted-foreground">Share artifacts with a team. Your personal team is only you.</p>
        </div>
        <Button nativeButton={false} render={<Link href="/teams/new" />} className="px-3"><IconPlus /> Create a team</Button>
      </div>

      <InvitationNotice notice={invitations} returnTo="/teams" />

      <Section title="Your teams">
        <ul>
          {teams.map((team) => {
            const headcount = headcountFor(counts, team.id);
            return (
              <li key={team.id} className="border-b last:border-b-0">
                <Link href={`/teams/${team.slug}`} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/60">
                  <TeamIcon team={team} viewerId={session.user.id} size={28} />
                  <span className="min-w-0 flex-1 truncate text-md font-medium">{team.name}</span>
                  {team.personal ? <Badge variant="secondary">Personal</Badge> : null}
                  <span className="w-20 text-right text-sm text-muted-foreground">{roleLabel(team.role)}</span>
                  <span className="w-24 text-right text-sm text-muted-foreground">{peopleCountLabel(headcount.people)}</span>
                  <span className="hidden w-20 text-right text-sm text-muted-foreground sm:block">{agentCountLabel(headcount.agents)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>
    </main>
  );
}
