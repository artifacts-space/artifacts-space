import { describe, expect, it } from "vitest";

import { invitationLinkPath, invitationLinkPlan, invitationLinkRefusal, invitationLinkState, isInvitationLinkToken, readInvitationLinkToken, type InvitationLinkFacts, type InvitationLinkViewer } from "./invitation-link-rules";
import { hashInvitationLinkToken, newInvitationLinkToken } from "./invitation-link-token";

const now = new Date("2026-11-30T12:00:00.000Z");
const open: InvitationLinkFacts = { email: "Ann@Example.com", status: "pending", expiresAt: new Date("2026-12-05T12:00:00.000Z"), linkUsed: false };
const ann: InvitationLinkViewer = { email: "ann@example.com", emailVerified: true, isMember: false };
const bob: InvitationLinkViewer = { email: "bob@example.com", emailVerified: true, isMember: false };

describe("invitation link secrets", () => {
  it("should make a new 43-character secret each time and store only a different value", () => {
    const first = newInvitationLinkToken();
    const second = newInvitationLinkToken();
    expect(isInvitationLinkToken(first)).toBe(true);
    expect(first).not.toBe(second);
    expect(hashInvitationLinkToken(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInvitationLinkToken(first)).not.toContain(first);
  });

  it("should put the secret in the fragment, where no request carries it", () => {
    const token = newInvitationLinkToken();
    const url = new URL(invitationLinkPath("inv 1", token), "https://artifacts.space");
    expect(url.pathname).toBe("/invitations/inv%201");
    expect(url.search).toBe("");
    expect(readInvitationLinkToken(url.hash)).toBe(token);
  });

  it("should read no secret when the fragment has none or one of the wrong shape", () => {
    expect(readInvitationLinkToken("")).toBeNull();
    expect(readInvitationLinkToken("#block=abc")).toBeNull();
    expect(readInvitationLinkToken("#key=short")).toBeNull();
    expect(readInvitationLinkToken(`#key=${"a".repeat(42)}!`)).toBeNull();
  });
});

describe("invitationLinkState", () => {
  it("should offer to join when signed out or signed in as the invited address in any letter case", () => {
    expect(invitationLinkState(open, null, now)).toBe("join");
    expect(invitationLinkState(open, ann, now)).toBe("join");
    expect(invitationLinkState(open, { ...ann, emailVerified: false }, now)).toBe("join");
  });

  it("should ask for a choice when signed in as another address", () => {
    expect(invitationLinkState(open, bob, now)).toBe("switch");
  });

  it("should offer to join a signed-in Gmail spelling of the invited inbox, and nothing looser at other domains", () => {
    expect(invitationLinkState({ ...open, email: "kim.smith@gmail.com" }, { ...ann, email: "kimsmith+x@googlemail.com" }, now)).toBe("join");
    expect(invitationLinkState({ ...open, email: "kim.smith@gmail.com" }, { ...ann, email: "Kim.Smith@gmail.com", emailVerified: false }, now)).toBe("join");
    expect(invitationLinkState({ ...open, email: "a.b@company.com" }, { ...ann, email: "ab@company.com" }, now)).toBe("switch");
    expect(invitationLinkState({ ...open, email: "a.b@company.com" }, { ...ann, email: "a.b+x@company.com" }, now)).toBe("switch");
  });

  it("should ask for a choice when signed in to an unconfirmed account at another Gmail spelling of the invited inbox", () => {
    // Join would sign in as the invited address and leave this account, so the person chooses it.
    expect(invitationLinkState({ ...open, email: "kim.smith@gmail.com" }, { ...ann, email: "kimsmith@gmail.com", emailVerified: false }, now)).toBe("switch");
  });

  it("should open nothing when the id and secret matched no invitation", () => {
    expect(invitationLinkState(null, null, now)).toBe("dead");
    expect(invitationLinkState(null, ann, now)).toBe("dead");
  });

  it("should open nothing when the link was used while the invitation is still open", () => {
    expect(invitationLinkState({ ...open, linkUsed: true }, null, now)).toBe("dead");
  });

  it("should say the invitation closed when it expired, was used, canceled, or declined", () => {
    expect(invitationLinkState({ ...open, expiresAt: now }, null, now)).toBe("expired");
    expect(invitationLinkState({ ...open, status: "accepted", linkUsed: true }, null, now)).toBe("used");
    expect(invitationLinkState({ ...open, status: "canceled" }, bob, now)).toBe("canceled");
    expect(invitationLinkState({ ...open, status: "rejected" }, null, now)).toBe("declined");
  });

  it("should say the viewer is in the team before anything else", () => {
    expect(invitationLinkState({ ...open, status: "accepted" }, { ...ann, isMember: true }, now)).toBe("member");
  });
});

describe("invitationLinkPlan", () => {
  it("should sign in as the invited address when signed out", () => {
    expect(invitationLinkPlan("join", null, false)).toEqual({ kind: "sign-in", endCurrentSession: false });
  });

  it("should join as the viewer when they are already the confirmed invited address", () => {
    expect(invitationLinkPlan("join", ann, false)).toEqual({ kind: "accept" });
  });

  it("should sign in again to confirm the address when the viewer is the invited address unconfirmed", () => {
    expect(invitationLinkPlan("join", { ...ann, emailVerified: false }, false)).toEqual({ kind: "sign-in", endCurrentSession: true });
  });

  it("should never switch accounts unless the person chose to", () => {
    expect(invitationLinkPlan("switch", bob, false)).toEqual({ kind: "refuse", state: "switch" });
    expect(invitationLinkPlan("switch", bob, true)).toEqual({ kind: "sign-in", endCurrentSession: true });
  });

  it("should refuse every closed or dead link, whatever the choice", () => {
    for (const state of ["dead", "member", "used", "expired", "canceled", "declined"] as const) {
      expect(invitationLinkPlan(state, null, true)).toEqual({ kind: "refuse", state });
      expect(invitationLinkRefusal(state)).not.toBe("");
    }
  });
});
