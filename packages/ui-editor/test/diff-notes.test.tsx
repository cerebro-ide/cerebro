import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { EditorView } from '@codemirror/view';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  DiffEditor,
  followLines,
  runEditorAction,
  UnifiedDiffEditor,
  type DiffEditorProps,
  type LineNote,
  type NoteDraft,
  type NotePlace,
} from '../src/index.js';

const cleanup: (() => void)[] = [];

afterEach(async () => {
  for (const clean of cleanup.splice(0)) clean();
  await userEvent.cleanup();
});

const note = (line: number, last = line, more: Partial<LineNote> = {}): LineNote => ({
  id: `n${String(line)}`,
  line,
  last,
  text: 'Why?',
  ...more,
});

/** A file's diff with its notes kept as the app keeps them; made again by `show`. */
function open(viewer: 'side by side' | 'unified', start: readonly LineNote[] = []) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 500px;';
  document.body.append(container);
  const notes = signal<readonly LineNote[]>(start);
  const added = vi.fn((at: NotePlace, text: string) => {
    notes.set([...notes.peek(), { id: 'new', line: at.line, last: at.last, text }]);
  });
  const moved = vi.fn((places: ReadonlyMap<string, NotePlace | undefined>) => {
    notes.set(
      notes.peek().flatMap((each) => {
        const at = places.get(each.id);
        if (at) return [{ ...each, line: at.line, last: at.last }];
        return places.has(each.id) ? [] : [each];
      }),
    );
  });
  const nothing = () => undefined;
  const noteDraft: NoteDraft = {};
  let handle: { dispose(): void } | undefined;
  const root = () =>
    (container.querySelector('.cerebro-editor-diff') as HTMLElement).shadowRoot as ShadowRoot;
  const pane = () =>
    root().querySelector(viewer === 'unified' ? '.cm-editor' : '.cm-diff-b') as HTMLElement;
  const view = () => EditorView.findFromDOM(pane()) as EditorView;
  const show = (original: string, text: string, more: Partial<DiffEditorProps> = {}) => {
    handle?.dispose();
    const props: DiffEditorProps = {
      path: 'a.txt',
      original,
      text,
      notes: () => notes.get(),
      noteEvents: {
        add: added,
        change: nothing,
        fold: nothing,
        remove: nothing,
        resend: nothing,
        moved,
      },
      noteDraft,
      onEdit: nothing,
      ...more,
    };
    handle = render(
      () => (viewer === 'unified' ? <UnifiedDiffEditor {...props} /> : <DiffEditor {...props} />),
      container,
    );
  };
  cleanup.push(() => {
    handle?.dispose();
    container.remove();
  });
  const all = (selector: string) => [...pane().querySelectorAll<HTMLElement>(selector)];
  /** The caret at the start of `line` as it's shown, or the lines to `last` selected. */
  const select = (line: string, last = line) => {
    const { doc } = view().state;
    const find = (text: string) => {
      for (let n = 1; n <= doc.lines; n++) if (doc.line(n).text === text) return doc.line(n);
      throw new Error(`No line ${text}`);
    };
    view().dispatch({
      selection: { anchor: find(line).from, head: line === last ? find(line).from : find(last).to },
    });
    view().focus();
  };
  return {
    root,
    view,
    show,
    notes,
    added,
    moved,
    select,
    all,
    add: () => runEditorAction(view().contentDOM, 'addNote'),
    field: () => root().querySelector<HTMLTextAreaElement>('.cerebro-note__field'),
    cards: () => all('.cerebro-note__text').map((card) => card.textContent),
    where: () => all('.cerebro-note__head .cerebro-note__lines').map((e) => e.textContent),
    noted: () => all('.cerebro-noted').map((line) => line.textContent),
  };
}

