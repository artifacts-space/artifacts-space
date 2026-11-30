import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";

/*
 * A diagram block's views in the editor, on the dev fixture (/dev/mermaid,
 * src/components/dev/mermaid-fixture.tsx): Code, Preview, and Split can each
 * be reached from the others, and dragging the drawing never writes into
 * its source. The drawing is an image whose address is the whole SVG; a
 * drag dropped that address into the source as text, the diagram could no
 * longer be drawn, and Preview kept the source open, so after Split the
 * block never went back to the diagram alone (mermaid-block-view.tsx).
 */

const editor = (page: Page) => page.getByRole("textbox", { name: "Artifact content" });
const savedMarkdown = (page: Page) => page.getByTestId("fixture-markdown");
/** A diagram block's editable source: the code block holding the editor's own text. */
const sourceOf = (block: Locator) => block.locator("pre:has([data-node-view-content])");
const fence = "```mermaid";
const body = "\nflowchart LR\n  Plan --> Build\n```";

/** The editor's diagram, drawn, once the read view's diagrams above it have finished moving the page. */
async function openEditorDiagram(page: Page) {
  await page.goto("/dev/mermaid");
  for (const diagram of await page.getByRole("region", { name: "Read view" }).locator("[data-markdown-diagram]").all()) {
    await diagram.scrollIntoViewIfNeeded();
    await expect(diagram).not.toHaveAttribute("data-diagram-state", "drawing", { timeout: 60_000 });
  }
  const block = editor(page).locator("[data-mermaid-block]");
  await block.scrollIntoViewIfNeeded();
  await expect(block).toHaveAttribute("data-diagram-state", "drawn", { timeout: 60_000 });
  return block;
}

/** Picks a view, hovering the block first: its tools take presses only while they show (code-tools.ts). */
async function pickView(page: Page, block: Locator, view: "Code" | "Preview" | "Split") {
  await block.hover();
  await block.getByRole("combobox", { name: "Diagram view" }).click();
  await page.getByRole("option", { name: view, exact: true }).click();
}

/** What the block shows in each view: the source, the drawing, and the fence the document saves. */
async function expectView(page: Page, block: Locator, view: "code" | "preview" | "split") {
  await expect(block).toHaveAttribute("data-diagram-view", view);
  await expect(block.getByRole("combobox", { name: "Diagram view" })).toHaveText(new RegExp(view, "iu"));
  if (view === "preview") await expect(sourceOf(block)).toBeHidden();
  else await expect(sourceOf(block)).toBeVisible();
  if (view === "code") await expect(block.getByRole("img", { name: "Diagram" })).toBeHidden();
  else await expect(block.getByRole("img", { name: "Diagram" })).toBeVisible();
  await expect(savedMarkdown(page)).toContainText(view === "preview" ? `${fence}${body}` : `${fence} {view=${view}}${body}`);
}

/** Presses on the drawing and drags it to `to` with the mouse, as a hand that moves while it clicks does. */
async function dragDiagram(page: Page, block: Locator, to: (from: { x: number; y: number }) => Promise<{ x: number; y: number }> | { x: number; y: number }) {
  const box = await block.getByRole("img", { name: "Diagram" }).boundingBox();
  if (!box) throw new Error("the diagram should be on screen");
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const target = await to(from);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
}

test("should reach every view from every other view", async ({ page }) => {
  const block = await openEditorDiagram(page);
  await expectView(page, block, "preview");
  // Each of the six moves between two views, in one walk.
  const route = [["Split", "split"], ["Preview", "preview"], ["Code", "code"], ["Split", "split"], ["Code", "code"], ["Preview", "preview"]] as const;
  for (const [label, view] of route) {
    await pickView(page, block, label);
    await expectView(page, block, view);
  }
});

test.describe("with a mouse", () => {
  test.skip(({ isMobile }) => isMobile, "Dragging the drawing out needs a mouse.");

  test("should keep the source as written and go back to Preview when the diagram is dragged onto it in Split", async ({ page }) => {
    const block = await openEditorDiagram(page);
    await pickView(page, block, "Split");
    await expectView(page, block, "split");
    await dragDiagram(page, block, async () => {
      const source = await sourceOf(block).boundingBox();
      if (!source) throw new Error("the source should be on screen");
      return { x: source.x + source.width / 2, y: source.y + source.height - 8 };
    });
    await expect(savedMarkdown(page)).not.toContainText("data:");
    await expect(block).toHaveAttribute("data-diagram-state", "drawn");

    await pickView(page, block, "Preview");
    await expectView(page, block, "preview");
  });

  test("should leave the source alone when the diagram moves a little under a click in Preview", async ({ page }) => {
    const block = await openEditorDiagram(page);
    await dragDiagram(page, block, (from) => ({ x: from.x + 12, y: from.y + 6 }));
    // The press still counts as a click, which opens the diagram larger.
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(savedMarkdown(page)).not.toContainText("data:");
    await expect(block).toHaveAttribute("data-diagram-state", "drawn");
    await expectView(page, block, "preview");
  });
});
