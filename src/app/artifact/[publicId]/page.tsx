import { IconClock } from "@tabler/icons-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { toShareTeams } from "@/components/app/share-teams";
import { ArtifactIcon } from "@/components/artifact-icon/artifact-icon";
import { TitleIcon } from "@/components/artifact-icon/title-icon";
import { TitleTheme } from "@/components/artifact-theme/title-theme";
import { AddCoverButton } from "@/components/artifact-cover/add-cover-button";
import { ArtifactCover } from "@/components/artifact-cover/artifact-cover";
import { ApprovedArticle } from "@/components/artifact-page/approved-article";
import { ServerPageHost } from "@/components/artifact-view/server-page-host";
import { ViewNotice } from "@/components/artifact-view/view-notice";
import { ArtifactHeader } from "@/components/artifact-page/artifact-header";
import { ArtifactPageFooter } from "@/components/artifact-page/artifact-page-footer";
import { ArtifactPageTheme } from "@/components/artifact-page/artifact-page-theme";
import { ArtifactHeaderMenu } from "@/components/artifact-page/artifact-header-menu";
import { ArtifactPageShare } from "@/components/artifact-page/page-share";
import type { CsvDownloadSetting } from "@/components/artifact-page/csv-download-item";
import { EditorIsland } from "@/components/artifact-page/editor-island";
import { InlineBody, InlineSummary, InlineTitle } from "@/components/artifact-page/inline-fields";
import { PageAttachedFiles } from "@/components/artifact-page/page-attached-files";
import { PageConflictNotice, PageEditorChromeProvider } from "@/components/artifact-page/page-editor-chrome";
import { keepsRenderedView } from "@/components/artifact-page/page-lock-rules";
import { ReportDialog } from "@/components/artifact-page/report-dialog";
import { StickyChrome } from "@/components/artifact-page/sticky-chrome";
import { ArtifactView } from "@/components/artifact-view/artifact-view";
import { BlockLinkTarget } from "@/components/block-links/block-link-target";
import { ReaderBlockMenu } from "@/components/block-links/reader-block-menu";
import { SheetFill } from "@/components/artifact-view/sheet-fill";
import { CsvExportContext } from "@/components/artifact-view/csv-export";
import { ArtifactSheetFormat } from "@/components/artifact-view/sheet-format";
import { ThemeBackdrop, ThemeScope } from "@/components/artifact-view/theme-scope";
import { PageOrganizers } from "@/components/projects/page-organizers";
import { CommentThread } from "@/components/comments/comment-thread";
import { HarnessByline } from "@/components/harness/harness-byline";
import { InlineCommentSurface } from "@/components/inline-comments/inline-comment-surface";
import { InlineCommentsProvider } from "@/components/inline-comments/inline-comments-provider";
import { LastEdited } from "@/components/history/last-edited";
import { ViewBeacon } from "@/components/views/view-beacon";
import { getViewableArtifact, type ViewableArtifact } from "@/lib/access";
import { readViewMentions } from "@/lib/comments/document-mention-view";
import type { MentionKind } from "@/lib/comments/mentions";
import { canSeeComments } from "@/lib/comments/setting-rules";
import { filesForViewer } from "@/lib/files/download";
import { csvFileName, mayExportCsv } from "@/lib/csv-export/rules";
import { canChangeCsvDownloadFor } from "@/lib/csv-export/store";
import { dropZoneProps } from "@/components/editor/rich/media-bridge";
import type { FileDto } from "@/lib/files/types";
import { accountCreatedAt } from "@/lib/account-age";
import { loadActor } from "@/lib/agents/queries";
import { loadArtifactByline } from "@/lib/artifact-byline";
import { iconTitlePrefix } from "@/lib/artifact-icons";
import type { ArtifactEditorDto } from "@/lib/artifact-types";
import { showsAuthorNote } from "@/lib/html/rules";
import { artifactOgMetadata, artifactPagePath } from "@/lib/og/artifact-og";
import { hasWidthSetting, bodyFillsColumnClass, pageColumnClass, usesFullWidth } from "@/lib/page-width/rules";
import { pageOrganizersFor } from "@/lib/projects/page-project";
import { isReportable } from "@/lib/reports/rules";
import { isSearchIndexable, pageRobots, showsInSearch } from "@/lib/search/search-rules";
import { getSession } from "@/lib/session";
import { loadPageShare, type PageShare } from "@/lib/sharing/page-share";
import { siteUrl } from "@/lib/site-origin";
import { resolveThemeFor } from "@/lib/themes/artifact-theme-context";
import { themeIdForReader } from "@/lib/themes/theme-privacy";
import { noThemeChoices, type ThemeChoices } from "@/lib/themes/theme-choice-types";
import { artifactThemeChoices } from "@/lib/themes/theme-choices";
import { lockedMode } from "@/lib/themes/style";
import { cn } from "@/lib/utils";
import { isReviewedLevel } from "@/lib/versions/rules";
import { countsViews } from "@/lib/views/view-rules";
import { visibilityCopy, visibilitySentence, type VisibilityCopy } from "@/lib/visibility-copy";

