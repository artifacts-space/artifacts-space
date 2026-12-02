"use client";

import { useTheme } from "next-themes";

import { themeOptions } from "@/components/theme-choice-options";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { isThemeChoice, themeChoices, toThemeChoice } from "@/lib/theme-choice";

/**
 * "Theme" in a dropdown menu: System, Light, or Dark, as a submenu of radio
 * items, so the arrow keys reach it like every other item. It sets the same
 * stored choice as ThemeSwitcher, and the menu stays open so the page is seen
 * to change. A menu's popup is drawn only while it is open, after hydration,
 * so the stored choice is known whenever this draws.
 */
export function ThemeMenu() {
  const { theme, setTheme } = useTheme();
  const choice = toThemeChoice(theme);
  const { name: currentName, Icon: CurrentIcon } = themeOptions[choice];
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="py-2">
        <CurrentIcon aria-hidden /> Theme
        {/* The icon is decorative, so screen readers hear the current choice here. */}
        <span className="sr-only">: {currentName}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-40">
        <DropdownMenuRadioGroup value={choice} onValueChange={(next: unknown) => { if (isThemeChoice(next)) setTheme(next); }}>
          {themeChoices.map((value) => {
            const { name, Icon } = themeOptions[value];
            return (
              <DropdownMenuRadioItem key={value} value={value} className="py-1.5">
                <Icon aria-hidden /> {name}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
