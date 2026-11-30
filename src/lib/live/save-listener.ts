import { Client as NeonClient } from "@neondatabase/serverless";
import { Client as PgClient, type Notification } from "pg";

import { isLocalDatabaseUrl } from "@/lib/db/database-url-rules";

import { listenDatabaseUrl, parseSaveNotice, SAVE_CHANNEL, type SaveNotice } from "./save-event-rules";

/*
 * One LISTEN connection per server instance, shared by every stream open on
 * it, opened for the first stream and closed with the last. Saves are
 * announced by the database (drizzle/0052_artifact_save_notify.sql); this
 * hands each one to the streams of that artifact. When the connection drops,
 * every stream on it ends, and the browsers open new ones, which start with
 * the newest save. The rules are in save-event-rules.ts.
 */

/** One open stream's ears: a save of its artifact landed, or the connection was lost. */
export interface SaveSubscriber {
  onSave: (savedAt: string) => void;
  onLost: () => void;
}

interface Connection {
  close: () => Promise<void>;
}

interface Hooks {
  onNotice: (notice: SaveNotice) => void;
  onLost: () => void;
}

const subscribers = new Map<string, Set<SaveSubscriber>>();
/** The connection streams share, and which one it is, so a connection closed on purpose never ends the streams of the next. */
const shared: { connection: Promise<Connection> | null; generation: number } = { connection: null, generation: 0 };

function attach(client: PgClient | NeonClient, hooks: Hooks) {
  client.on("notification", (message: Notification) => {
    if (message.channel !== SAVE_CHANNEL) return;
    const notice = parseSaveNotice(message.payload);
    if (notice) hooks.onNotice(notice);
  });
  client.on("error", () => { hooks.onLost(); });
  client.on("end", () => { hooks.onLost(); });
}

async function open(hooks: Hooks): Promise<Connection> {
  const url = listenDatabaseUrl({ DATABASE_URL: process.env.DATABASE_URL, DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED });
  if (!url) throw new Error("DATABASE_URL is required for live saves.");
  if (isLocalDatabaseUrl(url)) {
    const client = new PgClient({ connectionString: url });
    attach(client, hooks);
    await client.connect();
    await client.query(`LISTEN ${SAVE_CHANNEL}`);
    return { close: () => client.end() };
  }
  const client = new NeonClient({ connectionString: url });
  attach(client, hooks);
  await client.connect();
  await client.query(`LISTEN ${SAVE_CHANNEL}`);
  return { close: () => client.end() };
}

function dispatch(notice: SaveNotice) {
  for (const subscriber of subscribers.get(notice.artifactId) ?? []) subscriber.onSave(notice.savedAt);
}

/** Ends every stream on the connection `generation`, unless a newer one has replaced it. */
function lost(generation: number) {
  if (shared.generation !== generation || !shared.connection) return;
  shared.connection = null;
  const everyone = [...subscribers.values()].flatMap((set) => [...set]);
  subscribers.clear();
  for (const subscriber of everyone) subscriber.onLost();
}

function connection(): Promise<Connection> {
  if (shared.connection) return shared.connection;
  shared.generation += 1;
  const generation = shared.generation;
  const opening = open({ onNotice: dispatch, onLost: () => { lost(generation); } });
  shared.connection = opening;
  // A connection that never opened is forgotten, so the next stream tries again.
  opening.catch(() => { if (shared.generation === generation) shared.connection = null; });
  return opening;
}

function subscriberCount() {
  let count = 0;
  for (const set of subscribers.values()) count += set.size;
  return count;
}

function remove(artifactId: string, subscriber: SaveSubscriber) {
  const set = subscribers.get(artifactId);
  if (!set?.delete(subscriber)) return;
  if (set.size === 0) subscribers.delete(artifactId);
  if (subscriberCount() > 0 || !shared.connection) return;
  // The last stream left: the connection closes, and the next stream opens a new one.
  const closing = shared.connection;
  shared.connection = null;
  shared.generation += 1;
  closing.then((open) => open.close()).catch((error: unknown) => {
    console.error("[live] Closing the save listener failed", error instanceof Error ? error.name : "unknown error");
  });
}

/**
 * Hears of every save of one artifact (its internal id) until the returned
 * function is called. Resolves once the server is listening, so a save
 * after that is never missed; throws when it could not start listening.
 * The caller decides who may hear of the artifact before calling this.
 */
export async function listenForSaves(artifactId: string, subscriber: SaveSubscriber): Promise<() => void> {
  const set = subscribers.get(artifactId) ?? new Set();
  set.add(subscriber);
  subscribers.set(artifactId, set);
  try {
    await connection();
  } catch (error) {
    remove(artifactId, subscriber);
    throw error;
  }
  return () => { remove(artifactId, subscriber); };
}
