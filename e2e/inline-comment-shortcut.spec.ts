import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";

import { expectNoAxeViolations } from "./support/a11y";
import { card, highlighted, select } from "./support/inline-comments";

/*
 * The keyboard shortcut for Comment on selected words (#272): ⌘⌥M on Apple
 * systems, Ctrl+Alt+M elsewhere (src/lib/comments/comment-shortcut-rules.ts),
 * in the editor and in the read view, on the inline comments fixture
 * (/dev/inline-comments; `?comment=0` is a viewer who may not comment). The
 * keys start a comment only on selected words of the artifact, and are left
 * to the browser everywhere else. The Comment button shows them and names
 * them to screen readers.
 */

const editor = (page: Page) => page.getByRole("textbox", { name: "Artifact content" });
/** The read view's text; it is an inline comment surface only where the viewer may comment. */
const article = (page: Page) => page.locator("main article");
const bubbleComment = (page: Page) => page.getByRole("toolbar", { name: "Format text" }).getByRole("button", { name: "Comment" });
const readComment = (page: Page) => page.locator("[data-slot=selection-comment]");

/** The shortcut in this browser, as the page reads the platform: its keys for Playwright, its label, and its words. */
function shortcutHere(page: Page) {
  return page.evaluate(() => {
    const apple = /Mac|iPhone|iPad|iPod/u.test(navigator.userAgent);
    return apple
      ? { press: "Meta+Alt+KeyM", label: "⌘⌥M", aria: "Meta+Alt+M", words: "Command Option M" }
      : { press: "Control+Alt+KeyM", label: "Ctrl+Alt+M", aria: "Control+Alt+M", words: "Control Alt M" };
  });
}

/** Keeps, for every press of M, whether the page took it from the browser (seen last, on the window). */
async function watchM(page: Page) {
  await page.evaluate(() => {
    const seen: boolean[] = [];
    Object.assign(window, { pressesOfM: seen });
    window.addEventListener("keydown", (event) => { if (event.code === "KeyM") seen.push(event.defaultPrevented); });
  });
}

const pressesOfM = (page: Page) => page.evaluate(() => (window as unknown as { pressesOfM: boolean[] }).pressesOfM);

async function openEditor(page: Page, query = "") {
  await page.goto(`/dev/inline-comments${query}`);
  await expect(editor(page).getByRole("heading", { name: "Moving off the feed" })).toBeVisible();
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
}

async function openReader(page: Page, query = "") {
  await page.goto(`/dev/inline-comments?as=reader${query}`);
  await expect(article(page).getByRole("heading", { name: "Moving off the feed" })).toBeVisible();
}

