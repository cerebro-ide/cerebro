import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { Text } from '@codemirror/state';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { compare } from '../src/compare.js';
import {
  diffSource,
  hasEditorAction,
  runEditorAction,
  shownIn,
  UnifiedDiffEditor,
  type DiffControl,
  type DiffEditorProps,
  type FileScope,
} from '../src/index.js';
import { unify } from '../src/unified.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function mount(props: Omit<DiffEditorProps, 'syncScroll' | 'align'>) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 300px;';
  document.body.append(container);
  const handle = render(() => <UnifiedDiffEditor {...props} />, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-diff') as HTMLElement).shadowRoot as ShadowRoot;
}

const texts = (root: ShadowRoot, selector: string) =>
  [...root.querySelectorAll(selector)].map((element) => element.textContent);

describe('unifying two texts', () => {
  const text = (lines: string[]) => Text.of(lines);
  const run = (a: string[], b: string[], ...policies: [] | ['whitespacesAndEmptyLines']) =>
    unify(text(a), text(b), compare(text(a), text(b), ...policies));

  it('puts each change’s removed lines above its added ones, among the right’s', () => {
    const unified = run(['a', 'old', 'b', 'gone'], ['a', 'new', 'b', 'added', 'c']);
    expect(unified.text.split('\n')).toEqual(['a', 'old', 'new', 'b', 'gone', 'added', 'c']);
    expect(unified.lines).toEqual([
      { a: 0, b: 0 },
      { a: 1, b: undefined },
      { a: undefined, b: 1 },
      { a: 2, b: 2 },
      { a: 3, b: undefined },
      { a: undefined, b: 3 },
      { a: undefined, b: 4 },
    ]);
    expect(unified.blocks.map(({ start, middle, end }) => [start, middle, end])).toEqual([
      [1, 2, 3],
      [4, 5, 7],
    ]);
  });

  it('numbers the left’s lines while it has them, where unchanged runs differ', () => {
    const unified = run(['a', 'b'], ['a', '', 'b'], 'whitespacesAndEmptyLines');
    expect(unified.blocks).toEqual([]);
    expect(unified.lines).toEqual([
      { a: 0, b: 0 },
      { a: 1, b: 1 },
      { a: undefined, b: 2 },
    ]);
  });
});

