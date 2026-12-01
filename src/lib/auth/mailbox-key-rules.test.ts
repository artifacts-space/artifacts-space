import { describe, expect, it } from "vitest";

import { mailboxKeyCases } from "./mailbox-key-cases";
import { isGmailAddress, mailboxKey, mailboxSpelling, sameMailbox } from "./mailbox-key-rules";

describe("mailboxKey", () => {
  it("should give every case its expected key", () => {
    for (const [address, key] of mailboxKeyCases) expect(mailboxKey(address), address).toBe(key);
  });

  it("should match every Gmail spelling of one inbox", () => {
    for (const spelling of ["kimsmith@gmail.com", "kim.smith+work@gmail.com", "kimsmith@googlemail.com", "KIM.SMITH@GMAIL.COM"]) {
      expect(sameMailbox("kim.smith@gmail.com", spelling), spelling).toBe(true);
    }
  });

  it("should never match two Gmail inboxes", () => {
    expect(sameMailbox("kim.smith@gmail.com", "kim.smyth@gmail.com")).toBe(false);
    expect(sameMailbox("kim.smith@gmail.com", "kimsmith2@gmail.com")).toBe(false);
  });

  it("should keep dots and + tags at every other domain, where they can be other people", () => {
    expect(sameMailbox("a.b@company.com", "ab@company.com")).toBe(false);
    expect(sameMailbox("a.b@company.com", "a.b+x@company.com")).toBe(false);
    expect(sameMailbox("a.b@company.com", "A.B@Company.com")).toBe(true);
    expect(sameMailbox("kim@gmail.com", "kim@gmail.com.evil.com")).toBe(false);
  });

  it("should know Gmail only by the domain after the last @", () => {
    expect(isGmailAddress("kim@GoogleMail.com")).toBe(true);
    expect(isGmailAddress("kim@gmail.com.evil.com")).toBe(false);
    expect(isGmailAddress("gmail.com")).toBe(false);
  });
});

describe("mailboxSpelling", () => {
  const kim = { email: "kim.smith@gmail.com", emailVerified: true };

  it("should sign in with a confirmed account's spelling of the same Gmail inbox", () => {
    expect(mailboxSpelling("kimsmith+x@googlemail.com", [kim])).toBe("kim.smith@gmail.com");
  });

  it("should keep the address when a confirmed account has it exactly, apart from case", () => {
    expect(mailboxSpelling("KimSmith@gmail.com", [{ email: "kimsmith@gmail.com", emailVerified: true }, kim])).toBeNull();
  });

  it("should keep the address when an unconfirmed account has it exactly and no account at the inbox is confirmed", () => {
    expect(mailboxSpelling("kimsmith@gmail.com", [{ email: "kimsmith@gmail.com", emailVerified: false }, { ...kim, emailVerified: false }])).toBeNull();
  });

  it("should choose the confirmed account at the same Gmail inbox when an unconfirmed account has the exact address", () => {
    expect(mailboxSpelling("KimSmith@gmail.com", [kim, { email: "kimsmith@gmail.com", emailVerified: false }])).toBe("kim.smith@gmail.com");
  });

  it("should never choose an unconfirmed account", () => {
    expect(mailboxSpelling("kimsmith@gmail.com", [{ ...kim, emailVerified: false }])).toBeNull();
  });

  it("should take the first confirmed account when several share the inbox", () => {
    expect(mailboxSpelling("kimsmith@gmail.com", [{ email: "kim.smith+old@gmail.com", emailVerified: true }, kim, { ...kim, emailVerified: false }])).toBe("kim.smith+old@gmail.com");
  });

  it("should never choose anything for an address at another domain", () => {
    expect(mailboxSpelling("ab@company.com", [{ email: "a.b@company.com", emailVerified: true }])).toBeNull();
    expect(mailboxSpelling("ab@company.com", [{ email: "ab@company.com", emailVerified: true }])).toBeNull();
  });

  it("should ignore an account the lookup returned for another inbox", () => {
    expect(mailboxSpelling("kimsmith@gmail.com", [{ email: "kim.smyth@gmail.com", emailVerified: true }])).toBeNull();
  });
});
