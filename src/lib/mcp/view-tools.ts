import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError } from "zod";

import { getEditableArtifact } from "@/lib/access";
import type { McpAccess } from "@/lib/oauth/scopes";
import { UserFacingError } from "@/lib/user-facing-error";
import { canSeeViews } from "@/lib/views/view-access";
import { loadViewStats } from "@/lib/views/view-stats";
import { viewRangeSchema } from "@/lib/views/view-stats-rules";

import { artifactRefField } from "./artifact-ref-field";
import { gateTools, type ToolServer } from "./tool-access";

/**
 * The MCP read tool for an artifact's view counts. Like the Views dialog, it
 * answers only callers who may edit the artifact (its author, or a member of
 * the team it is shared through), through getEditableArtifact.
 */


async function respond(run: () => Promise<unknown>) {
  try {
    const value = await run();
    return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
  } catch (error) {
    if (error instanceof UserFacingError || error instanceof ZodError) throw error;
    console.error("[mcp] View tool failed", error instanceof Error ? error.name : "unknown error");
    throw new Error("Something went wrong on the server. Try again.");
  }
}

/**
 * The range as a tool input: a plain whole number, with the two ranges named
 * in words. The schema must not list them as number choices (`const` or
 * `enum`): Gemini's function declarations take string choices only, and one
 * number there fails every request of a client that loads this tool.
 */
const daysField = z.number().int().min(30).max(90).optional().default(30).describe("30 or 90");

/** The range the caller asked for, refused in words when it is neither 30 nor 90. */
function viewRange(days: number) {
  const range = viewRangeSchema.safeParse(days);
  if (!range.success) throw new UserFacingError("`days` is 30 or 90. Send one of them, or leave it out for 30.");
  return range.data;
}

function registerReadTools(server: ToolServer, userId: string) {
  server.registerTool(
    "artifacts_views",
    {
      title: "Artifact views",
      description:
        "How many people read an artifact you can edit while it was public: total views and daily unique visitors over the last 30 or 90 days (UTC), views per day, and the top referring domains. Views are counted without cookies; the author and team are never counted, nor are bots. Link, team, and private artifacts are not counted (`counting` is false).",
      inputSchema: {
        id: artifactRefField(userId),
        days: daysField,
      },
    },
    ({ id, days: asked }) => respond(async () => {
      const days = viewRange(asked);
      const record = await getEditableArtifact(userId, { publicId: id });
      if (!record || !(await canSeeViews(userId, record))) throw new UserFacingError("Artifact not found, or you cannot see its views. Only people and agents who can edit an artifact, and whose team role may see views, see them.");
      return { id, ...(await loadViewStats(record, days)) };
    }),
  );
}

/** Registers the view tools. All of them only read. */
export function registerViewTools(server: McpServer, userId: string, access: McpAccess) {
  registerReadTools(gateTools(server, access), userId);
}
