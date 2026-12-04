import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { readsTheSame } from "./markdown-display-shape";
import { emptySourceMap, parseMarkdown, serializeMarkdown } from "./markdown-roundtrip";
import { RAW_MARKDOWN } from "./raw-markdown-node";

/** Every text node's text in the document, joined. */
function textOf(node: JSONContent): string {
  return (node.text ?? "") + (node.content ?? []).map(textOf).join("");
}

const table = [
  "| Piece | What |",
  "|---|---|",
  '| Agents | Their agents post as "claude via <name>" |',
  "| Files | Embed as ![alt](/api/files/<file id>) |",
  "",
].join("\n");

describe("placeholder tags in the editor", () => {
  it("should load a table with a placeholder tag as a table when a cell holds one", () => {
    const loaded = parseMarkdown(table);
    expect(loaded.rawBlocks).toBe(0);
    expect(loaded.doc.content?.[0]?.type).toBe("table");
    expect(textOf(loaded.doc)).toContain('claude via <name>"');
  });

  it("should write an untouched table back byte for byte when it holds a placeholder tag", () => {
    const loaded = parseMarkdown(table);
    expect(serializeMarkdown(loaded.doc, loaded.source)).toBe(table);
  });

  it("should load placeholder tags in paragraphs, headings, and list items as text", () => {
    const loaded = parseMarkdown("# Hi <name>\n\nSend <your-token> to </name>.\n\n- ask <user> first\n");
    expect(loaded.rawBlocks).toBe(0);
    expect(textOf(loaded.doc)).toBe("Hi <name>Send <your-token> to </name>.ask <user> first");
  });

  it("should load a placeholder tag alone on its line as a paragraph when a blank line follows", () => {
    const loaded = parseMarkdown("Before\n\n<name>\n\nAfter\n");
    expect(loaded.rawBlocks).toBe(0);
    expect(loaded.doc.content?.map((node) => node.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(textOf(loaded.doc)).toBe("Before<name>After");
  });

  it("should keep a placeholder tag line in its paragraph when it continues one", () => {
    const loaded = parseMarkdown("Hello\n<name>\n");
    expect(loaded.doc.content?.map((node) => node.type)).toEqual(["paragraph"]);
    expect(textOf(loaded.doc)).toBe("Hello\n<name>");
  });

  it("should keep a tag line as written when more lines follow it in its HTML block", () => {
    expect(parseMarkdown("<name>\nmore text\n").rawBlocks).toBe(1);
  });

  it("should still keep real HTML as written when a block holds an HTML element", () => {
    expect(parseMarkdown("| a |\n| --- |\n| x<b>y</b> |\n").rawBlocks).toBe(1);
    expect(parseMarkdown('Say <span class="x">hi</span>\n').rawBlocks).toBe(1);
  });

  it("should leave a placeholder tag in code as code when it is inside backticks", () => {
    const [paragraph] = parseMarkdown("Run `claude via <name>` now\n").doc.content ?? [];
    const code = paragraph?.content?.find((node) => node.marks?.some((mark) => mark.type === "code"));
    expect(code?.text).toBe("claude via <name>");
  });

  it("should write a placeholder so it reads back as the same text when the block is new", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "claude via <name>" }] }] };
    const written = serializeMarkdown(doc, emptySourceMap());
    const again = parseMarkdown(written);
    expect(again.rawBlocks).toBe(0);
    expect(textOf(again.doc)).toBe("claude via <name>");
  });
});

describe("placeholder tags in lists the read view may read differently", () => {
  it("should load a list item with a placeholder as text when its shape is checked against the read view", () => {
    const loaded = parseMarkdown("1. one\n2.\n3. ask <name>\n");
    expect(loaded.rawBlocks).toBe(0);
    expect(textOf(loaded.doc)).toContain("ask <name>");
  });
});

describe("placeholder tags in a block kept as written", () => {
  it("should read a raw block's lone placeholder line as the read view does when the block is compared", () => {
    const source = "- <b>bold</b>\n\n  <name>\n";
    expect(readsTheSame(source, [{ type: RAW_MARKDOWN, attrs: { source } }])).toBe(true);
  });
});
