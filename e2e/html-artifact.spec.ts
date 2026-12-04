import type { Page } from "@playwright/test";

import { escapePopoverSelector } from "@/lib/page-host/frame-document";
import { PAGE_ANSWER_MS } from "@/lib/page-host/rules";

import { expectNoAxeViolations } from "./support/a11y";
import { expect, test } from "./support/test";

/*
 * An HTML artifact: a full web page that runs, scripts and all, in a
 * sandboxed frame on its own page host. The editor fixture
 * (/dev/editor?kind=html, no database) holds a page whose script counts
 * clicks. The sandbox itself is tested in e2e/page-frame.spec.ts.
 */

const frameSelector = "iframe[data-slot=page-frame]";
const source = (page: Page) => page.getByRole("textbox", { name: "Artifact source" });

async function openPage(page: Page, query = "") {
  await page.goto(`/dev/editor?kind=html${query}`);
  await expect(page.getByRole("banner").getByRole("button", { name: "More actions" })).toBeEnabled();
}

async function runningPage(page: Page) {
  await expect(page.locator(`${frameSelector}[data-page-shown]`)).toBeVisible();
  return page.frameLocator(frameSelector);
}

test("should show the page running, with its script, in a frame on another origin", async ({ page, baseURL }) => {
  await openPage(page);
  const shown = await runningPage(page);
  await expect(shown.getByRole("heading", { name: "Counter" })).toBeVisible();
  await shown.getByRole("button", { name: "Add one" }).click();
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("2");
  const src = await page.locator(frameSelector).getAttribute("src");
  expect(new URL(src ?? "").origin).not.toBe(new URL(baseURL ?? "").origin);
  await expect(page.locator(frameSelector)).toHaveAttribute("title", "Long html fixture");
});

test("should keep the running page, in its place, when editing unlocks", async ({ page }) => {
  // The artifact page shows an editor the read view until the editable copy arrives. The frame drawn first must be
  // the frame that stays: a second one loads the page again, and it once did, one row lower (the row of Edit source).
  await page.goto("/dev/editor?kind=html&unlock=late");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource, "Edit source holds its place from the first draw, and waits").toBeDisabled();
  await expect(editSource, "and says why it waits").toHaveAccessibleDescription("Editing is loading.");
  await expectNoAxeViolations(page.locator("[data-slot=source-switch]"));
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("2");
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  await page.getByRole("button", { name: "Load the editable copy" }).click();
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame drawn first is still the frame").toBe(true);
  await expect(shown.locator("#count"), "the page did not load again: it kept its count").toHaveText("2");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
  await expect(editSource, "nothing to wait for any more").toHaveAccessibleDescription("");
  // Unlocked, the source opens as ever.
  await editSource.click();
  await expect(source(page)).toHaveValue(/^<!doctype html>/);
});

test("should keep the running page of an artifact with page files when the editable copy lists them in another order", async ({ page }) => {
  // A page with page files loads again whenever its files change. The read copy and the editable copy list the same
  // files in two queries, here in opposite orders: that is no change, and the frame must stay (pageFilesKeyOf).
  await page.goto("/dev/editor?kind=html&files=1&unlock=late");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource).toBeDisabled();
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  await page.getByRole("button", { name: "Load the editable copy" }).click();
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame drawn first is still the frame").toBe(true);
  await expect(shown.locator("#count"), "the page did not load again: it kept its count").toHaveText("1");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
});

test("should take Edit source away, and leave the page where it is, when the editable copy cannot load", async ({ page }) => {
  await page.goto("/dev/editor?kind=html&unlock=late");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource).toBeDisabled();
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  await page.getByRole("button", { name: "Fail the editable copy" }).click();
  // A button that will never work is no button: it is hidden from everyone, and only its room stays.
  await expect(editSource).toHaveCount(0);
  await expectNoAxeViolations(page.locator("[data-slot=source-switch]"));
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(shown.locator("#count")).toHaveText("1");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
});

