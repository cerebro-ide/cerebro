import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { Text } from '@codemirror/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  EditorDocument,
  USAGES_AFTER,
  type CodeEditorProps,
  type EditorMouse,
  type Place,
  type Usage,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.keyboard('{/Control}');
  await userEvent.cleanup();
});

/** IntelliJ's default: Go to Declaration on Ctrl+click, its link with Ctrl alone held. */
const CTRL_CLICK: EditorMouse = {
  addsCaret: () => false,
  dragsColumn: () => false,
  isShortcut: (event: MouseEvent) => event.ctrlKey,
  isLink: (event: MouseEvent | KeyboardEvent) =>
    event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey,
};

function mount(props: Partial<CodeEditorProps>, mouse: EditorMouse | null = CTRL_CLICK) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const handle = render(
    () => <CodeEditor path="a.ts" {...(mouse ? { mouse: () => mouse } : {})} {...props} />,
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot as ShadowRoot;
}

const TEXT = 'const extra = 1;\nlog(extra);\n';

/** The screen rectangle of the `n`th occurrence of a word in the editor's text. */
function wordRect(root: ShadowRoot, word: string, n = 0): DOMRect {
  const walker = document.createTreeWalker(
    root.querySelector('.cm-content') as Node,
    NodeFilter.SHOW_TEXT,
  );
  let seen = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let at = (node.textContent ?? '').indexOf(word); at >= 0;) {
      if (seen++ === n) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + word.length);
        return range.getBoundingClientRect();
      }
      at = (node.textContent ?? '').indexOf(word, at + 1);
    }
  }
  throw new Error(`no ${word}`);
}

/** Moves the real pointer to the middle of a word's `n`th occurrence. */
async function pointAt(root: ShadowRoot, word: string, n = 0) {
  const rect = wordRect(root, word, n);
  const content = root.querySelector('.cm-content') as HTMLElement;
  const box = content.getBoundingClientRect();
  await userEvent.hover(content, {
    position: { x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 },
  });
}

