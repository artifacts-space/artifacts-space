import { describe, expect, it } from "vitest";

import { rateLimits } from "@/lib/abuse/limits";

import { AGENT_LOOP_LIMIT, COMMENT_RATE_LIMITS } from "./config";
import {
  agentStreak,
  canChangeComment,
  canMuteInThread,
  canResolveComment,
  canUseComments,
  decideMentions,
  isAgentMuted,
  isLoopLimited,
  mentionRefusal,
  mentionTeamOf,
  refusalMessage,
  resolveRefusal,
  type MentionCandidate,
} from "./rules";

const teammate: MentionCandidate = {
  handle: "dana",
  userId: "u-dana",
  kind: "person",
  canView: true,
  isArtifactAuthor: false,
  sharesTeamWithWriter: true,
  outsideArtifactTeam: false,
  muted: false,
};
const reviewer: MentionCandidate = { ...teammate, handle: "reviewer", userId: "u-reviewer", kind: "agent" };

describe("comment permissions", () => {
  const reader = { canViewArtifact: true, isAuthor: false, isTeamMember: false };

  it("should let signed-in viewers who can view the artifact use comments when they are open to anyone signed in", () => {
    expect(canUseComments({ ...reader, signedIn: true, setting: "signed_in" })).toBe(true);
  });

  it("should refuse comments when the viewer is signed out or cannot view the artifact", () => {
    expect(canUseComments({ ...reader, signedIn: false, setting: "signed_in" })).toBe(false);
    expect(canUseComments({ ...reader, signedIn: true, setting: "signed_in", canViewArtifact: false })).toBe(false);
  });

  it("should refuse comments to everyone when comments are off", () => {
    expect(canUseComments({ signedIn: true, setting: "off", canViewArtifact: true, isAuthor: true, isTeamMember: true })).toBe(false);
  });

  it("should keep team-only comments to the author and team members", () => {
    expect(canUseComments({ ...reader, signedIn: true, setting: "team" })).toBe(false);
    expect(canUseComments({ ...reader, signedIn: true, setting: "team", isTeamMember: true })).toBe(true);
    expect(canUseComments({ ...reader, signedIn: true, setting: "team", isAuthor: true })).toBe(true);
  });

  it("should let only the author edit or delete a comment", () => {
    const live = { authorId: "a", deletedAt: null };
    expect(canChangeComment(live, "a")).toBe(true);
    expect(canChangeComment(live, "b")).toBe(false);
  });

  it("should refuse changes to deleted comments and comments whose author is gone", () => {
    expect(canChangeComment({ authorId: "a", deletedAt: new Date() }, "a")).toBe(false);
    expect(canChangeComment({ authorId: null, deletedAt: null }, "a")).toBe(false);
  });
});

describe("mentionTeamOf", () => {
  const mine = new Set(["team-a", "team-b", "personal-me"]);

  it.each(["team", "link", "public"])("should hold mentions inside the team when the artifact is shared through it by %s and the writer is in it", (visibility) => {
    expect(mentionTeamOf({ visibility, teamId: "team-a" }, true, mine)).toBe("team-a");
  });

  it("should hold mentions inside no team when the artifact is private, even with a team named on it", () => {
    expect(mentionTeamOf({ visibility: "private", teamId: "team-a" }, true, mine)).toBeNull();
  });

  it("should hold mentions inside no team when the artifact names no team or a personal one, so its home is Personal", () => {
    expect(mentionTeamOf({ visibility: "link", teamId: null }, false, mine)).toBeNull();
    expect(mentionTeamOf({ visibility: "link", teamId: "personal-me" }, false, mine)).toBeNull();
  });

  it("should hold mentions inside no team for a writer who is not in the artifact's team, so the team's members are never theirs to reach by it", () => {
    expect(mentionTeamOf({ visibility: "public", teamId: "team-z" }, true, mine)).toBeNull();
  });
});

