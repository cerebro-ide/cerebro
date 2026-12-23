import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  EditorDocument,
  MARKS_AFTER,
  usagesText,
  type AskVision,
  type CodeEditorProps,
  type Vision,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function mount(props: Omit<CodeEditorProps, 'path'>) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const handle = render(() => <CodeEditor path="a.ts" {...props} />, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot as ShadowRoot;
}

const TEXT = 'class A {\n  run() {}\n  walk() {}\n}\nf();\n';
const VISION: Vision[] = [
  { name: 'A', line: 0, column: 6, usages: 2, author: 'Ann +1 *' },
  { name: 'run', line: 1, column: 2, usages: 1, author: 'Ann' },
  // Two on a line: the first's shown.
  { name: 'walk', line: 2, column: 2, usages: 0 },
  { name: 'other', line: 2, column: 12, usages: 5 },
  // Past the text's end (an answer for an older text): left out.
  { name: 'gone', line: 40, column: 0, usages: 1 },
];

/** Each code vision line: its text, and the text of the line below it. */
function drawn(root: ShadowRoot) {
  return [...root.querySelectorAll('.cerebro-vision')].map(
    (line) => `${line.textContent} / ${String(line.nextElementSibling?.textContent)}`,
  );
}

const entry = (root: ShadowRoot, line: number, kind: string) => {
  const lines = root.querySelectorAll('.cerebro-vision');
  return lines[line]?.querySelector(`[data-entry="${kind}"]`) as Element;
};