test("should keep the JSON view, in its place, when editing unlocks", async ({ page }) => {
  // JSON has no frame to load, but its view is kept all the same: it does not move, and a reader in it stays where they were.
  await page.goto("/dev/editor?kind=json&unlock=late");
  const editSource = page.getByRole("button", { name: "Edit source" });
  await expect(editSource).toBeDisabled();
  const json = page.locator("[data-artifact-kind=json]");
  const view = await json.elementHandle();
  const before = await json.boundingBox();
  const corner = await editSource.boundingBox();

  await page.getByRole("button", { name: "Load the editable copy" }).click();
  await expect(editSource).toBeEnabled();
  expect(await json.evaluate((now, was) => now === was, view), "the view drawn first is still the view").toBe(true);
  expect(await json.boundingBox(), "the JSON did not move").toEqual(before);
  expect(await editSource.boundingBox(), "nor did Edit source").toEqual(corner);
});

test("should keep the running page, as its editor left it, when the page is locked again", async ({ page }) => {
  // Back to an artifact page the browser kept locks it again until its editable copy loads anew. The locked page must
  // show what it showed when it was put away, never the copy the server read, which can be older than the draft
  // (here it always is: the fixture has no server to catch up). The older copy would load the page again, and the
  // editable copy a second time.
  await page.goto("/dev/editor?kind=html&unlock=late");
  await page.getByRole("button", { name: "Load the editable copy" }).click();
  const editSource = page.getByRole("button", { name: "Edit source" });
  await editSource.click();
  const html = await source(page).inputValue();
  await source(page).fill(html.replace("<h1>Counter</h1>", "<h1>Tally</h1>"));
  await page.getByRole("button", { name: "Hide source" }).click();
  const shown = await runningPage(page);
  await expect(shown.getByRole("heading", { name: "Tally" })).toBeVisible();
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  await expect(page.getByRole("banner").locator("[data-slot=save-indicator]")).toHaveText("Saved", { timeout: 12_000 });
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  await page.getByRole("button", { name: "Lock the page again" }).click();
  await expect(editSource, "locked: Edit source waits again").toBeDisabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(shown.getByRole("heading", { name: "Tally" }), "it shows what the editor left, not the older copy").toBeVisible();
  await expect(shown.locator("#count"), "and did not load again: it kept its count").toHaveText("1");

  await page.getByRole("button", { name: "Load the editable copy" }).click();
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "and it is the frame after the copy arrived too").toBe(true);
  await expect(shown.locator("#count")).toHaveText("1");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
});

/** Every document a frame of the page loads, from now on: the frame document, once per load of a running page. */
function frameDocumentLoads(page: Page): string[] {
  const loads: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() !== page.mainFrame()) loads.push(new URL(request.url()).pathname);
  });
  return loads;
}

/**
 * Leaves the page by a link of the site's own, so the router keeps it, then goes Back, Forward, and Back to it.
 * `whileAway` runs before the last Back, while the page is put away for the second time.
 */
async function leaveAndComeBackTwice(page: Page, whileAway: () => Promise<void> = () => Promise.resolve()) {
  const here = page.url();
  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.goBack();
  await page.waitForURL(here);
  await expect(page.locator(frameSelector)).toBeVisible();
  // Forward puts the page away a second time. The router then changes the order of the pages it keeps, and React
  // moves this one in the document, frame and all (page-frame-moves.ts).
  await page.goForward();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator(frameSelector)).toBeHidden();
  await whileAway();
  await page.goBack();
  await page.waitForURL(here);
}

test("should keep the page running when its reader leaves and comes back with Back, Forward, and Back", async ({ page }) => {
  // The owner's artifact page came back from this with its page closed ("This page stopped answering"): the frame
  // had loaded again while the page of the site was hidden, with nobody listening.
  await openPage(page);
  const loads = frameDocumentLoads(page);
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("2");
  const frame = await page.locator(frameSelector).elementHandle();

  await leaveAndComeBackTwice(page);
  await expect(page.locator(frameSelector)).toBeVisible();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(shown.locator("#count"), "the page did not load again: it kept its count").toHaveText("2");
  await expect(page.locator("[data-slot=page-frame-left]"), "and was not closed").toHaveCount(0);
  expect(loads, "the frame document loaded nothing after its first load").toEqual([]);
  // It still answers: the count goes on.
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("3");
});

