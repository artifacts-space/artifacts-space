import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

import { counterPage } from "./support/counter-page";
import { cleanUp, createTestArtifact, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

/**
 * Back to an artifact page its editor left, against a real database: the
 * browser shows the page it kept, whose editor was destroyed while it was
 * away, and the page must come back with its text, editable, and no error
 * (the page-error check in support/test.ts fails the test on one). A web
 * page must come back still running, with what the reader did in it,
 * through Back and Forward (the fixture checks are in
 * html-artifact.spec.ts). Needs dev sign-in and a local throwaway database
 * (support/local-db.ts); skipped otherwise.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);

const created: string[] = [];

/**
 * Where the editor is pressed before the page is left: at the start of the
 * text, away from the middle of the paragraph that is pressed after Back.
 * ProseMirror (1.43 and later) counts presses itself: a second press on the
 * same spot within 500ms, even with presses elsewhere between them, is a
 * double click that selects the word there, and a fast run gets back that
 * quickly.
 */
const pressBeforeLeaving = { position: { x: 2, y: 2 } };

test.afterAll(async () => {
  await cleanUp(created, []);
});

test("should show the artifact again, editable, when its editor goes to the workspace and presses Back", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Back ${testInfo.project.name}`, content: "First draft.", visibility: "private", theme: null });
  created.push(publicId);

  await page.goto(`/artifact/${publicId}`);
  const body = page.getByRole("textbox", { name: "Artifact content" });
  await body.getByText("First draft.").click(pressBeforeLeaving);
  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL(/\/app/);

  await page.goBack();
  await page.waitForURL(new RegExp(`/artifact/${publicId}$`));
  await expect(body.getByText("First draft.")).toBeVisible();
  // Still an editor: what is typed is saved.
  await body.getByText("First draft.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" After Back.");
  await expect(body.getByText("First draft. After Back.")).toBeVisible();
  const indicator = page.getByRole("banner").locator("[data-slot=save-indicator]");
  await expect(indicator).not.toHaveText("Saved");
  await expect(indicator).toHaveText("Saved", { timeout: 12_000 });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Artifact content" }).getByText("First draft. After Back.")).toBeVisible();
});

test("should keep the workspace pane's editor working when its editor opens another page and presses Back", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Back pane ${testInfo.project.name}`, content: "First draft.", visibility: "private", theme: null });
  created.push(publicId);

  await page.goto(`/app?artifact=${publicId}`);
  const body = page.getByRole("textbox", { name: "Artifact content" });
  await body.getByText("First draft.").click(pressBeforeLeaving);
  // A link of the app's own, so the router keeps this page for Back.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.waitForURL(/\/app\/settings/);

  await page.goBack();
  await page.waitForURL(/\/app/);
  await body.getByText("First draft.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" After Back.");
  await expect(body.getByText("First draft. After Back.")).toBeVisible();
  const status = page.locator("[data-slot=save-status]").getByRole("status");
  await expect(status).not.toHaveText("Saved");
  await expect(status).toHaveText("Saved", { timeout: 12_000 });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Artifact content" }).getByText("First draft. After Back.")).toBeVisible();
});

/** The page frame on screen. The pages the router keeps for Back stay in the document, hidden, with their frames. */
const frameOnScreen = "iframe[data-slot=page-frame]:visible";

/** Clicks the running page's button `times` times and checks its count. */
async function addInPage(page: Page, times: number) {
  await expect(page.locator(`${frameOnScreen}[data-page-shown]`)).toBeVisible();
  const shown = page.frameLocator(frameOnScreen);
  for (let i = 0; i < times; i++) await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText(String(times));
}

