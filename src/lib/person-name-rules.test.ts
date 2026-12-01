import { describe, expect, it } from "vitest";

import { PERSON_NAME_MAX_LENGTH, normalizePersonName, personDetail, personLabel, personNameSchema } from "./person-name-rules";

describe("normalizePersonName", () => {
  it("should trim and collapse spaces, tabs, and line breaks into single spaces", () => {
    expect(normalizePersonName("  Ada \t\n  Lovelace  ")).toBe("Ada Lovelace");
  });

  it("should drop zero-width and direction-override characters", () => {
    expect(normalizePersonName("Ad​a‮ Lovelace")).toBe("Ada Lovelace");
  });

  it("should return an empty string when only invisible characters are left", () => {
    expect(normalizePersonName(" ​‍ ")).toBe("");
  });
});

describe("personNameSchema", () => {
  it("should accept a name and return it normalized", () => {
    expect(personNameSchema.parse("  Charles   Howard ")).toBe("Charles Howard");
  });

  it("should keep markup as plain text, never interpret it", () => {
    expect(personNameSchema.parse("<b>Ada</b>")).toBe("<b>Ada</b>");
  });

  it("should refuse an empty name and a name that is only spaces", () => {
    expect(personNameSchema.safeParse("").success).toBe(false);
    expect(personNameSchema.safeParse("   ").success).toBe(false);
  });

  it("should accept a name of exactly the maximum length and refuse one character more", () => {
    expect(personNameSchema.safeParse("a".repeat(PERSON_NAME_MAX_LENGTH)).success).toBe(true);
    expect(personNameSchema.safeParse("a".repeat(PERSON_NAME_MAX_LENGTH + 1)).success).toBe(false);
  });

  it("should refuse a huge string without needing to normalize it", () => {
    expect(personNameSchema.safeParse(" ".repeat(10_000)).success).toBe(false);
  });

  it("should say what to do when the name is empty and when it is too long", () => {
    const empty = personNameSchema.safeParse("");
    const long = personNameSchema.safeParse("a".repeat(PERSON_NAME_MAX_LENGTH + 1));
    expect(empty.error?.issues[0]?.message).toBe("Enter your name.");
    expect(long.error?.issues[0]?.message).toBe("Use 80 characters or fewer for your name.");
  });
});

describe("personLabel", () => {
  it("should prefer the name over the handle and the address", () => {
    expect(personLabel({ name: "Ada Lovelace", username: "ada", email: "ada@example.com" })).toBe("Ada Lovelace");
  });

  it("should fall back to the handle when the name is empty", () => {
    expect(personLabel({ name: "", username: "chazzhoward", email: "chazz@example.com" })).toBe("@chazzhoward");
  });

  it("should fall back to the handle when the name is only whitespace", () => {
    expect(personLabel({ name: "  ​ ", username: "ada" })).toBe("@ada");
  });

  it("should use the part of the address before @ only when the caller passes an address and there is no handle", () => {
    expect(personLabel({ name: "", username: null, email: "ada.l@example.com" })).toBe("ada.l");
  });

  it("should never use the address when the caller did not pass one", () => {
    expect(personLabel({ name: "", username: null })).toBeNull();
  });

  it("should prefer the handle to the address", () => {
    expect(personLabel({ name: null, username: "ada", email: "other@example.com" })).toBe("@ada");
  });

  it("should return null when nothing is known", () => {
    expect(personLabel({})).toBeNull();
    expect(personLabel({ email: "" })).toBeNull();
  });
});

describe("personDetail", () => {
  it("should list the handle and the address under a name", () => {
    expect(personDetail({ name: "Ada", username: "ada", email: "ada@example.com" })).toBe("@ada · ada@example.com");
  });

  it("should not repeat the handle when the label already is the handle", () => {
    expect(personDetail({ name: "", username: "ada", email: "ada@example.com" })).toBe("ada@example.com");
  });

  it("should be empty when there is nothing to add", () => {
    expect(personDetail({ name: "", username: "ada" })).toBe("");
  });
});
