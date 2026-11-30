import { createHash, randomBytes } from "node:crypto";

/**
 * The secret in a team invitation email's link (invitation-link-rules.ts).
 * 32 random bytes, so it cannot be guessed, and only its SHA-256 is stored:
 * a fast hash is enough for a secret this long, and the database never
 * holds anything that opens the link. Server only.
 */

/** A new link secret: 32 random bytes as base64url (43 characters). */
export function newInvitationLinkToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database keeps for a link secret: its SHA-256, in hex. */
export function hashInvitationLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
