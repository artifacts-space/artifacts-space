import { describe, expect, it } from "vitest";

import { frameNotes, waitingWord } from "./frame-notes";
import { pageMessages } from "./rules";

/** A stand-in for a page frame: the window it holds and the origin it loads from. */
interface FakeFrame {
  window: object;
  origin: string | null;
}

const host = "https://page-1.pages.example";
const ready = { type: pageMessages.ready };
const opened = { type: pageMessages.opened };

function setUp() {
  const notes = frameNotes<FakeFrame>({ windowOf: (frame) => frame.window, originOf: (frame) => frame.origin });
  const frame: FakeFrame = { window: {}, origin: host };
  const said = (data: unknown, from: Partial<{ source: unknown; origin: string }> = {}) => {
    notes.note([frame], { data, source: frame.window, origin: host, ...from });
  };
  return { notes, frame, said };
}

describe("waitingWord", () => {
  it("should read the two words a frame document waits on", () => {
    expect(waitingWord(ready)).toBe("ready");
    expect(waitingWord(opened)).toBe("opened");
  });

  it("should read no word when the message is anything else", () => {
    for (const data of [null, undefined, "ready", 1, {}, { type: pageMessages.pong }, { type: pageMessages.shown }, { type: pageMessages.escape }]) {
      expect(waitingWord(data)).toBeNull();
    }
  });
});

describe("frameNotes", () => {
  it("should hand back the word a frame said when its own side was not listening", () => {
    const { notes, frame, said } = setUp();
    said(ready);
    expect(notes.listen(frame)).toBe("ready");
  });

  it("should hand a note back once", () => {
    const { notes, frame, said } = setUp();
    said(opened);
    expect(notes.listen(frame)).toBe("opened");
    notes.stop(frame);
    expect(notes.listen(frame)).toBeNull();
  });

  it("should not note a word when the frame's own side listens: that side heard it", () => {
    const { notes, frame, said } = setUp();
    expect(notes.listen(frame)).toBeNull();
    said(ready);
    notes.stop(frame);
    expect(notes.listen(frame)).toBeNull();
  });

  it("should note a word again when the frame's own side stopped listening", () => {
    const { notes, frame, said } = setUp();
    notes.listen(frame);
    notes.stop(frame);
    said(ready);
    expect(notes.listen(frame)).toBe("ready");
  });

  it("should keep the last word when a frame said two unheard: it is the word of the document the frame holds now", () => {
    const { notes, frame, said } = setUp();
    said(ready);
    said(opened);
    expect(notes.listen(frame)).toBe("opened");
    notes.stop(frame);
    said(opened);
    said(ready);
    expect(notes.listen(frame)).toBe("ready");
  });

  it("should never note a word when it comes from another window", () => {
    const { notes, frame, said } = setUp();
    said(ready, { source: {} });
    said(ready, { source: null });
    expect(notes.listen(frame)).toBeNull();
  });

  it("should never note a word when it comes from another origin, even from the frame's own window", () => {
    const { notes, frame, said } = setUp();
    said(ready, { origin: "https://elsewhere.example" });
    said(ready, { origin: "null" });
    expect(notes.listen(frame)).toBeNull();
  });

  it("should never note a word for a frame that loads from nowhere", () => {
    const { notes, said, frame } = setUp();
    frame.origin = null;
    said(ready);
    expect(notes.listen(frame)).toBeNull();
  });

  it("should note nothing when the message is not a waiting word", () => {
    const { notes, frame, said } = setUp();
    said({ type: pageMessages.pong, id: "1" });
    said({ type: pageMessages.shown });
    expect(notes.listen(frame)).toBeNull();
  });

  it("should keep each frame's note apart when two frames wait", () => {
    const notes = frameNotes<FakeFrame>({ windowOf: (frame) => frame.window, originOf: (frame) => frame.origin });
    const first: FakeFrame = { window: {}, origin: host };
    const second: FakeFrame = { window: {}, origin: host };
    notes.note([first, second], { data: opened, source: second.window, origin: host });
    expect(notes.listen(first)).toBeNull();
    expect(notes.listen(second)).toBe("opened");
  });
});
