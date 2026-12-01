"use client";

import { IconLoader2 } from "@tabler/icons-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import { previewInvitationLinkAction, type InvitationLinkView } from "@/app/invitations/link-actions";
import { Button } from "@/components/ui/button";
import { readInvitationLinkToken } from "@/lib/teams/invitation-link-rules";
import { keepInvitationLinkToken, keptInvitationLinkToken, tabStore } from "@/lib/teams/invitation-link-tab-store";
import { withNextPath } from "@/lib/safe-next";

import { DeadLinkState, InvitationLinkContent } from "./invitation-link-view";
import { Body, Heading, invitationPath } from "./invitation-view";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
  };
}

/**
 * The link secret: in the address, else the one this tab kept; "" when
 * there is none, or null on the server, which never sees the fragment.
 * Once this tab keeps it (invitation-link-tab-store.ts), the secret leaves
 * the address bar and the history entry, and a reload in the same tab still
 * opens the link. A browser that refuses storage keeps it in the address.
 */
function useLinkToken(invitationId: string): string | null {
  const token = useSyncExternalStore(subscribeToHash, () => readInvitationLinkToken(window.location.hash) ?? keptInvitationLinkToken(tabStore(), invitationId) ?? "", () => null);
  useEffect(() => {
    const inAddress = readInvitationLinkToken(window.location.hash);
    if (!inAddress || !keepInvitationLinkToken(tabStore(), invitationId, inAddress)) return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }, [invitationId, token]);
  return token;
}

interface Preview {
  token: string;
  result: { ok: true; view: InvitationLinkView } | { ok: false; error: string };
}

/**
 * What the page shows: `opening` until it knows (the server never sees the
 * fragment), `session` for the signed-in view, `dead` for a signed-out
 * person whose link opens nothing, and `failed` or `link` once the link was read.
 */
type GateView = "opening" | "session" | "dead" | "failed" | "link";

function gateView(token: string | null, signedIn: boolean, preview: Preview | null): GateView {
  // No link: the signed-in view, or (signed out) the sign-in page, which the gate opens.
  if (token === "") return signedIn ? "session" : "opening";
  if (token === null || !preview) return "opening";
  if (!preview.result.ok) return "failed";
  if (preview.result.view.state !== "dead") return "link";
  return signedIn ? "session" : "dead";
}

/** Reads what the link opens, again whenever `attempt` changes. Only reads: nothing is used up. */
function useLinkPreview(invitationId: string, token: string | null, attempt: number): Preview | null {
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    if (!token) return;
    let current = true;
    previewInvitationLinkAction({ invitationId, token })
      .then((answer) => answer.success ? { ok: true as const, view: answer.data } : { ok: false as const, error: answer.error })
      .catch(() => ({ ok: false as const, error: "Something went wrong. Check your connection and try again." }))
      .then((result) => {
        if (current) setPreview({ token, result });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [invitationId, token, attempt]);
  return preview?.token === token ? preview : null;
}

/**
 * Shown until the browser has read the link. Without JavaScript nothing
 * would follow it, so a plain link goes where the page would have sent the
 * person: sign-in, or their teams.
 */
function Opening({ signedIn, signInPath }: { signedIn: boolean; signInPath: string }) {
  const [fallbackHref, fallbackLabel] = signedIn ? ["/teams", "Open your teams"] : [signInPath, "Sign in to see your invitation"];
  return (
    <>
      <p className="flex items-center gap-2 text-md text-muted-foreground">
        <IconLoader2 aria-hidden className="size-4 animate-spin" /> Opening your invitation…
      </p>
      <noscript>
        <p className="mt-3 text-md">
          <a className="underline underline-offset-4" href={fallbackHref}>{fallbackLabel}</a>
        </p>
      </noscript>
    </>
  );
}

function PreviewError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <>
      <Heading>We could not open this invitation</Heading>
      <Body>{error}</Body>
      <Button size="sm" onClick={onRetry}>Try again</Button>
    </>
  );
}

/**
 * The invitation page in the browser. A link from the invitation email
 * carries its secret in the fragment (invitation-link-rules.ts), which only
 * the browser sees, so this reads it and asks the server what it opens: one
 * press of Join then signs in and joins. Without a secret, or with one that
 * opens nothing, it shows the server's view for the signed-in person
 * (`children`), or sends a signed-out person to sign in as before.
 */
export function InvitationLinkGate({ invitationId, signedIn, children }: { invitationId: string; signedIn: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const token = useLinkToken(invitationId);
  const [attempt, setAttempt] = useState(0);
  const preview = useLinkPreview(invitationId, token, attempt);
  const signInPath = withNextPath("/sign-in", invitationPath(invitationId));

  useEffect(() => {
    if (token === "" && !signedIn) router.replace(signInPath);
  }, [token, signedIn, router, signInPath]);

  const reread = () => {
    setAttempt((count) => count + 1);
    router.refresh();
  };

  const view = gateView(token, signedIn, preview);
  const result = preview?.result;
  let content: React.ReactNode = <Opening signedIn={signedIn} signInPath={signInPath} />;
  if (view === "session") content = children;
  else if (view === "dead") content = <DeadLinkState invitationId={invitationId} />;
  else if (result && !result.ok) content = <PreviewError error={result.error} onRetry={reread} />;
  else if (view === "link" && result?.ok && token) content = <InvitationLinkContent invitationId={invitationId} token={token} view={result.view} onRefused={reread} />;

  return <div className="w-full max-w-[400px]">{content}</div>;
}
