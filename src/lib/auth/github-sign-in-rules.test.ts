import { describe, expect, it } from "vitest";

import { githubIdentityProblem, unverifiedGithubEmail } from "./github-sign-in-rules";

const github = (action: string, emailVerified: unknown) => ({
  user: { emailVerified },
  source: { method: "oauth", action, oauth: { providerId: "github" } },
});

describe("githubIdentityProblem", () => {
  it("should refuse a new account when GitHub has not verified the address", () => {
    expect(githubIdentityProblem(github("create-user", false))).toBe(unverifiedGithubEmail);
  });

  it("should refuse a new account when the verified flag is anything but true", () => {
    for (const value of [undefined, null, "true", 1, "yes"]) {
      expect(githubIdentityProblem(github("create-user", value)), String(value)).toBe(unverifiedGithubEmail);
    }
  });

  it("should allow a new account when GitHub verified the address", () => {
    expect(githubIdentityProblem(github("create-user", true))).toBeUndefined();
  });

  it("should leave sign-in and linking to Better Auth's own rules when the account already exists", () => {
    expect(githubIdentityProblem(github("sign-in", false))).toBeUndefined();
    expect(githubIdentityProblem(github("link-account", false))).toBeUndefined();
  });

  it("should ignore other providers and methods when they create an account", () => {
    expect(githubIdentityProblem({ user: { emailVerified: false }, source: { method: "oauth", action: "create-user", oauth: { providerId: "google" } } })).toBeUndefined();
    expect(githubIdentityProblem({ user: { emailVerified: false }, source: { method: "magic-link", action: "create-user" } })).toBeUndefined();
  });
});
