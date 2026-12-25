import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  committedWith,
  DiffEditor,
  EditorDocument,
  hasEditorAction,
  runEditorAction,
  UnifiedDiffEditor,
  type Committing,
  type DiffEditorProps,
} from '../src/index.js';

let cleanup: (() => void) | undefined;
afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

/** Two lines changed, two added, one gone. */
const BASE = 'a\nb\nc\nd\ne\nf\ng';
const NOW = 'A\nB\nc\nd\nx\ny\ne\ng';

function show(node: () => Node, within: string): ShadowRoot {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 400px;';
  document.body.append(container);
  const handle = render(node, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector(within) as HTMLElement).shadowRoot as ShadowRoot;
}

const committing = signal<Committing>(true);
const commit = {
  committing: () => committing.get(),
  onCommitting: (next: Committing) => {
    committing.set(next);
  },
};
/** The file as the commit would have it, its lines together. */
const goesIn = () => committedWith(BASE, NOW, committing.peek()).replaceAll('\n', '');

const checks = (root: ShadowRoot) => [
  ...root.querySelectorAll<HTMLInputElement>(
    '.cm-gutterElement:not([style*="hidden"]) > .cerebro-commitCheck',
  ),
];
const states = (root: ShadowRoot) =>
  checks(root).map((check) => (check.indeterminate ? 'partly' : check.checked));
const leftOut = (root: ShadowRoot) =>
  [...root.querySelectorAll('.cm-diff-leftOut')].map((line) => line.textContent);
/** Selects from the start of a line of an editor to the end of another, from 1. */
function select(content: Element, from: number, to: number): void {
  const view = EditorView.findFromDOM(content as HTMLElement) as EditorView;
  const { doc } = view.state;
  view.dispatch({ selection: { anchor: doc.line(from).from, head: doc.line(to).to } });
}

describe.each([
  ['side by side', DiffEditor],
  ['unified', UnifiedDiffEditor],
])('what goes into the commit, in a diff, %s', (_, Diff) => {
  const mount = (props: Partial<DiffEditorProps> = {}) => {
    committing.set(true);
    return show(
      () => <Diff path="a.txt" original={BASE} text={NOW} commit={commit} {...props} />,
      '.cerebro-editor-diff',
    );
  };

  it('is a change by its checkbox, as told from elsewhere too', async () => {
    const root = mount();
    expect(states(root)).toEqual([true, true, true]);
    await userEvent.click(checks(root)[1] as HTMLElement);
    expect(states(root)).toEqual([true, false, true]);
    expect(goesIn()).toBe('ABcdeg');
    await userEvent.click(checks(root)[2] as HTMLElement);
    expect(goesIn()).toBe('ABcdefg');
    await userEvent.click(checks(root)[1] as HTMLElement);
    expect(states(root)).toEqual([true, true, false]);
    committing.set(false);
    expect(states(root)).toEqual([false, false, false]);
    // Beside a checkbox, nothing's clicked.
    const gutter = root.querySelector('.cerebro-commitChecks') as HTMLElement;
    gutter.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 5 }));
    expect(committing.peek()).toBe(false);
  });

  it('has none where it isn’t asked', () => {
    const root = mount({ commit: undefined });
    expect(checks(root)).toEqual([]);
    const content = root.querySelector('.cm-content') as Element;
    expect(hasEditorAction(content, 'includeLines')).toBe(false);
  });

  it('follows an edit', async () => {
    const root = mount({ onEdit: () => undefined });
    await userEvent.click(checks(root)[0] as HTMLElement);
    const content = [...root.querySelectorAll('.cm-content')].at(-1) as HTMLElement;
    const view = EditorView.findFromDOM(content) as EditorView;
    // In the line “c”, unchanged until now: a part of the first change.
    const at = view.state.doc.toString().indexOf('c');
    view.dispatch({ changes: { from: at, to: at + 1, insert: 'C' } });
    await expect.poll(() => states(root)).toEqual([false, true, true]);
  });
});

