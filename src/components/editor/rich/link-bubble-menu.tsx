"use client";

import { IconExternalLink, IconPencil } from "@tabler/icons-react";
import type { Editor } from "@tiptap/core";
import { BubbleMenu } from "@tiptap/react/menus";
import { useEffect, useRef } from "react";

import { externalLinkRel } from "@/lib/link-policy";

import { linkClickShortcut, ToolButton, useOpenableLink } from "./format-controls";
import { linkDisplay, openableLinkHref } from "./link-open";
import { floatingMenuClass } from "./slash-menu";

const pluginKey = "linkBubbleMenu";

/** The link element under the cursor, as a box to place the menu under. */
function linkReference(editor: Editor) {
  const { node } = editor.view.domAtPos(editor.state.selection.from);
  const element = node instanceof Element ? node : node.parentElement;
  const anchor = element?.closest("a[href]");
  if (!anchor || !editor.view.dom.contains(anchor)) return null;
  return { getBoundingClientRect: () => anchor.getBoundingClientRect() };
}

interface LinkBubbleMenuProps {
  editor: Editor;
  /** True while the link field is open (TextBubbleMenu), which this menu makes way for. */
  linkOpen: boolean;
  onLinkOpenChange: (open: boolean) => void;
}

/**
 * The menu under a link while the cursor rests in it, in a document that
 * can be edited: the link's address, which opens it in a new tab, and Edit
 * link. A click in a link only places the cursor, so its words stay
 * editable; this menu, or ⌘-click (Ctrl+click), opens it (link-open.ts).
 * Only links that may open show it (http, https, mailto, uploads). Hidden on
 * touch screens, whose toolbar has Open link instead.
 */
export function LinkBubbleMenu({ editor, linkOpen, onLinkOpenChange }: LinkBubbleMenuProps) {
  const href = useOpenableLink(editor);
  const linkOpenRef = useRef(linkOpen);
  useEffect(() => {
    linkOpenRef.current = linkOpen;
    // An editor put away with its page is destroyed; a new one runs this again (AGENTS.md, Next.js notes).
    if (editor.isDestroyed) return;
    // The link field takes the menu's place; this menu comes back with the next move of the cursor.
    if (linkOpen) editor.view.dispatch(editor.state.tr.setMeta(pluginKey, "hide"));
  }, [editor, linkOpen]);
  return (
    <BubbleMenu
      editor={editor}
      pluginKey={pluginKey}
      shouldShow={({ editor: current, from, to }) => {
        if (linkOpenRef.current || from !== to) return false;
        if (!current.isEditable || !current.isFocused || current.isActive("codeBlock")) return false;
        return current.isActive("link") && openableLinkHref(current.getAttributes("link").href) !== null;
      }}
      getReferencedVirtualElement={() => linkReference(editor)}
      options={{ placement: "bottom-start", offset: 6, flip: true, shift: { padding: 8 } }}
      className={floatingMenuClass}
      role="toolbar"
      aria-label="Link"
      data-slot="link-menu"
    >
      {href ? (
        <div className="flex items-center gap-0.5">
          <a
            href={href}
            target="_blank"
            rel={externalLinkRel}
            title={`Open link (${linkClickShortcut})`}
            // Keeps the cursor in the text, so the menu stays put.
            onMouseDown={(event) => { event.preventDefault(); }}
            className="inline-flex h-7 max-w-72 min-w-0 items-center gap-1.5 rounded-lg px-2 text-sm text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <IconExternalLink aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="sr-only">Open link: </span>
            <span className="truncate">{linkDisplay(href)}</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <ToolButton icon={IconPencil} label="Edit link" onPress={() => { onLinkOpenChange(true); }} />
        </div>
      ) : null}
    </BubbleMenu>
  );
}
