import type { Page } from "@playwright/test";
import { readColors } from "./support/colors";
import { expect, test } from "./support/test";

/*
 * Mermaid diagrams whose author set their own colors (`style`, `classDef`,
 * `rect`), on the dev fixture (/dev/mermaid-colors,
 * src/components/dev/mermaid-colors-fixture.tsx): in light and in dark mode,
 * under the site look and four themes, every label (node text, subgraph
 * title, edge label, actor name) holds 4.5:1 against the fill it sits on.
 * The test reads the drawn image as the reader's browser paints it: each
 * label's computed text color against the smallest filled shape under it.
 */

const textMinimum = 4.5;
const themes = ["site", "paper", "ink", "ocean", "forest"] as const;
const diagramsPerTheme = 3;

/** One label as painted: its words, its text color, and the fill of the shape under it (null when it sits on the frame). */
interface LabelReading {
  words: string;
  color: string;
  fill: string | null;
  fillOpacity: number;
}

/** Reads every label of the SVG document `page` shows. */
function readLabels(page: Page): Promise<LabelReading[]> {
  return page.evaluate(() => {
    const shapes = Array.from(document.querySelectorAll("rect, polygon, path, ellipse, circle"))
      .filter((shape) => shape.closest("marker, defs") === null)
      .map((shape) => ({ box: shape.getBoundingClientRect(), style: getComputedStyle(shape) }))
      .filter(({ box, style }) => box.width > 2 && box.height > 2 && style.fill !== "none");
    const hasOwnText = (node: Element) => Array.from(node.childNodes).some((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim() !== "");
    return Array.from(document.querySelectorAll("text, tspan")).filter(hasOwnText).map((label) => {
      const box = label.getBoundingClientRect();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const under = shapes
        .filter((shape) => x >= shape.box.left && x <= shape.box.right && y >= shape.box.top && y <= shape.box.bottom)
        .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)
        .at(0);
      return {
        words: label.textContent.trim(),
        color: getComputedStyle(label).fill,
        fill: under?.style.fill ?? null,
        fillOpacity: Number(under?.style.fillOpacity ?? 1),
      };
    });
  });
}

type Rgb = readonly [number, number, number];

/** `rgb(r, g, b)` or `rgba(r, g, b, a)` as channels and alpha. */
function parseRgb(value: string): { rgb: Rgb; alpha: number } {
  const channels = /rgba?\(([^)]+)\)/.exec(value)?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number) ?? [];
  const [r, g, b, alpha] = channels;
  if (r === undefined || g === undefined || b === undefined) throw new Error(`cannot read the color "${value}"`);
  return { rgb: [r, g, b], alpha: alpha ?? 1 };
}

function over(top: { rgb: Rgb; alpha: number }, alpha: number, under: Rgb): Rgb {
  const t = top.alpha * alpha;
  const mix = (index: 0 | 1 | 2) => top.rgb[index] * t + under[index] * (1 - t);
  return [mix(0), mix(1), mix(2)];
}

