import { Extension, type MarkdownToken } from "@tiptap/core";

import { leadingPlaceholderTag } from "@/lib/markdown/placeholder-tags";

/*
 * Placeholders in angle brackets (`<name>`, `<file id>`) load as text
 * (src/lib/markdown/placeholder-tags.ts), as the read view shows them
 * (remark-placeholder-tags.ts). Without these tokenizers marked reads each
 * one as raw HTML, and the editor keeps its whole block, a table included,
 * as written. The tokens are marked's own `escape` (text kept exactly) and
 * `paragraph`, so no node of ours is involved. Once a block holding one is
 * edited, the editor writes the brackets as `&lt;name&gt;`, which every
 * reader shows as the same text.
 */

/** The token for literal text: Tiptap reads an `escape` token's text as written. */
function textToken(tag: string): MarkdownToken {
  return { type: "escape", raw: tag, text: tag };
}

/** The first place in `src` a tag could start, so marked ends a text run there. */
function tagStart(src: string): number {
  return src.search(/<\/?[A-Za-z]/u);
}

/** A placeholder tag inside text, as a text token. */
function tokenizeInline(src: string): MarkdownToken | undefined {
  const tag = leadingPlaceholderTag(src);
  return tag ? textToken(tag) : undefined;
}

/** A lone tag line followed by a blank line or the end: what CommonMark reads as an HTML block of just the tag. */
const loneTagLine = /^ {0,3}(<[^\n]*?>)[ \t]*(?:\n|$)/u;

/**
 * A placeholder tag alone on its line, with a blank line or the end after
 * it, as a paragraph of text. Markdown reads that line as an HTML block.
 * When more lines follow, the HTML block holds them too, and it stays raw.
 */
function tokenizeBlock(src: string): MarkdownToken | undefined {
  const match = loneTagLine.exec(src);
  const tag = match?.[1];
  if (!match || !tag || leadingPlaceholderTag(tag) !== tag) return undefined;
  if (!/^[ \t]*(?:\n|$)/u.test(src.slice(match[0].length)) && match[0].endsWith("\n")) return undefined;
  return { type: "paragraph", raw: match[0], text: tag, tokens: [textToken(tag)] };
}

/** Reads a placeholder tag inside text as text. */
export const PlaceholderTagText = Extension.create({
  name: "placeholderTagText",
  markdownTokenizer: { name: "placeholderTagText", level: "inline", start: tagStart, tokenize: tokenizeInline },
});

/**
 * Reads a placeholder tag alone on its line as a paragraph of text. Its
 * `start` never matches, so it never cuts a paragraph short: marked tries it
 * only where a block begins.
 */
export const PlaceholderTagBlock = Extension.create({
  name: "placeholderTagBlock",
  markdownTokenizer: { name: "placeholderTagBlock", level: "block", start: () => -1, tokenize: tokenizeBlock },
});
