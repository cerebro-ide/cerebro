import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { userEvent } from 'vitest/browser';
import {
  MergeEditor,
  type MergeControl,
  type MergeEditorProps,
  type Misspelled,
  shownIn,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  cleanup?.();
  cleanup = undefined;
});

function mount(props: Omit<MergeEditorProps, 'control'>) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 400px;';
  document.body.append(container);
  let control!: MergeControl;
  const handle = render(
    () => (
      <MergeEditor
        {...props}
        control={(given) => {
          control = given;
        }}
      />
    ),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-merge') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const [yours, result, theirs] = root.querySelectorAll('.cm-editor');
  return { root, control, yours, result, theirs } as {
    root: ShadowRoot;
    control: MergeControl;
    yours: Element;
    result: Element;
    theirs: Element;
  };
}

const lines = (editor: Element) =>
  [...editor.querySelectorAll('.cm-line')].map((line) => line.textContent);
const marked = (editor: Element, kind: string) =>
  [...editor.querySelectorAll(`.cm-merge3-${kind}`)].map((line) => line.textContent);
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const controls = (root: ShadowRoot) =>
  [...root.querySelectorAll('.cm-merge3-control')].map((b) => b.getAttribute('aria-label'));

const base = 'a\nb\nc\nd\ne\n';

