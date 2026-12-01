import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The first step: a username and a name, saved together. The session and the
 * database write are mocked at their boundaries; the checks are the action's
 * own.
 */

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  changeUsername: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/teams/setup", () => ({ changeUsername: mocks.changeUsername }));

const { chooseUsernameAction } = await import("./onboarding-actions");

beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation((path: string) => {
    throw new Error(`redirect:${path}`);
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.session.mockResolvedValue({ user: { id: "user-1", name: "", email: "chazz@example.com" } });
  mocks.changeUsername.mockResolvedValue({ ok: true, username: "chazzhoward" });
});

describe("chooseUsernameAction", () => {
  it("should save the username and the normalized name together", async () => {
    const result = await chooseUsernameAction(" ChazzHoward ", "  Charles   Howard ");
    expect(result).toEqual({ success: true, data: { username: "chazzhoward", name: "Charles Howard" } });
    expect(mocks.changeUsername).toHaveBeenCalledWith("user-1", "chazzhoward", "Charles Howard");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("should refuse an empty name and save nothing", async () => {
    const result = await chooseUsernameAction("chazzhoward", "   ");
    expect(result).toEqual({ success: false, error: "Enter your name." });
    expect(mocks.changeUsername).not.toHaveBeenCalled();
  });

  it("should refuse a name over the limit and save nothing", async () => {
    const result = await chooseUsernameAction("chazzhoward", "a".repeat(81));
    expect(result).toEqual({ success: false, error: "Use 80 characters or fewer for your name." });
    expect(mocks.changeUsername).not.toHaveBeenCalled();
  });

  it("should refuse a name that is only invisible characters", async () => {
    const result = await chooseUsernameAction("chazzhoward", "​​");
    expect(result.success).toBe(false);
    expect(mocks.changeUsername).not.toHaveBeenCalled();
  });

  it("should refuse a name that is not text", async () => {
    const result = await chooseUsernameAction("chazzhoward", { name: "x" } as unknown as string);
    expect(result.success).toBe(false);
    expect(mocks.changeUsername).not.toHaveBeenCalled();
  });

  it("should pass on the username problem when the handle is taken", async () => {
    mocks.changeUsername.mockResolvedValue({ ok: false, error: "That name is taken. Try another one." });
    const result = await chooseUsernameAction("taken", "Charles Howard");
    expect(result).toEqual({ success: false, error: "That name is taken. Try another one." });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("should answer with a plain error when the save throws", async () => {
    mocks.changeUsername.mockRejectedValue(new Error("connection reset"));
    const result = await chooseUsernameAction("chazzhoward", "Charles Howard");
    expect(result).toEqual({ success: false, error: "Your details could not be saved. Please try again." });
  });

  it("should send a signed-out caller to sign in and save nothing", async () => {
    mocks.session.mockResolvedValue(null);
    await expect(chooseUsernameAction("chazzhoward", "Charles Howard")).rejects.toThrow("redirect:/sign-in");
    expect(mocks.changeUsername).not.toHaveBeenCalled();
  });
});
