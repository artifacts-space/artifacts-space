import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Connections } from "@/components/app/connections";
import { ConfirmAddressNotice } from "@/components/auth/confirm-address-notice";
import { addressStateOf } from "@/lib/auth/address-state-query";
import { mayCreateAccess } from "@/lib/auth/confirmed-address-rules";
import { listConnectedApps } from "@/lib/oauth/clients";
import { getSession } from "@/lib/session";
import { siteOrigin } from "@/lib/site-origin";
import { listApiTokens } from "@/lib/tokens";

export const metadata: Metadata = { title: "Connections" };
// Reads the signed-in session, so it renders per request.
export const instant = false;

export default async function ConnectionsPage() {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  const [tokens, apps, address] = await Promise.all([listApiTokens(session.user.id), listConnectedApps(session.user.id), addressStateOf(session.user.id)]);
  // Only a confirmed address may add tokens or approve apps (confirmed-address-rules.ts); read from the database, not the cookie.
  const notice = mayCreateAccess(address) ? null : <ConfirmAddressNotice email={session.user.email} purpose="add tokens and connect apps" returnTo="/app/connections" />;
  return <Connections initialTokens={tokens} initialApps={apps} origin={siteOrigin()} notice={notice} />;
}
