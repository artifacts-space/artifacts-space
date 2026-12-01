import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./support/test";

import { expectNoAxeViolations } from "./support/a11y";
import { accountFor, accountsAtInbox, closeInviteDb, createGmailTestUser, createUnnamedTestUser, deleteGmailTestUsers, invitationLinkFacts, newestInvitationId, resetInvitationLinkLimit, resetInviterLimits, sessionCount, storedName, storedTeamRole } from "./support/invite-db";
import { addTestMember, cleanUp, createTestTeam, createTestUser, deleteReviewerAccounts, deleteTestTeams, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser, testUserEmail } from "./support/local-db";

/**
 * The link in a team invitation email, end to end against a local throwaway
 * database: the dev user invites from the Members list, the dev server keeps
 * the email's link (/api/dev/invitation-link), and the invited person opens
 * it in a browser of their own. One press of Join signs them in (creating
 * the account, confirming the address) and joins; a fetch of the link, or
 * opening the page without pressing Join, changes nothing; a used or
 * replaced link opens nothing; and someone signed in as another address
 * chooses before anything changes. An invitation to another Gmail spelling
 * of an account's inbox joins that account and makes no second one. Runs on
 * phone and desktop.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);
test.describe.configure({ mode: "serial" });

const seeded = { teamIds: [] as string[], userIds: [] as string[], createdEmails: [] as string[], gmailUserIds: [] as string[] };

test.beforeEach(async () => {
  await resetInvitationLinkLimit();
});

test.afterAll(async () => {
  await deleteGmailTestUsers(seeded.gmailUserIds);
  await closeInviteDb();
  await deleteReviewerAccounts(seeded.createdEmails);
  await deleteTestTeams(seeded.teamIds);
  await cleanUp([], seeded.userIds);
});

/** A team the dev user owns, with the name createTestTeam gives it. */
async function devTeam(page: Page) {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  const devId = await readyDevUser();
  await resetInviterLimits(devId);
  const team = await createTestTeam(devId, "owner");
  seeded.teamIds.push(team.id);
  return { devId, team, teamName: `Theme team ${team.id.slice(0, 4)}` };
}

/** An address no account has, removed with its account and personal team afterwards. */
function newAddress(label: string, teamId: string) {
  const email = `link-${label}-${teamId.slice(0, 8)}@example.com`;
  seeded.createdEmails.push(email);
  return email;
}

