import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SaveSubscriber } from "./save-listener";
import { saveStream, type SaveStreamDeps } from "./save-stream";

/*
 * The live stream of one artifact's saves, with the listener and the
 * newest-save read stood in: what it sends, in what order, and when it ends.
 */

const newest = "2026-11-30T18:00:00.000Z";
const later = "2026-11-30T18:00:05.000Z";

function harness(overrides: Partial<SaveStreamDeps> = {}) {
  const subscribers: SaveSubscriber[] = [];
  const unsubscribe = vi.fn();
  const deps: SaveStreamDeps = {
    listen: vi.fn((_id: string, subscriber: SaveSubscriber) => {
      subscribers.push(subscriber);
      return Promise.resolve(unsubscribe);
    }),
    newestSave: vi.fn(() => Promise.resolve(newest)),
    lifetimeMs: 60_000,
    ...overrides,
  };
  const abort = new AbortController();
  const reader = saveStream("artifact-1", abort.signal, deps).getReader();
  return { deps, subscribers, unsubscribe, abort, reader };
}

const decoder = new TextDecoder();

async function readText(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string | null> {
  const { value, done } = await reader.read();
  return done ? null : decoder.decode(value);
}

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); });

describe("saveStream", () => {
  it("should say when to reconnect, start listening, then say the newest save, so nothing between two streams is missed", async () => {
    const { deps, reader } = harness();
    expect(await readText(reader)).toBe("retry: 3000\n\n");
    expect(await readText(reader)).toBe(`event: ready\ndata: {"savedAt":"${newest}"}\n\n`);
    expect(deps.listen).toHaveBeenCalledWith("artifact-1", expect.anything());
    const listenedFirst = vi.mocked(deps.listen).mock.invocationCallOrder[0] ?? Infinity;
    expect(listenedFirst).toBeLessThan(vi.mocked(deps.newestSave).mock.invocationCallOrder[0] ?? 0);
  });

  it("should send each save as it lands, and only its time", async () => {
    const { subscribers, reader } = harness();
    await readText(reader);
    await readText(reader);
    subscribers[0]?.onSave(later);
    expect(await readText(reader)).toBe(`event: saved\ndata: {"savedAt":"${later}"}\n\n`);
  });

  it("should stop listening and end when the browser leaves", async () => {
    const { abort, unsubscribe, reader } = harness();
    await readText(reader);
    await readText(reader);
    abort.abort();
    expect(await readText(reader)).toBeNull();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("should end when the listener's connection is lost, so the browser opens a new stream", async () => {
    const { subscribers, unsubscribe, reader } = harness();
    await readText(reader);
    await readText(reader);
    subscribers[0]?.onLost();
    expect(await readText(reader)).toBeNull();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("should end after its lifetime, inside the route's time limit", async () => {
    vi.useFakeTimers();
    const { unsubscribe, reader } = harness({ lifetimeMs: 1000 });
    await readText(reader);
    await readText(reader);
    const ended = readText(reader);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ended).toBeNull();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("should end without a ready event, and ask the browser to wait a minute, when it could not start listening", async () => {
    const { reader, deps } = harness({ listen: vi.fn(() => Promise.reject(new Error("no database"))) });
    expect(await readText(reader)).toBe("retry: 3000\n\n");
    expect(await readText(reader)).toBe("retry: 60000\n\n");
    expect(await readText(reader)).toBeNull();
    expect(deps.newestSave).not.toHaveBeenCalled();
  });

  it("should stop listening at once when the browser left while it was starting", async () => {
    let resolveListen: (stop: () => void) => void = () => undefined;
    const unsubscribe = vi.fn();
    const { abort, reader } = harness({ listen: vi.fn(() => new Promise<() => void>((resolve) => { resolveListen = resolve; })) });
    await readText(reader);
    abort.abort();
    resolveListen(unsubscribe);
    expect(await readText(reader)).toBeNull();
    await vi.waitFor(() => { expect(unsubscribe).toHaveBeenCalledTimes(1); });
  });
});
