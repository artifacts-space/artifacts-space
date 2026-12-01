/*
 * Test data only (imported by mailbox-key-rules.test.ts and mailbox-key.db.test.ts):
 * addresses and the inbox key each must have, so the TypeScript mailboxKey
 * and the SQL function mailbox_key are held to one list.
 */

/** Addresses and the key each must have; mailbox-key.db.test.ts checks the SQL function gives the same. */
export const mailboxKeyCases: readonly (readonly [string, string])[] = [
  ["kim.smith@gmail.com", "kimsmith@gmail.com"],
  ["kimsmith@gmail.com", "kimsmith@gmail.com"],
  ["Kim.Smith+work@Gmail.com", "kimsmith@gmail.com"],
  ["kimsmith@googlemail.com", "kimsmith@gmail.com"],
  ["k.i.m.s.m.i.t.h+a+b@GOOGLEMAIL.COM", "kimsmith@gmail.com"],
  ["+tag@gmail.com", "@gmail.com"],
  ["a.b@company.com", "a.b@company.com"],
  ["A.B+x@Company.com", "a.b+x@company.com"],
  ["ab@company.com", "ab@company.com"],
  ["kim.smith@gmail.com.evil.com", "kim.smith@gmail.com.evil.com"],
  ["kim.smith@notgmail.com", "kim.smith@notgmail.com"],
  ["kim.smith@mail.gmail.com", "kim.smith@mail.gmail.com"],
  ["\"Odd@Local\"@gmail.com", "\"odd@local\"@gmail.com"],
  ["no-at-sign", "no-at-sign"],
  ["trailing@", "trailing@"],
];
