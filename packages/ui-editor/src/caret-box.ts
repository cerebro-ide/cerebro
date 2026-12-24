// Where a popup about the caret goes: under the caret's line.

import type { EditorView } from '@codemirror/view';

/**
 * The caret's box, measured as it's asked for. Scrolled out of view, the editor's top left (a claim:
 * IntelliJ's popups go in the editor then).
 */
export function caretBox(view: EditorView): Pick<Element, 'getBoundingClientRect'> {
  const { head } = view.state.selection.main;
  return {
    getBoundingClientRect: () => {
      const box = view.scrollDOM.getBoundingClientRect();
      const at = view.coordsAtPos(head) ?? box;
      return at.top >= box.top && at.bottom <= box.bottom
        ? new DOMRect(at.left, at.top, 0, at.bottom - at.top)
        : box;
    },
  };
}
