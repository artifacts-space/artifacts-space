import { contrastRatio, ensureContrast, formatHex, paintOver, parseColor, relativeLuminance, type Oklch } from "@/lib/themes/color";

import type { DiagramPalette } from "./mermaid-theme";

/**
 * Colors an author sets in the diagram's own source (`style`, `classDef`, and
 * a sequence diagram's `rect`) are written while looking at one page, usually
 * a white one. This module adapts them to the page the reader has, in light,
 * in dark, or under a theme, before Mermaid draws: fills, strokes and text
 * move together, each group keeps its own hue, and every label is checked
 * against the fill it sits on (4.5:1, the site's text rule). Pure: the
 * palette comes in, the source goes out.
 */

/** The WCAG minimum for text, which every diagram label holds against its fill. */
export const diagramTextContrast = 4.5;

/** Colors are written as 8-bit hex, which can cost a few hundredths of a ratio: a color is moved to this much over the minimum. */
const hexMargin = 0.15;

/** CSS color names agents write in diagrams. Anything else is left as written. */
const namedColors: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  pink: "#ffc0cb",
  gray: "#808080",
  grey: "#808080",
  lightgray: "#d3d3d3",
  lightgrey: "#d3d3d3",
  lightblue: "#add8e6",
  lightgreen: "#90ee90",
  lightyellow: "#ffffe0",
  navy: "#000080",
  teal: "#008080",
  gold: "#ffd700",
  silver: "#c0c0c0",
  brown: "#a52a2a",
  beige: "#f5f5dc",
  ivory: "#fffff0",
  lavender: "#e6e6fa",
};

/** One color value: hex, rgb()/hsl() with its commas, or a name. */
const colorValue = "#[0-9a-f]{3,8}|(?:rgba?|hsla?)\\([^)]*\\)|[a-z]+";
/** `fill:`, `stroke:`, or `color:` with its value; not `stroke-width:`, `background-color:`, or `fill-opacity:`. */
const colorDeclaration = new RegExp(`(?<![-\\w])(fill|stroke|color)(\\s*:\\s*)(${colorValue})`, "gi");
/** A `color:` declaration of any value. */
const colorProperty = /(?<![-\w])color\s*:/i;
/** A `style` or `classDef` statement: the keyword, the ids, and the declarations up to a `;` or the end of the line. */
const styleStatement = /(^|[;\n])([ \t]*)(style|classDef)([ \t]+)([^\s;]+)([ \t]+)([^;\n]*)/g;
/** A sequence diagram's highlight block: `rect rgb(191, 223, 255)`. */
const rectStatement = new RegExp(`(^|[;\\n])([ \\t]*rect[ \\t]+)(${colorValue})[ \\t]*(?=$|[;\\n])`, "gi");

/** A color as the diagram's own parser reads it, or null when it is not one this module knows. */
function readColor(value: string): Oklch | null {
  return parseColor(namedColors[value.trim().toLowerCase()] ?? value);
}

/** Paints `color` over `under` when it is translucent, so every comparison is between opaque colors. */
function opaque(color: Oklch, under: Oklch): Oklch {
  return color.alpha < 1 ? paintOver(color, color.alpha, under) : color;
}

/** What the palette gives the shapes and text an author's colors meet. */
interface Scene {
  surface: Oklch;
  subtle: Oklch;
  text: Oklch;
  /** True when the page is dark: its surface is darker than its text. */
  dark: boolean;
}

function sceneOf(palette: DiagramPalette): Scene | null {
  const surface = parseColor(palette.surface);
  const subtle = parseColor(palette.subtle);
  const text = parseColor(palette.text);
  if (!surface || !subtle || !text) return null;
  return { surface, subtle, text, dark: relativeLuminance(surface) < relativeLuminance(text) };
}

/** Lightness above which an author color counts as a light one that dark mode must bring down. */
const lightFrom = 0.55;

/** A fill for a dark page: light fills (white, pastels) come down to a tint just above the surface, keeping their hue. Dark and saturated mid fills stay. */
function darkFill(fill: Oklch, scene: Scene): Oklch {
  if (fill.l <= lightFrom) return fill;
  return { ...fill, l: Math.min(scene.surface.l + 0.06 + (1 - fill.l) * 0.8, fill.l), c: fill.c * 0.8 };
}

/** A stroke for a dark page: a dark outline is lifted so it shows on the dark fill; a pale one comes down to a visible mid tone. */
function darkStroke(stroke: Oklch, scene: Scene): Oklch {
  if (stroke.l > lightFrom) return { ...stroke, l: Math.min(scene.surface.l + 0.14 + (1 - stroke.l) * 0.8, stroke.l) };
  return { ...stroke, l: Math.min(0.62 + (lightFrom - stroke.l) * 0.5, 0.85) };
}

/** Author text for a dark page: dark text is turned light, with the same hue; light text stays. */
function darkText(color: Oklch): Oklch {
  if (color.l >= 0.6) return color;
  return { ...color, l: 0.97 - color.l * 0.35, c: color.c * 0.6 };
}

