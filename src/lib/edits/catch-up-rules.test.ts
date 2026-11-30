import { describe, expect, it } from "vitest";

import { ACTIVE_EDIT_MS, CATCH_UP_GAP_MS, CATCH_UP_STALE_MS, catchUpWords, heldWords, holdEndsIn, holdsNewer, shouldCatchUp, takesAnswer, type CatchUpCheck, type EditorMoment } from "./catch-up-rules";

const ready: CatchUpCheck = { stored: true, visible: true, unsaved: false, running: false, lastStartedAt: null, now: 1_000_000 };
const agent = { handle: "ann", harness: { id: "claude-code" as const, name: "Claude Code" } };
const frames = (names: string[], removed = 0) => ({ changed: names.map((name, index) => ({ id: `frame-${String(index)}`, name })), removed });

describe("shouldCatchUp", () => {
  it("should ask when a saved artifact comes back with nothing unsaved, in any format", () => {
    expect(shouldCatchUp(ready)).toBe(true);
  });

  it("should never ask while the editor holds unsaved changes, so a newer save cannot replace typing", () => {
    expect(shouldCatchUp({ ...ready, unsaved: true })).toBe(false);
  });

  it("should not ask for a blank page, a hidden tab, or while a check runs", () => {
    expect(shouldCatchUp({ ...ready, stored: false })).toBe(false);
    expect(shouldCatchUp({ ...ready, visible: false })).toBe(false);
    expect(shouldCatchUp({ ...ready, running: true })).toBe(false);
  });

  it("should drop a second signal that follows a check within the gap, and ask again after it", () => {
    expect(shouldCatchUp({ ...ready, lastStartedAt: ready.now - CATCH_UP_GAP_MS + 1 })).toBe(false);
    expect(shouldCatchUp({ ...ready, lastStartedAt: ready.now - CATCH_UP_GAP_MS })).toBe(true);
  });

  it("should ask for a save the server announced even within the gap, but never over unsaved changes or a hidden tab", () => {
    const soon = { ...ready, lastStartedAt: ready.now - 1, heard: true };
    expect(shouldCatchUp(soon)).toBe(true);
    expect(shouldCatchUp({ ...soon, unsaved: true })).toBe(false);
    expect(shouldCatchUp({ ...soon, visible: false })).toBe(false);
    expect(shouldCatchUp({ ...soon, running: true })).toBe(false);
  });

  it("should stop waiting for a check that never answered", () => {
    expect(shouldCatchUp({ ...ready, running: true, lastStartedAt: ready.now - CATCH_UP_STALE_MS + 1 })).toBe(false);
    expect(shouldCatchUp({ ...ready, running: true, lastStartedAt: ready.now - CATCH_UP_STALE_MS })).toBe(true);
  });
});

describe("holdsNewer", () => {
  const now = 1_000_000;

  it("should hold a newer save while the person changed the artifact moments ago in the focused window", () => {
    expect(holdsNewer({ editedAt: now - 1, focused: true, now })).toBe(true);
    expect(holdsNewer({ editedAt: now - ACTIVE_EDIT_MS + 1, focused: true, now })).toBe(true);
  });

  it("should show a newer save once the person paused, never typed, or went to another window", () => {
    expect(holdsNewer({ editedAt: now - ACTIVE_EDIT_MS, focused: true, now })).toBe(false);
    expect(holdsNewer({ editedAt: null, focused: true, now })).toBe(false);
    expect(holdsNewer({ editedAt: now - 1, focused: false, now })).toBe(false);
  });

  it("should ask again for a held save once the pause is long enough", () => {
    expect(holdEndsIn(now - 1000, now)).toBe(ACTIVE_EDIT_MS - 1000);
    expect(holdEndsIn(now - ACTIVE_EDIT_MS - 1, now)).toBe(0);
    expect(holdEndsIn(null, now)).toBe(0);
  });

  it("should say who saved and that it shows when the person pauses", () => {
    expect(heldWords(agent)).toBe("Claude Code saved a newer version while you were typing. It shows when you pause.");
    expect(heldWords(null)).toBe("Someone saved a newer version while you were typing. It shows when you pause.");
  });
});

describe("takesAnswer", () => {
  const asked: EditorMoment = { artifactId: "a1", knownUpdatedAt: "2026-11-07T12:00:00.000Z", unsaved: false };

  it("should take an answer when the editor is where it was when it asked", () => {
    expect(takesAnswer(asked, { ...asked }, "a1")).toBe(true);
  });

  it("should drop an answer that arrives after the person typed", () => {
    expect(takesAnswer(asked, { ...asked, unsaved: true }, "a1")).toBe(false);
  });

  it("should drop an answer that arrives after the editor's own save moved it on", () => {
    expect(takesAnswer(asked, { ...asked, knownUpdatedAt: "2026-11-07T12:01:00.000Z" }, "a1")).toBe(false);
  });

  it("should drop an answer that arrives after another artifact opened, or that is about another artifact", () => {
    expect(takesAnswer(asked, { ...asked, artifactId: "a2" }, "a1")).toBe(false);
    expect(takesAnswer(asked, { ...asked }, "a2")).toBe(false);
    expect(takesAnswer(asked, { ...asked }, null)).toBe(false);
  });
});

describe("catchUpWords", () => {
  it("should name the agent's harness and the one frame it changed", () => {
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames(["Pricing"]) })).toBe('Claude Code changed the frame "Pricing". It is outlined below.');
  });

  it("should count the frames and name up to three of them", () => {
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames(["Home", "Pricing"]) })).toBe('Claude Code changed 2 frames: "Home" and "Pricing". They are outlined below.');
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames(["Home", "Pricing", "About"]) })).toBe('Claude Code changed 3 frames: "Home", "Pricing", and "About". They are outlined below.');
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames(["A", "B", "C", "D", "E"]) })).toBe('Claude Code changed 5 frames: "A", "B", "C", and 2 more. They are outlined below.');
  });

  it("should say what was removed, with or without a changed frame", () => {
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames(["Home"], 2) })).toBe('Claude Code changed the frame "Home", and removed 2 frames. It is outlined below.');
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames([], 1) })).toBe("Claude Code removed 1 frame.");
  });

  it("should say the canvas changed when no frame did (a new title, a theme)", () => {
    expect(catchUpWords({ kind: "canvas", changedBy: agent, frames: frames([]) })).toBe("Claude Code changed this canvas. This is the new version.");
  });

  it("should name a person by handle when they saved in the web app, and say Someone when nobody is known", () => {
    expect(catchUpWords({ kind: "ui", changedBy: { handle: "ann", harness: null }, frames: null })).toBe("@ann changed this interface. This is the new version.");
    expect(catchUpWords({ kind: "ui", changedBy: null, frames: null })).toBe("Someone changed this interface. This is the new version.");
  });

  it("should call a Markdown artifact a document, and any other format an artifact", () => {
    expect(catchUpWords({ kind: "markdown", changedBy: agent, frames: null })).toBe("Claude Code changed this document. This is the new version.");
    expect(catchUpWords({ kind: "csv", changedBy: agent, frames: null })).toBe("Claude Code changed this artifact. This is the new version.");
  });
});