/** Invites `email` from the team's Members list, as the signed-in dev user. */
async function invite(page: Page, slug: string, email: string) {
  await page.goto(`/teams/${slug}`);
  await page.getByRole("button", { name: "Invite people" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite people" });
  await dialog.getByLabel("Email").fill(email);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByRole("list", { name: "Invitations sent" })).toContainText(`Sent to ${email}`);
  await dialog.getByRole("button", { name: "Done" }).click();
}

/** The link the invitation email carried, as a path with its fragment. Each link can be taken once. */
async function emailedLink(page: Page, email: string): Promise<string> {
  const response = await page.request.get(`/api/dev/invitation-link?email=${encodeURIComponent(email)}`);
  expect(response.status(), "the dev server kept the invitation email's link").toBe(200);
  const url = new URL(await response.text());
  expect(url.hash, "the secret rides in the fragment").toMatch(/^#key=[A-Za-z0-9_-]{43}$/);
  expect(url.search, "and never in the query, which servers log").toBe("");
  return `${url.pathname}${url.hash}`;
}

/** A browser of the invited person's own, signed out, with the project's device (a phone on the phone project). */
async function freshBrowser(browser: Browser, baseURL: string | undefined) {
  const device = test.info().project.use;
  const options = Object.fromEntries(Object.entries({ baseURL, viewport: device.viewport, userAgent: device.userAgent, isMobile: device.isMobile, hasTouch: device.hasTouch, deviceScaleFactor: device.deviceScaleFactor }).filter(([, value]) => value !== undefined));
  const context = await browser.newContext(options);
  return { context, page: await context.newPage() };
}

test("should create the account, confirm it, and join from one press on the emailed link, and only on that press", async ({ page, browser, baseURL }) => {
  const { team, teamName } = await devTeam(page);
  const email = newAddress("new", team.id);
  await invite(page, team.slug, email);
  const link = await emailedLink(page, email);
  const invitationId = await newestInvitationId(team.id, email);

  const invited = await freshBrowser(browser, baseURL);
  // A mail scanner fetches the link: the server never sees the secret, and nothing changes.
  const scanned = await invited.context.request.get(link);
  expect(scanned.status()).toBe(200);
  expect(await accountFor(email), "fetching the link made no account").toBeNull();
  expect(await invitationLinkFacts(invitationId)).toEqual({ status: "pending", hasLink: true, linkUsed: false });

  // Opening the page (as a scanner that runs scripts would) shows the invitation and still changes nothing.
  await invited.page.goto(link);
  await expect(invited.page.getByRole("heading", { name: `Join ${teamName}` })).toBeVisible();
  await expect(invited.page.getByText(`invited ${email} as member`)).toBeVisible();
  await expect(invited.page.getByText("Joining signs you in with this address. You need no password and no other email.")).toBeVisible();
  await expectNoAxeViolations(invited.page.locator("main"));
  // The secret leaves the address bar once read; a reload in the same tab still opens the invitation.
  await expect(invited.page).toHaveURL(new RegExp(`/invitations/${invitationId}$`));
  await invited.page.reload();
  await expect(invited.page.getByRole("heading", { name: `Join ${teamName}` })).toBeVisible();
  expect(await accountFor(email), "opening the page made no account").toBeNull();
  expect(await invitationLinkFacts(invitationId)).toEqual({ status: "pending", hasLink: true, linkUsed: false });

  await invited.page.getByRole("button", { name: "Join team" }).click();
  await invited.page.waitForURL(new RegExp(`/app\\?team=${team.slug}$`));
  // A new account takes the usual first step. An emailed link brings no name, so the field starts empty and must be filled.
  await expect(invited.page.getByRole("heading", { name: "Choose your username" })).toBeVisible();
  const nameField = invited.page.getByLabel("Your name");
  await expect(nameField, "no name is guessed from the address").toHaveValue("");
  await expectNoAxeViolations(invited.page.locator("main"));
  await invited.page.getByRole("button", { name: "Continue" }).click();
  await expect(invited.page.locator("main").getByRole("alert")).toHaveText("Enter your name.");
  await expect(nameField).toHaveAttribute("aria-invalid", "true");
  expect(await storedName((await accountFor(email))?.id ?? ""), "nothing is saved without a name").toBe("");
  await nameField.fill("  Pat   Example ");
  await invited.page.getByRole("button", { name: "Continue" }).click();
  // Then it lands in the team's workspace with its welcome card.
  await expect(invited.page.locator("[data-slot=team-welcome]").getByRole("heading", { name: `Welcome to ${teamName}` })).toBeVisible();

  const account = await accountFor(email);
  expect(account, "the account was made the normal way").toMatchObject({ emailVerified: true, hasPersonalTeam: true });
  expect(await storedName(account?.id ?? ""), "the name is saved trimmed, with its spaces collapsed").toBe("Pat Example");
  expect(await storedTeamRole(team.id, account?.id ?? "")).toBe("member");
  expect(await invitationLinkFacts(invitationId)).toEqual({ status: "accepted", hasLink: true, linkUsed: true });

  // The same link a second time, in another browser, opens nothing new.
  const again = await freshBrowser(browser, baseURL);
  await again.page.goto(link);
  await expect(again.page.getByRole("heading", { name: "This invitation was already used" })).toBeVisible();
  await expect(again.page.getByRole("button", { name: "Join team" })).toHaveCount(0);
  expect(await sessionCount(account?.id ?? ""), "only the first browser was signed in").toBe(1);
  await again.context.close();
  await invited.context.close();
});

test("should sign an existing account in and join in one press when signed out", async ({ page, browser, baseURL }) => {
  const { team, teamName } = await devTeam(page);
  const userId = await createTestUser();
  seeded.userIds.push(userId);
  const email = await testUserEmail(userId);
  await invite(page, team.slug, email);
  const link = await emailedLink(page, email);

  const invited = await freshBrowser(browser, baseURL);
  await invited.page.goto(link);
  await invited.page.getByRole("button", { name: "Join team" }).click();
  await invited.page.waitForURL(new RegExp(`/app\\?team=${team.slug}$`));

  expect(await accountFor(email), "no second account").toMatchObject({ id: userId, emailVerified: true });
  expect(await storedTeamRole(team.id, userId)).toBe("member");
  // This seeded account never chose a username, so it takes that step first, as on any sign-in.
  await invited.page.getByRole("button", { name: "Continue" }).click();
  await expect(invited.page.locator("[data-slot=team-welcome]").getByRole("heading", { name: `Welcome to ${teamName}` })).toBeVisible();
  await invited.context.close();
});

test("should make the earlier link stop working when the invitation is sent again", async ({ page, browser, baseURL }) => {
  const { team, teamName } = await devTeam(page);
  const email = newAddress("resent", team.id);
  await invite(page, team.slug, email);
  const earlier = await emailedLink(page, email);
  await page.getByRole("button", { name: `Actions for the invitation to ${email}` }).click();
  await page.getByRole("menuitem", { name: "Resend" }).click();
  await expect(page.getByText("Invitation sent again.")).toBeVisible();
  const newer = await emailedLink(page, email);

  const invited = await freshBrowser(browser, baseURL);
  await invited.page.goto(earlier);
  await expect(invited.page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
  await expect(invited.page.getByText(teamName), "a dead link names no team").toHaveCount(0);
  await expectNoAxeViolations(invited.page.locator("main"));
  await invited.page.goto(newer);
  await expect(invited.page.getByRole("heading", { name: `Join ${teamName}` })).toBeVisible();
  expect(await accountFor(email)).toBeNull();
  await invited.context.close();
});

test("should ask someone signed in as another address to choose, and switch only when they do", async ({ page, browser, baseURL }) => {
  const { devId, team, teamName } = await devTeam(page);
  const other = await createTestTeam(devId, "owner");
  seeded.teamIds.push(other.id);
  const first = newAddress("first", team.id);
  const second = newAddress("second", team.id);
  // The browser signs in as `first` through its own invitation to another team.
  await invite(page, other.slug, first);
  const firstLink = await emailedLink(page, first);
  await invite(page, team.slug, second);
  const secondLink = await emailedLink(page, second);
  const invitationId = await newestInvitationId(team.id, second);

  const browserOfFirst = await freshBrowser(browser, baseURL);
  const visitor = browserOfFirst.page;
  await visitor.goto(firstLink);
  await visitor.getByRole("button", { name: "Join team" }).click();
  await visitor.waitForURL(new RegExp(`/app\\?team=${other.slug}$`));
  await visitor.getByLabel("Your name").fill("First Person");
  await visitor.getByRole("button", { name: "Continue" }).click();
  await expect(visitor.locator("[data-slot=team-welcome]")).toBeVisible();

  await visitor.goto(secondLink);
  await expect(visitor.getByRole("heading", { name: `This invitation is for ${second}` })).toBeVisible();
  await expect(visitor.getByText(`You are signed in as ${first}.`)).toBeVisible();
  await expectNoAxeViolations(visitor.locator("main"));
  // Staying changes nothing: the same account, and the link still works.
  await visitor.getByRole("button", { name: `Stay as ${first}` }).click();
  await visitor.waitForURL(/\/app$/);
  expect(await invitationLinkFacts(invitationId)).toEqual({ status: "pending", hasLink: true, linkUsed: false });
  expect(await accountFor(second), "nobody signed in as the invited address").toBeNull();

  await visitor.goto(secondLink);
  await visitor.getByRole("button", { name: "Switch account and join" }).click();
  await visitor.waitForURL(new RegExp(`/app\\?team=${team.slug}$`));
  await visitor.getByLabel("Your name").fill("Second Person");
  await visitor.getByRole("button", { name: "Continue" }).click();
  await expect(visitor.locator("[data-slot=team-welcome]").getByRole("heading", { name: `Welcome to ${teamName}` })).toBeVisible();

  const firstAccount = await accountFor(first);
  const secondAccount = await accountFor(second);
  expect(await storedTeamRole(team.id, secondAccount?.id ?? "")).toBe("member");
  expect(await storedTeamRole(team.id, firstAccount?.id ?? ""), "the invitation never joined the other account").toBeNull();
  expect(await sessionCount(firstAccount?.id ?? ""), "the other account's session ended").toBe(0);
  await browserOfFirst.context.close();
});

test("should join the existing account when the invitation went to another Gmail spelling of its inbox, and make no second account", async ({ page, browser, baseURL }) => {
  const { team, teamName } = await devTeam(page);
  const kim = await createGmailTestUser();
  seeded.gmailUserIds.push(kim.id);
  // The same inbox, spelled another way: no dots, a + tag, and googlemail.com.
  const spelling = `${kim.local.replaceAll(".", "")}+team@googlemail.com`;
  await invite(page, team.slug, spelling);
  const link = await emailedLink(page, spelling);

  const invited = await freshBrowser(browser, baseURL);
  await invited.page.goto(link);
  await expect(invited.page.getByRole("heading", { name: `Join ${teamName}` })).toBeVisible();
  await invited.page.getByRole("button", { name: "Join team" }).click();
  await invited.page.waitForURL(new RegExp(`/app\\?team=${team.slug}$`));
  await invited.page.getByRole("button", { name: "Continue" }).click();
  await expect(invited.page.locator("[data-slot=team-welcome]").getByRole("heading", { name: `Welcome to ${teamName}` })).toBeVisible();

  expect(await accountsAtInbox(spelling), "one account for the inbox").toEqual([{ id: kim.id, email: kim.email }]);
  expect(await storedTeamRole(team.id, kim.id)).toBe("member");
  await invited.context.close();
});

test("should show the name a new member chose, and an older member with no name by their handle, never as Unnamed", async ({ page, browser, baseURL }) => {
  const { team } = await devTeam(page);
  const email = newAddress("named", team.id);
  await invite(page, team.slug, email);
  const invited = await freshBrowser(browser, baseURL);
  await invited.page.goto(await emailedLink(page, email));
  await invited.page.getByRole("button", { name: "Join team" }).click();
  await invited.page.waitForURL(new RegExp(`/app\\?team=${team.slug}$`));
  await invited.page.getByLabel("Your name").fill("Robin Example");
  await invited.page.getByRole("button", { name: "Continue" }).click();
  await expect(invited.page.locator("[data-slot=team-welcome]")).toBeVisible();
  await invited.context.close();

  // An account made before the first step asked for a name: no name, a chosen handle.
  const unnamed = await createUnnamedTestUser("member");
  seeded.createdEmails.push(unnamed.email);
  await addTestMember(team.id, unnamed.id, "member");

  await page.goto(`/teams/${team.slug}`);
  const named = page.locator('[data-member-row="person"]', { hasText: email });
  await expect(named).toContainText("Robin Example");
  const older = page.locator('[data-member-row="person"]', { hasText: unnamed.email });
  await expect(older, "the handle stands in for the missing name").toContainText(`@${unnamed.handle}`);
  expect((await older.innerText()).split(`@${unnamed.handle}`), "the handle is shown once").toHaveLength(2);
  await expect(page.getByText(/\bUnnamed\b/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Actions for @${unnamed.handle}` })).toBeVisible();
});