export const instant = false;

const notFoundMetadata: Metadata = { title: "Artifact not found", robots: { index: false, follow: false } };

/** The artifact's public id and the signed-in viewer's id (null when signed out). */
async function readerOf(params: Promise<{ publicId: string }>) {
  const [{ publicId }, session] = await Promise.all([params, getSession()]);
  return { publicId, viewerId: session?.user.id ?? null };
}

/**
 * The artifact for this viewer. getViewableArtifact, the session, the team
 * row, the author, and the account age are deduplicated per request (React
 * cache), so the page and generateMetadata share one read of each.
 */
async function load(params: Promise<{ publicId: string }>) {
  const { publicId, viewerId } = await readerOf(params);
  return getViewableArtifact(publicId, viewerId);
}

/**
 * Whether search engines may index this page: public, someone who can share
 * it turned on "Show in search engines", and the author's account is past
 * its first days. A failed account lookup counts as a new account.
 */
async function indexable(record: ViewableArtifact["record"]) {
  if (!showsInSearch(record)) return false;
  const createdAt = await accountCreatedAt(record.userId).catch(() => null);
  return isSearchIndexable(record, createdAt);
}

/**
 * The tab title comes from the version this viewer reads. The description
 * and link-preview tags come only from what a signed-out reader sees (the
 * approved version of a link or public artifact, see artifactOgMetadata), so
 * an unapproved edit, or a private or team artifact, never reaches link
 * previews or search results; those pages keep the site's description.
 * A public page may be indexed (links not followed) only when its author
 * turned on "Show in search engines" and their account is a few days old;
 * every other page is noindex (src/lib/search/search-rules.ts). src/proxy.ts answers 404 before this runs when the viewer
 * cannot read the artifact.
 */
export async function generateMetadata({ params }: PageProps<"/artifact/[publicId]">): Promise<Metadata> {
  const { publicId, viewerId } = await readerOf(params);
  const viewable = await getViewableArtifact(publicId, viewerId);
  if (!viewable) return notFoundMetadata;
  const { record, view } = viewable;
  // The preview tags are what a signed-out reader gets, decided from the row this request already loaded.
  const [ogMetadata, searchIndexable] = await Promise.all([artifactOgMetadata(record.publicId, viewerId), indexable(record)]);
  return {
    ...ogMetadata,
    title: `${iconTitlePrefix(view.icon)}${view.title}`,
    // Agents that read HTML find the Markdown version here (src/lib/markdown).
    alternates: { canonical: artifactPagePath(record.publicId), types: { "text/markdown": `/artifact/${record.publicId}.md` } },
    robots: pageRobots(searchIndexable),
  };
}

/** Tells the author and team members that readers outside the team still see the approved version. */
function PendingEditNotice({ viewable }: { viewable: ViewableArtifact }) {
  if (!viewable.editPending) return null;
  return (
    <p role="status" className="mt-6 flex items-start gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm leading-5 text-muted-foreground">
      <IconClock className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground">Changes waiting for approval.</span> You see the latest version. Readers outside the team see the last approved version until a team owner or admin approves the changes.
      </span>
    </p>
  );
}

/** What the body draws from: the artifact, its files, and the @handles its text shows as chips (readViewMentions). */
interface BodyProps { viewable: ViewableArtifact; files: FileDto[]; mentions: ReadonlyMap<string, MentionKind> }

/** The artifact itself: the shared cached render for an approved version, or a fresh render of the latest. */
function ArtifactBody({ viewable, files, mentions }: BodyProps) {
  const { view, version } = viewable;
  const pageKey = viewable.record.publicId;
  if (version.versionId) return <ApprovedArticle versionId={version.versionId} savedAt={viewable.served.updatedAt.toISOString()} files={files} pageKey={pageKey} />;
  return <ArtifactView kind={view.kind} content={view.content} title={view.title} language={view.language} files={files} pageKey={pageKey} mentions={mentions} />;
}

