"use client";

import { IconAlertTriangle, IconArrowsHorizontal, IconCheck, IconCode, IconDots, IconHistory, IconLink, IconLoader2, IconPaperclip, IconRefresh } from "@tabler/icons-react";
import { toast } from "sonner";

import { COPY_LINK_LABEL } from "@/components/copy-button";
import { HarnessMenu } from "@/components/harness/harness-menu";
import type { HarnessControl } from "@/components/harness/use-artifact-harness";
import { VersionHistory } from "@/components/history/version-history";
import { ThemeMenu } from "@/components/theme-menu";
import { Button } from "@/components/ui/button";
import { useCopyToClipboard } from "@/components/use-copy-to-clipboard";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FULL_WIDTH_LABEL } from "@/lib/page-width/rules";
import { siteDefaultTheme } from "@/lib/themes/resolve";
import type { Theme } from "@/lib/themes/schema";
import { themeChromeProps } from "@/lib/themes/style";
import { cn } from "@/lib/utils";

import { type CsvDownloadSetting, CsvDownloadItem } from "./csv-download-item";
import { usePageEditorChrome, useWaitingChrome, type PageEditorChrome, type WaitingChromeInput } from "./page-editor-chrome";
import { idleSave, type SaveIndicatorState, type SaveTone } from "./save-indicator-rules";
import type { PageFullWidthControl } from "./use-page-full-width";

const toneIcons: Record<Exclude<SaveTone, "idle">, React.ReactNode> = {
  saving: <IconLoader2 aria-hidden className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none sm:hidden" />,
  saved: <IconCheck aria-hidden className="size-3.5 shrink-0 sm:hidden" />,
  problem: <IconAlertTriangle aria-hidden className="size-3.5 shrink-0 text-tone-warning" />,
};

/**
 * The quiet "Saving… / Saved" beside the More menu, or why the latest
 * change is not saved. On phones it is an icon and the words stay for
 * screen readers; the full text is also the tooltip, so a long reason never
 * pushes the header onto two lines.
 */
function SaveIndicator({ save }: { save: SaveIndicatorState }) {
  const { tone, label } = save;
  return (
    <span
      role="status"
      aria-live="polite"
      data-slot="save-indicator"
      data-tone={tone}
      title={label ?? undefined}
      className={cn("flex min-w-0 items-center gap-1.5 text-xs", tone === "problem" ? "text-foreground" : "text-muted-foreground")}
    >
      {tone === "idle" ? null : toneIcons[tone]}
      {/* On phones an icon tells the state; from sm the words do, with the warning icon kept for problems. */}
      <span className="truncate max-sm:sr-only sm:max-w-48 lg:max-w-72">{label}</span>
    </span>
  );
}

interface MoreMenuProps {
  chrome: PageEditorChrome | null;
  onHistory: () => void;
  theme: Theme | null;
  /** False for a CSV, which is always full width, so the menu leaves Full width out. */
  widthSetting: boolean;
  /** "Allow CSV download", for the author and the team's owners and admins only; null hides it. */
  csvDownload: CsvDownloadSetting | null;
}

/**
 * Why the latest change is not saved, at the top of the menu, and "Try
 * saving again" after a failed save. On phones the header shows only a
 * warning icon and touch screens have no tooltips, so the reason is here.
 */
function SaveProblemItems({ save }: { save: SaveIndicatorState | undefined }) {
  if (save?.tone !== "problem" || !save.label) return null;
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel data-slot="save-problem" className="flex items-start gap-1.5 text-foreground">
          <IconAlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-tone-warning" /> <span>{save.label}</span>
        </DropdownMenuLabel>
      </DropdownMenuGroup>
      {save.onRetry ? <DropdownMenuItem onClick={save.onRetry} className="py-2"><IconRefresh /> Try saving again</DropdownMenuItem> : null}
      <DropdownMenuSeparator />
    </>
  );
}

/**
 * The "Full width" checkbox; it is disabled while the editable copy loads
 * or a change saves and the page catches up, with a spinner and a spoken
 * "please wait" only while that wait can end. The tick moves only when the
 * page has the new width.
 */
function FullWidthItem({ control, shown }: { control: PageFullWidthControl | undefined; shown: boolean }) {
  if (!control || !shown) return null;
  const { busy } = control;
  return (
    <DropdownMenuCheckboxItem checked={control.checked} disabled={control.pending} aria-busy={busy} aria-label={busy ? `${FULL_WIDTH_LABEL}, please wait` : FULL_WIDTH_LABEL} onCheckedChange={control.onChange} className="py-2">
      {busy ? <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <IconArrowsHorizontal aria-hidden />} {FULL_WIDTH_LABEL}
    </DropdownMenuCheckboxItem>
  );
}

