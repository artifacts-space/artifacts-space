import { eq } from "drizzle-orm";

import { getDb } from "@/db";
import { artifact } from "@/db/schema";
import { hitRateLimits } from "@/lib/abuse/rate-limit";
import { tooManyRequests } from "@/lib/abuse/responses";
import { getEditableArtifactMeta } from "@/lib/access";
import { listenForSaves } from "@/lib/live/save-listener";
import { saveStream, type SaveStreamDeps } from "@/lib/live/save-stream";
import { getSession } from "@/lib/session";

/*
 * Live saves of one artifact, for someone who may edit it: a stream of save
 * times (server-sent events), which an open editor turns into a catch-up
 * (src/components/app/artifact-editor/use-catch-up.tsx). The server ends it
 * before maxDuration and the browser opens it again (src/lib/live).
 */

// The stream ends itself at LIVE_STREAM_MS (270 s), inside this limit. Segment config must stay a literal.
export const maxDuration = 300;

const baseHeaders = { "Cache-Control": "no-store, no-transform", "X-Content-Type-Options": "nosniff" };

function plain(status: number, text: string) {
  return new Response(text, { status, headers: { ...baseHeaders, "Content-Type": "text/plain; charset=utf-8" } });
}

async function newestSave(artifactId: string): Promise<string | null> {
  const [row] = await getDb().select({ updatedAt: artifact.updatedAt }).from(artifact).where(eq(artifact.id, artifactId)).limit(1);
  return row ? row.updatedAt.toISOString() : null;
}

const deps: SaveStreamDeps = { listen: listenForSaves, newestSave };

/**
 * Opens the live stream of an artifact's saves. Signed out is a 401, over
 * the runaway limit a 429, and an artifact the person may not edit, or that
 * does not exist, the same 404: the stream says when the latest version
 * moved on, which only editors may know.
 */
export async function GET(request: Request, context: RouteContext<"/api/artifacts/[publicId]/saves">) {
  const { publicId } = await context.params;
  try {
    const session = await getSession();
    if (!session) return plain(401, "Sign in to get live updates.");
    const refusal = await hitRateLimits([{ name: "liveSaves", subject: session.user.id }]);
    if (refusal) return tooManyRequests(refusal, baseHeaders);
    const meta = await getEditableArtifactMeta(session.user.id, { publicId });
    if (!meta) return plain(404, "Not found");
    return new Response(saveStream(meta.id, request.signal, deps), {
      headers: { ...baseHeaders, "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" },
    });
  } catch (error) {
    console.error("[live] Opening a save stream failed", error instanceof Error ? error.name : "unknown error");
    return plain(500, "Live updates are not available right now.");
  }
}
