import type { Page } from "@playwright/test";

import { escapePopoverSelector } from "@/lib/page-host/frame-document";
import { PAGE_ANSWER_MS } from "@/lib/page-host/rules";

import { expectNoAxeViolations } from "./support/a11y";
import { allowPageError, expect, test } from "./support/test";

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
  await page.getByRole("textbox", { name: "Title" }).fill("Tally page");
  await page.getByRole("textbox", { name: "Summary" }).fill("Counts what its reader adds.");
  const saved = page.getByRole("banner").locator("[data-slot=save-indicator]");
  await expect(saved).not.toHaveText("Saved");
  await expect(saved).toHaveText("Saved", { timeout: 12_000 });
  const frame = await page.locator(frameSelector).elementHandle();
  const before = await page.locator("[data-slot=html-page]").boundingBox();

  await page.getByRole("button", { name: "Lock the page again" }).click();
  await expect(editSource, "locked: Edit source waits again").toBeDisabled();
  await expect(page.getByRole("heading", { level: 1 }), "the heading keeps the title the editor gave it").toHaveText("Tally page");
  await expect(page.getByText("Counts what its reader adds."), "and the summary").toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title" }), "as text: nothing edits while the page is locked").toHaveCount(0);
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "the frame is still the frame").toBe(true);
  await expect(shown.getByRole("heading", { name: "Tally" }), "it shows what the editor left, not the older copy").toBeVisible();
  await expect(shown.locator("#count"), "and did not load again: it kept its count").toHaveText("1");

  await page.getByRole("button", { name: "Load the editable copy" }).click();
  await expect(editSource).toBeEnabled();
  expect(await page.locator(frameSelector).evaluate((now, was) => now === was, frame), "and it is the frame after the copy arrived too").toBe(true);
  await expect(shown.locator("#count")).toHaveText("1");
  expect(await page.locator("[data-slot=html-page]").boundingBox(), "the page's box did not move").toEqual(before);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Tally page");
});

