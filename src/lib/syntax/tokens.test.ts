import { describe, expect, it } from "vitest";

import { highlightCode } from "./highlight-server";
import { highlightLimits, kindFromColor, linesSpell, toSyntaxLines, withinHighlightLimits, type SyntaxLine } from "./tokens";

describe("kindFromColor", () => {
  it("should read the kind when the color is a syntax token variable", () => {
    expect(kindFromColor("var(--syntax-keyword)")).toBe("keyword");
  });

  it("should return null when the color is not a known syntax token", () => {
    expect(kindFromColor("var(--syntax-plain)")).toBeNull();
    expect(kindFromColor("#ff0000")).toBeNull();
    expect(kindFromColor(undefined)).toBeNull();
  });
});

describe("toSyntaxLines", () => {
  it("should merge neighbors of the same kind when building lines", () => {
    const lines = toSyntaxLines([
      [
        { content: "const", color: "var(--syntax-keyword)" },
        { content: " ", color: "var(--syntax-plain)" },
        { content: "x", color: "var(--syntax-plain)" },
        { content: " = ", color: "var(--syntax-punctuation)" },
        { content: "1", color: "var(--syntax-number)" },
      ],
    ]);
    expect(lines).toEqual([[
      { text: "const", kind: "keyword" },
      { text: " x", kind: null },
      { text: " = ", kind: "punctuation" },
      { text: "1", kind: "number" },
    ]]);
  });
});

describe("withinHighlightLimits", () => {
  it("should refuse code with too many lines when it passes the line limit", () => {
    expect(withinHighlightLimits("a\n".repeat(highlightLimits.lines))).toBe(false);
    expect(withinHighlightLimits("a\nb")).toBe(true);
  });

  it("should refuse code with too many characters when it passes the size limit", () => {
    expect(withinHighlightLimits("a".repeat(highlightLimits.characters + 1))).toBe(false);
  });
});

describe("linesSpell", () => {
  const plain = (text: string) => ({ text, kind: null });
  const lines: SyntaxLine[] = [[plain("{"), plain(" ")], [{ text: '"a"', kind: "property" }, plain(": 1")], [plain("}")]];

  it("should be true when the lines are the code, token by token and line by line", () => {
    expect(linesSpell(lines, '{ \n"a": 1\n}')).toBe(true);
  });

  it("should be true when the server highlighted this very JSON", () => {
    const code = JSON.stringify({ name: "garu", shipped: [1, 2, 3], nested: { stable: true, note: null } }, null, 2);
    const highlighted = highlightCode(code, "json");
    expect(highlighted).not.toBeNull();
    expect(linesSpell(highlighted ?? [], code)).toBe(true);
  });

  it("should be false when a word of the code differs", () => {
    expect(linesSpell(lines, '{ \n"b": 1\n}')).toBe(false);
  });

  it("should be false when the code goes on after the lines end, or ends before them", () => {
    expect(linesSpell(lines, '{ \n"a": 1\n}\n')).toBe(false);
    expect(linesSpell(lines, '{ \n"a": 1')).toBe(false);
  });

  it("should be false when the lines break where the code does not", () => {
    expect(linesSpell(lines, '{ "a": 1}')).toBe(false);
  });

  it("should be true for no lines only when there is no code", () => {
    expect(linesSpell([], "")).toBe(true);
    expect(linesSpell([], "{}")).toBe(false);
  });
});
