import { createHash } from "node:crypto";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { confirmedAddressGuard } from "./confirmed-address";
import { oauthPlugins } from "./oauth-plugins";

/*
 * The MCP apps' OAuth flow for an account whose address is not confirmed,
 * through a real Better Auth instance with the app's OAuth server and the
 * guard (confirmed-address.ts), in memory. Such an account gets no code, no
 * approval, and no app of its own; the same steps work once the address is
 * confirmed. A wrongly issued code, consent, or client fails these tests.
 */

const origin = "https://artifacts.space";
const clientId = "test-mcp-client";
const redirectUri = "http://127.0.0.1:33418/callback";
const sentLinks: string[] = [];

type Row = Record<string, unknown> & { id: string };
type Tables = Record<string, Row[]>;

function emptyTables(): Tables {
  const models = ["user", "session", "account", "verification", "oauthClient", "oauthResource", "oauthClientResource", "oauthRefreshToken", "oauthAccessToken", "oauthConsent", "oauthClientAssertion"];
  return Object.fromEntries(models.map((model) => [model, []]));
}

function createOAuthAuth(tables: Tables) {
  const find = (userId: string) => {
    const row = (tables.user ?? []).find((candidate) => candidate.id === userId);
    return Promise.resolve(row ? { emailVerified: row.emailVerified === true } : null);
  };
  return betterAuth({
    baseURL: origin,
    secret: "confirmed-address-oauth-test-secret-0123456789",
    database: memoryAdapter(tables),
    plugins: [
      magicLink({ sendMagicLink: ({ url }) => { sentLinks.push(url); return Promise.resolve(); } }),
      confirmedAddressGuard(find),
      ...oauthPlugins(),
    ],
    advanced: { disableOriginCheck: false },
  });
}

type OAuthAuth = ReturnType<typeof createOAuthAuth>;

const cookiesOf = (response: Response) => response.headers.getSetCookie().map((value) => value.split(";")[0] ?? "").join("; ");

