import type { Locator } from "@playwright/test";

/** Where a cell's text sits across the cell, as a reader sees it. */
export type TextPlacement = "left" | "center" | "right" | "fills";

/**
 * Where a grid cell's text sits between the cell's padding edges, read from
 * the drawn boxes rather than the computed `justify-content`: browsers name
 * the same value differently (Chromium 159 reports `flex-end` as
 * `flow-end`), and the reader only sees where the text is. "fills" means the
 * text spans the cell, so its alignment cannot be seen.
 */
export function textPlacement(cell: Locator): Promise<TextPlacement> {
  return cell.evaluate((node): TextPlacement => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const start = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const end = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const before = text.left - start;
    const after = end - text.right;
    const tolerance = 1.5;
    if (before < tolerance && after < tolerance) return "fills";
    if (Math.abs(before - after) < tolerance) return "center";
    return before < after ? "left" : "right";
  });
}
