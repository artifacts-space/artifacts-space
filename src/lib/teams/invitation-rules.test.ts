import { describe, expect, it } from "vitest";

import { UNDELIVERED_INVITATION_NOTE, invitationPageState, invitationRefusal, invitationRowStatus, inviteeNotice, inviteMode, sentInvitationNote, showsTeam, teamWorkspacePath, visibleInvitations, type InvitationFacts, type InvitationViewer } from "./invitation-rules";

const now = new Date("2026-11-11T12:00:00Z");
const later = new Date("2026-11-18T12:00:00Z");
const earlier = new Date("2026-11-10T12:00:00Z");
const invite = (extra: Partial<InvitationFacts> = {}): InvitationFacts => ({ email: "Ann@Example.com", status: "pending", expiresAt: later, ...extra });
const ann: InvitationViewer = { email: "ann@example.com", emailVerified: true, isMember: false };
const bob: InvitationViewer = { email: "bob@example.com", emailVerified: true, isMember: false };

describe("invitationPageState", () => {
  it("should offer to join when the open invitation is addressed to the viewer, ignoring case", () => {
    expect(invitationPageState(invite(), ann, now)).toBe("open");
  });

  it("should offer to join when the viewer's address is another Gmail spelling of the invited inbox", () => {
    for (const spelling of ["kimsmith@gmail.com", "kim.smith+work@gmail.com", "kimsmith@googlemail.com"]) {
      expect(invitationPageState(invite({ email: "kim.smith@gmail.com" }), { ...ann, email: spelling }, now), spelling).toBe("open");
    }
  });

  it("should say the invitation went elsewhere when only dots or a + tag match at any other domain, or the Gmail inbox differs", () => {
    for (const [invited, viewer] of [["a.b@company.com", "ab@company.com"], ["a.b@company.com", "a.b+x@company.com"], ["kim.smith@gmail.com", "kim.smyth@gmail.com"]] as const) {
      expect(invitationPageState(invite({ email: invited }), { ...ann, email: viewer }, now), viewer).toBe("other-email");
    }
  });

  it("should say the invitation went elsewhere, and never show the team, when another account opens it", () => {
    for (const status of ["pending", "accepted", "canceled", "rejected"]) {
      const state = invitationPageState(invite({ status }), bob, now);
      expect(state).toBe("other-email");
      expect(showsTeam(state, true)).toBe(false);
    }
    expect(invitationPageState(invite({ expiresAt: earlier }), bob, now)).toBe("other-email");
  });

  it("should send a viewer who is already in the team to the team, whoever the invitation was for", () => {
    expect(invitationPageState(invite({ status: "accepted" }), { ...ann, isMember: true }, now)).toBe("member");
    expect(invitationPageState(invite(), { ...bob, isMember: true }, now)).toBe("member");
  });

  it("should name why an invitation to the viewer is closed", () => {
    expect(invitationPageState(invite({ status: "accepted" }), ann, now)).toBe("used");
    expect(invitationPageState(invite({ status: "canceled" }), ann, now)).toBe("canceled");
    expect(invitationPageState(invite({ status: "rejected" }), ann, now)).toBe("declined");
    expect(invitationPageState(invite({ expiresAt: earlier }), ann, now)).toBe("expired");
    expect(invitationPageState(invite({ expiresAt: now }), ann, now)).toBe("expired");
  });

  it("should never offer to join an expired or closed invitation", () => {
    for (const facts of [invite({ expiresAt: earlier }), invite({ status: "canceled" }), invite({ status: "accepted" }), invite({ status: "weird" })]) {
      expect(invitationPageState(facts, ann, now)).not.toBe("open");
    }
  });

  it("should ask the viewer to confirm their address when it is not verified", () => {
    expect(invitationPageState(invite(), { ...ann, emailVerified: false }, now)).toBe("verify");
  });

  it("should report a missing invitation without showing a team", () => {
    expect(invitationPageState(null, ann, now)).toBe("missing");
    expect(showsTeam("missing", true)).toBe(false);
    expect(showsTeam("expired", true)).toBe(true);
  });

  it("should hide the team from an unconfirmed account even when its email matches, in every state", () => {
    const unconfirmed = { ...ann, emailVerified: false };
    for (const facts of [invite(), invite({ expiresAt: earlier }), invite({ status: "canceled" }), invite({ status: "accepted" }), invite({ status: "rejected" })]) {
      const state = invitationPageState(facts, unconfirmed, now);
      expect(showsTeam(state, unconfirmed.emailVerified), state).toBe(false);
    }
  });

  it("should show the team to a member whether or not their address is confirmed", () => {
    expect(showsTeam("member", false)).toBe(true);
  });
});

describe("inviteMode", () => {
  it("should create when nothing is open, resend at the same role, and replace at another role", () => {
    expect(inviteMode(null, "member")).toBe("new");
    expect(inviteMode("member", "member")).toBe("resend");
    expect(inviteMode("member", "admin")).toBe("replace");
  });
});

