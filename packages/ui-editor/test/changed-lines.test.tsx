import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { EditorSelection, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { signal } from '@cerebro-ide/reactive';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  changedLines,
  CodeEditor,
  editorHistory,
  EditorDocument,
  hasEditorAction,
  historyNamesIn,
  type CodeEditorProps,
  type Committed,
} from '../src/index.js';
import { rollBackLines } from '../src/changed-lines.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  await userEvent.cleanup();
});

function mount(props: Omit<CodeEditorProps, 'path'>, path = 'a.ts') {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 500px;';
  document.body.append(container);
  const handle = render(() => <CodeEditor path={path} {...props} />, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  (root.querySelector('.cm-content') as HTMLElement).focus();
  return root;
}

const lines = (text: string) => Text.of(text.split('\n'));
const committed = (text: string, options: Partial<Committed> = {}): Committed => ({
  text,
  stripe: true,
  whitespace: false,
  ...options,
});
/** The marks in the gutter, by line from 1: each one's kind. */
const marks = (root: ShadowRoot) => {
  const numbers = [
    ...root.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement'),
  ].filter((e) => e.style.visibility !== 'hidden');
  return [...root.querySelectorAll<HTMLElement>('.cerebro-change')].map((mark) => {
    const { top } = mark.getBoundingClientRect();
    const line = numbers.find((n) => Math.abs(n.getBoundingClientRect().top - top) < 2);
    return `${String(line?.textContent)} ${mark.className.replace(/cm-gutterElement|cerebro-change--|cerebro-change(?= )|cm-active\w+/g, '').trim()}`;
  });
};
const popup = (root: ShadowRoot) => root.querySelector('.cerebro-changed');
const was = (root: ShadowRoot) =>
  [...root.querySelectorAll('.cerebro-changed .cm-line')].map((line) => line.textContent);
const button = (root: ShadowRoot, label: string) =>
  root.querySelector<HTMLButtonElement>(`.cerebro-changed [aria-label="${label}"]`);
const press = (root: ShadowRoot, index: number, options: MouseEventInit = {}) => {
  const mark = root.querySelectorAll('.cerebro-change')[index] as HTMLElement;
  const { left, top } = mark.getBoundingClientRect();
  mark.dispatchEvent(
    new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      clientX: left + 1,
      clientY: top + 5,
      ...options,
    }),
  );
};

const WAS = 'one\ntwo\nthree\nfour\nfive\nsix';
/** One line added, one modified, one gone in the middle, and one at the end. */
const NOW = 'new\none\nTWO\nthree\nfive';