describe('lines put into the commit, or taken out', () => {
  it('are those selected on either side, side by side', async () => {
    committing.set(true);
    const root = show(
      () => <DiffEditor path="a.txt" original={BASE} text={NOW} commit={commit} />,
      '.cerebro-editor-diff',
    );
    const [was, is] = [...root.querySelectorAll('.cm-content')] as [Element, Element];
    select(is, 2, 5);
    expect(runEditorAction(is, 'excludeLines')).toBe(true);
    expect(goesIn()).toBe('Abcdyeg');
    expect(states(root)).toEqual(['partly', 'partly', true]);
    expect(leftOut(root)).toEqual(['B', 'x']);
    // One line, by the caret, as it was.
    select(was, 2, 2);
    runEditorAction(was, 'includeLines');
    expect(goesIn()).toBe('ABcdyeg');
    // One partly in goes in whole.
    await userEvent.click(checks(root)[1] as HTMLElement);
    expect(committing.peek()).toBe(true);
    expect(leftOut(root)).toEqual([]);
  });

  it('are those selected in the unified diff, gone or added, not the unchanged ones', () => {
    committing.set(true);
    const root = show(
      () => <UnifiedDiffEditor path="a.txt" original={BASE} text={NOW} commit={commit} />,
      '.cerebro-editor-diff',
    );
    const content = root.querySelector('.cm-content') as HTMLElement;
    // a b A B c d x y e f g: the “e” before “f”, which is gone.
    select(content, 9, 9);
    runEditorAction(content, 'excludeLines');
    expect(committing.peek()).toBe(true);
    select(content, 10, 10);
    runEditorAction(content, 'excludeLines');
    expect(goesIn()).toBe('ABcdxyefg');
    // “b”, gone, takes its “B” with it.
    select(content, 2, 2);
    runEditorAction(content, 'excludeLines');
    expect(goesIn()).toBe('Abcdxyefg');
    expect(leftOut(root)).toEqual(['B']);
    // An added line is its own.
    select(content, 7, 7);
    runEditorAction(content, 'excludeLines');
    expect(goesIn()).toBe('Abcdyefg');
  });

  it('are each change’s own where one is split', async () => {
    committing.set(true);
    const root = show(
      () => (
        <DiffEditor
          path="a.txt"
          original={BASE}
          text={NOW}
          commit={commit}
          highlight={() => 'split'}
        />
      ),
      '.cerebro-editor-diff',
    );
    const is = root.querySelectorAll('.cm-content')[1] as Element;
    select(is, 1, 1);
    runEditorAction(is, 'excludeLines');
    expect(states(root)).toEqual([false, true, true, true]);
    await userEvent.click(checks(root)[0] as HTMLElement);
    expect(committing.peek()).toBe(true);
  });
});

describe('what goes into the commit, in an editor', () => {
  const mount = (
    committed: () => { text: string; stripe: false; whitespace: false } | undefined,
  ) => {
    const root = show(
      () => (
        <CodeEditor
          path="a.txt"
          document={new EditorDocument(NOW)}
          committed={committed}
          commit={commit}
        />
      ),
      '.cerebro-editor-code',
    );
    return { root, content: root.querySelector('.cm-content') as HTMLElement };
  };
  const text = { text: BASE, stripe: false, whitespace: false } as const;
  const hollow = (root: ShadowRoot) =>
    [...root.querySelectorAll('.cerebro-change')].map((mark) =>
      mark.classList.contains('cerebro-change--out'),
    );

  it('is a change by the checkbox over it, those left out hollow where others go in', async () => {
    committing.set(true);
    const { root } = mount(() => text);
    await expect.poll(() => hollow(root)).toEqual([false, false, false, false, false]);
    await userEvent.click(root.querySelectorAll('.cerebro-change')[2] as HTMLElement);
    const check = () => root.querySelector('.cerebro-changed input') as HTMLInputElement;
    await expect.poll(check).not.toBeNull();
    expect(check().checked).toBe(true);
    await userEvent.click(check());
    expect(goesIn()).toBe('ABcdeg');
    expect(hollow(root)).toEqual([false, false, true, true, false]);
    await userEvent.click(check());
    expect(committing.peek()).toBe(true);
    // None goes in: they're the file's changes, as any.
    committing.set(false);
    expect(hollow(root)).toEqual([false, false, false, false, false]);
  });

  it('is shown by the line of a change partly in', () => {
    committing.set(true);
    // Three lines added after the first.
    const { root, content } = mount(() => ({
      ...text,
      text: NOW.split('\n').toSpliced(1, 3).join('\n'),
    }));
    expect(hollow(root)).toEqual([false, false, false]);
    select(content, 3, 3);
    runEditorAction(content, 'excludeLines');
    expect(hollow(root)).toEqual([false, true, false]);
  });

  it('is the lines selected, once the file as committed is known', () => {
    committing.set(true);
    const known = signal(false);
    const { root, content } = mount(() => (known.get() ? text : undefined));
    select(content, 5, 5);
    expect(runEditorAction(content, 'excludeLines')).toBe(false);
    known.set(true);
    expect(runEditorAction(content, 'excludeLines')).toBe(true);
    expect(goesIn()).toBe('ABcdyeg');
    expect(runEditorAction(content, 'includeLines')).toBe(true);
    expect(committing.peek()).toBe(true);
    expect(root.querySelector('.cerebro-change--out')).toBeNull();
    // Kept as the file as committed is read again.
    runEditorAction(content, 'excludeLines');
    known.set(false);
    known.set(true);
    expect(goesIn()).toBe('ABcdyeg');
  });
});
