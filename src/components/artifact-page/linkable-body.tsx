import { ApprovedArticle } from "@/components/artifact-page/approved-article";
import { WaitingBody } from "@/components/artifact-page/waiting-body";
import { ArtifactView } from "@/components/artifact-view/artifact-view";
import { ReaderBlockMenu } from "@/components/block-links/reader-block-menu";
import { InlineCommentSurface } from "@/components/inline-comments/inline-comment-surface";
import type { ViewableArtifact } from "@/lib/access";
import type { MentionKind } from "@/lib/comments/mentions";
import type { FileDto } from "@/lib/files/types";

/*
 * The body of the artifact page (src/app/artifact/[publicId]/page.tsx), as
 * the server draws it for one viewer: the artifact itself, and how it waits
 * for editing to unlock for someone who may edit. A server module: it draws
 * ApprovedArticle, an async cached server component that reads the
 * database, so a client module that imported this would not build.
 */

/** What the body draws from: the artifact, its files, and the @handles its text shows as chips (readViewMentions). */
interface BodyProps { viewable: ViewableArtifact; files: FileDto[]; mentions: ReadonlyMap<string, MentionKind> }

/** The artifact itself: the shared cached render for an approved version, or a fresh render of the latest. */
function ArtifactBody({ viewable, files, mentions }: BodyProps) {
  const { view, version } = viewable;
  const pageKey = viewable.record.publicId;
  if (version.versionId) return <ApprovedArticle versionId={version.versionId} savedAt={viewable.served.updatedAt.toISOString()} files={files} pageKey={pageKey} />;
  return <ArtifactView kind={view.kind} content={view.content} title={view.title} language={view.language} files={files} pageKey={pageKey} mentions={mentions} />;
}

/**
 * The read view of the body. For editors of a Markdown or Text artifact it
 * takes the room the document editor will (at least half the window, the
 * rich editor's space under the text, and its format bar on touch screens),
 * so nothing below moves when editing unlocks.
 */
function BodyReadView({ viewable, files, mentions }: BodyProps) {
  const body = <ArtifactBody viewable={viewable} files={files} mentions={mentions} />;
  // Readers comment on a Markdown artifact's words here; editors get the same in the editor that replaces this view.
  if (!viewable.canEdit) return <InlineCommentSurface>{body}</InlineCommentSurface>;
  if (viewable.view.kind === "markdown") return <div data-editor-space="" className="pointer-coarse:pt-12"><div className="min-h-[50dvh] pb-24">{body}</div></div>;
  if (viewable.view.kind === "text") return <div data-editor-space="" className="min-h-[50dvh]">{body}</div>;
  return body;
}

/**
 * The body, unlocked for editors (with block handles and the block menu
 * once editing loads). In a Markdown artifact, readers right-click a block
 * to copy a link to it. How an editor's body waits for the editable copy is
 * WaitingBody's: a web page, diagram, or board is drawn from the copy from
 * the start, and this view of it is then neither drawn nor sent.
 */
export function LinkableBody({ canComment, ...body }: BodyProps & { canComment: boolean }) {
  const { viewable } = body;
  const { view } = viewable;
  const copy = { kind: view.kind, content: view.content, language: view.language, title: view.title, files: body.files, pageKey: viewable.record.publicId };
  return (
    <WaitingBody viewer={{ canEdit: viewable.canEdit, versionId: viewable.version.versionId }} copy={copy} canComment={canComment}>
      <ReaderBlockMenu publicId={viewable.record.publicId} enabled={view.kind === "markdown"}>
        <BodyReadView {...body} />
      </ReaderBlockMenu>
    </WaitingBody>
  );
}