function luminance(rgb: Rgb): number {
  const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The contrast of one label against its fill, composited on the frame. */
function labelContrast(label: LabelReading, frame: Rgb): number {
  const fill = label.fill ? over(parseRgb(label.fill), label.fillOpacity, frame) : frame;
  const text = parseRgb(label.color);
  return contrast(over(text, 1, fill), fill);
}

/** The SVG text behind a diagram's image. */
async function svgOf(page: Page, src: string | null): Promise<string> {
  expect(src).toMatch(/^data:image\/svg\+xml/u);
  return page.evaluate(async (url) => (await fetch(url)).text(), src ?? "");
}

/** Opens `svg` as its own document, so it paints as it does inside an <img>: no page styles reach it. */
async function openSvg(page: Page, svg: string): Promise<Page> {
  const svgPage = await page.context().newPage();
  await svgPage.route("**/diagram.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: svg }));
  await svgPage.goto(new URL("/diagram.svg", page.url()).href);
  await svgPage.evaluate(() => document.fonts.ready);
  return svgPage;
}

for (const scheme of ["light", "dark"] as const) {
  for (const theme of themes) {
    test(`should keep every label readable against its fill in ${scheme} mode when an author sets diagram colors (${theme})`, async ({ page, isMobile }, testInfo) => {
      test.skip(isMobile, "The drawn image does not depend on the viewport.");
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/dev/mermaid-colors");
      const scope = page.locator(`[data-fixture-theme="${theme}"]`);
      const diagrams = scope.locator("[data-markdown-diagram]");
      await expect(diagrams).toHaveCount(diagramsPerTheme);

      const failures: string[] = [];
      let lowest = Infinity;
      let labelCount = 0;
      const titles = new Set<string>();
      for (let index = 0; index < diagramsPerTheme; index += 1) {
        const diagram = diagrams.nth(index);
        await diagram.scrollIntoViewIfNeeded();
        await expect(diagram).toHaveAttribute("data-diagram-state", "drawn", { timeout: 60_000 });
        const image = diagram.getByRole("img", { name: "Diagram" });
        const frame = parseRgb(`rgb(${(await readColors(image)).background})`).rgb;
        const svgPage = await openSvg(page, await svgOf(page, await image.getAttribute("src")));
        const labels = await readLabels(svgPage);
        await svgPage.close();
        for (const label of labels) {
          const ratio = labelContrast(label, frame);
          lowest = Math.min(lowest, ratio);
          labelCount += 1;
          titles.add(label.words);
          if (ratio < textMinimum) failures.push(`${ratio.toFixed(2)}:1 "${label.words}" ${label.color} on ${label.fill ?? "the frame"}`);
        }
      }

      testInfo.annotations.push({ type: "lowest contrast", description: `${scheme} ${theme}: ${lowest.toFixed(2)}:1 over ${String(labelCount)} labels` });
      // Not an empty read: the subgraph titles, a node, an edge label, and an actor are all among what was checked.
      for (const words of ["Today", "Suggested", "Production", "Visit", "Agent"]) {
        expect([...titles].some((title) => title.includes(words)), `a label reading "${words}" was read`).toBe(true);
      }
      expect(failures).toEqual([]);
    });
  }
}

test("should draw the diagram's own light fills as dark tints of the same hue when the page is dark", async ({ page, isMobile }) => {
  test.skip(isMobile, "The drawn image does not depend on the viewport.");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/dev/mermaid-colors");
  const diagram = page.locator('[data-fixture-theme="site"] [data-markdown-diagram]').first();
  await diagram.scrollIntoViewIfNeeded();
  await expect(diagram).toHaveAttribute("data-diagram-state", "drawn", { timeout: 60_000 });
  const svg = await svgOf(page, await diagram.getByRole("img", { name: "Diagram" }).getAttribute("src"));
  // The author's pastel fills are gone from the picture; their hue (a green and a blue-grey) is not.
  expect(svg).not.toMatch(/#edf8f2|#f3f6fa|#fff1d6/iu);
  const fills = [...svg.matchAll(/<rect style="fill:(#[0-9a-f]{6}) !important;stroke:/giu)].map((match) => match[1] ?? "");
  expect(fills.length, "the two subgraphs have a fill").toBe(2);
  for (const fill of fills) {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => parseInt(fill.slice(start, start + 2), 16));
    expect(luminance([r, g, b]), `${fill} is a dark fill`).toBeLessThan(0.1);
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`should draw a sequence diagram's highlighted block as a visible tint its text reads on in ${scheme} mode`, async ({ page, isMobile }) => {
    test.skip(isMobile, "The drawn image does not depend on the viewport.");
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/dev/mermaid-colors");
    const diagram = page.locator('[data-fixture-theme="site"] [data-markdown-diagram]').nth(diagramsPerTheme - 1);
    await diagram.scrollIntoViewIfNeeded();
    await expect(diagram).toHaveAttribute("data-diagram-state", "drawn", { timeout: 60_000 });
    const image = diagram.getByRole("img", { name: "Diagram" });
    const frame = parseRgb(`rgb(${(await readColors(image)).background})`).rgb;
    const svgPage = await openSvg(page, await svgOf(page, await image.getAttribute("src")));
    const blockFill = await svgPage.locator("rect.rect").evaluate((block) => getComputedStyle(block).fill);
    const labels = (await readLabels(svgPage)).filter((label) => label.words === "Ask for review" || label.words === "Approve");
    await svgPage.close();

    // The block stands apart from the page (the author's blue, not the page color), in a tint that is not a glare.
    expect(contrast(parseRgb(blockFill).rgb, frame)).toBeGreaterThanOrEqual(1.1);
    expect(labels).toHaveLength(2);
    for (const label of labels) {
      expect(label.fill).toBe(blockFill);
      expect(labelContrast(label, frame)).toBeGreaterThanOrEqual(textMinimum);
    }
  });
}
