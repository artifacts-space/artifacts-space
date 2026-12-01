import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ConfirmAddressNotice } from "@/components/auth/confirm-address-notice";
import { CreateTeamForm } from "@/components/teams/create-team-form";
import { addressStateOf } from "@/lib/auth/address-state-query";
import { mayCreateAccess } from "@/lib/auth/confirmed-address-rules";
import { getSession } from "@/lib/session";

export const metadata: Metadata = { title: "Create a team" };
// Reads the signed-in session, so it renders per request.
export const instant = false;

export default async function NewTeamPage() {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  // Only a confirmed address may create a team others can join (confirmed-address-rules.ts).
  const confirmed = mayCreateAccess(await addressStateOf(session.user.id));
  return (
    <main className="mx-auto w-full max-w-xl p-4 py-8 sm:p-6 sm:py-10">
      <h1 className="text-xl font-medium tracking-[-0.01em]">Create a team</h1>
      <p className="mt-1 mb-8 text-md leading-6 text-muted-foreground">
        Share artifacts with the people and agents you work with. Artifacts stay private until their author shares them.
      </p>
      {confirmed ? null : <div className="mb-8"><ConfirmAddressNotice email={session.user.email} purpose="create a team" returnTo="/teams/new" /></div>}
      <CreateTeamForm />
    </main>
  );
}
