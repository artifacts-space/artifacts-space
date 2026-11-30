"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import type { ArtifactDto } from "@/lib/artifact-types";
import { frameChanges } from "@/lib/canvas/frame-changes";
import { catchUpAction, type NewerArtifact } from "@/lib/edits/catch-up-actions";
import { catchUpWords, heldWords, holdEndsIn, holdsNewer, shouldCatchUp, takesAnswer, type EditorMoment } from "@/lib/edits/catch-up-rules";
import { isNewerSave, parseLiveData } from "@/lib/live/save-event-rules";

/** Asks whether an artifact moved on from the save the editor shows; null when it did not, or when the answer could not be had. */
export type CatchUpLoader = (artifactId: string, knownUpdatedAt: string) => Promise<NewerArtifact | null>;

/** Hears of an artifact's saves (by its public id) until the returned function is called. */
export type SaveListen = (publicId: string, onSaved: (savedAt: string) => void) => () => void;

const askServer: CatchUpLoader = async (artifactId, knownUpdatedAt) => {
  const result = await catchUpAction(artifactId, knownUpdatedAt);
  return result.success ? result.data : null;
};

/**
 * The server's stream of an artifact's saves (src/app/api/artifacts/[publicId]/saves).
 * The browser opens it again on its own after the server ends it; a refusal
 * (signed out, no longer an editor, over the limit) closes it for good.
 */
const listenToServer: SaveListen = (publicId, onSaved) => {
  const source = new EventSource(`/api/artifacts/${encodeURIComponent(publicId)}/saves`);
  const take = (event: MessageEvent) => {
    const savedAt = parseLiveData(event.data);
    if (savedAt) onSaved(savedAt);
  };
  source.addEventListener("ready", take);
  source.addEventListener("saved", take);
  return () => { source.close(); };
};

interface CatchUpSource {
  load: CatchUpLoader;
  listen: SaveListen | null;
}

/*
 * Where the editors on a page ask, and hear of saves. There is none by
 * default, so a fixture page never asks a server it does not have; a real
 * page wraps its editors in ServerCatchUp, and a fixture that tests this in
 * CatchUpProvider.
 */
const CatchUpContext = createContext<CatchUpSource | null>(null);

/** Gives the editors inside it a loader, and a way to hear of saves: a fixture's stand-ins. */
export function CatchUpProvider({ loader, listen = null, children }: { loader: CatchUpLoader; listen?: SaveListen | null; children: ReactNode }) {
  return <CatchUpContext value={{ load: loader, listen }}>{children}</CatchUpContext>;
}

const serverSource: CatchUpSource = { load: askServer, listen: listenToServer };

/** Turns catching up on for the editors inside it: the server action, and the live stream of saves. */
export function ServerCatchUp({ children }: { children: ReactNode }) {
  return <CatchUpContext value={serverSource}>{children}</CatchUpContext>;
}

/** What the editor shows after it took a newer save: the notice's words, and the canvas frames to mark. */
export interface CaughtUp {
  artifactId: string;
  words: string;
  frames: ReadonlySet<string>;
}

/** The notice and the marks for a newer save, read against what the editor showed before it. */
export function describeCatchUp(shown: Pick<ArtifactDto, "content">, newer: NewerArtifact): CaughtUp {
  const { artifact, changedBy } = newer;
  const frames = artifact.kind === "canvas" ? frameChanges(shown.content, artifact.content) : null;
  return {
    artifactId: artifact.id,
    words: catchUpWords({ kind: artifact.kind, changedBy, frames }),
    frames: new Set(frames?.changed.map((frame) => frame.id)),
  };
}

/** The editor's "caught up" notice: set when a newer save was taken, gone when dismissed or when another artifact opens. */
export function useCaughtUp(artifactId: string) {
  const [state, setState] = useState<CaughtUp | null>(null);
  const dismiss = useCallback(() => { setState(null); }, []);
  return { caughtUp: state?.artifactId === artifactId ? state : null, setCaughtUp: setState, dismiss };
}

/** A newer save waiting while the person types: the notice's words, and a way to show it at once. */
export interface HeldSave {
  words: string;
  showNow: () => void;
}

