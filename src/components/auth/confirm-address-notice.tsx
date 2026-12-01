"use client";

import { IconLoader2, IconMail } from "@tabler/icons-react";
import { useId, useState } from "react";

import { sendConfirmationLinkAction } from "@/app/confirm-email/actions";
import { Button } from "@/components/ui/button";

const genericError = "Something went wrong. Check your connection and try again.";

type SendState = { kind: "idle" } | { kind: "sending" } | { kind: "sent"; text: string } | { kind: "failed"; text: string };

/**
 * Tells an account whose address is not confirmed that it must confirm it
 * before it can do `purpose`, with a button that emails a sign-in link to
 * its own address (sendConfirmationLinkAction). Following the link confirms
 * the address and comes back to `returnTo`. The same card as the
 * invitation notice's "Confirm your email" (invitation-notice.tsx).
 */
export function ConfirmAddressNotice({ email, purpose, returnTo }: { email: string; purpose: string; returnTo: string }) {
  const titleId = useId();
  const [state, setState] = useState<SendState>({ kind: "idle" });

  async function send() {
    setState({ kind: "sending" });
    try {
      const result = await sendConfirmationLinkAction(returnTo);
      if (!result.success) {
        setState({ kind: "failed", text: result.error });
        return;
      }
      const text = result.data.alreadyConfirmed ? "Your email is confirmed. Reload the page and try again." : `We sent a sign-in link to ${result.data.email}. Open it to confirm your email and come back here.`;
      setState({ kind: "sent", text });
    } catch {
      setState({ kind: "failed", text: genericError });
    }
  }

  return (
    <section aria-labelledby={titleId} data-slot="confirm-address-notice" className="card-surface px-5 py-4">
      <h2 id={titleId} className="text-md font-medium">Confirm your email to {purpose}</h2>
      <p className="mt-1 mb-3 max-w-prose text-sm leading-5 text-muted-foreground">
        This account has not confirmed {email} yet. Open the sign-in link we email to that address, then try again.
      </p>
      {state.kind === "sent" ? null : (
        <Button size="sm" disabled={state.kind === "sending"} onClick={() => void send()}>
          {state.kind === "sending" ? <IconLoader2 className="animate-spin" /> : <IconMail />} Email me a sign-in link
        </Button>
      )}
      {/* Always present, so the sent message is announced when it fills in. */}
      <p role="status" className="text-sm leading-5 empty:hidden">{state.kind === "sent" ? state.text : ""}</p>
      {state.kind === "failed" ? <p role="alert" className="mt-2 text-sm leading-5 text-destructive">{state.text}</p> : null}
    </section>
  );
}
