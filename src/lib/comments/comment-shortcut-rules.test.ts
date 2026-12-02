import { describe, expect, it } from "vitest";

import { commentShortcut, isCommentShortcut, type ShortcutPress } from "./comment-shortcut-rules";

const press = (key: string, modifiers: Partial<ShortcutPress> = {}): ShortcutPress => ({
  key,
  code: `Key${key.toUpperCase()}`,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  repeat: false,
  ...modifiers,
});

describe("isCommentShortcut on Apple systems", () => {
  it("should match when ⌘⌥M is pressed, whatever letter ⌥ turns the key into", () => {
    expect(isCommentShortcut(press("m", { metaKey: true, altKey: true }), true)).toBe(true);
    expect(isCommentShortcut(press("µ", { code: "KeyM", metaKey: true, altKey: true }), true)).toBe(true);
  });

  it("should not match when a modifier is missing or another one is held", () => {
    expect(isCommentShortcut(press("m", { metaKey: true }), true)).toBe(false);
    expect(isCommentShortcut(press("µ", { code: "KeyM", altKey: true }), true)).toBe(false);
    expect(isCommentShortcut(press("m", { metaKey: true, altKey: true, shiftKey: true }), true)).toBe(false);
    expect(isCommentShortcut(press("m", { metaKey: true, altKey: true, ctrlKey: true }), true)).toBe(false);
  });

  it("should not match when the keys are another platform's shortcut", () => {
    expect(isCommentShortcut(press("m", { ctrlKey: true, altKey: true }), true)).toBe(false);
  });

  it("should not match when another key is pressed", () => {
    expect(isCommentShortcut(press("n", { metaKey: true, altKey: true }), true)).toBe(false);
  });
});

describe("isCommentShortcut elsewhere", () => {
  it("should match when Ctrl+Alt+M is pressed, with Caps Lock on too", () => {
    expect(isCommentShortcut(press("m", { ctrlKey: true, altKey: true }), false)).toBe(true);
    expect(isCommentShortcut(press("M", { ctrlKey: true, altKey: true }), false)).toBe(true);
  });

  it("should not match when AltGr+M types a character", () => {
    // Windows reports AltGr as Ctrl+Alt; the key is the character it types.
    expect(isCommentShortcut(press("µ", { code: "KeyM", ctrlKey: true, altKey: true }), false)).toBe(false);
  });

  it("should match by the key's letter, not its place, when the layout moves M", () => {
    expect(isCommentShortcut(press("m", { code: "Semicolon", ctrlKey: true, altKey: true }), false)).toBe(true);
    expect(isCommentShortcut(press(",", { code: "KeyM", ctrlKey: true, altKey: true }), false)).toBe(false);
  });

  it("should not match when a modifier is missing or another one is held", () => {
    expect(isCommentShortcut(press("m", { ctrlKey: true }), false)).toBe(false);
    expect(isCommentShortcut(press("m", { altKey: true }), false)).toBe(false);
    expect(isCommentShortcut(press("m", { ctrlKey: true, altKey: true, shiftKey: true }), false)).toBe(false);
    expect(isCommentShortcut(press("m", { metaKey: true, altKey: true }), false)).toBe(false);
  });
});

describe("isCommentShortcut on every platform", () => {
  it("should not match when the key repeats or an input method is composing", () => {
    expect(isCommentShortcut(press("m", { ctrlKey: true, altKey: true, repeat: true }), false)).toBe(false);
    expect(isCommentShortcut(press("m", { metaKey: true, altKey: true, isComposing: true }), true)).toBe(false);
  });
});

describe("commentShortcut", () => {
  it("should name the keys with symbols and words when on an Apple system", () => {
    expect(commentShortcut(true)).toEqual({ keys: ["⌘", "⌥", "M"], label: "⌘⌥M", aria: "Meta+Alt+M", words: "Command Option M" });
  });

  it("should name the keys with Ctrl and Alt when elsewhere", () => {
    expect(commentShortcut(false)).toEqual({ keys: ["Ctrl", "Alt", "M"], label: "Ctrl+Alt+M", aria: "Control+Alt+M", words: "Control Alt M" });
  });
});
