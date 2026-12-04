import { describe, expect, it } from "vitest";

import { isPlaceholderTag, leadingPlaceholderTag } from "./placeholder-tags";

describe("isPlaceholderTag", () => {
  it.each(["<name>", "<your-token>", "<file id>", "<your api key>", "<Name>", "</name>", "<id >", "<text>", "<use>"])(
    "should read %s as a placeholder when its name is not an HTML element",
    (raw) => {
      expect(isPlaceholderTag(raw)).toBe(true);
    },
  );

  it.each(["<b>", "<B>", "</b>", "<div>", "<details open>", "<br>", "<span>", "<svg>", "<summary>", "<center>"])(
    "should leave %s as HTML when its name is an HTML element",
    (raw) => {
      expect(isPlaceholderTag(raw)).toBe(false);
    },
  );

  it.each(['<widget size="2">', "<widget size=2>", "<name/>", "<name />", "</name x>", "<https://example.com>", "<a@b.co>", "<1abc>", "<name> ", "<!-- c -->", "<name>x"])(
    "should leave %s alone when it is not one bare placeholder tag",
    (raw) => {
      expect(isPlaceholderTag(raw)).toBe(false);
    },
  );
});

describe("leadingPlaceholderTag", () => {
  it("should return the tag when the text starts with a placeholder", () => {
    expect(leadingPlaceholderTag('<name>" | Tells')).toBe("<name>");
  });

  it("should return null when the text starts with an HTML element", () => {
    expect(leadingPlaceholderTag("<b>bold</b>")).toBeNull();
  });

  it("should return null when the tag is not at the start", () => {
    expect(leadingPlaceholderTag("x <name>")).toBeNull();
  });
});
