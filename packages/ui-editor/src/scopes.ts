// What a file's text is in: its classes, functions and other symbols, from what's given (a language
// server, in the app), kept by where they are, moved along with edits until the next answer.

import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Text,
} from '@codemirror/state';
import { asking } from './asking.js';
import { MARKS_AFTER } from './markers.js';
import type { Place } from './usages.js';

/** A symbol of a file: its name, where it starts and ends, where its name is, and what's in it. */
export interface FileScope {
  name: string;
  /** What it is, as LSP names it (`class`, `method`…). */
  kind?: string | undefined;
  from: Place;
  to: Place;
  at: Place;
  children: readonly FileScope[];
}

/** Asks for a file's symbols, given its text as the editor has it; nothing without an answer. */
export type AskScopes = (text: string) => Promise<readonly FileScope[] | null | undefined>;

/** A symbol, by its positions in the text. */
export interface Scope {
  name: string;
  kind: string | undefined;
  from: number;
  to: number;
  at: number;
}

const setScopes = StateEffect.define<readonly Scope[]>();

/** The symbols, each before those in it. */
const scopesField = StateField.define<readonly Scope[]>({
  create: () => [],
  update(scopes, tr) {
    for (const effect of tr.effects) if (effect.is(setScopes)) return effect.value;
    if (!tr.docChanged) return scopes;
    return scopes.map((scope) => ({
      ...scope,
      from: tr.changes.mapPos(scope.from, 1),
      to: tr.changes.mapPos(scope.to, -1),
      at: tr.changes.mapPos(scope.at, 1),
    }));
  },
});

function placed(doc: Text, scopes: readonly FileScope[]): Scope[] {
  const position = ({ line, column }: Place) => doc.line(line + 1).from + column;
  const all = (some: readonly FileScope[]): Scope[] =>
    some.flatMap(({ name, kind, from, to, at, children }) => [
      { name, kind, from: position(from), to: position(to), at: position(at) },
      ...all(children),
    ]);
  return all(scopes).sort((a, b) => a.from - b.from || b.to - a.to);
}

/** The symbols of the editor's file, each before those in it; none until they're known. */
export const scopesOf = (state: EditorState): readonly Scope[] =>
  state.field(scopesField, false) ?? [];

/** Whether a change of state changed the symbols. */
export const scopesChanged = (before: EditorState, after: EditorState): boolean =>
  scopesOf(before) !== scopesOf(after);

/** The symbols `ask` gives, asked as the editor opens and once an edit has settled. */
export function fileScopes(ask: AskScopes, after = MARKS_AFTER): Extension {
  return [
    scopesField,
    asking(ask, after, (view, found) => {
      view.dispatch({ effects: setScopes.of(placed(view.state.doc, found ?? [])) });
    }),
  ];
}