describe('code vision', () => {
  it('shows each definition’s usages and author on a line above it, at its indent', async () => {
    const codeVision = vi.fn(() => Promise.resolve(VISION));
    const root = mount({ text: TEXT, codeVision: () => codeVision });
    await expect
      .poll(() => drawn(root))
      .toEqual([
        '2 usagesAnn +1 * / class A {',
        '  1 usageAnn /   run() {}',
        '  no usages /   walk() {}',
      ]);
    expect(codeVision).toHaveBeenCalledWith(TEXT);
    // In the inlays' colour, one size below the text's, the entries apart; a link's under the pointer.
    const usages = entry(root, 1, 'usages');
    const author = entry(root, 1, 'author');
    expect(getComputedStyle(usages).color).toBe('rgb(114, 119, 130)');
    const text = root.querySelector('.cm-line') as Element;
    expect(parseFloat(getComputedStyle(usages).fontSize)).toBe(
      parseFloat(getComputedStyle(text).fontSize) - 1,
    );
    expect(author.getBoundingClientRect().left).toBeGreaterThan(
      usages.getBoundingClientRect().right,
    );
    // At the definition's indent.
    const word = root.querySelectorAll('.cm-line')[1] as Element;
    const range = document.createRange();
    range.setStart(word.firstChild as Node, 2);
    expect(
      Math.abs(usages.getBoundingClientRect().left - range.getBoundingClientRect().left),
    ).toBeLessThan(1);
    await userEvent.hover(usages);
    await expect.poll(() => getComputedStyle(usages).color).toBe('rgb(113, 161, 254)');
  });

  it('finds a definition’s usages, or annotates, as its entry is clicked', async () => {
    const onShowUsages = vi.fn();
    const onCodeAuthor = vi.fn();
    const root = mount({
      document: new EditorDocument(TEXT),
      codeVision: () => () => Promise.resolve(VISION),
      onShowUsages,
      onCodeAuthor,
    });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    await userEvent.click(entry(root, 1, 'usages'));
    expect(onShowUsages).toHaveBeenCalledWith('run', { line: 1, column: 2 });
    await userEvent.click(entry(root, 0, 'author'));
    expect(onCodeAuthor).toHaveBeenCalledTimes(1);
    // A line put above: where the name is now, before the next answer.
    await userEvent.click(root.querySelector('.cm-line') as Element);
    await userEvent.keyboard('{Home}{Enter}');
    await userEvent.click(entry(root, 1, 'usages'));
    expect(onShowUsages).toHaveBeenLastCalledWith('run', { line: 2, column: 2 });
    // The line itself, not an entry: nothing.
    await userEvent.click(root.querySelector('.cerebro-vision') as Element, {
      position: { x: 300, y: 2 },
    });
    expect(onShowUsages).toHaveBeenCalledTimes(2);
  });

  it('isn’t in the caret line’s highlight, which is the line’s text', async () => {
    const root = mount({
      document: new EditorDocument(TEXT),
      codeVision: () => () => Promise.resolve(VISION),
    });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    const box = (e: Element | null) => {
      const { top, height } = (e as Element).getBoundingClientRect();
      return { top: Math.round(top), height: Math.round(height) };
    };
    for (const n of [0, 1]) {
      const line = root.querySelectorAll('.cm-line')[n] as Element;
      await userEvent.click(line);
      await expect.poll(() => box(root.querySelector('.cerebro-activeLine'))).toEqual(box(line));
    }
  });

  it('does nothing on a click without what to do', async () => {
    const root = mount({ text: TEXT, codeVision: () => () => Promise.resolve(VISION) });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    await userEvent.click(entry(root, 0, 'author'));
    await userEvent.click(entry(root, 0, 'usages'));
  });

  it('is asked again once an edit has settled, an answer for an older text dropped', async () => {
    const answers: ((found: Vision[] | null) => void)[] = [];
    const codeVision = vi.fn(
      () => new Promise<Vision[] | null>((resolve) => answers.push(resolve)),
    );
    const root = mount({ document: new EditorDocument(TEXT), codeVision: () => codeVision });
    await expect.poll(() => answers).toHaveLength(1);
    await userEvent.click(root.querySelector('.cm-line') as Element);
    await userEvent.keyboard('{End}x');
    // The first answer comes after the edit: dropped.
    answers[0]?.(VISION);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(drawn(root)).toEqual([]);
    await userEvent.keyboard('y');
    await expect.poll(() => answers, { timeout: MARKS_AFTER * 4 }).toHaveLength(2);
    expect(codeVision).toHaveBeenLastCalledWith(TEXT.replace('{', '{xy'));
    answers[1]?.([{ name: 'A', line: 0, column: 6, usages: 3 }]);
    await expect.poll(() => drawn(root)).toEqual(['3 usages / class A {xy']);
    // No answer: none shown.
    await userEvent.keyboard('z');
    await expect.poll(() => answers, { timeout: MARKS_AFTER * 4 }).toHaveLength(3);
    answers[2]?.(null);
    await expect.poll(() => drawn(root)).toEqual([]);
  });

  it('is asked again when another file changed, the text as it is', async () => {
    const elsewhere = signal(0);
    let usages = 1;
    const codeVision = vi.fn(() =>
      Promise.resolve([{ name: 'A', line: 0, column: 6, usages: usages++ }]),
    );
    const root = mount({
      document: new EditorDocument(TEXT),
      codeVision: () => codeVision,
      elsewhere: () => elsewhere.get(),
    });
    await expect.poll(() => drawn(root)).toEqual(['1 usage / class A {']);
    expect(codeVision).toHaveBeenCalledOnce();
    elsewhere.set(1);
    await expect
      .poll(() => drawn(root), { timeout: MARKS_AFTER * 4 })
      .toEqual(['2 usages / class A {']);
    expect(codeVision).toHaveBeenCalledTimes(2);
  });

  it('shows only the entries it’s given, asks anew as what’s asked changes, and goes with nothing to ask', async () => {
    const line = { name: 'A', line: 0, column: 6 };
    const asks: AskVision[] = [
      () => Promise.resolve([{ ...line, usages: 2, author: 'Ann' }]),
      () => Promise.resolve([{ ...line, author: 'Ann' }]),
      () => Promise.resolve([{ ...line, usages: 2 }]),
    ];
    const asked = signal<AskVision | undefined>(asks[0]);
    const root = mount({ text: TEXT, codeVision: () => asked.get() });
    await expect.poll(() => drawn(root)).toEqual(['2 usagesAnn / class A {']);
    asked.set(asks[1]);
    await expect.poll(() => drawn(root)).toEqual(['Ann / class A {']);
    asked.set(asks[2]);
    await expect.poll(() => drawn(root)).toEqual(['2 usages / class A {']);
    asked.set(undefined);
    await expect.poll(() => drawn(root)).toEqual([]);
  });

  it('leaves another button’s click on an entry to its menu', async () => {
    const onShowUsages = vi.fn();
    const root = mount({
      text: TEXT,
      codeVision: () => () => Promise.resolve(VISION),
      onShowUsages,
    });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    await userEvent.click(entry(root, 0, 'usages'), { button: 'right' });
    expect(onShowUsages).not.toHaveBeenCalled();
  });

  it('isn’t drawn again for the same answer', async () => {
    let answer = VISION;
    const root = mount({
      document: new EditorDocument(TEXT),
      codeVision: () => () => Promise.resolve(answer),
    });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    const first = root.querySelector('.cerebro-vision');
    answer = [...VISION];
    await userEvent.click(root.querySelectorAll('.cm-line')[4] as Element);
    await userEvent.keyboard('{End} ');
    await new Promise((resolve) => setTimeout(resolve, MARKS_AFTER * 2));
    expect(root.querySelector('.cerebro-vision')).toBe(first);
  });

  it('words the usages as Java’s', () => {
    expect([0, 1, 2, 1000].map(usagesText)).toEqual([
      'no usages',
      '1 usage',
      '2 usages',
      '1000 usages',
    ]);
  });
});
