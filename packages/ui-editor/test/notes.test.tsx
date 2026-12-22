import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  EditorDocument,
  runEditorAction,
  type LineNote,
  type NotePlace,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

/** An editor whose notes are kept as the app keeps them. */
function mount(doc: EditorDocument, start: readonly LineNote[] = []) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 500px;';
  document.body.append(container);
  const notes = signal<readonly LineNote[]>(start);
  const change = (id: string, changed: Partial<LineNote>) => {
    notes.set(notes.peek().map((note) => (note.id === id ? { ...note, ...changed } : note)));
  };
  const events = {
    add: vi.fn((at: NotePlace, text: string) => {
      const { line, last } = at;
      notes.set([...notes.peek(), { id: String(notes.peek().length), line, last, text }]);
    }),
    change: vi.fn((id: string, text: string) => {
      change(id, { text });
    }),
    fold: vi.fn((id: string, folded: boolean) => {
      change(id, { folded });
    }),
    remove: vi.fn((id: string) => {
      notes.set(notes.peek().filter((note) => note.id !== id));
    }),
    resend: vi.fn((id: string) => {
      change(id, { sent: undefined });
    }),
    moved: vi.fn((places: ReadonlyMap<string, NotePlace | undefined>) => {
      notes.set(
        notes.peek().flatMap((note) => {
          if (!places.has(note.id)) return [note];
          const at = places.get(note.id);
          return at ? [{ ...note, line: at.line, last: at.last }] : [];
        }),
      );
    }),
  };
  const handle = render(
    () => <CodeEditor path="a.ts" document={doc} notes={() => notes.get()} noteEvents={events} />,
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const view = EditorView.findFromDOM(
    root.querySelector('.cm-editor') as HTMLElement,
  ) as EditorView;
  view.focus();
  const all = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  return {
    root,
    view,
    events,
    notes,
    field: () => root.querySelector<HTMLTextAreaElement>('.cerebro-note__field'),
    cards: () =>
      all('.cerebro-note:not(.cerebro-note--field)').map((card) =>
        card.innerText.split('\n').filter((line) => line !== ''),
      ),
    where: () => all('.cerebro-note__head .cerebro-note__lines').map((e) => e.textContent),
    noted: () => all('.cerebro-noted').map((line) => line.textContent),
    button: (name: string) =>
      all('button').find((button) => button.textContent === name) as HTMLButtonElement,
    select: (anchor: number, head = anchor) => {
      view.dispatch({ selection: { anchor, head } });
    },
    add: () => runEditorAction(view.contentDOM, 'addNote'),
    line: (n: number) => all('.cm-line')[n] as HTMLElement,
  };
}

const TEXT = 'one\ntwo\nthree\nfour\n';
const note = (line: number, last = line, text = 'Why?'): LineNote => ({
  id: `n${String(line)}`,
  line,
  last,
  text,
});

