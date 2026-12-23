import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  EditorDocument,
  runEditorAction,
  type CodeEditorProps,
  type FileScope,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

/** Lines 1 to 60: a class, its two methods, a line of its own, and what's after it. */
const LINES = Array.from({ length: 60 }, (_, i) => `    line(${String(i + 1)});`);
LINES[0] = 'class Shape {';
LINES[1] = '  side = 1;';
LINES[2] = '  area(width: number, height: number) {';
LINES[19] = '  }';
LINES[20] = '  name() {';
LINES[29] = '  }';
LINES[30] = '}';
const TEXT = LINES.join('\n');

const scope = (
  name: string,
  from: number,
  to: number,
  column: number,
  children: FileScope[] = [],
): FileScope => ({
  name,
  from: { line: from - 1, column: 0 },
  to: { line: to - 1, column: LINES[to - 1]?.length ?? 0 },
  at: { line: from - 1, column },
  children,
});
const SCOPES = [
  scope('Shape', 1, 31, 6, [
    scope('side', 2, 2, 2),
    scope('area', 3, 20, 2),
    scope('name', 21, 30, 2),
  ]),
];

/** A 330px-high editor: 15 lines of 22px. */
async function mount(props: Partial<CodeEditorProps> = {}, text = TEXT, asked = true) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 300px; height: 330px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const doc = new EditorDocument(text);
  const scopes = vi.fn((): Promise<FileScope[] | null> => Promise.resolve(SCOPES));
  const handle = render(
    () => (
      <CodeEditor
        path="a.ts"
        document={doc}
        {...(asked ? { scopes } : {})}
        stickyLines={() => 5}
        {...props}
      />
    ),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const scroller = root.querySelector('.cm-scroller') as HTMLElement;
  await new Promise((resolve) => setTimeout(resolve, 50));
  const rows = () => [...root.querySelectorAll<HTMLElement>('.cerebro-sticky__line')];
  const texts = () => rows().map((row) => row.textContent);
  /** Scrolls so that line `line` is the top one, and `more` px. */
  const scrollTo = (line: number, more = 0) => {
    scroller.scrollTop = (line - 1) * 22 + 4 + more;
  };
  return { root, scroller, doc, scopes, rows, texts, scrollTo, container };
}

const CLASS = '1class Shape {';
const AREA = '3  area(width: number, height: number) {';
const NAME = '21  name() {';

