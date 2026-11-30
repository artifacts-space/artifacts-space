import { describe, expect, it } from "vitest";

import { clickOpensLink, linkDisplay, openableLinkHref } from "./link-open";

describe("openableLinkHref", () => {
  it("should open web and mail links when the address passes the link policy", () => {
    expect(openableLinkHref("https://example.com/review")).toBe("https://example.com/review");
    expect(openableLinkHref("http://example.com")).toBe("http://example.com/");
    expect(openableLinkHref("mailto:team@example.com")).toBe("mailto:team@example.com");
  });

  it("should open this site's uploads when the link names one", () => {
    expect(openableLinkHref("/api/files/00000000-0000-4000-8000-0000000000a1")).toBe("/api/files/00000000-0000-4000-8000-0000000000a1");
  });

  it("should refuse scripts, data, relative paths, and anything not a string when a link carries them", () => {
    expect(openableLinkHref("javascript:alert(1)")).toBeNull();
    expect(openableLinkHref("java\tscript:alert(1)")).toBeNull();
    expect(openableLinkHref("data:text/html,<p>hi</p>")).toBeNull();
    expect(openableLinkHref("/app/settings")).toBeNull();
    expect(openableLinkHref("")).toBeNull();
    expect(openableLinkHref(null)).toBeNull();
    expect(openableLinkHref(42)).toBeNull();
  });
});

describe("clickOpensLink", () => {
  it("should keep a plain click for the cursor when the text can be edited", () => {
    expect(clickOpensLink({ metaKey: false, ctrlKey: false }, true)).toBe(false);
  });

  it("should open the link when ⌘ or Ctrl is held in an editable text", () => {
    expect(clickOpensLink({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    expect(clickOpensLink({ metaKey: false, ctrlKey: true }, true)).toBe(true);
  });

  it("should open the link on a plain click when the text cannot be edited", () => {
    expect(clickOpensLink({ metaKey: false, ctrlKey: false }, false)).toBe(true);
  });
});

describe("linkDisplay", () => {
  it("should drop the scheme and a trailing slash when it shows a web address", () => {
    expect(linkDisplay("https://example.com/")).toBe("example.com");
    expect(linkDisplay("http://example.com/issue/AGE-582")).toBe("example.com/issue/AGE-582");
  });

  it("should show the address alone when the link is a mail link", () => {
    expect(linkDisplay("mailto:team@example.com")).toBe("team@example.com");
  });

  it("should keep an upload's path as it is when the link names one", () => {
    expect(linkDisplay("/api/files/abc")).toBe("/api/files/abc");
  });
});