/** Selects words in the editor with the editor focused, as a person's drag leaves it. */
async function selectInEditor(page: Page, words: string) {
  await editor(page).focus();
  await select(editor(page), words);
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "a keyboard shortcut; phones get the touch toolbar and the button");

  test("should start a comment on the selected words in the editor when the shortcut is pressed", async ({ page }) => {
    await openEditor(page);
    const keys = await shortcutHere(page);
    await watchM(page);
    await selectInEditor(page, "single writer");
    await expect(bubbleComment(page)).toBeVisible();
    await page.keyboard.press(keys.press);

    await expect(card(page)).toBeVisible();
    expect((await highlighted(page)).open).toEqual(["single writer"]);
    expect(await pressesOfM(page), "the page took the keys").toEqual([true]);
    const box = card(page).getByRole("textbox", { name: "Write a comment" });
    await expect(box, "typing goes straight into the new comment").toBeFocused();
    await page.keyboard.type("Should Leah be able to write too?");
    await card(page).getByRole("button", { name: "Comment", exact: true }).click();
    await expect.poll(async () => (await highlighted(page)).marked).toEqual(["single writer"]);
  });

  test("should start a comment on the selected words in the read view when the shortcut is pressed", async ({ page }) => {
    await openReader(page);
    const keys = await shortcutHere(page);
    await watchM(page);
    await select(article(page), "still on the feed");
    await expect(readComment(page)).toBeVisible();
    await page.keyboard.press(keys.press);

    await expect(card(page)).toBeVisible();
    expect((await highlighted(page)).open).toEqual(["still on the feed"]);
    expect(await pressesOfM(page)).toEqual([true]);
    await card(page).getByRole("textbox", { name: "Write a comment" }).fill("Until when?");
    await card(page).getByRole("button", { name: "Comment", exact: true }).click();
    await expect.poll(async () => (await highlighted(page)).marked).toEqual(["still on the feed"]);
  });

  test("should do nothing and leave the keys to the browser when no words are selected", async ({ page }) => {
    await openEditor(page);
    const keys = await shortcutHere(page);
    await watchM(page);
    await editor(page).getByText("The Supasync agent is the single writer").click();
    await page.keyboard.press(keys.press);
    await expect(card(page)).toHaveCount(0);
    expect(await pressesOfM(page)).toEqual([false]);

    await openReader(page);
    await watchM(page);
    await page.keyboard.press(keys.press);
    await expect(card(page)).toHaveCount(0);
    expect(await pressesOfM(page), "the browser keeps its own shortcut").toEqual([false]);
  });

  test("should do nothing and leave the keys to the browser when the viewer may not comment", async ({ page }) => {
    await openEditor(page, "?comment=0");
    const keys = await shortcutHere(page);
    await watchM(page);
    await selectInEditor(page, "single writer");
    await expect(page.getByRole("toolbar", { name: "Format text" })).toBeVisible();
    await expect(bubbleComment(page)).toHaveCount(0);
    await page.keyboard.press(keys.press);
    await expect(card(page)).toHaveCount(0);
    expect(await pressesOfM(page)).toEqual([false]);

    await openReader(page, "&comment=0");
    await watchM(page);
    await select(article(page), "still on the feed");
    await page.keyboard.press(keys.press);
    await expect(card(page)).toHaveCount(0);
    await expect(readComment(page)).toHaveCount(0);
    expect(await pressesOfM(page)).toEqual([false]);
  });

  test("should show the shortcut on the editor's Comment button and name it to screen readers", async ({ page }) => {
    await openEditor(page);
    const keys = await shortcutHere(page);
    await selectInEditor(page, "single writer");
    await expect(bubbleComment(page)).toHaveAttribute("aria-keyshortcuts", keys.aria);
    await expect(bubbleComment(page)).toHaveAccessibleDescription(`Shortcut: ${keys.words}`);

    await bubbleComment(page).hover();
    const tooltip = page.locator("[data-slot=tooltip-content]");
    await expect(tooltip).toContainText("Comment");
    await expect(tooltip.locator("[data-slot=kbd]")).toHaveText(keys.label);
    await expectNoAxeViolations(page.getByRole("toolbar", { name: "Format text" }).or(tooltip));
  });

  test("should show the shortcut on the read view's Comment button and name it to screen readers", async ({ page }) => {
    await openReader(page);
    const keys = await shortcutHere(page);
    await select(article(page), "still on the feed");
    const button = readComment(page);
    await expect(button, "the keys drawn on it are not part of its name").toHaveAccessibleName("Comment");
    await expect(button).toHaveAttribute("aria-keyshortcuts", keys.aria);
    await expect(button).toHaveAccessibleDescription(`Shortcut: ${keys.words}`);
    await expect(readComment(page).locator("[data-slot=kbd]")).toHaveText(keys.label);
    await expect(readComment(page).locator("[data-slot=kbd]")).toBeVisible();
    await expectNoAxeViolations(readComment(page));
  });
});

test("should leave the shortcut off the read view's Comment button on a touch screen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "only a touch screen hides the keys");
  await openReader(page);
  await select(article(page), "still on the feed");
  await expect(readComment(page)).toBeVisible();
  await expect(readComment(page).locator("[data-slot=kbd]")).toBeHidden();
});
