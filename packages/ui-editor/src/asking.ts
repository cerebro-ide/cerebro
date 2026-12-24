// What the editor asks about its file (its gutter markers, folds, code vision, inlay hints): asked
// as it opens, once an edit has settled, and when what's answered may have changed though the text
// hasn't (another file changed), an answer for a text since edited dropped.

import { StateEffect, type Extension } from '@codemirror/state';
import { effect } from '@cerebro-ide/reactive';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';

/** The answers may have changed though the text hasn't: all that's asked is asked again. */
export const askAgain = StateEffect.define();

/** Whether what's asked of the text is to be asked again after `update`. */
export const isAsked = (update: ViewUpdate): boolean =>
  update.docChanged ||
  update.transactions.some((tr) => tr.effects.some((effect) => effect.is(askAgain)));

/** Asks all again in `view` each time what `elsewhere` reads changes. */
export function askingAgain(
  view: EditorView,
  elsewhere: (() => unknown) | undefined,
): { dispose: () => void } {
  let asked = elsewhere?.();
  return effect(() => {
    const now = elsewhere?.();
    if (now === asked) return undefined;
    asked = now;
    view.dispatch({ effects: askAgain.of(null) });
    return undefined;
  });
}

/**
 * Asks `ask` of the editor's text, as the editor opens, `after` ms after its last edit and after
 * `askAgain`, and gives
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
        if (!isAsked(update)) return;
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
