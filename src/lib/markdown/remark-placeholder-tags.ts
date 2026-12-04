import { isPlaceholderTag } from "./placeholder-tags";

/** The few markdown-tree fields this plugin reads and writes. */
interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

/** Node types whose children are blocks, where a lone tag is an HTML block and becomes a paragraph. */
const blockParents: ReadonlySet<string> = new Set(["root", "blockquote", "listItem", "footnoteDefinition"]);

/** The node a placeholder tag becomes: text inline, a paragraph of text where blocks sit. */
function asText(value: string, inBlocks: boolean): MarkdownNode {
  const text = { type: "text", value };
  return inBlocks ? { type: "paragraph", children: [text] } : text;
}

function visit(node: MarkdownNode): void {
  const children = node.children ?? [];
  const inBlocks = blockParents.has(node.type);
  for (const [index, child] of children.entries()) {
    const value = child.type === "html" ? (child.value ?? "").trim() : "";
    if (value && isPlaceholderTag(value)) children[index] = asText(value, inBlocks);
    else visit(child);
  }
}

/**
 * A remark plugin that reads a placeholder in angle brackets (`<name>`,
 * `<file id>`) as text, as the editor does (placeholder-tags.ts). The read
 * view skips raw HTML, so without it "claude via <name>" read "claude via ".
 * Only a lone placeholder tag becomes text; any other HTML stays skipped.
 */
export function remarkPlaceholderTags() {
  return (tree: MarkdownNode) => {
    visit(tree);
  };
}