describe('the unified diff editor', () => {
  it('knows the file it shows', () => {
    const root = mount({ path: 'a.ts', original: 'a', text: 'b' });
    const contents = [...root.querySelectorAll('.cm-content')];
    expect([...new Set(contents.map(shownIn))]).toEqual(['a.ts']);
  });

  it('shows both texts as one, removed lines as deleted and added as inserted, with both numbers', async () => {
    const root = mount({
      path: 'a.ts',
      original: 'const a = 1;\nconst same = 0;\nconst gone = 2;\n',
      text: 'const a = 3;\nconst same = 0;\n',
    });
    expect(texts(root, '.cm-line')).toEqual([
      'const a = 1;',
      'const a = 3;',
      'const same = 0;',
      'const gone = 2;',
      '',
    ]);
    expect(texts(root, '.cm-diff-deleted')).toEqual(['const a = 1;', 'const gone = 2;']);
    expect(texts(root, '.cm-diff-inserted')).toEqual(['const a = 3;']);
    // Changed text in the full colour, by the side it's on; the lines lighter.
    expect(texts(root, '.cm-diff-word-deleted')).toEqual(['1']);
    expect(texts(root, '.cm-diff-word-inserted')).toEqual(['3']);
    const word = root.querySelector('.cm-diff-word-inserted') as Element;
    expect(getComputedStyle(word).backgroundColor).toBe('rgb(41, 68, 54)');
    expect(root.querySelectorAll('.cm-diff-words')).toHaveLength(2);
    // The left's line numbers, then the right's: none where a line isn't on that side.
    await expect
      .poll(() => texts(root, '.cm-diff-numbers-a .cm-gutterElement').slice(1))
      .toEqual(['1', '', '2', '3', '4']);
    expect(texts(root, '.cm-diff-numbers-b .cm-gutterElement').slice(1)).toEqual([
      '',
      '1',
      '2',
      '',
      '3',
    ]);
    // Both columns in the change's colour.
    for (const side of ['a', 'b']) {
      const marked = `.cm-diff-numbers-${side} .cm-diff-gutter-deleted`;
      expect(root.querySelectorAll(marked)).toHaveLength(2);
    }
    // Read-only.
    const content = root.querySelector('.cm-content') as HTMLElement;
    await userEvent.click(content);
    await userEvent.keyboard('x');
    expect(texts(root, '.cm-line')[0]).toBe('const a = 1;');
  });

  it('marks text added within a line on its added line alone', () => {
    const root = mount({ path: 'a.ts', original: 'f(x);', text: 'f(x, y);' });
    expect(texts(root, '.cm-diff-word-inserted')).toEqual([', y']);
    expect(root.querySelector('.cm-diff-word-deleted')).toBeNull();
  });

  it('marks lines alone when highlighting by lines, and compares again as the policies change', async () => {
    const ignore = signal<'none' | 'trim'>('none');
    const highlight = signal<'words' | 'lines'>('lines');
    const root = mount({
      path: 'a.txt',
      original: 'x\n  y\n',
      text: 'z\ny\n',
      ignore: () => ignore.get(),
      highlight: () => highlight.get(),
    });
    expect(texts(root, '.cm-diff-line')).toEqual(['x', '  y', 'z', 'y']);
    expect(root.querySelector('.cm-diff-words')).toBeNull();
    ignore.set('trim');
    await expect.poll(() => texts(root, '.cm-diff-line')).toEqual(['x', 'z']);
    expect(texts(root, '.cm-line')).toEqual(['x', 'z', 'y', '']);
    highlight.set('words');
    await expect.poll(() => root.querySelectorAll('.cm-diff-words').length).toBe(2);
  });

  it('collapses unchanged lines, shows more of them on a click, and goes from change to change', async () => {
    const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
    const text = original.with(10, 'one').with(30, 'two').with(50, 'three');
    const collapse = signal(true);
    const fontSize = signal(13);
    let control: DiffControl | undefined;
    const root = mount({
      path: 'a.txt',
      original: original.join('\n'),
      text: text.join('\n'),
      collapse: () => collapse.get(),
      fontSize: () => fontSize.get(),
      tabSize: () => 2,
      control: (diff) => {
        control = diff;
      },
    });
    const diff = control as DiffControl;
    const folds = () => texts(root, '.cm-diff-fold');
    // Before the first, between each two (11 lines less 8 of context), and after the last.
    await expect.poll(() => folds().length).toBe(4);
    const band = () => root.querySelector('.cm-diff-fold') as HTMLElement;
    expect(band().getAttribute('aria-label')).toBe('6 unchanged lines');
    // 4 more lines shown: 2 left before the first change.
    band().click();
    await expect.poll(() => band().getAttribute('aria-label')).toBe('2 unchanged lines');
    // Then 8 more would leave none folded: all shown.
    band().click();
    await expect.poll(() => folds().length).toBe(3);
    collapse.set(false);
    await expect.poll(() => folds().length).toBe(0);
    collapse.set(true);
    await expect.poll(() => folds().length).toBe(4);
    // The caret at the first change to start with; Next and Previous from there.
    const source = () => diffSource(root.host);
    expect(source()).toEqual({ line: 10, column: 0 });
    expect(diff.hasPrevious()).toBe(false);
    diff.next();
    expect(source()).toEqual({ line: 30, column: 0 });
    diff.next();
    expect(diff.hasNext()).toBe(false);
    diff.next();
    diff.previous();
    expect(source()).toEqual({ line: 30, column: 0 });
    // Taking the font's size.
    fontSize.set(20);
    await expect
      .poll(() => getComputedStyle(root.querySelector('.cm-scroller') as Element).fontSize)
      .toBe('20px');
  });

  it('leaves the lines of context asked for by each change, folded again as they change', async () => {
    const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
    const context = signal(1);
    const root = mount({
      path: 'a.txt',
      original: original.join('\n'),
      text: original.with(30, 'changed').join('\n'),
      collapse: () => true,
      context: () => context.get(),
    });
    const folds = () =>
      [...root.querySelectorAll('.cm-diff-fold')].map((band) => band.getAttribute('aria-label'));
    // 30 lines before the change, 1 left; 29 after it.
    await expect.poll(folds).toEqual(['29 unchanged lines', '28 unchanged lines']);
    context.set(8);
    await expect.poll(folds).toEqual(['22 unchanged lines', '21 unchanged lines']);
  });

  it('names what the text goes on in after a fold, in the file’s lines on either side', async () => {
    // Two lines gone at the 10th, one changed at the 40th; each symbol by its lines in the file.
    const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
    const text = original.with(40, 'changed').toSpliced(10, 2);
    const scope = (name: string, from: number, to: number): FileScope => ({
      name,
      from: { line: from, column: 0 },
      to: { line: to, column: 1 },
      at: { line: from, column: 0 },
      children: [],
    });
    const texts = { path: 'a.txt', original: original.join('\n'), text: text.join('\n') };
    const names = (root: ShadowRoot) =>
      [...root.querySelectorAll('.cm-diff-fold')].map((fold) => fold.textContent.trim());
    // The second fold goes on at the original's 36th line, the text's 34th.
    const answers: ((found: FileScope[]) => void)[] = [];
    const ignore = signal<'none' | 'whitespacesAndEmptyLines'>('none');
    const ask = vi.fn(
      () =>
        new Promise<FileScope[]>((resolve) => {
          answers.push(resolve);
        }),
    );
    // Not asked for with nothing folded.
    mount({ ...texts, scopes: ask });
    expect(ask).not.toHaveBeenCalled();
    cleanup?.();
    const root = mount({ ...texts, collapse: () => true, scopes: ask, ignore: () => ignore.get() });
    await expect.poll(() => ask.mock.calls).toEqual([[texts.text]]);
    // Compared again before the answer: that one's dropped.
    ignore.set('whitespacesAndEmptyLines');
    answers[0]?.([scope('dropped', 1, 50)]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(names(root)).toEqual(['', '', '']);
    cleanup?.();
    const right = mount({
      ...texts,
      collapse: () => true,
      scopes: () => Promise.resolve([scope('until', 20, 33), scope('from', 33, 36)]),
    });
    await expect.poll(() => names(right)).toEqual(['', 'from', '']);
    cleanup?.();
    const left = mount({
      ...texts,
      collapse: () => true,
      fileSide: 'a',
      scopes: () => Promise.resolve([scope('until', 20, 35), scope('from', 35, 38)]),
    });
    await expect.poll(() => names(left)).toEqual(['', 'from', '']);
  });

  it('shows the problems of the file as it is on its lines among both sides’, opening the fold of one gone to', async () => {
    const same = Array.from({ length: 30 }, (_, i) => `line ${String(i)}`);
    const texts = {
      path: 'a.txt',
      original: ['old', 'older', ...same].join('\n'),
      text: ['new', ...same].join('\n'),
    };
    const at = (line: number, column: number) => ({ line, column });
    const asked: string[] = [];
    const problems = (text: string) => {
      asked.push(text);
      return Promise.resolve([
        { from: at(0, 0), to: at(0, 3), severity: 'warning' as const, message: 'Unwise.' },
        // To the text's end, given as the line after its last.
        {
          from: at(text.split('\n').length - 1, 5),
          to: at(text.split('\n').length, 0),
          severity: 'warning' as const,
          message: 'Unended.',
        },
      ]);
    };
    const marked = (root: ShadowRoot) =>
      [...root.querySelectorAll('.cerebro-problem')].map((mark) => [
        mark.textContent,
        mark.closest('.cm-diff-deleted') !== null,
      ]);
    const root = mount({ ...texts, collapse: () => true, problems });
    await expect.poll(() => marked(root)).toEqual([['new', false]]);
    expect(asked).toEqual([texts.text]);
    expect(root.querySelectorAll('.cm-diff-fold')).toHaveLength(1);
    // The one before the first, around: in the fold at the end.
    await userEvent.click(root.querySelector('.cerebro-problems__arrow') as Element);
    await expect.poll(() => marked(root).map(([text]) => text)).toContain('29');
    expect(root.querySelector('.cm-diff-fold')).toBeNull();
    cleanup?.();
    const left = mount({ ...texts, fileSide: 'a', problems });
    await expect.poll(() => marked(left)[0]).toEqual(['old', true]);
    expect(asked.at(-1)).toBe(texts.original);
    cleanup?.();
    // Those found so far, on its lines too.
    const some = mount({
      ...texts,
      problems: (_, soFar) => {
        const found = { from: at(1, 0), to: at(1, 4), severity: 'error' as const, message: '' };
        soFar([found], 'slow');
        return new Promise(() => undefined);
      },
    });
    await expect.poll(() => marked(some)).toEqual([['line', false]]);
    cleanup?.();
    // No answer: none shown, nor said to be none.
    const none = mount({ ...texts, problems: () => Promise.resolve(null) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((none.querySelector('.cerebro-problems') as HTMLElement).hidden).toBe(true);
  });

  it('finds in both sides’ lines, opening a match’s fold, and replaces nothing', async () => {
    const same = Array.from({ length: 30 }, (_, i) => `line ${String(i)}`);
    const root = mount({
      path: 'a.txt',
      original: ['word a', ...same, 'word c'].join('\n'),
      text: ['word b', ...same, 'word c'].join('\n'),
      collapse: () => true,
      onEdit: () => undefined,
    });
    const content = root.querySelector('.cm-content') as HTMLElement;
    expect(hasEditorAction(content, 'replace')).toBe(false);
    expect(runEditorAction(content, 'find')).toBe(true);
    await userEvent.keyboard('word');
    const count = () => root.querySelector('.cerebro-find__count')?.textContent;
    await expect.poll(count).toBe('1/3');
    expect(root.querySelectorAll('.cm-diff-fold')).toHaveLength(1);
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(count).toBe('3/3');
    await expect.poll(() => root.querySelector('.cm-diff-fold')).toBeNull();
  });

  it('puts in the closing bracket as one’s typed, and types over it once compared again', async () => {
    const onEdit = vi.fn();
    const pairs = () => ({ brackets: true, quotes: true });
    const root = mount({ path: 'a.ts', original: 'a\nb', text: 'a\nb', onEdit, pairs });
    await userEvent.click(root.querySelectorAll('.cm-line')[1] as Element);
    await userEvent.keyboard('{End}(');
    expect(onEdit).toHaveBeenLastCalledWith('a\nb()');
    await expect.poll(() => root.querySelectorAll('.cm-diff-deleted')).toHaveLength(1);
    await userEvent.keyboard('1)');
    expect(onEdit).toHaveBeenLastCalledWith('a\nb(1)');
  });

  it('keeps the first lines of what the text is in at the top, numbered as its lines are', async () => {
    // An added line, one unchanged, and forty more; `Shape` starts at the right's first, `area` at
    // its second.
    const more = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`);
    const at = (line: number) => ({ line, column: 0 });
    const scope = (name: string, from: number, children: FileScope[] = []): FileScope => ({
      name,
      from: at(from),
      to: at(41),
      at: at(from),
      children,
    });
    const root = mount({
      path: 'a.txt',
      original: ['old', 'same', ...more].join('\n'),
      text: ['new', 'same', ...more].join('\n'),
      scopes: () => Promise.resolve([scope('Shape', 0, [scope('area', 1)])]),
      stickyLines: () => 5,
      breadcrumbs: () => true,
    });
    // Once it has scrolled to where its caret starts.
    await new Promise((resolve) => setTimeout(resolve, 50));
    (root.querySelector('.cm-scroller') as HTMLElement).scrollTop = 10 * 22;
    const columns = () =>
      [...root.querySelectorAll('.cerebro-sticky__line')].map((line) => [
        ...[...line.querySelectorAll('.cerebro-sticky__number')].map((n) => n.textContent),
        line.querySelector('.cerebro-sticky__code')?.textContent,
      ]);
    await expect.poll(columns).toEqual([
      ['', '1', 'new'],
      ['2', '2', 'same'],
    ]);
    // Each number under its column's, to the pixel sizes are rounded to.
    const columnsOf = [...root.querySelectorAll('.cm-lineNumbers')];
    columnsOf.forEach((column, i) => {
      const number = root.querySelectorAll('.cerebro-sticky__number')[i] as Element;
      const apart = number.getBoundingClientRect().right - column.getBoundingClientRect().right;
      expect(Math.abs(apart)).toBeLessThan(1);
    });
    expect(root.querySelectorAll('.cerebro-breadcrumbs')).toHaveLength(1);
  });

  it('starts at the last change if asked, and takes the focus when asked', () => {
    let control: DiffControl | undefined;
    const root = mount({
      path: 'a.txt',
      original: 'a\nb\nc\nd',
      text: 'a\nB\nc\nD',
      scrollTo: 'lastChange',
      control: (c) => {
        control = c;
      },
    });
    expect(diffSource(root.host)).toEqual({ line: 3, column: 0 });
    (control as DiffControl).focus();
    expect(root.activeElement).toBe(root.querySelector('.cm-content'));
  });

  it('starts at the first change without scrolling to it, as one of several down a page', async () => {
    const original = Array.from({ length: 200 }, (_, i) => `line ${String(i)}`);
    const scrolled = async (still: boolean) => {
      const root = mount({
        path: 'a.txt',
        original: original.join('\n'),
        text: original.with(150, 'one').join('\n'),
        still,
      });
      expect(diffSource(root.host)).toEqual({ line: 150, column: 0 });
      // Scrolled as it's measured, with the next frames.
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      const { scrollTop } = root.querySelector('.cm-scroller') as Element;
      cleanup?.();
      return scrollTop;
    };
    expect(await scrolled(false)).toBeGreaterThan(0);
    expect(await scrolled(true)).toBe(0);
  });

  it('starts at the right’s line asked for, or the last line past its end', () => {
    const root = mount({
      path: 'a.txt',
      original: 'a\nold\nb\nc',
      text: 'a\nnew\nb\nc',
      scrollTo: { line: 2 },
    });
    expect(diffSource(root.host)).toEqual({ line: 2, column: 0 });
    cleanup?.();
    const past = mount({ path: 'a.txt', original: 'a\nb', text: 'a\nB', scrollTo: { line: 9 } });
    expect(diffSource(past.host)).toEqual({ line: 1, column: 0 });
  });

  it('unfolds the unchanged lines it starts in, as IntelliJ’s caret does', () => {
    const original = Array.from({ length: 60 }, (_, i) => `line ${String(i)}`);
    const text = [...original.slice(0, 10), 'new', 'new', ...original.slice(10)];
    const root = mount({
      path: 'a.txt',
      original: original.join('\n'),
      text: text.join('\n'),
      collapse: () => true,
      scrollTo: { line: 40 },
    });
    const shown = texts(root, '.cm-line');
    expect(shown).toContain('line 38');
    expect(shown).not.toContain('line 0');
    expect(diffSource(root.host)).toEqual({ line: 40, column: 0 });
  });

  it('jumps to the left’s line where that’s the file as it is, from a line it hasn’t too', async () => {
    // The right's two blank lines, not a difference, are only its own.
    const root = mount({
      path: 'a.txt',
      original: 'a\nold\nb\nc',
      text: 'a\nnew\nb\n\n\nc',
      ignore: () => 'whitespacesAndEmptyLines',
      fileSide: 'a',
    });
    const at = () => diffSource(root.host);
    // On "old", the left's own.
    expect(at()).toEqual({ line: 1, column: 0 });
    (root.querySelector('.cm-content') as HTMLElement).focus();
    // On "new", which the left hasn't: after "old".
    await userEvent.keyboard('{ArrowDown}');
    expect(at()).toEqual({ line: 2, column: 0 });
    await userEvent.keyboard('{ArrowDown}');
    expect(at()).toEqual({ line: 2, column: 0 });
    // Past the left's end: its last.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(at()).toEqual({ line: 3, column: 0 });
    cleanup?.();
    // Before the left's first line.
    const first = mount({ path: 'a.txt', original: 'a', text: 'new\na', fileSide: 'a' });
    expect(diffSource(first.host)).toEqual({ line: 0, column: 0 });
  });

  it('jumps to the right’s line from an added or unchanged line, and to its change’s from a removed one', async () => {
    const root = mount({ path: 'a.txt', original: 'a\nold\nb', text: 'a\nnew\nb' });
    // The caret on "old", the first change's removed line: where the change is on the right.
    expect(diffSource(root.host)).toEqual({ line: 1, column: 0 });
    // On "new", the right's own line, where the caret is in it.
    (root.querySelector('.cm-content') as HTMLElement).focus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    expect(diffSource(root.host)).toEqual({ line: 1, column: 1 });
    cleanup?.();
    // Removed after the right's last line: its last line.
    const empty = mount({ path: 'a.txt', original: 'kept\ngone', text: 'kept' });
    expect(diffSource(empty.host)).toEqual({ line: 0, column: 0 });
  });

  it('hides both columns of numbers when line numbers are off', async () => {
    const numbers = signal(true);
    const root = mount({
      path: 'a.ts',
      original: 'a\n',
      text: 'b\n',
      lineNumbers: () => numbers.get(),
    });
    expect(root.querySelectorAll('.cm-diff-numbers-a, .cm-diff-numbers-b')).toHaveLength(2);
    numbers.set(false);
    await expect
      .poll(() => root.querySelectorAll('.cm-diff-numbers-a, .cm-diff-numbers-b').length)
      .toBe(0);
  });

  it('edits the right’s lines, not the removed ones nor the breaks around them, as IntelliJ’s', async () => {
    const onEdit = vi.fn();
    const root = mount({ path: 'a.txt', original: 'a\nold\nb', text: 'a\nnew\nb', onEdit });
    const line = (text: string) =>
      [...root.querySelectorAll('.cm-line')].find((l) => l.textContent === text) as Element;
    expect(texts(root, '.cm-line')).toEqual(['a', 'old', 'new', 'b']);
    // An added line, typed into.
    await userEvent.click(line('new'));
    await userEvent.keyboard('{End}!');
    expect(onEdit).toHaveBeenLastCalledWith('a\nnew!\nb');
    // An unchanged one: compared again, it's a change, joined with the one below, their old lines
    // above them; the caret where it was.
    await userEvent.click(line('a'));
    await userEvent.keyboard('{End}2');
    expect(onEdit).toHaveBeenLastCalledWith('a2\nnew!\nb');
    await expect.poll(() => texts(root, '.cm-line')).toEqual(['a', 'old', 'a2', 'new!', 'b']);
    await expect.poll(() => texts(root, '.cm-diff-deleted')).toEqual(['a', 'old']);
    await userEvent.keyboard('3');
    expect(onEdit).toHaveBeenLastCalledWith('a23\nnew!\nb');
    // A removed line isn't typed into, nor is the break before or after it taken out.
    onEdit.mockClear();
    await userEvent.click(line('old'));
    await userEvent.keyboard('{End}x{Home}{Backspace}');
    await userEvent.click(line('a23'));
    await userEvent.keyboard('{Home}{Backspace}');
    expect(onEdit).not.toHaveBeenCalled();
    expect(texts(root, '.cm-line')).toEqual(['a', 'old', 'a23', 'new!', 'b']);
  });

  it('shows the same text unmarked, with no change to go to', () => {
    let control: DiffControl | undefined;
    const root = mount({
      path: 'a.txt',
      original: 'same',
      text: 'same',
      control: (diff) => {
        control = diff;
      },
    });
    expect(texts(root, '.cm-line')).toEqual(['same']);
    expect(control?.hasNext()).toBe(false);
  });
});
