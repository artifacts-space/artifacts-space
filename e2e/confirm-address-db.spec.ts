import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";

import { clearSignInLinkLimits, closeConfirmAddressDb, countTokensNamed, deleteCodesForApps, deleteTokensNamed, grantsForApp } from "./support/confirm-address-db";
import { setEmailVerified } from "./support/invite-db";
import { cleanUp, deleteRegisteredOAuthClients, localDatabaseEnabled, localDatabaseSkipReason, readyDevUser } from "./support/local-db";

/**
 * An account whose address is not confirmed cannot add access
 * (confirmed-address-rules.ts), against a local throwaway database: an API
 * token on Connections, and an MCP app's approval. Each page says to confirm
 * the address and emails a sign-in link to it; once the address is
 * confirmed, the same steps work. Following the emailed link is stood in for
 * by the dev sign-in, which follows a sign-in link to the same address.
 */

test.skip(!localDatabaseEnabled(), localDatabaseSkipReason);
test.describe.configure({ mode: "serial" });

const devEmail = "dev@artifacts.space";
const clientName = "Confirm address test client";
const clients: string[] = [];
const tokenName = `confirm-address-${randomUUID().slice(0, 8)}`;
let devId = "";

test.afterAll(async () => {
  if (devId) {
    await setEmailVerified(devId, true);
    await deleteTokensNamed(devId, tokenName);
  }
  await deleteCodesForApps(clients);
  await deleteRegisteredOAuthClients(clients, clientName);
  await closeConfirmAddressDb();
  await cleanUp([], []);
});

/** Signs in as the dev user through a sign-in link, which confirms the address. */
async function signInAsDev(page: Page): Promise<string> {
  await page.goto("/api/dev/sign-in");
  await page.waitForURL(/\/app/);
  devId = await readyDevUser();
  return devId;
}

/** Asks for the confirmation link on the page's notice and checks where it went. */
async function sendConfirmationLink(page: Page) {
  await clearSignInLinkLimits();
  const notice = page.locator("[data-slot=confirm-address-notice]");
  await notice.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(notice.getByRole("status")).toHaveText(`We sent a sign-in link to ${devEmail}. Open it to confirm your email and come back here.`);
}

test("should refuse a new API token until the address is confirmed, then make it", async ({ page }) => {
  const userId = await signInAsDev(page);
  await setEmailVerified(userId, false);

  await page.goto("/app/connections");
  const notice = page.locator("[data-slot=confirm-address-notice]");
  await expect(notice.getByRole("heading", { name: "Confirm your email to add tokens and connect apps" })).toBeVisible();
  await expect(notice).toContainText(`This account has not confirmed ${devEmail} yet.`);
  await page.getByLabel("Token name").fill(tokenName);
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByText("Confirm your email address first. Open the sign-in link we email to it, then try again.")).toBeVisible();
  expect(await countTokensNamed(userId, tokenName)).toBe(0);
  await sendConfirmationLink(page);

  await signInAsDev(page);
  await page.goto("/app/connections");
  await expect(page.locator("[data-slot=confirm-address-notice]")).toHaveCount(0);
  await page.getByLabel("Token name").fill(tokenName);
  await page.getByRole("button", { name: "Create token" }).click();
  await expect(page.getByRole("dialog", { name: "Save your access token" })).toBeVisible();
  expect(await countTokensNamed(userId, tokenName)).toBe(1);
});

test("should ask an MCP app's person to confirm the address instead of approving, then approve once it is confirmed", async ({ page, request }) => {
  const redirectUri = "http://127.0.0.1:9/callback";
  const registered = await request.post("/api/auth/oauth2/register", {
    headers: { "x-forwarded-for": `198.18.${String(randomInt(0, 256))}.${String(randomInt(1, 255))}` },
    data: { client_name: clientName, redirect_uris: [redirectUri], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
  });
  expect(registered.status()).toBeLessThan(300);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  clients.push(clientId);
  const authorize = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url"),
    code_challenge_method: "S256",
    state: "confirm-state",
  });
  const userId = await signInAsDev(page);
  await setEmailVerified(userId, false);

  await page.goto(`/api/auth/oauth2/authorize?${authorize.toString()}`);
  await page.waitForURL(/\/oauth\/consent/);
  const notice = page.locator("[data-slot=confirm-address-notice]");
  await expect(notice.getByRole("heading", { name: "Confirm your email to connect an app" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  expect(await grantsForApp(userId, clientId)).toEqual({ consents: 0, codes: 0 });
  await sendConfirmationLink(page);

  await signInAsDev(page);
  const callback = page.waitForRequest((candidate) => candidate.url().startsWith(redirectUri));
  await page.route(`${redirectUri}**`, (route) => route.fulfill({ status: 200, body: "done" }));
  await page.goto(`/api/auth/oauth2/authorize?${authorize.toString()}`);
  await page.waitForURL(/\/oauth\/consent/);
  await expect(page.getByRole("heading", { name: `Connect ${clientName}` })).toBeVisible();
  // Approve is on the right of Deny, on one row.
  const approve = await page.getByRole("button", { name: "Approve" }).boundingBox();
  const deny = await page.getByRole("button", { name: "Deny" }).boundingBox();
  if (!approve || !deny) throw new Error("The consent buttons are not on screen.");
  expect(approve.x, "Approve starts where Deny ends").toBeGreaterThanOrEqual(deny.x + deny.width);
  expect(approve.y).toBe(deny.y);
  await page.getByRole("button", { name: "Approve" }).click();
  const returned = new URL((await callback).url());
  expect(returned.searchParams.get("state")).toBe("confirm-state");
  expect(returned.searchParams.get("code")).toBeTruthy();
});
