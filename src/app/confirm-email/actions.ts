"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { networkKey } from "@/lib/abuse/network-key";
import { hitRateLimits, rateLimitMessage } from "@/lib/abuse/rate-limit";
import { actionErrorMessage } from "@/lib/action-errors";
import type { ActionResult } from "@/lib/artifact-types";
import { addressStateOf } from "@/lib/auth/address-state-query";
import { mayCreateAccess } from "@/lib/auth/confirmed-address-rules";
import { magicLinkChecks } from "@/lib/auth/magic-link-limits";
import { getAuth } from "@/lib/auth/server";
import { safeNextPath } from "@/lib/safe-next";
import { getSession } from "@/lib/session";

const returnToSchema = z.string().max(4000);

/** What the button tells the person: where the link went, or that nothing was needed. */
export interface ConfirmationLinkSent {
  email: string;
  alreadyConfirmed: boolean;
}

/**
 * Emails a sign-in link to the signed-in account's own address, which
 * confirms it when followed, and comes back to `returnTo`. It sends only
 * to the account's stored address, never one from the request, and counts
 * against the same per-network and per-inbox limits as the sign-in form:
 * an unconfirmed account may not hold the inbox, so it must not be able to
 * flood it. A confirmed account is told so and nothing is sent.
 */
export async function sendConfirmationLinkAction(returnTo: string): Promise<ActionResult<ConfirmationLinkSent>> {
  try {
    const session = await getSession();
    if (!session) redirect("/sign-in");
    const { email } = session.user;
    if (mayCreateAccess(await addressStateOf(session.user.id))) return { success: true, data: { email, alreadyConfirmed: true } };
    const requestHeaders = await headers();
    const refusal = await hitRateLimits(magicLinkChecks(networkKey(requestHeaders), email));
    if (refusal) return { success: false, error: rateLimitMessage(refusal.name, refusal.retryAfterSeconds) };
    const callbackURL = safeNextPath(returnToSchema.parse(returnTo)) ?? "/app";
    await getAuth().api.signInMagicLink({ body: { email, callbackURL }, headers: requestHeaders });
    return { success: true, data: { email, alreadyConfirmed: false } };
  } catch (error) {
    return { success: false, error: actionErrorMessage(error, "The link could not be sent. Try again.") };
  }
}
