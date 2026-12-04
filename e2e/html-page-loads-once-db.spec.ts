import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

import { attachTestPageFile, cleanUp, createTestArtifact, deleteFilesOf, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

/**
 * An editor's web page on the real artifact page, against a real database.
 * The page shows an editor the read view until the editable copy arrives
 * (EditSurface), and the frame the server drew must be the frame that
 * stays: the page once loaded twice, the second time one row lower, when
 * the copy arrived (the owner saw it jump, 2026-12-04). The fixture check
 * is in html-artifact.spec.ts; this one holds the real page's server HTML
 * and its one load, and that JSON, drawn the same way, arrives with the
 * server's colors and keeps them. Needs dev sign-in and a local
 * throwaway database (support/local-db.ts); skipped otherwise.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);

const created: string[] = [];

test.afterAll(async () => {
  await deleteFilesOf(created);
  await cleanUp(created, []);
});

const frameSelector = "iframe[data-slot=page-frame]";

const counterPage = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Counter</title></head>
<body>
<p>Clicks: <output id="count">0</output></p>
<button type="button" id="add">Add one</button>
<script>
let clicks = 0;
document.getElementById("add").addEventListener("click", () => { clicks += 1; document.getElementById("count").textContent = String(clicks); });
</script>
</body>
</html>
`;

/** Holds the page's server actions back until `open` is called, so the editable copy arrives when the test says. */
async function holdActions(page: Page, path: string): Promise<{ open: () => void }> {
  const gate: { open: () => void } = { open: () => undefined };
  const held = new Promise<void>((resolve) => { gate.open = resolve; });
  await page.route(`**${path}`, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  return gate;
}

declare global {
  interface Window {
    /** The page frames this page has built so far, and how many it had built when Edit source first worked (null until then). The test's init script counts them. */
    pageFrames?: () => { built: number; atUnlock: number | null };
  }
}

test("should load an editor's web page once, in the place the server drew it, when editing unlocks", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Loads once ${testInfo.project.name}`, content: counterPage, visibility: "private", theme: null, kind: "html" });
  created.push(publicId);
  const path = `/artifact/${publicId}`;

  // The page's server actions wait until the test has used the page, so the editable copy arrives after that.
  const gate = await holdActions(page, path);
  // Every document a frame of the page loads: the frame document, once per load of the artifact's page.
  const frameLoads: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() !== page.mainFrame()) frameLoads.push(new URL(request.url()).pathname);
  });

  const response = await page.goto(path);
  expect(await response?.text(), "the server's HTML already has the row of Edit source, so nothing moves when it unlocks").toContain("Edit source");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource, "the editable copy has not arrived").toBeDisabled();
  await expect(page.locator(`${frameSelector}[data-page-shown]`)).toBeVisible();
  const shown = page.frameLocator(frameSelector);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  gate.open();
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame the server drew is still the frame").toBe(true);
  await expect(shown.locator("#count"), "the page did not load again: it kept its count").toHaveText("1");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
  expect(frameLoads, "the frame document loaded once").toEqual(["/"]);
});

test("should send an editor's JSON colored by the server, under Edit source, and keep it colored and in place when editing unlocks", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Colored ${testInfo.project.name}`, content: JSON.stringify({ name: "garu", shipped: 3, stable: true }), visibility: "private", theme: null, kind: "json" });
  created.push(publicId);
  const path = `/artifact/${publicId}`;
  const gate = await holdActions(page, path);

  const response = await page.goto(path);
  const html = await response?.text();
  expect(html, "the server's HTML already has the row of Edit source").toContain("Edit source");
  // The view is drawn in a client component, which has no highlighter: the colors are the server's, sent with the copy.
  expect(html, "and its JSON is colored there: the browser's own draw would start plain").toContain("text-syntax-");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource, "the editable copy has not arrived").toBeDisabled();
  const json = page.locator("[data-artifact-kind=json]");
  await expect(json).toContainText("garu");
  const colored = json.locator("[class*=text-syntax-]");
  await expect(colored.first()).toBeVisible();
  const view = await json.elementHandle();
  const token = await colored.first().elementHandle();
  const before = await json.boundingBox();

  gate.open();
  await expect(editSource).toBeEnabled();
  expect(await json.evaluate((now, was) => now === was, view), "the view the server drew is still the view").toBe(true);
  expect(await colored.first().evaluate((now, was) => now === was, token), "and its colors never left: the same colored word is there").toBe(true);
  expect(await json.boundingBox(), "the JSON did not move").toEqual(before);
});

test("should build one frame for an editor's web page with page files, under its files address, when editing unlocks", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const userId = await readyDevUser();
  const publicId = await createTestArtifact({ userId, title: `Files once ${testInfo.project.name}`, content: counterPage, visibility: "private", theme: null, kind: "html" });
  created.push(publicId);
  // Several files with the same attach and creation times: the read view and the editable copy list them in two queries, in an order nothing fixes.
  for (const pagePath of ["css/site.css", "css/theme.css", "js/app.js", "js/data.js"]) await attachTestPageFile(publicId, userId, pagePath);
  // No holding back here. A page with page files asks the server for its files address before its frame starts, the
  // browser sends a page's server actions one at a time, and the dev server runs each effect twice: held back, the
  // editable copy would hold the address behind it. So the test counts instead: every page frame the page ever
  // builds, from before its first script, how many there were when Edit source first worked, and every document a
  // frame loads. One frame built before the unlock, and still one after it: a second one is the bug.
  // Which request the frame waits on: the dev server runs each effect twice, and the first address request's answer
  // is dropped with the first run, so the frame starts on the second one's. The page sends its server actions one at
  // a time, in the order asked, and the frame's effects run before the editor's (it is inside it), so both address
  // requests are answered before the editable copy that unlocks the page. Checked over repeated runs.
  await page.addInitScript(() => {
    const built = new Set<Element>();
    let atUnlock: number | null = null;
    window.pageFrames = () => ({ built: built.size, atUnlock });
    const unlocked = () => [...document.querySelectorAll("button")].some((button) => button.textContent.trim() === "Edit source" && !button.disabled);
    new MutationObserver(() => {
      // Before this change's frames are counted: the frames that were there when editing unlocked.
      if (atUnlock === null && unlocked()) atUnlock = built.size;
      for (const frame of document.querySelectorAll("iframe[data-slot=page-frame]")) built.add(frame);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  });
  const frameLoads: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() !== page.mainFrame()) frameLoads.push(new URL(request.url()).pathname);
  });

  await page.goto(`/artifact/${publicId}`);
  await expect(page.getByRole("button", { name: "Edit source" }), "the editable copy has arrived").toBeEnabled();
  await expect(page.locator(`${frameSelector}[data-page-shown]`)).toBeVisible();
  await expect(page.locator(frameSelector), "the page runs under its files address").toHaveAttribute("src", /\/f\/[^/]+\/index\.html$/);
  const shown = page.frameLocator(frameSelector);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  const frames = await page.evaluate(() => window.pageFrames?.());
  // Asked first and alone: a frame that came only after the unlock is a lost race in this test, not the two-frame bug.
  expect(frames?.atUnlock, "the frame was there before editing unlocked; if not, this run proves nothing about a second frame").toBe(1);
  expect(frames?.built, "and the page built no second frame when editing unlocked").toBe(1);
  expect(frameLoads, "and the frame document loaded once").toHaveLength(1);
});
