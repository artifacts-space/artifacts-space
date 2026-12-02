import { kbdWords } from "@/lib/ui/display-words";

/*
 * The keyboard shortcut for Comment on selected words (#272): ⌘⌥M on Apple
 * systems, Ctrl+Alt+M elsewhere, as in other editors. Pure, so the browser
 * code only reads the event and the selection.
 */

/** A key press, as far as the comment shortcut reads it (a KeyboardEvent fits). */
export interface ShortcutPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  repeat: boolean;
}

/** How the shortcut is shown and named on this platform. */
export interface CommentShortcut {
  /** The keys one by one, as drawn: ["⌘", "⌥", "M"]. */
  keys: readonly string[];
  /** The keys as one label, the way the editor's other shortcuts are written: "⌘⌥M", "Ctrl+Alt+M". */
  label: string;
  /** The value of `aria-keyshortcuts`. */
  aria: string;
  /** The keys as words, for a screen reader: "Command Option M". */
  words: string;
}

const appleKeys = ["⌘", "⌥", "M"] as const;
const otherKeys = ["Ctrl", "Alt", "M"] as const;

/** The comment shortcut as shown and named on Apple systems (`apple`) or elsewhere. */
export function commentShortcut(apple: boolean): CommentShortcut {
  const keys = apple ? appleKeys : otherKeys;
  return {
    keys,
    label: apple ? keys.join("") : keys.join("+"),
    aria: apple ? "Meta+Alt+M" : "Control+Alt+M",
    words: kbdWords(keys),
  };
}

/** True when the press holds exactly the modifiers the shortcut takes on this platform: no Shift, and not the other platform's key. */
function holdsModifiers(press: ShortcutPress, apple: boolean): boolean {
  if (press.shiftKey || !press.altKey) return false;
  return apple ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey;
}

/**
 * True when the key is M. On Apple systems ⌘ is held, so nothing is typed,
 * and ⌥ turns `key` into another letter (⌥M is "µ"): the key's place (`code`)
 * counts too. Elsewhere only `key` counts: Ctrl+Alt is AltGr on many
 * keyboards, and when AltGr+M types a character (µ on a German keyboard),
 * `key` is that character, so typing it never starts a comment.
 */
function isKeyM(press: ShortcutPress, apple: boolean): boolean {
  if (press.key.toLowerCase() === "m") return true;
  return apple && press.code === "KeyM";
}

/**
 * True when a key press is the comment shortcut on this platform: ⌘⌥M on
 * Apple systems (`apple`), Ctrl+Alt+M elsewhere. A held key's repeats and
 * presses while an input method is composing text never are.
 */
export function isCommentShortcut(press: ShortcutPress, apple: boolean): boolean {
  if (press.isComposing || press.repeat) return false;
  return holdsModifiers(press, apple) && isKeyM(press, apple);
}