describe("invitationRefusal", () => {
  it("should name the address when the person is already in the team", () => {
    expect(invitationRefusal("USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", "ann@example.com")).toBe("ann@example.com is already in this team.");
  });

  it("should explain a full team and an unconfirmed address in plain words", () => {
    expect(invitationRefusal("ORGANIZATION_MEMBERSHIP_LIMIT_REACHED")).toMatch(/full/);
    expect(invitationRefusal("EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION")).toMatch(/Confirm your email/);
  });

  it("should name the address to check when it cannot receive mail", () => {
    expect(invitationRefusal("EMAIL_UNDELIVERABLE", "ann@exmaple.com")).toBe("We can't send email to ann@exmaple.com. Check it for a typo.");
  });

  it("should keep the default message for codes it does not know", () => {
    expect(invitationRefusal(undefined)).toBeNull();
    expect(invitationRefusal("SOMETHING_ELSE")).toBeNull();
  });
});

describe("teamWorkspacePath", () => {
  it("should open the team's workspace, not its settings page", () => {
    expect(teamWorkspacePath("north-wind")).toBe("/app?team=north-wind");
  });
});

describe("visibleInvitations", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 10, n));
  const row = (email: string, created: number, expired: boolean) => ({ email, createdAt: day(created), expired });
  const newest = (entries: [string, number][]) => new Map(entries.map(([email, created]) => [email, day(created)]));

  it("should show every open invitation, even two to the same address, so the inviter can cancel either", () => {
    const rows = [row("ann@example.com", 3, false), row("ann@example.com", 5, false)];
    expect(visibleInvitations(rows, newest([["ann@example.com", 5]])).map((item) => item.createdAt)).toEqual([day(5), day(3)]);
  });

  it("should show an expired invitation only while it is the newest one to that address", () => {
    const rows = [row("late@example.com", 2, true), row("late@example.com", 1, true), row("again@example.com", 1, true), row("again@example.com", 4, false)];
    const shown = visibleInvitations(rows, newest([["late@example.com", 2], ["again@example.com", 4]]));
    expect(shown.map((item) => [item.email, item.createdAt.getUTCDate()])).toEqual([["again@example.com", 4], ["late@example.com", 2]]);
  });

  it("should not bring an older expired invitation back when the newest one was removed", () => {
    const rows = [row("gone@example.com", 1, true)];
    // The newest invitation to this address (day 2) was canceled, so it is not in rows.
    expect(visibleInvitations(rows, newest([["gone@example.com", 2]]))).toEqual([]);
  });

  it("should match addresses whatever their letter case", () => {
    expect(visibleInvitations([row("Late@Example.com", 2, true)], newest([["late@example.com", 2]]))).toHaveLength(1);
  });
});

describe("inviteeNotice", () => {
  const waiting = [{ id: "inv-1", teamName: "Caresola" }, { id: "inv-2", teamName: "Northwind" }];

  it("should hand the invitations to join when the viewer has confirmed the invited address", () => {
    expect(inviteeNotice(waiting, { email: "kim@example.com", emailVerified: true })).toEqual({ kind: "open", invitations: waiting });
  });

  it("should name no team, inviter, or role when the viewer's address is not confirmed", () => {
    const notice = inviteeNotice(waiting, { email: "kim@example.com", emailVerified: false });
    expect(notice).toEqual({ kind: "verify", email: "kim@example.com" });
    expect(JSON.stringify(notice)).not.toMatch(/Caresola|Northwind|inv-/);
  });

  it("should say nothing when no invitation waits, confirmed or not", () => {
    expect(inviteeNotice([], { email: "kim@example.com", emailVerified: true })).toEqual({ kind: "none" });
    expect(inviteeNotice([], { email: "kim@example.com", emailVerified: false })).toEqual({ kind: "none" });
  });
});

describe("invitationRowStatus", () => {
  it("should say when an open invitation's email did not go out", () => {
    expect(invitationRowStatus({ expired: false, delivered: false }, "Dec 7, 2026")).toBe("Email not sent · expires Dec 7, 2026");
  });

  it("should say expired before anything else when the link stopped working", () => {
    expect(invitationRowStatus({ expired: true, delivered: false }, "Nov 20, 2026")).toBe("Expired Nov 20, 2026");
    expect(invitationRowStatus({ expired: true, delivered: true }, "Nov 20, 2026")).toBe("Expired Nov 20, 2026");
  });

  it("should say invited when the email went out and the link works", () => {
    expect(invitationRowStatus({ expired: false, delivered: true }, "Dec 7, 2026")).toBe("Invited · expires Dec 7, 2026");
  });
});

describe("sentInvitationNote", () => {
  it("should warn the inviter when the email did not go out, whatever the send was", () => {
    for (const resent of [true, false]) {
      expect(sentInvitationNote({ resent, delivered: false })).toEqual({ text: UNDELIVERED_INVITATION_NOTE, warning: true });
      expect(sentInvitationNote({ resent, delivered: false }, true).warning).toBe(true);
    }
  });

  it("should confirm a send, a resend, and a new link for an expired invitation when the email went out", () => {
    expect(sentInvitationNote({ resent: false, delivered: true })).toEqual({ text: "Invitation sent.", warning: false });
    expect(sentInvitationNote({ resent: true, delivered: true })).toEqual({ text: "Invitation sent again.", warning: false });
    expect(sentInvitationNote({ resent: false, delivered: true }, true)).toEqual({ text: "New invitation sent.", warning: false });
  });
});