describe('review notes', () => {
  it('leave the lines after them beside their numbers, and pressed where they are', async () => {
    const editor = mount(new EditorDocument(TEXT), [note(0), note(1)]);
    const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
    const number = [...editor.root.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(
      (element) => element.textContent === '4',
    ) as Element;
    await expect.poll(() => top(number) - top(editor.line(3))).toBe(0);
    await userEvent.click(editor.line(2), { position: { x: 10, y: 3 } });
    expect(editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number).toBe(3);
  });

  it('are added under the selected lines, by keys', async () => {
    const editor = mount(new EditorDocument(TEXT));
    // To the start of the third: the first two lines.
    editor.select(1, 8);
    expect(editor.add()).toBe(true);
    expect(editor.where()).toEqual(['lines 1–2']);
    expect(editor.noted()).toEqual(['one', 'two']);
    expect(editor.root.activeElement).toBe(editor.field());
    expect(editor.button('Add Note').disabled).toBe(true);
    // Nothing typed, nothing added.
    await userEvent.keyboard('{Enter}');
    expect(editor.field()).not.toBeNull();
    await userEvent.keyboard('Too slow{Shift>}{Enter}{/Shift}here');
    expect(editor.button('Add Note').disabled).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(editor.events.add).toHaveBeenCalledExactlyOnceWith(
      { line: 0, last: 1, quote: 'one\ntwo' },
      'Too slow\nhere',
    );
    expect(editor.field()).toBeNull();
    expect(editor.cards()).toEqual([['Note', 'lines 1–2', 'Edit', 'Delete', 'Too slow', 'here']]);
    expect(editor.view.hasFocus).toBe(true);
    // The text's its own again, and unchanged.
    expect(editor.view.state.doc.toString()).toBe(TEXT);
  });

  it('are dropped by Escape and Cancel, but not by starting another', async () => {
    const editor = mount(new EditorDocument(TEXT));
    editor.add();
    // Nothing typed: the field moves to the line another's started on.
    editor.select(5);
    editor.add();
    expect(editor.where()).toEqual(['line 2']);
    await userEvent.keyboard('Keep');
    editor.select(0);
    editor.add();
    expect(editor.where()).toEqual(['line 2']);
    expect(editor.field()?.value).toBe('Keep');
    expect(editor.root.activeElement).toBe(editor.field());
    await userEvent.keyboard('{Escape}');
    expect(editor.field()).toBeNull();
    expect(editor.view.hasFocus).toBe(true);
    editor.add();
    await userEvent.keyboard('Other');
    await userEvent.click(editor.button('Cancel'));
    expect(editor.field()).toBeNull();
    expect(editor.events.add).not.toHaveBeenCalled();
  });

  it('are left to an input method that takes the Enter', () => {
    const editor = mount(new EditorDocument(TEXT));
    editor.add();
    const field = editor.field() as HTMLTextAreaElement;
    field.value = 'に';
    field.dispatchEvent(new InputEvent('input'));
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }),
    );
    expect(editor.field()).toBe(field);
    expect(editor.events.add).not.toHaveBeenCalled();
  });

  it('start from the “+” on the line under the pointer', async () => {
    const editor = mount(new EditorDocument(TEXT));
    const pluses = () =>
      [...editor.root.querySelectorAll<HTMLElement>('.cerebro-noteAdd')].filter(
        (element) => getComputedStyle(element).visibility !== 'hidden',
      );
    await userEvent.hover(editor.line(2));
    await expect.poll(() => pluses().length).toBe(1);
    expect(pluses()[0]?.title).toBe('Add Review Note');
    await userEvent.click(pluses()[0] as HTMLElement);
    expect(editor.where()).toEqual(['line 3']);
    await userEvent.keyboard('{Escape}');
    // On a line of the selection: under them all; on another, that one alone.
    editor.select(0, 7);
    await userEvent.hover(editor.line(0));
    await expect.poll(() => pluses().length).toBe(1);
    await userEvent.click(pluses()[0] as HTMLElement);
    expect(editor.where()).toEqual(['lines 1–2']);
    await userEvent.keyboard('{Escape}');
    await userEvent.hover(editor.line(3));
    await expect.poll(() => pluses().length).toBe(1);
    await userEvent.click(pluses()[0] as HTMLElement);
    expect(editor.where()).toEqual(['line 4']);
    await userEvent.keyboard('{Escape}');
    // Below the text, and away from it, none.
    const box = editor.view.scrollDOM.getBoundingClientRect();
    editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { clientY: box.bottom - 5 }));
    await expect.poll(() => pluses().length).toBe(0);
    await userEvent.hover(editor.line(1));
    await expect.poll(() => pluses().length).toBe(1);
    editor.view.dom.dispatchEvent(new MouseEvent('mouseleave'));
    await expect.poll(() => pluses().length).toBe(0);
  });

  it('are edited, deleted, and folded to their icon', async () => {
    const editor = mount(new EditorDocument(TEXT), [note(1), note(2, 9)]);
    // One past the text's end is left out.
    expect(editor.cards()).toEqual([['Note', 'line 2', 'Edit', 'Delete', 'Why?']]);
    await userEvent.click(editor.button('Edit'));
    expect(editor.cards()).toEqual([]);
    expect(editor.field()?.value).toBe('Why?');
    await userEvent.keyboard('{Control>}{End}{/Control} Say.');
    await userEvent.click(editor.button('Save'));
    expect(editor.events.change).toHaveBeenCalledExactlyOnceWith('n1', 'Why? Say.');
    expect(editor.cards()).toEqual([['Note', 'line 2', 'Edit', 'Delete', 'Why? Say.']]);
    const icon = () => editor.root.querySelector('.cerebro-noteIcon') as HTMLElement;
    expect(icon().title).toBe('Hide Note');
    await userEvent.click(icon());
    expect(editor.cards()).toEqual([]);
    expect(editor.noted()).toEqual([]);
    await expect.poll(() => icon().title).toBe('Show Note');
    // The right button is the gutter's menu's; a press beside the icon is the gutter's.
    await userEvent.click(icon(), { button: 'right' });
    await userEvent.click(icon().parentElement as HTMLElement, { position: { x: 1, y: 1 } });
    expect(editor.cards()).toEqual([]);
    await userEvent.click(icon());
    expect(editor.cards()).toHaveLength(1);
    await userEvent.click(editor.button('Delete'));
    expect(editor.events.remove).toHaveBeenCalledExactlyOnceWith('n1');
    expect(editor.cards()).toEqual([]);
    expect(editor.view.hasFocus).toBe(true);
  });

  it('sent, say whether their lines have changed, and are resolved or sent again', async () => {
    const editor = mount(new EditorDocument(TEXT), [
      { ...note(0), sent: 'same' },
      { ...note(1), sent: 'changed' },
    ]);
    expect(editor.cards()).toEqual([
      ['Sent', 'line 1', 'Send Again', 'Resolve', 'Why?'],
      ['Sent', 'line 2 · changed since', 'Send Again', 'Resolve', 'Why?'],
    ]);
    await userEvent.click(editor.button('Send Again'));
    expect(editor.events.resend).toHaveBeenCalledExactlyOnceWith('n0');
    expect(editor.cards()[0]).toEqual(['Note', 'line 1', 'Edit', 'Delete', 'Why?']);
    await userEvent.click(editor.button('Resolve'));
    expect(editor.events.remove).toHaveBeenCalledExactlyOnceWith('n1');
  });

  it('share a line’s icon, and keep the text’s menu off their cards', () => {
    const editor = mount(new EditorDocument(TEXT), [
      note(1),
      { ...note(0, 1, 'Both'), folded: true },
    ]);
    expect(editor.root.querySelectorAll('.cerebro-noteIcon')).toHaveLength(1);
    expect(editor.cards()).toEqual([['Note', 'line 2', 'Edit', 'Delete', 'Why?']]);
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    const above = vi.fn();
    editor.view.dom.addEventListener('contextmenu', above);
    editor.root.querySelector('.cerebro-note')?.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    expect(above).not.toHaveBeenCalled();
  });

  it('move with their lines, and say where to', () => {
    const editor = mount(new EditorDocument(TEXT), [note(1, 2)]);
    const { view, events } = editor;
    const last = () => events.moved.mock.lastCall?.[0].get('n1');
    const edit = (from: number, to: number, insert: string) => {
      view.dispatch({ changes: { from, to, insert } });
    };
    // On another line: nowhere.
    edit(3, 3, '!');
    expect(events.moved).not.toHaveBeenCalled();
    edit(0, 0, 'zero\n');
    expect(last()).toEqual({ line: 2, last: 3, quote: 'two\nthree' });
    expect(editor.where()).toEqual(['lines 3–4']);
    // A line break before them isn't theirs; one in them is, and what's typed at their ends.
    edit(10, 10, '\n');
    expect(last()).toEqual({ line: 3, last: 4, quote: 'two\nthree' });
    edit(14, 14, '\nand');
    expect(last()).toEqual({ line: 3, last: 5, quote: 'two\nand\nthree' });
    edit(24, 24, '?');
    expect(last()).toEqual({ line: 3, last: 5, quote: 'two\nand\nthree?' });
    // Rewritten, from before them to after: what's there instead is theirs.
    edit(9, 26, '!\nnew\nf');
    expect(last()?.quote).toContain('new');
  });

  it('go with their lines, but not from a line emptied to be typed again', () => {
    const editor = mount(new EditorDocument(TEXT), [note(1), note(3)]);
    const { view, events } = editor;
    view.dispatch({ changes: { from: 4, to: 7 } });
    expect(events.moved).toHaveBeenLastCalledWith(
      new Map([['n1', { line: 1, last: 1, quote: '' }]]),
    );
    view.dispatch({ changes: { from: 4, to: 5 } });
    expect(events.moved.mock.lastCall?.[0].get('n1')).toBeUndefined();
    expect(events.moved.mock.lastCall?.[0].has('n1')).toBe(true);
    expect(events.moved.mock.lastCall?.[0].get('n3')).toEqual({ line: 2, last: 2, quote: 'four' });
    expect(editor.where()).toEqual(['line 3']);
  });

  it('keep what’s being typed as the text changes, and between a file’s editors', async () => {
    const doc = new EditorDocument(TEXT);
    let editor = mount(doc);
    editor.select(4);
    editor.add();
    await userEvent.keyboard('Half a');
    const field = editor.field();
    // A line added above: the same field, its caret in it, and its lines' numbers.
    editor.view.dispatch({ changes: { from: 0, insert: 'zero\n' } });
    expect(editor.where()).toEqual(['line 3']);
    expect(editor.field()).toBe(field);
    expect(editor.root.activeElement).toBe(field);
    // Its line gone: on the one there.
    editor.view.dispatch({ changes: { from: 9, to: 13 } });
    expect(editor.where()).toEqual(['line 3']);
    expect(editor.field()?.value).toBe('Half a');
    cleanup?.();
    editor = mount(doc);
    expect(editor.field()?.value).toBe('Half a');
    editor.field()?.focus();
    await userEvent.keyboard('{Control>}{End}{/Control} note{Enter}');
    expect(editor.events.add).toHaveBeenCalledExactlyOnceWith(
      { line: 2, last: 2, quote: 'three' },
      'Half a note',
    );
    // With none being typed, the next has none.
    cleanup?.();
    editor = mount(doc);
    expect(editor.field()).toBeNull();
  });

  it('take the keyboard back to one being typed out of sight, or under a folded part', async () => {
    const editor = mount(new EditorDocument(`${'line\n'.repeat(400)}if (a) {\n  b();\n}\n`));
    // Nothing folds until the text's parsed, which takes a slow machine a while (measured, the
    // parser's time run out at once).
    const fold = () =>
      expect.poll(() => runEditorAction(editor.view.contentDOM, 'fold')).toBe(true);
    editor.add();
    await userEvent.keyboard('Half');
    editor.select(editor.view.state.doc.length);
    editor.view.focus();
    editor.view.scrollDOM.scrollTop = 1e6;
    await expect.poll(editor.field).toBeNull();
    editor.add();
    await expect.poll(() => editor.root.activeElement?.className).toBe('cerebro-note__field');
    expect(editor.field()?.value).toBe('Half');
    await userEvent.keyboard('{Escape}');
    // On a folded part's first line: under it, with the part still folded.
    editor.select(2005);
    await fold();
    editor.add();
    await expect.poll(() => editor.root.activeElement?.className).toBe('cerebro-note__field');
    await userEvent.keyboard('{Escape}');
    // In a part folded since: unfolded.
    runEditorAction(editor.view.contentDOM, 'unfold');
    editor.select(2015);
    editor.add();
    await userEvent.keyboard('Half');
    editor.select(2005);
    editor.view.focus();
    await fold();
    await expect.poll(editor.field).toBeNull();
    editor.select(0);
    editor.add();
    expect(editor.root.activeElement).toBe(editor.field());
    expect(editor.where()).toEqual(['line 402']);
  });

  it('show in what shows of a wide or long text, which only scrolls down for them', async () => {
    const long = `${'wide '.repeat(100)}\n`.repeat(60);
    const editor = mount(new EditorDocument(long), [note(0)]);
    const { scrollDOM } = editor.view;
    const card = () =>
      (editor.root.querySelector('.cerebro-note') as HTMLElement).getBoundingClientRect();
    const right = scrollDOM.getBoundingClientRect().right;
    await expect.poll(() => card().right).toBeLessThan(right);
    const { left } = card();
    scrollDOM.scrollLeft = 300;
    await expect.poll(() => card().left).toBe(left);
    scrollDOM.scrollLeft = 0;
    // The last line that shows: its field is below.
    const bottom = scrollDOM.getBoundingClientRect().bottom;
    editor.select(editor.view.posAtCoords({ x: left + 5, y: bottom - 25 }) as number);
    editor.add();
    expect(card().right).toBeLessThan(right);
    const field = editor.field() as HTMLTextAreaElement;
    expect((field.parentElement as HTMLElement).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      bottom + 1,
    );
    expect(scrollDOM.scrollLeft).toBe(0);
    expect(editor.root.activeElement).toBe(field);
  });

  it('aren’t in an editor that keeps none', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const handle = render(() => <CodeEditor path="a.ts" text="a" />, container);
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = container.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
    expect(root.querySelector('.cerebro-notes')).toBeNull();
    expect(runEditorAction(root.querySelector('.cm-content') as HTMLElement, 'addNote')).toBe(
      false,
    );
  });
});
