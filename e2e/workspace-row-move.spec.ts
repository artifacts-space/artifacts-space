import type { Page } from "@playwright/test";

import { expectNoAxeViolations } from "./support/a11y";
import { expect, test } from "./support/test";

/*
 * "Move to team" in a sidebar row's menu moves an artifact between Personal
 * and the viewer's shared teams without opening its Share dialog. It saves
 * through the Share dialog's action, so the same rule decides and the same
 * toast follows. On /dev/workspace?scopes=1 (the real workspace, fixture
 * artifacts, no database): Design shares at once, Customer research needs
 * an approval, and Note 6 is already Design's.
 */

const NOTE_2 = "fixtureworkspacenote01";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Workspace" });
const allCount = (page: Page) => page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: /^All artifacts/ });
/** The list's row for an artifact, by its exact title. */
const row = (page: Page, title: string) => sidebar(page).locator("li").filter({ has: page.locator("[data-slot=artifact-title]").getByText(title, { exact: true }) });
const toastWith = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const editor = (page: Page, title: string) => page.getByRole("region", { name: `Edit ${title}` });
const rowMenu = (page: Page) => page.locator("[data-slot=dropdown-menu-content]").filter({ has: page.getByRole("menuitem", { name: "No project" }) });
const placesMenu = (page: Page) => page.locator("[data-slot=dropdown-menu-sub-content]");
const moveToTeam = (page: Page) => rowMenu(page).getByRole("menuitem", { name: /^Move to team/ });

