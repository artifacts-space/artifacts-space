import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, ZodError } from "zod";

import { getEditableArtifact } from "@/lib/access";
import type { McpAccess } from "@/lib/oauth/scopes";
import { UserFacingError } from "@/lib/user-facing-error";
import { canSeeViews } from "@/lib/views/view-access";
import { loadViewStats } from "@/lib/views/view-stats";
import { viewRanges, viewRangeSchema } from "@/lib/views/view-stats-rules";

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

/** The ranges in words, "30 or 90", read from the one list the Views dialog offers too. */
const rangeWords = new Intl.ListFormat("en", { style: "long", type: "disjunction" }).format(viewRanges.map(String));

/** The range a call gets when it names none. */
const defaultRange = viewRanges[0];

/**
 * The range as a tool input: a whole number between the shortest and the
 * longest range, with the ranges named in words. The schema must not list
 * them as number choices (`const` or `enum`): Gemini's function declarations
 * take string choices only, and one number there fails every request of a
 * client that loads this tool. So the schema also takes the numbers between
 * the ranges, and `viewRange` refuses those. String choices ("30", "90")
 * would list exactly the ranges, but `days` is a number in every call made
 * so far and in the result, and a client would have to send one type and
 * read another.
 */
const daysField = z.number().int().min(Math.min(...viewRanges)).max(Math.max(...viewRanges)).optional().default(defaultRange)
  .describe(`${rangeWords}. Any other number is refused.`);

/** The range the caller asked for, refused in words when it is not one of `viewRanges`. */
function viewRange(days: number) {
  const range = viewRangeSchema.safeParse(days);
  if (!range.success) throw new UserFacingError(`\`days\` is ${rangeWords}. Send one of them, or leave it out for ${String(defaultRange)}.`);
  return range.data;
}

function registerReadTools(server: ToolServer, userId: string) {
  server.registerTool(
    "artifacts_views",
    {
      title: "Artifact views",
      description:
        `How many people read an artifact you can edit while it was public: total views and daily unique visitors over the last ${rangeWords} days (UTC), views per day, and the top referring domains. Views are counted without cookies; the author and team are never counted, nor are bots. Link, team, and private artifacts are not counted (\`counting\` is false).`,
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
