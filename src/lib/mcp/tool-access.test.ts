import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import type { McpAccess } from "@/lib/oauth/scopes";

import { registerArtifactTools } from "./artifact-tools";
import { registerCanvasTools } from "./canvas-tools";
import { registerFileTools } from "./file-tools";
import { registerFormatTools } from "./format-tools";
import { registerInvitationTools } from "./invitation-tools";
import { registerPageFileTools } from "./page-file-tools";
import { registerPageImageTool } from "./page-image-tool";
import { registerProjectTools } from "./project-tools";
import { registerTagTools } from "./tag-tools";
import { registerTeamTools } from "./team-tools";
import { registerTemplateTools } from "./template-tools";
import { registerThemeTools } from "./theme-tools";
import { gateTools, toolAccess, toolAllowed, toolAnnotations, writeTraits } from "./tool-access";
import { registerVersionTools } from "./version-tools";
import { registerViewTools } from "./view-tools";

/** The read-only tool set, spelled out so a reclassification shows up in review. */
const readOnlyTools = [
  "artifacts_formats_guide",
  "artifacts_get",
  "artifacts_list",
  "artifacts_page_image",
  "artifacts_validate",
  "artifacts_versions",
  "artifacts_views",
  "canvas_frame_get",
  "canvas_frame_image",
  "canvas_frames_list",
  "comments_list",
  "files_get_download_url",
  "inbox_list",
  "invitations_list",
  "projects_list",
  "tags_list",
  "teams_list",
  "themes_list",
  "ui_template_get",
  "ui_templates_list",
];

const closers: (() => Promise<void>)[] = [];

/** Registers every tool the MCP route registers, connects a client in memory, and lists the tools. */
async function connect(access: McpAccess) {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerArtifactTools(server, "user-1", access);
  registerProjectTools(server, "user-1", access);
  registerTagTools(server, "user-1", access);
  registerFormatTools(server, access);
  registerCanvasTools(server, "user-1", access);
  registerTemplateTools(server, access);
  registerThemeTools(server, "agent-1", access);
  registerFileTools(server, "user-1", access);
  registerPageFileTools(server, "user-1", access);
  registerPageImageTool(server, "user-1", access);
  registerTeamTools(server, "user-1", access);
  registerInvitationTools(server, "user-1", access);
  registerVersionTools(server, "user-1", access);
  registerViewTools(server, "user-1", access);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  const { tools } = await client.listTools();
  return { client, tools, names: tools.map((tool) => tool.name).sort() };
}

