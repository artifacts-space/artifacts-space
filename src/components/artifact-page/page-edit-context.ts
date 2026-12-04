"use client";

import { createContext, useContext } from "react";

import type { ArtifactDraft } from "@/components/app/artifact-editor/use-artifact-draft";
import type { ArtifactDto } from "@/lib/artifact-types";

import type { BodyReadCopy } from "./page-lock-rules";

/**
 * The artifact being edited in place on its own page, shared by the title,
 * summary, and content (inline-fields.tsx). Null for readers who may not
 * edit, and while the editable copy loads: those parts then render the
 * server's read view unchanged.
 */
export interface PageEdit {
  /** The latest saved artifact. */
  artifact: ArtifactDto;
  /** What the editor typed, saved on its own a moment after typing stops. */
  draft: ArtifactDraft;
  update: <K extends keyof ArtifactDraft>(key: K, value: ArtifactDraft[K]) => void;
  /** Takes the artifact as a change outside the draft saved it (a file attached or removed), so the page shows it. */
  onUpdated: (artifact: ArtifactDto) => void;
  /** Changes when the content was replaced from outside, so stateful editors reload it. */
  revision: number;
  /** View source is open: the raw content replaces the rendered artifact. */
  sourceOpen: boolean;
  showSource: () => void;
  hideSource: () => void;
  /** A canvas's frames that a newer save changed, marked while the notice about it is up. */
  changedFrames: ReadonlySet<string> | undefined;
}

export const PageEditContext = createContext<PageEdit | null>(null);

/** The in-place edit state on an artifact page, or null when the viewer reads it. */
export function usePageEdit(): PageEdit | null {
  return useContext(PageEditContext);
}

/**
 * True once the page's editable copy could not load (EditSurface): the page
 * stays on its read view, and what waited for editing stops waiting.
 */
export const PageEditFailedContext = createContext(false);

/** Whether the page's editable copy could not load, so editing will not unlock. */
export function usePageEditFailed(): boolean {
  return useContext(PageEditFailedContext);
}

/**
 * What the page showed when it was locked again (Back to a page the
 * browser kept, EditSurface): the draft as it was. The locked heading and
 * body draw this, never the copy the server read, which can be older than
 * the draft, so nothing changes until the editable copy arrives.
 */
export interface PageShownAtLock {
  /** The draft's title, as the heading's field showed it. */
  title: string;
  /** The draft's summary, as the field under the title showed it. */
  summary: string;
  /** The draft's content, with the saved copy's files (lockedBodyCopy in page-lock-rules.ts). */
  body: BodyReadCopy;
}

/** Null before the page first unlocks, and while it is unlocked. */
export const PageShownAtLockContext = createContext<PageShownAtLock | null>(null);

/** What the page showed when it was locked again, or null when it was not. */
export function usePageShownAtLock(): PageShownAtLock | null {
  return useContext(PageShownAtLockContext);
}
