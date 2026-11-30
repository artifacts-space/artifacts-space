import { describe, expect, it } from "vitest";

import { contrastRatio, parseColor } from "@/lib/themes/color";

import { adaptAuthorColors, diagramTextContrast, readableTextOn } from "./mermaid-author-colors";
import type { DiagramPalette } from "./mermaid-theme";

const light: DiagramPalette = {
  surface: "#ffffff",
  subtle: "#f5f5f4",
  stroke: "#c8c6c2",
  line: "#8d8a86",
  text: "#1c1917",
  muted: "#78716c",
  series: ["#2a78d6"],
  onSeries: "#ffffff",
};

const dark: DiagramPalette = {
  surface: "#151312",
  subtle: "#1e1b19",
  stroke: "#3f3d3a",
  line: "#8a8683",
  text: "#e9e8e5",
  muted: "#a8a5a0",
  series: ["#6aa6f0"],
  onSeries: "#fcfcfc",
};

/** The first value a statement gives for a property, as `#rrggbb`. */
function valueOf(source: string, property: "fill" | "stroke" | "color"): string {
  const match = new RegExp(`(?<![-\\w])${property}:(#[0-9a-f]{6})`, "i").exec(source);
  if (!match?.[1]) throw new Error(`no ${property} in: ${source}`);
  return match[1];
}

function ratio(foreground: string, background: string): number {
  const a = parseColor(foreground);
  const b = parseColor(background);
  if (!a || !b) throw new Error("unreadable color");
  return contrastRatio(a, b);
}

function lightnessOf(color: string): number {
  return parseColor(color)?.l ?? NaN;
}

