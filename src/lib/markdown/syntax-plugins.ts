import type { Options } from "react-markdown";
import remarkGfm from "remark-gfm";

import { remarkBlockColors } from "@/lib/block-colors/remark-block-colors";
import { remarkCellBreaks } from "@/lib/markdown/remark-cell-breaks";
import { remarkFenceInfo } from "@/lib/markdown/remark-fence-info";
import { remarkPlaceholderTags } from "@/lib/markdown/remark-placeholder-tags";

/**
 * The Markdown syntax every rendered artifact and comment is read with
 * (MarkdownView): GitHub-flavored Markdown, code fence attributes, block
 * colors, `<br>` in a table cell as a line break, and placeholders such as
 * `<name>` as text. The comment box judges what it writes by the same reading
 * (src/components/comments/thread-reading.ts), so keep the two on this list.
 * MCP write results find the raw HTML the page skips with it too
 * (src/lib/markdown/skipped-html-rules.ts).
 */
export const markdownSyntaxPlugins: NonNullable<Options["remarkPlugins"]> = [remarkGfm, remarkFenceInfo, remarkBlockColors, remarkCellBreaks, remarkPlaceholderTags];