describe('sticky lines', () => {
  it('keep the first lines of what the top of the text is in, highlighted, with their numbers', async () => {
    const { root, scroller, rows, texts, scrollTo } = await mount();
    expect(texts()).toEqual([]);
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    const top = scroller.getBoundingClientRect().top;
    expect(rows().map((row) => row.getBoundingClientRect().top - top)).toEqual([0, 22]);
    // As the line itself: its text's place, its number's, and its colours.
    scrollTo(1);
    await expect.poll(texts).toEqual([]);
    const line = root.querySelector('.cm-line') as HTMLElement;
    const keyword = line.querySelector('span') as HTMLElement;
    const own = {
      left: keyword.getBoundingClientRect().left,
      colour: getComputedStyle(keyword).color,
      font: getComputedStyle(keyword).font,
    };
    const numberRight = () =>
      [...root.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')]
        .filter((n) => n.textContent === '12')
        .map((n) => n.getBoundingClientRect().right - parseFloat(getComputedStyle(n).paddingRight));
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    const stuck = root.querySelector('.cerebro-sticky__code span') as HTMLElement;
    expect(stuck.textContent).toBe('class');
    expect(stuck.getBoundingClientRect().left).toBeCloseTo(own.left, 0);
    expect(getComputedStyle(stuck).color).toBe(own.colour);
    expect(getComputedStyle(stuck).font).toBe(own.font);
    const number = root.querySelector('.cerebro-sticky__number') as HTMLElement;
    expect(
      number.getBoundingClientRect().right - parseFloat(getComputedStyle(number).paddingRight),
    ).toBeCloseTo(numberRight()[0] as number, 0);
  });

  it('go as what they’re of ends, the last pushed up by its end', async () => {
    const { rows, texts, scrollTo, scroller } = await mount();
    // Line 20, the method's end, half under its row.
    scrollTo(19, 11);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    const top = scroller.getBoundingClientRect().top;
    await expect
      .poll(() => rows().map((row) => row.getBoundingClientRect().top - top))
      .toEqual([0, 11]);
    scrollTo(20, 11);
    await expect.poll(texts).toEqual([CLASS, NAME]);
    scrollTo(33);
    await expect.poll(texts).toEqual([]);
  });

  it('follow the text scrolled sideways, and leave the wheel to it', async () => {
    const { root, scroller, texts, scrollTo } = await mount();
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    const code = () =>
      (root.querySelector('.cerebro-sticky__code') as HTMLElement).getBoundingClientRect().left;
    const before = code();
    scroller.scrollLeft = 30;
    expect(scroller.scrollLeft).toBe(30);
    await expect.poll(code).toBe(before - 30);
    expect(scroller.contains(root.querySelector('.cerebro-sticky'))).toBe(true);
  });

  it('go to their line on a click, below those that stay, a place left for Back', async () => {
    const onLeave = vi.fn();
    const onCaret = vi.fn();
    const { root, rows, texts, scrollTo, scroller } = await mount({ onLeave, onCaret });
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    await userEvent.click(rows()[1] as HTMLElement);
    expect(onCaret).toHaveBeenLastCalledWith({ line: 2, column: 2 }, undefined);
    expect(onLeave).toHaveBeenCalledWith({ line: 0, column: 0 });
    await expect.poll(texts).toEqual([CLASS]);
    const line = [...root.querySelectorAll('.cm-line')].find((l) => l.textContent === LINES[2]);
    expect(
      (line as Element).getBoundingClientRect().top - scroller.getBoundingClientRect().top,
    ).toBe(22);
    expect(root.activeElement?.classList.contains('cm-content')).toBe(true);
  });

  it('don’t hide the caret: scrolled into view, or moved to the page’s top, it’s below them', async () => {
    const onCaret = vi.fn();
    const reveal = { line: 11, column: 0 };
    const { root, scroller, texts, scrollTo } = await mount({ onCaret, reveal: () => reveal });
    const caretTop = () =>
      (root.querySelector('.cm-cursor') as Element).getBoundingClientRect().top -
      scroller.getBoundingClientRect().top;
    scrollTo(12);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(caretTop).toBeGreaterThanOrEqual(44);
    scrollTo(8);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    expect(runEditorAction(root.querySelector('.cm-content') as Element, 'pageTop')).toBe(true);
    // Lines 8 and 9 are under them.
    expect(onCaret).toHaveBeenLastCalledWith({ line: 9, column: 0 }, undefined);
  });

  it('are as many as asked for, half the editor at most, or none', async () => {
    const most = signal(1);
    const { container, texts, scrollTo } = await mount({ stickyLines: () => most.get() });
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS]);
    most.set(5);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    container.style.height = '66px';
    await expect.poll(texts).toEqual([CLASS]);
    most.set(0);
    await expect.poll(texts).toEqual([]);
  });

  it('are none where the file’s symbols aren’t asked for', async () => {
    const { root, texts, scrollTo } = await mount({}, TEXT, false);
    scrollTo(10);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(root.querySelector('.cerebro-sticky')).not.toBeNull();
    expect(texts()).toEqual([]);
  });

  it('move with edits until asked again', async () => {
    const { doc, scopes, texts, scrollTo } = await mount();
    scrollTo(10);
    await expect.poll(texts).toEqual([CLASS, AREA]);
    scopes.mockResolvedValue(null);
    doc.text.set(new EditorDocument(`// First.\n${TEXT}`).text.peek());
    await expect
      .poll(texts)
      .toEqual(['2class Shape {', '4  area(width: number, height: number) {']);
    await expect.poll(texts, { timeout: 3000 }).toEqual([]);
    expect(scopes).toHaveBeenCalledTimes(2);
  });

  it('are of the line’s text, below its code vision, and once a line', async () => {
    const twice = [scope('Shape', 1, 31, 6, [scope('again', 1, 31, 6)])];
    const { texts, scrollTo } = await mount({
      scopes: () => Promise.resolve(twice),
      codeVision: () => () => Promise.resolve([{ line: 0, column: 6, name: 'Shape', usages: 3 }]),
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Code vision's line scrolled off, the class's own still shows.
    scrollTo(1, 5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(texts()).toEqual([]);
    scrollTo(6);
    await expect.poll(texts).toEqual([CLASS]);
  });
});
