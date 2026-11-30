import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as RateLimit from "@/lib/abuse/rate-limit";

/*
 * The live stream of an artifact's saves: only someone who may edit the
 * artifact gets it, since it says when the latest version moved on. Signed
 * out is a 401, over the limit a 429, and everyone else, like an id that
 * names nothing, the same 404. The session, the edit check, the limit, and
 * the listener are mocked at their boundaries.
 */

const mocks = vi.hoisted(() => ({ session: vi.fn(), meta: vi.fn(), limits: vi.fn(), listen: vi.fn() }));

vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/access", () => ({ getEditableArtifactMeta: mocks.meta }));
vi.mock("@/lib/live/save-listener", () => ({ listenForSaves: mocks.listen }));
vi.mock("@/db", () => ({ getDb: () => ({ select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve([{ updatedAt: new Date("2026-11-30T18:00:00.000Z") }]) }) }) }) }) }));
vi.mock("@/lib/abuse/rate-limit", async (importOriginal) => ({ ...(await importOriginal<typeof RateLimit>()), hitRateLimits: mocks.limits }));

const { GET } = await import("./route");

const publicId = "7Hq2mYc9WbXk3RtPz8NvLd";

function call(abort = new AbortController()) {
  const request = new Request(`http://localhost/api/artifacts/${publicId}/saves`, { signal: abort.signal });
  return GET(request, { params: Promise.resolve({ publicId }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.session.mockResolvedValue({ user: { id: "user-1" } });
  mocks.limits.mockResolvedValue(null);
  mocks.meta.mockResolvedValue({ id: "internal-1", publicId });
  mocks.listen.mockResolvedValue(() => undefined);
});

describe("GET /api/artifacts/[publicId]/saves", () => {
  it("should stream an editor the artifact's saves, listening by its internal id", async () => {
    const abort = new AbortController();
    const response = await call(abort);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-store, no-transform");
    const reader = response.body?.getReader();
    await reader?.read();
    const ready = await reader?.read();
    expect(new TextDecoder().decode(ready?.value)).toContain('"savedAt":"2026-11-30T18:00:00.000Z"');
    expect(mocks.meta).toHaveBeenCalledWith("user-1", { publicId });
    expect(mocks.listen).toHaveBeenCalledWith("internal-1", expect.anything());
    abort.abort();
  });

  it("should refuse someone who is signed out, before any lookup", async () => {
    mocks.session.mockResolvedValue(null);
    const response = await call();
    expect(response.status).toBe(401);
    expect(mocks.meta).not.toHaveBeenCalled();
    expect(mocks.listen).not.toHaveBeenCalled();
  });

  it("should give someone who may not edit the artifact the same 404 as an id that names nothing, and never listen", async () => {
    mocks.meta.mockResolvedValue(null);
    const response = await call();
    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(mocks.listen).not.toHaveBeenCalled();
  });

  it("should refuse with a 429 over the runaway limit, before any lookup", async () => {
    mocks.limits.mockResolvedValue({ name: "liveSaves", retryAfterSeconds: 60 });
    const response = await call();
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(mocks.limits).toHaveBeenCalledWith([{ name: "liveSaves", subject: "user-1" }]);
    expect(mocks.meta).not.toHaveBeenCalled();
  });

  it("should answer a 500 and say nothing more when the lookup fails", async () => {
    mocks.meta.mockRejectedValue(new Error("database down"));
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Live updates are not available right now.");
  });
});
