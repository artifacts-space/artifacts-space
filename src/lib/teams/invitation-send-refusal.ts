import { AsyncLocalStorage } from "node:async_hooks";

import { type APIError, isAPIError } from "better-auth/api";

import { UNDELIVERABLE_ADDRESS_CODE } from "@/lib/auth/undeliverable-address";
import { INVITATION_BUDGET_CODE } from "@/lib/email/budget-rules";

/**
 * Carries a refused invitation email out of Better Auth. Better Auth 1.7
 * runs `sendInvitationEmail` through `runInBackgroundOrAwait`, which logs and
 * swallows whatever it throws, so `createInvitation` returns as if the email
 * went out. The teams plugin notes a refusal here (an APIError from
 * sendTeamInvitationEmail: an address that cannot receive mail, or the daily
 * budget), and the caller that wrapped the call reads it back. The note lives
 * only for the one call it wraps.
 *
 * This works only while Better Auth awaits the send inside the call. With
 * `advanced.backgroundTasks.handler` set, the email is sent after the call
 * returns, the refusal is noted too late, and the inviter is told the
 * invitation went out. Do not set that handler without moving this hand-off.
 */

/** The refusals the inviter is told about at once. Any other failure is noted as `failed`, and the invitation stays, marked as not delivered. */
const refusalCodes: ReadonlySet<string> = new Set([UNDELIVERABLE_ADDRESS_CODE, INVITATION_BUDGET_CODE]);

/** True when `error` is one of the two refusals to show: an address that cannot receive mail, or the daily budget. */
export function isInvitationSendRefusal(error: unknown): error is APIError {
  if (!isAPIError(error)) return false;
  const code: unknown = error.body?.code;
  return typeof code === "string" && refusalCodes.has(code);
}


interface SendOutcome {
  refusal: APIError | null;
  /** The email did not go out, for any reason: a refusal, or Sendir down or not set up. */
  failed: boolean;
}

const outcomes = new AsyncLocalStorage<SendOutcome>();

/**
 * Notes a failed invitation email when a caller is listening: every failure
 * as `failed`, so the invitation can be marked as not delivered, and a
 * refusal to show as `refusal` too. Nothing is noted without a caller.
 */
export function noteInvitationSendRefusal(error: unknown): void {
  const outcome = outcomes.getStore();
  if (!outcome) return;
  outcome.failed = true;
  if (isInvitationSendRefusal(error)) outcome.refusal = error;
}

/**
 * Runs `call` and returns its result with the refusal the invitation email
 * met inside it, if any, and whether the email failed for any reason.
 */
export async function withInvitationSendRefusal<T>(call: () => Promise<T>): Promise<{ result: T; refusal: APIError | null; failed: boolean }> {
  const outcome: SendOutcome = { refusal: null, failed: false };
  const result = await outcomes.run(outcome, call);
  return { result, refusal: outcome.refusal, failed: outcome.failed };
}
