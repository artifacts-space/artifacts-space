"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import type { PageAddress, PageAddressRequest } from "@/lib/page-files/address";
import { endOnThisClock } from "@/lib/page-files/renew-rules";
import { askAgainOnFailure } from "@/lib/page-files/rules";
import { PAGE_ANSWER_MS, pageFramePath, pageLabelFor, pageMessages, pageOrigin, pageSandbox } from "@/lib/page-host/rules";
import { cn } from "@/lib/utils";

import { keepPagesThroughMoves } from "./page-frame-moves";
import { listenToFrame, stopListeningToFrame } from "./page-frame-ready";
import { usePassRenewal, type PagePass } from "./page-renewal";

/**
 * Asks the server where a page loads its files from: the token for its
 * frame's address, for this viewer (src/lib/page-files/actions.ts). Null
 * when the viewer may not read the artifact, or it could not be made.
 */
export type PageAddressLoader = (request: PageAddressRequest) => Promise<PageAddress | null>;

interface PageHost {
  /** The page host's domain, or null where pages cannot run. */
  base: string | null;
  /** How the frames inside get the address of their page's files; null where a page's files cannot load (a fixture without them). */
  address: PageAddressLoader | null;
}

/*
 * The page host for the frames inside. There is none by default, so a page
 * that never set one up (a fixture, a static page) shows no frame; a real
 * page wraps its views in ServerPageHost, which hands over the server's
 * `pageHostBase()` and the action that makes page file addresses.
 */
const PageHostContext = createContext<PageHost>({ base: null, address: null });

/** Gives the page frames inside it the page host's domain (null when pages cannot run here), and how to ask for a page's files address. */
export function PageHostProvider({ base, address, children }: { base: string | null; address?: PageAddressLoader | undefined; children: ReactNode }) {
  const value = useMemo(() => ({ base, address: address ?? null }), [base, address]);
  return <PageHostContext value={value}>{children}</PageHostContext>;
}

/** Whether HTML pages can run on this page: a page host is set up. */
export function usePagesCanRun(): boolean {
  return useContext(PageHostContext).base !== null;
}

/** The version of the artifact the frames inside show, when it is one from History: its page files are the ones it had. */
const PageVersionContext = createContext<string | null>(null);

/** Tells the page frames inside that they show this version of the artifact (History), so they load the page files as that version had them. */
export function PageVersionProvider({ versionId, children }: { versionId: string | null; children: ReactNode }) {
  return <PageVersionContext value={versionId}>{children}</PageVersionContext>;
}

/** Where an artifact's page runs: its origin once the label is worked out, or that it could not be. */
interface PagePlace {
  origin: string | null;
  /** The label could not be worked out: the browser has no Web Crypto here (a site served over plain HTTP). */
  failed: boolean;
}

/** The origin of an artifact's page host. Null before the label is worked out, and where no page host is set up. */
function usePagePlace(pageKey: string): PagePlace {
  const { base } = useContext(PageHostContext);
  const [found, setFound] = useState<{ key: string; origin: string | null } | null>(null);
  const key = `${base ?? ""}\n${pageKey}`;
  useEffect(() => {
    if (!base) return undefined;
    let alive = true;
    pageLabelFor(pageKey)
      .then((label) => { if (alive) setFound({ key, origin: pageOrigin(label, base, window.location) }); })
      .catch(() => { if (alive) setFound({ key, origin: null }); });
    return () => { alive = false; };
  }, [pageKey, base, key]);
  const mine = found?.key === key ? found : null;
  return { origin: mine?.origin ?? null, failed: mine !== null && mine.origin === null };
}

/** How long before its end an address counts as ended, so a page never starts on one that ends while it loads. */
const ADDRESS_MARGIN_MS = 60_000;

/** A page files address the frame holds: which page and files it is for, and its token (null when none could be made). */
interface HeldAddress {
  key: string;
  /** The load of the page this address was last found good for. */
  load: string;
  token: string | null;
  /** When the token ends on this browser's clock, in milliseconds (its life counted from when the answer arrived); 0 for no token. */
  endsAt: number;
}

/** The address of a load that has files: its token, and when it ends on this browser's clock (HeldAddress.endsAt). */
interface HeldEnd {
  token: string;
  endsAt: number;
}

