import { highlightCode } from "#syntax-highlight";

import { CodeBlock } from "@/components/code/code-block";
import { ScrollFrame } from "@/components/code/scroll-frame";
import { prettyJson } from "@/lib/pretty-json";
import { linesSpell, type SyntaxLine } from "@/lib/syntax/tokens";
import { checkSvg, svgDataUri } from "@/lib/svg";

import { ViewNotice } from "./view-notice";

const sourceClass = "font-mono text-sm leading-7 whitespace-pre-wrap break-words";

/**
 * Plain text, shown as written. It has no frame of its own: its lines start
 * and end with the column around it, in the same type as the field an
 * editor types in (PlainTextEditor), so nothing moves when that field takes
 * its place.
 */
export function TextView({ content }: { content: string }) {
  return <article className="max-w-[var(--artifact-measure,72ch)] min-w-0 text-base leading-7 whitespace-pre-wrap break-words md:text-md">{content}</article>;
}

/**
 * Source code in the shared code block. In a server component it arrives
 * highlighted, with no highlighter in the page; elsewhere the block
 * highlights itself.
 */
export function CodeView({ content, language }: { content: string; language?: string | undefined }) {
  return <CodeBlock code={content} language={language} lines={highlightCode(content, language)} />;
}

/**
 * JSON, pretty-printed and highlighted. Invalid JSON shows as written, with
 * a notice. `lines` are the pretty print's lines as a server colored them,
 * for a view drawn in a client component (which would start plain). They
 * are used only when they spell the pretty print exactly: a block draws its
 * text from its lines, so lines of another content would show that content.
 */
export function JsonView({ content, lines }: { content: string; lines?: SyntaxLine[] | undefined }) {
  const pretty = prettyJson(content);
  const code = pretty ?? content;
  const given = lines && pretty !== null && linesSpell(lines, pretty) ? lines : null;
  return (
    <div className="min-w-0 space-y-3">
      {pretty === null ? <ViewNotice tone="warning" title="This JSON does not parse, so it is shown as written." /> : null}
      <CodeBlock code={code} language="json" lines={pretty === null ? null : (given ?? highlightCode(code, "json"))} />
    </div>
  );
}

/** SVG shown only through an <img> data URI, so scripts in it never run. */
export function SvgView({ content, title }: { content: string; title: string }) {
  const check = checkSvg(content);
  if (!check.ok) {
    return (
      <div className="space-y-3">
        <ViewNotice tone="warning" title="This SVG could not be shown.">{check.error}</ViewNotice>
        <ScrollFrame label="SVG source" className="max-h-80 overflow-auto">
          <pre className={sourceClass}>{content}</pre>
        </ScrollFrame>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 justify-center rounded-md border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-size-[16px_16px] p-4 shadow-xs">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data URI image, which next/image cannot optimize */}
      <img src={svgDataUri(content)} alt={title} className="h-auto max-h-[70vh] max-w-full" />
    </div>
  );
}
