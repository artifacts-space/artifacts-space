"use client";

import type { SaveArtifact } from "@/components/app/artifact-editor/use-autosave";
import { useState, type RefObject } from "react";
import { toast } from "sonner";

import { CommentsControl } from "@/components/app/comments-picker";
import { ShareControl } from "@/components/app/share-control";
import type { ShareTeam } from "@/components/app/share-teams-context";
import { useRenderTheme } from "@/components/app/use-render-theme";
import { useLeaveGuard } from "@/components/artifact-page/use-leave-guard";
import { EditorFrameCaptures } from "@/components/artifact-view/canvas/capture/capture-api-context";
import { ArtifactSheetFormat } from "@/components/artifact-view/sheet-format";
import { SheetKeyContext } from "@/components/artifact-view/use-sheet-prefs";
import { AttachedFiles, type AttachFilesApi } from "@/components/files/attached-files";
import { PageFilesSection } from "@/components/files/page-files-section";
import { useAttachBeside } from "@/components/files/use-attach-beside";
import { CommentsDialog } from "@/components/comments/comments-dialog";
import { BlockMenuFor } from "@/components/editor/rich/block-menu/block-menu-context";
import { askDocument, dropZoneProps } from "@/components/editor/rich/media-bridge";
import { ConfirmDialog, useConfirm } from "@/components/confirm-dialog";
import { VersionHistory } from "@/components/history/version-history";
import { ViewsDialog } from "@/components/views/views-dialog";
import { InlineCommentsProvider } from "@/components/inline-comments/inline-comments-provider";
import { ArtifactOrganizers } from "@/components/projects/artifact-organizers";
import { useArtifactHarness, type HarnessControl } from "@/components/harness/use-artifact-harness";
import { artifactLinkUrl } from "@/lib/artifact-ref/rules";
import type { ArtifactDto } from "@/lib/artifact-types";
import { sheetFormatTarget } from "@/lib/create/new-artifact-rules";
import { addsToDocument, attachesBeside, filesPanel, looseFiles } from "@/lib/files/loose-rules";
import type { FileDto } from "@/lib/files/types";
import { previewColumnClass, usesFullWidth } from "@/lib/page-width/rules";
import { cn } from "@/lib/utils";
import { BlankPageFilesSlot } from "@/components/app/new-artifact/blank-page-parts";
import type { BlankPageOptions } from "@/components/app/new-artifact/use-blank-page";
import { useBlankEditor } from "@/components/app/new-artifact/use-blank-editor";

import { DetectedNotice } from "./detected-format-chip";
import { detailBody, detailOuterClass, detailSection, gutterRoom, useScrollPlace } from "./detail-scroll";
import { ShareBanner, TitleFields } from "./editor-sections";
import { BlankToolbar, EditorToolbar, type SourceToggle } from "./editor-toolbar";
import { FormatDialog } from "./format-dialog";
import { hasInlineField, InlineContent } from "./inline-content";
import { headSurface, PaneHead, PinnedInPane } from "./pane-head";
import { AgentSaveNotice, CatchUpNotice, ConflictNotice, isSaveProblem, openHistoryButton, SaveStatusBar } from "./save-status";
import { useArtifactActions } from "./use-artifact-actions";
import { useArtifactDraft } from "./use-artifact-draft";
import { useAutosave } from "./use-autosave";
import { useEditorCatchUp } from "./use-catch-up";
import { useFullWidth, type FullWidthControl } from "./use-full-width";

