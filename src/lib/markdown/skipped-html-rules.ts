import remarkParse from "remark-parse";
import { unified } from "unified";

import { markdownSyntaxPlugins } from "./syntax-plugins";

import { isPlaceholderTag } from "./placeholder-tags";

/*
 * Raw HTML in Markdown that the read view skips (MarkdownView renders with
 * `skipHtml`), found with the same reading: remark with the read view's
 * syntax plugins, so a `<br>` in a table cell and a block color comment,
 * which those plugins read, are never counted. HTML comments are left out
 * too: they are written to stay hidden. Placeholder tags such as `<name>`
 * read as text (placeholder-tags.ts). MCP write results report what is left
 * (`skippedHtml`), so an agent learns why part of its text does not show.
 */

/** One skipped tag and the lines it was found on. */
export interface SkippedHtml {
  /** The tag as an opening tag, lowercased, such as `<div>`; `HTML` when it names no tag. */
  tag: string;
  /** 1-based source lines, in order, each once. */
  lines: number[];
}

/** The fields of a Markdown tree node this rule reads. */
interface MarkdownNode {
  type: string;
  value?: string;
  position?: { start: { line: number } };
  children?: MarkdownNode[];
}

/** How many tags a note names before it gives a count of the rest. */
export const SKIPPED_HTML_NAMED = 5;
/** How many lines a note lists for one tag. */
const LINES_NAMED = 3;

const tagName = /^<\/?([A-Za-z][A-Za-z0-9-]*)/u;

const reader = unified().use(remarkParse).use(markdownSyntaxPlugins);

/** Comments at the start of an HTML node; one left open runs to the end of the node. */
const leadingComments = /^(?:<!--[\s\S]*?(?:-->|$)\s*)+/u;

/**
 * The tag an HTML node starts with after any comments, as `<name>`; null
 * when it holds only comments, which are meant to stay hidden. CommonMark
 * makes `<!-- note --><div>x</div>` one HTML block, so a tag after a
 * comment is still found.
 */
function tagOf(value: string): string | null {
  // Only a node that is one placeholder and nothing else reads as text; after a comment it is skipped with it.
  if (isPlaceholderTag(value.trim())) return null;
  const trimmed = value.trim().replace(leadingComments, "");
  if (!trimmed) return null;
  const name = tagName.exec(trimmed)?.[1];
  return name ? `<${name.toLowerCase()}>` : "HTML";
}

function isMarkdownNode(value: unknown): value is MarkdownNode {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";
}

function collect(node: MarkdownNode, found: Map<string, number[]>): void {
  if (node.type === "html") {
    const tag = tagOf(node.value ?? "");
    const line = node.position?.start.line;
    if (!tag || line === undefined) return;
    const lines = found.get(tag) ?? [];
    if (!lines.includes(line)) lines.push(line);
    found.set(tag, lines);
    return;
  }
  for (const child of node.children ?? []) collect(child, found);
}

/**
 * The raw HTML tags in `markdown` that the read view skips, each once with
 * the lines it is on, in the order they first appear. Empty when the read
 * view shows everything.
 */
export function findSkippedHtml(markdown: string): SkippedHtml[] {
  if (!markdown.includes("<")) return [];
  const tree: unknown = reader.runSync(reader.parse(markdown));
  const found = new Map<string, number[]>();
  if (isMarkdownNode(tree)) collect(tree, found);
  return [...found].map(([tag, lines]) => ({ tag, lines }));
}

function linesText(lines: readonly number[]): string {
  const shown = lines.slice(0, LINES_NAMED).join(", ");
  const more = lines.length > LINES_NAMED ? ` and ${String(lines.length - LINES_NAMED)} more` : "";
  return `${lines.length === 1 ? "line" : "lines"} ${shown}${more}`;
}

function listText(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/** The first named tag that is a real tag (not `HTML`), for the escape example. */
function exampleTag(found: readonly SkippedHtml[]): string {
  return found.find((item) => item.tag !== "HTML")?.tag ?? "<tag>";
}

/** Where the Markdown is shown: an artifact's page, or a comment thread. */
export type MarkdownSurface = "artifact" | "comment";

const skippedBy: Readonly<Record<MarkdownSurface, string>> = {
  artifact: "The page does not show raw HTML, so it skips",
  comment: "Comments do not show raw HTML, so they skip",
};

/**
 * A note for an agent about the skipped HTML in what it saved: which tags,
 * where, what the editor does with them (artifacts), and how to fix it.
 * Null when nothing is skipped.
 */
export function skippedHtmlNote(found: readonly SkippedHtml[], surface: MarkdownSurface = "artifact"): string | null {
  if (found.length === 0) return null;
  const named = found.slice(0, SKIPPED_HTML_NAMED).map((item) => `${item.tag === "HTML" ? "HTML" : `\`${item.tag}\``} (${linesText(item.lines)})`);
  const rest = found.length - named.length;
  if (rest > 0) named.push(`${String(rest)} more ${rest === 1 ? "tag" : "tags"}`);
  const example = exampleTag(found);
  const lineBreak = found.some((item) => item.tag === "<br>") ? " For a line break outside a table, end the line with a backslash." : "";
  const editor = surface === "artifact" ? ["In the editor, each block that holds one, a whole table included, stays as Markdown source instead of formatted text."] : [];
  return [
    `${skippedBy[surface]} ${listText(named)}.`,
    ...editor,
    `Write Markdown instead, or to show the brackets as text, write \`\\${example}\` or put it in backticks.${lineBreak}`,
  ].join(" ");
}

/** The `skippedHtml` field of an MCP write result: present only when the Markdown has HTML the page skips. */
export function skippedHtmlField(markdown: string | undefined, surface: MarkdownSurface = "artifact"): { skippedHtml?: string } {
  if (markdown === undefined) return {};
  const note = skippedHtmlNote(findSkippedHtml(markdown), surface);
  return note ? { skippedHtml: note } : {};
}
