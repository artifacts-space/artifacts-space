import { describe, expect, it } from "vitest";

import { canViewArtifact } from "@/lib/access-rules";
import { artifactVisibilities, commentSettings, type ArtifactVisibility, type CommentSetting } from "@/lib/artifact-types";
import { canSeeComments, commentsAfterSharing, decideCommentSetting } from "@/lib/comments/setting-rules";
import { defaultRoleCapabilities } from "@/lib/teams/capability-rules";

import { agentAllowsChoice, commentsNote, destinationLabel, homeDestinations, homeMoveChoice, mayMoveHome, type MoveSubject, type MoveTeam } from "./home-move-menu-rules";
import { homeTeamOf } from "./home-move-rules";

const team = (id: string, name: string, options: { personal?: boolean; approval?: boolean; role?: "owner" | "member" } = {}): MoveTeam => {
  const role = options.role ?? "member";
  return { id, slug: id, name, personal: options.personal ?? false, teamSharingNeedsApproval: options.approval ?? false, roleKey: role, kind: "person", capabilities: defaultRoleCapabilities[role] };
};

const own = team("t-own", "Me", { personal: true, role: "owner" });
const acme = team("t-acme", "Acme");
const globex = team("t-globex", "Globex", { approval: true });
const initech = team("t-initech", "Initech", { role: "owner" });
const teams = [own, acme, globex, initech];

/** An artifact the viewer wrote, with comments for its author. */
function subject(visibility: ArtifactVisibility, teamId: string | null, comments: CommentSetting = "team", extra: Partial<MoveSubject> = {}): MoveSubject {
  return { authorId: "u-1", visibility, teamId: visibility === "private" ? null : teamId, comments, ...extra };
}

describe("mayMoveHome", () => {
  it("should let the author move an artifact", () => {
    expect(mayMoveHome({ authorId: "u-1" }, "u-1")).toBe(true);
  });

  it("should let the person who added the agent that wrote it move it", () => {
    expect(mayMoveHome({ authorId: "agent-1", actsForAuthor: true }, "u-1")).toBe(true);
  });

  it("should not let a teammate who did not write it move it when they view it in the team's workspace", () => {
    expect(mayMoveHome({ authorId: "u-2" }, "u-1")).toBe(false);
    expect(mayMoveHome({ authorId: "u-2", actsForAuthor: false }, "u-1")).toBe(false);
  });
});

describe("agentAllowsChoice", () => {
  const agentArtifact = { authorId: "agent-1", actsForAuthor: true, agentTeamId: acme.id };

  it("should let the author share through any team", () => {
    expect(agentAllowsChoice({ authorId: "u-1" }, { visibility: "team", teamId: globex.id })).toBe(true);
  });

  it("should let the person who added an agent share its artifact through the agent's team, or make it private", () => {
    expect(agentAllowsChoice(agentArtifact, { visibility: "team", teamId: acme.id })).toBe(true);
    expect(agentAllowsChoice(agentArtifact, { visibility: "private", teamId: null })).toBe(true);
  });

  it("should refuse another team, or the personal team, for an agent's artifact, as the server does", () => {
    expect(agentAllowsChoice(agentArtifact, { visibility: "team", teamId: globex.id })).toBe(false);
    expect(agentAllowsChoice(agentArtifact, { visibility: "link", teamId: own.id })).toBe(false);
  });

  it("should refuse every team when the agent's team is not known", () => {
    expect(agentAllowsChoice({ authorId: "agent-1", actsForAuthor: true }, { visibility: "team", teamId: acme.id })).toBe(false);
  });
});

describe("homeDestinations", () => {
  it("should list Personal and every shared team, with Personal current when the artifact is private", () => {
    const places = homeDestinations(subject("private", null), teams);
    expect(places.map((place) => [place.team?.id ?? null, place.current])).toEqual([[null, true], [acme.id, false], [globex.id, false], [initech.id, false]]);
  });

  it("should mark the team an artifact is shared through as current", () => {
    const places = homeDestinations(subject("team", globex.id), teams);
    expect(places.filter((place) => place.current).map((place) => place.team)).toEqual([globex]);
  });

  it("should mark Personal current when a link is approved by the personal team", () => {
    const places = homeDestinations(subject("link", own.id), teams);
    expect(places.filter((place) => place.current).map((place) => place.team)).toEqual([null]);
  });

  it("should list nothing when the viewer is in no shared team", () => {
    expect(homeDestinations(subject("private", null), [own])).toEqual([]);
  });

  it("should list only Personal and the agent's team for an artifact an agent wrote", () => {
    const places = homeDestinations(subject("private", null, "team", { authorId: "agent-1", actsForAuthor: true, agentTeamId: acme.id }), teams);
    expect(places.map((place) => place.team?.id ?? null)).toEqual([null, acme.id]);
  });

  it("should list nothing for an agent's link artifact in its team, since keeping the link in Personal would be refused", () => {
    expect(homeDestinations(subject("link", acme.id, "team", { authorId: "agent-1", actsForAuthor: true, agentTeamId: acme.id }), teams)).toEqual([]);
  });
});

