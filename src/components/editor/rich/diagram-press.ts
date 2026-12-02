import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/** The attribute on the part of a code block's node view that draws its diagram (mermaid-block-view.tsx). */
export const diagramPaneAttribute = "data-diagram-pane";

/**
 * True when a press of mouse `button` on `target` lands on a diagram drawn
 * inside `root`, the editor's text: on the drawing, its controls, or its
 * note, never on the diagram's source. Only the main button selects text.
 */
export function pressesDiagram(button: number, target: unknown, root: { contains: (node: Element) => boolean }): boolean {
  if (button !== 0 || !(target instanceof Element)) return false;
  const pane = target.closest(`[${diagramPaneAttribute}]`);
  return pane !== null && root.contains(pane);
}

/**
 * Keeps a press on a diagram in the editor away from ProseMirror's own mouse
 * selection. From prosemirror-view 1.43 the library places the cursor
 * itself on mousedown, at the text nearest the pointer: on a diagram that is
 * its hidden source, so the source opened under the pointer and the click
 * that should open the diagram larger landed on the source instead. The
 * press now goes to the browser, as it did before 1.43: the diagram's own
 * click opens it larger, and the cursor stays where it was.
 */
export const DiagramPress = Extension.create({
  name: "diagramPress",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("diagramPress"),
        props: { handleDOMEvents: { mousedown: (view, event) => pressesDiagram(event.button, event.target, view.dom) } },
      }),
    ];
  },
});
