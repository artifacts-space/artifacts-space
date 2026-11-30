"use client";

import { ArtifactView } from "@/components/artifact-view/artifact-view";
import { ThemeScope } from "@/components/artifact-view/theme-scope";
import { presetTheme } from "@/lib/themes/resolve";

/**
 * Development only: a flowchart whose author set light colors with `style`
 * and `classDef`, as agents routinely do, drawn under the site look and
 * several theme presets. The mermaid-contrast e2e test reads each drawn
 * image's text against the fill it sits on, in light and in dark mode.
 */

/** Light fills, dark text: what an author writes while looking at a white page. */
export const authorColoredFlowchart = `flowchart LR
  subgraph NOW["Today · reviewed workflow"]
    direction TB
    A["Intake asks about coverage type"]
    B["Production intake webhook<br/>Active handler unconfirmed"]
    E["Physician packet can advance"]
    A --> B
    A -->|Visit handoff| E
  end
  subgraph PLAN["Suggested · for Kimberly and Billing to review"]
    direction TB
    I["Intake checks the chart"]
    J{"Evidence that Part B was<br/>active on the visit date?"}
    L["Mark coverage unresolved"]
    I --> J
    J -->|Missing or inconclusive| L
  end
  NOW ~~~ PLAN
  classDef unresolved fill:#fff1d6,stroke:#965f15,color:#452b0e
  class B,L unresolved
  style NOW fill:#f3f6fa,stroke:#64748b,color:#172b44
  style PLAN fill:#edf8f2,stroke:#397557,color:#163c29
`;

/** Other ways an author sets colors: on a subgraph through a class, a fill with no text color, a text color with no fill, a dark fill, rgba(), and a mid-tone subgraph fill (which stays mid-tone in dark mode, so its title needs its own color). */
export const authorColorVariants = `flowchart TD
  subgraph G1["Subgraph colored by a class"]
    X["Only a fill"] --> Y["Only a text color"]
  end
  Z["Dark node, white text"]:::night --> X
  W["Translucent fill"] --> Y
  subgraph G2["Mid-tone subgraph"]
    V["Plain node"]
  end
  W --> V
  subgraph G3["Dark subgraph colored by a class"]
    U["Node in a dark band"]
  end
  V --> U
  classDef band fill:#0f172a,stroke:#38bdf8
  class G3 band
  classDef warm fill:#ffe4e6,stroke:#be123c
  classDef night fill:#0f172a,stroke:#38bdf8,color:#ffffff
  class G1 warm
  style X fill:#dbeafe
  style Y color:#1e3a8a
  style W fill:rgba(250, 204, 21, 0.4),stroke:#a16207
  style G2 fill:#808080
`;

/** A sequence diagram with a highlighted block in a light color. */
export const authorColoredSequence = `sequenceDiagram
  participant A as Agent
  participant B as Reviewer
  rect rgb(191, 223, 255)
    A->>B: Ask for review
    B-->>A: Approve
  end
`;

/** Preset ids the fixture draws, each in its own ThemeScope. "site" is the default look. */
export const fixtureThemes = ["site", "paper", "ink", "ocean", "forest"] as const;

/** The Markdown each theme draws: three fenced diagrams. */
const diagramSources = [authorColoredFlowchart, authorColorVariants, authorColoredSequence];

/** See the notes at the top of this file. */
export function MermaidColorsFixture() {
  const markdown = diagramSources.map((source) => `\`\`\`mermaid\n${source}\`\`\`\n`).join("\n");
  return (
    <main className="mx-auto w-full max-w-5xl space-y-10 px-4 py-10">
      {fixtureThemes.map((id) => {
        const theme = id === "site" ? null : presetTheme(id);
        return (
          <ThemeScope key={id} theme={theme} className="rounded-xl bg-background p-4 text-foreground" data-fixture-theme={id}>
            <ArtifactView kind="markdown" content={markdown} title={`Diagram colors, ${id}`} />
          </ThemeScope>
        );
      })}
    </main>
  );
}