/** Who saved the version this reader sees, or null when they are gone. Shares the byline's lookup when it is the author (loadActor). */
async function lastEditor(userId: string | null): Promise<ArtifactEditorDto | null> {
  if (!userId) return null;
  const actor = await loadActor(userId);
  return actor ? { id: userId, kind: actor.kind, handle: actor.handle, name: actor.name } : null;
}

/**
 * With a cover and an icon, the icon sits across the cover's lower edge, as
 * in Notion: this box is pulled up by half its height and the icon is
 * centred in it, whatever the icon's size. It is only as wide as what it
 * holds, so the cover's own controls at its bottom right stay clickable.
 */
const overCoverClass = "relative -mt-8 mb-2 flex h-16 w-fit items-end gap-1 sm:-mt-10 sm:h-20";

/** The editors' icon row: the icon (or Add icon), the theme, and Add cover while there is no cover. */
function EditorHeadingIcon({ viewable, themeChoices, overCover }: { viewable: ViewableArtifact; themeChoices: ThemeChoices; overCover: boolean }) {
  const { view, record } = viewable;
  const controlSpace = view.icon ? "mb-2" : "mb-1";
  return (
    <div data-page-icon={overCover ? "over-cover" : "in-flow"} className={overCover ? overCoverClass : "flex flex-wrap items-end gap-1"}>
      <TitleIcon key={view.icon ?? ""} publicId={record.publicId} icon={view.icon} className={overCover ? "mb-0 flex self-center" : ""} />
      <div className={controlSpace}>
        <TitleTheme key={JSON.stringify(view.theme)} publicId={record.publicId} theme={view.theme} choices={themeChoices} />
      </div>
      {view.cover ? null : <div className={controlSpace}><AddCoverButton publicId={record.publicId} /></div>}
    </div>
  );
}

/** The page icon above the title: the icon, theme, and Add cover controls for editors, the icon alone for readers. */
function HeadingIcon({ viewable, themeChoices }: { viewable: ViewableArtifact; themeChoices: ThemeChoices }) {
  const { view } = viewable;
  const overCover = Boolean(view.cover && view.icon);
  if (viewable.canEdit) return <EditorHeadingIcon viewable={viewable} themeChoices={themeChoices} overCover={overCover} />;
  if (!view.icon) return null;
  if (overCover) {
    return (
      <div data-page-icon="over-cover" className={overCoverClass}>
        <div className="flex self-center"><ArtifactIcon icon={view.icon} size="page" /></div>
      </div>
    );
  }
  return <div data-page-icon="in-flow" className="mb-2"><ArtifactIcon icon={view.icon} size="page" /></div>;
}

/**
 * The summary as readers see it. For editors an empty summary keeps the
 * height of the field it becomes ("Add a one-line summary"), so nothing
 * below moves when editing unlocks.
 */
function SummaryReadView({ summary, editable }: { summary: string; editable: boolean }) {
  if (summary) return <p className="mt-4 text-md leading-7 text-muted-foreground">{summary}</p>;
  return editable ? <div aria-hidden data-summary-space="" className="mt-4 h-7" /> : null;
}

/**
 * Icon, title, summary, the project (for editors only), who saved it last,
 * and whether changes wait for approval. For editors the title and summary
 * are fields in the same place (inline-fields.tsx). Who can see it is the
 * header's visibility badge, so the heading does not repeat it.
 */
function ArtifactHeading({ viewable, editor, organizers, themeChoices }: { viewable: ViewableArtifact; editor: ArtifactEditorDto | null; organizers: React.ReactNode; themeChoices: ThemeChoices }) {
  const { view } = viewable;
  // Who made it: the agent harness of the version this reader is served (anyone who can read it may see it), else the source the agent gave.
  // A detected unknown client says less than the source it gave, so the source wins over "via another agent"; a chosen "Other agent" still shows.
  const served = viewable.served.harness;
  const harness = served?.id === "other" && !served.overridden && view.source ? null : (served?.id ?? null);
  const meta = [!harness && view.source ? `Source ${view.source}` : null].filter(Boolean);
  return (
    <>
      <div className="group/title">
        <HeadingIcon viewable={viewable} themeChoices={themeChoices} />
        <InlineTitle>{view.title}</InlineTitle>
      </div>
      <InlineSummary><SummaryReadView summary={view.summary} editable={viewable.canEdit} /></InlineSummary>
      {organizers}
      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <LastEdited editor={editor} at={view.updatedAt.toISOString()} className="text-sm" />
        <HarnessByline harness={harness} />
        {meta.length > 0 ? <span>· {meta.join(" · ")}</span> : null}
      </div>
      <PendingEditNotice viewable={viewable} />
    </>
  );
}

