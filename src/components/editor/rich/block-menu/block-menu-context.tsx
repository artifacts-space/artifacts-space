"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import type { ArtifactDto, ArtifactEditorDto, ArtifactHarnessDto } from "@/lib/artifact-types";

/** Who saved the artifact last, and when, for the block menu's footer. */
export interface BlockMenuLastEdited {
  editor: ArtifactEditorDto | null;
  /** ISO time of the last save. */
  at: string;
  harness: ArtifactHarnessDto | null;
}

/**
 * What the block menu needs from the page around the editor: the artifact
 * to link to, its last save for the footer, and whether this person may
 * comment. Editors without it (a ui artifact's Markdown block) have no block
 * handles.
 */
export interface BlockMenuPage {
  /** Null while the artifact is not saved yet (a new, blank page): nothing to link to or comment on. */
  publicId: string | null;
  lastEdited: BlockMenuLastEdited;
  canComment: boolean;
}

const BlockMenuPageContext = createContext<BlockMenuPage | null>(null);

/** The fields of a page with no artifact yet, read by nothing. */
const noPage = { publicId: "", updatedBy: null, updatedAt: "", harness: null } as const;

/** The page the block menu works for, or null where editors have no block handles. */
export function useBlockMenuPage(): BlockMenuPage | null {
  return useContext(BlockMenuPageContext);
}

/**
 * Block handles and the block menu for the editors inside, for one stored
 * artifact: links go to its page, the footer shows its last save, and
 * Comment opens its comments when `canComment`. Leave `stored` false for a
 * blank page nothing has been saved to yet. With no artifact (the artifact
 * page before its editable copy has loaded) the editors inside have no
 * block handles yet; it keeps its place in the tree for when one arrives.
 */
export function BlockMenuFor({ artifact, canComment, stored = true, children }: { artifact: ArtifactDto | null; canComment: boolean; stored?: boolean; children: ReactNode }) {
  const page = artifact ? { publicId: artifact.publicId, updatedBy: artifact.updatedBy, updatedAt: artifact.updatedAt, harness: artifact.harness } : null;
  const { publicId, updatedBy, updatedAt, harness } = page ?? noPage;
  const waiting = page === null;
  // By the fields it reads, not the artifact: a save that changes none of them leaves the editors inside as they are.
  const value = useMemo<BlockMenuPage | null>(
    () => (waiting ? null : { publicId: stored ? publicId : null, lastEdited: { editor: updatedBy, at: updatedAt, harness }, canComment }),
    [waiting, stored, publicId, updatedBy, updatedAt, harness, canComment],
  );
  return <BlockMenuPageContext value={value}>{children}</BlockMenuPageContext>;
}
