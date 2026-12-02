import { IconDeviceDesktop, IconMoon, IconSun, type Icon } from "@tabler/icons-react";

import type { ThemeChoice } from "@/lib/theme-choice";

/** How a control draws one theme choice. */
export interface ThemeOption {
  /** The word for the choice under a "Theme" heading: a menu's radio item. */
  name: string;
  /** The name of the choice where it stands alone as an icon: the switcher's radio. */
  label: string;
  Icon: Icon;
}

/**
 * Every theme choice as the switcher and the Theme menu draw it. Keyed by
 * the choice, so a choice added to `themeChoices` (src/lib/theme-choice.ts)
 * fails to compile here until it has its words and icon. Controls list the
 * choices with `themeChoices.map` and read this for each, so the order has
 * one home too.
 */
export const themeOptions: Record<ThemeChoice, ThemeOption> = {
  system: { name: "System", label: "System theme", Icon: IconDeviceDesktop },
  light: { name: "Light", label: "Light theme", Icon: IconSun },
  dark: { name: "Dark", label: "Dark theme", Icon: IconMoon },
};