describe('the lines changed since the last commit', () => {
  it('are marked on the caret’s line too', async () => {
    const root = mount({
      document: new EditorDocument('one\nTWO'),
      committed: () => committed('one\ntwo'),
    });
    const colour = () =>
      getComputedStyle(root.querySelector('.cerebro-change') as Element).backgroundColor;
    await expect.poll(() => root.querySelector('.cerebro-change')).not.toBeNull();
    const elsewhere = colour();
    await userEvent.keyboard('{ArrowDown}');
    const mark = root.querySelector('.cerebro-change') as Element;
    await expect.poll(() => mark.classList).toContain('cm-activeLineGutter');
    expect(colour()).toBe(elsewhere);
    // And on the stripe, the same.
    const onStripe = root.querySelector('.cerebro-changeMark') as Element;
    expect(getComputedStyle(onStripe).backgroundColor).toBe(elsewhere);
  });

  it('are told by kind; white space alone, as such, if asked', () => {
    expect(changedLines(lines(WAS), lines(NOW)).map((c) => [c.kind, c.start2, c.end2])).toEqual([
      ['inserted', 0, 1],
      ['modified', 2, 3],
      ['deleted', 4, 4],
      ['deleted', 5, 5],
    ]);
    const kinds = (whitespace?: boolean) =>
      changedLines(lines('a b\nx\nc'), lines('  a  b\nx\nd'), whitespace).map((c) => c.kind);
    expect(kinds()).toEqual(['modified', 'modified']);
    expect(kinds(true)).toEqual(['whitespace', 'modified']);
  });

  it('are marked in the gutter and on the stripe, compared again once typing pauses', async () => {
    const at = signal<Committed | undefined>(undefined);
    const document = new EditorDocument(NOW);
    const root = mount({ document, committed: () => at.get() });
    expect(marks(root)).toEqual([]);
    // Whatever its line breaks.
    at.set(committed(WAS.replaceAll('\n', '\r\n')));
    const all = ['1 inserted', '3 modified', '5 deleted', '5 deleted below'];
    // The last two are on one line, which has one mark: the first's.
    await expect.poll(() => marks(root)).toEqual(all.slice(0, 3));
    await expect.poll(() => root.querySelectorAll('.cerebro-changeMark').length).toBe(4);
    // A line added above: the marks move with theirs, then it's marked too.
    document.edit([{ from: 4, to: 4, insert: 'more\n' }]);
    await expect
      .poll(() => marks(root))
      .toEqual(['1 inserted', '2 inserted', '4 modified', '6 deleted']);
    at.set(committed(WAS, { stripe: false }));
    await expect.poll(() => root.querySelectorAll('.cerebro-changeMark').length).toBe(0);
    at.set(undefined);
    await expect.poll(() => marks(root)).toEqual([]);
    // Nothing to compare with: an edit marks nothing.
    document.edit([{ from: 0, to: 0, insert: 'x' }]);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(marks(root)).toEqual([]);
  });

  it('are shown as they were on a click, what went from them marked, until Escape', async () => {
    const onShowDiff = vi.fn();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const root = mount({
      document: new EditorDocument('a\nconst x = 2;\nb\n'),
      committed: () => committed('a\nconst x = 1;\nb\n'),
      onShowDiff,
    });
    await expect.poll(() => marks(root)).toEqual(['2 modified']);
    press(root, 0, { button: 2 });
    expect(popup(root)).toBeNull();
    press(root, 0);
    await expect.poll(() => was(root)).toEqual(['const x = 1;']);
    expect(popup(root)?.querySelector('.cm-diff-word-modified')?.textContent).toBe('1');
    expect(button(root, 'Previous Change')?.disabled).toBe(true);
    expect(button(root, 'Next Change')?.disabled).toBe(true);
    await userEvent.click(button(root, 'Copy') as Element);
    expect(writeText).toHaveBeenCalledWith('const x = 1;');
    await userEvent.keyboard('{Escape}');
    expect(popup(root)).toBeNull();
    press(root, 0);
    await expect.poll(() => popup(root)).not.toBeNull();
    await userEvent.click(button(root, 'Show Diff') as Element);
    expect(onShowDiff).toHaveBeenCalledWith(1);
    expect(popup(root)).toBeNull();
    // A line with none: the first.
    const strip = root.querySelector('.cerebro-changes') as HTMLElement;
    strip.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        clientY: strip.getBoundingClientRect().top + 8,
      }),
    );
    expect(popup(root)).toBeNull();
  });

  it('are gone through from the caret, and from the popup', async () => {
    const root = mount({ document: new EditorDocument(NOW), committed: () => committed(WAS) });
    await expect.poll(() => marks(root)).toHaveLength(3);
    const line = () => root.querySelector('.cm-activeLineGutter')?.textContent;
    const next = () =>
      userEvent.keyboard('{Control>}{Alt>}{Shift>}{ArrowDown}{/Shift}{/Alt}{/Control}');
    const previous = () =>
      userEvent.keyboard('{Control>}{Alt>}{Shift>}{ArrowUp}{/Shift}{/Alt}{/Control}');
    // From the first, which the caret's on.
    await next();
    expect(line()).toBe('3');
    await expect.poll(() => was(root)).toEqual(['two']);
    await next();
    expect(line()).toBe('5');
    await expect.poll(() => was(root)).toEqual(['four']);
    // In the popup: the one gone from the end, on the same line.
    await userEvent.click(button(root, 'Next Change') as Element);
    await expect.poll(() => was(root)).toEqual(['six']);
    await next();
    expect(line()).toBe('5');
    await userEvent.click(button(root, 'Previous Change') as Element);
    await expect.poll(() => was(root)).toEqual(['four']);
    await previous();
    expect(line()).toBe('3');
    await previous();
    expect(line()).toBe('1');
    // Added: nothing it was.
    await expect.poll(() => popup(root)).not.toBeNull();
    expect(was(root)).toEqual([]);
    expect(button(root, 'Copy')).toBeNull();
    expect(button(root, 'Show Diff')).toBeNull();
    await previous();
    expect(line()).toBe('1');
  });

  it('are put back: one in its popup, or the selection’s by Rollback Lines, which Undo names', async () => {
    const document = new EditorDocument(NOW);
    const root = mount({ document, committed: () => committed(WAS) });
    const content = root.querySelector('.cm-content') as HTMLElement;
    const text = () => document.text.peek().toString();
    await expect.poll(() => marks(root)).toHaveLength(3);
    press(root, 0);
    await expect.poll(() => popup(root)).not.toBeNull();
    await userEvent.click(button(root, 'Rollback Lines') as Element);
    expect(text()).toBe('one\nTWO\nthree\nfive');
    expect(popup(root)).toBeNull();
    await expect.poll(() => marks(root)).toEqual(['2 modified', '4 deleted']);
    expect(historyNamesIn(content)?.undo).toBe('Rollback Lines');
    // None on the caret's line; then all of them.
    const rollBack = () => userEvent.keyboard('{Control>}{Alt>}z{/Alt}{/Control}');
    await rollBack();
    expect(text()).toBe('one\nTWO\nthree\nfive');
    await userEvent.keyboard('{Control>}a{/Control}');
    await rollBack();
    expect(text()).toBe(WAS);
    await expect.poll(() => marks(root)).toEqual([]);
    editorHistory(content, 'undo');
    expect(text()).toBe('one\nTWO\nthree\nfive');
  });

  it('are put back by the lines selected, where each was added or has the one it was', async () => {
    const before = 'a\nb\nc\nd\nkeep\nx\ny\nend';
    const now = 'A\nB\nC\nD\nkeep\nXY\nend\nn1\nn2\nn3\nn4';
    const document = new EditorDocument(now);
    const root = mount({ document, committed: () => committed(before) });
    await expect.poll(() => marks(root)).toHaveLength(9);
    const view = EditorView.findFromDOM(
      root.querySelector('.cm-content') as HTMLElement,
    ) as EditorView;
    /** What's left once the lines from one to another are selected, some more too, and put back. */
    const rolled = (...ranges: [from: number, to: number][]) => {
      const { doc } = view.state;
      view.dispatch({
        selection: EditorSelection.create(
          ranges.map(([from, to]) => EditorSelection.range(doc.line(from).from, doc.line(to).to)),
        ),
      });
      expect(rollBackLines(view)).toBe(true);
      const text = document.text.peek().toString().split('\n').join(' ');
      editorHistory(view.contentDOM, 'undo');
      return text;
    };
    expect(rolled([2, 3])).toBe('A b c D keep XY end n1 n2 n3 n4');
    expect(rolled([1, 1], [3, 3])).toBe('a B c D keep XY end n1 n2 n3 n4');
    // Added, in the middle and at the end.
    expect(rolled([8, 8], [10, 11])).toBe('A B C D keep XY end n2');
    // Two lines made one: all of it.
    expect(rolled([5, 6])).toBe('A B C D keep x y end n1 n2 n3 n4');
    // As a press on a line's number selects it, to the next one's start.
    const { doc } = view.state;
    view.dispatch({ selection: { anchor: doc.line(2).from, head: doc.line(3).from } });
    rollBackLines(view);
    expect(document.text.peek().line(3).text).toBe('C');
    expect(document.text.peek().line(2).text).toBe('b');
  });

  it('are marked under the last line where the text’s end is gone', async () => {
    const root = mount({
      document: new EditorDocument('a'),
      committed: () => committed('a\nb'),
    });
    await expect.poll(() => marks(root)).toEqual(['1 deleted below']);
  });

  it('are none where the last commit hasn’t the file', async () => {
    const root = mount({ document: new EditorDocument('a'), committed: () => undefined });
    await userEvent.keyboard('{Control>}{Alt>}{Shift>}{ArrowDown}{/Shift}{/Alt}{/Control}{Escape}');
    expect(marks(root)).toEqual([]);
    expect(popup(root)).toBeNull();
  });

  it('are put back where they were added at the end', async () => {
    const document = new EditorDocument('a\nb\nc');
    const root = mount({ document, committed: () => committed('a') });
    await expect.poll(() => marks(root)).toEqual(['2 inserted', '3 inserted']);
    await userEvent.keyboard('{Control>}a{/Control}{Control>}{Alt>}z{/Alt}{/Control}');
    expect(document.text.peek().toString()).toBe('a');
  });

  it('are shown but not put back in a text that can’t be edited; none in one never compared', async () => {
    const root = mount({ text: 'b', committed: () => committed('a') }, 'plain');
    await expect.poll(() => marks(root)).toEqual(['1 modified']);
    press(root, 0);
    await expect.poll(() => was(root)).toEqual(['a']);
    expect(button(root, 'Rollback Lines')).toBeNull();
    const content = root.querySelector('.cm-content') as HTMLElement;
    expect(hasEditorAction(content, 'nextChange')).toBe(true);
    expect(hasEditorAction(content, 'rollBackLines')).toBe(false);
    cleanup?.();
    const other = mount({ document: new EditorDocument('b') });
    expect(hasEditorAction(other.querySelector('.cm-content') as Element, 'nextChange')).toBe(
      false,
    );
  });
});
