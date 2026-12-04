"use client";

import { useCallback, useMemo, useRef, useState, type RefObject } from "react";

import type { SaveArtifact } from "@/components/app/artifact-editor/use-autosave";
import { ArtifactHeader } from "@/components/artifact-page/artifact-header";
import { ArtifactHeaderMenu } from "@/components/artifact-page/artifact-header-menu";
import { PageAttachedFiles } from "@/components/artifact-page/page-attached-files";
import { PageConflictNotice, PageEditorChromeProvider } from "@/components/artifact-page/page-editor-chrome";
import { StickyChrome } from "@/components/artifact-page/sticky-chrome";
import { InlineSummary, InlineTitle } from "@/components/artifact-page/inline-fields";
import { PageEditFrame, PageInlineEditor, usePageEditor } from "@/components/artifact-page/page-inline-editor";
import { WaitingBody } from "@/components/artifact-page/waiting-body";
import { ArtifactView } from "@/components/artifact-view/artifact-view";
import { SheetFill } from "@/components/artifact-view/sheet-fill";
import { SheetFormatProvider, type SheetFormatSaver } from "@/components/artifact-view/sheet-format";
import { ConfirmationsProvider } from "@/components/confirmations-provider";
import { dropZoneProps } from "@/components/editor/rich/media-bridge";
import { EditorMediaProvider } from "@/components/editor/rich/media-context";
import { Button } from "@/components/ui/button";
import type { AttachFilesApi } from "@/components/files/attached-files";
import type { ArtifactDto, ArtifactKind } from "@/lib/artifact-types";
import { appFlowCanvas } from "@/lib/canvas/fixtures";
import { bodyFillsColumnClass, pageColumnClass, usesFullWidth } from "@/lib/page-width/rules";
import { fullMessage } from "@/lib/files/limit-rules";
import type { FileDto } from "@/lib/files/types";
import { plainSheetFormat } from "@/lib/sheet-format/rules";
import { sheetAtLimit } from "@/lib/ui/fixtures/formats";
import { visibilityCopy, visibilitySentence } from "@/lib/visibility-copy";

import { PageCatchUp, type FixtureCatchUp } from "./catch-up-fixture";
import { fixtureFiles, fixturePageFile, memoryPageFilesApi, type FixtureFiles } from "./fixture-page-files";
import { fixtureMediaUpload, fixtureMediaUrl } from "./fixture-media";
import { counterPage, dataUi, fixtureArtifact, longJson, longMarkdown, longUi, shortUi, styledUi, type EditorFixtureKind } from "./fixture-content";

const samples: Record<EditorFixtureKind, { kind: ArtifactKind; content: () => string }> = {
  ui: { kind: "ui", content: longUi },
  json: { kind: "json", content: longJson },
  markdown: { kind: "markdown", content: longMarkdown },
  blocks: { kind: "ui", content: shortUi },
  styled: { kind: "ui", content: styledUi },
  data: { kind: "ui", content: dataUi },
  sheet: { kind: "csv", content: sheetAtLimit },
  canvas: { kind: "canvas", content: () => JSON.stringify(appFlowCanvas, null, 2) },
  html: { kind: "html", content: counterPage },
};

/** Sheet formatting kept in memory, so the format menus work without a database. */
const keepFormatInMemory: SheetFormatSaver = (next) => Promise.resolve(next);

/** A formatting save that always fails, as when the connection drops: the failing-save test uses it. */
const failFormatSave: SheetFormatSaver = () => Promise.reject(new Error("The fixture is offline."));

/** The summary an "agent" saves in the fixture's agent mode, just before the person's first save lands. */
const FIXTURE_AGENT_SUMMARY = "An agent rewrote this summary.";

/**
 * A save that keeps the change in memory, so autosave runs end to end
 * without a database. With `agentFirst`, an agent saves a new summary just
 * before the person's first save, which goes through over it, as the server
 * does (src/lib/artifact-save.ts).
 */
function useMemorySave(savedRef: RefObject<ArtifactDto>, agentFirst: boolean, files: FixtureFiles): SaveArtifact {
  const agentPending = useRef(agentFirst);
  return useCallback((_id, changes) => {
    const overAgents = agentPending.current;
    agentPending.current = false;
    const before = overAgents ? { ...savedRef.current, summary: FIXTURE_AGENT_SUMMARY } : savedRef.current;
    // As the server does: a save answers with the artifact's files as they are now.
    savedRef.current = { ...before, ...changes, files: files.get(), updatedAt: new Date().toISOString() };
    return Promise.resolve({ success: true, data: savedRef.current, savedOverAgents: overAgents });
  }, [savedRef, files]);
}