const LINES = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`);

describe.each(['side by side', 'unified'] as const)('review notes in a diff, %s', (viewer) => {
  it('are on the right’s lines, numbered as in the file', async () => {
    const diff = open(viewer, [note(2)]);
    diff.show('a\nold 1\nold 2\nb\n', 'a\nnew\nb\nc\n');
    expect(diff.noted()).toEqual(['b']);
    expect(diff.where()).toEqual(['line 3']);
    // Added on those selected.
    diff.select('new', 'b');
    diff.add();
    expect(diff.where()).toContain('lines 2–3');
    await userEvent.keyboard('Both{Enter}');
    expect(diff.added).toHaveBeenCalledExactlyOnceWith(
      { line: 1, last: 2, quote: 'new\nb' },
      'Both',
    );
    expect(diff.cards().sort()).toEqual(['Both', 'Why?']);
  });

  it('move with their lines as the right’s edited', async () => {
    const edited: string[] = [];
    const diff = open(viewer, [note(2), note(3)]);
    diff.show('a\nold\nb\nc\n', 'a\nnew\nb\nc\n', { onEdit: (text) => edited.push(text) });
    diff.select('new');
    await userEvent.keyboard('more{Enter}');
    expect(edited.at(-1)).toBe('a\nmore\nnew\nb\nc\n');
    await expect.poll(diff.noted).toEqual(['b', 'c']);
    expect(diff.notes.peek().map(({ line }) => line)).toEqual([3, 4]);
    expect(diff.where()).toEqual(['line 4', 'line 5']);
    // An edit that moves none tells of none.
    diff.moved.mockClear();
    diff.select('');
    await userEvent.keyboard('d');
    await expect.poll(() => edited.at(-1)).toBe('a\nmore\nnew\nb\nc\nd');
    expect(diff.moved).not.toHaveBeenCalled();
    // Its line's gone with its text.
    diff.select('b');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{Delete}');
    await expect.poll(diff.noted).toEqual(['c']);
  });

  it('stay as typed when the file changes elsewhere, on their lines, with the keyboard', async () => {
    const diff = open(viewer);
    diff.show('a\nb\nc', 'a\nb2\nc');
    diff.select('c');
    diff.add();
    await userEvent.keyboard('Half a note{ArrowLeft}');
    // An agent adds a line above, and changes one.
    diff.show('a\nb\nc', 'zero\na\nb3\nc');
    expect(diff.where()).toEqual(['line 4']);
    expect(diff.field()?.value).toBe('Half a note');
    await expect.poll(() => diff.root().activeElement).toBe(diff.field());
    expect(diff.field()?.selectionStart).toBe(10);
    // Its line's gone: where it was.
    diff.show('a\nb\nc', 'zero\na\nb3');
    expect(diff.where()).toEqual(['line 3']);
    await userEvent.keyboard('{Escape}');
    diff.show('a\nb\nc', 'zero');
    expect(diff.field()).toBeNull();
  });

  it('keep what’s typed as the text’s edited, the keyboard left where it is', async () => {
    const diff = open(viewer);
    diff.show('a\nb\nc', 'a\nb2\nc');
    diff.select('c');
    diff.add();
    await userEvent.keyboard('Half');
    diff.select('b2');
    await userEvent.keyboard('x{Enter}');
    await expect.poll(diff.where).toEqual(['line 4']);
    expect(diff.field()?.value).toBe('Half');
    expect(diff.noted()).toEqual(['c']);
    // Made again, the keyboard isn't taken to it.
    diff.show('a\nb\nc', 'a\nx\nb2\nc');
    await new Promise(requestAnimationFrame);
    expect(diff.field()?.value).toBe('Half');
    expect(diff.root().activeElement).toBeNull();
  });

  it('keep their lines out of the folds, unless folded away themselves', () => {
    const diff = open(viewer, [note(30), note(20, 20, { folded: true }), note(99)]);
    diff.show(['old', ...LINES].join('\n'), ['new', ...LINES].join('\n'), {
      collapse: () => true,
      context: () => 1,
    });
    expect(diff.noted()).toEqual(['line 29']);
    diff.notes.set([note(20, 20, { folded: true })]);
    diff.show(['old', ...LINES].join('\n'), ['new', ...LINES].join('\n'), {
      collapse: () => true,
      context: () => 1,
    });
    expect(diff.all('.cm-line')).toHaveLength(viewer === 'unified' ? 3 : 2);
    // None kept: as a diff without them.
    diff.show('a', 'b', { notes: undefined, noteEvents: undefined, noteDraft: undefined } as never);
    expect(diff.add()).toBe(false);
    expect(diff.all('.cerebro-notes')).toEqual([]);
  });

  it('keep their actions in the card in a narrow pane', () => {
    const diff = open(viewer, [note(0)]);
    diff.show('a', 'b');
    const container = diff.root().host.parentElement as HTMLElement;
    container.style.width = viewer === 'unified' ? '260px' : '420px';
    const [card, ...actions] = diff.all('.cerebro-note, .cerebro-note__action');
    const right = (element: HTMLElement | undefined) =>
      (element as HTMLElement).getBoundingClientRect().right;
    return expect
      .poll(() => right(card) < right(container) && actions.every((a) => right(a) <= right(card)))
      .toBe(true);
  });

  it('go unmoved past the text’s end', async () => {
    const diff = open(viewer, [note(9)]);
    diff.show('a', 'b');
    diff.select('b');
    await userEvent.keyboard('x');
    await expect.poll(() => diff.view().state.doc.toString()).toContain('xb');
    expect(diff.moved).not.toHaveBeenCalled();
  });
});

describe('review notes on lines as they were', () => {
  it('are on the left, side by side, and said to be', async () => {
    const diff = open('side by side', [note(1, 1, { older: true })]);
    diff.show('a\nold\nb', 'a\nb');
    const left = diff.root().querySelector('.cm-diff-a') as HTMLElement;
    expect(left.querySelector('.cerebro-noted')?.textContent).toBe('old');
    expect(diff.noted()).toEqual([]);
    const view = EditorView.findFromDOM(left) as EditorView;
    view.dispatch({ selection: { anchor: 2 } });
    runEditorAction(view.contentDOM, 'addNote');
    await userEvent.keyboard('Why');
    // Kept as the file changes, on its side.
    diff.show('a\nold\nb', 'a\nb\nc');
    await expect.poll(() => diff.root().activeElement).toBe(diff.field());
    expect(diff.field()?.closest('.cm-diff-a')).not.toBeNull();
    await userEvent.keyboard('?{Enter}');
    expect(diff.added).toHaveBeenCalledExactlyOnceWith(
      { line: 1, last: 1, quote: 'old', older: true },
      'Why?',
    );
  });

  it('are on the removed ones, unified; among others, it’s the others they’re on', async () => {
    const diff = open('unified', [note(1, 1, { older: true })]);
    diff.show('a\nold\nb', 'a\nb');
    expect(diff.noted()).toEqual(['old']);
    diff.select('old');
    diff.add();
    await userEvent.keyboard('Why?{Enter}');
    expect(diff.added).toHaveBeenLastCalledWith(
      { line: 1, last: 1, quote: 'old', older: true },
      'Why?',
    );
    diff.select('a', 'b');
    diff.add();
    await userEvent.keyboard('Both{Enter}');
    expect(diff.added).toHaveBeenLastCalledWith({ line: 0, last: 1, quote: 'a\nb' }, 'Both');
    // A line put back is the file's as it is.
    diff.select('old');
    diff.add();
    await userEvent.keyboard('Half');
    diff.show('a\nold\nb', 'a\nold\nb');
    expect(diff.field()?.value).toBe('Half');
    await expect.poll(() => diff.root().activeElement).toBe(diff.field());
    await userEvent.keyboard('{Enter}');
    expect(diff.added).toHaveBeenLastCalledWith({ line: 1, last: 1, quote: 'old' }, 'Half');
  });
});

describe('following lines from one text to another', () => {
  it('says where they are, and what they say there', () => {
    const at = followLines('a\r\nb\nc', 'zero\na\nB\nc');
    expect(at({ line: 0, last: 0 })).toEqual({ line: 1, last: 1, quote: 'a' });
    expect(at({ line: 1, last: 2 })).toEqual({ line: 2, last: 3, quote: 'B\nc' });
    expect(at({ line: 3, last: 3 })).toBeUndefined();
    expect(followLines('a\nb\nc', 'a\nc')({ line: 1, last: 1 })).toBeUndefined();
  });
});
