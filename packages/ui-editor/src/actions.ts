// The editor's own actions, as IntelliJ's editor actions are actions like any other: what binds an
// action to its keys also gives it here (`editorActions`), so the app can run it on an editor from
// a menu, Find Action or a mouse shortcut (`runEditorAction`), and tell where it can
// (`hasEditorAction`). An action's keys stop there once it's run (`stopPropagation`): the app's
// command for it, bound to the same keys, would run it again.

import { Facet, StateEffect } from '@codemirror/state';
import { EditorView, type Command, type KeyBinding } from '@codemirror/view';
import type { EditorKeys } from './editor.js';
import { hinted, showHint } from './hint.js';

/** An editor action: Undo and Redo are the app's Edit commands' (`editorHistory`). */
export type EditorAction = Exclude<keyof EditorKeys, 'undo' | 'redo'>;

/** The actions an editor has, each with what runs it; the first given for an action wins. */
export const editorActions = Facet.define<Partial<Record<EditorAction, Command>>>();

/**
 * An action's keys, for a keymap, and the action given to `editorActions`: its keys stop at the
 * editor once it's run.
 */
export function actionKeys(
  action: EditorAction,
  keys: readonly string[],
  run: Command,
  binding: Omit<KeyBinding, 'key' | 'run'> = {},
): { bindings: KeyBinding[]; action: ReturnType<typeof editorActions.of> } {
  return {
    bindings: keys.map((key) => ({ ...binding, key, run, stopPropagation: true })),
    action: editorActions.of({ [action]: run }),
  };
}

/** The editor `element` is in, if any. */
function viewOf(element: Element): EditorView | undefined {
  const editor = element.closest('.cm-editor');
  return (editor && EditorView.findFromDOM(editor as HTMLElement)) ?? undefined;
}

const commandOf = (view: EditorView, action: EditorAction) =>
  view.state.facet(editorActions).find((given) => given[action])?.[action];

/** Whether the editor `element` is in has the action. */
export function hasEditorAction(element: Element, action: EditorAction): boolean {
  const view = viewOf(element);
  return view !== undefined && commandOf(view, action) !== undefined;
}

/** Whether the editor `element` is in has text selected. */
export function selectionIn(element: Element): boolean {
  return viewOf(element)?.state.selection.ranges.some((range) => !range.empty) ?? false;
}

/** The text selected in the editor `element` is in, by the main caret: empty where nothing is. */
export function selectedText(element: Element): string {
  const state = viewOf(element)?.state;
  return state?.sliceDoc(state.selection.main.from, state.selection.main.to) ?? '';
}

/**
 * The lines the main selection is on, zero-based, in the editor `element` is in, as IntelliJ's
 * `HostedGitRepositoryReferenceUtil` takes them: a selection ending at a line's start leaves that
 * line out, unless `endLine`, as IntelliJ's `VcsSelection` keeps it. The caret's line where
 * nothing's selected.
 */
export function selectedLines(
  element: Element,
  endLine = false,
): { first: number; last: number } | undefined {
  const view = viewOf(element);
  if (!view) return undefined;
  const { doc, selection } = view.state;
  const { from, to } = selection.main;
  const first = doc.lineAt(from).number - 1;
  const end = doc.lineAt(to);
  return { first, last: end.number - 1 - (!endLine && to > from && end.from === to ? 1 : 0) };
}

/**
 * Shows `message` at the caret of the editor `element` is in, as a hint (IntelliJ's
 * `showInBestPositionFor(editor)`); returns whether there's one. An editor that hasn't shown one
 * yet is given what shows it.
 */
export function showHintIn(element: Element, message: Node): boolean {
  const view = viewOf(element);
  if (!view) return false;
  if (view.state.field(hinted, false) === undefined) {
    view.dispatch({ effects: StateEffect.appendConfig.of(hinted) });
  }
  showHint(view, message);
  return true;
}

/**
 * Runs an action on the editor `element` is in, the keyboard back in it first, as a key would run
 * it there; returns whether it ran.
 */
export function runEditorAction(element: Element, action: EditorAction): boolean {
  const view = viewOf(element);
  const run = view && commandOf(view, action);
  if (!view || !run) return false;
  view.focus();
  return run(view);
}
