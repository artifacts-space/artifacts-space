import { describe, expect, it } from "vitest";

import { destinationLabel, homeDestinations, homeMoveChoice, mayMoveHome } from "./home-move-menu-rules";
import { homeTeamOf } from "./home-move-rules";

const own = { id: "t-own", slug: "me", name: "Me", personal: true };
const acme = { id: "t-acme", slug: "acme", name: "Acme", personal: false };
const globex = { id: "t-globex", slug: "globex", name: "Globex", personal: false };
const teams = [own, acme, globex];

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

describe("homeDestinations", () => {
  it("should list Personal and every shared team, with Personal current when the artifact is private", () => {
    const places = homeDestinations({ visibility: "private", teamId: null }, teams);
    expect(places).toEqual([
      { team: null, current: true },
      { team: acme, current: false },
      { team: globex, current: false },
    ]);
  });

  it("should mark the team an artifact is shared through as current", () => {
    const places = homeDestinations({ visibility: "team", teamId: globex.id }, teams);
    expect(places.filter((place) => place.current).map((place) => place.team)).toEqual([globex]);
  });

  it("should mark Personal current when a link is approved by the personal team", () => {
    const places = homeDestinations({ visibility: "link", teamId: own.id }, teams);
    expect(places.filter((place) => place.current).map((place) => place.team)).toEqual([null]);
  });

  it("should list nothing when the viewer is in no shared team", () => {
    expect(homeDestinations({ visibility: "private", teamId: null }, [own])).toEqual([]);
  });

  it("should never list the personal team as a place of its own", () => {
    const places = homeDestinations({ visibility: "private", teamId: null }, teams);
    expect(places.map((place) => place.team?.id ?? null)).not.toContain(own.id);
  });
});

describe("homeMoveChoice", () => {
  it("should share a private artifact with the team it moves to", () => {
    expect(homeMoveChoice({ visibility: "private" }, acme, teams)).toEqual({ visibility: "team", teamId: acme.id });
  });

  it("should share a team artifact with the other team it moves to", () => {
    expect(homeMoveChoice({ visibility: "team" }, globex, teams)).toEqual({ visibility: "team", teamId: globex.id });
  });

  it("should keep a public artifact public, approved by the team, when it moves into a team", () => {
    expect(homeMoveChoice({ visibility: "public" }, acme, teams)).toEqual({ visibility: "public", teamId: acme.id });
  });

  it("should make a team artifact private when it moves back to Personal", () => {
    expect(homeMoveChoice({ visibility: "team" }, null, teams)).toEqual({ visibility: "private", teamId: null });
  });

  it("should keep a link artifact's link, approved by the personal team, when it moves back to Personal", () => {
    expect(homeMoveChoice({ visibility: "link" }, null, teams)).toEqual({ visibility: "link", teamId: own.id });
  });

  it("should make a link artifact private when it moves to Personal and the viewer has no personal team", () => {
    expect(homeMoveChoice({ visibility: "link" }, null, [acme])).toEqual({ visibility: "private", teamId: null });
  });

  it("should give a change whose home is the place picked, for every level and place", () => {
    for (const visibility of ["private", "team", "link", "public"] as const) {
      const before = { visibility, teamId: visibility === "private" ? null : globex.id };
      for (const target of [null, acme, globex]) {
        const after = homeMoveChoice(before, target, teams);
        expect(homeTeamOf(after, teams)?.id ?? null, `${visibility} to ${destinationLabel(target)}`).toBe(target?.id ?? null);
      }
    }
  });
});

describe("destinationLabel", () => {
  it("should name Personal and a team by its name", () => {
    expect(destinationLabel(null)).toBe("Personal");
    expect(destinationLabel(acme)).toBe("Acme");
  });
});
