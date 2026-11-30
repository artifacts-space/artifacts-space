import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./support/test";

import { cleanUp, createTestArtifact, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

/**
 * Links in a saved Markdown artifact, on the real artifact page and the
 * workspace pane, against a real database. The text has the link forms
 * agents write: a link in the middle of a sentence, and a paragraph that is
 * one link. Its author sees the text editable in place: a click puts the
 * cursor in the link, and the link opens from the menu under it (on a phone,
 * Open link in the toolbar) or with ⌘-click on a Mac and Ctrl+click
 * elsewhere. A reader who may not edit sees the read view, where a plain
 * click opens the link. Every link opens in a new tab at its own address.
 * Needs dev sign-in and a local throwaway database (support/local-db.ts);
 * skipped otherwise.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);

const review = "https://github.com/example-org/example-repo/blob/5958aebb/docs/units.md#L716";
const tracker = "https://linear.app/example-team/issue/AGE-582";

const content = `**TL;DR** Collect the number once and check coverage for the visit date.

Dotted arrows show the two handlers found in the code. [Verification source review](${review}) · [Release ownership](https://github.com/example-org/example-repo/blob/5958aebb/docs/divergence.md#L494)

### What we need

- Who owns the first check?

[Track the proposed changes in AGE-582](${tracker})
`;

const created: string[] = [];

test.afterAll(async () => {
  await cleanUp(created, []);
});

/** Answers the links' sites here, so a tab they open loads without the network. */
async function answerLinks(context: BrowserContext) {
  for (const site of ["https://github.com/**", "https://linear.app/**"]) {
    await context.route(site, (route) => route.fulfill({ contentType: "text/html", body: "<title>Linked page</title><p>Linked page</p>" }));
  }
}

/** Waits for the tab an action opens to leave about:blank, and returns the address it lands on. */
async function tabOpenedBy(context: BrowserContext, action: () => Promise<void>): Promise<string> {
  const opened = context.waitForEvent("page", { timeout: 10_000 });
  await action();
  const tab = await opened;
  await tab.waitForURL((url) => url.href !== "about:blank");
  const url = tab.url();
  await tab.close();
  return url;
}

/** Signs in as the dev user, seeds the artifact, and returns its public id. */
async function seedAsAuthor(page: Page, title: string, visibility: "private" | "public"): Promise<string> {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title, content, visibility, theme: null });
  created.push(publicId);
  return publicId;
}

/** The editable text, once the editable copy has replaced the read view. */
async function editableText(page: Page): Promise<Locator> {
  const text = page.getByRole("textbox", { name: "Artifact content" });
  await expect(text).toHaveAttribute("contenteditable", "true");
  return text;
}

/** Clicks a link in the editor and returns the control that opens it, once the editor holds the cursor in the link. */
async function openControlFor(page: Page, link: Locator, isMobile: boolean): Promise<Locator> {
  await link.click();
  const control = isMobile
    ? page.getByRole("toolbar", { name: "Format" }).getByRole("link", { name: /Open link/u })
    : page.getByRole("toolbar", { name: "Link" }).getByRole("link", { name: /^Open link/u });
  await expect(control).toBeVisible();
  return control;
}

/** What the author does with both links: a click keeps the page, and each opens at its own address. */
async function expectAuthorOpensLinks(page: Page, context: BrowserContext, isMobile: boolean) {
  const text = await editableText(page);
  const inSentence = text.getByRole("link", { name: "Verification source review" });
  const wholeParagraph = text.getByRole("link", { name: "Track the proposed changes in AGE-582" });
  const address = page.url();

  const open = await openControlFor(page, inSentence, isMobile);
  // The click itself kept the page and the text: it only put the cursor in the link.
  expect(page.url()).toBe(address);
  expect(context.pages()).toHaveLength(1);
  expect(await tabOpenedBy(context, () => open.click())).toBe(review);

  const openTracker = await openControlFor(page, wholeParagraph, isMobile);
  expect(await tabOpenedBy(context, () => openTracker.click())).toBe(tracker);

  if (isMobile) return;
  // ⌘-click on a Mac, Ctrl+click elsewhere: Playwright's ControlOrMeta is the same key the editor reads.
  expect(await tabOpenedBy(context, () => inSentence.click({ modifiers: ["ControlOrMeta"] }))).toBe(review);
  expect(await tabOpenedBy(context, () => wholeParagraph.click({ modifiers: ["ControlOrMeta"] }))).toBe(tracker);
  expect(page.url()).toBe(address);
}

test("should open an artifact's links for its author on the artifact page", async ({ page, context, isMobile }, testInfo) => {
  await answerLinks(context);
  const publicId = await seedAsAuthor(page, `Links page ${testInfo.project.name}`, "private");
  await page.goto(`/artifact/${publicId}`);
  await expectAuthorOpensLinks(page, context, isMobile);
});

test("should open an artifact's links for its author in the workspace pane", async ({ page, context, isMobile }, testInfo) => {
  await answerLinks(context);
  const publicId = await seedAsAuthor(page, `Links pane ${testInfo.project.name}`, "private");
  await page.goto(`/app?artifact=${publicId}`);
  await expectAuthorOpensLinks(page, context, isMobile);
});

test("should open a link with a plain click for a signed-out reader of a public artifact", async ({ page, browser }, testInfo) => {
  const publicId = await seedAsAuthor(page, `Links reader ${testInfo.project.name}`, "public");

  const signedOut = await browser.newContext();
  await answerLinks(signedOut);
  const reader = await signedOut.newPage();
  await reader.goto(`/artifact/${publicId}`);
  await expect(reader.getByRole("heading", { name: `Links reader ${testInfo.project.name}` })).toBeVisible();
  // A reader gets the read view: nothing on the page is editable.
  await expect(reader.locator('[contenteditable="true"]')).toHaveCount(0);

  const inSentence = reader.getByRole("link", { name: /Verification source review/u });
  await expect(inSentence).toHaveAttribute("target", "_blank");
  await expect(inSentence).toHaveAttribute("rel", /noopener noreferrer/u);
  expect(await tabOpenedBy(signedOut, () => inSentence.click())).toBe(review);
  expect(await tabOpenedBy(signedOut, () => reader.getByRole("link", { name: /Track the proposed changes in AGE-582/u }).click())).toBe(tracker);
  await signedOut.close();
});
