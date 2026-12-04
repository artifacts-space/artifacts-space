import { describe, expect, it } from "vitest";

import { pageFilesKeyOf } from "./files-key";

describe("pageFilesKeyOf", () => {
  it("should be undefined when the artifact has no page files", () => {
    expect(pageFilesKeyOf([{ id: "a", replacedAt: null }])).toBeUndefined();
  });

  it("should name each page file's id, path, and last replace when there are some", () => {
    const files = [{ id: "a", pagePath: "css/site.css", replacedAt: "2026-11-24T00:00:00.000Z" }, { id: "b", replacedAt: null }, { id: "c", pagePath: "js/app.js", replacedAt: null }];
    expect(pageFilesKeyOf(files)).toBe("a:css/site.css:2026-11-24T00:00:00.000Z|c:js/app.js:");
  });

  it("should be the same text when the same files are listed in another order", () => {
    const css = { id: "a", pagePath: "css/site.css", replacedAt: null };
    const script = { id: "c", pagePath: "js/app.js", replacedAt: "2026-11-24T00:00:00.000Z" };
    expect(pageFilesKeyOf([script, css])).toBe(pageFilesKeyOf([css, script]));
  });

  it("should change when a page file is replaced", () => {
    const css = { id: "a", pagePath: "css/site.css", replacedAt: null };
    expect(pageFilesKeyOf([{ ...css, replacedAt: "2026-11-24T00:00:00.000Z" }])).not.toBe(pageFilesKeyOf([css]));
  });
});
