import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

import { closeInlineEditDb, saveAsAgent } from "./support/inline-edit-db";
import { cleanUp, createTestArtifact, createTestUser, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

/**
 * Live saves against a real database: an agent's save, written as an MCP
 * save writes it, shows in an open editor as it lands, with no reload and
 * no return to the tab. The save goes through the database's trigger, the
 * server's listener, and the stream route to the browser's EventSource.
 * Needs dev sign-in and a local throwaway database (support/local-db.ts);
 * skipped otherwise.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);

const created: string[] = [];
const users: string[] = [];

test.afterAll(async () => {
  await cleanUp(created, users);
  await closeInlineEditDb();
});

const streamOf = (publicId: string) => `/api/artifacts/${publicId}/saves`;

/** Waits for the editor's live stream to answer, so a save after this is heard. */
function streamOpened(page: Page, publicId: string) {
  return page.waitForResponse((response) => response.url().endsWith(streamOf(publicId)) && response.status() === 200);
}

async function signIn(page: Page) {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
}

test("should show an agent's save on the artifact page as it lands", async ({ page }, testInfo) => {
  await signIn(page);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Live page ${testInfo.project.name}`, content: "First draft.", visibility: "private", theme: null });
  created.push(publicId);

  const opened = streamOpened(page, publicId);
  await page.goto(`/artifact/${publicId}`);
  const body = page.getByRole("textbox", { name: "Artifact content" });
  await expect(body.getByText("First draft.")).toBeVisible();
  await opened;

  await saveAsAgent(publicId, "First draft.\n\nThe agent's addition.");
  await expect(body.getByText("The agent's addition.")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("[data-slot=catch-up-notice]")).toContainText("Claude Code changed this document. This is the new version.");
});

test("should show an agent's save in the workspace pane as it lands", async ({ page, isMobile }, testInfo) => {
  test.skip(isMobile, "the pane's wiring is the same on a phone; its layout is checked elsewhere");
  await signIn(page);
  const publicId = await createTestArtifact({ userId: await readyDevUser(), title: `Live pane ${testInfo.project.name}`, content: "First draft.", visibility: "private", theme: null });
  created.push(publicId);

  const opened = streamOpened(page, publicId);
  await page.goto(`/app?artifact=${publicId}`);
  const body = page.getByRole("textbox", { name: "Artifact content" });
  await expect(body.getByText("First draft.")).toBeVisible();
  await opened;

  await saveAsAgent(publicId, "First draft.\n\nThe agent's pane addition.");
  await expect(body.getByText("The agent's pane addition.")).toBeVisible({ timeout: 10_000 });
});

test("should refuse the stream of an artifact the person may not edit, as if it did not exist", async ({ page }, testInfo) => {
  await signIn(page);
  const stranger = await createTestUser();
  users.push(stranger);
  const publicId = await createTestArtifact({ userId: stranger, title: `Live stranger ${testInfo.project.name}`, content: "Not yours.", visibility: "public", theme: null });
  created.push(publicId);

  const theirs = await page.request.get(streamOf(publicId));
  const nothing = await page.request.get(streamOf("1111111111111111111111"));
  expect([theirs.status(), nothing.status()]).toEqual([404, 404]);
  expect(await theirs.text()).toBe(await nothing.text());
});