describe("homeMoveChoice", () => {
  it("should share a private artifact with the team it moves to", () => {
    expect(homeMoveChoice(subject("private", null), acme, teams)).toMatchObject({ visibility: "team", teamId: acme.id });
  });

  it("should keep a public artifact public, approved by the team, when it moves into a team", () => {
    expect(homeMoveChoice(subject("public", own.id), acme, teams)).toMatchObject({ visibility: "public", teamId: acme.id });
  });

  it("should make a team artifact private when it moves back to Personal", () => {
    expect(homeMoveChoice(subject("team", acme.id), null, teams)).toMatchObject({ visibility: "private", teamId: null });
  });

  it("should keep a link artifact's link, approved by the personal team, when it moves back to Personal", () => {
    expect(homeMoveChoice(subject("link", acme.id), null, teams)).toMatchObject({ visibility: "link", teamId: own.id });
  });

  it("should make a link artifact private when it moves to Personal and the viewer has no personal team", () => {
    expect(homeMoveChoice(subject("link", acme.id), null, [acme])).toMatchObject({ visibility: "private", teamId: null });
  });

  it("should keep comments off, and keep them on for the team, when an artifact moves", () => {
    expect(homeMoveChoice(subject("link", acme.id, "off"), null, teams).comments).toBe("off");
    expect(homeMoveChoice(subject("link", acme.id, "team"), null, teams).comments).toBe("team");
  });

  it("should keep comments open to anyone signed in where the viewer may open them in the team", () => {
    expect(homeMoveChoice(subject("public", own.id, "signed_in"), initech, teams).comments).toBe("signed_in");
    expect(homeMoveChoice(subject("public", acme.id, "signed_in"), null, teams).comments).toBe("signed_in");
  });

  it("should ask for team members' comments instead of waiting for an approval to open them to anyone signed in", () => {
    expect(homeMoveChoice(subject("public", own.id, "signed_in"), acme, teams).comments).toBe("team");
  });

  it("should give a change whose home is the place picked, for every level and place", () => {
    for (const visibility of artifactVisibilities) {
      const before = subject(visibility, globex.id);
      for (const target of [null, acme, globex]) {
        const after = homeMoveChoice(before, target, teams);
        expect(homeTeamOf(after, teams)?.id ?? null, `${visibility} to ${destinationLabel(target)}`).toBe(target?.id ?? null);
      }
    }
  });
});

/** Who can read and write the comments, by the real access and comments rules, for people the cases can tell apart. */
const people = ["u-1", "acme-member", "globex-member", "initech-member", "stranger"] as const;
const memberOf: Record<string, string | null> = { "u-1": null, "acme-member": acme.id, "globex-member": globex.id, "initech-member": initech.id, stranger: null };

function commenters(state: { visibility: ArtifactVisibility; teamId: string | null; comments: CommentSetting }): string {
  return people
    .filter((person) => {
      // The author is in their personal team and reads their own work either way.
      const isTeamMember = person === "u-1" ? state.teamId === own.id : state.teamId !== null && memberOf[person] === state.teamId;
      const canView = canViewArtifact({ userId: "u-1", visibility: state.visibility, teamId: state.teamId }, { userId: person, isTeamMember });
      return canSeeComments(state.comments, { canViewArtifact: canView, isAuthor: person === "u-1", isTeamMember });
    })
    .join(",");
}

describe("comments after a row move", () => {
  const cases = artifactVisibilities.flatMap((visibility) =>
    commentSettings.flatMap((comments) => [null, own.id, acme.id, initech.id].flatMap((teamId) =>
      (visibility === "team" && (teamId === null || teamId === own.id)) || (visibility !== "private" && teamId === null) ? [] : [subject(visibility, teamId, comments)],
    )),
  );

  it("should never leave the comments it asks for waiting for an approval, so the move is never held back by them", () => {
    for (const before of cases) {
      for (const target of [null, acme, globex, initech]) {
        const choice = homeMoveChoice(before, target, teams);
        const approver = teams.find((item) => item.id === choice.teamId) ?? null;
        const sameTeam = choice.teamId === before.teamId;
        const outcome = decideCommentSetting({ current: before.comments, next: choice.comments, sameTeam, team: approver, member: approver, actor: "person" });
        expect(outcome, `${before.visibility}/${before.comments} to ${destinationLabel(target)}`).toBe("apply");
        expect(commentsAfterSharing({ current: before.comments, requested: choice.comments, sameTeam, next: { visibility: choice.visibility, teamPersonal: approver?.personal ?? null } })).toBe(choice.comments);
      }
    }
  });

  it("should say so whenever a move changes who can read and write the comments, and only then", () => {
    for (const before of cases) {
      for (const target of [null, acme, globex, initech]) {
        const after = homeMoveChoice(before, target, teams);
        const label = `${before.visibility}/${before.teamId ?? "none"}/${before.comments} to ${destinationLabel(target)}`;
        const widens = commenters(after).split(",").some((person) => person !== "" && !commenters(before).split(",").includes(person));
        if (widens) expect(commentsNote(before, after, teams), `${label} widens`).not.toBeNull();
        expect(commentsNote(before, after, teams) !== null, label).toBe(commenters(before) !== commenters(after));
      }
    }
  });

  it("should tell the team it can read the comments when a private artifact with comments moves into it", () => {
    const before = subject("private", null, "team");
    expect(commentsNote(before, homeMoveChoice(before, acme, teams), teams)).toBe("People in Acme can read and write its comments now.");
  });

  it("should say the comments are only the author's when a team artifact moves back to Personal", () => {
    const before = subject("team", acme.id, "team");
    expect(commentsNote(before, homeMoveChoice(before, null, teams), teams)).toBe("Only you can read and write its comments now.");
  });

  it("should say nothing when comments are off before and after", () => {
    const before = subject("team", acme.id, "off");
    expect(commentsNote(before, homeMoveChoice(before, null, teams), teams)).toBeNull();
  });
});