/**
 * Attached files kept in memory, so "Attach file" and a file dropped on
 * the page run end to end without a database or file storage. A file
 * named `refused…` is refused by the attach, as the server refuses one
 * over the artifact's limit.
 */
function useMemoryAttach(artifact: ArtifactDto, attached: FixtureFiles): AttachFilesApi {
  const uploaded = useRef(new Map<string, FileDto>());
  return useMemo(() => ({
    send: (file, report) => {
      report.progress(100);
      const stored: FileDto = { id: crypto.randomUUID(), filename: file.name, contentType: file.type || "application/octet-stream", size: file.size, createdAt: new Date().toISOString(), replacedAt: null };
      uploaded.current.set(stored.id, stored);
      return Promise.resolve({ success: true, data: stored });
    },
    attach: (_artifactId, fileIds) => {
      const files = fileIds.flatMap((fileId) => uploaded.current.get(fileId) ?? []);
      if (files.some((file) => file.filename.startsWith("refused"))) return Promise.resolve({ success: false, error: fullMessage("plain") });
      attached.set([...attached.get(), ...files]);
      return Promise.resolve({ success: true, data: { ...artifact, files: attached.get() } });
    },
    replace: () => Promise.resolve({ success: false, error: "The fixture does not replace files." }),
    discard: (fileId) => Promise.resolve(uploaded.current.delete(fileId)),
    // A web page's page files, in the same list (fixture-page-files.ts).
    page: memoryPageFilesApi(() => ({ artifact: () => artifact, files: attached })),
  }), [artifact, attached]);
}

/** "I'm editing" stays in the tab: the fixture has no database. */
const keepSignalInTab = () => Promise.resolve(null);

interface FixtureEditorProps {
  artifact: ArtifactDto;
  /** The artifact as the last save in the tab left it: the editable copy a late page loads. */
  savedRef: RefObject<ArtifactDto>;
  /** The page starts locked, on its read view, and unlocks when the test presses the button. */
  late: boolean;
  save: SaveArtifact;
  onSaved: () => void;
  children: React.ReactNode;
}

/**
 * The page's edit state. With `late` it starts as the artifact page does
 * for an editor (EditSurface): locked, on its read view, until the editable
 * copy arrives, which here is when the test presses "Load the editable
 * copy" (the copy is the last save in the tab, as the server's is); "Fail
 * the editable copy" is the load that did not go through. "Lock the page
 * again" is what the artifact page does when the reader comes back to it
 * with Back: locked, until the editable copy loads anew. The fixture has
 * no server, so its read copy never catches up with a save, as the
 * server's can lag behind one. The buttons are out of the page's flow and
 * stay, so they move nothing.
 */
function LateEditor({ savedRef, save, onSaved, children }: Omit<FixtureEditorProps, "late" | "artifact">) {
  const editor = usePageEditor(null, onSaved);
  const { start, lock } = editor;
  const [failed, setFailed] = useState(false);
  const settled = editor.artifact !== null || failed;
  return (
    <PageEditFrame editor={editor} reviewed={false} save={save} signalEditing={keepSignalInTab} failed={failed}>
      {/* Wraps on a phone, where three buttons in one row would start off the screen. Only the buttons take presses: the row lies over the page. */}
      <div className="pointer-events-none fixed right-2 bottom-2 left-2 z-50 flex flex-wrap justify-end gap-2 *:pointer-events-auto">
        <Button type="button" variant="outline" size="sm" disabled={editor.artifact === null} onClick={lock}>Lock the page again</Button>
        <Button type="button" variant="outline" size="sm" disabled={settled} onClick={() => { setFailed(true); }}>Fail the editable copy</Button>
        <Button type="button" variant="outline" size="sm" disabled={settled} onClick={() => { start(savedRef.current); }}>Load the editable copy</Button>
      </div>
      {children}
    </PageEditFrame>
  );
}

/** The fixture's page editor: unlocked from the start, or `late`. */
function FixtureEditor({ late, artifact, ...props }: FixtureEditorProps) {
  if (late) return <LateEditor {...props} />;
  return <PageInlineEditor artifact={artifact} reviewed={false} onSaved={props.onSaved} save={props.save} signalEditing={keepSignalInTab}>{props.children}</PageInlineEditor>;
}

/**
 * The body, through the artifact page's own piece (WaitingBody): a fixture
 * that unlocks late waits as the page does for someone who may edit. Its
 * read copy lists the files in the other order than the editable copy
 * does, as two queries can for files attached in one call: a page with
 * page files must not load again for that.
 */