describe("adaptAuthorColors", () => {
  it("should bring light fills down to dark tints when the page is dark", () => {
    const adapted = adaptAuthorColors("flowchart LR\n  A --> B\n  style A fill:#f3f6fa,stroke:#64748b,color:#172b44", dark);
    expect(lightnessOf(valueOf(adapted, "fill"))).toBeLessThan(0.3);
    expect(lightnessOf(valueOf(adapted, "stroke"))).toBeGreaterThan(0.55);
  });

  it("should keep each group's hue when it adapts a fill for a dark page", () => {
    const green = parseColor(valueOf(adaptAuthorColors("style A fill:#edf8f2", dark), "fill"));
    const original = parseColor("#edf8f2");
    expect(green && original && Math.abs(green.h - original.h)).toBeLessThan(25);
  });

  it("should hold 4.5:1 for text on an adapted fill when the author set both", () => {
    const adapted = adaptAuthorColors("classDef unresolved fill:#fff1d6,stroke:#965f15,color:#452b0e", dark);
    expect(ratio(valueOf(adapted, "color"), valueOf(adapted, "fill"))).toBeGreaterThanOrEqual(diagramTextContrast);
  });

  it("should add a text color that reads when the author set a fill and no color", () => {
    for (const palette of [light, dark]) {
      const adapted = adaptAuthorColors("style X fill:#dbeafe", palette);
      expect(ratio(valueOf(adapted, "color"), valueOf(adapted, "fill"))).toBeGreaterThanOrEqual(diagramTextContrast);
    }
  });

  it("should turn dark text light when the author set only a color and the page is dark", () => {
    const adapted = adaptAuthorColors("style Y color:#1e3a8a", dark);
    expect(ratio(valueOf(adapted, "color"), dark.surface)).toBeGreaterThanOrEqual(diagramTextContrast);
    expect(ratio(valueOf(adapted, "color"), dark.subtle)).toBeGreaterThanOrEqual(diagramTextContrast);
  });

  it("should leave an author's colors alone when they already read on a light page", () => {
    const source = "style A fill:#f3f6fa,stroke:#64748b,color:#172b44";
    expect(adaptAuthorColors(source, light)).toBe(source);
  });

  it("should replace an author's text color when it does not read on the fill", () => {
    const adapted = adaptAuthorColors("style A fill:#0f172a,color:#1e293b", light);
    expect(ratio(valueOf(adapted, "color"), "#0f172a")).toBeGreaterThanOrEqual(diagramTextContrast);
  });

  it("should keep a dark fill and its white text on a light page", () => {
    const source = "classDef night fill:#0f172a,stroke:#38bdf8,color:#ffffff";
    expect(adaptAuthorColors(source, light)).toBe(source);
  });

  it("should read rgb(), rgba() and named colors", () => {
    const adapted = adaptAuthorColors("style A fill:rgb(255, 241, 214),stroke:red\nstyle B fill:rgba(250, 204, 21, 0.4)\nstyle C fill:white", dark);
    for (const statement of adapted.split("\n")) {
      expect(lightnessOf(valueOf(statement, "fill"))).toBeLessThan(0.5);
      expect(ratio(valueOf(statement, "color"), valueOf(statement, "fill"))).toBeGreaterThanOrEqual(diagramTextContrast);
    }
  });

  it("should adapt any CSS color name, such as whitesmoke on a dark page and maroon on a light one", () => {
    const pale = adaptAuthorColors("style X fill:whitesmoke", dark);
    expect(lightnessOf(valueOf(pale, "fill"))).toBeLessThan(0.4);
    expect(ratio(valueOf(pale, "color"), valueOf(pale, "fill"))).toBeGreaterThanOrEqual(diagramTextContrast);
    const deep = adaptAuthorColors("style X fill:Maroon", light);
    expect(ratio(valueOf(deep, "color"), "#800000")).toBeGreaterThanOrEqual(diagramTextContrast);
  });

  it("should leave a word that is an object property name as written instead of throwing", () => {
    for (const word of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const source = `style A fill:${word},stroke:#ffffff`;
      expect(() => adaptAuthorColors(source, dark)).not.toThrow();
      expect(adaptAuthorColors(source, dark)).toContain(`fill:${word}`);
      expect(readableTextOn(word, dark)).toBeNull();
    }
  });

  it("should read the grey spelling of a color name", () => {
    const adapted = adaptAuthorColors("style X fill:LightGrey", dark);
    expect(lightnessOf(valueOf(adapted, "fill"))).toBeLessThan(0.45);
  });

  it("should leave other declarations and the rest of the source untouched when it rewrites a statement", () => {
    const adapted = adaptAuthorColors("flowchart TD\n  A --> B\n  style A fill:#ffffff,stroke-width:4px,stroke-dasharray: 5 5;\n  linkStyle 0 stroke:#ff3", dark);
    expect(adapted).toContain("flowchart TD\n  A --> B\n");
    expect(adapted).toContain("stroke-width:4px,stroke-dasharray: 5 5");
    expect(adapted).toContain("linkStyle 0 stroke:#ff3");
  });

  it("should adapt every statement when several share a line", () => {
    const adapted = adaptAuthorColors("A-->B; style A fill:#ffffff; style B fill:#eeeeee", dark);
    expect(adapted.match(/fill:#/g)).toHaveLength(2);
    expect(adapted).not.toMatch(/#ffffff|#eeeeee/);
  });

  it("should leave a color it cannot read as written", () => {
    const source = "style A fill:var(--x),stroke:notacolor";
    expect(adaptAuthorColors(source, dark)).toBe(source);
  });

  it("should keep a sequence diagram's rect a visible tint that text still reads on when the page is dark", () => {
    const adapted = adaptAuthorColors("sequenceDiagram\n  rect rgb(191, 223, 255)\n    A->>B: Hi\n  end", dark);
    const [r = "", g = "", b = ""] = /rect rgb\((\d+), (\d+), (\d+)\)/.exec(adapted)?.slice(1) ?? [];
    const fill = `#${[r, g, b].map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;
    expect(ratio(fill, dark.surface)).toBeGreaterThanOrEqual(1.15);
    expect(ratio(dark.text, fill)).toBeGreaterThanOrEqual(diagramTextContrast);
    expect(adapted).toContain("A->>B: Hi");
  });

  it("should lift a dark sequence rect so labels read on it when the page is light", () => {
    const adapted = adaptAuthorColors("rect rgb(30, 41, 59)", light);
    const [r = "", g = "", b = ""] = /rect rgb\((\d+), (\d+), (\d+)\)/.exec(adapted)?.slice(1) ?? [];
    const fill = `#${[r, g, b].map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;
    expect(ratio(light.text, fill)).toBeGreaterThanOrEqual(diagramTextContrast);
  });

  it("should not add a second color when the author wrote one it cannot read", () => {
    const adapted = adaptAuthorColors("style A fill:#ffffff,color:var(--ink)", dark);
    expect(adapted.match(/(?<![-\w])color:/g)).toHaveLength(1);
    expect(adapted).toContain("color:var(--ink)");
  });

  it("should write a sequence rect as rgb() when the author wrote another form, which Mermaid needs", () => {
    expect(adaptAuthorColors("rect #bfdfff", light)).toBe("rect rgb(191, 223, 255)");
  });

  it("should return the source unchanged when it sets no colors", () => {
    const source = "flowchart LR\n  A --> B";
    expect(adaptAuthorColors(source, dark)).toBe(source);
  });

  it("should return the source unchanged when the palette cannot be read", () => {
    const source = "style A fill:#ffffff";
    expect(adaptAuthorColors(source, { ...dark, surface: "not a color" })).toBe(source);
  });
});

describe("readableTextOn", () => {
  it("should give text that holds 4.5:1 on any fill, in light and in dark", () => {
    for (const palette of [light, dark]) {
      for (const fill of ["#edf8f2", "#0f172a", "#fbbf24", "#2a78d6", "#777777"]) {
        const color = readableTextOn(fill, palette);
        expect(color).not.toBeNull();
        expect(ratio(color ?? "", fill)).toBeGreaterThanOrEqual(diagramTextContrast);
      }
    }
  });

  it("should return null when the fill is not a color", () => {
    expect(readableTextOn("url(#gradient)", dark)).toBeNull();
  });
});
