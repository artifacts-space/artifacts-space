import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

import type { McpAccess } from "@/lib/oauth/scopes";

/**
 * Every MCP tool, classified. "read" tools only look; "write" tools create,
 * change, delete, share, comment, upload, or mark something. A read-only
 * connection never sees write tools. A tool missing from this list cannot be
 * registered at all, so a new tool can never default to allowed.
 */
export const toolAccess = {
  // Artifacts
  artifacts_list: "read",
  artifacts_get: "read",
  teams_list: "read",
  projects_list: "read",
  tags_list: "read",
  artifacts_create: "write",
  artifacts_update: "write",
  artifacts_delete: "write",
  // Version history: editors only.
  artifacts_versions: "read",
  artifacts_restore_version: "write",
  // View counts of public artifacts: editors only.
  artifacts_views: "read",
  // Formats: guidance and dry-run validation, nothing is saved.
  artifacts_formats_guide: "read",
  artifacts_validate: "read",
  // Canvas frames: read or change one frame of a canvas without resending the board.
  canvas_frames_list: "read",
  canvas_frame_get: "read",
  // The image of one frame, drawn by an editor's browser: only for callers who may edit the canvas, on any connection.
  canvas_frame_image: "read",
  canvas_frame_save: "write",
  canvas_frame_update: "write",
  canvas_frame_delete: "write",
  // Section templates: ready-made pieces of a mockup, shipped with the server. Nothing is saved.
  ui_templates_list: "read",
  ui_template_get: "read",
  // Themes: the built-in presets an artifact's `theme` can name.
  themes_list: "read",
  // Files
  files_get_download_url: "read",
  files_request_upload: "write",
  files_finalize: "write",
  files_create_artifact: "write",
  files_attach: "write",
  files_replace: "write",
  files_delete: "write",
  // Page files of an HTML artifact, many in few calls.
  page_files_request_uploads: "write",
  page_files_publish: "write",
  // A picture of an HTML artifact's running page, drawn on request: only for callers who may edit it, on any connection.
  artifacts_page_image: "read",
  // Team invitations: the notice for your own address, and the Members list of teams where you invite people. Nothing is changed.
  invitations_list: "read",
  // Inbox and comments
  inbox_list: "read",
  comments_list: "read",
  inbox_mark_read: "write",
  comment_create: "write",
  comment_update: "write",
  comment_delete: "write",
} as const satisfies Record<string, "read" | "write">;

export type McpToolName = keyof typeof toolAccess;

/** The tools classified "write" in toolAccess. */
export type WriteToolName = { [Name in McpToolName]: (typeof toolAccess)[Name] extends "write" ? Name : never }[McpToolName];

/** What a write does, for the MCP annotations clients use to decide when to ask the person first. */
interface WriteTraits {
  /** It deletes or replaces something (MCP `destructiveHint`). False when it only adds. */
  destructive: boolean;
  /** A second call with the same arguments changes nothing more (MCP `idempotentHint`). */
  idempotent: boolean;
  /**
   * It can widen who reads the content beyond the person's workspace, to
   * anyone with a link or the open web (MCP `openWorldHint`): it sets
   * `visibility` (link, public) or `comments` (signed_in). Writes that only
   * add to or change an artifact inside the audience it already has stay
   * false: that audience was chosen by a person or by one of these tools.
   */
  openWorld: boolean;
}

/**
 * How each write tool changes things. The type needs every write tool and no
 * other, so a new write tool cannot ship without saying whether it is
 * destructive. Idempotent is true only where the code makes a repeat a no-op.
 * Open world is true only for the tools that take `visibility` or `comments`.
 */
