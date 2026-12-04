import '../src/styles.css';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { CodeEditor, columnModeIn, EditorDocument, runEditorAction } from '../src/index.js';

const mounted: (() => void)[] = [];
afterEach(() => {
  for (const dispose of mounted.splice(0)) dispose();
});

function mount(text: string) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 200px;';
  document.body.append(container);
  const handle = render(
    () => <CodeEditor path="a.txt" document={new EditorDocument(text)} />,
    container,
  );
  mounted.push(() => {
    handle.dispose();
    container.remove();
  });
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const view = EditorView.findFromDOM(
    root.querySelector('.cm-content') as HTMLElement,
  ) as EditorView;
  view.focus();
  return view;
}

/** The text with the carets and selections marked, as IntelliJ's tests write them; `|` the main. */
function marked(view: EditorView): string {
  const { doc, selection } = view.state;
  let text = doc.toString();
  const marks: [number, string][] = [];
  selection.ranges.forEach((r, i) => {
    const caret = i === selection.mainIndex ? '|' : '^';
    if (r.empty) marks.push([r.head, caret]);
    else {
      marks.push([r.from, r.head === r.from ? `[${caret}` : '[']);
      marks.push([r.to, r.head === r.to ? `${caret}]` : ']']);
    }
  });
  for (const [pos, mark] of marks.sort((a, b) => b[0] - a[0])) {
    text = text.slice(0, pos) + mark + text.slice(pos);
  }
  return text;
}

const toggle = () => userEvent.keyboard('{Alt>}{Shift>}{Insert}{/Shift}{/Alt}');

describe('Column Selection Mode', () => {
  it('turns a selection into a block and back, as IntelliJ’s tests have it', async () => {
    // Forward, backward and crossed: each line's range at the anchor's and the head's columns.
    for (const [anchor, head, on] of [
      [1, 10, 'l[ine^]1\nl[ine|]2'],
      [10, 1, 'l[|ine]1\nl[^ine]2'],
      [7, 4, 'l[ine|]1\nl[ine^]2'],
    ] as const) {
      const view = mount('line1\nline2');
      view.dispatch({ selection: EditorSelection.single(anchor, head) });
      await toggle();
      expect(columnModeIn(view.contentDOM)).toBe(true);
      expect(marked(view)).toBe(on);
      await toggle();
      expect(columnModeIn(view.contentDOM)).toBe(false);
      expect(view.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([[anchor, head]]);
      mounted.splice(0).forEach((dispose) => {
        dispose();
      });
    }
  });

  it('keeps a caret alone, the others dropped as it’s turned on', async () => {
    const view = mount('line1\nline2');
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(8)], 1),
    });
    await toggle();
    expect(marked(view)).toBe('line1\nli|ne2');
  });

  it('clones the carets with Shift and Up or Down while it’s on, and selects as ever when off', async () => {
    const view = mount('ab\ncd\nef');
    view.dispatch({ selection: EditorSelection.cursor(1) });
    await toggle();
    await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(marked(view)).toBe('a^b\nc^d\ne|f');
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(marked(view)).toBe('a^b\nc|d\nef');
    // Off: one selection from the far caret to the main one; Shift+Down extends it.
    await toggle();
    expect(marked(view)).toBe('a[b\nc|]d\nef');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(marked(view)).toBe('a[b\ncd\ne|]f');
  });

  it('clones a page of carets with Shift and Page Up or Down', async () => {
    const view = mount(Array.from({ length: 100 }, () => 'ab').join('\n'));
    view.dispatch({ selection: EditorSelection.cursor(1) });
    await toggle();
    await userEvent.keyboard('{Shift>}{PageDown}{/Shift}');
    const page = Math.floor(view.scrollDOM.clientHeight / view.defaultLineHeight);
    expect(view.state.selection.ranges).toHaveLength(page + 1);
    await userEvent.keyboard('{Shift>}{PageUp}{/Shift}');
    expect(view.state.selection.ranges).toHaveLength(1);
  });

  it('selects a block to the text’s start or end with Ctrl+Shift+Home or End', async () => {
    const view = mount('abc\nabc\nabc');
    view.dispatch({ selection: EditorSelection.cursor(6) });
    await toggle();
    await userEvent.keyboard('{Control>}{Shift>}{End}{/Shift}{/Control}');
    expect(marked(view)).toBe('abc\nab[c^]\nab[c|]');
    // From the far caret's anchor.
    await userEvent.keyboard('{Control>}{Shift>}{Home}{/Shift}{/Control}');
    expect(marked(view)).toBe('[|ab]c\n[^ab]c\nabc');
  });

  it('deletes at each caret but those at a line’s end, which it’d join', async () => {
    const view = mount('abc\nab\nabc');
    // One caret, on: Delete as ever.
    view.dispatch({ selection: EditorSelection.cursor(2) });
    await toggle();
    await userEvent.keyboard('{Delete}');
    expect(view.state.doc.toString()).toBe('ab\nab\nabc');
    view.dispatch({ changes: { from: 2, insert: 'c' } });
    await toggle();
    view.dispatch({ selection: EditorSelection.cursor(2) });
    await toggle();
    await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    await userEvent.keyboard('{Delete}');
    expect(view.state.doc.toString()).toBe('ab\nab\nab');
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual([2, 5, 8]);
    // A block: its ranges deleted, as Delete's are.
    view.dispatch({ selection: EditorSelection.single(0, 1) });
    await toggle();
    await toggle();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{Delete}');
    expect(view.state.doc.toString()).toBe('b\nb\nab');
    await toggle();
    // One caret: Delete as ever, joining the lines.
    view.dispatch({ selection: EditorSelection.cursor(1) });
    await userEvent.keyboard('{Delete}');
    expect(view.state.doc.toString()).toBe('bb\nab');
  });

  it('selects a block as the mouse drags, columns past a short line’s end counted', () => {
    const view = mount('abcd\nef\nijkl');
    view.dispatch({ selection: EditorSelection.cursor(0) });
    runEditorAction(view.contentDOM, 'toggleColumnMode');
    const at = (pos: number, past = 0) => {
      const box = view.coordsAtPos(pos) as { left: number; top: number; bottom: number };
      return {
        clientX: box.left + 1 + past * view.defaultCharacterWidth,
        clientY: (box.top + box.bottom) / 2,
      };
    };
    const from = at(1);
    // Past the second line's end, at the third column.
    const to = at(7, 1);
    view.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, detail: 1, ...from }),
    );
    const below = at(11);
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, ...to }));
    expect(view.state.selection.ranges.map((r) => view.state.sliceDoc(r.from, r.to))).toEqual([
      'bc',
      'f',
    ]);
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, ...below }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, ...below }));
    expect(view.state.selection.ranges.map((r) => view.state.sliceDoc(r.from, r.to))).toEqual([
      'bc',
      'f',
      'jk',
    ]);
    // A drag with a modifier, or off, isn’t a block.
    runEditorAction(view.contentDOM, 'toggleColumnMode');
    view.contentDOM.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, detail: 1, ...from }),
    );
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, ...below }));
    expect(view.state.selection.ranges).toHaveLength(1);
  });

  it('isn’t on outside an editor', () => {
    expect(columnModeIn(document.body)).toBe(false);
  });
});
