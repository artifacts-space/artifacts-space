"use client";

import { ArtifactView } from "@/components/artifact-view/artifact-view";

/**
 * Development only: a document with links, as an agent writes them: two web
 * links in one sentence, a mail link, and a `javascript:` link that must
 * never become one. The links e2e test (`e2e/editor-links.spec.ts`) loads it
 * in the editor at `/dev/editor?kind=links`, and in the read view with
 * `&as=reader`.
 */
export const linksFixtureMarkdown = `# Links fixture

Read the [Verification source review](https://example.com/review) first, then [Track the proposed changes in AGE-582](https://example.com/issue/AGE-582).

Write to [the team](mailto:team@example.com). Never a link: [run this](javascript:alert(1)).
`;

/** The links document as a reader sees it (`?kind=links&as=reader`). */
export function LinksReaderFixture() {
  return (
    <main className="mx-auto w-full max-w-[72ch] px-4 py-10">
      <article>
        <ArtifactView kind="markdown" content={linksFixtureMarkdown} title="Links fixture" language="" />
      </article>
    </main>
  );
}
