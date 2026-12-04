import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ServerPageHost } from "@/components/artifact-view/server-page-host";
import { DocumentMentionsFixture, type FixtureMentions } from "@/components/dev/document-mentions-fixture";
import { EditorFixture } from "@/components/dev/editor-fixture";
import { editorFixtureKinds, type EditorFixtureKind } from "@/components/dev/fixture-content";
import { LinksReaderFixture, linksFixtureMarkdown } from "@/components/dev/links-fixture";
import { listItemsFixtureMarkdown } from "@/components/dev/list-items-fixture";
import { galleryFixtureFiles, galleryFixtureMarkdown, MediaEditorFixture, MediaReaderFixture } from "@/components/dev/media-editor-fixture";

// A development tool, not a navigation target: skip instant-navigation validation.
export const instant = false;

export const metadata: Metadata = {
  title: "Editor fixture",
  robots: { index: false, follow: false },
};

function isFixtureKind(value: unknown): value is EditorFixtureKind {
  return editorFixtureKinds.some((kind) => kind === value);
}

/**
 * What surrounds the editor fixture. `mentions`: the document takes @mentions
 * of three in-memory teammates, as a saved artifact does of real ones ("late": once the test lets the list arrive; "fail": its requests fail until the test says otherwise).
 * `pageHost`: an HTML artifact's page runs on the page host; without it, as
 * on a deployment that has none.
 */
function mentionsMode(value: unknown): FixtureMentions | null {
  if (value === "1") return "on";
  return value === "late" || value === "fail" || value === "private" ? value : null;
}

function FixtureFrame({ mentions, pageHost, children }: { mentions: FixtureMentions | null; pageHost: boolean; children: React.ReactNode }) {
  if (mentions) return <DocumentMentionsFixture mode={mentions}>{children}</DocumentMentionsFixture>;
  return pageHost ? <ServerPageHost>{children}</ServerPageHost> : children;
}

/** The Markdown document fixtures (media, lists, links), or null for the page editor's kinds. */
function documentFixture(kind: unknown, doc: unknown, reader: boolean): React.ReactNode {
  if (kind === "media" && doc === "gallery") return reader ? <MediaReaderFixture /> : <MediaEditorFixture initial={galleryFixtureMarkdown} files={galleryFixtureFiles} />;
  if (kind === "media") return <MediaEditorFixture />;
  if (kind === "lists") return <MediaEditorFixture initial={listItemsFixtureMarkdown} />;
  if (kind === "links") return reader ? <LinksReaderFixture /> : <MediaEditorFixture initial={linksFixtureMarkdown} />;
  return null;
}

async function Fixture({ searchParams }: { searchParams: PageProps<"/dev/editor">["searchParams"] }) {
  const { kind, save, catchup, pagehost, doc, as, files, mentions, unlock } = await searchParams;
  const markdownFixture = documentFixture(kind, doc, as === "reader");
  if (markdownFixture) return markdownFixture;
  const fixture = <EditorFixture kind={isFixtureKind(kind) ? kind : "ui"} failingSaves={save === "fail"} agentSaves={save === "agent"} catchUp={catchup === "agent" || catchup === "agent-again" || catchup === "own-save" ? catchup : null} pageFiles={files === "1"} lateUnlock={unlock === "late"} />;
  return <FixtureFrame mentions={mentionsMode(mentions)} pageHost={pagehost !== "none"}>{fixture}</FixtureFrame>;
}

/**
 * Development-only page for the editor layout e2e test: the page editor on
 * a long artifact, without a database. `?kind=` picks ui, json, markdown, blocks (a short interface), styled (every block styled by a screen prop), data, sheet (a CSV at the size limit), canvas (four phone screens), or html (a page with a script; `?pagehost=none` shows it where no page host is set up, and `?files=1` starts it with two page files; page files stay in the tab, fixture-page-files.ts),
 * or media: the Markdown editor with uploads kept in the tab (media-editor-fixture.tsx; `?doc=gallery` loads a document with several images, and `&as=reader` shows it in the read view),
 * or lists: the same editor on list items that hold code blocks (list-items-fixture.ts),
 * or links: the same editor on a document with links (links-fixture.tsx; `&as=reader` shows it in the read view).
 * `?unlock=late` starts the page locked, on its read view, as the artifact page is while an editor's copy loads, until "Load the editable copy" is pressed ("Fail the editable copy" is the load that did not go through).
 * `?save=fail` fails every save; `?save=agent` lands the first save over an agent's save. `?mentions=1` gives the Markdown document people to @mention (`late`: the list arrives when the test says; `fail`: its requests fail until the test says otherwise).
 * Returns 404 in every other environment.
 */
export default function EditorFixturePage({ searchParams }: PageProps<"/dev/editor">) {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <Suspense>
      <Fixture searchParams={searchParams} />
    </Suspense>
  );
}
