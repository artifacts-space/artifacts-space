import { describe, expect, it } from "vitest";

import { forgetInvitationLinkToken, keepInvitationLinkToken, keptInvitationLinkToken, type TabStore } from "./invitation-link-tab-store";
import { newInvitationLinkToken } from "./invitation-link-token";

function memoryStore(): TabStore {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

const refusingStore: TabStore = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); },
  removeItem: () => { throw new Error("blocked"); },
};

describe("invitation link tab store", () => {
  it("should keep the secret for its own invitation only, until it is forgotten", () => {
    const store = memoryStore();
    const token = newInvitationLinkToken();

    expect(keepInvitationLinkToken(store, "inv-1", token)).toBe(true);
    expect(keptInvitationLinkToken(store, "inv-1")).toBe(token);
    expect(keptInvitationLinkToken(store, "inv-2")).toBeNull();

    forgetInvitationLinkToken(store, "inv-1");
    expect(keptInvitationLinkToken(store, "inv-1")).toBeNull();
  });

  it("should say it kept nothing when storage refuses or is missing, so the secret stays in the address", () => {
    const token = newInvitationLinkToken();

    expect(keepInvitationLinkToken(refusingStore, "inv-1", token)).toBe(false);
    expect(keepInvitationLinkToken(null, "inv-1", token)).toBe(false);
    expect(keptInvitationLinkToken(refusingStore, "inv-1")).toBeNull();
    expect(() => { forgetInvitationLinkToken(refusingStore, "inv-1"); }).not.toThrow();
  });

  it("should ignore a stored value that is not a link secret", () => {
    const store = memoryStore();
    store.setItem("invitation-link:inv-1", "not-a-secret");

    expect(keptInvitationLinkToken(store, "inv-1")).toBeNull();
  });
});