/**
 * The project and tag controls, only for those who may edit the artifact: its author
 * and members of the team it is shared through. Everyone else, including
 * every reader of a link or public page, never receives the project.
 */
async function loadOrganizers(viewable: ViewableArtifact, session: { user: { id: string } } | null) {
  const values = await pageOrganizersFor(viewable, session ? session.user.id : null).catch(() => undefined);
  if (values === undefined) return null;
  return <PageOrganizers artifactId={viewable.record.id} project={values.project} tags={values.tags} />;
}

/** The team presets and team default the theme picker offers, only for editors (who belong to the team). */
async function loadThemeChoices(viewable: ViewableArtifact, viewerId: string | null): Promise<ThemeChoices> {
  if (!viewable.canEdit || !viewerId) return noThemeChoices;
  return artifactThemeChoices(viewerId, viewable.record).catch((error: unknown) => {
    console.error("[themes] Theme choices failed", error instanceof Error ? error.name : "unknown error");
    return noThemeChoices;
  });
}

/**
 * Whether this signed-in reader gets the comment section. With comments off,
 * or for readers outside the team when they are team-only, the page has no
 * comment section at all.
 */
function seesComments(viewable: ViewableArtifact, viewerId: string) {
  const { record } = viewable;
  return canSeeComments(record.comments, { canViewArtifact: true, isAuthor: record.userId === viewerId, isTeamMember: viewable.isTeamMember });
}

