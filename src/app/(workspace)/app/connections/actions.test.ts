import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Creating an API token from the Connections page: only an account whose
 * address is confirmed, read from the database, may make one
 * (confirmed-address-rules.ts). The session, the address lookup, the rate
 * limit, and the token store are mocked at their boundaries; a wrongly
 * allowed token fails these tests.
 */

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  addressState: vi.fn(),
  createApiToken: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/auth/address-state-query", () => ({ addressStateOf: mocks.addressState }));
vi.mock("@/lib/abuse/rate-limit", () => ({ enforceRateLimit: mocks.enforceRateLimit }));
vi.mock("@/lib/tokens", () => ({ createApiToken: mocks.createApiToken, revokeApiToken: vi.fn() }));
vi.mock("@/lib/oauth/clients", () => ({ revokeConnectedApp: vi.fn() }));

const { createTokenAction } = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "user-1", email: "sam@example.com", emailVerified: true } });
  mocks.enforceRateLimit.mockResolvedValue(undefined);
  mocks.createApiToken.mockResolvedValue({ token: "as_secret", record: { id: "token-1" } });
});

describe("createTokenAction", () => {
  it("should refuse and make no token when the account's address is not confirmed", async () => {
    mocks.addressState.mockResolvedValue({ emailVerified: false });

    const result = await createTokenAction("laptop");

    expect(result).toEqual({ success: false, error: "Confirm your email address first. Open the sign-in link we email to it, then try again." });
    expect(mocks.addressState).toHaveBeenCalledWith("user-1");
    expect(mocks.createApiToken).not.toHaveBeenCalled();
    expect(mocks.enforceRateLimit).not.toHaveBeenCalled();
  });

  it("should make the token when the address is confirmed", async () => {
    mocks.addressState.mockResolvedValue({ emailVerified: true });

    const result = await createTokenAction("laptop");

    expect(result).toMatchObject({ success: true });
    expect(mocks.createApiToken).toHaveBeenCalledWith("user-1", "laptop");
  });
});
