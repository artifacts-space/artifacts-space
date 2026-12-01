import { describe, expect, it, vi } from "vitest";

import { googleMailboxProfile } from "./gmail-mailbox-sign-in";

/*
 * Google's profile mapping for one account per Gmail inbox. Only an address
 * Google verified may borrow a confirmed account's spelling: an unverified
 * one must reach nothing, before any lookup, whatever Better Auth's later
 * checks would do. The account lookup is the boundary and is stubbed.
 */

const confirmedKim = [{ email: "kim.smith@gmail.com", emailVerified: true }];

describe("googleMailboxProfile", () => {
  it("should sign in with the confirmed account's spelling when Google verified another spelling of the inbox", async () => {
    const find = vi.fn(() => Promise.resolve(confirmedKim));

    expect(await googleMailboxProfile(find)({ email: "kimsmith@gmail.com", email_verified: true })).toEqual({ email: "kim.smith@gmail.com" });
  });

  it("should borrow nothing and look nothing up when Google did not verify the address", async () => {
    const find = vi.fn(() => Promise.resolve(confirmedKim));
    const mapProfile = googleMailboxProfile(find);

    for (const emailVerified of [false, undefined]) {
      expect(await mapProfile({ email: "kimsmith@gmail.com", email_verified: emailVerified }), String(emailVerified)).toEqual({});
    }
    expect(find).not.toHaveBeenCalled();
  });

  it("should leave the address as Google sent it when no confirmed account reaches the inbox", async () => {
    const find = vi.fn(() => Promise.resolve([{ email: "kim.smith@gmail.com", emailVerified: false }]));

    expect(await googleMailboxProfile(find)({ email: "kimsmith@gmail.com", email_verified: true })).toEqual({});
  });
});
