import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getEditableArtifact: vi.fn(), loadViewStats: vi.fn(), getTeamMembershipById: vi.fn() }));

vi.mock("@/lib/access", () => ({ getEditableArtifact: mocks.getEditableArtifact }));
vi.mock("@/lib/teams/queries", () => ({ getTeamMembershipById: mocks.getTeamMembershipById }));
vi.mock("@/lib/views/view-stats", () => ({ loadViewStats: mocks.loadViewStats }));

const { registerViewTools } = await import("./view-tools");

const publicId = "AbCdEfGhJkLmNpQrStUvWx";
const closers: (() => Promise<void>)[] = [];

async function connect(userId: string) {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  registerViewTools(server, userId, "read");
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

describe("artifacts_views", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.loadViewStats.mockResolvedValue({ days: 30, counting: true, totals: { views: 9, visitors: 4 }, daily: [], referrers: [] });
  });

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it("should return the counts when the agent may edit the artifact, even on a read-only connection", async () => {
    mocks.getEditableArtifact.mockResolvedValue({ id: "artifact-1", visibility: "public", userId: "agent-1", teamId: "team-1" });
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId } });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result.content)).toContain("\\\"views\\\": 9");
    expect(mocks.getEditableArtifact).toHaveBeenCalledWith("agent-1", { publicId });
  });

  it("should refuse an agent that cannot edit the artifact without reading any counts", async () => {
    mocks.getEditableArtifact.mockResolvedValue(null);
    const client = await connect("stranger-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/cannot see its views/);
    expect(mocks.loadViewStats).not.toHaveBeenCalled();
  });

  it("should return the counts when a teammate's role may see views", async () => {
    mocks.getEditableArtifact.mockResolvedValue({ id: "artifact-1", visibility: "public", userId: "author-1", teamId: "team-1" });
    mocks.getTeamMembershipById.mockResolvedValue({ roleKey: "agent", kind: "agent", capabilities: ["analytics.view"] });
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId } });
    expect(result.isError).toBeFalsy();
  });

  it("should refuse a teammate whose role may not see views, without reading any counts", async () => {
    mocks.getEditableArtifact.mockResolvedValue({ id: "artifact-1", visibility: "public", userId: "author-1", teamId: "team-1" });
    mocks.getTeamMembershipById.mockResolvedValue({ roleKey: "agent", kind: "agent", capabilities: [] });
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId } });
    expect(result.isError).toBe(true);
    expect(mocks.loadViewStats).not.toHaveBeenCalled();
  });

  it.each([365, 45, 30.5, 0])("should refuse %d days, a range other than 30 or 90, without reading the artifact", async (days) => {
    mocks.getEditableArtifact.mockResolvedValue({ id: "artifact-1", visibility: "public", userId: "agent-1", teamId: "team-1" });
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId, days } });
    expect(result.isError).toBe(true);
    expect(mocks.getEditableArtifact).not.toHaveBeenCalled();
    expect(mocks.loadViewStats).not.toHaveBeenCalled();
  });

  it("should say which ranges exist when the number is a whole one between them", async () => {
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId, days: 45 } });
    expect(JSON.stringify(result.content)).toMatch(/`days` is 30 or 90/);
  });

  it("should read 90 days when asked", async () => {
    mocks.getEditableArtifact.mockResolvedValue({ id: "artifact-1", visibility: "public", userId: "agent-1", teamId: "team-1" });
    const client = await connect("agent-1");
    const result = await client.callTool({ name: "artifacts_views", arguments: { id: publicId, days: 90 } });
    expect(result.isError).toBeFalsy();
    expect(mocks.loadViewStats).toHaveBeenCalledWith(expect.anything(), 90);
  });

  it("should name the ranges in the tool's description as the field does", async () => {
    const client = await connect("agent-1");
    const { tools } = await client.listTools();
    expect(tools[0]?.description).toContain("over the last 30 or 90 days (UTC)");
  });

  it("should list the range as a whole number, not as number choices", async () => {
    const client = await connect("agent-1");
    const { tools } = await client.listTools();
    expect(tools[0]?.inputSchema.properties?.days).toEqual({ type: "integer", minimum: 30, maximum: 90, default: 30, description: "30 or 90. Any other number is refused." });
  });
});