/** Clicks the middle of a word's `n`th occurrence, with the real mouse. */
async function clickAt(root: ShadowRoot, word: string, n = 0) {
  const rect = wordRect(root, word, n);
  const content = root.querySelector('.cm-content') as HTMLElement;
  const box = content.getBoundingClientRect();
  await userEvent.click(content, {
    position: { x: rect.left - box.left + rect.width / 2, y: rect.top - box.top + rect.height / 2 },
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = () => wait(USAGES_AFTER + 50);

/** The usages drawn: their class, and where they are. */
const drawn = (root: ShadowRoot) =>
  [...root.querySelectorAll<HTMLElement>('.cerebro-usage')].map((e) => {
    const { left, width } = e.getBoundingClientRect();
    return { write: e.classList.contains('cerebro-usage--write'), left, width };
  });

/** `extra`'s usages in TEXT: declared with a value, then read. */
const EXTRA: Usage[] = [
  { from: { line: 0, column: 6 }, to: { line: 0, column: 11 }, write: true },
  { from: { line: 1, column: 4 }, to: { line: 1, column: 9 }, write: false },
];

describe('usages at the caret', () => {
  it('highlights where the symbol at the caret is, written apart from read, as asked', async () => {
    const usages = vi.fn((at: Place) =>
      Promise.resolve(at.line === 1 && at.column >= 4 && at.column <= 9 ? EXTRA : []),
    );
    const root = mount({ document: new EditorDocument(TEXT), usages });
    await settle();
    // At the start: not on the symbol.
    expect(drawn(root)).toEqual([]);
    await clickAt(root, 'extra', 1);
    await settle();
    const [declared, read] = [wordRect(root, 'extra', 0), wordRect(root, 'extra', 1)];
    expect(drawn(root)).toEqual([
      { write: true, left: declared.left, width: declared.width },
      { write: false, left: read.left, width: read.width },
    ]);
    // In IntelliJ's colours, under the text.
    const [w, r] = root.querySelectorAll('.cerebro-usage');
    expect(getComputedStyle(w as Element).backgroundColor).toBe('rgb(64, 47, 51)');
    expect(getComputedStyle(r as Element).backgroundColor).toBe('rgb(55, 59, 57)');
    // Elsewhere: none.
    await clickAt(root, 'log');
    await settle();
    expect(drawn(root)).toEqual([]);
  });

  it('moves them along with an edit, and keeps an answer that comes late from the wrong place', async () => {
    let answer: (found: Usage[] | null) => void = () => undefined;
    const usages = vi.fn(
      () =>
        new Promise<Usage[] | null>((resolve) => {
          answer = resolve;
        }),
    );
    const root = mount({ document: new EditorDocument(TEXT), usages });
    await clickAt(root, 'extra', 1);
    await settle();
    answer(EXTRA);
    await expect.poll(() => drawn(root).length).toBe(2);
    // Typed before both: they move with the text until the next answer.
    await userEvent.keyboard('{Control>}{Home}{/Control}x');
    expect(drawn(root)[0]?.left).toBeCloseTo(wordRect(root, 'extra', 0).left, 0);
    const late = answer;
    await settle();
    // An answer for where the caret was: the caret moved on.
    await userEvent.keyboard('{ArrowRight}');
    late([]);
    await wait(20);
    expect(drawn(root)).toHaveLength(2);
    // An answer for the text before an edit: dropped too.
    await settle();
    const before = answer;
    await userEvent.keyboard('y');
    before([]);
    await wait(20);
    expect(drawn(root)).toHaveLength(2);
    // None, or places beyond the text: nothing drawn past it.
    await settle();
    answer(null);
    await expect.poll(() => drawn(root)).toEqual([]);
    await userEvent.keyboard('{ArrowRight}');
    await settle();
    answer([{ from: { line: 1, column: 0 }, to: { line: 9, column: 0 }, write: false }]);
    await expect.poll(() => drawn(root).length).toBeGreaterThan(0);
  });

  describe('kept by Highlight Usages in File', () => {
    const LONG = 'const extra = 1;\nlog(extra);\nother(extra);\nextraordinary, log\n';
    const usages = (at: Place) =>
      Promise.resolve(at.line === 1 && at.column >= 4 && at.column <= 9 ? EXTRA : []);
    const toggle = () => userEvent.keyboard('{Control>}{Shift>}{F7}{/Shift}{/Control}');

    it('stay as the caret moves on, beside others’, until it’s run on one again, or Escape', async () => {
      const root = mount({ document: new EditorDocument(LONG), usages });
      await clickAt(root, 'extra', 1);
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(2);
      await clickAt(root, 'other');
      await settle();
      expect(drawn(root).map(({ write }) => write)).toEqual([true, false]);
      // One the server says nothing of: the word, whole, wherever it is.
      await clickAt(root, 'log');
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(4);
      // They move with the text.
      await userEvent.keyboard('{Control>}{Home}{/Control}x');
      expect(drawn(root)[0]?.left).toBeCloseTo(wordRect(root, 'extra', 0).left, 0);
      await clickAt(root, 'log', 1);
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(2);
      await userEvent.keyboard('{Escape}');
      expect(drawn(root)).toEqual([]);
    });

    it('are gone to by F3 and Shift+F3, round the ends; the find bar’s keys while it’s open', async () => {
      const lines: number[] = [];
      const root = mount({ text: LONG, usages, onCaret: ({ line }) => lines.push(line) });
      await clickAt(root, 'extra', 1);
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(2);
      const go = async (keys: string) => {
        await userEvent.keyboard(keys);
        return lines.at(-1);
      };
      expect(await go('{F3}')).toBe(0);
      expect(await go('{F3}')).toBe(1);
      expect(await go('{Shift>}{F3}{/Shift}')).toBe(0);
      expect(await go('{Shift>}{F3}{/Shift}')).toBe(1);
      await userEvent.keyboard('{Control>}f{/Control}');
      await userEvent.keyboard('other');
      expect(await go('{F3}')).toBe(2);
    });

    it('are the words at the places a reveal marks, in place of those kept, until Escape', async () => {
      const at = signal<object | undefined>(undefined);
      const root = mount({
        document: new EditorDocument(LONG),
        reveal: () => at.get() as ReturnType<NonNullable<CodeEditorProps['reveal']>>,
      });
      await clickAt(root, 'log');
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(2);
      // `extra` in the second line and the third; the last place is no word: nothing to see.
      const marks = [
        { line: 1, column: 4 },
        { line: 2, column: 6 },
        { line: 1, column: 10 },
      ];
      at.set({ line: 1, column: 4, marks });
      await expect.poll(() => drawn(root)[0]?.left).toBeCloseTo(wordRect(root, 'extra', 1).left, 0);
      expect(drawn(root)[1]?.left).toBeCloseTo(wordRect(root, 'extra', 2).left, 0);
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => drawn(root)).toEqual([]);
    });

    it('are of the text selected, within words too; and with no server, of the word', async () => {
      const root = mount({ text: LONG });
      await userEvent.dblClick(root.querySelector('.cm-line') as Element, {
        position: { x: 60, y: 8 },
      });
      await toggle();
      expect(drawn(root)).toHaveLength(4);
      await toggle();
      expect(drawn(root)).toEqual([]);
      await clickAt(root, 'extra', 1);
      await toggle();
      await expect.poll(() => drawn(root).length).toBe(3);
      await userEvent.keyboard('{Escape}{Control>}{End}{/Control}');
      // On no word: none.
      await toggle();
      expect(drawn(root)).toEqual([]);
    });

    it('aren’t kept by an answer for the text before an edit', async () => {
      let answer: (found: Usage[]) => void = () => undefined;
      const root = mount({
        document: new EditorDocument(LONG),
        usages: () => new Promise<Usage[]>((resolve) => (answer = resolve)),
      });
      await clickAt(root, 'extra', 1);
      // The caret's own question asked first, so the last is the key's.
      await settle();
      await toggle();
      const late = answer;
      await userEvent.keyboard('x');
      late(EXTRA);
      await wait(20);
      expect(drawn(root)).toEqual([]);
    });
  });

  it('marks them on the scrollbar’s band: where they’re shown, or scaled in a long text', async () => {
    const root = mount({
      document: new EditorDocument(TEXT),
      usages: () => Promise.resolve(EXTRA),
    });
    const marks = () =>
      [...root.querySelectorAll<HTMLElement>('.cerebro-usageMark')].map((m) =>
        m.getBoundingClientRect(),
      );
    await expect.poll(() => marks().length).toBe(2);
    // A text shorter than the editor: each beside its line, 2px high, in the thumb's band.
    const editor = (root.querySelector('.cm-editor') as HTMLElement).getBoundingClientRect();
    const lines = [...root.querySelectorAll('.cm-line')].map((l) => l.getBoundingClientRect());
    expect(marks().map((m) => m.top)).toEqual([lines[0]?.top, lines[1]?.top]);
    for (const mark of marks()) {
      expect(mark.height).toBe(2);
      expect(mark.width).toBe(10);
      expect(mark.right).toBe(editor.right - 2);
    }
    // In IntelliJ's stripe colours: written, then read.
    const [w, r] = root.querySelectorAll('.cerebro-usageMark');
    expect(getComputedStyle(w as Element).backgroundColor).toBe('rgb(186, 99, 135)');
    expect(getComputedStyle(r as Element).backgroundColor).toBe('rgb(91, 120, 106)');
  });

  it('says a mark’s line with the pointer near it on the bar, as IntelliJ’s', async () => {
    const long = `log(extra, ${'x'.repeat(150)});`;
    const root = mount({
      document: new EditorDocument(`  const extra = 1;\n${long}\n`),
      usages: () => Promise.resolve(EXTRA),
    });
    const scroller = root.querySelector('.cm-scroller') as HTMLElement;
    const hover = (clientY: number | null) =>
      scroller.dispatchEvent(new CustomEvent('scrollbar-hover', { detail: clientY }));
    const tip = () => root.querySelector<HTMLElement>('.cerebro-stripeTooltip');
    await expect.poll(() => root.querySelectorAll('.cerebro-usageMark').length).toBe(2);
    const [first, second] = [...root.querySelectorAll<HTMLElement>('.cerebro-usageMark')].map((m) =>
      m.getBoundingClientRect(),
    ) as [DOMRect, DOMRect];
    // Within 4px of a mark: its line, trimmed.
    hover(first.bottom + 4);
    expect(tip()?.textContent).toBe('const extra = 1;');
    expect(tip()?.getAttribute('role')).toBe('tooltip');
    // Its first 140 characters, and "...".
    hover(second.top);
    expect(tip()?.textContent).toBe(`${long.slice(0, 140)}...`);
    // Left of the bar, at the mark's middle.
    const editor = (root.querySelector('.cm-editor') as HTMLElement).getBoundingClientRect();
    const box = (tip() as HTMLElement).getBoundingClientRect();
    expect(editor.right - box.right).toBe(14);
    expect((box.top + box.bottom) / 2).toBeCloseTo((second.top + second.bottom) / 2, 0);
    // Away from them, or off the bar: none.
    hover(second.bottom + 20);
    expect(tip()).toBeNull();
    hover(first.top);
    expect(tip()).not.toBeNull();
    hover(null);
    expect(tip()).toBeNull();
  });

  it('scales the marks to the scroll area in a text taller than it, wherever it’s scrolled', async () => {
    const text = Array.from({ length: 400 }, (_, i) => `line${String(i)}`).join('\n');
    const at = (line: number): Usage => ({
      from: { line, column: 0 },
      to: { line, column: 4 },
      write: false,
    });
    const root = mount({
      document: new EditorDocument(text),
      usages: () => Promise.resolve([at(0), at(200), at(399)]),
    });
    const scroller = root.querySelector('.cm-scroller') as HTMLElement;
    const share = () => {
      const box = scroller.getBoundingClientRect();
      return [...root.querySelectorAll('.cerebro-usageMark')].map(
        (m) => (m.getBoundingClientRect().top - box.top) / box.height,
      );
    };
    await expect.poll(() => share().length).toBe(3);
    const [first, middle, last] = share() as [number, number, number];
    expect(first).toBeCloseTo(0, 1);
    expect(middle).toBeCloseTo(0.5, 1);
    expect(last).toBeGreaterThan(0.95);
    expect(last).toBeLessThan(1);
    scroller.scrollTop = 3_000;
    await wait(50);
    expect(share()).toEqual([first, middle, last]);
  });

  it('puts the caret on a usage when its mark is clicked, as IntelliJ’s stripe', async () => {
    const text = Array.from({ length: 400 }, (_, i) => `line${String(i)}`).join('\n');
    const root = mount({
      document: new EditorDocument(text),
      usages: () =>
        Promise.resolve([
          { from: { line: 0, column: 0 }, to: { line: 0, column: 4 }, write: false },
          { from: { line: 300, column: 0 }, to: { line: 300, column: 4 }, write: false },
        ]),
    });
    await expect.poll(() => root.querySelectorAll('.cerebro-usageMark').length).toBe(2);
    const mark = root.querySelectorAll<HTMLElement>('.cerebro-usageMark')[1] as HTMLElement;
    await userEvent.click(mark);
    await expect.poll(() => root.querySelector('.cm-activeLine')?.textContent).toBe('line300');
    expect(root.activeElement).toBe(root.querySelector('.cm-content'));
  });

  it('asks nothing without a way to ask', async () => {
    const root = mount({ document: new EditorDocument(TEXT) });
    await clickAt(root, 'extra', 1);
    await settle();
    expect(drawn(root)).toEqual([]);
    expect(root.querySelector('.cerebro-usageMark')).toBeNull();
  });
});

describe('links with Ctrl held', () => {
  const link = (root: ShadowRoot) => root.querySelector<HTMLElement>('.cerebro-link');

  it('shows the word under the pointer as a link while Ctrl is held, when it has a definition', async () => {
    const canGoToDefinition = vi.fn((word: string) => Promise.resolve(word === 'extra'));
    const root = mount({ text: TEXT, canGoToDefinition });
    await pointAt(root, 'extra', 1);
    // Not without Ctrl.
    expect(link(root)).toBeNull();
    await userEvent.keyboard('{Control>}');
    await expect.poll(() => link(root)?.textContent).toBe('extra');
    expect(canGoToDefinition).toHaveBeenLastCalledWith('extra', { line: 1, column: 4 });
    // In IntelliJ's link colour, underlined.
    const style = getComputedStyle(link(root) as HTMLElement);
    expect(style.color).toBe('rgb(84, 138, 247)');
    expect(style.textDecorationLine).toBe('underline');
    expect(style.cursor).toBe('pointer');
    // Moved within the word: asked once.
    await pointAt(root, 'extra', 1);
    expect(canGoToDefinition).toHaveBeenCalledTimes(1);
    // A word with none: no link.
    await pointAt(root, 'log');
    await wait(20);
    expect(link(root)).toBeNull();
    // Back, then let go of Ctrl: gone.
    await pointAt(root, 'extra', 1);
    await expect.poll(() => link(root)).not.toBeNull();
    await userEvent.keyboard('{/Control}');
    expect(link(root)).toBeNull();
    // Moved without Ctrl, other keys, and leaving: none.
    await pointAt(root, 'extra', 0);
    await userEvent.keyboard('{Shift}');
    expect(link(root)).toBeNull();
  });

  it('shows none beside a word, past its line’s end, or once the pointer has left', async () => {
    const root = mount({ text: TEXT, canGoToDefinition: () => Promise.resolve(true) });
    await userEvent.keyboard('{Control>}');
    const content = root.querySelector('.cm-content') as HTMLElement;
    const rect = wordRect(root, ';');
    const box = content.getBoundingClientRect();
    // Past the first line's end.
    await userEvent.hover(content, {
      position: { x: rect.right - box.left + 40, y: rect.top - box.top + rect.height / 2 },
    });
    await wait(20);
    expect(link(root)).toBeNull();
    // Left of the second line's first word.
    const log = wordRect(root, 'log');
    await userEvent.hover(content, { position: { x: 1, y: log.top - box.top + log.height / 2 } });
    await wait(20);
    expect(link(root)).toBeNull();
    await pointAt(root, 'extra');
    await expect.poll(() => link(root)).not.toBeNull();
    // Out of the editor.
    await userEvent.hover(document.body, { position: { x: 700, y: 500 } });
    expect(link(root)).toBeNull();
    // The window losing the focus: Ctrl's release wouldn't come.
    await pointAt(root, 'extra');
    await expect.poll(() => link(root)).not.toBeNull();
    window.dispatchEvent(new Event('blur'));
    expect(link(root)).toBeNull();
  });

  it('has the whole of a class or id with hyphens in JSX, not a part of other text there', async () => {
    const canGoToDefinition = vi.fn(() => Promise.resolve(true));
    const text = [
      'const a = <p className="btn btn-main" title="big-one" />;',
      "const b = <p id={open ? 'm-id' : `t-id ${v}`} data-x={'d-xyz'} />;",
      "const c = 'no-tag' + styles['is-open'];",
      'const d = <p id="    " />;',
    ].join('\n');
    const root = mount({ path: 'a.tsx', text, canGoToDefinition });
    await userEvent.keyboard('{Control>}');
    for (const [word, shown] of [
      ['main', 'btn-main'],
      ['big', 'big'],
      ['m-id', 'm-id'],
      ['t-id', 't-id'],
      ['open', 'open'],
      ['xyz', 'xyz'],
      ['tag', 'tag'],
      ['is-open', 'is-open'],
    ] as const) {
      await pointAt(root, word);
      await expect.poll(() => link(root)?.textContent).toBe(shown);
    }
    // Where none is named, nothing.
    await pointAt(root, '    ');
    await expect.poll(() => link(root)).toBeNull();
    await userEvent.keyboard('{/Control}');
  });

  it('drops an answer for a word the pointer has left, and a link on an edit', async () => {
    const answers: ((yes: boolean) => void)[] = [];
    const doc = new EditorDocument(TEXT);
    const root = mount({
      document: doc,
      canGoToDefinition: () =>
        new Promise<boolean>((resolve) => {
          answers.push(resolve);
        }),
    });
    await pointAt(root, 'extra', 1);
    // Ctrl pressed with the pointer still: asked then.
    await userEvent.keyboard('{Control>}');
    await expect.poll(() => answers.length).toBe(1);
    await pointAt(root, 'log');
    answers[0]?.(true);
    await wait(20);
    expect(link(root)).toBeNull();
    answers[1]?.(true);
    await expect.poll(() => link(root)?.textContent).toBe('log');
    // Edited: the link goes.
    await userEvent.keyboard('{/Control}');
    await clickAt(root, 'extra');
    await userEvent.keyboard('{Control>}');
    // Pressed over the word clicked, then moved: asked about each.
    await pointAt(root, 'extra', 1);
    await expect.poll(() => answers.length).toBe(4);
    answers[3]?.(true);
    await expect.poll(() => link(root)).not.toBeNull();
    // Changed elsewhere (read again from disk).
    doc.text.set(Text.of(`// ${TEXT}`.split('\n')));
    expect(link(root)).toBeNull();
  });

  describe('on a web address', () => {
    const ADDRESSES = [
      '// See https://a.dev/x-y_(z)#part, or (https://b.dev/1).',
      'log(`https://c.dev/${extra}`);',
      '',
    ].join('\n');
    const linked = (root: ShadowRoot) =>
      [...root.querySelectorAll('.cerebro-link')].map((e) => e.textContent).join('');

    it('shows the whole of it as a link, without asking, and opens it by Go to Declaration', async () => {
      const canGoToDefinition = vi.fn(() => Promise.resolve(true));
      const onGoToDefinition = vi.fn();
      const onLink = vi.fn();
      const root = mount({ text: ADDRESSES, canGoToDefinition, onGoToDefinition, onLink });
      await userEvent.keyboard('{Control>}');
      // Without the comma after it; without the bracket around it.
      await pointAt(root, 'part');
      expect(linked(root)).toBe('https://a.dev/x-y_(z)#part');
      await pointAt(root, 'b.dev');
      expect(linked(root)).toBe('https://b.dev/1');
      // As far as what's put in it, which is a word of its own.
      await pointAt(root, 'c.dev');
      expect(linked(root)).toBe('https://c.dev/');
      expect(canGoToDefinition).not.toHaveBeenCalled();
      await pointAt(root, 'extra');
      await expect.poll(() => linked(root)).toBe('extra');
      await userEvent.keyboard('{/Control}');
      await clickAt(root, 'b.dev');
      await userEvent.keyboard('{Control>}b{/Control}');
      expect(onLink.mock.calls).toEqual([['https://b.dev/1']]);
      expect(onGoToDefinition).not.toHaveBeenCalled();
      await clickAt(root, 'extra');
      await userEvent.keyboard('{Control>}b{/Control}');
      expect(onLink).toHaveBeenCalledTimes(1);
      expect(onGoToDefinition).toHaveBeenCalledWith('extra', { line: 1, column: 23 });
    });

    it('is a link on each row it’s wrapped over, not beside it there', async () => {
      const address = `https://a.dev/${'x'.repeat(150)}`;
      const root = mount({
        text: `// ${address} end`,
        softWrap: () => true,
        canGoToDefinition: () => Promise.resolve(false),
        onLink: () => undefined,
      });
      const content = root.querySelector('.cm-content') as HTMLElement;
      const box = content.getBoundingClientRect();
      const last = wordRect(root, 'end');
      const at = (x: number, y: number) =>
        userEvent.hover(content, { position: { x: x - box.left, y: y - box.top } });
      const middle = last.top + last.height / 2;
      await userEvent.keyboard('{Control>}');
      // The last row's start, left of where the address starts in the first.
      await at(box.left + 12, middle);
      await expect.poll(() => linked(root)).toBe(address);
      await at(last.right + 60, middle);
      await expect.poll(() => linked(root)).toBe('');
      await userEvent.keyboard('{/Control}');
    });

    it('is only words where nothing opens it', async () => {
      const onGoToDefinition = vi.fn();
      const root = mount({
        text: ADDRESSES,
        canGoToDefinition: () => Promise.resolve(true),
        onGoToDefinition,
      });
      await clickAt(root, 'part');
      await userEvent.keyboard('{Control>}');
      await pointAt(root, 'part');
      await expect.poll(() => linked(root)).toBe('part');
      await userEvent.keyboard('b{/Control}');
      expect(onGoToDefinition).toHaveBeenCalledWith('part', { line: 0, column: 31 });
    });
  });

  it('shows it with the modifiers the keymap’s Go to Declaration clicks with, and none without a keymap’s', async () => {
    const isLink = (event: MouseEvent | KeyboardEvent) => event.altKey && event.shiftKey;
    const root = mount(
      { text: TEXT, canGoToDefinition: () => Promise.resolve(true) },
      { ...CTRL_CLICK, isLink },
    );
    await pointAt(root, 'extra', 1);
    await userEvent.keyboard('{Control>}');
    await wait(20);
    expect(link(root)).toBeNull();
    await userEvent.keyboard('{/Control}{Alt>}');
    await wait(20);
    expect(link(root)).toBeNull();
    await userEvent.keyboard('{Shift>}');
    await expect.poll(() => link(root)?.textContent).toBe('extra');
    // One of them let go.
    await userEvent.keyboard('{/Alt}');
    expect(link(root)).toBeNull();
    await userEvent.keyboard('{/Shift}');
    cleanup?.();
    const plain = mount({ text: TEXT, canGoToDefinition: () => Promise.resolve(true) }, null);
    await pointAt(plain, 'extra', 1);
    await userEvent.keyboard('{Control>}');
    await wait(20);
    expect(link(plain)).toBeNull();
    await userEvent.keyboard('{/Control}');
  });
});
