import { describe, expect, it } from "vitest";

import { artifactKinds, type ArtifactKind } from "@/lib/artifact-types";

import { keepsRenderedView, lockedBodyFor, savedCopyAfterSave, type BodyReadCopy } from "./page-lock-rules";

describe("savedCopyAfterSave", () => {
  it("should take the save's answer when the page is unlocked", () => {
    expect(savedCopyAfterSave({ version: 1 }, { version: 2 })).toEqual({ version: 2 });
  });

  it("should stay locked when a save answers while the page is locked", () => {
    expect(savedCopyAfterSave(null, { version: 2 })).toBeNull();
  });
});

describe("keepsRenderedView", () => {
  it("should keep the view of each format that holds something a second draw would lose", () => {
    expect(artifactKinds.filter(keepsRenderedView)).toEqual(["html", "svg", "mermaid", "canvas", "file"]);
  });

  it("should not keep a view when the format is edited in place, opens in the block editor when its content allows, or is colored by the server", () => {
    for (const kind of ["markdown", "text", "code", "csv", "ui", "json"]) expect(keepsRenderedView(kind), kind).toBe(false);
  });

  it("should not keep a view when the format is one this build does not know", () => {
    expect(keepsRenderedView("slides")).toBe(false);
  });
});

describe("lockedBodyFor", () => {
  const copyOf = (kind: ArtifactKind): BodyReadCopy => ({ kind, content: "<!doctype html>", language: "", title: "Page", files: [], pageKey: "wZyBDXqbqjVdmfzyWrS2BK" });
  const editor = { canEdit: true, versionId: null };

  it("should hand the page the copy to draw when an editor opens a format that keeps its view", () => {
    const copy = copyOf("html");
    expect(lockedBodyFor(editor, copy)).toEqual({ read: copy, underSource: true });
  });

  it("should keep the server's view under Edit source when an editor opens JSON", () => {
    expect(lockedBodyFor(editor, copyOf("json"))).toEqual({ read: null, underSource: true });
  });

  it("should keep the server's view as it is when the format is edited in place", () => {
    for (const kind of ["markdown", "text", "code", "csv", "ui"] as const) expect(lockedBodyFor(editor, copyOf(kind)), kind).toEqual({ read: null, underSource: false });
  });

  it("should never hand over the copy, nor hold a row for Edit source, when the viewer may not edit", () => {
    for (const kind of artifactKinds) expect(lockedBodyFor({ canEdit: false, versionId: null }, copyOf(kind)), kind).toEqual({ read: null, underSource: false });
  });

  it("should keep the server's view when the viewer is served an approved version, even one who may edit", () => {
    for (const kind of artifactKinds) expect(lockedBodyFor({ canEdit: true, versionId: "0d5cbb0e-7a1e-4a53-9c0b-3f7a51a1e001" }, copyOf(kind)), kind).toEqual({ read: null, underSource: false });
  });
});
