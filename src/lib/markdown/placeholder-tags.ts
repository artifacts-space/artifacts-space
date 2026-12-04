/*
 * A placeholder written in angle brackets, such as `<name>`, `<file id>`,
 * or `<your-token>`. Markdown reads any `<word>` as an HTML tag, so the
 * read view skipped it ("claude via <name>" read "claude via ") and the
 * editor kept its whole block, a table included, as written. Writers mean
 * the brackets as text, so every reader takes such a tag as text: the read
 * view (remark-placeholder-tags.ts), the editor's loader
 * (src/components/editor/rich/placeholder-tag-tokens.ts), the editor's
 * check of list shapes against the read view (markdown-display-shape.ts),
 * and the link preview text (src/lib/og/text-utils.ts).
 *
 * A tag is a placeholder when its name is not an HTML element and it has no
 * attribute values: only bare words after the name, so `<file id>` is one
 * and `<widget size="2">` is not. A closing tag of such a name (`</name>`)
 * is text too. Real HTML (`<b>`, `<div class="x">`, `<details open>`,
 * `<name/>`) stays HTML.
 *
 * It is text anywhere inline text goes: paragraphs, headings, list items,
 * quotes, and table cells. Alone on its line, with a blank line or the end
 * after it, it is a paragraph of that text; with more lines right after it,
 * CommonMark reads them all as one HTML block, which stays raw. Inside
 * backticks it is code, as always. An untouched block saves byte for byte;
 * an edited one writes the brackets as `&lt;name&gt;`, the same text.
 */

/**
 * Every HTML element name, current and obsolete, that a browser draws as an
 * element, plus `svg` and `math`. The names of SVG and MathML children
 * (`text`, `use`, `g`, `mi`) are left out on purpose: outside an `<svg>` or
 * `<math>` block a browser draws none of them, and writers use names such as
 * `<text>` as placeholders. Inside such a block, the whole block is HTML.
 */
const htmlElements: ReadonlySet<string> = new Set([
  "a", "abbr", "acronym", "address", "applet", "area", "article", "aside", "audio",
  "b", "base", "basefont", "bdi", "bdo", "bgsound", "big", "blink", "blockquote", "body", "br", "button",
  "canvas", "caption", "center", "cite", "code", "col", "colgroup", "command", "content",
  "data", "datalist", "dd", "del", "details", "dfn", "dialog", "dir", "div", "dl", "dt",
  "element", "em", "embed", "fieldset", "figcaption", "figure", "font", "footer", "form", "frame", "frameset",
  "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hgroup", "hr", "html",
  "i", "iframe", "image", "img", "input", "ins", "isindex", "kbd", "keygen",
  "label", "legend", "li", "link", "listing", "main", "map", "mark", "marquee", "math", "menu", "menuitem", "meta", "meter", "multicol",
  "nav", "nextid", "nobr", "noembed", "noframes", "noscript", "object", "ol", "optgroup", "option", "output",
  "p", "param", "picture", "plaintext", "pre", "progress", "q", "rb", "rp", "rt", "rtc", "ruby",
  "s", "samp", "script", "search", "section", "select", "shadow", "slot", "small", "source", "spacer", "span",
  "strike", "strong", "style", "sub", "summary", "sup", "svg",
  "table", "tbody", "td", "template", "textarea", "tfoot", "th", "thead", "time", "title", "tr", "track", "tt",
  "u", "ul", "var", "video", "wbr", "xmp",
]);

/** A whole tag: `<`, an optional `/`, a name, bare words, `>`. Attribute values (`=`) and `/>` never match. */
const tagShape = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[ \t]+[A-Za-z_][A-Za-z0-9_.-]*)*)[ \t]*>$/u;

/** A placeholder tag at the start of `text`, for tokenizers that read from a position. */
const leadingTag = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_][A-Za-z0-9_.-]*)*[ \t]*>/u;

/** True when `raw` is one placeholder tag and nothing else, such as `<name>`, `<file id>`, or `</name>`. */
export function isPlaceholderTag(raw: string): boolean {
  const match = tagShape.exec(raw);
  if (!match) return false;
  const [, closing = "", name = "", words = ""] = match;
  if (closing && words.trim()) return false;
  return !htmlElements.has(name.toLowerCase());
}

/** The placeholder tag that `text` starts with, or null when it starts with anything else. */
export function leadingPlaceholderTag(text: string): string | null {
  const tag = leadingTag.exec(text)?.[0];
  return tag && isPlaceholderTag(tag) ? tag : null;
}