/**
 * The path the frame loads: `/`, or, for a page with files, its name under
 * the files address the server makes for this viewer (pageFramePath), so
 * the page's relative URLs reach its files. Null until an address is
 * settled for this load of the page. The address is asked for when the
 * page or its files change (`filesKey`), and again for a later load
 * (`load`) once it is near its end or when none could be made, so typing in
 * the editor does not ask for one per change and a load never starts on an
 * address that is about to end. When no address can be made, the page runs
 * at `/` without its files.
 *
 * A page that stays open gets its next address without loading again:
 * the address in the frame's `src` stays the one this load started on, and
 * the frame document moves its own address when the site hands it the next
 * one (usePassRenewal). `pass` is what that needs: when this load's address
 * ends, and how to ask for the next; null for a page without files.
 */
function usePagePath(pageKey: string, filesKey: string | undefined, load: string): { path: string | null; pass: PagePass | null } {
  const { path, address } = useSettledAddress(pageKey, filesKey, load);
  return { path, pass: usePagePass(pageKey, address) };
}

/** What a running page's renewal needs (usePassRenewal): when the address this load started on ends, and how to ask for the next. Null without an address. */
function usePagePass(pageKey: string, held: HeldEnd | null): PagePass | null {
  const { address } = useContext(PageHostContext);
  const versionId = useContext(PageVersionContext);
  const token = held?.token ?? null;
  const endsAt = held?.endsAt ?? 0;
  // One object per address, so the renewal starts once per load and not on every render.
  return useMemo(() => {
    if (!address || token === null) return null;
    return { token, endsAt, ask: () => address({ pageKey, ...(versionId === null ? {} : { versionId }) }) };
  }, [address, token, endsAt, pageKey, versionId]);
}

/** The path one load of the page starts on, and the files address behind it, once settled (see usePagePath). */
function useSettledAddress(pageKey: string, filesKey: string | undefined, load: string): { path: string | null; address: HeldEnd | null } {
  const { address } = useContext(PageHostContext);
  const versionId = useContext(PageVersionContext);
  const [held, setHeld] = useState<HeldAddress | null>(null);
  const key = `${pageKey}\n${versionId ?? ""}\n${filesKey ?? ""}`;
  const wanted = filesKey !== undefined && address !== null;
  const mine = held?.key === key ? held : null;
  const settled = mine?.load === load;
  useEffect(() => {
    if (!wanted || settled) return undefined;
    let alive = true;
    // The address in hand still has time: this load uses it too. Otherwise the server makes a new one.
    const inHand = mine && mine.endsAt - ADDRESS_MARGIN_MS > Date.now() ? Promise.resolve({ token: mine.token, endsAt: mine.endsAt }) : null;
    // A request that fails on the way is sent once more; a refusal (no address) is an answer and is not.
    const next = inHand ?? askAgainOnFailure(() => address({ pageKey, ...(versionId === null ? {} : { versionId }) })).then((made) => ({ token: made?.token ?? null, endsAt: made ? endOnThisClock(made.lifeMs, Date.now()) : 0 }));
    next
      .then((found) => { if (alive) setHeld({ key, load, ...found }); })
      // Both tries failed: this load runs without its files, like a refusal. The next load asks again.
      .catch(() => { if (alive) setHeld({ key, load, token: null, endsAt: 0 }); });
    return () => { alive = false; };
  }, [wanted, settled, mine, address, pageKey, versionId, key, load]);
  if (!wanted) return { path: pageFramePath(null), address: null };
  return startOf(settled ? mine : null);
}

/** Where a load starts once its address is settled (`held`): the path, and the files address behind it when one was made. Nothing until then. */
function startOf(held: HeldAddress | null): { path: string | null; address: HeldEnd | null } {
  if (!held) return { path: null, address: null };
  return { path: pageFramePath(held.token), address: held.token === null ? null : { token: held.token, endsAt: held.endsAt } };
}

/** Counts up each time the HTML changes, so a new version loads in a fresh frame document. */
function useGeneration(html: string): number {
  const [shown, setShown] = useState({ html, generation: 0 });
  if (shown.html !== html) setShown({ html, generation: shown.generation + 1 });
  return shown.html === html ? shown.generation : shown.generation + 1;
}

