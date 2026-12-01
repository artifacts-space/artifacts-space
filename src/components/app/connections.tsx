"use client";

import { IconKey, IconLoader2, IconPlus, IconTrash } from "@tabler/icons-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  createTokenAction,
  revokeTokenAction,
  type ApiTokenDto,
} from "@/app/(workspace)/app/connections/actions";
import { ConnectedApps } from "@/components/app/connected-apps";
import { McpToolsTable } from "@/components/app/mcp-tools-table";
import { ConfirmDialog, useConfirm } from "@/components/confirm-dialog";
import { ConnectionHarness } from "@/components/harness/connection-harness";
import { HarnessIcon } from "@/components/harness/harness-icon";
import { CodeSnippet, CommandSnippet } from "@/components/code/code-snippet";
import { DesktopAppInstalls } from "@/components/setup/desktop-app-installs";
import { SkillInstall } from "@/components/setup/skill-install";
import { TokenRevealDialog } from "@/components/tokens/token-reveal-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { docsHref } from "@/lib/docs/pages";
import type { ConnectedApp } from "@/lib/oauth/clients";
import { desktopApps } from "@/lib/setup/client-installs";
import { DEFAULT_INSTRUCTION_LINE } from "@/lib/setup/default-routing";
import { claudeMcpAddOAuthCommand, mcpConfigJson, mcpOAuthConfigJson, TOKEN_PLACEHOLDER } from "@/lib/setup/mcp-config";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function Connections({
  initialTokens,
  initialApps,
  origin,
  notice,
}: {
  initialTokens: ApiTokenDto[];
  initialApps: ConnectedApp[];
  origin: string;
  /** Shown under the heading: why new tokens and apps cannot be added yet, when that is so. */
  notice?: ReactNode;
}) {
  const [tokens, setTokens] = useState(initialTokens);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState("");
  const [revoking, setRevoking] = useState<string | null>(null);
  const confirmRevoke = useConfirm("revokeToken");

  const config = mcpConfigJson(origin);

  async function create(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    const result = await createTokenAction(name);
    setCreating(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    setTokens((current) => [result.data.record, ...current]);
    setNewToken(result.data.token);
    setName("");
  }

  /** Revokes one token. Resolves true once it no longer works. */
  async function revoke(id: string) {
    setRevoking(id);
    try {
      const result = await revokeTokenAction(id);
      if (!result.success) {
        toast.error(result.error);
        return false;
      }
      setTokens((current) => current.filter((token) => token.id !== id));
      toast.success("Token revoked.");
      return true;
    } catch {
      toast.error("Something went wrong. Check your connection and try again.");
      return false;
    } finally {
      setRevoking(null);
    }
  }

  return (
    <main className="mx-auto w-full max-w-[1440px] p-4 py-8 sm:p-6 sm:py-10">
      <div className="mb-6">
        <h1 className="text-xl font-medium tracking-[-0.01em]">Connections</h1>
        <p className="mt-1 max-w-xl text-md leading-6 text-muted-foreground">
          One MCP endpoint for every client. Approve apps in the browser, or use a token where nobody can.
        </p>
      </div>
      {notice ? <div className="mb-6">{notice}</div> : null}

      <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
        <section className="card-surface overflow-hidden">
          <div className="border-b px-5 py-4">
            <h2 className="text-md font-medium">Connect a client</h2>
            <p className="mt-1 text-sm text-muted-foreground">Add it to your app, then approve it in your browser. No token to copy.</p>
          </div>
          <div className="grid gap-5 p-5">
            <div className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Desktop apps</h3>
              <DesktopAppInstalls origin={origin} apps={desktopApps} className="mt-2" />
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Cursor opens with the server filled in. Claude Desktop takes its connectors from your Claude account, so its button opens claude.ai with the form filled in. Codex and Grok Bot have no install link yet, so their buttons open the steps in the docs.
              </p>
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Claude Code</h3>
              <CommandSnippet command={claudeMcpAddOAuthCommand(origin)} className="mt-2" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-medium text-muted-foreground">Other clients</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                For any client that supports OAuth, add this to mcp.json. <Link href={docsHref("clients")} className="underline underline-offset-2">Steps for every client</Link>.
              </p>
              <CodeSnippet title="mcp.json" language="json" code={mcpOAuthConfigJson(origin)} className="mt-2" />
            </div>
          </div>
          <div className="border-t px-5 py-4">
            <h3 className="text-md font-medium">CI and headless use</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Where nobody can approve in a browser, send a token instead. Replace <code className="font-mono">{TOKEN_PLACEHOLDER}</code> with a token from this page, and keep it out of source control.
            </p>
            <CodeSnippet title="mcp.json" language="json" code={config} className="mt-3" />
          </div>
          <div className="border-t px-5 py-4">
            <h3 className="text-md font-medium">Agent skill</h3>
            <div className="mt-2">
              <SkillInstall intro="Teach your agent when to save, update, and share artifacts." />
            </div>
          </div>
          <div className="border-t px-5 py-4">
            <h3 className="text-md font-medium">Make it the default</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              Add this line to <code className="font-mono">~/.claude/CLAUDE.md</code> or your project&apos;s <code className="font-mono">AGENTS.md</code>, and your agent saves docs, plans, and reports here every time. <Link href={docsHref("clients", "default")} className="underline underline-offset-2">Where each agent reads it</Link>.
            </p>
            <CodeSnippet title="Add this line" code={DEFAULT_INSTRUCTION_LINE} wrap className="mt-3" />
          </div>
          <div className="border-t px-5 py-4">
            <h3 className="text-md font-medium">Tools</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">What your agent can do once connected.</p>
            <McpToolsTable />
          </div>
        </section>

        <div className="grid h-fit gap-6">
        <ConnectedApps initialApps={initialApps} />
        <section className="card-surface h-fit overflow-hidden">
          <div className="border-b px-5 py-4">
            <h2 className="text-md font-medium">Access tokens</h2>
            <p className="mt-1 text-sm text-muted-foreground">For CI and headless clients. Use one token per client or device so you can revoke them separately.</p>
          </div>
          <form onSubmit={(event) => void create(event)} noValidate className="border-b p-5">
            <Label htmlFor="token-name">Token name</Label>
            <div className="mt-2 flex gap-2">
              <Input id="token-name" value={name} onChange={(event) => { setName(event.target.value); }} maxLength={80} placeholder="Claude Code on laptop" className="h-9 min-w-0" />
              <Button type="submit" disabled={creating || !name.trim()} size="lg" className="px-3" aria-label="Create token">
                {creating ? <IconLoader2 className="animate-spin" /> : <IconPlus />}
              </Button>
            </div>
          </form>
          <div className="p-2">
            {tokens.length === 0 ? (
              <div className="px-4 py-10 text-center text-md text-muted-foreground">
                <p>No tokens yet.</p>
                <p className="mt-1 text-sm">Create one to connect your first client.</p>
              </div>
            ) : (
              <ul>
                {tokens.map((token) => (
                  <li key={token.id} className="flex items-start gap-3 rounded-sm px-3 py-2.5 hover:bg-muted/60">
                    <span className="flex h-6 shrink-0 items-center text-muted-foreground">
                      {token.harness ? <HarnessIcon id={token.harness.override ?? token.harness.detected} /> : <IconKey className="size-3.5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-md font-medium">{token.name}</p>
                      <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{token.prefix}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {token.lastUsedAt ? `Last used ${dateFormat.format(new Date(token.lastUsedAt))}` : "Never used"}
                      </p>
                      {token.harness ? <ConnectionHarness target={{ kind: "api-token", tokenId: token.id }} harness={token.harness} name={token.name} onSaved={(override) => { setTokens((current) => current.map((item) => (item.id === token.id && item.harness ? { ...item, harness: { ...item.harness, override } } : item))); }} /> : null}
                    </div>
                    <Button variant="ghost" size="icon-sm" disabled={revoking !== null} onClick={() => { confirmRevoke.request(() => revoke(token.id)); }} aria-label={`Revoke ${token.name}`} className="text-muted-foreground hover:text-destructive">
                      {revoking === token.id ? <IconLoader2 className="animate-spin" /> : <IconTrash />}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        </div>
      </div>

      <TokenRevealDialog token={newToken} origin={origin} onClose={() => { setNewToken(""); }} />

      <ConfirmDialog
        state={confirmRevoke.dialog}
        title="Revoke this token?"
        description="Any client using it loses access immediately. You can create a new token at any time."
        confirmLabel="Revoke"
      />
    </main>
  );
}
