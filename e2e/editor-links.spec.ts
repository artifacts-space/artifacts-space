import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expectNoAxeViolations } from "./support/a11y";
import { expect, test } from "./support/test";

/*
 * Links in a Markdown document, on the dev fixture (/dev/editor?kind=links,
 * src/components/dev/links-fixture.tsx). In the read view a click opens a
 * link in a new tab. In the editor a click puts the cursor in the link, so
 * its words stay editable, and the link opens from the menu under it (on a
 * touch screen, Open link in the toolbar) or with ⌘-click on a Mac and
 * Ctrl+click elsewhere (src/components/editor/rich/link-open.ts). Only http, https, and mailto
 * links open; `javascript:` never becomes a link.
 */

const editor = (page: Page) => page.getByRole("textbox", { name: "Artifact content" });
const review = "https://example.com/review";

/** Answers the fixture's web links here, so a tab they open loads without the network. */
async function answerLinks(context: BrowserContext) {
  await context.route("https://example.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Example</title><p>Example</p>" }));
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

/**
 * The control that opens the link under the cursor: the menu under the link
 * with a mouse, Open link in the toolbar on a touch screen. It shows only
 * once the editor's own selection is in the link, so waiting for it waits
 * for ProseMirror to take the click's cursor.
 */
function openControl(page: Page, isMobile: boolean): Locator {
  if (isMobile) return page.getByRole("toolbar", { name: "Format" }).getByRole("link", { name: /Open link/u });
  return page.getByRole("toolbar", { name: "Link" }).getByRole("link", { name: /^Open link/u });
}

/** Clicks a link in the editor and waits until the editor holds the cursor in it. */
async function clickIntoLink(page: Page, link: Locator, isMobile: boolean): Promise<Locator> {
  await link.click();
  const control = openControl(page, isMobile);
  await expect(control).toBeVisible();
  return control;
}

test("should open a link in a new tab with a plain click in the read view", async ({ page, context }) => {
  await answerLinks(context);
  await page.goto("/dev/editor?kind=links&as=reader");
  const link = page.getByRole("link", { name: /Verification source review/u });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener noreferrer/u);
  expect(await tabOpenedBy(context, () => link.click())).toBe(review);
  // An address that is not http, https, or mailto is never a link.
  await expect(page.getByText("run this")).toBeVisible();
  await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
});

test("should put the cursor in a link and keep the page when an editor clicks it", async ({ page, context, isMobile }) => {
  await answerLinks(context);
  await page.goto("/dev/editor?kind=links");
  const link = editor(page).getByRole("link", { name: "Verification source review" });
  await expect(link).toHaveAttribute("href", review);
  let opened = 0;
  context.on("page", () => { opened += 1; });
  await clickIntoLink(page, link, isMobile);
  // The words stay editable: what is typed goes into the link.
  await page.keyboard.type("XY");
  await expect(editor(page).getByRole("link", { name: /XY/u })).toHaveAttribute("href", review);
  expect(opened).toBe(0);
  expect(page.url()).toContain("/dev/editor?kind=links");
  await expect(editor(page).locator('a[href^="javascript:"]')).toHaveCount(0);
});

test.describe("with a mouse", () => {
  test.skip(({ isMobile }) => isMobile, "Touch screens open links from the toolbar.");

  test("should open a link from the menu under it when the cursor is in the link", async ({ page, context }) => {
    await answerLinks(context);
    await page.goto("/dev/editor?kind=links");
    const open = await clickIntoLink(page, editor(page).getByRole("link", { name: "Track the proposed changes in AGE-582" }), false);
    const menu = page.getByRole("toolbar", { name: "Link" });
    await expect(open).toHaveAccessibleName(/^Open link: example\.com\/issue\/AGE-582/u);
    await expect(open).toHaveAttribute("target", "_blank");
    await expect(open).toHaveAttribute("rel", /noopener noreferrer/u);
    await expectNoAxeViolations(menu);
    expect(await tabOpenedBy(context, () => open.click())).toBe("https://example.com/issue/AGE-582");

    // The menu goes when the cursor leaves the link.
    await editor(page).getByRole("heading", { name: "Links fixture" }).click();
    await expect(menu).toBeHidden();
  });

  test("should open a link with ⌘-click on a Mac or Ctrl+click elsewhere in the editor", async ({ page, context }) => {
    await answerLinks(context);
    await page.goto("/dev/editor?kind=links");
    const link = editor(page).getByRole("link", { name: "Verification source review" });
    expect(await tabOpenedBy(context, () => link.click({ modifiers: ["ControlOrMeta"] }))).toBe(review);
    await expect(editor(page)).toContainText("Verification source review");
  });

  test("should edit a link from the menu under it", async ({ page }) => {
    await page.goto("/dev/editor?kind=links");
    await clickIntoLink(page, editor(page).getByRole("link", { name: "Verification source review" }), false);
    await page.getByRole("toolbar", { name: "Link" }).getByRole("button", { name: "Edit link" }).click();
    const field = page.getByRole("textbox", { name: "Link address" });
    await expect(field).toHaveValue(review);
    await field.fill("https://example.com/checked");
    await field.press("Enter");
    await expect(page.getByTestId("fixture-markdown")).toContainText("[Verification source review](https://example.com/checked)");
  });
});

test.describe("on a touch screen", () => {
  test.skip(({ isMobile }) => !isMobile, "Only touch screens have the editing toolbar.");

  test("should open a link from the toolbar when the cursor is in the link", async ({ page, context }) => {
    await answerLinks(context);
    await page.goto("/dev/editor?kind=links");
    const toolbar = page.getByRole("toolbar", { name: "Format" });
    await expect(toolbar.getByRole("link", { name: /Open link/u })).toHaveCount(0);
    const open = await clickIntoLink(page, editor(page).getByRole("link", { name: "Verification source review" }), true);
    await expect(open).toHaveAttribute("href", review);
    await expect(open).toHaveAttribute("target", "_blank");
    await expectNoAxeViolations(toolbar);
    expect(await tabOpenedBy(context, () => open.click())).toBe(review);
  });
});
