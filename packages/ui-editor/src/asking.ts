// What the editor asks about its file (its gutter markers, folds, code vision, inlay hints): asked
// as it opens and once an edit has settled, an answer for a text since edited dropped.

import type { Extension } from '@codemirror/state';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';

/**
 * Asks `ask` of the editor's text, as the editor opens and `after` ms after its last edit, and gives
 * what's found (nothing without an answer) to `answered`, while the text is still the one asked of.
 */
export function asking<T>(
  ask: (text: string) => Promise<T | null | undefined>,
  after: number,
  answered: (view: EditorView, found: T | null | undefined) => void,
): Extension {
  return ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const request = () => {
      const { doc } = view.state;
      void ask(doc.toString()).then((found) => {
        // Edited since: a later question answers. Ended: another asks now, or none.
        if (!ended && view.state.doc === doc) answered(view, found);
      });
    };
    request();
    return {
      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        clearTimeout(timer);
        timer = setTimeout(request, after);
      },
      destroy() {
        clearTimeout(timer);
        ended = true;
      },
    };
  });
}
