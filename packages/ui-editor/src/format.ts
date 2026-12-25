// Reformat Code, as IntelliJ's (Ctrl+Alt+L): the file, or the selection, formatted by what's given
// (the file's language server, in the app), as one change undo takes back. A hint at the caret says
// how many lines changed, in IntelliJ's words, or why it wasn't formatted. A plugin's formatter
// (Reformat with Prettier) formats an editor the same way, through `formatIn`. Reindent File, as
// IntelliJ's (from the status bar's indent), indents every line again, through `reindentIn`. What's
// pasted is formatted by what's given for that, if anything.

import { isolateHistory } from '@codemirror/commands';
import { forceParsing, indentRange } from '@codemirror/language';
import { ChangeSet, Facet, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { changesTo } from './document.js';
import { hinted, showHint } from './hint.js';
import { historyName } from './history.js';
import { placeAt, type Place } from './usages.js';
import { actionKeys, viewOf } from './actions.js';

/** An edit that formats: the text from `from` to `to` replaced by `text`. */
export interface FormatEdit {
  from: Place;
  to: Place;
  text: string;
}

/**
 * Asks for the edits that format the text, or the part of it from `from` to `to`, or the whole text
 * as it's formatted; or why it can't be formatted.
 */
export type AskFormat = (
  range: { from: Place; to: Place } | undefined,
) => Promise<readonly FormatEdit[] | { text: string } | { refused: string }>;

/** What the change is called (undo's), and what the hint says: the lines formatted, or none. */
export interface FormatWords {
  name: string;
  formatted: (lines: number) => string;
  unchanged: string;
}

/** IntelliJ's words (LangBundle) for a file the formatting didn't change. */
export const ALREADY_FORMATTED = 'No lines changed: content is already properly formatted';

/** IntelliJ's words (CodeInsightBundle) for the lines the formatting changed. */
export function formattedLines(lines: number): string {
  return `Formatted ${String(lines)} ${lines === 1 ? 'line' : 'lines'}`;
}

const INTELLIJ: FormatWords = {
  name: 'Reformat Code',
  formatted: formattedLines,
  unchanged: ALREADY_FORMATTED,
};

/** Formats the text, or the selection, through `ask`, if the text's the same once it answers. */
function format(view: EditorView, ask: AskFormat, words = INTELLIJ): void {
  const { state } = view;
  const { main } = state.selection;
  const range = main.empty
    ? undefined
    : { from: placeAt(state, main.from), to: placeAt(state, main.to) };
  void ask(range).then((answer) => {
    if (view.state.doc !== state.doc) return;
    if ('refused' in answer) {
      showHint(view, answer.refused);
      return;
    }
    const { doc } = state;
    // Past a line's end is its end, and past the last line the text's, as LSP has it: shfmt's edit,
    // from bash-language-server, ends at line 2,147,483,647 (measured).
    const offset = (at: Place) => {
      if (at.line >= doc.lines) return doc.length;
      const line = doc.line(at.line + 1);
      return Math.min(line.from + at.column, line.to);
    };
    const changes = ChangeSet.of(
      'text' in answer
        ? changesTo(doc, answer.text)
        : answer.flatMap((edit) => {
            const [from, to] = [offset(edit.from), offset(edit.to)];
            // The whole text's, as the text it makes: only what differs is changed.
            if (from === 0 && to === doc.length) return changesTo(doc, edit.text);
            // What a server gives as it was is no change.
            const same = doc.sliceString(from, to) === edit.text;
            return same ? [] : [{ from, to, insert: edit.text }];
          }),
      doc.length,
    );
    if (changes.empty) {
      showHint(view, words.unchanged);
      return;
    }
    const after = changes.apply(doc);
    // The lines the changes are on, as they're formatted (a claim: IntelliJ counts its diff's).
    const lines = new Set<number>();
    changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      const last = after.lineAt(toB).number;
      for (let n = after.lineAt(fromB).number; n <= last; n++) lines.add(n);
    });
    view.dispatch({
      changes,
      userEvent: 'input.format',
      annotations: [isolateHistory.of('full'), historyName.of(words.name)],
    });
    showHint(view, words.formatted(lines.size));
  });
}

/** The file an editor shows: every editor has it, one side of a diff too. */
export const shownFile = Facet.define<string, string | undefined>({ combine: (paths) => paths[0] });

/** The file an editor edits: an editor that can be edited has it. */
const editedFile = Facet.define<string, string | undefined>({ combine: (paths) => paths[0] });

/** What an editor that edits `path` has, for `fileIn` and `formatIn`. */
export function formattable(path: string): Extension {
  return [editedFile.of(path), hinted];
}

/** The editor `element` is in, if it edits a file. */
function editingView(element: Element): EditorView | undefined {
  const view = viewOf(element);
  return view?.state.facet(editedFile) === undefined ? undefined : view;
}

/** The file the editor `element` is in shows, whether or not it can be edited. */
export function shownIn(element: Element): string | undefined {
  return viewOf(element)?.state.facet(shownFile);
}

/** The file the editor `element` is in edits, if it's one that can be edited. */
export function fileIn(element: Element): string | undefined {
  return editingView(element)?.state.facet(editedFile);
}

/**
 * The lines the main selection is on, zero-based, in the editor `element` is in, if it's the one
 * that shows `path` (not another's beside it: the Find window's preview, say), as IntelliJ's
 * `HostedGitRepositoryReferenceUtil` takes them: a selection ending at a line's start leaves that
 * line out, unless `endLine`, as IntelliJ's `VcsSelection` keeps it. The caret's line where
 * nothing's selected.
 */