/** "View source" or "Hide source"; disabled until the editable copy has loaded. */
function SourceItem({ source }: { source: PageEditorChrome["source"] | undefined }) {
  return (
    <DropdownMenuItem onClick={source?.onToggle} disabled={!source} className="py-2">
      <IconCode /> {source?.open ? "Hide source" : "View source"}
    </DropdownMenuItem>
  );
}

/** "Attach file", once the editable copy has loaded, for a format that keeps attachments beside its content. */
function AttachItem({ attach }: { attach: PageEditorChrome["attach"] | undefined }) {
  return attach ? <DropdownMenuItem onClick={attach.run} className="py-2"><IconPaperclip /> {attach.label}</DropdownMenuItem> : null;
}

/** "Made with", once the editable copy has loaded. */
function HarnessItem({ control }: { control: HarnessControl | null | undefined }) {
  return control ? <HarnessMenu control={control} /> : null;
}

/**
 * "Copy link": the page's own address, without its query and fragment. On
 * the artifact page that is /artifact/<id>, the link every reader and
 * every agent's tool opens.
 */
function CopyLinkItem() {
  const { copy } = useCopyToClipboard();
  const copyLink = () => { void copy(`${window.location.origin}${window.location.pathname}`).then((done) => { if (done) toast.success("Copied the link."); }); };
  return <DropdownMenuItem onClick={copyLink} className="py-2"><IconLink /> {COPY_LINK_LABEL}</DropdownMenuItem>;
}

/** The page header's "⋯": why a change is not saved (and Try again after a failed save), Copy link, Full width (not for a CSV), History, View source, Attach file (where the format keeps attachments), Made with, and Theme (System, Light, or Dark, the same choice as the footer's switch). Disabled until the editor is ready. */
function MoreMenu({ chrome, onHistory, theme, widthSetting, csvDownload }: MoreMenuProps) {
  // Menus open in a layer above the page, so the popup takes the artifact theme's colors itself, like the header around its button.
  const popup = themeChromeProps(theme ?? siteDefaultTheme());
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More actions" disabled={!chrome} />}>
        <IconDots />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("w-60", popup.modeClass)} style={popup.style}>
        <SaveProblemItems save={chrome?.save} />
        <CopyLinkItem />
        <FullWidthItem control={chrome?.fullWidth} shown={widthSetting} />
        <CsvDownloadItem setting={csvDownload} />
        <DropdownMenuItem onClick={onHistory} className="py-2"><IconHistory /> History</DropdownMenuItem>
        <SourceItem source={chrome?.source} />
        <AttachItem attach={chrome?.attach} />
        <HarnessItem control={chrome?.harness} />
        {/* The reader's own light or dark choice, apart from the artifact's settings above. */}
        <DropdownMenuSeparator />
        <ThemeMenu />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The editing controls at the end of the artifact page's header, for people
 * who may edit it: the save status and the More menu. The page renders it
 * only for editors, so readers get no "⋯" at all. It reads what the editor
 * publishes (page-editor-chrome.tsx); until then it works from `waiting`
 * (the server's data), or without it holds its place, disabled, so the
 * header never shifts. History opens the same dialog as in
 * /app, and the menu returns focus to its button when it closes.
 */
export function ArtifactHeaderMenu({ theme = null, waiting = null, widthSetting = true, csvDownload = null }: { theme?: Theme | null; waiting?: WaitingChromeInput | null; widthSetting?: boolean; csvDownload?: CsvDownloadSetting | null }) {
  // What the editor published, or, until it does, the controls the server data allows.
  const fromServer = useWaitingChrome(waiting, "");
  const chrome = usePageEditorChrome() ?? fromServer;
  if (!chrome) {
    return (
      <>
        <SaveIndicator save={idleSave} />
        <MoreMenu chrome={null} onHistory={noHistory} theme={theme} widthSetting={widthSetting} csvDownload={csvDownload} />
      </>
    );
  }
  return (
    <>
      <SaveIndicator save={chrome.save} />
      <VersionHistory {...chrome.history} trigger={(openHistory) => <MoreMenu chrome={chrome} onHistory={openHistory} theme={theme} widthSetting={widthSetting} csvDownload={csvDownload} />} />
    </>
  );
}

const noHistory = () => undefined;