interface ArtifactEditorProps {
  artifact: ArtifactDto;
  origin: string;
  /** The author, or the person who added the agent that wrote it, changes who can read it. */
  canShare: boolean;
  /** The author, or the person who added the agent that wrote it, deletes it. */
  canDelete: boolean;
  /** The artifact's team, when the viewer belongs to it. */
  team: ShareTeam | undefined;
  /** The comments setting lets the viewer see its comments. */
  seesComments: boolean;
  /** A team owner or admin editing a teammate's artifact can make it private again. */
  onWithdraw: (() => void) | null;
  onUpdated: (artifact: ArtifactDto) => void;
  onDeleted: (id: string) => void;
  /** Set for the blank page New artifact opens: nothing is stored until something is put in it (use-blank-page.ts). */
  blankPage?: BlankPageOptions | undefined;
  /** Changes each time New artifact is pressed, to bring the blank page back into view with the cursor in its title. */
  focusRequest?: number;
  /** How a stored artifact saves: the server action unless the workspace hands its own (the /dev/workspace fixture's store). */
  save?: SaveArtifact | undefined;
  /** Where its list of attached files uploads, attaches, and replaces: the server actions unless the workspace hands its own (the fixture's). */
  attachApi?: AttachFilesApi | undefined;
}

interface SharingSlotProps {
  artifact: ArtifactDto;
  shareUrl: string;
  canShare: boolean;
  manager: boolean;
  team: ShareTeam | undefined;
  onUpdated: (artifact: ArtifactDto) => void;
}

/** The author's Share button, or the comments setting for a team owner or admin. Nothing for other teammates. */
function SharingSlot({ artifact, shareUrl, canShare, manager, team, onUpdated }: SharingSlotProps) {
  if (canShare) return <ShareControl artifact={artifact} shareUrl={shareUrl} onUpdated={onUpdated} />;
  if (manager) return <CommentsControl artifact={artifact} team={team} onUpdated={onUpdated} />;
  return null;
}

interface FilesSlotProps {
  artifact: ArtifactDto;
  /** The format and content as the editor has them now, saved or not. */
  kind: ArtifactDto["kind"];
  content: string;
  /** The content region, which holds the document a listed file is added to. */
  body: RefObject<HTMLElement | null>;
  /** True while the document can take a file: the rich editor shows, not the source. */
  hasDocument: boolean;
  /** The New artifact pane's store, while the artifact is one it made. */
  api: AttachFilesApi | undefined;
  /** The workspace's store for an artifact opened from the list; the server actions when neither is given. */
  fallbackApi: AttachFilesApi | undefined;
  onUpdated: (artifact: ArtifactDto) => void;
  column: string;
  /** True while files are held over the page of a format that attaches them beside its content. */
  dragging: boolean;
  /** Puts new HTML into the draft as a web page's content (an index.html dropped with its files). */
  onUseAsPage: (html: string) => void;
}

/**
 * What the page shows for files under the content (filesPanel): the Files
 * section where files are the content or are named by id, and otherwise a
 * quiet list of the files that are attached and shown nowhere on the page,
 * drawn only while there is one. A document's files go into its text.
 */
function FilesSlot({ artifact, kind, content, body, hasDocument, api: paneApi, fallbackApi, onUpdated, column, dragging, onUseAsPage }: FilesSlotProps) {
  const api = paneApi ?? fallbackApi;
  if (filesPanel(kind) === "section") return <AttachedFiles artifact={artifact} onUpdated={onUpdated} api={api} column={column} className={gutterRoom} />;
  const loose = looseFiles(artifact.files, { kind, content, icon: artifact.icon, cover: artifact.cover });
  // A web page's files go to the page or beside it by their type, and a set of page files is one version.
  if (kind === "html") return <PageFilesSection artifact={artifact} files={loose} onUpdated={onUpdated} api={api} column={column} className={gutterRoom} dragging={dragging} onUseAsPage={onUseAsPage} />;
  const attach = attachesBeside(kind);
  // A document's list is there only while it lists a file. The other formats keep it mounted, drawing nothing, so "Attach file" and a dropped file have somewhere to go.
  if (loose.length === 0 && !attach) return null;
  const add = (files: readonly FileDto[]) => {
    if (!askDocument(body.current, { attached: [...files] })) toast.error("The file could not be added to the document. Try again.");
  };
  return <AttachedFiles artifact={artifact} onUpdated={onUpdated} api={api} column={column} className={gutterRoom} quiet={{ files: loose, onAddToDocument: addsToDocument(kind) && hasDocument ? add : undefined, attach, dragging }} />;
}