test("should keep an editor's web page running when they leave it and come back with Back, Forward, and Back", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Back page ${testInfo.project.name}`, content: counterPage, visibility: "private", theme: null, kind: "html" });
  created.push(publicId);
  const here = new RegExp(`/artifact/${publicId}$`);

  await page.goto(`/artifact/${publicId}`);
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource).toBeEnabled();
  await addInPage(page, 2);
  const frame = await page.locator(frameOnScreen).elementHandle();
  const count = page.frameLocator(frameOnScreen).locator("#count");

  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL(/\/app/);
  await page.goBack();
  await page.waitForURL(here);
  await expect(editSource, "the page is editable again").toBeEnabled();
  expect(await page.locator(frameOnScreen).evaluate((now, was) => now === was, frame), "Back: the frame is still the frame").toBe(true);
  await expect(count, "and the page kept its count").toHaveText("2");

  // Forward puts the artifact page away again. The router changes the order of the pages it keeps, and React moves
  // this one in the document: its frame once loaded again there, unheard, and the page came back closed.
  await page.goForward();
  await page.waitForURL(/\/app/);
  await page.goBack();
  await page.waitForURL(here);
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameOnScreen).evaluate((now, was) => now === was, frame), "Back, Forward, Back: the frame is still the frame").toBe(true);
  // The count is the proof: React moves the same frame element, and a frame that loaded again starts from 0.
  await expect(count, "the page kept its count").toHaveText("2");
  await expect(page.locator("[data-slot=page-frame-left]:visible"), "and was not closed").toHaveCount(0);
});

// A guard on the real page, where the server's copy usually caught up by the time the reader is back. The test that
// fails without the rule (a locked page draws what it showed) is on the fixture, whose read copy never catches up.
test("should keep a web page as its editor changed it, still running, when they come back to it with Back", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Back edited ${testInfo.project.name}`, content: counterPage, visibility: "private", theme: null, kind: "html" });
  created.push(publicId);

  await page.goto(`/artifact/${publicId}`);
  const editSource = page.getByRole("button", { name: "Edit source" });
  await editSource.click();
  const source = page.getByRole("textbox", { name: "Artifact source" });
  await source.fill((await source.inputValue()).replace("<h1>Counter</h1>", "<h1>Tally</h1>"));
  await page.getByRole("button", { name: "Hide source" }).click();
  const shown = page.frameLocator(frameOnScreen);
  await expect(shown.getByRole("heading", { name: "Tally" })).toBeVisible();
  await expect(page.getByRole("banner").locator("[data-slot=save-indicator]")).toHaveText("Saved", { timeout: 12_000 });
  await addInPage(page, 1);
  const frame = await page.locator(frameOnScreen).elementHandle();

  // Left right after the save, before the page asked the server for itself again.
  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL(/\/app/);
  await page.goBack();
  await page.waitForURL(new RegExp(`/artifact/${publicId}$`));
  await expect(editSource, "the page is editable again").toBeEnabled();
  expect(await page.locator(frameOnScreen).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(shown.getByRole("heading", { name: "Tally" }), "it shows the page as the editor left it").toBeVisible();
  await expect(shown.locator("#count"), "and the page did not load again: it kept its count").toHaveText("1");
});

test("should keep the workspace pane's web page running when its editor opens another page and comes back with Back, Forward, and Back", async ({ page }, testInfo) => {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Back pane page ${testInfo.project.name}`, content: counterPage, visibility: "private", theme: null, kind: "html" });
  created.push(publicId);

  await page.goto(`/app?artifact=${publicId}`);
  await addInPage(page, 2);
  const frame = await page.locator(frameOnScreen).elementHandle();
  const count = page.frameLocator(frameOnScreen).locator("#count");
  // A link of the app's own, so the router keeps this page for Back.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.waitForURL(/\/app\/settings/);

  await page.goBack();
  await page.waitForURL(/\/app\?artifact=/);
  await expect(count).toHaveText("2");
  await page.goForward();
  await page.waitForURL(/\/app\/settings/);
  await page.goBack();
  await page.waitForURL(/\/app\?artifact=/);
  expect(await page.locator(frameOnScreen).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(count, "the page kept its count").toHaveText("2");
  await expect(page.locator("[data-slot=page-frame-left]:visible"), "and was not closed").toHaveCount(0);
});