function FixtureBody({ artifact, late }: { artifact: ArtifactDto; late: boolean }) {
  const files = late ? [...artifact.files].reverse() : artifact.files;
  const copy = { kind: artifact.kind, content: artifact.content, language: "", title: artifact.title, files, pageKey: artifact.publicId };
  return (
    <WaitingBody viewer={{ canEdit: late, versionId: null }} copy={copy}>
      <ArtifactView kind={artifact.kind} content={artifact.content} title={artifact.title} language="" files={artifact.files} />
    </WaitingBody>
  );
}

/**
 * Development only: the artifact page's layout (pinned header,
 * heading, content, footer) around the real in-place page editor, with a
 * long artifact and no database. Saves stay in memory, or fail on purpose
 * (`failingSaves`) for the test of a save that does not go through, or go
 * over an agent's save first (`agentSaves`) for the notice that says so. With
 * `catchUp`, the editor finds an agent's save of the canvas when the tab
 * comes back (e2e/catch-up.spec.ts). With `lateUnlock`, the page starts
 * locked, as the artifact page does while an editor's copy loads. The
 * layout e2e test edits here.
 */
export function EditorFixture({ kind, failingSaves = false, agentSaves = false, catchUp = null, pageFiles = false, lateUnlock = false }: { kind: EditorFixtureKind; failingSaves?: boolean; agentSaves?: boolean; catchUp?: FixtureCatchUp; pageFiles?: boolean; lateUnlock?: boolean }) {
  // `pageFiles`: a web page that starts with two page files, for the tests that replace and remove one.
  const [seeded] = useState(() => (pageFiles ? [fixturePageFile("css/site.css", 120, "00000000-0000-4000-8000-0000000000c1"), fixturePageFile("img/logo.png", 2048, "00000000-0000-4000-8000-0000000000c2")] : []));
  const artifact = useMemo(() => ({ ...fixtureArtifact({ id: `fixture-${kind}`, kind: samples[kind].kind, title: `Long ${kind} fixture`, content: samples[kind].content() }), files: seeded }), [kind, seeded]);
  const [files] = useState(() => fixtureFiles(seeded));
  const savedRef = useRef(artifact);
  const save = useMemorySave(savedRef, agentSaves, files);
  const onSaved = useCallback(() => undefined, []);
  const attachApi = useMemoryAttach(artifact, files);
  return (
    <div className="min-h-screen">
      <PageEditorChromeProvider>
        <StickyChrome>
          <ArtifactHeader visibility="private" sentence={visibilitySentence(visibilityCopy("private"))} content={artifact.content} menu={<ArtifactHeaderMenu />} />
        </StickyChrome>
        <main className={`mx-auto w-full py-12 sm:py-16 ${pageColumnClass(usesFullWidth(artifact.kind, false))}`}>
          <ConfirmationsProvider initial={[]}>
            <PageCatchUp artifact={artifact} mode={catchUp}>
            {/* As on the artifact page: the column is the document's drop zone, and here its uploads stay in the tab. */}
            <EditorMediaProvider upload={fixtureMediaUpload} urlFor={fixtureMediaUrl}>
            <div {...dropZoneProps()}>
            <FixtureEditor artifact={artifact} savedRef={savedRef} late={lateUnlock} onSaved={onSaved} save={save}>
              <InlineTitle>{artifact.title}</InlineTitle>
              <InlineSummary><p className="mt-4 text-md leading-7 text-muted-foreground">{artifact.summary}</p></InlineSummary>
              <PageConflictNotice />
              <article className={`mt-10 ${bodyFillsColumnClass}`}>
                <SheetFill artifactKey={artifact.publicId}>
                  <SheetFormatProvider stored={plainSheetFormat} save={failingSaves ? failFormatSave : keepFormatInMemory}>
                    <FixtureBody artifact={artifact} late={lateUnlock} />
                  </SheetFormatProvider>
                </SheetFill>
              </article>
              {/* As on the artifact page: the attached files of a format that keeps them beside its content. */}
              <PageAttachedFiles api={attachApi} />
            </FixtureEditor>
            </div>
            </EditorMediaProvider>
            </PageCatchUp>
          </ConfirmationsProvider>
          <p className="mt-10 text-sm leading-6 text-muted-foreground">Shared from artifacts.space, a shared artifact hub for coding agents.</p>
        </main>
      </PageEditorChromeProvider>
      <footer className="border-t">
        <div className={`mx-auto w-full py-6 text-sm text-muted-foreground ${pageColumnClass(false)}`}>artifacts.space</div>
      </footer>
    </div>
  );
}