/** The `type` and `id` of a message from the frame, when it has them. */
function readMessage(data: unknown): { type: unknown; id: unknown } {
  if (typeof data !== "object" || data === null) return { type: null, id: null };
  return { type: "type" in data ? data.type : null, id: "id" in data ? data.id : null };
}

interface Handshake {
  frameRef: RefObject<HTMLIFrameElement | null>;
  origin: string;
  html: string;
  /** The frame holds another document: the page sent it to another address. */
  onLeft: () => void;
  /** The frame document loaded (again) and waits for the page: called before the page is sent. */
  onReady: () => void;
  /** The frame document loaded at another page of the site, which it loads itself: it waits for the newest files address. */
  onOpened: () => void;
  /** Escape was pressed in the page and the page did not use it. */
  onEscape: (() => void) | undefined;
}

/** A question the site asked the frame and still waits on: its id, and the timer that closes the frame. */
interface OpenQuestion {
  id: string;
  timer: number;
}

/**
 * The site's side of the frame document's protocol
 * (src/lib/page-host/frame-document.ts). The frame document says it is
 * ready; this answers with the page, to the page host's origin only, so a
 * document of another origin in the frame never gets it.
 *
 * Each time the frame loads something, this asks "is a document of the
 * page host still in the frame?", with a fresh id. An answer counts only
 * from the frame's window, from the page host's origin, with that id. No
 * such answer within PAGE_ANSWER_MS means the page sent its frame to
 * another address, and `onLeft` closes it. Whatever else the frame posts is
 * the page's word: it is read for nothing but "ready", "shown", and
 * "escape", none of which can do more than show the page or leave full
 * screen.
 *
 * The page is sent on each "ready" (a page that reloads itself, or comes
 * back to index.html from another page of its site, loads the frame
 * document again), and on the frame's first load when nothing was sent by
 * then: the first "ready" is the only one that can come before this
 * listens. The listener is added in a layout effect, so even a frame
 * document from the browser's cache cannot answer first. "opened" is the
 * frame document at another page of the site (`about.html`): that page is
 * not this HTML, so nothing is sent but the newest files address
 * (`onOpened`).
 *
 * The router keeps a page of this site that the reader left, hidden, for
 * Back: its effects stop, so nothing here listens, and its frame stays in
 * the document, where it can still load. What happens then is made up
 * when the page of this site is shown again (the effect with `hereRef`):
 * - A frame document that said "ready" to nobody (a browser without
 *   `moveBefore` loads the frame again when React moves the hidden page,
 *   page-frame-moves.ts; a page can also reload itself) gets its page
 *   now, as it would have then, and one that said "opened" at another
 *   page of the site gets the newest files address. The reader once came
 *   back to a blank frame. The note of it is kept by page-frame-ready.ts.
 * - A question asked while nothing listens could only time out, and close
 *   a page that did nothing wrong, so none is asked then. One is owed
 *   instead, for a load in that time (a `load` is also a slow image
 *   arriving, which is no new document) and for a question that was open
 *   when the page was put away, and is asked on return: a page that left
 *   its frame meanwhile is still closed.
 */
