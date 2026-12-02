import * as React from "react"
import { cn } from "cn"

/**
 * A key or a shortcut drawn as a key cap. Inside a tooltip it takes the
 * tooltip's colors (the tooltip styles `data-slot=kbd`). Hide it from screen
 * readers where the shortcut is also given in words (`aria-keyshortcuts`, a
 * description).
 */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none",
        "[[data-slot=tooltip-content]_&]:bg-background/20 [[data-slot=tooltip-content]_&]:text-background dark:[[data-slot=tooltip-content]_&]:bg-background/10",
        className
      )}
      {...props}
    />
  )
}

export { Kbd }
