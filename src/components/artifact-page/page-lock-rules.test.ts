import { describe, expect, it } from "vitest";

import { artifactKinds, type ArtifactKind } from "@/lib/artifact-types";

import { keepsRenderedView, lockedReadCopy, savedCopyAfterSave, type BodyReadCopy } from "./page-lock-rules";

describe("savedCopyAfterSave", () => {
  it("should take the save's answer when the page is unlocked", () => {
    expect(savedCopyAfterSave({ version: 1 }, { version: 2 })).toEqual({ version: 2 });
  });

  it("should stay locked when a save answers while the page is locked", () => {
    expect(savedCopyAfterSave(null, { version: 2 })).toBeNull();
  });
});

describe("keepsRenderedView", () => {
  it("should keep the view of each format that has no editor of its own in place", () => {
    expect(artifactKinds.filter(keepsRenderedView)).toEqual(["html", "json", "svg", "mermaid", "canvas", "file"]);
  });

  it("should not keep a view when the format is edited in place, or opens in the block editor when its content allows", () => {
    for (const kind of ["markdown", "text", "code", "csv", "ui"]) expect(keepsRenderedView(kind), kind).toBe(false);
  });

  it("should not keep a view when the format is one this build does not know", () => {
    expect(keepsRenderedView("slides")).toBe(false);
  });
});

describe("lockedReadCopy", () => {
  const copyOf = (kind: ArtifactKind): BodyReadCopy => ({ kind, content: "<!doctype html>", language: "", title: "Page", files: [], pageKey: "wZyBDXqbqjVdmfzyWrS2BK" });
  const editor = { canEdit: true, versionId: null };

  it("should hand the page the copy to draw when an editor opens a format that keeps its view", () => {
    for (const kind of ["html", "json", "svg", "mermaid", "canvas", "file"] as const) {
      const copy = copyOf(kind);
      expect(lockedReadCopy(editor, copy), kind).toBe(copy);
    }
  });

  it("should keep the server's view when an editor opens a format that is edited in place", () => {
    for (const kind of ["markdown", "text", "code", "csv", "ui"] as const) expect(lockedReadCopy(editor, copyOf(kind)), kind).toBeNull();
  });

  it("should never hand over the copy when the viewer may not edit", () => {
    for (const kind of artifactKinds) expect(lockedReadCopy({ canEdit: false, versionId: null }, copyOf(kind)), kind).toBeNull();
  });

  it("should never hand over the latest copy when the viewer is served an approved version, even one who may edit", () => {
    for (const kind of artifactKinds) expect(lockedReadCopy({ canEdit: true, versionId: "0d5cbb0e-7a1e-4a53-9c0b-3f7a51a1e001" }, copyOf(kind)), kind).toBeNull();
  });
});
