import { describe, expect, it } from "vitest";

import { findSkippedHtml, skippedHtmlField, skippedHtmlNote } from "./skipped-html-rules";

describe("findSkippedHtml", () => {
  it("should find an inline tag in a table cell when the read view skips it", () => {
    const markdown = "| Piece | What |\n|---|---|\n| App | some <b>bold</b> text |\n";
    expect(findSkippedHtml(markdown)).toEqual([{ tag: "<b>", lines: [3] }]);
  });

  it("should find a block of HTML when it starts a line", () => {
    expect(findSkippedHtml("Intro\n\n<div class=\"x\">\nhello\n</div>\n")).toEqual([{ tag: "<div>", lines: [3] }]);
  });

  it("should list each tag once with every line when it repeats", () => {
    const markdown = "a <kbd>A</kbd>\n\nb <kbd>B</kbd> <kbd>C</kbd>\n\n<details>\n";
    expect(findSkippedHtml(markdown)).toEqual([
      { tag: "<kbd>", lines: [1, 3] },
      { tag: "<details>", lines: [5] },
    ]);
  });

  it("should not count a br tag when it is in a table cell", () => {
    expect(findSkippedHtml("| a |\n| --- |\n| one<br>two |\n")).toEqual([]);
  });

  it("should count a br tag when it is outside a table", () => {
    expect(findSkippedHtml("one<br>two\n")).toEqual([{ tag: "<br>", lines: [1] }]);
  });

  it("should not count a color comment when it ends a line", () => {
    expect(findSkippedHtml("Warm words <!-- color: red -->\n")).toEqual([]);
  });

  it("should not count an HTML comment when it is written to stay hidden", () => {
    expect(findSkippedHtml("<!-- a note for later -->\n\nText <!-- inline -->\n")).toEqual([]);
  });

  it("should count a tag that follows a comment when both are in one HTML block", () => {
    expect(findSkippedHtml("Intro\n\n<!-- note --><div>x</div>\n")).toEqual([{ tag: "<div>", lines: [3] }]);
  });

  it("should count a placeholder that follows a comment when the page skips them together", () => {
    expect(findSkippedHtml("<!-- note --><name>\n")).toEqual([{ tag: "<name>", lines: [1] }]);
  });

  it("should name HTML that is not a tag as HTML when it is a declaration or an instruction", () => {
    expect(findSkippedHtml("<!DOCTYPE html>\n\nText\n\n<?php echo 1; ?>\n")).toEqual([{ tag: "HTML", lines: [1, 5] }]);
  });

  it("should not count a comment left open when nothing follows it", () => {
    expect(findSkippedHtml("<!-- never closed\nstill the comment\n")).toEqual([]);
  });

  it("should not count a placeholder tag when its name is not an HTML element", () => {
    expect(findSkippedHtml('| a | b |\n|---|---|\n| x | post as "claude via <name>" |\n\nUse <file id> here.\n')).toEqual([]);
  });

  it("should not count tags when they are inside code", () => {
    expect(findSkippedHtml("Write `<div>` here.\n\n```html\n<div>x</div>\n```\n")).toEqual([]);
  });

  it("should return nothing when the text has no angle brackets", () => {
    expect(findSkippedHtml("# Plain\n\nJust text.\n")).toEqual([]);
  });
});

describe("skippedHtmlNote", () => {
  it("should return null when nothing is skipped", () => {
    expect(skippedHtmlNote([])).toBeNull();
  });

  it("should name the tag, its line, the editor's source block, and the fix when one tag is skipped", () => {
    const note = skippedHtmlNote([{ tag: "<div>", lines: [12] }]);
    expect(note).toContain("`<div>` (line 12)");
    expect(note).toContain("stays as Markdown source");
    expect(note).toContain("`\\<div>`");
  });

  it("should count the rest when more tags are skipped than it names", () => {
    const found = ["a1", "a2", "a3", "a4", "a5", "a6", "a7"].map((name, index) => ({ tag: `<${name}>`, lines: [index + 1] }));
    const note = skippedHtmlNote(found) ?? "";
    expect(note).toContain("`<a5>` (line 5) and 2 more tags");
    expect(note).not.toContain("<a6>");
  });

  it("should shorten the lines when a tag is on many", () => {
    expect(skippedHtmlNote([{ tag: "<b>", lines: [1, 2, 3, 4, 5] }])).toContain("(lines 1, 2, 3 and 2 more)");
  });

  it("should leave the editor out when the Markdown is a comment", () => {
    const note = skippedHtmlNote([{ tag: "<div>", lines: [1] }], "comment") ?? "";
    expect(note).toContain("Comments do not show raw HTML");
    expect(note).not.toContain("editor");
  });

  it("should say how to break a line when a br tag is skipped", () => {
    expect(skippedHtmlNote([{ tag: "<br>", lines: [1] }])).toContain("end the line with a backslash");
  });
});

describe("skippedHtmlField", () => {
  it("should be empty when no content was sent", () => {
    expect(skippedHtmlField(undefined)).toEqual({});
  });

  it("should be empty when the page shows all of the text", () => {
    expect(skippedHtmlField("Fine **text**.\n")).toEqual({});
  });

  it("should carry the note when the text has skipped HTML", () => {
    expect(skippedHtmlField("a <span>b</span>\n").skippedHtml).toContain("`<span>` (line 1)");
  });
});
