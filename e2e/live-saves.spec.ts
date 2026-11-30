import type { Page } from "@playwright/test";

import { expectNoAxeViolations } from "./support/a11y";
import { expect, test } from "./support/test";

/**
 * Live saves: an open document takes an agent's save as the server
 * announces it, with no reload and no return to the tab, and waits while
 * the person is typing. The fixture's "agent" adds a paragraph to the
 * Markdown fixture, and window.fixtureAnnounceSave() stands in for the
 * server's live stream (/dev/editor?kind=markdown&catchup=agent, no
 * database).
 */

const AGENT_PARAGRAPH = "The agent added this paragraph.";

const notice = (page: Page) => page.locator("[data-slot=catch-up-notice]");
const checks = (page: Page) => page.evaluate(() => window.fixtureCatchUpChecks ?? 0);
const content = (page: Page) => page.getByRole("textbox", { name: "Artifact content" });

async function openDocument(page: Page, query = "") {
  await page.goto(`/dev/editor?kind=markdown&catchup=agent${query}`);
  await expect(page.getByRole("banner").getByRole("button", { name: "More actions" })).toBeEnabled();
  await expect(content(page)).toBeVisible();
  // The editor listens once its editable copy has loaded.
  await expect.poll(() => page.evaluate(() => typeof window.fixtureAnnounceSave)).toBe("function");
}

/** The server says a save landed, as the live stream would. */
const announce = (page: Page) => page.evaluate(() => { window.fixtureAnnounceSave?.(); });

test("should show an agent's save of a document as it lands, without a reload or a return to the tab", async ({ page }) => {
  await openDocument(page);
  await expect(page.getByText(AGENT_PARAGRAPH)).toHaveCount(0);

  await announce(page);
  await expect(notice(page)).toContainText("Claude Code changed this document. This is the new version.");
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toBeVisible();
  expect(await checks(page)).toBe(1);
  await expectNoAxeViolations(notice(page));

  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toBeVisible();
});

test("should show an agent's saves one after another, never taking its own catch-up for the person typing", async ({ page }) => {
  // Every check finds a newer save: the agent saves again right after the editor took its first one.
  await page.goto("/dev/editor?kind=markdown&catchup=agent-again");
  await expect(content(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => typeof window.fixtureAnnounceSave)).toBe("function");

  await announce(page);
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toBeVisible();
  await announce(page);
  await expect(content(page).getByText("The agent added paragraph 2.")).toBeVisible();
  await expect(notice(page)).toContainText("Claude Code changed this document. This is the new version.");
  await expect(notice(page)).not.toContainText("while you were typing");
});

test("should hold an agent's save while the person types, and show it at once on Show now", async ({ page }) => {
  await openDocument(page);
  await content(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Typed by hand.");
  await expect(page.getByRole("banner").locator("[data-slot=save-indicator]")).toContainText("Saved", { timeout: 12_000 });

  await announce(page);
  await expect(notice(page)).toContainText("Claude Code saved a newer version while you were typing. It shows when you pause.");
  // The text under the caret stays as the person left it.
  await expect(content(page)).toContainText("Typed by hand.");
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toHaveCount(0);
  await expectNoAxeViolations(notice(page));

  await notice(page).getByRole("button", { name: "Show now" }).click();
  await expect(notice(page)).toContainText("Claude Code changed this document. This is the new version.");
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toBeVisible();
});

test("should drop a held save once the person types again, so their save decides", async ({ page }) => {
  await openDocument(page);
  await content(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" First.");
  await expect(page.getByRole("banner").locator("[data-slot=save-indicator]")).toContainText("Saved", { timeout: 12_000 });

  await announce(page);
  await expect(notice(page)).toContainText("while you were typing");
  await page.keyboard.type(" Second.");
  await expect(notice(page)).toHaveCount(0);
  await expect(content(page)).toContainText("First. Second.");
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toHaveCount(0);
});

test("should ask nothing for a save the server announces while the editor holds unsaved changes", async ({ page }) => {
  await openDocument(page);
  await content(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Not saved yet.");
  // Autosave waits a second after typing: the save is announced before it, and the indicator says so at that moment.
  const indicator = await page.evaluate(() => {
    const shown = document.querySelector("header [data-slot=save-indicator]")?.getAttribute("title") ?? "";
    window.fixtureAnnounceSave?.();
    return shown;
  });
  expect(indicator, "the typing was still unsaved when the save was announced").not.toBe("Saved");

  expect(await checks(page), "nothing is asked over unsaved typing").toBe(0);
  await expect(notice(page)).toHaveCount(0);
  await expect(content(page)).toContainText("Not saved yet.");
  await expect(content(page).getByText(AGENT_PARAGRAPH)).toHaveCount(0);
});
