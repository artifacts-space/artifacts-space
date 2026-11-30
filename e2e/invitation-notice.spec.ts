import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";

import { expectNoAxeViolations } from "./support/a11y";

/*
 * The team invitations a signed-in person finds on the workspace without
 * opening the email, and what the inviter sees when an invitation's email
 * did not go out, on the fixture pages (/dev/workspace?invited=… and
 * /dev/team) with no database, on a phone and a desktop viewport. The join
 * and decline themselves run against a database in invite-flow-db.spec.ts.
 */

const notice = (page: Page) => page.locator("[data-slot=invitation-notice]");

async function openWorkspace(page: Page, invited: "open" | "verify") {
  await page.goto(`/dev/workspace?invited=${invited}`);
  await expect(page.getByRole("region", { name: "Content" })).toBeVisible();
  await expect(notice(page)).toBeVisible();
}

async function pageOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test("should list each waiting invitation with its team, inviter, and role, and Join and Decline for each", async ({ page }) => {
  await openWorkspace(page, "open");
  await expect(notice(page).getByRole("heading", { level: 2, name: "2 teams invited you" })).toBeVisible();
  await expect(notice(page)).toContainText("Dana Reyes invited you as member. Join to edit the team's artifacts with them.");
  await expect(notice(page)).toContainText("Sam Lee invited you as admin.");
  for (const team of ["Caresola Clinic Operations", "Northwind"]) {
    const group = notice(page).getByRole("group", { name: `Invitation to ${team}` });
    await expect(group.getByRole("button", { name: "Join team" }), team).toBeVisible();
    await expect(group.getByRole("button", { name: "Decline" }), team).toBeVisible();
  }
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

test("should pass axe on the invitation notice", async ({ page }) => {
  await openWorkspace(page, "open");
  await expectNoAxeViolations(notice(page));
  await expect(notice(page)).toMatchAriaSnapshot(`
    - region "2 teams invited you":
      - heading "2 teams invited you" [level=2]
      - list:
        - listitem:
          - paragraph: Caresola Clinic Operations
          - paragraph: /Dana Reyes invited you as member/
          - group "Invitation to Caresola Clinic Operations":
            - button "Join team"
            - button "Decline"
        - listitem:
          - paragraph: Northwind
          - paragraph: /Sam Lee invited you as admin/
          - group "Invitation to Northwind":
            - button "Join team"
            - button "Decline"
  `);
});

test("should ask an unconfirmed address to confirm it and name no team", async ({ page }) => {
  await openWorkspace(page, "verify");
  await expect(notice(page).getByRole("heading", { level: 2, name: "Confirm your email to see your invitation" })).toBeVisible();
  await expect(notice(page)).toContainText("A team invited fixture@example.com. Sign in with an emailed link to that address to confirm it, and you come back here to join.");
  await expect(notice(page).getByRole("button", { name: "Sign in with an email link" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Join team" })).toHaveCount(0);
  await expect(page.getByText(/Caresola|Dana Reyes/)).toHaveCount(0);
  await expectNoAxeViolations(notice(page));
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

test("should list the first three invitations on the workspace and link to the teams page for the rest", async ({ page }) => {
  await page.goto("/dev/workspace?invited=many");
  await expect(notice(page).getByRole("heading", { level: 2, name: "5 teams invited you" })).toBeVisible();
  await expect(notice(page).getByRole("listitem")).toHaveCount(3);
  await expect(notice(page).getByRole("group", { name: "Invitation to Delta" })).toHaveCount(0);
  await expect(notice(page).getByRole("link", { name: "See 2 more invitations" })).toHaveAttribute("href", "/teams");
  await expectNoAxeViolations(notice(page));
});

test("should show no notice when no invitation waits", async ({ page }) => {
  await page.goto("/dev/workspace");
  await expect(page.getByRole("region", { name: "Content" })).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("should tell the inviter an invitation's email did not go out, and offer to resend it or copy its link", async ({ page }) => {
  await page.goto("/dev/team");
  const row = page.getByRole("table", { name: "Members" }).locator("[data-member-row=invitation][data-undelivered=true]");
  await expect(row).toContainText("not.sent@example.com");
  await expect(row).toContainText("Email not sent");
  await page.getByRole("button", { name: "Actions for the invitation to not.sent@example.com" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Resend" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Copy invitation link" })).toBeVisible();
  await expectNoAxeViolations(menu);
});
