import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { diagramPaneAttribute, pressesDiagram } from "./diagram-press";

/** An element that knows only which diagram pane, if any, it sits in. */
class FakeElement {
  constructor(readonly pane: FakeElement | null) {}

  closest(selector: string): FakeElement | null {
    return selector === `[${diagramPaneAttribute}]` ? this.pane : null;
  }
}

const pane = new FakeElement(null);
const drawing = new FakeElement(pane);
const sourceText = new FakeElement(null);
const editorText = { contains: (node: unknown) => node === pane };
const otherEditor = { contains: () => false };

describe("pressesDiagram", () => {
  beforeEach(() => { vi.stubGlobal("Element", FakeElement); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("should claim a press when the main button goes down on a diagram in the editor", () => {
    expect(pressesDiagram(0, drawing, editorText)).toBe(true);
  });

  it("should leave a press to the editor when it lands on the diagram's source or other text", () => {
    expect(pressesDiagram(0, sourceText, editorText)).toBe(false);
  });

  it("should leave a press to the editor when the diagram is in another editor", () => {
    expect(pressesDiagram(0, drawing, otherEditor)).toBe(false);
  });

  it("should leave a press to the editor when it is not the main button", () => {
    expect(pressesDiagram(2, drawing, editorText)).toBe(false);
    expect(pressesDiagram(1, drawing, editorText)).toBe(false);
  });

  it("should leave a press to the editor when its target is not an element", () => {
    expect(pressesDiagram(0, null, editorText)).toBe(false);
    expect(pressesDiagram(0, { closest: () => pane }, editorText)).toBe(false);
  });
});
