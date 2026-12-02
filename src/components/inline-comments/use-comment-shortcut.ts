"use client";

import { useEffect } from "react";

import { isAppleUserAgent } from "@/lib/apple-platform";
import { isCommentShortcut } from "@/lib/comments/comment-shortcut-rules";

/**
 * Starts an inline comment on the selected words with the keyboard: ⌘⌥M on
 * Apple systems, Ctrl+Alt+M elsewhere (comment-shortcut-rules.ts), in the
 * editor and in the read view alike. `start` is the provider's
 * `startComment`, or null where the viewer may not comment: then nothing
 * listens. A press takes the keys from the browser (preventDefault) only
 * when it started a comment; with no words of this artifact selected it is
 * left alone, so the browser's own shortcut on those keys still works.
 */
export function useCommentShortcut(start: (() => boolean) | null): void {
  useEffect(() => {
    if (!start) return;
    const apple = isAppleUserAgent(navigator.userAgent);
    const onKeyDown = (event: KeyboardEvent) => {
      // Another artifact's comments on the page (or the editor) took these keys already.
      if (event.defaultPrevented || !isCommentShortcut(event, apple)) return;
      if (start()) event.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.removeEventListener("keydown", onKeyDown); };
  }, [start]);
}
