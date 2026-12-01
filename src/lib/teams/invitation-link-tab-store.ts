import { isInvitationLinkToken } from "./invitation-link-rules";

/*
 * Where an invitation page keeps its link secret once the address bar no
 * longer shows it (invitation-link-gate.tsx): the tab's sessionStorage,
 * keyed by the invitation, so a reload in the same tab still opens the
 * link, and nothing outlives the tab. Storage can be missing or throw (a
 * private window, blocked site data); every call then does nothing, and the
 * page leaves the secret in the address instead. Client-safe.
 */

/** The part of Storage these helpers use. */
export type TabStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storeKey(invitationId: string): string {
  return `invitation-link:${invitationId}`;
}

/** This tab's sessionStorage, or null when the browser refuses it. */
export function tabStore(): TabStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The secret this tab kept for the invitation, or null when it kept none (or one of the wrong shape). */
export function keptInvitationLinkToken(store: TabStore | null, invitationId: string): string | null {
  try {
    const value = store?.getItem(storeKey(invitationId)) ?? null;
    return value !== null && isInvitationLinkToken(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps the secret for this tab. True only when it reads back, so the caller may take it out of the address. */
export function keepInvitationLinkToken(store: TabStore | null, invitationId: string, token: string): boolean {
  try {
    store?.setItem(storeKey(invitationId), token);
    return keptInvitationLinkToken(store, invitationId) === token;
  } catch {
    return false;
  }
}

/** Forgets the secret this tab kept for the invitation, once it has done its work. */
export function forgetInvitationLinkToken(store: TabStore | null, invitationId: string): void {
  try {
    store?.removeItem(storeKey(invitationId));
  } catch {
    // Nothing to forget in a browser that refuses storage.
  }
}