describe('the merge editor', () => {
  it('knows the file it shows, in each pane', () => {
    const { yours, result, theirs } = mount({ path: 'a.ts', base, yours: base, theirs: base });
    for (const pane of [yours, result, theirs]) {
      expect(shownIn(pane.querySelector('.cm-content') as Element)).toBe('a.ts');
    }
  });

  it('shows yours, the base as the result, and theirs, each change marked in its colour', () => {
    const { yours, result, theirs, control } = mount({
      path: 'a.txt',
      base,
      yours: 'A\nb\nc\nd\ne\n',
      theirs: 'a\nb\nc\nX\ne\n',
    });
    expect(lines(result)).toEqual(['a', 'b', 'c', 'd', 'e', '']);
    expect(marked(yours, 'modified')).toEqual(['A']);
    expect(marked(yours, 'modified')).not.toContain('d');
    expect(marked(result, 'modified')).toEqual(['a', 'd']);
    // Not in the pane of the side that didn't make it.
    expect(marked(theirs, 'modified')).not.toContain('a');
    expect(marked(theirs, 'modified')).toEqual(['X']);
    expect(control.left()).toEqual({ changes: 2, conflicts: 0 });
    expect(control.text()).toBe(base);
    expect(control.modified()).toBe(false);
    const colour = getComputedStyle(yours.querySelector('.cm-merge3-modified') as Element);
    expect(colour.backgroundColor).toBe('rgb(56, 85, 112)');
  });

  it('shows the result’s problems and typos, asked again as it’s merged and as told, the count kept in view', async () => {
    const text = Array.from({ length: 60 }, (_, i) => `// line ${String(i)}\n`).join('');
    const asked: string[] = [];
    const files = signal(0);
    const wrong = signal<Misspelled | undefined>(
      (words) => new Set(words.filter((word) => word === 'speling')),
    );
    const { root, control, yours, result, theirs } = mount({
      path: 'a.ts',
      base: text,
      yours: `// speling\n${text}`,
      theirs: text,
      problems: (text) => {
        asked.push(text);
        return Promise.resolve([
          {
            from: { line: 50, column: 0 },
            to: { line: 50, column: 7 },
            severity: 'error',
            message: 'Broken.',
          },
        ]);
      },
      elsewhere: () => files.get(),
      typos: () => wrong.get(),
    });
    // As high as its window's room for it, as the app gives it.
    (root.host as HTMLElement).style.height = '400px';
    const counts = () =>
      [...root.querySelectorAll('.cerebro-problems__count')].map((c) => c.textContent);
    await expect.poll(counts).toEqual(['1']);
    for (const side of [yours, theirs]) {
      expect(side.querySelector('.cerebro-problem, .cerebro-problems, .cerebro-typo')).toBeNull();
    }
    files.set(1);
    await expect.poll(() => asked).toEqual([text, text]);
    control.applyNonConflicting('all');
    await expect.poll(() => asked.at(-1)).toBe(`// speling\n${text}`);
    await expect.poll(counts).toEqual(['1', '1']);
    expect(result.querySelector('.cerebro-typo')?.textContent).toBe('speling');
    // At the pane's top right, over the text, and there still with the frame scrolled.
    const corner = result.querySelector('.cerebro-problems') as HTMLElement;
    const pane = result.getBoundingClientRect();
    expect(result.querySelector('.cm-line')?.getBoundingClientRect().top).toBeLessThan(
      pane.top + 10,
    );
    const top = corner.getBoundingClientRect().top;
    expect(pane.right - corner.getBoundingClientRect().right).toBe(16);
    const content = result.querySelector('.cm-content') as HTMLElement;
    content.focus();
    await userEvent.keyboard('{F2}');
    await expect
      .poll(() => (root.querySelector('.cm-merge3') as Element).scrollTop)
      .toBeGreaterThan(100);
    expect(corner.getBoundingClientRect().top).toBe(top);
    await expect
      .poll(() => result.querySelector('.cerebro-problem--error')?.textContent)
      .toBe('// line');
    // The same one going back, the only error.
    const view = EditorView.findFromDOM(result as HTMLElement) as EditorView;
    const at = view.state.selection.main.head;
    view.dispatch({ selection: { anchor: 0 } });
    await userEvent.keyboard('{Shift>}{F2}{/Shift}');
    expect(view.state.selection.main.head).toBe(at);
    wrong.set(undefined);
    await expect.poll(() => result.querySelector('.cerebro-typo')).toBeNull();
  });

  it('lists what can be done in the result on Alt+Enter and by the bulb, an edit one step to undo', async () => {
    const asked: unknown[] = [];
    const { root, result, control } = mount({
      path: 'a.ts',
      base: 'one\ntwo\n',
      yours: 'one\ntwo\n',
      theirs: 'one\ntwo\n',
      problems: () =>
        Promise.resolve([
          {
            from: { line: 1, column: 0 },
            to: { line: 1, column: 3 },
            severity: 'error',
            message: 'Broken.',
          },
        ]),
      actions: {
        hasContextActions: () => Promise.resolve(true),
        contextActions: (at, _, edit) => {
          asked.push(at);
          edit('one\n2\n');
          return Promise.resolve();
        },
      },
    });
    const lines = result.querySelectorAll('.cm-line');
    await userEvent.click(lines[1] as Element);
    await expect.poll(() => root.querySelector('.cerebro-bulb')).not.toBeNull();
    expect(result.querySelector('.cerebro-bulb')).not.toBeNull();
    await userEvent.keyboard('{Home}{Alt>}{Enter}{/Alt}');
    expect(asked).toEqual([{ line: 1, column: 0 }]);
    expect(control.text()).toBe('one\n2\n');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe('one\ntwo\n');
  });

  it('puts in the closing bracket as one’s typed in the result, where asked to', async () => {
    const pairs = () => ({ brackets: true, quotes: true });
    const { result, control } = mount({ path: 'a.ts', base: '', yours: '', theirs: '', pairs });
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('f(1)');
    expect(control.text()).toBe('f(1)');
    await userEvent.keyboard('(');
    expect(control.text()).toBe('f(1)()');
  });

  it('is modified once its result changes, by a change taken or typed, and stays so', async () => {
    const taken = mount({ path: 'a.txt', base, yours: 'A\nb\nc\nd\ne\n', theirs: base });
    taken.control.applyNonConflicting('all');
    expect(taken.control.modified()).toBe(true);
    cleanup?.();
    const typed = mount({ path: 'b.txt', base, yours: base, theirs: base });
    await userEvent.click(typed.result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('x{Backspace}');
    // Back as it was: IntelliJ's flag stays set too.
    expect(typed.control.text()).toBe(base);
    expect(typed.control.modified()).toBe(true);
  });

  it('marks a conflict, an insertion and a deletion, and keeps their lines level', async () => {
    const { root, yours, result, theirs, control } = mount({
      path: 'a.txt',
      base: 'a\nb\nc\nd\ne\nf\ng\n',
      yours: 'a\nB1\nB2\nB3\nc\nd\ne\nf\ng\n',
      theirs: 'a\nb2\nc\ne\nf\ng\nnew\n',
    });
    expect(marked(yours, 'conflict')).toEqual(['B1', 'B2', 'B3']);
    expect(marked(result, 'conflict')).toEqual(['b']);
    expect(marked(theirs, 'conflict')).toEqual(['b2']);
    expect(marked(result, 'deleted')).toEqual(['d']);
    expect(marked(theirs, 'inserted')).toEqual(['new']);
    expect(control.left()).toEqual({ changes: 2, conflicts: 1 });
    await frame();
    // Each pane's line `c` is at the same height, past the conflict's three lines.
    const top = (editor: Element, text: string) =>
      [...editor.querySelectorAll('.cm-line')]
        .find((l) => l.textContent === text)
        ?.getBoundingClientRect().top;
    expect(top(result, 'c')).toBe(top(yours, 'c'));
    expect(top(theirs, 'c')).toBe(top(yours, 'c'));
    // A change with no lines in a pane has a line where it would be, in its colour.
    expect(theirs.querySelector('.cm-merge3-spacer.cm-merge3-deleted')).not.toBeNull();
    // Yours, the conflict's; theirs, all three: the arrow by the result, the cross outside.
    expect(controls(root)).toEqual([
      'Ignore',
      'Accept',
      ...['Accept', 'Ignore', 'Accept', 'Ignore', 'Accept', 'Ignore'],
    ]);
  });

  it('takes a side’s change with its arrow, ignores it with its cross', async () => {
    const { root, result, control } = mount({
      path: 'a.txt',
      base,
      yours: 'A\nb\nc\nd\ne\n',
      theirs: 'a\nb\nc\nX\ne\n',
    });
    await frame();
    const [ignoreYours, takeYours] = root.querySelectorAll<HTMLElement>('.cm-merge3-control');
    expect(ignoreYours?.title).toBe('Ignore');
    await userEvent.click(takeYours as HTMLElement);
    expect(control.text()).toBe('A\nb\nc\nd\ne\n');
    expect(marked(result, 'modified')).toEqual(['d']);
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    // Theirs, ignored: the result keeps the base's line.
    const [ignoreTheirs] = [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')].filter(
      (b) => b.title === 'Ignore',
    );
    await userEvent.click(ignoreTheirs as HTMLElement);
    expect(control.text()).toBe('A\nb\nc\nd\ne\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
    expect(controls(root)).toEqual([]);
  });

  it('adds the other side of a conflict after the side taken', async () => {
    const { root, control } = mount({
      path: 'a.txt',
      base,
      yours: 'a\nmine\nc\nd\ne\n',
      theirs: 'a\ntheirs\nc\nd\ne\n',
    });
    await frame();
    const accept = () =>
      [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')].filter(
        (b) => b.title === 'Accept',
      );
    await userEvent.click(accept()[1] as HTMLElement);
    expect(control.text()).toBe('a\ntheirs\nc\nd\ne\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 1 });
    await userEvent.click(accept()[0] as HTMLElement);
    expect(control.text()).toBe('a\ntheirs\nmine\nc\nd\ne\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('takes the changes not in conflict, one side’s or all, and the same change once', () => {
    const props = {
      path: 'a.txt',
      base,
      yours: 'A\nb\nc\nd\nE\n',
      theirs: 'a\nb\nC\nd\nE\n',
    };
    let { control } = mount(props);
    control.applyNonConflicting('theirs');
    expect(control.text()).toBe('a\nb\nC\nd\nE\n');
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    cleanup?.();
    ({ control } = mount(props));
    control.applyNonConflicting('yours');
    expect(control.text()).toBe('A\nb\nc\nd\nE\n');
    control.applyNonConflicting('all');
    expect(control.text()).toBe('A\nb\nC\nd\nE\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('ignores yours, and a change both made with either side', async () => {
    const { root, control } = mount({
      path: 'a.txt',
      base,
      yours: 'A\nb\nc\nd\n',
      theirs: 'a\nb\nc\nd\n',
    });
    await frame();
    // Yours changed `a`; both deleted `e`.
    const buttons = () => [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')];
    await userEvent.click(buttons()[0] as HTMLElement);
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    await userEvent.click(buttons().filter((b) => b.title === 'Ignore')[0] as HTMLElement);
    expect(control.text()).toBe(base);
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('takes a change both made at the end, though the text has no last newline', async () => {
    const { root, result, control } = mount({
      path: 'a.txt',
      base: 'a\nb\nc',
      yours: 'a\nb',
      theirs: 'a\nb',
    });
    await frame();
    expect(marked(result, 'deleted')).toEqual(['c']);
    const take = [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')].find(
      (b) => b.title === 'Accept',
    );
    await userEvent.click(take as HTMLElement);
    expect(control.text()).toBe('a\nb');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('keeps lines added at the end level', async () => {
    const { yours, result, theirs, control } = mount({
      path: 'a.txt',
      base: 'a\nb',
      yours: 'a\nb\nc\nd',
      theirs: 'a\nb',
    });
    await frame();
    expect(marked(yours, 'inserted')).toEqual(['c', 'd']);
    const bottom = (editor: Element) =>
      editor.querySelector('.cm-content')?.getBoundingClientRect().bottom;
    expect(bottom(result)).toBe(bottom(yours));
    expect(bottom(theirs)).toBe(bottom(yours));
    // Taken, they follow the last line, no newline after them, as yours has none.
    control.applyNonConflicting('yours');
    expect(control.text()).toBe('a\nb\nc\nd');
  });

  it('takes a change of the whole text, and ignores one both made from theirs’ side', async () => {
    let { control } = mount({ path: 'a.txt', base: 'a', yours: 'b', theirs: 'a' });
    control.applyNonConflicting('all');
    expect(control.text()).toBe('b');
    cleanup?.();
    const both = mount({ path: 'a.txt', base: 'a', yours: 'b', theirs: 'b' });
    const { root } = both;
    control = both.control;
    await frame();
    const ignores = [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')].filter(
      (b) => b.title === 'Ignore',
    );
    await userEvent.click(ignores[1] as HTMLElement);
    expect(control.text()).toBe('a');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('keeps the changes in place as the result is edited', async () => {
    const { result, control } = mount({
      path: 'a.txt',
      base,
      yours: 'a\nb\nc\nd\nE\n',
      theirs: 'a\nb\nc\nd\nE\n',
    });
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{Home}typed ');
    await frame();
    expect(control.text()).toBe('typed a\nb\nc\nd\ne\n');
    expect(marked(result, 'modified')).toEqual(['e']);
    control.applyNonConflicting('all');
    expect(control.text()).toBe('typed a\nb\nc\nd\nE\n');
  });

  it('resolves a conflict word by word with its Resolve button, as IntelliJ’s', async () => {
    const { root, result, control } = mount({
      path: 'a.ts',
      base: 'a\nlet x = 1;\nc\n',
      yours: 'a\nconst x = 1;\nc\n',
      theirs: 'a\nlet x = 2;\nc\n',
    });
    await frame();
    const resolve = () => root.querySelector<HTMLElement>('.cm-merge3-resolve');
    // In the result's gutter, at the conflict's line.
    expect(resolve()?.title).toBe('Resolve');
    expect(resolve()?.closest('.cm-gutterElement')?.getBoundingClientRect().top).toBe(
      result.querySelectorAll('.cm-line')[1]?.getBoundingClientRect().top,
    );
    expect(control.canResolveSimple()).toBe(true);
    await userEvent.click(resolve() as HTMLElement);
    expect(control.text()).toBe('a\nconst x = 2;\nc\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
    await frame();
    expect(resolve()).toBeNull();
    expect(control.canResolveSimple()).toBe(false);
  });

  it('keeps the Resolve buttons in place as a resolved conflict shortens the text', async () => {
    const crashed = vi.spyOn(console, 'error');
    const { root, control } = mount({
      path: 'a.txt',
      base: 'a b long long line\nkeep\nx y\n',
      yours: 'A b long long line\nkeep\nX y\n',
      theirs: 'a b\nkeep\nx Y\n',
    });
    await frame();
    const resolve = () => [...root.querySelectorAll<HTMLElement>('.cm-merge3-resolve')];
    expect(resolve()).toHaveLength(2);
    await userEvent.click(resolve()[0] as HTMLElement);
    await frame();
    expect(control.text()).toBe('A b\nkeep\nx y\n');
    expect(crashed).not.toHaveBeenCalled();
    expect(resolve()).toHaveLength(1);
    await userEvent.click(resolve()[0] as HTMLElement);
    expect(control.text()).toBe('A b\nkeep\nX Y\n');
  });

  it('offers no Resolve where it can’t: words changed on both sides, a side empty, a side done, or edited', async () => {
    const unresolvable = mount({
      path: 'a.txt',
      base: 'a = 1\nb\n',
      yours: 'a = 2\nb\n',
      theirs: 'a = 3\nb\n',
    });
    await frame();
    expect(unresolvable.root.querySelector('.cm-merge3-resolve')).toBeNull();
    expect(unresolvable.control.canResolveSimple()).toBe(false);
    cleanup?.();
    // A side that deleted the lines.
    const deleted = mount({ path: 'a.txt', base: 'a b\nc\n', yours: 'c\n', theirs: 'a x\nc\n' });
    await frame();
    expect(deleted.root.querySelector('.cm-merge3-resolve')).toBeNull();
    cleanup?.();
    const props = {
      path: 'a.txt',
      base: 'a b\nc\n',
      yours: 'x b\nc\n',
      theirs: 'a y\nc\n',
    };
    // A side taken.
    const taken = mount(props);
    await frame();
    const accept = [...taken.root.querySelectorAll<HTMLElement>('.cm-merge3-control')].find(
      (b) => b.title === 'Accept',
    );
    await userEvent.click(accept as HTMLElement);
    await frame();
    expect(taken.root.querySelector('.cm-merge3-resolve')).toBeNull();
    cleanup?.();
    // Typed into.
    const { root, result, control } = mount(props);
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{End}!');
    await frame();
    await frame();
    expect(root.querySelector('.cm-merge3-resolve')).toBeNull();
    expect(control.canResolveSimple()).toBe(false);
  });

  it('resolves the simple conflicts and takes the changes not in conflict, leaving the rest', () => {
    const { control } = mount({
      path: 'a.txt',
      base: 'a b\nkeep\nx = 1\nkeep\nend\n',
      yours: 'A b\nkeep\nx = 2\nkeep\nend\n',
      theirs: 'a B\nkeep\nx = 3\nkeep\nEND\n',
    });
    expect(control.left()).toEqual({ changes: 1, conflicts: 2 });
    control.resolveSimple();
    expect(control.text()).toBe('A B\nkeep\nx = 1\nkeep\nEND\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 1 });
    expect(control.canResolveSimple()).toBe(false);
  });

  it('undoes and redoes each merge action as one, what was done with its changes with it', async () => {
    const { root, result, control } = mount({
      path: 'a.txt',
      base,
      yours: 'A\nb\nc\nd\ne\n',
      theirs: 'a\nb\nc\nX\ne\n',
    });
    await frame();
    const [, takeYours] = root.querySelectorAll<HTMLElement>('.cm-merge3-control');
    await userEvent.click(takeYours as HTMLElement);
    const [ignoreTheirs] = [...root.querySelectorAll<HTMLElement>('.cm-merge3-control')].filter(
      (b) => b.title === 'Ignore',
    );
    await userEvent.click(ignoreTheirs as HTMLElement);
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    // The ignore undone: theirs is left again, the text as it was.
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe('A\nb\nc\nd\ne\n');
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    await frame();
    expect(controls(root)).toEqual(['Accept', 'Ignore']);
    // The take undone: yours is back too, the result the base.
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe(base);
    expect(control.left()).toEqual({ changes: 2, conflicts: 0 });
    expect(marked(result, 'modified')).toEqual(['a', 'd']);
    // Both redone.
    await userEvent.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}');
    expect(control.text()).toBe('A\nb\nc\nd\ne\n');
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    await userEvent.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
    await frame();
    expect(controls(root)).toEqual([]);
  });

  it('undoes a batch of changes taken as one, and a conflict resolved', async () => {
    const { result, control } = mount({
      path: 'a.txt',
      base: 'a b\nkeep\nx = 1\nkeep\nend\n',
      yours: 'A b\nkeep\nx = 2\nkeep\nend\n',
      theirs: 'a B\nkeep\nx = 3\nkeep\nEND\n',
    });
    control.resolveSimple();
    expect(control.text()).toBe('A B\nkeep\nx = 1\nkeep\nEND\n');
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe('a b\nkeep\nx = 1\nkeep\nend\n');
    expect(control.left()).toEqual({ changes: 1, conflicts: 2 });
    expect(control.canResolveSimple()).toBe(true);
    await userEvent.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}');
    expect(control.text()).toBe('A B\nkeep\nx = 1\nkeep\nEND\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 1 });
    // Changes taken before lines put in ahead of them: each in its place.
    control.applyNonConflicting('all');
    expect(control.text()).toBe('A B\nkeep\nx = 1\nkeep\nEND\n');
  });

  it('undoes typing apart from a merge action, the changes kept in place', async () => {
    const { root, result, control } = mount({
      path: 'a.txt',
      base,
      yours: 'a\nb\nc\nd\nE\n',
      theirs: base,
    });
    await frame();
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{Home}new\n');
    expect(control.text()).toBe(`new\n${base}`);
    await userEvent.click(
      root.querySelectorAll<HTMLElement>('.cm-merge3-control')[1] as HTMLElement,
    );
    expect(control.text()).toBe('new\na\nb\nc\nd\nE\n');
    await userEvent.click(result.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe(`new\n${base}`);
    expect(control.left()).toEqual({ changes: 1, conflicts: 0 });
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe(base);
    expect(marked(result, 'modified')).toEqual(['e']);
    // Nothing left to undo: as it opened.
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(control.text()).toBe(base);
    await userEvent.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}');
    expect(control.text()).toBe(`new\n${base}`);
    await userEvent.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}');
    expect(control.text()).toBe('new\na\nb\nc\nd\nE\n');
    expect(control.left()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('shows the first change left after a batch, each caret at its first line, as IntelliJ’s', async () => {
    const many = Array.from({ length: 120 }, (_, i) => `line ${String(i)}`);
    const text = (edit: (lines: string[]) => void): string => {
      const lines = [...many];
      edit(lines);
      return `${lines.join('\n')}\n`;
    };
    const { root, control, yours, result, theirs } = mount({
      path: 'a.txt',
      base: text(() => undefined),
      yours: text((l) => {
        l[0] = 'mine first';
        l[100] = 'mine';
      }),
      theirs: text((l) => {
        l[100] = 'theirs';
        l.splice(50, 0, 'added');
      }),
    });
    // Its height, as the app gives it: the frame scrolls.
    (root.host as HTMLElement).style.height = '100%';
    await frame();
    control.applyNonConflicting('all');
    await frame();
    const head = (editor: Element) => {
      const view = EditorView.findFromDOM(editor as HTMLElement) as EditorView;
      return view.state.doc.lineAt(view.state.selection.main.head).number;
    };
    // The conflict at the base's line 101: yours' 101, the result's 102 (theirs' line added), theirs' 102.
    expect([head(yours), head(result), head(theirs)]).toEqual([101, 102, 102]);
    const line = [...result.querySelectorAll('.cm-line')].find((l) => l.textContent === 'line 100');
    const box = (line as HTMLElement).getBoundingClientRect();
    expect(box.top).toBeGreaterThan(0);
    expect(box.bottom).toBeLessThan(400);
    // With none left, nothing moves.
    control.resolveSimple();
    expect(head(result)).toBe(102);
  });

  it('follows the font size and the tab size', async () => {
    const fontSize = signal(13);
    const { result } = mount({
      path: 'a.ts',
      base,
      yours: base,
      theirs: base,
      fontSize: () => fontSize.get(),
    });
    fontSize.set(20);
    await frame();
    expect(getComputedStyle(result.querySelector('.cm-scroller') as Element).fontSize).toBe('20px');
  });
});
