"use client";

import { InlineContent, type InlineContentProps, type LockedState } from "@/components/app/artifact-editor/inline-content";
import { EditorLoadingFallback } from "@/components/editor/document-editor";
import { BlockMenuFor } from "@/components/editor/rich/block-menu/block-menu-context";
import { LineField } from "@/components/line-field";

import { usePageEdit, usePageEditFailed, usePageShownAtLock, type PageEdit } from "./page-edit-context";
import { lockedBodyCopy, type BodyReadCopy } from "./page-lock-rules";

/*
 * The parts of an artifact page that unlock for editors: each renders the
 * server's read view (its children) for readers, and an editable field in
 * the same place and type for someone who may edit (page-edit-context.ts).
 */

const titleClass = "text-balance text-4xl font-medium leading-[1.08] tracking-[-0.03em] sm:text-5xl";
const summaryClass = "text-md leading-7 text-muted-foreground";

/**
 * A line of the heading on a locked page. Locked again (Back): what its
 * field showed when the page was put away, so the heading does not go
 * back to an older title or summary above a body that kept the draft. An
 * empty one, and a page that has not unlocked yet, shows the server's.
 */
function lockedLine(shown: string | undefined, server: React.ReactNode): React.ReactNode {
  return shown === undefined || shown === "" ? server : shown;
}

/** The page title: a heading for readers, the same heading as a field for editors. */
export function InlineTitle({ children }: { children: React.ReactNode }) {
  const edit = usePageEdit();
  const shown = usePageShownAtLock();
  if (!edit) return <h1 className={titleClass}>{lockedLine(shown?.title, children)}</h1>;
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
  const shown = usePageShownAtLock();
  // Locked again with a summary in the draft: that summary, as the read view sets one.
  if (!edit && shown?.summary) return <p className={`mt-4 ${summaryClass}`}>{shown.summary}</p>;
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

/** A locked page takes no edit: its Edit source waits. */
const waits = () => undefined;

/** The body while the page is locked: the rendered view of the copy it waits on (lockedBodyCopy), where the unlocked page draws it. */
function lockedBody(copy: BodyReadCopy, locked: LockedState): InlineContentProps {
  return { ...copy, revision: 0, sourceOpen: false, locked, onChange: waits, onShowSource: waits };
}

/**
 * The body once the editable copy has loaded: the draft, editable in place.
 * The server's colors (`read.lines`) stay for as long as the draft is the
 * content the server colored.
 */
function unlockedBody({ artifact, draft, revision, sourceOpen, update, showSource, hideSource, changedFrames }: PageEdit, read: BodyReadCopy | null | undefined): InlineContentProps {
  return {
    lines: read?.content === draft.content ? read.lines : undefined,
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
 * editing unlocks (WaitingBody decides, by lockedReadCopy): a web page, a
 * diagram, a board, JSON. Until the editable copy has loaded, the view is
 * drawn from that copy through the same components, in the same places, as
 * the unlocked page draws it, so React keeps it when the copy arrives. A
 * web page's frame is then one frame that loads once, and nothing under
 * Edit source moves; the button is hidden, with its room kept, once the
 * copy could not load. Drawn from `children` instead, the view was thrown
 * away and built again at that moment: the page loaded twice, one row
 * lower the second time. A page locked again (Back) draws what it showed
 * when it was put away, so the view stays through that as well.
 * e2e/html-artifact.spec.ts holds both.
 */
export function InlineBody({ canComment = false, read, children }: { canComment?: boolean; read?: BodyReadCopy | null | undefined; children?: React.ReactNode }) {
  const edit = usePageEdit();
  const locked: LockedState = usePageEditFailed() ? "failed" : "loading";
  const waiting = lockedBodyCopy(read, usePageShownAtLock()?.body ?? null);
  const body = edit ? unlockedBody(edit, read) : waiting && lockedBody(waiting, locked);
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
