// IntelliJ's Column Selection Mode (`ToggleColumnModeAction`, and the editor actions that check
// `isColumnMode`, read from their source): while it's on, a selection is a block, a range a line at
// the same columns. Turned on, the selection becomes that block; turned off, the carets become one
// selection again, from the block's far corner to the main caret. On, Shift+Up and Down clone the
// carets (`MoveCaretUpOrDownWithSelectionHandler`), Shift+Page Up and Down a page of them
// (`PageUpWithSelectionAction`), Ctrl+Shift+Home and End select a block to the text's start or end
// (`TextStartWithSelectionAction`), Delete leaves a caret at a line's end alone
// (`DeleteInColumnModeHandler`), and a drag selects a block. IntelliJ lets carets past a line's end
// there (virtual space); CodeMirror has none, so a short line's are at its end.

import {
  EditorSelection,
  findClusterBreak,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView, keymap, type Command, type MouseSelectionStyle } from '@codemirror/view';
import { cloneCaret, columnOf, placeOf } from './carets.js';

/** A place as IntelliJ's logical positions: a line, from 1, and a column, a tab to its stop. */
interface Place {
  line: number;
  column: number;
}

const placeAt = (state: EditorState, pos: number): Place => ({
  line: state.doc.lineAt(pos).number,
  column: columnOf(state, pos),
});

/**
 * A block selection from `anchor` to `head`, as IntelliJ's `setBlockSelection`: a range on each
 * line between, from the anchor's column to the head's, the head's line's the main one.
 */
export function blockSelection(state: EditorState, anchor: Place, head: Place): EditorSelection {
  const step = head.line >= anchor.line ? 1 : -1;
  const ranges = [];
  for (let line = anchor.line; line !== head.line + step; line += step) {
    ranges.push(
      EditorSelection.range(placeOf(state, line, anchor.column), placeOf(state, line, head.column)),
    );
  }
  return EditorSelection.create(ranges, ranges.length - 1);
}

const setColumnMode = StateEffect.define<boolean>();

/** Whether the editor's in Column Selection Mode. */
export const columnModeField = StateField.define<boolean>({
  create: () => false,
  update: (on, tr) => {
    for (const effect of tr.effects) if (effect.is(setColumnMode)) return effect.value;
    return on;
  },
});

/** Turns Column Selection Mode on or off, as IntelliJ's `ToggleColumnModeAction.setSelected`. */
export function toggledColumnMode(state: EditorState): TransactionSpec {
  const { ranges, main } = state.selection;
  if (!state.field(columnModeField)) {
    const selection = main.empty
      ? EditorSelection.single(main.head)
      : blockSelection(state, placeAt(state, main.anchor), placeAt(state, main.head));
    return { selection, effects: setColumnMode.of(true), userEvent: 'select' };
  }
  // The carets one selection: from the far end's other end to the main caret.
  const first = ranges[0] as (typeof ranges)[number];
  const far = first === main ? (ranges[ranges.length - 1] as typeof first) : first;
  return {
    selection: EditorSelection.single(far.anchor, main.head),
    effects: setColumnMode.of(false),
    userEvent: 'select',
  };
}

export const toggleColumnMode: Command = (view) => {
  view.dispatch(toggledColumnMode(view.state));
  return true;
};

/** Whether the editor `element` is in is in Column Selection Mode. */
export function columnModeIn(element: Element): boolean {
  const editor = element.closest('.cm-editor');
  const view = editor && EditorView.findFromDOM(editor as HTMLElement);
  return view?.state.field(columnModeField, false) ?? false;
}

/** A command that runs only in Column Selection Mode, letting the key go to its usual one else. */
const inColumnMode =
  (run: Command): Command =>
  (view) =>
    view.state.field(columnModeField) && run(view);

/** The carets cloned a line on, `times` times, as one run (CloneCaretActionHandler's, repeated). */
const cloning =
  (above: boolean, times: (view: EditorView) => number): Command =>
  (view) => {
    for (let i = times(view); i > 0; i--) view.dispatch(cloneCaret(view.state, above));
    return true;
  };

/** A page's lines, as IntelliJ's: the visible area's height in lines. */
const pageLines = (view: EditorView) =>
  Math.max(1, Math.floor(view.scrollDOM.clientHeight / view.defaultLineHeight));

/** A block from the main caret's other end to the text's start or end. */
const blockTo =
  (end: boolean): Command =>
  (view) => {
    const { state } = view;
    const { ranges, main } = state.selection;
    // From the far caret's anchor, as IntelliJ's: the first's, or the last's when it's the main.
    const first = ranges[0] as (typeof ranges)[number];
    const far = first === main ? (ranges[ranges.length - 1] as typeof first) : first;
    const target = end ? placeAt(state, state.doc.length) : { line: 1, column: 0 };
    view.dispatch({
      selection: blockSelection(state, placeAt(state, far.anchor), target),
      scrollIntoView: true,
      userEvent: 'select',
    });
    return true;
  };

/**
 * Delete at each caret but those at a line's end with nothing selected, which it'd join; with one
 * caret, Delete as ever.
 */
const deleteInColumn: Command = (view) => {
  const { state } = view;
  if (state.selection.ranges.length < 2) return false;
  view.dispatch(
    state.changeByRange((range) => {
      const line = state.doc.lineAt(range.head);
      if (!range.empty) {
        return { changes: range, range: EditorSelection.cursor(range.from) };
      }
      if (range.head === line.to) return { range };
      const to = line.from + findClusterBreak(line.text, range.head - line.from);
      return { changes: { from: range.head, to }, range };
    }),
    { scrollIntoView: true, userEvent: 'delete.forward' },
  );
  return true;
};

/**
 * A drag's block, as IntelliJ's in Column Selection Mode: from where it was pressed to where the
 * pointer is, columns past a line's end counted by the characters' width.
 */
function draggingBlock(view: EditorView, event: MouseEvent): MouseSelectionStyle {
  const placeOfPointer = (e: MouseEvent): Place => {
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
    const place = placeAt(view.state, pos);
    const line = view.state.doc.lineAt(pos);
    const end = view.coordsAtPos(line.to);
    const past =
      end && pos === line.to ? Math.round((e.clientX - end.right) / view.defaultCharacterWidth) : 0;
    return { line: place.line, column: place.column + Math.max(0, past) };
  };
  const start = placeOfPointer(event);
  return {
    update: () => undefined,
    get: (e) => blockSelection(view.state, start, placeOfPointer(e)),
  };
}

/** Column Selection Mode: what it is, and the keys and drag it changes while it's on. */
export const columnMode: Extension = [
  columnModeField,
  EditorView.mouseSelectionStyle.of((view, event) =>
    view.state.field(columnModeField) &&
    event.button === 0 &&
    !event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    event.detail === 1
      ? draggingBlock(view, event)
      : null,
  ),
  Prec.high(
    keymap.of([
      { key: 'Shift-ArrowUp', run: inColumnMode(cloning(true, () => 1)) },
      { key: 'Shift-ArrowDown', run: inColumnMode(cloning(false, () => 1)) },
      { key: 'Shift-PageUp', run: inColumnMode(cloning(true, pageLines)) },
      { key: 'Shift-PageDown', run: inColumnMode(cloning(false, pageLines)) },
      { key: 'Mod-Shift-Home', run: inColumnMode(blockTo(false)) },
      { key: 'Mod-Shift-End', run: inColumnMode(blockTo(true)) },
      { key: 'Delete', run: inColumnMode(deleteInColumn) },
    ]),
  ),
];