/** What the catch-up notice shows: a held save (with Show now), or the save just taken (with Dismiss). */
export interface CatchUpNoticeState {
  words: string;
  onDismiss?: () => void;
  onShowNow?: () => void;
}

/** The notice for a held save, or else for the save just taken; null when there is neither. */
export function catchUpNotice(held: HeldSave | null, caughtUp: CaughtUp | null, dismiss: () => void): CatchUpNoticeState | null {
  if (held) return { words: held.words, onShowNow: held.showNow };
  return caughtUp ? { words: caughtUp.words, onDismiss: dismiss } : null;
}

/**
 * Catching up for an editor that keeps the notice itself (the /app editor):
 * the notice, the frames to mark, and how to dismiss both.
 */
export function useEditorCatchUp({ artifact, stored, unsaved, editedAt, onUpdated }: Omit<CatchUpOptions, "onCaughtUp"> & { onUpdated: (artifact: ArtifactDto) => void }) {
  const { caughtUp, setCaughtUp, dismiss } = useCaughtUp(artifact.id);
  const held = useCatchUp({ artifact, stored, unsaved, editedAt, onCaughtUp: (newer, note) => { onUpdated(newer); setCaughtUp(note); } });
  const notice = useMemo(() => catchUpNotice(held, caughtUp, dismiss), [held, caughtUp, dismiss]);
  return { notice, frames: caughtUp?.frames, dismiss };
}

function momentOf(held: { artifact: ArtifactDto; known: string; unsaved: boolean }): EditorMoment {
  return { artifactId: held.artifact.id, knownUpdatedAt: held.known, unsaved: held.unsaved };
}

interface CatchUpOptions {
  /** The saved artifact the editor shows. */
  artifact: ArtifactDto;
  /**
   * The newest save of the artifact this tab made, when the editor's copy
   * is older: cover, icon, and theme save through their own actions. Left
   * out, the editor's copy is the newest this tab knows.
   */
  knownUpdatedAt?: string;
  /** False for a blank page that was never saved. */
  stored: boolean;
  /** The editor holds unsaved changes, or a save is on its way. */
  unsaved: boolean;
  /** When the person last changed the draft (ms since the epoch), or null: a newer save waits while they type. */
  editedAt?: (() => number | null) | undefined;
  /** Takes the newer save: the editor makes it its saved copy, and shows the notice. */
  onCaughtUp: (artifact: ArtifactDto, caughtUp: CaughtUp) => void;
}

interface Held {
  asked: EditorMoment;
  shown: ArtifactDto;
  newer: NewerArtifact;
}

interface Latest {
  artifact: ArtifactDto;
  known: string;
  stored: boolean;
  unsaved: boolean;
  editedAt: (() => number | null) | undefined;
  onCaughtUp: CatchUpOptions["onCaughtUp"];
}

/** Takes a newer save into the editor, with its notice. */
function take(latest: Latest, shown: ArtifactDto, newer: NewerArtifact) {
  latest.onCaughtUp(newer.artifact, describeCatchUp(shown, newer));
}

/**
 * Catches an open artifact up with a newer save: when its tab comes back
 * (focus, or the tab becoming visible) and when the server says a save
 * landed. Events only, never a timer. Nothing is asked while the editor
 * holds unsaved changes, and an answer that arrives after the person typed,
 * saved, or opened another artifact is dropped. A newer save that arrives
 * while the person is typing waits until they pause, and the returned held
 * save offers it at once. A check that never answers stops blocking the
 * next one after CATCH_UP_STALE_MS. The rules are in
 * src/lib/edits/catch-up-rules.ts.
 */
export function useCatchUp({ artifact, knownUpdatedAt, stored, unsaved, editedAt, onCaughtUp }: CatchUpOptions): HeldSave | null {
  const source = useContext(CatchUpContext);
  const known = knownUpdatedAt ?? artifact.updatedAt;
  const latestRef = useRef<Latest>({ artifact, known, stored, unsaved, editedAt, onCaughtUp });
  useEffect(() => { latestRef.current = { artifact, known, stored, unsaved, editedAt, onCaughtUp }; }, [artifact, known, stored, unsaved, editedAt, onCaughtUp]);
  const [held, setHeld] = useState<Held | null>(null);
  const checkRef = useRef<(heard: boolean) => void>(() => undefined);

  useCatchUpChecks(source?.load ?? null, latestRef, checkRef, setHeld);
  useSaveStream(source?.listen ?? null, stored ? artifact.publicId : null, latestRef, checkRef);

  // A held save is offered only while the editor is where it was when it asked: typing, a save, or another artifact drops it.
  const now: EditorMoment = { artifactId: artifact.id, knownUpdatedAt: known, unsaved };
  const offered = held && takesAnswer(held.asked, now, held.newer.artifact.id) ? held : null;
  const showNow = useCallback(() => {
    if (!offered) return;
    setHeld(null);
    take(latestRef.current, offered.shown, offered.newer);
  }, [offered]);
  return useMemo(() => (offered ? { words: heldWords(offered.newer.changedBy), showNow } : null), [offered, showNow]);
}

