import { z } from "zod";

/** A person's name as they type it: the same cap as a team's and an agent's name. */
export const PERSON_NAME_MAX_LENGTH = 80;

const EMPTY_MESSAGE = "Enter your name.";
const LONG_MESSAGE = `Use ${String(PERSON_NAME_MAX_LENGTH)} characters or fewer for your name.`;
const spaces = /\s+/g;
// Control and format characters (zero-width spaces, direction overrides) never belong in a name.
const invisible = /[\p{Cc}\p{Cf}]/gu;

/** A name as stored: NFC, line breaks and tabs as spaces, no other control or format characters, inner spaces collapsed, trimmed. "" when nothing is left. */
export function normalizePersonName(value: string): string {
  return value.normalize("NFC").replace(spaces, " ").replace(invisible, "").replace(spaces, " ").trim();
}

/**
 * A person's name at a boundary: normalized, then 1 to PERSON_NAME_MAX_LENGTH
 * characters. The input is capped before normalizing so a huge string is
 * refused without being processed. The text stays untrusted wherever it is
 * shown: it is plain text, never markup.
 */
export const personNameSchema = z
  .string()
  .max(PERSON_NAME_MAX_LENGTH * 2, LONG_MESSAGE)
  .transform(normalizePersonName)
  .pipe(z.string().min(1, EMPTY_MESSAGE).max(PERSON_NAME_MAX_LENGTH, LONG_MESSAGE));

/** What the web and MCP know of a person when they need one label for them. */
export interface PersonFacts {
  name?: string | null | undefined;
  username?: string | null | undefined;
  /** Pass only where the app already shows this person's email to the reader (the Members list, the person's own menu). */
  email?: string | null | undefined;
}

/**
 * The one label for a person: their name, else "@handle", else (only when the
 * caller passed an email, which it does only where the email is already shown)
 * the part of the address before "@". Null when nothing is left, so each place
 * words its own "someone". Accounts made by an emailed sign-in link had no
 * name until 1 Dec 2026, and some rows still have none.
 */
export function personLabel(person: PersonFacts): string | null {
  const name = person.name ? normalizePersonName(person.name) : "";
  if (name) return name;
  if (person.username) return `@${person.username}`;
  const local = person.email?.split("@")[0]?.trim() ?? "";
  return local || null;
}

/**
 * The line under a person's label in a list that shows their email: "@handle ·
 * email", less the handle when the label already is the handle, so a person
 * without a name does not read "@ada" twice.
 */
export function personDetail(person: PersonFacts): string {
  const handle = person.username && personLabel(person) !== `@${person.username}` ? `@${person.username}` : "";
  return [handle, person.email].filter(Boolean).join(" · ");
}