/** Under the artifact: the sign-up line for readers outside the workspace, and Report for link and public artifacts. */
function SignUpAndReport({ copy, publicId, visibility }: { copy: VisibilityCopy; publicId: string; visibility: ViewableArtifact["record"]["visibility"] }) {
  const reportable = isReportable(visibility);
  if (!copy.showSignUp && !reportable) return null;
  return (
    <div className="mt-10 flex flex-wrap items-baseline justify-between gap-4 text-sm leading-6 text-muted-foreground">
      {copy.showSignUp ? (
        <p>
          Shared from artifacts.space, a shared artifact hub for coding agents.{" "}
          <Link href="/sign-up" className="text-foreground underline underline-offset-4 decoration-border hover:decoration-foreground">Create your own workspace</Link>
        </p>
      ) : null}
      {reportable ? <ReportDialog publicId={publicId} /> : null}
    </div>
  );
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
 * to copy a link to it. An editor's web page, diagram, or board is drawn by
 * InlineBody from the start (`read`), so unlocking never draws it again.
 */
function LinkableBody({ canComment, ...body }: BodyProps & { canComment: boolean }) {
  const { viewable } = body;
  const { view } = viewable;
  if (viewable.canEdit && !viewable.version.versionId && keepsRenderedView(view.kind)) return <InlineBody canComment={canComment} read={{ kind: view.kind, content: view.content, language: view.language, title: view.title, files: body.files, pageKey: viewable.record.publicId }} />;
  return (
    <InlineBody canComment={canComment}>
      <ReaderBlockMenu publicId={viewable.record.publicId} enabled={viewable.view.kind === "markdown"}>
        <BodyReadView {...body} />
      </ReaderBlockMenu>
    </InlineBody>
  );
}

/**
 * Above an HTML page that is shared by link or with everyone, for readers
 * who cannot edit it: the page is its author's, not this site's, so a form
 * in it that asks for a password is not ours. With the Report link, here
 * where the page is, as well as in the footer.
 */
function SharedPageNotice({ viewable }: { viewable: ViewableArtifact }) {
  if (!showsAuthorNote({ kind: viewable.view.kind, canEdit: viewable.canEdit, visibility: viewable.record.visibility })) return null;
  return (
    <ViewNotice title="This page was made by its author, not by artifacts.space." className="mb-4">
      <p>It runs in a sandbox, apart from your account. Do not type a password or payment details into it. <ReportDialog publicId={viewable.record.publicId} /></p>
    </ViewNotice>
  );
}

/** Whether this reader may take a CSV's data out: editors always; everyone else while "Allow CSV download" is on. */
function exportsCsv(viewable: ViewableArtifact): boolean {
  return mayExportCsv({ canEdit: viewable.canEdit }, { kind: viewable.view.kind, allowCsvDownload: viewable.record.allowCsvDownload });
}

/** The header's Copy and Download CSV: both only for a reader who may take the data out; Download only for a CSV. */
function exportControls(viewable: ViewableArtifact) {
  if (!exportsCsv(viewable)) return { content: null, download: null };
  const { view, record } = viewable;
  const download = view.kind === "csv" ? { href: `/artifact/${record.publicId}/raw`, filename: csvFileName(view.title) } : null;
  return { content: view.content, download };
}

/**
 * Share in the header, only for someone who may share the artifact (its
 * author, or the person who added the agent that wrote it): the same dialog
 * and server actions as the workspace. Everyone else, and the sharer when
 * the load fails, keeps the read-only status.
 */
async function loadShare(viewable: ViewableArtifact, viewerId: string | null) {
  return loadPageShare(viewable, viewerId).catch((error: unknown) => {
    console.error("[sharing] The page's share settings could not be loaded", error instanceof Error ? error.name : "unknown error");
    return null;
  });
}

/** The sharer's Share button for the header, or null for the read-only status. */
function shareButton(share: PageShare | null, publicId: string, sentence: string) {
  if (!share) return null;
  return <ArtifactPageShare artifact={share.artifact} teams={toShareTeams(share.teams)} sentence={sentence} shareUrl={siteUrl(artifactPagePath(publicId))} />;
}

/** "Allow CSV download" for the More menu, only for someone who may change it (the author, or a team owner or admin). */
async function csvDownloadSetting(viewable: ViewableArtifact, viewerId: string | null): Promise<CsvDownloadSetting | null> {
  const { record } = viewable;
  if (!viewable.canEdit || viewable.view.kind !== "csv") return null;
  return (await canChangeCsvDownloadFor(viewerId, record)) ? { artifactId: record.id, on: record.allowCsvDownload } : null;
}

/**
 * A CSV's formatting (a display setting on the row, like Full width):
 * editors may change it, readers see it. While the owner keeps downloads
 * off, the grid copies nothing for readers who cannot edit.
 */
function SheetFormatFor({ viewable, children }: { viewable: ViewableArtifact; children: React.ReactNode }) {
  if (viewable.view.kind !== "csv") return children;
  const { record } = viewable;
  return (
    <CsvExportContext value={exportsCsv(viewable)}>
      <ArtifactSheetFormat artifactId={viewable.canEdit ? record.id : null} stored={record.sheetFormat}>{children}</ArtifactSheetFormat>
    </CsvExportContext>
  );
}

/** The space above the heading: less under a cover, and none when the icon sits across the cover's edge (HeadingIcon pulls it up). */
function mainTopClass(view: ViewableArtifact["view"]) {
  if (!view.cover) return null;
  return view.icon ? "pt-0 sm:pt-0" : "pt-8 sm:pt-10";
}

/**
 * For someone who may edit, the page's column is the drop zone of the
 * document in it: a file dropped on the title or under the text lands in
 * the text (media-bridge.ts). Readers get no zone.
 */
function editorDropZone(canEdit: boolean): Partial<ReturnType<typeof dropZoneProps>> {
  return canEdit ? dropZoneProps() : {};
}

export default async function ArtifactPage({ params }: PageProps<"/artifact/[publicId]">) {
  const viewable = await load(params);
  if (!viewable) notFound();
  const { record, view } = viewable;
  // getSession is deduplicated per request, so these reuse load()'s lookup.
  const copy = visibilityCopy(record.visibility);
  const [byline, files, session, editor, organizers, resolved, themeChoices, csvDownload, share, mentions] = await Promise.all([
    loadArtifactByline(record, viewable.isTeamMember),
    filesForViewer(viewable),
    getSession(),
    lastEditor(view.editedBy),
    getSession().then((session) => loadOrganizers(viewable, session)),
    // The artifact's own theme, then its team's default, then the site default: the same for every reader.
    resolveThemeFor(record, view.theme),
    getSession().then((session) => loadThemeChoices(viewable, session?.user.id ?? null)),
    getSession().then((session) => csvDownloadSetting(viewable, session?.user.id ?? null)),
    getSession().then((session) => loadShare(viewable, session?.user.id ?? null)),
    readViewMentions(viewable),
  ]);
  const sentence = visibilitySentence(copy, byline);
  const { theme, presetId, source } = resolved;
  // Full width is a display setting on the row, not part of a version: every reader sees the current choice. A CSV is always full width.
  const fullWidth = usesFullWidth(view.kind, record.fullWidth);
  const column = pageColumnClass(fullWidth);
  const canComment = session !== null && seesComments(viewable, session.user.id);

  return (
    // The header, comments, and footer wear the artifact theme's colors (none for an unthemed artifact) and swap with it.
    <ArtifactPageTheme theme={theme} overlays className="min-h-screen">
      {/* An HTML artifact's page runs in a sandbox on this deployment's page host. */}
      <ServerPageHost>
      {/* For editors, the in-place editor below publishes its save status and More menu to the header above it. */}
      <PageEditorChromeProvider>
        <StickyChrome>
          <ArtifactHeader
            column={column}
            visibility={record.visibility}
            sentence={sentence}
            share={shareButton(share, record.publicId, sentence)}
            {...exportControls(viewable)}
            menu={viewable.canEdit ? <ArtifactHeaderMenu theme={theme} widthSetting={hasWidthSetting(view.kind)} csvDownload={csvDownload} waiting={{ publicId: record.publicId, title: record.title, updatedAt: record.updatedAt.toISOString(), reviewed: isReviewedLevel(record.visibility), fullWidth: record.fullWidth, files }} /> : null}
          />
        </StickyChrome>
        {/* A theme that locks light or dark sets that mode on the backdrop too, so comments and controls on it stay readable. */}
        <ThemeBackdrop theme={theme} className={cn("text-foreground", lockedMode(theme))}>
          {view.cover ? (
            <ThemeScope theme={theme}>
              <ArtifactCover publicId={record.publicId} cover={view.cover} editable={viewable.canEdit} fullWidth={fullWidth} hasIcon={Boolean(view.icon)} />
            </ThemeScope>
          ) : null}
          <main className={cn("mx-auto w-full py-12 sm:py-16", column, mainTopClass(view))} data-full-width={fullWidth}>
            {/* A Markdown artifact takes comments on its words: highlights in the text, threads in cards at them, and the list below. */}
            <InlineCommentsProvider publicId={record.publicId} kind={view.kind} canComment={canComment}>
            {/* The artifact and its in-place editor fill the page's column, as the title above them does; the comments under them keep their own measure. */}
            {/* For someone who may edit a document, this column is its drop zone: a file dropped on the title or under the text lands in the text. */}
            <div className={bodyFillsColumnClass} {...editorDropZone(viewable.canEdit)}>
              <EditorIsland viewable={viewable} viewerId={session?.user.id ?? ""} files={files}>
                <ThemeScope theme={theme} className="text-foreground" data-artifact-theme={themeIdForReader(presetId, viewable.canEdit)} data-theme-source={source}>
                  <ArtifactHeading viewable={viewable} editor={editor} organizers={organizers} themeChoices={themeChoices} />
                  <PageConflictNotice />
                  <article className="mt-10" data-block-links="">
                    <SharedPageNotice viewable={viewable} />
                    {/* A CSV's grid fills the window under the header, as a sheet does. */}
                    <SheetFill artifactKey={record.publicId}>
                      {/* Banding and column alignment, the same for every reader; editors change them from the grid. */}
                      <SheetFormatFor viewable={viewable}>
                        <LinkableBody viewable={viewable} files={files} mentions={mentions} canComment={canComment} />
                      </SheetFormatFor>
                    </SheetFill>
                  </article>
                  {/* For someone who may edit a format that keeps attachments beside its content: the attached files, "Attach file", and a file dropped on the page. */}
                  <PageAttachedFiles />
                  {/* Opens links to one block (#block=…): scrolls to it and highlights it. */}
                  <BlockLinkTarget />
                </ThemeScope>
              </EditorIsland>
            </div>
            <SignUpAndReport copy={copy} publicId={record.publicId} visibility={record.visibility} />
            {/* Comments are for signed-in readers the comments setting lets in; the thread checks access itself too. */}
            {canComment ? <CommentThread publicId={record.publicId} className="mt-12 border-t pt-8" raised /> : null}
            </InlineCommentsProvider>
          </main>
        </ThemeBackdrop>
      </PageEditorChromeProvider>
      </ServerPageHost>
      {/* Cookieless view count for the author; people who can edit are never counted (the server checks too). */}
      {countsViews(record.visibility) && !viewable.canEdit ? <ViewBeacon publicId={record.publicId} /> : null}
      <ArtifactPageFooter column={column} />
    </ArtifactPageTheme>
  );
}