type LatestRef = RefObject<Latest>;
type CheckRef = RefObject<(heard: boolean) => void>;

/** The checks: on focus, when the tab becomes visible, and when `checkRef` is called for an announced save. */
function useCatchUpChecks(loader: CatchUpLoader | null, latestRef: LatestRef, checkRef: CheckRef, setHeld: (held: Held | null) => void) {
  useEffect(() => {
    if (!loader) return undefined;
    let alive = true;
    let holdTimer: number | undefined;
    const history = { running: false, lastStartedAt: null as number | null, started: 0, again: false };

    const answer = (asked: EditorMoment, shown: ArtifactDto, newer: NewerArtifact) => {
      const current = latestRef.current;
      // The editor moved on while the check ran: the next return or save asks again.
      if (!takesAnswer(asked, momentOf(current), newer.artifact.id)) return;
      const editedAt = current.editedAt?.() ?? null;
      if (holdsNewer({ editedAt, focused: document.hasFocus(), now: Date.now() })) {
        setHeld({ asked, shown, newer });
        window.clearTimeout(holdTimer);
        // Once the person pauses, ask again: the save shows then, unless they typed or saved over it.
        holdTimer = window.setTimeout(() => { check(true); }, holdEndsIn(editedAt, Date.now()));
        return;
      }
      setHeld(null);
      take(current, shown, newer);
    };

    const settle = (mine: number) => {
      // A check that a later one replaced (it never answered in time) does not free the later one's slot.
      if (history.started !== mine) return;
      history.running = false;
      if (!history.again) return;
      history.again = false;
      check(true);
    };

    function check(heard: boolean) {
      const asked = latestRef.current;
      const now = Date.now();
      const visible = document.visibilityState === "visible";
      if (!shouldCatchUp({ stored: asked.stored, visible, unsaved: asked.unsaved, running: history.running, lastStartedAt: history.lastStartedAt, heard, now })) {
        // A save announced while a check runs is asked about once that check ends.
        if (heard && history.running) history.again = true;
        return;
      }
      history.running = true;
      history.lastStartedAt = now;
      history.started += 1;
      const mine = history.started;
      loader?.(asked.artifact.id, asked.known)
        .then((newer) => { if (alive && newer) answer(momentOf(asked), asked.artifact, newer); })
        .catch(() => undefined)
        .finally(() => { settle(mine); });
    }

    checkRef.current = check;
    const onFocus = () => { check(false); };
    const onVisible = () => { if (document.visibilityState === "visible") check(false); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearTimeout(holdTimer);
      checkRef.current = () => undefined;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loader, latestRef, checkRef, setHeld]);
}

/** Holds the live stream of the artifact's saves open while the tab is visible, and asks when one is newer than the editor's. */
function useSaveStream(listen: SaveListen | null, publicId: string | null, latestRef: LatestRef, checkRef: CheckRef) {
  useEffect(() => {
    if (!listen || !publicId) return undefined;
    let stop: (() => void) | null = null;
    const heard = (savedAt: string) => { if (isNewerSave(savedAt, latestRef.current.known)) checkRef.current(true); };
    const open = () => { if (!stop && document.visibilityState === "visible") stop = listen(publicId, heard); };
    const close = () => {
      stop?.();
      stop = null;
    };
    // A hidden tab holds no stream; when it comes back it asks anyway, then listens again.
    const onVisibility = () => { if (document.visibilityState === "visible") open(); else close(); };
    open();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      close();
    };
  }, [listen, publicId, latestRef, checkRef]);
}
