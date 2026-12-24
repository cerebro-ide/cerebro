import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { editorOrderLines, orderLines } from '../src/index.js';

/** The text after, and its selections, of `ranges` in `doc`; undefined where nothing changes. */
function ordered(
  order: 'sort' | 'reverse',
  doc: string,
  ranges: [number, number][] = [[0, 0]],
  readOnly = false,
) {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.map(([from, to]) => EditorSelection.range(from, to))),
    extensions: [EditorState.readOnly.of(readOnly), EditorState.allowMultipleSelections.of(true)],
  });
  const spec = orderLines(state, order);
  if (!spec) return undefined;
  const next = state.update(spec).state;
  return { text: next.doc.toString(), at: next.selection.ranges.map(({ from, to }) => [from, to]) };
}

describe('Sort Lines and Reverse Lines', () => {
  it('order the whole text without a selection, but the empty line at its end', () => {
    expect(ordered('sort', 'b\nB\na\nC\n', [[2, 2]])).toEqual({
      text: 'a\nb\nB\nC\n',
      at: [[2, 2]],
    });
    expect(ordered('reverse', 'a\nb\nc')).toEqual({ text: 'c\nb\na', at: [[0, 0]] });
  });

  it('order a selection’s lines whole, not one it ends at the start of', () => {
    expect(ordered('sort', 'z\nbb\nan\nc\n', [[3, 8]])).toEqual({
      text: 'z\nan\nbb\nc\n',
      at: [[2, 7]],
    });
  });

  it('order each selection’s lines apart, those on one line together', () => {
    expect(
      ordered('reverse', 'a\nb\nc\nd\ne', [
        [0, 3],
        [4, 5],
        [6, 9],
      ]),
    ).toEqual({
      text: 'b\na\nc\ne\nd',
      at: [
        [0, 3],
        [4, 5],
        [6, 9],
      ],
    });
    expect(
      ordered('reverse', 'ab\ncd\nef', [
        [0, 4],
        [4, 7],
      ]),
    ).toEqual({ text: 'ef\ncd\nab', at: [[0, 8]] });
  });

  it('change nothing already in order, read-only, or outside an editor', () => {
    expect(ordered('sort', 'a\nb')).toBeUndefined();
    expect(ordered('sort', '')).toBeUndefined();
    expect(ordered('reverse', 'a\nb', [[0, 0]], true)).toBeUndefined();
    expect(editorOrderLines(document.body, 'sort')).toBe(false);
  });

  it('are done in the editor an element is in', () => {
    const view = new EditorView({ doc: 'b\na', parent: document.body });
    expect(editorOrderLines(view.contentDOM, 'sort')).toBe(true);
    expect(view.state.doc.toString()).toBe('a\nb');
    expect(editorOrderLines(view.contentDOM, 'sort')).toBe(false);
    view.destroy();
  });
});
