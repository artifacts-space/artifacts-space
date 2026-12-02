import { describe, expect, it } from "vitest";

import { isAppleUserAgent } from "./apple-platform";

describe("isAppleUserAgent", () => {
  it("should be true when the user agent is a Mac, iPhone, or iPad", () => {
    expect(isAppleUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(true);
    expect(isAppleUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe(true);
  });

  it("should be false when the user agent is Windows or Linux", () => {
    expect(isAppleUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
    expect(isAppleUserAgent("Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
  });
});