describe("mention visibility", () => {
  it("should deliver a mention to a teammate who can view the artifact", () => {
    const result = decideMentions({ writerId: "me", candidates: [teammate], loopLimited: false });
    expect(result.deliver).toEqual([{ handle: "dana", userId: "u-dana", kind: "person" }]);
    expect(result.refused).toEqual([]);
  });

  it("should refuse a mention and say to share the artifact first when a teammate cannot view it", () => {
    const result = decideMentions({ writerId: "me", candidates: [{ ...teammate, canView: false }], loopLimited: false });
    expect(result.deliver).toEqual([]);
    expect(result.refused[0]?.reason).toBe("cannot_see");
    expect(result.refused[0]?.message).toMatch(/cannot see this artifact's comments yet\. Share the artifact with them/);
  });

  it("should refuse unknown handles with the same notice as people outside the writer's teams, whether or not they can view it", () => {
    const unknown = decideMentions({ writerId: "me", candidates: [{ ...teammate, userId: null, canView: false, sharesTeamWithWriter: false }], loopLimited: false });
    const strangerWhoCanView = decideMentions({ writerId: "me", candidates: [{ ...teammate, sharesTeamWithWriter: false }], loopLimited: false });
    const strangerWhoCannot = decideMentions({ writerId: "me", candidates: [{ ...teammate, sharesTeamWithWriter: false, canView: false }], loopLimited: false });
    expect([unknown, strangerWhoCanView, strangerWhoCannot].map((result) => result.refused[0]?.reason)).toEqual(["not_visible", "not_visible", "not_visible"]);
    expect(strangerWhoCanView.refused[0]?.message).toBe(unknown.refused[0]?.message);
    expect(strangerWhoCannot.refused[0]?.message).toBe(unknown.refused[0]?.message);
    expect(unknown.refused[0]?.message).toMatch(/exact @handle, not their name/);
  });

  it("should never deliver to a teammate who cannot view the artifact, nor to a handle without a user", () => {
    const candidates = [{ ...teammate, canView: false }, { ...teammate, handle: "ghost", userId: null }, { ...reviewer, canView: false }];
    expect(decideMentions({ writerId: "me", candidates, loopLimited: false }).deliver).toEqual([]);
    expect(candidates.map((candidate) => mentionRefusal(candidate, false))).toEqual(["cannot_see", "not_visible", "cannot_see"]);
  });

  it("should refuse strangers who can view a public artifact but share no team with the writer", () => {
    const stranger = { ...teammate, sharesTeamWithWriter: false };
    expect(decideMentions({ writerId: "me", candidates: [stranger], loopLimited: false }).refused[0]?.reason).toBe("not_visible");
  });

  it("should refuse the writer's teammate from another team when the artifact is shared inside the writer's team", () => {
    const fromAnotherTeam = { ...teammate, outsideArtifactTeam: true };
    const result = decideMentions({ writerId: "me", candidates: [fromAnotherTeam], loopLimited: false });
    expect(result.deliver).toEqual([]);
    expect(result.refused[0]?.reason).toBe("other_team");
    expect(result.refused[0]?.message).toBe("@dana was not notified. They are not in the team this artifact is shared in. A mention here reaches only that team's members and the artifact's author.");
  });

  it("should refuse a teammate from another team even when they can view the artifact, as a link or a public page lets them", () => {
    expect(mentionRefusal({ ...teammate, outsideArtifactTeam: true, canView: true }, false)).toBe("other_team");
    expect(mentionRefusal({ ...teammate, outsideArtifactTeam: true, canView: false }, false), "sharing it with them would not help, so it never says to").toBe("other_team");
  });

  it("should still deliver to the artifact's author when they are outside the team it is shared in", () => {
    const author = { ...teammate, isArtifactAuthor: true, outsideArtifactTeam: true };
    expect(decideMentions({ writerId: "me", candidates: [author], loopLimited: false }).deliver).toHaveLength(1);
  });

  it("should give a stranger outside the artifact's team the same notice as an unknown handle, never the other-team one", () => {
    const stranger = { ...teammate, sharesTeamWithWriter: false, outsideArtifactTeam: true };
    expect(mentionRefusal(stranger, false)).toBe("not_visible");
    expect(refusalMessage("dana", "not_visible")).not.toBe(refusalMessage("dana", "other_team"));
  });

  it("should deliver to the artifact's author even without a shared team", () => {
    const author = { ...teammate, sharesTeamWithWriter: false, isArtifactAuthor: true };
    expect(decideMentions({ writerId: "me", candidates: [author], loopLimited: false }).deliver).toHaveLength(1);
  });

  it("should ignore a mention of the writer", () => {
    const result = decideMentions({ writerId: "u-dana", candidates: [teammate], loopLimited: false });
    expect(result).toEqual({ deliver: [], refused: [] });
  });

  it("should refuse mentions past the per-comment cap", () => {
    const many = ["a1", "a2", "a3"].map((handle) => ({ ...teammate, handle, userId: `u-${handle}` }));
    const result = decideMentions({ writerId: "me", candidates: many, loopLimited: false, max: 2 });
    expect(result.deliver.map((item) => item.handle)).toEqual(["a1", "a2"]);
    expect(result.refused).toEqual([expect.objectContaining({ handle: "a3", reason: "too_many" })]);
  });
});

describe("mute decisions", () => {
  it("should treat an agent muted by its team or in the thread as muted", () => {
    expect(isAgentMuted({ teamMuted: true, threadMuted: false })).toBe(true);
    expect(isAgentMuted({ teamMuted: false, threadMuted: true })).toBe(true);
    expect(isAgentMuted({ teamMuted: false, threadMuted: false })).toBe(false);
  });

  it("should refuse mentions of a muted agent but not of people", () => {
    const result = decideMentions({ writerId: "me", candidates: [{ ...reviewer, muted: true }, teammate], loopLimited: false });
    expect(result.refused).toEqual([expect.objectContaining({ handle: "reviewer", reason: "muted" })]);
    expect(result.deliver.map((item) => item.handle)).toEqual(["dana"]);
  });

  it("should let the artifact author or the agent's teammates mute, and never agents", () => {
    expect(canMuteInThread({ viewerKind: "person", isArtifactAuthor: true, inAgentTeam: false })).toBe(true);
    expect(canMuteInThread({ viewerKind: "person", isArtifactAuthor: false, inAgentTeam: true })).toBe(true);
    expect(canMuteInThread({ viewerKind: "person", isArtifactAuthor: false, inAgentTeam: false })).toBe(false);
    expect(canMuteInThread({ viewerKind: "agent", isArtifactAuthor: true, inAgentTeam: true })).toBe(false);
  });
});

describe("agent loop limit", () => {
  it("should count agent comments at the end of the thread until a person", () => {
    expect(agentStreak(["agent", "agent", "person", "agent"])).toBe(2);
    expect(agentStreak(["person", "agent"])).toBe(0);
    expect(agentStreak([])).toBe(0);
  });

  it("should limit an agent once the thread ends with the configured number of agent comments", () => {
    expect(isLoopLimited({ writerKind: "agent", streakBefore: AGENT_LOOP_LIMIT })).toBe(true);
    expect(isLoopLimited({ writerKind: "agent", streakBefore: AGENT_LOOP_LIMIT - 1 })).toBe(false);
  });

  it("should never limit a person, whose post resets the streak", () => {
    expect(isLoopLimited({ writerKind: "person", streakBefore: AGENT_LOOP_LIMIT * 2 })).toBe(false);
  });

  it("should refuse agent mentions but still deliver person mentions when loop-limited", () => {
    const result = decideMentions({ writerId: "me", candidates: [reviewer, teammate], loopLimited: true });
    expect(result.refused).toEqual([expect.objectContaining({ handle: "reviewer", reason: "loop_limit" })]);
    expect(result.deliver.map((item) => item.handle)).toEqual(["dana"]);
  });
});

describe("comment rate limits", () => {
  it("should hold agents to stricter limits than people", () => {
    expect(rateLimits.agentCommentMinute.limit).toBeLessThan(rateLimits.personCommentMinute.limit);
    expect(rateLimits.agentCommentHour.limit).toBeLessThan(rateLimits.personCommentHour.limit);
  });

  it("should name a per-minute and a per-hour limit for each kind of author", () => {
    for (const names of Object.values(COMMENT_RATE_LIMITS)) {
      expect(names.map((name) => rateLimits[name].windowSeconds)).toEqual([60, 3600]);
    }
  });
});

describe("resolving a thread", () => {
  const topLevel = { parentId: null, deletedAt: null };
  const person = { viewerKind: "person" as const, canUseThread: true, comment: topLevel };

  it("should allow a person who may use the thread when the comment is top-level and not deleted", () => {
    expect(canResolveComment(person)).toBe(true);
    expect(resolveRefusal(person)).toBeNull();
  });

  it("should refuse an agent when it may use the thread", () => {
    expect(canResolveComment({ ...person, viewerKind: "agent" })).toBe(false);
    expect(resolveRefusal({ ...person, viewerKind: "agent" })).toMatch(/Only people/);
  });

  it("should refuse when the viewer is unknown", () => {
    expect(canResolveComment({ ...person, viewerKind: null })).toBe(false);
  });

  it("should refuse a person when they may not use the thread", () => {
    expect(canResolveComment({ ...person, canUseThread: false })).toBe(false);
  });

  it("should refuse when the comment is a reply", () => {
    expect(canResolveComment({ ...person, comment: { parentId: "c1", deletedAt: null } })).toBe(false);
    expect(resolveRefusal({ ...person, comment: { parentId: "c1", deletedAt: null } })).toMatch(/first comment/);
  });

  it("should refuse when the comment was deleted", () => {
    expect(canResolveComment({ ...person, comment: { parentId: null, deletedAt: new Date() } })).toBe(false);
  });
});