/** Opens the row's menu. Retried: on a phone the link scrolls the editor into view after load, which can swallow the first press. */
async function openRowMenu(page: Page, title: string) {
  await expect(async () => {
    await row(page, title).getByRole("button", { name: "Options", exact: true }).click();
    await expect(rowMenu(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** Opens the row's menu, then "Move to team". Retried for the same reason as the row's menu: a press while the page scrolls can miss. */
async function openPlaces(page: Page, title: string) {
  await openRowMenu(page, title);
  await expect(async () => {
    if ((await moveToTeam(page).getAttribute("aria-expanded")) !== "true") await moveToTeam(page).click();
    await expect(placesMenu(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** Opens Personal with Note 2 open, where the viewer is also in shared teams. */
async function openNote2(page: Page) {
  await page.goto(`/dev/workspace?scopes=1&artifact=${NOTE_2}`);
  await expect(editor(page, "Note 2")).toBeVisible();
  // 40 fixture artifacts, less Note 6, whose home is Design.
  await expect(allCount(page)).toContainText("39");
}

test("should move an artifact to a team from its row's menu, say where it went, and open it there", async ({ page }) => {
  await openNote2(page);
  await openPlaces(page, "Note 2");
  // Personal is where it lives now; the team that needs an approval says so before anything is sent.
  await expect(moveToTeam(page)).toHaveAccessibleName("Move to team, now in Personal");
  await expect(placesMenu(page).getByRole("menuitem", { name: /^Personal/ })).toBeDisabled();
  await expect(placesMenu(page).getByRole("menuitem", { name: /^Customer research/ })).toContainText("Needs approval first");
  await expect(placesMenu(page).getByRole("menuitem", { name: /^Design/ })).not.toContainText("Needs approval");
  await placesMenu(page).getByRole("menuitem", { name: /^Design/ }).click();

  const toast = toastWith(page, "Moved “Note 2” to Design.");
  await expect(toast).toBeVisible();
  // Note 2's comments were its author's alone; in Design, "team" means the team, and the toast says so.
  await expect(toast).toContainText("People in Design can read and write its comments now.");
  await expect(toast.getByRole("button", { name: "Open in Design" })).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(row(page, "Note 2"), "it leaves Personal at once").toHaveCount(0);
  await expect(allCount(page)).toContainText("38");
  await expect(editor(page, "Note 2")).toHaveCount(0);

  await toast.getByRole("button", { name: "Open in Design" }).click();
  await expect(page).toHaveURL(new RegExp(`/dev/workspace\\?team=fixture-shared-0&artifact=${NOTE_2}$`));
  await expect(editor(page, "Note 2")).toBeVisible();
  await expect(row(page, "Note 2").getByRole("button").first()).toHaveAttribute("aria-current", "true");
});

test("should move an artifact back to Personal from its row's menu in a team's workspace", async ({ page }) => {
  // Note 6 is the viewer's own, shared with Design.
  await page.goto("/dev/workspace?scopes=1&team=fixture-shared-0");
  await expect(row(page, "Note 6")).toHaveCount(1);
  await openPlaces(page, "Note 6");
  await expect(moveToTeam(page)).toHaveAccessibleName("Move to team, now in Design");
  await expect(placesMenu(page).getByRole("menuitem", { name: /^Design/ })).toBeDisabled();
  await placesMenu(page).getByRole("menuitem", { name: /^Personal/ }).click();

  const back = toastWith(page, "Moved “Note 6” back to Personal.");
  await expect(back).toBeVisible();
  await expect(back, "its comments are off before and after, so nothing more is said").not.toContainText("comment");
  await expect(row(page, "Note 6"), "it leaves the team's list at once").toHaveCount(0);
  await back.getByRole("button", { name: "Open in Personal" }).click();
  await expect(page).toHaveURL(/\/dev\/workspace\?artifact=fixtureworkspacenote05$/);
  await expect(editor(page, "Note 6")).toBeVisible();
  await expect(row(page, "Note 6")).toHaveCount(1);
  await expect(allCount(page)).toContainText("40");
  await expect(editor(page, "Note 6").getByRole("button", { name: "Share settings" })).toHaveAttribute("title", "Who can read it: Private");
});

test("should bring the artifact back when Undo is pressed after a move from the row's menu", async ({ page }) => {
  await openNote2(page);
  await openPlaces(page, "Note 2");
  await placesMenu(page).getByRole("menuitem", { name: /^Design/ }).click();
  const toast = toastWith(page, "Moved “Note 2” to Design.");
  await expect(row(page, "Note 2")).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();

  await expect(toastWith(page, "“Note 2” is back in your personal artifacts.")).toBeVisible();
  await expect(row(page, "Note 2")).toHaveCount(1);
  await expect(allCount(page)).toContainText("39");
  await expect(editor(page, "Note 2").getByRole("button", { name: "Share settings" })).toHaveAttribute("title", "Who can read it: Private");
});

test("should only ask, move nothing, and show the open artifact as pending when the team's sharing needs an approval", async ({ page }) => {
  await openNote2(page);
  await openPlaces(page, "Note 2");
  await placesMenu(page).getByRole("menuitem", { name: /^Customer research/ }).click();

  await expect(toastWith(page, "Request sent. An owner or admin will review it.")).toBeVisible();
  await expect(page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.locator("[data-sonner-toast]").getByRole("button", { name: /^Open in/ })).toHaveCount(0);
  await expect(row(page, "Note 2")).toHaveCount(1);
  await expect(row(page, "Note 2")).toContainText("Waiting for approval");
  await expect(allCount(page)).toContainText("39");
  // The open pane takes the answer too: its Share button says a change waits.
  await expect(editor(page, "Note 2").getByRole("button", { name: /Share settings$/ })).toHaveAccessibleName("Pending. Share settings");
});

test("should move an artifact from its row's menu with the keyboard only", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones have no keyboard; the tap path is the first test.");
  await page.goto("/dev/workspace?scopes=1");
  await expect(allCount(page)).toContainText("39");
  const trigger = row(page, "Note 3").getByRole("button", { name: "Options", exact: true });
  await expect(trigger).toHaveAccessibleDescription("Note 3");
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(rowMenu(page)).toBeVisible();
  await moveToTeam(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(placesMenu(page)).toBeVisible();
  await placesMenu(page).getByRole("menuitem", { name: /^Design/ }).focus();
  await page.keyboard.press("Enter");
  await expect(toastWith(page, "Moved “Note 3” to Design.")).toBeVisible();
  await expect(row(page, "Note 3")).toHaveCount(0);
});

test("should offer no move to a team on a teammate's artifact, nor where the viewer is in no shared team", async ({ page }) => {
  // A teammate's page that a link opened: the viewer may read it, never change who reads it.
  await page.goto("/dev/workspace?scopes=1&artifact=fixtureteammatenotags1");
  await expect(row(page, "Teammate's plan")).toHaveCount(1);
  await openRowMenu(page, "Teammate's plan");
  await expect(rowMenu(page).getByRole("menuitem", { name: "No project" })).toBeVisible();
  await expect(moveToTeam(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Only a personal team: there is nowhere to move it.
  await page.goto("/dev/workspace");
  await openRowMenu(page, "Note 3");
  await expect(rowMenu(page).getByRole("menuitem", { name: "No project" })).toBeVisible();
  await expect(moveToTeam(page)).toHaveCount(0);
});

test.describe("accessibility", () => {
  test("should pass axe with the row's menu closed, open, and with Move to team open", async ({ page }) => {
    await openNote2(page);
    // Scanned once the page answers a press: a scan marks the row, and a mark made before hydration reads as a mismatch.
    await openRowMenu(page, "Note 3");
    await page.keyboard.press("Escape");
    await expect(rowMenu(page)).toBeHidden();
    await expectNoAxeViolations(row(page, "Note 3"));

    await openRowMenu(page, "Note 3");
    await expectNoAxeViolations(rowMenu(page));

    await moveToTeam(page).click();
    await expect(placesMenu(page).getByRole("menuitem", { name: /^Design/ })).toBeVisible();
    await expectNoAxeViolations(rowMenu(page).or(placesMenu(page)));
  });

  test("should give Move to team a menu tree with the current workspace checked", async ({ page, isMobile }) => {
    test.skip(isMobile, "The tree is the same on a phone.");
    await openNote2(page);
    await openPlaces(page, "Note 3");
    // The places menu sits inside the row's menu in the tree, named by its trigger.
    await expect(rowMenu(page)).toMatchAriaSnapshot(`
      - menu "Options":
        - menuitem "Copy link"
        - separator
        - group "Move to project":
          - menuitem "Design"
          - menuitem "Research"
        - separator
        - menuitem "No project" [disabled]
        - separator
        - menuitem "Move to team, now in Personal" [expanded]
        - group:
          - menu "Move to team, now in Personal":
            - menuitem "Personal Current workspace" [disabled]:
              - img "Current workspace"
            - menuitem "Design"
            - menuitem "Platform engineering"
            - menuitem "Customer research Needs approval first"
    `);
  });
});
