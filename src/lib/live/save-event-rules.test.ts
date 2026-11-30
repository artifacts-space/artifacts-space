import { describe, expect, it } from "vitest";

import { isNewerSave, LIVE_RETRY_MS, LIVE_STREAM_MS, listenDatabaseUrl, parseLiveData, parseSaveNotice, sseEvent, sseRetry } from "./save-event-rules";

describe("parseSaveNotice", () => {
  it("should read the artifact and its save time from the database's payload, in the editor's ISO form", () => {
    expect(parseSaveNotice('{"id":"a1","savedAt":"2026-11-30T18:03:54.123+00:00"}')).toEqual({ artifactId: "a1", savedAt: "2026-11-30T18:03:54.123Z" });
  });

  it("should ignore a payload that is missing, not JSON, or not one of ours", () => {
    expect(parseSaveNotice(undefined)).toBeNull();
    expect(parseSaveNotice("not json")).toBeNull();
    expect(parseSaveNotice('{"id":"a1"}')).toBeNull();
    expect(parseSaveNotice('{"id":"a1","savedAt":"yesterday"}')).toBeNull();
  });
});

describe("isNewerSave", () => {
  it("should be newer only when the save is later than the one the editor knows", () => {
    expect(isNewerSave("2026-11-30T18:00:00.001Z", "2026-11-30T18:00:00.000Z")).toBe(true);
    expect(isNewerSave("2026-11-30T18:00:00.000Z", "2026-11-30T18:00:00.000Z")).toBe(false);
    expect(isNewerSave("2026-11-30T17:59:59.999Z", "2026-11-30T18:00:00.000Z")).toBe(false);
  });

  it("should never call an unreadable save newer, and ask when the editor's own time is unreadable", () => {
    expect(isNewerSave("soon", "2026-11-30T18:00:00.000Z")).toBe(false);
    expect(isNewerSave("2026-11-30T18:00:00.000Z", "")).toBe(true);
  });
});

describe("listenDatabaseUrl", () => {
  it("should listen on the unpooled URL when it is set", () => {
    expect(listenDatabaseUrl({ DATABASE_URL: "postgres://u:p@ep-x-pooler.us-east-2.aws.neon.tech/db", DATABASE_URL_UNPOOLED: "postgres://u:p@ep-x.us-east-2.aws.neon.tech/db" })).toBe("postgres://u:p@ep-x.us-east-2.aws.neon.tech/db");
  });

  it("should take Neon's pooler out of the pooled URL when no unpooled one is set, since a pooler keeps no session to listen on", () => {
    expect(listenDatabaseUrl({ DATABASE_URL: "postgres://u:p@ep-x-pooler.us-east-2.aws.neon.tech/db?sslmode=require" })).toBe("postgres://u:p@ep-x.us-east-2.aws.neon.tech/db?sslmode=require");
  });

  it("should keep a local URL as it is, and give nothing without a database", () => {
    expect(listenDatabaseUrl({ DATABASE_URL: "postgres://u:p@localhost:5432/db" })).toBe("postgres://u:p@localhost:5432/db");
    expect(listenDatabaseUrl({ DATABASE_URL: " ", DATABASE_URL_UNPOOLED: "" })).toBeNull();
    expect(listenDatabaseUrl({})).toBeNull();
  });
});

describe("server-sent events", () => {
  it("should write one event per save, with the time as one line of JSON", () => {
    expect(sseEvent("saved", { savedAt: "2026-11-30T18:00:00.000Z" })).toBe('event: saved\ndata: {"savedAt":"2026-11-30T18:00:00.000Z"}\n\n');
    expect(sseRetry()).toBe(`retry: ${String(LIVE_RETRY_MS)}\n\n`);
  });

  it("should read back what the server wrote, and nothing else", () => {
    expect(parseLiveData('{"savedAt":"2026-11-30T18:00:00.000Z"}')).toBe("2026-11-30T18:00:00.000Z");
    expect(parseLiveData('{"savedAt":"later"}')).toBeNull();
    expect(parseLiveData("{")).toBeNull();
    expect(parseLiveData(42)).toBeNull();
  });

  it("should end each stream well inside the route's 300-second limit", () => {
    expect(LIVE_STREAM_MS + LIVE_RETRY_MS).toBeLessThan(300_000);
  });
});
