// Sort Lines and Reverse Lines, as WebStorm's Edit menu has them (from memory, a claim): the lines
// each selection touches, not one it ends at the start of, or the whole text without a selection.
// Sorted as a person reads them, A and a together; lines the same but for that keep their order.

import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state';
import { changeableView } from './duplicate.js';

type Order = 'sort' | 'reverse';

const ORDERS: Record<Order, (lines: string[]) => string[]> = {
  sort: (lines) => {
    const { compare } = new Intl.Collator('en', { sensitivity: 'accent' });
    return lines.sort(compare);
  },
  reverse: (lines) => lines.reverse(),
};

/** The change that puts lines in another order; undefined where they're in it, or none can be. */
export function orderLines(state: EditorState, order: Order): TransactionSpec | undefined {
  if (state.readOnly) return undefined;
  const { doc, selection } = state;
  const chosen = selection.ranges.filter((range) => !range.empty);
  /** The lines of a selection, joined with the one before's where they share a line. */
  const blocks: { first: number; last: number }[] = [];
  for (const { from, to } of chosen) {
    const first = doc.lineAt(from).number;
    const end = doc.lineAt(to);
    const last = end.from === to ? end.number - 1 : end.number;
    const before = blocks.at(-1);
    if (before && first <= before.last) before.last = last;
    else blocks.push({ first, last });
  }
  if (chosen.length === 0) {
    // Not the empty line after the last line break.
    const last = doc.line(doc.lines).length === 0 ? Math.max(1, doc.lines - 1) : doc.lines;
    blocks.push({ first: 1, last });
  }
  const changes = blocks.flatMap(({ first, last }) => {
    const { from } = doc.line(first);
    const { to } = doc.line(last);
    const was = doc.sliceString(from, to, '\n');
    const insert = ORDERS[order](was.split('\n')).join('\n');
    // As the document's own line breaks.
    return insert === was ? [] : [{ from, to, insert: state.toText(insert) }];
  });
  if (changes.length === 0) return undefined;
  return {
    changes,
    // The lines put in order, selected again; the caret where it was without a selection.
    selection:
      chosen.length === 0
        ? EditorSelection.cursor(selection.main.head)
        : EditorSelection.create(
            blocks.map(({ first, last }) =>
              EditorSelection.range(doc.line(first).from, doc.line(last).to),
            ),
          ),
    scrollIntoView: true,
    userEvent: `input.${order}Lines`,
  };
}

/** Puts lines in order in the editor `element` is in; returns whether it changed any. */
export function editorOrderLines(element: Element, order: Order): boolean {
  const view = changeableView(element);
  const spec = view && orderLines(view.state, order);
  if (!spec) return false;
  view.dispatch(spec);
  return true;
}
