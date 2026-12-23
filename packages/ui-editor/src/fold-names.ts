// What a diff's folded lines end in, as IntelliJ's fold descriptions (its breadcrumbs of the place):
// the symbols of the file as it is that the first line after a fold is in, each of which starts out
// of sight or further up.

import { Compartment, StateEffect, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { effect } from '@cerebro-ide/reactive';
import { fileScopes, scopesChanged, scopesOf, type AskScopes } from './scopes.js';

/** The symbols that `line` (from 0) goes on with, from the outermost: none past the last line. */
export function namesAt(state: EditorState, line: number): string {
  if (line >= state.doc.lines) return '';
  const { from } = state.doc.line(line + 1);
  return scopesOf(state)
    .filter((scope) => scope.from < from && from <= scope.to)
    .map(({ name }) => name)
    .join(' › ');
}

/**
 * Asks for the symbols of a diff's editor while something shows them (`wanted`, read reactively:
 * its folds, sticky lines or breadcrumbs), and tells `named` as they come, to draw the folds again.
 */
export function nameFolds(
  view: EditorView,
  wanted: () => boolean,
  ask: AskScopes,
  named: () => void,
): { dispose(): void } {
  const asked = new Compartment();
  view.dispatch({ effects: StateEffect.appendConfig.of(asked.of([])) });
  // The same ones while they're wanted, not asked for again as another thing wants them.
  const names = [
    fileScopes(ask),
    EditorView.updateListener.of((update) => {
      // Those only moved by an edit are drawn as the texts are compared again.
      if (!update.docChanged && scopesChanged(update.startState, update.state)) named();
    }),
  ];
  return effect(() => {
    view.dispatch({ effects: asked.reconfigure(wanted() ? names : []) });
    return undefined;
  });
}
