import { defineConfig, devices } from "@playwright/test";

import { e2eDevServerDatabaseEnv, isLocalDatabaseUrl } from "./src/lib/db/database-url-rules";

/** Dev server port. Playwright starts its own dev server here; give each worktree a free one with PLAYWRIGHT_PORT. */
const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
/**
 * Production server port, for the `*.prod.spec.ts` checks that need real
 * production HTML (font preloads). Playwright builds and starts it, and stops
 * it afterwards. It never reuses a server already on the port, so a stray
 * server cannot stand in for this build.
 */
const prodPort = Number(process.env.PLAYWRIGHT_PROD_PORT ?? port + 1000);

const prodSpecs = /\.prod\.spec\.ts$/;

/**
 * Both e2e servers keep Google sign-in off, so Google values in the shell or
 * `.env.local` never show the button on the real sign-in pages. Next never
 * overwrites a variable that is already set, even to an empty string.
 */
const googleSignInOff = { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" };

/**
 * Both e2e servers run with no OpenAI domain-check token, so a token in the
 * shell or `.env.local` never makes /.well-known/openai-apps-challenge answer
 * 200 in a test that expects the 404 of an unconfigured site.
 */
const openAiChallengeOff = { OPENAI_APPS_CHALLENGE_TOKEN: "" };

/**
 * Both e2e servers run with Sendir not set up, so keys in the shell or
 * `.env.local` never send a real email to a test address (sign-in links,
 * invitations, notifications): the dev server prints each email to its log
 * instead, and keeps invitation links for /api/dev/invitation-link.
 */
const emailOff = { SENDIR_API_KEY: "", SENDIR_IDENTITY_ID: "" };

/**
 * The production checks run with no reachable database, as in CI. Better Auth
 * still needs a site URL, a secret, and a database URL to start, so it can
 * reject a forged session cookie (signed-in-redirect.prod.spec.ts). Nothing
 * listens on the placeholder database URL, so every query fails as it would
 * with no database. Only a database on this machine (for the E2E_LOCAL_DB
 * specs) replaces it; a shared or production one from the shell never does.
 * CI sets none of these.
 */
const productionTestEnv = {
  BETTER_AUTH_URL: `http://localhost:${String(prodPort)}`,
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123456789",
  // `<label>.localhost` reaches this server, as under next dev.
  PAGE_HOST: "localhost",
  DATABASE_URL: isLocalDatabaseUrl(process.env.DATABASE_URL) ? process.env.DATABASE_URL : "postgres://e2e@127.0.0.1:9/none",
  ...googleSignInOff,
  ...openAiChallengeOff,
  ...emailOff,
};

export default defineConfig({
  testDir: "./e2e",
  // Only specs: e2e/support holds Vitest unit tests (`*.test.ts`) for the shared fixture's rules.
  testMatch: "**/*.spec.ts",
  outputDir: "./test-results",
  timeout: 120_000,
  workers: 1,
  // In CI a failed test runs once more. A shard takes 5 to 14 minutes, and about one run in ten failed on a
  // timing miss that passed when run again (issue 257). A test that passes on its retry is reported as flaky,
  // so it stays visible: fix it, do not get used to it. Locally a test fails the first time, so a miss is seen.
  retries: process.env.CI ? 1 : 0,
  // In CI, a test that passed only on its retry is also listed in the job's summary (flaky-summary-reporter.ts).
  reporter: process.env.CI ? [["list"], ["./e2e/support/flaky-summary-reporter.ts"]] : [["list"]],
  use: {
    baseURL: `http://localhost:${String(port)}`,
    // A trace of the second attempt only, so a flaky test leaves something to read (CI uploads test-results/).
    trace: "on-first-retry",
  },
  projects: [
    { name: "phone", testIgnore: prodSpecs, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "desktop", testIgnore: prodSpecs, use: { browserName: "chromium", viewport: { width: 1440, height: 900 } } },
    {
      name: "production",
      testMatch: prodSpecs,
      use: { browserName: "chromium", viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${String(prodPort)}` },
    },
  ],
  webServer: [
    {
      command: `pnpm exec next dev -p ${String(port)}`,
      url: `http://localhost:${String(port)}/dev/components`,
      // Never a server started elsewhere: it could have read the shared database from .env.local.
      reuseExistingServer: false,
      timeout: 120_000,
      // Both database URLs are always set, so next dev never fills them from .env.local:
      // empty for the fixture pages, or the local test database with E2E_LOCAL_DB=1.
      // Google sign-in, the OpenAI domain-check token, and sending email are pinned off too.
      // A secret of its own unless the shell has one, so the page files fixture can make a token with no .env.local (CI has none).
      // The site's origin is this server's own, whatever the shell or .env.local says: dev sign-in follows a link built
      // from it, and with PLAYWRIGHT_PORT set the default (port 3000) sent the browser to another project's server.
      env: {
        ...e2eDevServerDatabaseEnv(process.env),
        ...googleSignInOff,
        ...openAiChallengeOff,
        ...emailOff,
        BETTER_AUTH_URL: `http://localhost:${String(port)}`,
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? productionTestEnv.BETTER_AUTH_SECRET,
      },
    },
    {
      // `next build` writes .next/ and `next dev` writes .next/dev/, so both can run at once.
      command: `pnpm exec next build && pnpm exec next start -p ${String(prodPort)}`,
      url: `http://localhost:${String(prodPort)}/preview`,
      reuseExistingServer: false,
      timeout: 600_000,
      env: productionTestEnv,
    },
  ],
});