interface ArtifactToolbarProps {
  artifact: ArtifactDto;
  kind: ArtifactDto["kind"];
  /** The title as typed, for the breadcrumb. */
  title: string;
  shareUrl: string;
  shared: boolean;
  access: Pick<ArtifactEditorProps, "canShare" | "canDelete" | "team" | "seesComments" | "onWithdraw">;
  dirty: boolean;
  source: SourceToggle;
  onRequestDelete: () => void;
  onRestored: (artifact: ArtifactDto) => void;
  onUpdated: (artifact: ArtifactDto) => void;
  fullWidth: FullWidthControl;
  harness: HarnessControl;
  onChangeFormat: () => void;
  /** "Attach file" in the More menu; null for a format that has no attachments beside its content. */
  onAttachFile: (() => void) | null;
  notice: React.ReactNode;
}

/** The toolbar of a stored artifact: copy, open, history, views, comments, share, and the More menu. */
function ArtifactToolbar({ artifact, kind, title, shareUrl, shared, access, dirty, source, onRequestDelete, onRestored, onUpdated, fullWidth, harness, onChangeFormat, onAttachFile, notice }: ArtifactToolbarProps) {
  const { canShare, canDelete, team, seesComments, onWithdraw } = access;
  return (
    <EditorToolbar
      publicId={artifact.publicId}
      link={shareUrl}
      project={artifact.project}
      title={title}
      kind={kind}
      content={artifact.content}
      shareControl={<SharingSlot artifact={artifact} shareUrl={shareUrl} canShare={canShare} manager={onWithdraw !== null} team={team} onUpdated={onUpdated} />}
      history={<VersionHistory publicId={artifact.publicId} title={artifact.title} updatedAt={artifact.updatedAt} reviewed={shared} files={artifact.files} hasUnsavedChanges={dirty} onRestored={onRestored} />}
      comments={
        <CommentsDialog
          publicId={artifact.publicId}
          title={artifact.title}
          seesComments={seesComments}
          offNotice={`Comments are off for this artifact.${canShare ? " Change who can comment in Share." : ""}`}
        />
      }
      views={<ViewsDialog publicId={artifact.publicId} title={artifact.title} />}
      source={source}
      onRequestDelete={canDelete ? onRequestDelete : null}
      onWithdraw={onWithdraw}
      fullWidth={fullWidth}
      harness={harness}
      onChangeFormat={onChangeFormat}
      onAttachFile={onAttachFile}
      notice={notice}
    />
  );
}

/**
 * Edit one artifact in place and read its history. The artifact renders as
 * itself and is editable where it reads; changes save on their own a moment
 * after typing stops (use-autosave.ts), and View source in the More menu
 * shows the raw content. The author (or the person who added the agent that
 * wrote it) also shares and deletes it.
 */