test("should move a part of the document that holds the running page without loading it again, and insert everything else as the browser does", async ({ page }) => {
  // keepPagesThroughMoves replaces Node.prototype's insertBefore and appendChild for the whole page. A move of the
  // page's box keeps the page; every other call must do, return, and throw what the browser's own call does.
  await openPage(page);
  const shown = await runningPage(page);
  const loads = frameDocumentLoads(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");

  const result = await page.locator("[data-slot=html-page]").evaluate((box) => {
    const parent = box.parentElement ?? document.body;
    // Moves: to the front of its parent, then to its end, as React moves a kept page.
    const first = parent.insertBefore(box, parent.firstChild);
    const last = parent.appendChild(box);
    // Not moves of a running page: a new node, a fragment of new nodes, and a move of a node that holds no page.
    const added = parent.insertBefore(document.createElement("i"), box);
    const fragment = document.createDocumentFragment();
    fragment.append(document.createElement("b"), "text");
    const returned = parent.appendChild(fragment);
    const plain = parent.appendChild(added);
    // A node that is not a child of the parent to insert before: the browser's own refusal, for a move of the page too.
    let refused = "nothing";
    try { parent.insertBefore(box, document.body); } catch (error) { refused = String(error instanceof DOMException && error.name); }
    const end = [...parent.childNodes].slice(-4);
    const order = end.map((node) => node.nodeName);
    for (const node of end.slice(1)) node.remove();
    return { returned: [first === box, last === box, plain === added, returned === fragment], leftInFragment: fragment.childNodes.length, order, refused };
  });
  expect(result).toEqual({ returned: [true, true, true, true], leftInFragment: 0, order: ["DIV", "B", "#text", "I"], refused: "NotFoundError" });
  await expect(shown.locator("#count"), "the page did not load again when its box moved").toHaveText("1");
  expect(loads, "nor did any frame document").toEqual([]);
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
  const shown = await runningPage(page);
  // From here on: the page runs, so its frame's first load is behind it.
  const loads = frameDocumentLoads(page);
  await shown.getByRole("button", { name: "Add one" }).click();
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("2");

  await leaveAndComeBackTwice(page);
  await expect(page.locator(frameSelector)).toBeVisible();
  // The count and the loads are the proof. The frame element is the same one either way: React moves it, and what the move did to its document is the question.
  await expect(shown.locator("#count"), "the page did not load again: it kept its count").toHaveText("2");
  expect(loads, "the frame document loaded nothing after its first load").toEqual([]);
  await expect(page.locator("[data-slot=page-frame-left]"), "and was not closed").toHaveCount(0);
  // It still answers: the count goes on.
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("3");
});

test("should give the page back, running from its start, in a browser that loads a moved frame again", async ({ page }) => {
  // A browser without moveBefore loads a frame again when React moves it. That load happens while the page of the
  // site is hidden, so the frame document's "ready" goes unheard: the page was left blank, then closed when the
  // site's question timed out. It must come back running, from its start: the "ready" is answered on return.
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
  await expect(page.locator("[data-slot=page-frame-left]"), "and it is not closed").toHaveCount(0);
});

/** Opens the fixture's source, puts `markup` at the end of the page's body, and shows the page again. */
async function addToPage(page: Page, markup: string) {
  await page.getByRole("button", { name: "Edit source" }).click();
  const html = await source(page).inputValue();
  expect(html, "the fixture's page has a body to add to").toContain("</body>");
  await source(page).fill(html.replace("</body>", `${markup}</body>`));
  await page.getByRole("button", { name: "Hide source" }).click();
  return runningPage(page);
}

/** Holds every request for `path` until `release` is called, then answers it with `answer`. */
async function holdRequest(page: Page, path: string, answer: { status: number; contentType: string; body: string }) {
  const gate: { release: () => void } = { release: () => undefined };
  const held = new Promise<void>((resolve) => { gate.release = resolve; });
  await page.route(`**${path}`, async (route) => {
    await held;
    await route.fulfill(answer);
  });
  return gate;
}

test("should keep the page, with what its reader did, when a slow image of it arrives while its page of the site is put away", async ({ page }) => {
  test.slow();
  // A frame fires `load` again when the last slow part of its page arrives. While the page of the site is hidden that
  // is no new document, and nothing hears the frame's answers: a question asked then timed out, and the reader came
  // back to a page closed for it. So the test stays away longer than the site waits for an answer.
  allowPageError("Failed to load resource: the server responded with a status of 404", "The page's image is answered with a 404, on purpose.");
  const image = await holdRequest(page, "/late.png", { status: 404, contentType: "text/plain", body: "" });
  await openPage(page);
  const shown = await addToPage(page, '<img src="/late.png" alt="">');
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("1");
  const here = page.url();
  const inFrame = await (await page.locator(frameSelector).elementHandle()).contentFrame();

  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(page.locator(frameSelector)).toBeHidden();
  image.release();
  await expect.poll(() => inFrame?.evaluate(() => document.readyState), { message: "the page finished loading while its page of the site was hidden" }).toBe("complete");
  await page.waitForTimeout(PAGE_ANSWER_MS + 1000);
  await page.goBack();
  await page.waitForURL(here);

  await expect(page.locator(frameSelector), "the page is not closed").toBeVisible();
  await expect(page.locator("[data-slot=page-frame-left]")).toHaveCount(0);
  await expect(shown.locator("#count"), "and was not started anew").toHaveText("1");
  // The question owed for that load is asked now, and answered: the page is still open once its time is over.
  await page.waitForTimeout(PAGE_ANSWER_MS + 1000);
  await expect(page.locator("[data-slot=page-frame-left]"), "nor is it closed later").toHaveCount(0);
  await shown.getByRole("button", { name: "Add one" }).click();
  await expect(shown.locator("#count")).toHaveText("2");
});

test("should close a page that sent its frame to another address while its page of the site was put away, once its reader is back", async ({ page }) => {
  test.slow();
  // Nothing listens while the page of the site is hidden, so the site cannot ask then whether the frame still holds
  // its page. It owes the question, and asks it on return: a page that left meanwhile is closed as ever.
  // A guard on the owed question: without it this page is never closed. It does not tell apart how the page came back.
  allowPageError("Failed to load resource: the server responded with a status of 404", "The page sends its frame to an address the page host does not serve, on purpose.");
  allowPageError(/Framing .* violates the following Content Security Policy directive: "frame-ancestors 'none'"/, "The page host's 404 answer may not be framed, so the browser refuses to show it.");
  allowPageError("does not match the recipient window's origin", "The frame holds another document, so the site's question is not delivered, on purpose.");
  // The page leaves when its script arrives, and the script arrives when the test says: after the reader left.
  const script = await holdRequest(page, "/go.js", { status: 200, contentType: "text/javascript", body: 'location.href = "/elsewhere";' });
  await openPage(page);
  await addToPage(page, '<script src="/go.js"></script>');
  const here = page.url();

  await page.getByRole("banner").getByRole("link", { name: "artifacts.space home" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  const left = page.waitForResponse((response) => new URL(response.url()).pathname === "/elsewhere");
  script.release();
  await left;
  await page.goBack();
  await page.waitForURL(here);

  await expect(page.locator("[data-slot=page-frame-left]")).toContainText("This page stopped answering, or tried to show another address in its place, so it was closed.", { timeout: 15_000 });
  await expect(page.locator(frameSelector)).toHaveCount(0);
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
