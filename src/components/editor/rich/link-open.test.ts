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
  it("should keep a plain click for the cursor when no key is held", () => {
    expect(clickOpensLink({ metaKey: false, ctrlKey: false }, true)).toBe(false);
    expect(clickOpensLink({ metaKey: false, ctrlKey: false }, false)).toBe(false);
  });

  it("should open the link on ⌘-click but not on Ctrl+click when the system is Apple's", () => {
    expect(clickOpensLink({ metaKey: true, ctrlKey: false }, true)).toBe(true);
    // Ctrl+click is the secondary click on a Mac: it opens the context menu, never the link.
    expect(clickOpensLink({ metaKey: false, ctrlKey: true }, true)).toBe(false);
  });

  it("should open the link on Ctrl+click but not on the Windows key when the system is not Apple's", () => {
    expect(clickOpensLink({ metaKey: false, ctrlKey: true }, false)).toBe(true);
    expect(clickOpensLink({ metaKey: true, ctrlKey: false }, false)).toBe(false);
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