export function ArtifactEditor({ artifact, origin, canShare, canDelete, team, seesComments, onWithdraw, onUpdated, onDeleted, blankPage, focusRequest, save, attachApi }: ArtifactEditorProps) {
  const { draft, update, replace, reset, remount, revision } = useArtifactDraft(artifact);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { outerRef, bodyRef, remember } = useScrollPlace(sourceOpen ? "source" : "page");
  const { page, sectionRef, titleRef, dragging, focusBody, filesApi, saveWith } = useBlankEditor({ blankPage, artifact, draft, replace, onUpdated, body: bodyRef, sourceOpen, focusRequest, save });
  const autosave = useAutosave({ artifact, draft, replaceDraft: replace, onUpdated, save: saveWith, problem: page.problem, idle: page.idle });
  const [formatOpen, setFormatOpen] = useState(false);
  const { deleting, remove } = useArtifactActions({ artifact, onDeleted });
  const fullWidth = useFullWidth(artifact, onUpdated);
  const harness = useArtifactHarness(artifact, onUpdated);
  const confirmDelete = useConfirm("deleteArtifact");
  const shareUrl = artifactLinkUrl(origin, artifact.publicId);
  const shared = artifact.visibility === "link" || artifact.visibility === "public";
  const { dismissDetected } = page;
  const notice = <DetectedNotice detected={page.detected} onChange={() => { setFormatOpen(true); }} onDismiss={dismissDetected} />;
  const theme = useRenderTheme(artifact);
  const surface = headSurface(theme);
  const saving = autosave.status.kind === "saving";
  const fullWidthShown = usesFullWidth(draft.kind, artifact.fullWidth);
  // The title, chips, and meta line sit in the content's column, so they line up with the body.
  const column = previewColumnClass(fullWidthShown);
  const unsaved = autosave.dirty || saving;
  useLeaveGuard(unsaved);
  // A newer save (an agent's, say) shows as it lands, or when the tab comes back, and says who changed what; it waits while the person types.
  const catchUp = useEditorCatchUp({ artifact, stored: !page.blank, unsaved, editedAt: autosave.editedAt, onUpdated });
  const noticeHistory = <VersionHistory publicId={artifact.publicId} title={artifact.title} updatedAt={artifact.updatedAt} reviewed={shared} files={artifact.files} hasUnsavedChanges={autosave.dirty} onRestored={(restored) => { reset(restored); onUpdated(restored); }} trigger={openHistoryButton} />;

  // A format that keeps attachments beside its content: "Attach file" in the More menu, and a file dropped anywhere on the page. The New artifact pane takes drops its own way.
  const attachBeside = useAttachBeside({ artifactId: artifact.id, kind: draft.kind, takesDrops: !page.active, root: () => sectionRef.current });

  const toggleSource = () => {
    remember();
    // Back from the source, editors that keep their own state reload what was typed there.
    if (sourceOpen) remount();
    setSourceOpen(!sourceOpen);
  };

  return (
    // A stored Markdown artifact takes comments on its words: highlights in the text, threads in cards at them.
    <InlineCommentsProvider publicId={artifact.publicId} kind={draft.kind} canComment={seesComments} stored={!page.blank}>
    <section ref={sectionRef} className={detailSection} aria-label={page.label}>
      {page.blank ? <BlankToolbar kind={draft.kind} notice={notice} onChangeFormat={() => { setFormatOpen(true); }} /> : (
        <ArtifactToolbar
          artifact={artifact}
          kind={draft.kind}
          title={draft.title}
          shareUrl={shareUrl}
          shared={shared}
          access={{ canShare, canDelete, team, seesComments, onWithdraw }}
          dirty={autosave.dirty}
          source={{ open: sourceOpen, onToggle: toggleSource }}
          onRequestDelete={() => { if (!deleting) confirmDelete.request(remove); }}
          onRestored={(restored) => { reset(restored); onUpdated(restored); }}
          onUpdated={onUpdated}
          fullWidth={fullWidth}
          harness={harness}
          onChangeFormat={() => { setFormatOpen(true); }}
          onAttachFile={attachBeside.onAttachFile}
          notice={notice}
        />
      )}
      {/* The page is the document's drop zone: a file dropped on the title block or under the text lands in the text. A new, empty page takes files itself. */}
      <div ref={outerRef} data-slot="detail-outer" className={detailOuterClass(draft.kind === "ui")} {...dropZoneProps(page.takesFiles)}>
        {shared ? <ShareBanner shareUrl={shareUrl} isPublic={artifact.visibility === "public"} column={column} /> : null}
        {/* The title block is part of the page: it scrolls away with the body and sits on the body's surface, in the artifact's theme. */}
        <PaneHead theme={theme}>
          <TitleFields title={draft.title} icon={draft.icon} summary={draft.summary} update={update} titleRef={titleRef} onEnter={focusBody} column={column} className={surface} />
          <ArtifactOrganizers artifact={artifact} kind={draft.kind} onChangeFormat={() => { setFormatOpen(true); }} onUpdated={onUpdated} column={column} className={cn(gutterRoom, surface)} hidden={page.blank} />
          {/* A save that did not go through keeps the meta line in view; the notices that arrive always stay in view. */}
          <PinnedInPane theme={theme} pinned={isSaveProblem(autosave.status)} slot="detail-status">
            <SaveStatusBar
              status={autosave.status}
              dirty={autosave.dirty}
              length={draft.content.length}
              updatedAt={artifact.updatedAt}
              updatedBy={artifact.updatedBy}
              harness={artifact.harness}
              stored={!page.blank}
              link={page.blank ? undefined : { publicId: artifact.publicId, url: shareUrl }}
              onRetry={autosave.retryNow}
              column={column}
              className={cn(gutterRoom, surface)}
            />
            <PinnedInPane theme={theme} slot="detail-notices">
              <ConflictNotice status={autosave.status} onLoadTheirs={autosave.loadTheirs} onKeepMine={autosave.keepMine} column={column} />
              <AgentSaveNotice show={autosave.agentSaved} onDismiss={autosave.dismissAgentSaved} column={column} history={noticeHistory} />
              <CatchUpNotice notice={catchUp.notice} column={column} history={noticeHistory} />
            </PinnedInPane>
          </PinnedInPane>
        </PaneHead>
        {/* A rendered view has no field to focus first, so the pane itself takes focus for Page Up/Down, Space, and the arrows. */}
        <div
          ref={bodyRef}
          data-slot="detail-body"
          role="region"
          aria-label="Content"
          tabIndex={hasInlineField(draft.kind, sourceOpen) ? undefined : 0}
          className={detailBody}
        >
          <SheetKeyContext value={artifact.publicId}>
            <ArtifactSheetFormat artifactId={sheetFormatTarget(draft.kind, artifact.id)} stored={artifact.sheetFormat}>
            <BlockMenuFor artifact={artifact} canComment={seesComments} stored={!page.blank}>
            <InlineContent
              kind={draft.kind}
              content={draft.content}
              language={draft.language}
              title={draft.title}
              files={artifact.files}
              pageKey={artifact.publicId}
              revision={revision}
              sourceOpen={sourceOpen}
              fullWidth={fullWidthShown}
              theme={theme}
              onChange={(content) => { update("content", content); }}
              onShowSource={() => { if (!sourceOpen) toggleSource(); }}
              onHideSource={() => { if (sourceOpen) toggleSource(); }}
              changedFrames={catchUp.frames}
            />
            </BlockMenuFor>
            </ArtifactSheetFormat>
          </SheetKeyContext>
          <BlankPageFilesSlot page={page} dragging={dragging} column={column} />
          {page.blank ? null : <FilesSlot artifact={artifact} kind={draft.kind} content={draft.content} body={bodyRef} hasDocument={!sourceOpen} api={filesApi} fallbackApi={attachApi} onUpdated={onUpdated} column={column} dragging={attachBeside.dragging} onUseAsPage={(html) => { update("content", html); }} />}
        </div>
      </div>
      <FormatDialog
        open={formatOpen}
        onOpenChange={setFormatOpen}
        kind={draft.kind}
        language={draft.language}
        content={draft.content}
        storedContent={artifact.content}
        blank={page.blank}
        onApply={(kind, language, content) => {
          dismissDetected();
          // A new format draws the content with another editor, so it remounts.
          replace({ ...draft, kind, language, content }, kind !== draft.kind || content !== draft.content);
        }}
      />
      {/* Draws the frames of a canvas for agents, out of sight. Beside the content, never inside it, so View source does not stop it. */}
      <EditorFrameCaptures artifact={artifact} stored={!page.blank} />
      <ConfirmDialog
        state={confirmDelete.dialog}
        title="Delete this artifact?"
        description={`“${artifact.title}” will be removed for you and for every agent that reads it. This cannot be undone.`}
        confirmLabel="Delete"
        pending={deleting}
      />
    </section>
    </InlineCommentsProvider>
  );
}
