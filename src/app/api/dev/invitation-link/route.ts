import { z } from "zod";

import { isDevSignInEnabled } from "@/lib/auth/dev-user";
import { isSendirConfigured } from "@/lib/sendir";
import { takeDevInvitationLink } from "@/lib/teams/invitation-email";

const emailSchema = z.email().max(320);

/**
 * Development only: the last team invitation link "sent" to an address,
 * which the dev server keeps instead of emailing it (invitation-email.ts),
 * so local checks can open the invitation as the invited person would.
 * Returns it once, as text. Off in every build, and while Sendir keys are
 * set, because then the link was really emailed.
 */
export function GET(request: Request) {
  if (!isDevSignInEnabled) return new Response("Not found", { status: 404 });
  if (isSendirConfigured()) return new Response("Invitation links are emailed while Sendir keys are set.", { status: 409 });
  const email = emailSchema.safeParse(new URL(request.url).searchParams.get("email"));
  if (!email.success) return new Response("Name an email address with ?email=.", { status: 400 });
  const link = takeDevInvitationLink(email.data);
  if (!link) return new Response("No invitation link was kept for that address.", { status: 404 });
  return new Response(link, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
