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
 * Asks for the symbols of a diff's editor while its unchanged lines are folded (`collapse`, read
 * reactively), and tells `named` as they come, to draw the folds again.
 */
export function nameFolds(
  view: EditorView,
  collapse: () => boolean,
  ask: AskScopes,
  named: () => void,
): { dispose(): void } {
  const asked = new Compartment();
  view.dispatch({ effects: StateEffect.appendConfig.of(asked.of([])) });
  return effect(() => {
    const names = [
      fileScopes(ask),
      EditorView.updateListener.of((update) => {
        // Those only moved by an edit are drawn as the texts are compared again.
        if (!update.docChanged && scopesChanged(update.startState, update.state)) named();
      }),
    ];
    view.dispatch({ effects: asked.reconfigure(collapse() ? names : []) });
    return undefined;
  });
}
