"use client";

import { InlineContent, type InlineContentProps } from "@/components/app/artifact-editor/inline-content";
import { EditorLoadingFallback } from "@/components/editor/document-editor";
import { BlockMenuFor } from "@/components/editor/rich/block-menu/block-menu-context";
import { LineField } from "@/components/line-field";
import type { ArtifactKind } from "@/lib/artifact-types";
import type { FileDto } from "@/lib/files/types";

import { usePageEdit, type PageEdit } from "./page-edit-context";

/*
 * The parts of an artifact page that unlock for editors: each renders the
 * server's read view (its children) for readers, and an editable field in
 * the same place and type for someone who may edit (page-edit-context.ts).
 */

const titleClass = "text-balance text-4xl font-medium leading-[1.08] tracking-[-0.03em] sm:text-5xl";
const summaryClass = "text-md leading-7 text-muted-foreground";

/** The page title: a heading for readers, the same heading as a field for editors. */
export function InlineTitle({ children }: { children: React.ReactNode }) {
  const edit = usePageEdit();
  if (!edit) return <h1 className={titleClass}>{children}</h1>;
  return (
    <h1 className={titleClass}>
      <LineField value={edit.draft.title} onValueChange={(title) => { edit.update("title", title); }} aria-label="Title" placeholder="Untitled artifact" />
    </h1>
  );
}

/**
 * The one-line summary under the title. Editors see a field even when it is
 * empty; a long summary wraps inside the column, as it does for readers.
 */
export function InlineSummary({ children }: { children: React.ReactNode }) {
  const edit = usePageEdit();
  if (!edit) return children;
  return (
    <LineField
      value={edit.draft.summary}
      onValueChange={(summary) => { edit.update("summary", summary); }}
      aria-label="Summary"
      placeholder="Add a one-line summary"
      className={`mt-4 ${summaryClass}`}
    />
  );
}

/**
 * What the body of a locked page draws from, for an editor of a format that
 * keeps its rendered view when editing unlocks (keepsRenderedView): the
 * artifact as the server read it for this page.
 */
export interface BodyReadCopy {
  kind: ArtifactKind;
  content: string;
  language: string;
  title: string;
  files: readonly FileDto[];
  /** The artifact's public id. */
  pageKey: string;
}

/** A locked page takes no edit: its Edit source waits. */
const waits = () => undefined;

/** The body before the editable copy has loaded: the rendered view of what the server read, where the unlocked page draws it. */
function lockedBody(read: BodyReadCopy): InlineContentProps {
  return { ...read, revision: 0, sourceOpen: false, locked: true, onChange: waits, onShowSource: waits };
}

/** The body once the editable copy has loaded: the draft, editable in place. */
function unlockedBody({ artifact, draft, revision, sourceOpen, update, showSource, hideSource, changedFrames }: PageEdit): InlineContentProps {
  return {
    kind: draft.kind,
    content: draft.content,
    language: draft.language,
    title: draft.title,
    files: artifact.files,
    pageKey: artifact.publicId,
    revision,
    sourceOpen,
    onChange: (content) => { update("content", content); },
    onShowSource: showSource,
    onHideSource: hideSource,
    changedFrames,
  };
}

/**
 * The artifact itself: the read view, or the same content editable in place.
 * A Markdown document gets block handles and the block menu; `canComment`
 * says whether its Comment action may open the comments under the page.
 *
 * `read` is for an editor of a format that keeps its rendered view when
 * editing unlocks (a web page, a diagram, a board): the locked page then
 * draws that view through the same components, in the same places, as the
 * unlocked one, so React keeps it when the editable copy arrives. A web
 * page's frame is then one frame that loads once, and nothing under Edit
 * source moves. Drawn from `children` instead, the view was thrown away and
 * built again at that moment: the page loaded twice, one row lower the
 * second time. e2e/html-artifact.spec.ts holds it.
 */
export function InlineBody({ canComment = false, read, children }: { canComment?: boolean; read?: BodyReadCopy | undefined; children?: React.ReactNode }) {
  const edit = usePageEdit();
  const body = edit ? unlockedBody(edit) : read && lockedBody(read);
  if (!body) return children;
  return (
    // While the rich editor's code loads, the read view stays in place.
    <BlockMenuFor artifact={edit?.artifact ?? null} canComment={canComment}>
    <EditorLoadingFallback value={children}>
      <InlineContent surface="page" {...body} />
    </EditorLoadingFallback>
    </BlockMenuFor>
  );
}
