import { describe, expect, it } from "vitest";

import { artifactKinds } from "@/lib/artifact-types";

import { keepsRenderedView, savedCopyAfterSave } from "./page-lock-rules";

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
