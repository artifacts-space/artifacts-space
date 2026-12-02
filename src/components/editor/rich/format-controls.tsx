"use client";

import { IconBold, IconCheck, IconCode, IconExternalLink, IconItalic, IconLink, IconLinkOff, IconStrikethrough, IconX, type Icon } from "@tabler/icons-react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useId, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { externalLinkRel } from "@/lib/link-policy";
import { cn } from "@/lib/utils";

import { readLinkInput } from "./link-input";
import { applePlatform, openableLinkHref } from "./link-open";

interface ToolButtonProps {
  icon: Icon;
  label: string;
  shortcut?: string;
  /** The shortcut for assistive technology: its `aria-keyshortcuts` value, and its keys in words, read as the button's description. */
  announcedShortcut?: { aria: string; words: string } | undefined;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/** An icon button for editor menus, with its name and shortcut in a tooltip. */
export function ToolButton({ icon: ButtonIcon, label, shortcut, announcedShortcut, active = false, disabled = false, onPress }: ToolButtonProps) {
  const descriptionId = useId();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={active}
            aria-keyshortcuts={announcedShortcut?.aria}
            aria-describedby={announcedShortcut ? descriptionId : undefined}
            disabled={disabled}
            onMouseDown={(event) => { event.preventDefault(); }}
            onClick={onPress}
            className={cn(active && "bg-muted text-foreground")}
          />
        }
      >
        <ButtonIcon aria-hidden />
        {/* Read as the description only: a hidden element still names what points at it. */}
        {announcedShortcut ? <span id={descriptionId} hidden>{`Shortcut: ${announcedShortcut.words}`}</span> : null}
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  );
}

const mod = applePlatform ? "⌘" : "Ctrl+";

/** How a link in the text opens without the menu: ⌘-click on Apple systems, Ctrl+click elsewhere (clickOpensLink). */
export const linkClickShortcut = `${mod}click`;

function useMarks(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      strike: current.isActive("strike"),
      code: current.isActive("code"),
      link: current.isActive("link"),
    }),
  });
}

/** Bold, italic, strikethrough, inline code, and link, for the selection. */
export function FormatButtons({ editor, onLink }: { editor: Editor; onLink: () => void }) {
  const marks = useMarks(editor);
  return (
    <>
      <ToolButton icon={IconBold} label="Bold" shortcut={`${mod}B`} active={marks.bold} onPress={() => { editor.chain().focus().toggleBold().run(); }} />
      <ToolButton icon={IconItalic} label="Italic" shortcut={`${mod}I`} active={marks.italic} onPress={() => { editor.chain().focus().toggleItalic().run(); }} />
      <ToolButton icon={IconStrikethrough} label="Strikethrough" shortcut={`${mod}⇧S`} active={marks.strike} onPress={() => { editor.chain().focus().toggleStrike().run(); }} />
      <ToolButton icon={IconCode} label="Code" shortcut={`${mod}E`} active={marks.code} onPress={() => { editor.chain().focus().toggleCode().run(); }} />
      <ToolButton icon={IconLink} label={marks.link ? "Edit link" : "Link"} shortcut={`${mod}K`} active={marks.link} onPress={onLink} />
      <OpenLinkButton editor={editor} />
    </>
  );
}

/** The address of the link at the cursor or selection when it may open (openableLinkHref), else null. */
export function useOpenableLink(editor: Editor): string | null {
  return useEditorState({
    editor,
    selector: ({ editor: current }) => (current.isActive("link") ? openableLinkHref(current.getAttributes("link").href) : null),
  });
}

/**
 * Opens the link at the cursor or selection in a new tab. It is a real link
 * (`target="_blank"`, `rel` as every link from artifact content), so it opens
 * the way any link does. Shown only while the cursor is in a link that may
 * open: http, https, mailto, or an upload.
 */
export function OpenLinkButton({ editor }: { editor: Editor }) {
  const href = useOpenableLink(editor);
  if (!href) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={href}
            target="_blank"
            rel={externalLinkRel}
            aria-label="Open link (opens in a new tab)"
            // Keeps the cursor in the text, so the menu stays put.
            onMouseDown={(event) => { event.preventDefault(); }}
            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
          />
        }
      >
        <IconExternalLink aria-hidden />
      </TooltipTrigger>
      <TooltipContent>
        Open link
        <span className="text-background/70">{linkClickShortcut}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function currentHref(editor: Editor): string {
  const href: unknown = editor.getAttributes("link").href;
  return typeof href === "string" ? href : "";
}

/** Applies a typed link to the selection, or the whole link under the cursor. */
function applyLink(editor: Editor, href: string) {
  const chain = editor.chain().focus();
  if (editor.state.selection.empty && editor.isActive("link")) chain.extendMarkRange("link");
  chain.setLink({ href }).run();
}

function removeLink(editor: Editor) {
  editor.chain().focus().extendMarkRange("link").unsetLink().run();
}

/**
 * Edits the link on the selection. Enter applies, Escape cancels, and an
 * empty field removes the link. Unsafe URLs such as `javascript:` are refused
 * with a message, never applied.
 */
export function LinkEditor({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const [value, setValue] = useState(() => currentHref(editor));
  const [error, setError] = useState("");
  const hasLink = editor.isActive("link");
  const errorId = useId();

  function submit() {
    const result = readLinkInput(value);
    if (result.kind === "invalid") {
      setError("Use a web or email link, such as https://example.com.");
      return;
    }
    if (result.kind === "remove") removeLink(editor);
    else applyLink(editor, result.href);
    onDone();
  }

  function cancel() {
    editor.commands.focus();
    onDone();
  }

  return (
    <div className="flex w-[min(22rem,calc(100vw-24px))] flex-col gap-1 p-0.5">
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={value}
          onChange={(event) => { setValue(event.target.value); setError(""); }}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); submit(); }
            if (event.key === "Escape") { event.preventDefault(); cancel(); }
          }}
          placeholder="Paste or type a link"
          aria-label="Link address"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-8 min-w-0 flex-1"
        />
        <ToolButton icon={IconCheck} label="Apply link" onPress={submit} />
        {hasLink ? <ToolButton icon={IconLinkOff} label="Remove link" onPress={() => { removeLink(editor); onDone(); }} /> : null}
        <ToolButton icon={IconX} label="Cancel" onPress={cancel} />
      </div>
      {error ? <p id={errorId} role="alert" className="px-1 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