test("should start the page anew, and never close it, in a browser that loads a moved frame again", async ({ page }) => {
  // A browser without moveBefore loads a frame again when React moves it. That load happens while the page of the
  // site is hidden, so the frame document's "ready" goes unheard: the page was left blank, then closed when the
  // site's question timed out. It must come back running, from its start.
  await page.addInitScript(() => {
    for (const home of [Element.prototype, Document.prototype, DocumentFragment.prototype]) Reflect.deleteProperty(home, "moveBefore");
  });
  await openPage(page);
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");

  // The reader comes back only once the hidden frame has loaded again: a load still on its way then would be heard as ever.
  const loadedWhileAway = page.waitForEvent("framenavigated", (frame) => frame !== page.mainFrame()).then((frame) => frame.waitForLoadState("load"));
  await leaveAndComeBackTwice(page, () => loadedWhileAway);
  await expect(shown.getByRole("heading", { name: "Counter" }), "the page runs again").toBeVisible();
  await expect(shown.locator("#count"), "from its start: this browser could not keep it").toHaveText("0");
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  // Longer than the site waits for an answer: no question asked while the page was hidden closes it now.
  await page.waitForTimeout(PAGE_ANSWER_MS + 1000);
  await expect(page.locator("[data-slot=page-frame-left]"), "and it is not closed").toHaveCount(0);
  await expect(shown.locator("#count"), "nor loaded once more").toHaveText("1");
});

test("should give the page the whole width of the window, and most of its height", async ({ page, isMobile }) => {
  await openPage(page);
  await runningPage(page);
  const box = await page.locator("[data-slot=page-frame-box]").boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("the page frame is not on the page");
  expect(box.width).toBeGreaterThan(viewport.width * (isMobile ? 0.85 : 0.9));
  expect(box.height).toBeGreaterThanOrEqual(384);
  expect(box.height).toBeLessThanOrEqual(viewport.height * 0.8 + 1);
  await expectNoAxeViolations(page.locator("[data-slot=page-frame-box]"));
});