function usePageHandshake({ frameRef, origin, html, onLeft, onReady, onOpened, onEscape }: Handshake) {
  const [shown, setShown] = useState(false);
  const questionRef = useRef<OpenQuestion | null>(null);
  /** This page of the site is on screen, so the listener below is on. */
  const hereRef = useRef(false);
  /** The site owes the frame a question: the frame loaded something, or a question was open, while this page of the site was put away. */
  const owedRef = useRef(false);

  const ask = useCallback(() => {
    // One question at a time: a second load keeps the first question's deadline, with a new id to answer.
    const timer = questionRef.current?.timer ?? window.setTimeout(onLeft, PAGE_ANSWER_MS);
    const id = crypto.randomUUID();
    questionRef.current = { id, timer };
    frameRef.current?.contentWindow?.postMessage({ type: pageMessages.ping, id }, origin);
  }, [frameRef, origin, onLeft]);
  const settle = useCallback(() => {
    if (questionRef.current) window.clearTimeout(questionRef.current.timer);
    questionRef.current = null;
  }, []);
  const sentRef = useRef(false);
  const send = useCallback(() => {
    sentRef.current = true;
    frameRef.current?.contentWindow?.postMessage({ type: pageMessages.render, html }, origin);
  }, [frameRef, origin, html]);

  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      const frame = frameRef.current?.contentWindow;
      if (!frame || event.source !== frame || event.origin !== origin) return;
      const message = readMessage(event.data);
      if (message.type === pageMessages.ready) {
        // Before the page: a frame document that loaded again moves to the newest files address first, so the page starts under it.
        onReady();
        send();
        ask();
      }
      if (message.type === pageMessages.pong && questionRef.current !== null && message.id === questionRef.current.id) settle();
      onPageMessage(message.type);
    };
    /** "opened", "shown", and "escape": the frame document opened another page of the site, wrote a page, or had an Escape the page did not use. */
    const onPageMessage = (type: unknown) => {
      if (type === pageMessages.opened) onOpened();
      if (type === pageMessages.shown) setShown(true);
      if (type === pageMessages.escape) onEscape?.();
    };
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("message", onMessage); };
  }, [frameRef, origin, send, ask, settle, onReady, onOpened, onEscape]);
  useEffect(() => settle, [settle]);
  // After the listener above, so an answer to what is sent here is heard; its cleanup runs before `settle` drops an open question.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    hereRef.current = true;
    const unheard = listenToFrame(frame);
    const owed = owedRef.current;
    owedRef.current = false;
    // The frame document waits for the page: it said so unheard, or it loaded for the first time while nothing listened.
    if (unheard === "ready" || (unheard === null && owed && !sentRef.current)) {
      onReady();
      send();
    }
    // At another page of the site it waits for the newest files address instead.
    if (unheard === "opened") onOpened();
    if (unheard !== null || owed) ask();
    return () => {
      hereRef.current = false;
      owedRef.current = questionRef.current !== null;
      stopListeningToFrame(frame);
    };
  }, [frameRef, onReady, onOpened, send, ask]);

  const onLoad = useCallback(() => {
    if (!hereRef.current) {
      owedRef.current = true;
      return;
    }
    if (!sentRef.current) send();
    ask();
  }, [send, ask]);
  return { shown, onLoad };
}

interface PageWindowProps {
  origin: string;
  /** The frame document's path on the page host (pageFramePath). */
  path: string;
  /** The files address this load started on, for a page with files: renewed while the page stays open. */
  pass: PagePass | null;
  html: string;
  title: string;
  onLeft: () => void;
  onEscape: (() => void) | undefined;
}

/**
 * One load of the frame document, with the page written into it. `path` is
 * the address this load started on and stays that for the whole load
 * (usePagePath settles it once): a new `src` would load the page again. A
 * later files address reaches the page through the frame document instead
 * (usePassRenewal), and is never put in `src`. A link of the page to
 * another page of its site moves the frame by itself; `src` stays. A move
 * of the frame in the document keeps the page too, where the browser can
 * (keepPagesThroughMoves).
 */
function PageWindow({ origin, path, pass, html, title, onLeft, onEscape }: PageWindowProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(keepPagesThroughMoves, []);
  const resend = usePassRenewal({ frameRef, origin, pass });
  const onReady = useCallback(() => { resend(); }, [resend]);
  // Another page of the site waits for an address to load from: the newest one, or, before any renewal, the one this load started on.
  const hasFiles = pass !== null;
  const onOpened = useCallback(() => {
    if (resend() || !hasFiles) return;
    frameRef.current?.contentWindow?.postMessage({ type: pageMessages.renew, path }, origin);
  }, [resend, hasFiles, path, origin]);
  const { shown, onLoad } = usePageHandshake({ frameRef, origin, html, onLeft, onReady, onOpened, onEscape });
  return (
    <iframe
      ref={frameRef}
      src={`${origin}${path}`}
      title={title}
      sandbox={pageSandbox}
      referrerPolicy="no-referrer"
      onLoad={onLoad}
      data-slot="page-frame"
      data-page-shown={shown ? "" : undefined}
      // A page without colors of its own is black on white, as in a browser tab, whatever this site's theme.
      className="block size-full border-0 bg-[Canvas] [color-scheme:light]"
    />
  );
}