function post(auth: OAuthAuth, path: string, body: Record<string, unknown>, cookie: string) {
  return auth.handler(new Request(`${origin}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }));
}

/** An authorization request as an MCP client sends it from the person's browser. */
function authorizeUrl() {
  const challenge = createHash("sha256").update("verifier-0123456789-0123456789-0123456789").digest("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri, scope: "artifacts:read", state: "state-1", code_challenge: challenge, code_challenge_method: "S256", resource: `${origin}/api/mcp` });
  return `${origin}/api/auth/oauth2/authorize?${query.toString()}`;
}

describe("the OAuth flow for an unconfirmed address", () => {
  let tables: Tables;
  let auth: OAuthAuth;
  let cookie: string;
  let userId: string;

  beforeAll(() => {
    vi.stubEnv("BETTER_AUTH_URL", origin);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  const setConfirmed = (confirmed: boolean) => {
    for (const row of tables.user ?? []) row.emailVerified = confirmed;
  };
  const codes = () => (tables.verification ?? []).filter((row) => String(row.value).includes("authorization_code"));

  beforeEach(async () => {
    tables = emptyTables();
    auth = createOAuthAuth(tables);
    const now = new Date();
    tables.oauthClient?.push({ id: "client-row", clientId, name: "Test app", redirectUris: [redirectUri], tokenEndpointAuthMethod: "none", grantTypes: ["authorization_code", "refresh_token"], responseTypes: ["code"], public: true, disabled: false, createdAt: now, updatedAt: now });
    await post(auth, "/sign-in/magic-link", { email: "sam@example.com", callbackURL: `${origin}/app` }, "");
    const link = sentLinks.at(-1) ?? "";
    cookie = cookiesOf(await auth.handler(new Request(link)));
    userId = String(tables.user?.[0]?.id);
    setConfirmed(false);
  });

  /** Follows an authorization request with the session; returns where the browser is sent. */
  async function authorize() {
    const response = await auth.handler(new Request(authorizeUrl(), { headers: { cookie } }));
    return new URL(response.headers.get("location") ?? "", origin);
  }

  /** The consent page's signed query, as the OAuth server hands it to a confirmed account. */
  async function signedConsentQuery() {
    setConfirmed(true);
    const location = await authorize();
    setConfirmed(false);
    return location.search.slice(1);
  }

  it("should send the browser to the consent page without a code or a signed request when the address is not confirmed", async () => {
    const location = await authorize();

    expect(location.pathname).toBe("/oauth/consent");
    expect(location.searchParams.get("client_id")).toBe(clientId);
    expect(location.searchParams.has("sig")).toBe(false);
    expect(codes()).toEqual([]);
  });

  it("should issue no code from an earlier approval when the address is not confirmed", async () => {
    // Approved while confirmed (as an account made before the gate could be), so the next request would skip the page.
    const query = await signedConsentQuery();
    setConfirmed(true);
    await post(auth, "/oauth2/consent", { accept: true, scope: "artifacts:read", oauth_query: query }, cookie);
    setConfirmed(false);
    const issued = codes().length;

    const location = await authorize();

    expect(location.pathname).toBe("/oauth/consent");
    expect(location.searchParams.has("code")).toBe(false);
    expect(codes()).toHaveLength(issued);
  });

  it("should ask a confirmed account for its approval with a signed request", async () => {
    setConfirmed(true);

    const location = await authorize();

    expect(location.pathname).toBe("/oauth/consent");
    expect(location.searchParams.has("sig")).toBe(true);
  });

  it("should refuse an approval and record none when the address is not confirmed", async () => {
    const query = await signedConsentQuery();

    const response = await post(auth, "/oauth2/consent", { accept: true, scope: "artifacts:read", oauth_query: query }, cookie);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "EMAIL_NOT_CONFIRMED" });
    expect(tables.oauthConsent).toEqual([]);
    expect(codes()).toEqual([]);
  });

  it("should record the approval and issue a code when the address is confirmed", async () => {
    const query = await signedConsentQuery();
    setConfirmed(true);

    const response = await post(auth, "/oauth2/consent", { accept: true, scope: "artifacts:read", oauth_query: query }, cookie);

    expect(response.status).toBe(200);
    expect(tables.oauthConsent).toHaveLength(1);
    expect(codes()).toHaveLength(1);
  });

  it("should refuse the other grant routes when the address is not confirmed", async () => {
    for (const path of ["/oauth2/continue", "/oauth2/update-consent", "/oauth2/create-client"]) {
      const response = await post(auth, path, { redirect_uris: [redirectUri], client_name: "Mine", oauth_query: "", update: { scopes: ["artifacts:read"] } }, cookie);
      expect(response.status, path).toBe(403);
      expect(await response.json(), path).toMatchObject({ code: "EMAIL_NOT_CONFIRMED" });
    }
    expect(tables.oauthClient?.filter((row) => row.userId === userId)).toEqual([]);
  });

  it("should refuse an app registered with the account's session and keep it ownerless without one, when the address is not confirmed", async () => {
    const registration = { redirect_uris: [redirectUri], client_name: "Registered", token_endpoint_auth_method: "none" };

    const withSession = await post(auth, "/oauth2/register", registration, cookie);
    const withoutSession = await post(auth, "/oauth2/register", registration, "");

    expect(withSession.status).toBe(403);
    expect(withoutSession.status).toBe(201);
    expect(tables.oauthClient?.filter((row) => row.userId === userId)).toEqual([]);
  });

  it("should let a confirmed account own an app it creates", async () => {
    setConfirmed(true);

    const response = await post(auth, "/oauth2/create-client", { redirect_uris: ["https://mine.example/callback"], client_name: "Mine" }, cookie);

    expect(response.status).toBe(201);
    expect(tables.oauthClient?.filter((row) => row.userId === userId)).toHaveLength(1);
  });
});
