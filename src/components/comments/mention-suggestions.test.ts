import { describe, expect, it } from "vitest";

import { hintMessage, MENTIONS_LOADING, MENTIONS_PRIVATE, MENTIONS_UNAVAILABLE } from "./mention-suggestions";

const known = { isSelf: false, hasCandidates: false, list: "ready", isPrivate: false } as const;

describe("hintMessage", () => {
  it("should say the artifact is private when it is, whether or not its author can be mentioned", () => {
    expect(hintMessage({ ...known, isPrivate: true })).toBe(MENTIONS_PRIVATE);
    expect(hintMessage({ ...known, isPrivate: true, hasCandidates: true })).toBe(MENTIONS_PRIVATE);
  });

  it("should not call the artifact private while the list loads or could not be loaded", () => {
    // The list in hand may be from before the artifact was shared.
    expect(hintMessage({ ...known, isPrivate: true, list: "loading" })).toBe(MENTIONS_LOADING);
    expect(hintMessage({ ...known, isPrivate: true, list: "unavailable" })).toBe(MENTIONS_UNAVAILABLE);
  });

  it("should say nobody can be mentioned yet, or that nothing matches, when the artifact is shared", () => {
    expect(hintMessage(known)).toContain("No one to mention here yet.");
    expect(hintMessage({ ...known, hasCandidates: true })).toContain("No match.");
  });

  it("should say a typed handle is the writer's own before anything else", () => {
    expect(hintMessage({ ...known, isSelf: true, isPrivate: true })).toContain("That is you.");
  });
});