/** Shown where the page's host could not be worked out. */
function PageCannotStart() {
  return (
    <div role="status" data-slot="page-frame-failed" className="flex size-full items-center justify-center p-6 text-center">
      <p className="max-w-md text-sm leading-6 text-muted-foreground">This page could not start in this browser. Open the site over HTTPS, then load it again.</p>
    </div>
  );
}

/** Shown in place of a frame that left its page: what happened, and a way back. */
function PageLeft({ onShowAgain }: { onShowAgain: () => void }) {
  return (
    <div role="status" data-slot="page-frame-left" className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="max-w-md text-sm leading-6 text-muted-foreground">This page stopped answering, or tried to show another address in its place, so it was closed.</p>
      <Button type="button" variant="outline" size="sm" onClick={onShowAgain}>Show the page again</Button>
    </div>
  );
}

interface PageFrameProps {
  /** The artifact's public id: it decides the page's host, so the page's browser storage stays with the artifact. */
  pageKey: string;
  /** The page: a full HTML document. */
  html: string;
  /** The frame's accessible name. */
  title: string;
  /**
   * Set for a page that has page files: a text that changes whenever they do (a file added, removed, or replaced).
   * The frame then loads under the page's files address, and loads again when the text changes.
   */
  filesKey?: string | undefined;
  /** Sizes the frame: it fills this box, and the page scrolls inside it. */
  className?: string;
  /** Called when Escape is pressed in the page and the page did not use it (a full screen view leaves on it). */
  onEscape?: (() => void) | undefined;
}

/**
 * An HTML artifact's page, running: scripts and all, in a sandboxed iframe
 * on the artifact's own page host, never on this site's origin
 * (src/lib/page-host/rules.ts). A page that sends its frame to another
 * address is closed, with a way to show it again. A page with page files
 * (`filesKey`) loads under the address the server makes for this viewer,
 * so its relative URLs reach those files (src/lib/page-files). Draws
 * nothing where no page host is set up; the caller shows the source there
 * (`usePagesCanRun`).
 */
export function PageFrame({ pageKey, html, title, filesKey, className, onEscape }: PageFrameProps) {
  const { origin, failed } = usePagePlace(pageKey);
  const generation = useGeneration(html);
  const filesGeneration = useGeneration(filesKey ?? "");
  const [attempt, setAttempt] = useState(0);
  const load = `${String(generation)}.${String(filesGeneration)}:${String(attempt)}`;
  const { path, pass } = usePagePath(pageKey, filesKey, load);
  const [leftLoad, setLeftLoad] = useState<string | null>(null);
  const onLeft = useCallback(() => { setLeftLoad(load); }, [load]);
  const showAgain = useCallback(() => { setAttempt((current) => current + 1); }, []);
  // Where the frame loads from, once both the page's host and its path are known.
  const place = origin && path !== null ? { origin, path, pass } : null;
  return (
    <div data-slot="page-frame-box" aria-busy={place || failed ? undefined : true} className={cn("min-h-0 overflow-hidden", className)}>
      {failed ? <PageCannotStart /> : null}
      {place ? <PlacedPage key={load} place={place} left={leftLoad === load} html={html} title={title} onLeft={onLeft} onShowAgain={showAgain} onEscape={onEscape} /> : null}
    </div>
  );
}

interface PlacedPageProps {
  place: { origin: string; path: string; pass: PagePass | null };
  /** This load of the page left its frame, and was closed. */
  left: boolean;
  html: string;
  title: string;
  onLeft: () => void;
  onShowAgain: () => void;
  onEscape: (() => void) | undefined;
}

/** One load of the page where it runs, or, once it left its frame, the note that it was closed. */
function PlacedPage({ place, left, html, title, onLeft, onShowAgain, onEscape }: PlacedPageProps) {
  if (left) return <PageLeft onShowAgain={onShowAgain} />;
  return <PageWindow origin={place.origin} path={place.path} pass={place.pass} html={html} title={title} onLeft={onLeft} onEscape={onEscape} />;
}