test("should put the page over the whole window with Full screen, keep what the reader did in it, and come back", async ({ page }) => {
  await openPage(page);
  const shown = await runningPage(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  const box = page.locator("[data-slot=html-page]");
  // The /app pane's body contains its layout (a size container), which holds a fixed box inside it. The fixture
  // has no such ancestor, so the test gives the box one: full screen must cover the window all the same.
  await box.evaluate((element) => { if (element.parentElement) element.parentElement.style.contain = "layout"; });
  const inPage = await box.boundingBox();

  await page.getByRole("button", { name: "Full screen", exact: true }).click();
  const viewport = page.viewportSize();
  await expect.poll(() => box.boundingBox()).toEqual({ x: 0, y: 0, width: viewport?.width, height: viewport?.height });
  // Nothing of the site is drawn over it: each corner belongs to the box.
  const corners = await box.evaluate((element) => {
    const { innerWidth: width, innerHeight: height } = window;
    return [[1, 1], [width - 2, 1], [1, height - 2], [width - 2, height - 2]].map(([x, y]) => element.contains(document.elementFromPoint(x ?? 0, y ?? 0)));
  });
  expect(corners).toEqual([true, true, true, true]);
  // The site's bar stays, with the artifact's title, and the page is the same page: its count is kept.
  const bar = page.locator("[data-slot=html-page-bar]");
  await expect(bar).toContainText("Long html fixture");
  await expect(page.frameLocator(frameSelector).locator("#count")).toHaveText("1");
  await page.frameLocator(frameSelector).getByRole("button", { name: "Add one" }).click();
  await expect(page.getByRole("dialog", { name: "Long html fixture, full screen" })).toBeVisible();
  await expectNoAxeViolations(box);

  await bar.getByRole("button", { name: "Exit full screen" }).click();
  await expect.poll(() => box.boundingBox()).toEqual(inPage);
  await expect(page.frameLocator(frameSelector).locator("#count")).toHaveText("2");
  await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeFocused();
});

test("should leave full screen with Escape, and keep the focus in the page's box while it covers the window", async ({ page }) => {
  await openPage(page);
  await runningPage(page);
  const button = page.getByRole("button", { name: "Full screen", exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  const exit = page.getByRole("button", { name: "Exit full screen" });
  await expect(exit).toBeFocused();
  // Everything else is covered, so focus that leaves the box comes back to the bar.
  await page.evaluate(() => { document.querySelector<HTMLElement>("a[href], button:not([data-slot=html-page] button)")?.focus(); });
  await expect(exit).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-slot=html-page]")).not.toHaveAttribute("data-full-screen", "");
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
});

test("should leave full screen with Escape pressed inside the running page, and keep what the reader did", async ({ page }) => {
  await openPage(page);
  const shown = await runningPage(page);
  await page.getByRole("button", { name: "Full screen", exact: true }).click();
  await expect(page.locator("[data-slot=html-page]")).toHaveAttribute("data-full-screen", "");
  // Focus goes into the page, on another origin: the site never sees the keys pressed there.
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  await expect(shown.getByRole("button", { name: "Add one" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-slot=html-page]")).not.toHaveAttribute("data-full-screen", "");
  await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeFocused();
  // The same page, still running.
  await expect(shown.locator("#count")).toHaveText("1");
});

test("should count an open popover as the page's Escape only when it closes on Escape, as the frame document asks", async ({ page }) => {
  await page.setContent(`<div id="auto" popover>Auto</div><div id="manual" popover="MANUAL">Manual</div>`);
  const openOnly = (id: string, selector: string) => page.evaluate(({ id, selector }) => {
    for (const element of document.querySelectorAll<HTMLElement>("[popover]")) if (element.matches(":popover-open")) element.hidePopover();
    document.getElementById(id)?.showPopover();
    return document.querySelector(selector)?.id ?? null;
  }, { id, selector });
  expect(await openOnly("auto", escapePopoverSelector)).toBe("auto");
  // A manual popover ignores Escape, so it must not hold the key back: the selector misses it, in any letter case.
  expect(await openOnly("manual", escapePopoverSelector)).toBeNull();
});

test("should show the HTML with Edit source, and the changed page with Hide source", async ({ page }) => {
  await openPage(page);
  await runningPage(page);
  await page.getByRole("button", { name: "Edit source" }).click();
  await expect(source(page)).toHaveValue(/^<!doctype html>/);
  await expect(page.locator(frameSelector)).toHaveCount(0);

  const html = await source(page).inputValue();
  await source(page).fill(html.replace("<h1>Counter</h1>", "<h1>Tally</h1>"));
  await page.getByRole("button", { name: "Hide source" }).click();
  const shown = await runningPage(page);
  await expect(shown.getByRole("heading", { name: "Tally" })).toBeVisible();
  // The new version is a fresh page: its script runs again, from zero.
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
});

test("should say how a page starts when the source stops being one", async ({ page }) => {
  await openPage(page);
  await page.getByRole("button", { name: "Edit source" }).click();
  await source(page).fill("<h1>Only a heading</h1>");
  await expect(page.getByRole("status").filter({ hasText: "must start with <!doctype html>" })).toBeVisible();
});

test("should show the source with a note where no page host is set up", async ({ page }) => {
  await openPage(page, "&pagehost=none");
  await expect(page.getByRole("note").filter({ hasText: "This page cannot run here, so its source is shown." })).toBeVisible();
  await expect(page.locator(frameSelector)).toHaveCount(0);
  await expect(page.locator("[data-artifact-kind=html]")).toContainText("<!doctype html>");
  // The script is text here: it never runs on the site's origin.
  await expect(page.locator("[data-artifact-kind=html]")).toContainText("clicks += 1;");
});
