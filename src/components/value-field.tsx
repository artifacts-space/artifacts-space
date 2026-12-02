"use client";

import { IconEye, IconEyeOff } from "@tabler/icons-react";
import { useId, useRef, useState } from "react";

import { scrollStopProps, scrollStopRing } from "@/components/code/scroll-stop";
import { useScrollable } from "@/components/code/use-scrollable";
import { maskSecret } from "@/lib/setup/mask-secret";
import { cn } from "@/lib/utils";

import { CopyIconButton } from "./copy-icon-button";
import { IconButton } from "./icon-button";

/** The eye button that shows or hides a secret value. */
function RevealButton({ revealed, onToggle }: { revealed: boolean; onToggle: () => void }) {
  return (
    <IconButton label={revealed ? "Hide token" : "Show token"} pressed={revealed} onClick={onToggle} className="mx-1">
      {revealed ? <IconEyeOff /> : <IconEye />}
    </IconButton>
  );
}

/**
 * The value on its one line. While it is wider than the field it scrolls
 * sideways and is a tab stop named `name`, so the keyboard can scroll it
 * too; while it fits it is no tab stop (scroll-stop.ts).
 */
function ValueText({ value, masked, name }: { value: string; masked: boolean; name: string }) {
  const ref = useRef<HTMLElement>(null);
  const shown = masked ? maskSecret(value) : value;
  // The text is the box's only content, so a value shown or hidden is measured again by its key.
  const scrollable = useScrollable(ref, shown);
  return (
    <code
      ref={ref}
      {...scrollStopProps(scrollable, { label: name })}
      className={cn(
        "min-w-0 flex-1 overflow-x-auto py-2 pl-3 font-mono text-sm leading-5 whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        scrollStopRing,
        masked ? "select-none" : "select-all",
      )}
    >
      {shown}
    </code>
  );
}

/**
 * A long value people need to copy, such as a share link or a secret token,
 * on one line that never wraps. A long value scrolls sideways inside the
 * field, so the field never widens its container: while it scrolls, the
 * value is a tab stop named `valueName`, so the keyboard can scroll it too
 * (scroll-stop.ts). A `secret` value is masked until someone presses the eye
 * button. Copy always copies the full value.
 */
export function ValueField({
  value,
  label,
  secret = false,
  copyLabel = "Copy",
  valueName = "Value",
}: {
  value: string;
  /** A short mono label above the field, such as an environment variable name. */
  label?: string;
  secret?: boolean;
  copyLabel?: string;
  /** What the value is, in a word ("Link", "Token"): the name of the value's box while it scrolls sideways. */
  valueName?: string;
}) {
  const labelId = useId();
  const [revealed, setRevealed] = useState(false);
  const masked = secret && !revealed;
  const groupName = label ? { "aria-labelledby": labelId } : { "aria-label": copyLabel };

  return (
    <div className="grid min-w-0 gap-1.5">
      {label ? <p id={labelId} className="font-mono text-xs text-muted-foreground">{label}</p> : null}
      <div role="group" {...groupName} className="flex h-10 min-w-0 items-center rounded-md border bg-background/60">
        <ValueText value={value} masked={masked} name={valueName} />
        {secret ? <RevealButton revealed={revealed} onToggle={() => { setRevealed((current) => !current); }} /> : <span className="w-2 shrink-0" />}
        <div className="flex h-full shrink-0 items-center border-l px-1">
          <CopyIconButton value={value} label={copyLabel} />
        </div>
      </div>
    </div>
  );
}