/** The keys whose value maps names to schemas, so a name such as "const" there is not a keyword. */
const schemaMaps = new Set(["properties", "patternProperties", "$defs", "definitions"]);
/** The keys whose value is data, not a schema. */
const dataKeys = new Set(["default", "examples"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringChoice(key: string, value: unknown) {
  if (key === "const") return typeof value === "string";
  return Array.isArray(value) && value.every((choice) => typeof choice === "string");
}

/**
 * The paths of every `const` and `enum` in a JSON schema that holds a value
 * other than a string. Gemini's function declarations take string choices
 * only and refuse the whole request, every tool with it, for one number.
 */
function nonStringChoices(schema: unknown, path: string): string[] {
  if (Array.isArray(schema)) return schema.flatMap((item, index) => nonStringChoices(item, `${path}[${String(index)}]`));
  if (!isRecord(schema)) return [];
  return Object.entries(schema).flatMap(([key, value]) => {
    const here = `${path}.${key}`;
    if (dataKeys.has(key)) return [];
    if (key === "const" || key === "enum") return isStringChoice(key, value) ? [] : [here];
    if (schemaMaps.has(key) && isRecord(value)) return Object.entries(value).flatMap(([name, inner]) => nonStringChoices(inner, `${here}.${name}`));
    return nonStringChoices(value, here);
  });
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe("toolAccess", () => {
  it("should classify exactly the tools the MCP route registers when access is full", async () => {
    const { names } = await connect("full");
    expect(names).toEqual(Object.keys(toolAccess).sort());
  });

  it("should list only read tools when access is read-only", async () => {
    const { names } = await connect("read");
    expect(names).toEqual(readOnlyTools);
  });

  it("should treat every create, change, delete, share, comment, upload, and mark tool as a write", () => {
    const writes = Object.entries(toolAccess).filter(([, level]) => level === "write").map(([name]) => name).sort();
    expect(writes).toEqual([
      "artifacts_create",
      "artifacts_delete",
      "artifacts_restore_version",
      "artifacts_update",
      "canvas_frame_delete",
      "canvas_frame_save",
      "canvas_frame_update",
      "comment_create",
      "comment_delete",
      "comment_update",
      "files_attach",
      "files_create_artifact",
      "files_delete",
      "files_finalize",
      "files_replace",
      "files_request_upload",
      "inbox_mark_read",
      "page_files_publish",
      "page_files_request_uploads",
    ]);
  });
});

describe("read-only connections", () => {
  it("should refuse a write tool call when access is read-only", async () => {
    const { client } = await connect("read");
    const result = await client.callTool({ name: "artifacts_create", arguments: { title: "x", content: "y" } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/not found/);
  });
});

describe("toolAllowed", () => {
  it("should throw when a tool has no access level", () => {
    expect(() => toolAllowed("artifacts_new_thing", "full")).toThrow(/no access level/);
  });

  it("should allow a read tool for read-only access and a write tool only for full access", () => {
    expect(toolAllowed("artifacts_get", "read")).toBe(true);
    expect(toolAllowed("artifacts_delete", "read")).toBe(false);
    expect(toolAllowed("artifacts_delete", "full")).toBe(true);
  });
});

describe("gateTools", () => {
  it("should refuse to register an unclassified tool when access is full", () => {
    const server = new McpServer({ name: "test", version: "1.0.0" });
    const gated = gateTools(server, "full");
    expect(() => gated.registerTool("surprise_tool", { inputSchema: { x: z.string() } }, () => ({ content: [] }))).toThrow(/no access level/);
  });

  it("should refuse a tool that sets its own annotations when they would bypass tool-access.ts", () => {
    const server = new McpServer({ name: "test", version: "1.0.0" });
    const gated = gateTools(server, "full");
    expect(() => gated.registerTool("artifacts_delete", { annotations: { readOnlyHint: true } }, () => ({ content: [] }))).toThrow(/sets its own annotations/);
  });
});

describe("tool input schemas", () => {
  it("should find a number or boolean choice when a schema holds one, and pass a property that is only named like a keyword", () => {
    const schema = z.toJSONSchema(z.object({
      days: z.union([z.literal(30), z.literal(90)]).optional().default(30),
      on: z.literal(true),
      kind: z.enum(["a", "b"]),
      const: z.string(),
    }), { io: "input" });
    expect(nonStringChoices(schema, "tool")).toEqual(["tool.properties.days.anyOf[0].const", "tool.properties.days.anyOf[1].const", "tool.properties.on.const"]);
  });

  it("should offer only string choices in every tool's input, because Gemini refuses a request that lists any other", async () => {
    const { tools } = await connect("full");
    expect(tools.flatMap((tool) => nonStringChoices(tool.inputSchema, tool.name))).toEqual([]);
  });
});

describe("tool annotations", () => {
  it("should annotate every tool with explicit read-only, destructive, and open-world flags when access is full", async () => {
    const { tools } = await connect("full");
    expect(tools.length).toBe(Object.keys(toolAccess).length);
    for (const tool of tools) {
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.openWorldHint, tool.name).toBe("boolean");
    }
  });

  it("should mark open world exactly the tools that can share an artifact by link or publicly when it is listed", async () => {
    const { tools } = await connect("full");
    const openWorld = tools.filter((tool) => tool.annotations?.openWorldHint === true).map((tool) => tool.name).sort();
    expect(openWorld).toEqual(["artifacts_create", "artifacts_update"]);
  });

  it("should mark open world every tool whose input sets visibility or comments when it is listed", async () => {
    const { tools } = await connect("full");
    for (const tool of tools) {
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      const widensAudience = properties.includes("visibility") || properties.includes("comments");
      expect(tool.annotations?.openWorldHint, tool.name).toBe(widensAudience);
    }
  });

  it("should mark exactly the read-only tool set read-only when access is full", async () => {
    const { tools } = await connect("full");
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name).sort();
    expect(readOnly).toEqual(readOnlyTools);
  });

  it("should say whether each write tool is destructive and idempotent when it is listed", async () => {
    const { tools } = await connect("full");
    for (const tool of tools.filter((item) => item.annotations?.readOnlyHint === false)) {
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.idempotentHint, tool.name).toBe("boolean");
    }
  });

  it("should mark the tools that delete or replace something destructive", async () => {
    const { tools } = await connect("full");
    const destructive = tools.filter((tool) => tool.annotations?.destructiveHint === true).map((tool) => tool.name).sort();
    expect(destructive).toEqual(["artifacts_delete", "artifacts_restore_version", "artifacts_update", "canvas_frame_delete", "canvas_frame_save", "canvas_frame_update", "comment_delete", "comment_update", "files_delete", "files_replace", "page_files_publish"]);
  });

  it("should mark the tools whose repeat changes nothing more idempotent", async () => {
    const { tools } = await connect("full");
    const idempotent = tools.filter((tool) => tool.annotations?.idempotentHint === true).map((tool) => tool.name).sort();
    expect(idempotent).toEqual(["artifacts_delete", "canvas_frame_delete", "canvas_frame_save", "canvas_frame_update", "comment_delete", "files_attach", "files_delete", "files_finalize", "inbox_mark_read"]);
  });

  it("should list only tools marked read-only, not destructive, and closed world when access is read-only", async () => {
    const { tools } = await connect("read");
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(false);
    }
  });
});

describe("toolAnnotations", () => {
  it("should throw when a tool has no access level", () => {
    expect(() => toolAnnotations("artifacts_new_thing")).toThrow(/no access level/);
  });

  it("should give write traits to exactly the write tools", () => {
    const writes = Object.entries(toolAccess).filter(([, level]) => level === "write").map(([name]) => name).sort();
    expect(Object.keys(writeTraits).sort()).toEqual(writes);
  });

  it("should never mark a write tool read-only, or a read tool writable", () => {
    for (const [name, level] of Object.entries(toolAccess)) expect(toolAnnotations(name).readOnlyHint, name).toBe(level === "read");
  });
});