export const writeTraits = {
  // A new artifact on every call. `visibility` can make it link-shared or public.
  artifacts_create: { destructive: false, idempotent: false, openWorld: true },
  // Replaces content, tags, and sharing; a repeat can file a version or a sharing request.
  // `visibility` can make it link-shared or public, and `comments` open it to anyone signed in.
  artifacts_update: { destructive: true, idempotent: false, openWorld: true },
  artifacts_delete: { destructive: true, idempotent: true, openWorld: false },
  // Replaces the current content with an older version, as a new save each time.
  artifacts_restore_version: { destructive: true, idempotent: false, openWorld: false },
  // Frame writes always name the canvas they change (a required baseVersion), which every save moves on:
  // a repeat with the same arguments is refused, and a change that leaves the canvas as it is saves nothing.
  // Replaces the frame that has the same id, or adds one. Sharing never changes.
  canvas_frame_save: { destructive: true, idempotent: true, openWorld: false },
  // Replaces a frame's own fields.
  canvas_frame_update: { destructive: true, idempotent: true, openWorld: false },
  // Removes the frame from the current canvas; earlier versions keep it.
  canvas_frame_delete: { destructive: true, idempotent: true, openWorld: false },
  // A new pending upload on every call.
  files_request_upload: { destructive: false, idempotent: false, openWorld: false },
  // Finalizing a ready file returns it unchanged. It removes only an upload that failed its checks, which was never usable.
  files_finalize: { destructive: false, idempotent: true, openWorld: false },
  // Always private; sharing it afterwards goes through artifacts_update.
  files_create_artifact: { destructive: false, idempotent: false, openWorld: false },
  // Attaches only files not yet attached, so a repeat attaches nothing.
  files_attach: { destructive: false, idempotent: true, openWorld: false },
  files_delete: { destructive: true, idempotent: true, openWorld: false },
  // Replaces the current file; a repeat with a new upload replaces it again.
  files_replace: { destructive: true, idempotent: false, openWorld: false },
  // New pending uploads on every call; nothing in the artifact changes.
  page_files_request_uploads: { destructive: false, idempotent: false, openWorld: false },
  // Replaces the files at paths the page already has and deletes the paths named in remove. A repeat is
  // refused (its uploads are in the artifact, its removed paths are gone), so it is not a no-op.
  page_files_publish: { destructive: true, idempotent: false, openWorld: false },
  inbox_mark_read: { destructive: false, idempotent: true, openWorld: false },
  comment_create: { destructive: false, idempotent: false, openWorld: false },
  // Replaces the body. A repeat notifies no one again but still moves updatedAt, so it is not a no-op.
  comment_update: { destructive: true, idempotent: false, openWorld: false },
  comment_delete: { destructive: true, idempotent: true, openWorld: false },
} as const satisfies Record<WriteToolName, WriteTraits>;

const classified = new Map<string, "read" | "write">(Object.entries(toolAccess));
const traits = new Map<string, WriteTraits>(Object.entries(writeTraits));

/** The access level of a tool. Throws for a tool nobody classified. */
function levelOf(name: string): "read" | "write" {
  const level = classified.get(name);
  if (!level) throw new Error(`MCP tool "${name}" has no access level. Add it to toolAccess in src/lib/mcp/tool-access.ts.`);
  return level;
}

/** Whether a connection with `access` may use the tool. Throws for a tool nobody classified. */
export function toolAllowed(name: string, access: McpAccess): boolean {
  return levelOf(name) === "read" || access === "full";
}

/**
 * The MCP annotations a tool lists with, derived from toolAccess and
 * writeTraits. Read tools say `readOnlyHint: true`, which ChatGPT needs to run
 * them without asking and to offer them at all on plans that allow only
 * read-only tools. Reads look only inside the person's workspace, so their
 * `openWorldHint` is false; a write's comes from its `openWorld` trait.
 * Throws for a tool nobody classified.
 */
export function toolAnnotations(name: string): ToolAnnotations {
  // destructiveHint defaults to true in MCP; say false so no client that resolves defaults asks before a read.
  if (levelOf(name) === "read") return { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const write = traits.get(name);
  if (!write) throw new Error(`MCP write tool "${name}" has no traits. Add it to writeTraits in src/lib/mcp/tool-access.ts.`);
  return { readOnlyHint: false, destructiveHint: write.destructive, idempotentHint: write.idempotent, openWorldHint: write.openWorld };
}

/** What tool registration needs from an McpServer. */
export type ToolServer = Pick<McpServer, "registerTool">;

/**
 * The server the tool registration functions use: the same McpServer, but
 * every tool gets its annotations from toolAnnotations, and a tool the
 * connection may not use is removed as soon as it is registered, so it never
 * appears in tools/list and a call to it is refused as unknown. A tool that
 * sets its own annotations is refused, so this file stays the one source.
 */
export function gateTools(server: ToolServer, access: McpAccess): ToolServer {
  const registerTool: McpServer["registerTool"] = (name, config, handler) => {
    const allowed = toolAllowed(name, access);
    if (config.annotations) throw new Error(`MCP tool "${name}" sets its own annotations. They come from src/lib/mcp/tool-access.ts.`);
    const registered = server.registerTool(name, { ...config, annotations: toolAnnotations(name) }, handler);
    if (!allowed) registered.remove();
    return registered;
  };
  return { registerTool };
}

/** Server instructions added for read-only connections, so agents know why write tools are missing. */
export const READ_ONLY_INSTRUCTIONS =
  "This connection is read-only: you can list, read, and search artifacts, comments, and files, but you cannot create, change, delete, share, comment, or upload. If the person wants changes, ask them to reconnect with full access.";
