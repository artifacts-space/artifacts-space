import { z } from "zod";

/*
 * Live saves: when an artifact is saved, the database announces it on one
 * channel as the save commits (drizzle/0052_artifact_save_notify.sql), a
 * server listening there passes it to the open editors of that artifact over
 * a stream (src/app/api/artifacts/[publicId]/saves/route.ts), and each
 * editor catches up as it does when its tab comes back
 * (src/lib/edits/catch-up-rules.ts). Events only, never a timer. These are
 * the decisions, kept pure.
 */

/** The Postgres channel every save is announced on. */
export const SAVE_CHANNEL = "artifact_saved";

/**
 * How long one stream stays open. The server ends it before the route's
 * `maxDuration` (300 seconds), and the browser opens a new one after
 * LIVE_RETRY_MS; the new stream starts by saying the newest save, so a save
 * made in between is never missed.
 */
export const LIVE_STREAM_MS = 270_000;

/** How long the browser waits before it opens the stream again (the stream's `retry` field). */
export const LIVE_RETRY_MS = 3000;

/**
 * How long the browser waits after a stream whose server could not start
 * listening (the database unreachable, say), so open editors do not ask
 * every few seconds and use up their `liveSaves` limit. The tab still
 * catches up when it comes back.
 */
export const LIVE_FAILED_RETRY_MS = 60_000;

const noticeSchema = z.object({ id: z.string().min(1), savedAt: z.string().min(1) });

/** One announced save: the artifact's internal id and the save's time, in ISO form. */
export interface SaveNotice {
  artifactId: string;
  savedAt: string;
}

/**
 * Reads a notification's payload, or null when it is not one of ours. The
 * time is the database's, which JSON writes with an offset; it comes back
 * in the ISO form the editor compares with.
 */
export function parseSaveNotice(payload: string | undefined): SaveNotice | null {
  if (!payload) return null;
  try {
    const parsed = noticeSchema.safeParse(JSON.parse(payload));
    if (!parsed.success) return null;
    const time = Date.parse(parsed.data.savedAt);
    if (Number.isNaN(time)) return null;
    return { artifactId: parsed.data.id, savedAt: new Date(time).toISOString() };
  } catch {
    return null;
  }
}

/** Whether a save the editor heard of is newer than the newest it knows. */
export function isNewerSave(savedAt: string, knownUpdatedAt: string): boolean {
  const heard = Date.parse(savedAt);
  const known = Date.parse(knownUpdatedAt);
  if (Number.isNaN(heard)) return false;
  return Number.isNaN(known) || heard > known;
}

/**
 * The connection the server listens on. LISTEN needs a session of its own,
 * which a transaction pooler does not keep, so it is the direct URL: the
 * unpooled one when it is set, otherwise the pooled one with Neon's
 * `-pooler` taken out of its host. Null without a database.
 */
export function listenDatabaseUrl(env: { DATABASE_URL?: string | undefined; DATABASE_URL_UNPOOLED?: string | undefined }): string | null {
  const direct = env.DATABASE_URL_UNPOOLED?.trim();
  if (direct) return direct;
  const pooled = env.DATABASE_URL?.trim();
  if (!pooled) return null;
  try {
    const url = new URL(pooled);
    url.hostname = url.hostname.replace(/-pooler(?=\.)/, "");
    return url.toString();
  } catch {
    return null;
  }
}

/** The events a stream sends: the newest save when it opens, then each save as it lands. */
export type LiveEvent = "ready" | "saved";

/** One server-sent event. The data is one line of JSON, so it never needs splitting. */
export function sseEvent(event: LiveEvent, data: { savedAt: string }): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The stream's first line: how long the browser waits before it opens it again. */
export function sseRetry(ms: number = LIVE_RETRY_MS): string {
  return `retry: ${String(ms)}\n\n`;
}

const liveDataSchema = z.object({ savedAt: z.iso.datetime({ offset: true }) });

/** The save time in one event's data, or null when the data is not an event of ours. */
export function parseLiveData(data: unknown): string | null {
  if (typeof data !== "string") return null;
  try {
    const parsed = liveDataSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data.savedAt : null;
  } catch {
    return null;
  }
}
