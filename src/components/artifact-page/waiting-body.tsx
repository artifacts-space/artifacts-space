import { highlightCode } from "#syntax-highlight";

import { prettyJson } from "@/lib/pretty-json";

import { InlineBody } from "./inline-fields";
import { lockedReadCopy, type BodyReadCopy } from "./page-lock-rules";

/*
 * No "use client": the artifact page renders this on the server, where
 * `#syntax-highlight` is the real highlighter, and the editor fixture
 * renders it in the browser, where it is not.
 */

/** JSON with the lines of its pretty print as this side colors them: the server does, a browser bundle has no highlighter. */
function withColors(read: BodyReadCopy): BodyReadCopy {
  if (read.kind !== "json") return read;
  const pretty = prettyJson(read.content);
  const lines = pretty === null ? null : highlightCode(pretty, "json");
  return lines ? { ...read, lines } : read;
}

interface WaitingBodyProps {
  /** Whether this viewer may edit, and the approved version they are served (null for the latest save). */
  viewer: { canEdit: boolean; versionId: string | null };
  /** The artifact as the server read it for this viewer. */
  copy: BodyReadCopy;
  canComment?: boolean;
  /** The server's own view of the body. Not drawn, and so not sent, when the body is drawn from the copy. */
  children: React.ReactNode;
}

/**
 * The artifact page's body, as it waits for editing to unlock: the one
 * place that decides it (lockedReadCopy), for the page (LinkableBody) and
 * for the editor fixture, so the fixture's tests in CI read the page's own
 * wiring. A viewer who may edit a format that keeps its rendered view gets
 * the body drawn from the copy, where the unlocked page draws it; everyone
 * else gets the server's view (`children`).
 */
export function WaitingBody({ viewer, copy, canComment = false, children }: WaitingBodyProps) {
  const read = lockedReadCopy(viewer, copy);
  if (!read) return <InlineBody canComment={canComment}>{children}</InlineBody>;
  return <InlineBody canComment={canComment} read={withColors(read)} />;
}
