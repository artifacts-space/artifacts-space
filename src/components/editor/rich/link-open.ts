import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

import { isAppleUserAgent } from "@/lib/apple-platform";
import { artifactLinkHref } from "@/lib/markdown/link-href";

/**
 * The address a link in the editor may open, or null: the read view's rule
 * (artifactLinkHref), so only http, https, and mailto links and this site's
 * uploads open, never `javascript:` or `data:`.
 */
export function openableLinkHref(href: unknown): string | null {
  return typeof href === "string" ? artifactLinkHref(href) : null;
}

/** The modifier keys of a click, as the editor reads them. */
export interface ClickKeys {
  metaKey: boolean;
  ctrlKey: boolean;
}

/** True on Apple systems, where ⌘ is the shortcut key and Ctrl+click is the secondary click. */
export const applePlatform = typeof navigator !== "undefined" && isAppleUserAgent(navigator.userAgent);

/**
 * True when a click on a link in the editor opens it: ⌘-click on Apple
 * systems, Ctrl+click elsewhere. A plain click places the cursor in the
 * link, so its words stay editable. On a Mac, Ctrl+click is the secondary
 * click (Safari still sends a click for it), so it never opens the link.
 */
export function clickOpensLink(keys: ClickKeys, apple: boolean): boolean {
  return apple ? keys.metaKey : keys.ctrlKey;
}

/**
 * The link to show for an address: no scheme, no trailing slash, and a
 * mail address on its own, so the link menu stays short.
 */
export function linkDisplay(href: string): string {
  if (href.startsWith("mailto:")) return href.slice("mailto:".length);
  return href.replace(/^https?:\/\//u, "").replace(/\/$/u, "");
}

/** Opens an address in a new tab, with no way back to this page (noopener, noreferrer). */
export function openLinkInNewTab(href: string): void {
  window.open(href, "_blank", "noopener,noreferrer");
}

/** The address of the link element a click landed on, inside the editor's text. */
function clickedLinkHref(target: EventTarget | null, root: HTMLElement): string | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!anchor || !root.contains(anchor)) return null;
  return openableLinkHref(anchor.getAttribute("href"));
}

/**
 * Opens a link in the text on ⌘-click (Ctrl+click off Apple systems), in a
 * new tab. The Link mark itself never opens on click (`openOnClick: false`
 * in markdown-schema.ts), so a plain click still puts the cursor in the
 * link.
 */
export const LinkOpen = Extension.create({
  name: "linkOpen",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("linkOpen"),
        props: {
          handleClick: (view, _pos, event) => {
            if (event.button !== 0 || !clickOpensLink(event, applePlatform)) return false;
            const href = clickedLinkHref(event.target, view.dom);
            if (!href) return false;
            event.preventDefault();
            openLinkInNewTab(href);
            return true;
          },
        },
      }),
    ];
  },
});
