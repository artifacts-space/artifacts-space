import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

import { cleanUp, createTestArtifact, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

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
