import type { Locator, Page } from "@playwright/test";

/*
 * Page helpers for the inline comment checks: what the highlights cover,
 * selecting words, and where words are on screen. Shared by the fixture
 * checks (inline-comments.spec.ts) and the database ones
 * (inline-comments-db.spec.ts).
 */

/** The card a thread or a new comment opens in, at its words. */
export const card = (page: Page) => page.locator("[data-slot=inline-comment-card]");

/** The text each highlight covers: every open inline comment's words, and the open thread's. */
export function highlighted(page: Page) {
  return page.evaluate(() => {
    const words = (name: string) => [...(CSS.highlights.get(name) ?? [])].map((range) => (range as Range).toString().replace(/\s+/g, " "));
    return { marked: words("inline-comment"), open: words("inline-comment-active") };
  });
}

/** Selects `words` inside `scope` with the mouse's result: a selection over exactly those words. */
export async function select(scope: Locator, words: string) {
  await scope.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(text);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return;
    }
    throw new Error(`"${text}" is not in one text node`);
  }, words);
}

/** The middle of the first line box of `words` in `scope`, to click on the words themselves. */
export function pointOn(scope: Locator, words: string) {
  return scope.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(text);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const box = range.getClientRects().item(0);
      if (!box) break;
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, bottom: box.bottom, left: box.left };
    }
    throw new Error(`"${text}" is not on the page`);
  }, words);
}

/** Selects from the start of `from` to the end of `to` inside `scope`: a selection across marks, links, or blocks. */
export async function selectAcross(scope: Locator, from: string, to: string) {
  await scope.evaluate(
    (root, [first, last]) => {
      const find = (text: string) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = (node as Text).data.indexOf(text);
          if (at !== -1) return { node, at };
        }
        throw new Error(`"${text}" is not in one text node`);
      };
      const start = find(first);
      const end = find(last);
      const range = document.createRange();
      range.setStart(start.node, start.at);
      range.setEnd(end.node, end.at + last.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    },
    [from, to] as const,
  );
}

/**
 * Selects `words` inside `scope` the way a person does: presses the mouse at
 * the left edge of their first letter and lets go at the right edge of their
 * last. In the editor this is the selection prosemirror-view makes itself
 * (from 1.43 it handles mouse selection, not the browser).
 */
export async function dragAcross(page: Page, scope: Locator, words: string) {
  const ends = await scope.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(text);
      if (at === -1) continue;
      const letter = (offset: number) => {
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        return range.getBoundingClientRect();
      };
      const first = letter(at);
      const last = letter(at + text.length - 1);
      return { from: { x: first.left + 1, y: first.top + first.height / 2 }, to: { x: last.right - 1, y: last.top + last.height / 2 } };
    }
    throw new Error(`"${text}" is not in one text node`);
  }, words);
  await page.mouse.move(ends.from.x, ends.from.y);
  await page.mouse.down();
  await page.mouse.move(ends.to.x, ends.to.y, { steps: 8 });
  await page.mouse.up();
}