export function selectedLines(
  element: Element,
  path: string,
  endLine = false,
): { first: number; last: number } | undefined {
  const view = viewOf(element);
  if (view?.state.facet(shownFile) !== path) return undefined;
  const { doc, selection } = view.state;
  const { from, to } = selection.main;
  const first = doc.lineAt(from).number - 1;
  const end = doc.lineAt(to);
  return { first, last: end.number - 1 - (!endLine && to > from && end.from === to ? 1 : 0) };
}

/**
 * Formats the text, or the selection, of the editor `element` is in, through `ask`, as Reformat
 * Code does, its hint in `words`; returns whether it's in an editor that can be edited.
 */
export function formatIn(element: Element, ask: AskFormat, words?: FormatWords): boolean {
  const view = editingView(element);
  if (view) format(view, ask, words);
  return view !== undefined;
}

/** What an editor edits: the file, its text, and the caret in it and on the page. */
export interface Editing {
  path: string;
  text: string;
  caret: Place;
  point: { x: number; y: number };
}

/** What the editor `element` is in edits, if it's one that can be edited. */
export function editingIn(element: Element): Editing | undefined {
  const view = editingView(element);
  if (!view) return undefined;
  const { state } = view;
  const { head } = state.selection.main;
  // CodeMirror draws the caret's line wherever it's scrolled to (measured), so it has a place.
  const box = view.coordsAtPos(head) as { left: number; bottom: number };
  const shown = view.scrollDOM.getBoundingClientRect();
  return {
    path: state.facet(editedFile) as string,
    text: state.doc.toString(),
    caret: placeAt(state, head),
    // Scrolled out of view, the nearest edge.
    point: { x: box.left, y: Math.min(Math.max(box.bottom, shown.top), shown.bottom) },
  };
}

/**
 * Makes the text of the editor `element` is in `text`, as one change undo takes back as `name`, the
 * caret at `at` in it; false if it isn't `before` any more, or no editor's.
 */
export function replaceIn(
  element: Element,
  before: string,
  { text, at }: { text: string; at: number },
  name: string,
): boolean {
  const view = editingView(element);
  if (view?.state.doc.toString() !== before) return false;
  view.dispatch({
    changes: changesTo(view.state.doc, text),
    selection: { anchor: at },
    scrollIntoView: true,
    userEvent: 'input',
    annotations: [isolateHistory.of('full'), historyName.of(name)],
  });
  return true;
}

/** Shows a hint at the caret of the editor `element` is in, if it's one that can be edited. */
export function hintIn(element: Element, message: string): void {
  const view = editingView(element);
  if (view) showHint(view, message);
}

/**
 * Indents every line of the editor `element` is in again, as its language does with the editor's
 * indent, as one change undo takes back as `name`; returns whether it's in an editor that can be
 * edited. Lines the language can't tell an indent for stay as they are.
 */
export function reindentIn(element: Element, name: string): boolean {
  const view = editingView(element);
  if (!view) return false;
  // Parsed to its end first, the state given the tree: CodeMirror parses a file as it opens up to
  // a time budget, the rest later, and a line past what's parsed gets no indentation, so kept its
  // own (measured). With no time limit: a parse cut short would leave the rest as it was, and
  // 60,000 lines took more than 5 s in CI (#233).
  forceParsing(view, view.state.doc.length, Infinity);
  const changes = indentRange(view.state, 0, view.state.doc.length);
  view.dispatch({
    changes,
    userEvent: 'input.indent',
    annotations: [isolateHistory.of('full'), historyName.of(name)],
  });
  return true;
}

/**
 * Asks for the text once `range` of it, just pasted, is formatted; undefined to leave it as it is.
 */
export type AskPasted = (
  text: string,
  range: { from: number; to: number },
) => Promise<{ text: string; name: string } | undefined>;

/**
 * Formats what's pasted through `ask`, if the text's the same once it answers: a change of its own,
 * so undo gives what was pasted first, then takes that away. Nothing's said where it isn't.
 */
export function formattingPasted(ask: AskPasted): Extension {
  return EditorView.updateListener.of(({ view, transactions, changes, state }) => {
    const { doc } = state;
    if (!transactions.some((tr) => tr.isUserEvent('input.paste'))) return;
    let [from, to] = [doc.length, 0];
    changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      from = Math.min(from, fromB);
      to = Math.max(to, toB);
    });
    if (from >= to) return;
    // Its lines indented for where they are first: a formatter of a part starts from the indent the
    // part has (Prettier's, measured). Not a line it was pasted into the middle of.
    const { from: line, to: end } = doc.lineAt(from);
    const first = /\S/.test(doc.sliceString(line, from)) ? end + 1 : from;
    const indented = first < to ? indentRange(state, first, to) : ChangeSet.empty(doc.length);
    const range = { from: indented.mapPos(from, -1), to: indented.mapPos(to, 1) };
    void ask(indented.apply(doc).toString(), range).then((answer) => {
      if (!answer || view.state.doc !== doc) return;
      const formatted = changesTo(doc, answer.text);
      if (formatted.length === 0) return;
      view.dispatch({
        changes: formatted,
        userEvent: 'input.format',
        annotations: [isolateHistory.of('full'), historyName.of(answer.name)],
      });
    });
  });
}

/** Reformat Code on `keys`, through `ask`. */
export function formatting(keys: readonly string[], ask: AskFormat): Extension {
  const reformat = actionKeys(
    'format',
    keys,
    (view) => {
      format(view, ask);
      return true;
    },
    { preventDefault: true },
  );
  return [hinted, reformat.action, keymap.of(reformat.bindings)];
}
