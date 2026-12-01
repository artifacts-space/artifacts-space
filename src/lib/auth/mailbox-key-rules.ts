/**
 * Which inbox an email address reaches, for matching an invitation or a
 * sign-in to a person. Pure and client-safe.
 *
 * Gmail ignores dots and anything after `+` in the part before the @, and
 * `googlemail.com` is the same service, so `kim.smith@gmail.com`,
 * `kimsmith@gmail.com`, `kim.smith+work@gmail.com`, and
 * `kimsmith@googlemail.com` all reach one inbox. Only those two domains are
 * loosened: at any other provider `a.b@` and `ab@` can be two different
 * people, so their addresses stay exactly as typed, apart from letter case.
 *
 * The database keeps the same key in a generated `mailbox_key` column on
 * `user` and `team_invitation`, computed by the SQL function `mailbox_key`
 * (drizzle/0055_mailbox_key_function.sql). The two must agree on every
 * address; `mailbox-key.db.test.ts` checks them side by side.
 */

/** The domains that are Gmail. */
const gmailDomains = new Set(["gmail.com", "googlemail.com"]);

/** The address split at its last @, lowercased, or null when it has none. */
function addressParts(email: string): { local: string; domain: string } | null {
  const lowered = email.toLowerCase();
  const at = lowered.lastIndexOf("@");
  if (at < 0) return null;
  return { local: lowered.slice(0, at), domain: lowered.slice(at + 1) };
}

/** Whether an address is a Gmail address, the only kind whose spellings mailboxKey merges. */
export function isGmailAddress(email: string): boolean {
  const parts = addressParts(email);
  return parts !== null && gmailDomains.has(parts.domain);
}

/**
 * The inbox an address reaches. For `gmail.com` and `googlemail.com`: the
 * part before the @ lowercased, with every dot and anything from the first
 * `+` dropped, at `gmail.com`. Every other address: lowercased, nothing else
 * changed. The SQL function `mailbox_key` (drizzle/0055) is its twin and
 * backs the stored `mailbox_key` columns, so a change to this rule also
 * replaces that function and drops and re-adds those columns in one
 * migration; otherwise older rows keep their old keys and stop matching.
 */
export function mailboxKey(email: string): string {
  const parts = addressParts(email);
  if (!parts || !gmailDomains.has(parts.domain)) return email.toLowerCase();
  const beforePlus = parts.local.split("+")[0] ?? "";
  return `${beforePlus.replaceAll(".", "")}@gmail.com`;
}

/** Whether two addresses reach the same inbox. */
export function sameMailbox(a: string, b: string): boolean {
  return mailboxKey(a) === mailboxKey(b);
}

/** An account as a sign-in lookup by mailbox finds it. */
export interface MailboxAccount {
  email: string;
  emailVerified: boolean;
}

/**
 * The address to sign in with instead of `email`, or null to keep it: when
 * `email` is a Gmail address and an account with a confirmed address
 * reaches the same inbox under another spelling, sign in to that account
 * rather than create a second one or reach an unconfirmed one. `accounts`
 * are the accounts with the same mailbox key, as accountsAtMailbox orders
 * them: confirmed ones first, the exact address first among them, then
 * oldest. So the first confirmed one is the exact address when that is
 * confirmed, else the oldest. Keep that order: the lookup is capped, and it
 * is what keeps a confirmed account in the list.
 *
 * A confirmed account at the exact address keeps it. An unconfirmed account
 * at the exact address gives way to a confirmed account at the same inbox:
 * nobody has proved they own the unconfirmed one (a GitHub sign-in with an
 * unverified address can make it), and the person who holds the inbox
 * already has the confirmed one. An unconfirmed account is never chosen for
 * another spelling. With no confirmed account, the address is kept.
 */
export function mailboxSpelling(email: string, accounts: readonly MailboxAccount[]): string | null {
  if (!isGmailAddress(email)) return null;
  const lowered = email.toLowerCase();
  const confirmed = accounts.filter((account) => account.emailVerified && sameMailbox(account.email, email));
  if (confirmed.some((account) => account.email.toLowerCase() === lowered)) return null;
  return confirmed[0]?.email ?? null;
}