/** The palette's own text, or its surface color, whichever reads better on `fill`. */
function bestPaletteText(fill: Oklch, scene: Scene): Oklch {
  return contrastRatio(scene.text, fill) >= contrastRatio(scene.surface, fill) ? scene.text : scene.surface;
}

/** `color` if it holds 4.5:1 on every fill it may sit on, else the nearest lightness that does, else the palette's best. */
function readableOn(color: Oklch, fills: readonly Oklch[], scene: Scene): Oklch {
  const holds = (candidate: Oklch) => fills.every((fill) => contrastRatio(candidate, fill) >= diagramTextContrast + hexMargin / 3);
  if (holds(color)) return color;
  const moved = fills.reduce((current, fill) => ensureContrast(current, fill, diagramTextContrast + hexMargin), color);
  if (holds(moved)) return moved;
  const [first] = fills;
  const fallback = first ? bestPaletteText(first, scene) : scene.text;
  return holds(fallback) ? fallback : scene.text;
}

/** The author's colors in one statement, as read. */
interface Declared {
  fill: Oklch | null;
  stroke: Oklch | null;
  color: Oklch | null;
}

function declaredIn(body: string, scene: Scene): Declared {
  const declared: Declared = { fill: null, stroke: null, color: null };
  for (const [, property = "", , value = ""] of body.matchAll(colorDeclaration)) {
    const parsed = readColor(value);
    const key = property.toLowerCase();
    if (parsed && (key === "fill" || key === "stroke" || key === "color")) declared[key] = opaque(parsed, scene.surface);
  }
  return declared;
}

/** The colors a statement ends with: adapted fill and stroke, and a text color that reads on that fill (or, with no fill, on the diagram's own). */
function adapted(declared: Declared, scene: Scene): Declared {
  const fill = declared.fill && (scene.dark ? darkFill(declared.fill, scene) : declared.fill);
  const stroke = declared.stroke && (scene.dark ? darkStroke(declared.stroke, scene) : declared.stroke);
  const sits = fill ? [fill] : [scene.surface, scene.subtle];
  const authorText = declared.color && (scene.dark ? darkText(declared.color) : declared.color);
  const color = authorText ? readableOn(authorText, sits, scene) : fill && readableOn(bestPaletteText(fill, scene), sits, scene);
  return { fill, stroke, color };
}

const properties = ["fill", "stroke", "color"] as const;

/** Rewrites each color the author wrote, and adds a `color:` when the author set a fill and no text color. */
function rewriteBody(body: string, scene: Scene): string {
  const declared = declaredIn(body, scene);
  const result = adapted(declared, scene);
  const rewritten = body.replace(colorDeclaration, (whole, property: string, separator: string) => {
    const key = property.toLowerCase();
    const color = properties.find((name) => name === key);
    const value = color && declared[color] ? result[color] : null;
    return value ? `${property}${separator}${formatHex(value)}` : whole;
  });
  // A `color:` the author wrote and this module cannot read stays as written: no second one is added after it.
  if (declared.color || !result.color || colorProperty.test(body)) return rewritten;
  return `${rewritten.trimEnd()},color:${formatHex(result.color)}`;
}

/**
 * A sequence `rect`'s fill for the page, with no text color to add: its
 * labels use the diagram's own, which read on a dark tint. Written as
 * `rgb(r, g, b)`, the form Mermaid's `rect` accepts (it ignores a hex value
 * and draws the block in the page color, so the highlight would vanish).
 */
function rewriteRect(value: string, scene: Scene): string {
  const parsed = readColor(value);
  if (!parsed) return value;
  const fill = opaque(parsed, scene.surface);
  // Moved off the text color too, so a dark block on a light page (or the reverse) keeps the labels over it at 4.5:1.
  const hex = formatHex(ensureContrast(scene.dark ? darkFill(fill, scene) : fill, scene.text, diagramTextContrast + hexMargin));
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

/**
 * The Mermaid source with its author-set colors adapted to `palette`: in a
 * dark page light fills become dark tints of the same hue, outlines stay
 * visible, and text turns light; in any page, a label that would not hold
 * 4.5:1 on its fill is moved to one that does, and a fill with no text color
 * gets one. Source with no colors, or a palette that cannot be read, comes
 * back unchanged.
 */
export function adaptAuthorColors(code: string, palette: DiagramPalette): string {
  const scene = sceneOf(palette);
  if (!scene) return code;
  return code
    .replace(styleStatement, (_whole, lead: string, indent: string, keyword: string, gap: string, ids: string, space: string, body: string) =>
      `${lead}${indent}${keyword}${gap}${ids}${space}${rewriteBody(body, scene)}`)
    .replace(rectStatement, (_whole, lead: string, keyword: string, value: string) => `${lead}${keyword}${rewriteRect(value, scene)}`);
}

/** The color for a diagram label on `fill` (any CSS color the SVG carries): the palette's text or its surface, nudged until it holds 4.5:1. Null when `fill` cannot be read. */
export function readableTextOn(fill: string, palette: DiagramPalette): string | null {
  const scene = sceneOf(palette);
  const parsed = readColor(fill);
  if (!scene || !parsed) return null;
  const under = opaque(parsed, scene.surface);
  return formatHex(readableOn(bestPaletteText(under, scene), [under], scene));
}
