import { describe, expect, it } from "vitest";

import { authorizationRetryPath, mayCreateAccess, oauthRouteNeedsConfirmedAddress } from "./confirmed-address-rules";

describe("mayCreateAccess", () => {
  it("should allow only an account whose address is confirmed", () => {
    expect(mayCreateAccess({ emailVerified: true })).toBe(true);
  });

  it("should refuse when the address is not confirmed or the account is missing", () => {
    expect(mayCreateAccess({ emailVerified: false })).toBe(false);
    expect(mayCreateAccess(null)).toBe(false);
  });
});

describe("oauthRouteNeedsConfirmedAddress", () => {
  it("should cover every OAuth route that makes a grant for the signed-in person", () => {
    for (const path of ["/oauth2/authorize", "/oauth2/continue", "/oauth2/consent", "/oauth2/update-consent", "/oauth2/create-client", "/oauth2/register"]) {
      expect(oauthRouteNeedsConfirmedAddress(path), path).toBe(true);
    }
  });

  it("should leave the token, revocation, and reading routes open when an app uses what it already holds", () => {
    for (const path of ["/oauth2/token", "/oauth2/revoke", "/oauth2/introspect", "/oauth2/userinfo", "/oauth2/get-consents", "/oauth2/delete-consent"]) {
      expect(oauthRouteNeedsConfirmedAddress(path), path).toBe(false);
    }
  });
});

describe("authorizationRetryPath", () => {
  it("should start the same authorization again without the signature when the consent page was signed", () => {
    const path = authorizationRetryPath("client_id=app&scope=artifacts%3Aread&state=s1&exp=123&ba_iat=1&ba_param=ba_iat&ba_param=client_id&sig=abc");

    expect(path).toBe("/api/auth/oauth2/authorize?client_id=app&scope=artifacts%3Aread&state=s1");
  });

  it("should keep an unsigned request as it came when the guard sent it", () => {
    expect(authorizationRetryPath("client_id=app&state=s1")).toBe("/api/auth/oauth2/authorize?client_id=app&state=s1");
  });
});
