import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { MermaidColorsFixture } from "@/components/dev/mermaid-colors-fixture";

// A development tool, not a navigation target: skip instant-navigation validation.
export const instant = false;

export const metadata: Metadata = {
  title: "Diagram colors fixture",
  robots: { index: false, follow: false },
};

/**
 * Development-only page for the Mermaid contrast e2e test: one diagram with
 * author-set colors under several themes, with no database
 * (mermaid-colors-fixture.tsx). Returns 404 in every other environment.
 */
export default function MermaidColorsFixturePage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MermaidColorsFixture />;
}
