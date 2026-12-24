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
  type AskInlays,
  type CodeEditorProps,
  type Inlay,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const TEXT = "const n = 1;\npad('a');\n";
const HINTS: Inlay[] = [
  { line: 0, column: 7, text: ': number', kind: 'type' },
  { line: 1, column: 4, text: 'text: ', kind: 'parameter' },
];

function mount(
  document_: EditorDocument,
  inlays: () => AskInlays | undefined,
  more: Partial<CodeEditorProps> = {},
) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const handle = render(
    () => <CodeEditor path="a.ts" document={document_} inlays={inlays} {...more} />,
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const lines = () => [...root.querySelectorAll('.cm-line')].map((line) => line.textContent);
  return { root, lines };
}

describe('inlay hints', () => {
  it('show in the code what it leaves out, and aren’t in its text', async () => {
    const text = new EditorDocument(TEXT);
    const ask = vi.fn(() => Promise.resolve(HINTS));
    const { root, lines } = mount(text, () => ask);
    await expect.poll(lines).toEqual(['const n: number = 1;', "pad(text: 'a');", '']);
    expect(ask).toHaveBeenCalledWith(TEXT);
    expect(text.text.peek().toString()).toBe(TEXT);
    // In the inlays' colour, one size below the text's.
    const hint = getComputedStyle(root.querySelector('.cerebro-inlay') as Element);
    const line = getComputedStyle(root.querySelector('.cm-line') as Element);
    expect(hint.color).toBe('rgb(114, 119, 130)');
    expect(parseFloat(hint.fontSize)).toBe(parseFloat(line.fontSize) - 1);
  });

  it('keep to what they’re of as one types beside it, until asked again', async () => {
    const text = new EditorDocument(TEXT);
    const ask = vi.fn((): Promise<Inlay[] | null> => Promise.resolve(HINTS));
    const { root, lines } = mount(text, () => ask);
    await expect.poll(lines).toContain('const n: number = 1;');
    ask.mockResolvedValue(null);
    await userEvent.click(root.querySelector('.cm-line') as Element);
    // After the name, before its type; then before the argument, after its parameter.
    await userEvent.keyboard('{Home}' + '{ArrowRight}'.repeat(7) + 'm');
    expect(lines()[0]).toBe('const nm: number = 1;');
    await userEvent.keyboard('{ArrowDown}{Home}' + '{ArrowRight}'.repeat(4) + '+');
    expect(lines()[1]).toBe("pad(text: +'a');");
    // No answer: none.
    await expect
      .poll(lines, { timeout: MARKS_AFTER * 4 })
      .toEqual(['const nm = 1;', "pad(+'a');", '']);
  });

  it('are drawn again only where the answer’s another', async () => {
    const [type, parameter] = HINTS as [Inlay, Inlay];
    const asked = signal<AskInlays>(() => Promise.resolve([type, parameter]));
    const { root, lines } = mount(new EditorDocument(TEXT), () => asked.get());
    await expect.poll(lines).toContain('const n: number = 1;');
    const drawn = () => [...root.querySelectorAll('.cerebro-inlay')];
    const [first, second] = drawn();
    asked.set(() => Promise.resolve([type, { ...parameter, text: 'words: ' }]));
    await expect.poll(lines).toContain("pad(words: 'a');");
    expect(drawn()[0]).toBe(first);
    expect(drawn()[1]).not.toBe(second);
  });

  it('know the function a parameter’s is of, and are left out for those excluded', async () => {
    const text = [
      "pad('a');",
      "new Box.Of!('a');",
      "a.get<string, (n: 'x') => 1>(b(1), 'a');",
      "make()('a');",
      "x = 'a';",
      '',
    ].join('\n');
    const before = (line: number, column: number): Inlay => ({
      line,
      column,
      text: 'p: ',
      kind: 'parameter',
    });
    const hints = [before(0, 4), before(1, 12), before(2, 35), before(3, 7), before(4, 4)];
    const excluded = signal<ReadonlySet<string>>(new Set());
    const { root, lines } = mount(new EditorDocument(text), () => () => Promise.resolve(hints), {
      inlaysExcluded: () => excluded.get(),
    });
    const called = () =>
      [...root.querySelectorAll<HTMLElement>('.cerebro-inlay')].map((h) => h.dataset['called']);
    await expect.poll(called).toEqual(['pad', 'Of', 'get', undefined, undefined]);
    expect(lines()[2]).toBe("a.get<string, (n: 'x') => 1>(b(1), p: 'a');");
    excluded.set(new Set(['get', 'Of']));
    await expect.poll(called).toEqual(['pad', undefined, undefined]);
  });

  it('are asked again as what’s asked changes, an answer to the one before dropped', async () => {
    const [type, parameter] = HINTS as [Inlay, Inlay];
    let late!: (found: Inlay[]) => void;
    const asked = signal<AskInlays | undefined>(() => new Promise((resolve) => (late = resolve)));
    const { lines } = mount(new EditorDocument(TEXT), () => asked.get());
    asked.set(() => Promise.resolve([parameter]));
    await expect.poll(lines).toEqual(['const n = 1;', "pad(text: 'a');", '']);
    late([type]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lines()).toEqual(['const n = 1;', "pad(text: 'a');", '']);
    asked.set(undefined);
    await expect.poll(lines).toEqual(['const n = 1;', "pad('a');", '']);
  });

  it('link what they name with the click’s modifiers held, a click going there', async () => {
    const at = { path: '/lib.ts', line: 3, column: 4 };
    const hint: Inlay = {
      line: 0,
      column: 7,
      text: ': Box[]',
      kind: 'type',
      links: [{ from: 2, to: 5, at }],
    };
    const go = vi.fn();
    const pressed = vi.fn();
    const caret = vi.fn();
    const { root, lines } = mount(new EditorDocument(TEXT), () => () => Promise.resolve([hint]), {
      onInlayLink: go,
      onCaret: caret,
      mouse: () => ({
        isShortcut: () => false,
        isLink: (event) => event.ctrlKey,
        addsCaret: () => false,
        dragsColumn: () => false,
      }),
    });
    await expect.poll(() => lines()[0]).toBe('const n: Box[] = 1;');
    const name = root.querySelector('.cerebro-inlay__link') as HTMLElement;
    const linked = () => name.classList.contains('cerebro-link');
    expect(name.textContent).toBe('Box');
    window.addEventListener('mousedown', pressed);
    try {
      // Without them it's as the rest of the hint: the caret goes beside it.
      caret.mockClear();
      await userEvent.click(name);
      expect(linked()).toBe(false);
      expect(go).not.toHaveBeenCalled();
      expect(caret).toHaveBeenLastCalledWith({ line: 0, column: 7 }, undefined);
      expect(pressed).toHaveBeenCalledOnce();
      await userEvent.keyboard('{Control>}');
      expect(linked()).toBe(true);
      expect(getComputedStyle(name).textDecorationLine).toBe('underline');
      // Another button's press is the app's; the click's isn't, for a mouse shortcut at the caret. Not
      // the middle one: on Linux it pastes what's selected, another test's running at the same time.
      await userEvent.click(name, { button: 'right' });
      expect(pressed).toHaveBeenCalledTimes(2);
      await userEvent.click(name);
      expect(go).toHaveBeenCalledExactlyOnceWith(at);
      expect(pressed).toHaveBeenCalledTimes(2);
      // Off the name, then on it and let go.
      await userEvent.hover(root.querySelectorAll('.cm-line')[1] as Element);
      expect(linked()).toBe(false);
      await userEvent.hover(name);
      expect(linked()).toBe(true);
      await userEvent.keyboard('{/Control}');
      expect(linked()).toBe(false);
    } finally {
      window.removeEventListener('mousedown', pressed);
    }
  });

  it('are words alone where nothing goes to what they name', async () => {
    const [type] = HINTS as [Inlay];
    const links = [{ from: 2, to: 8, at: { path: '/lib.ts', line: 0, column: 0 } }];
    const { root, lines } = mount(
      new EditorDocument(TEXT),
      () => () => Promise.resolve([{ ...type, links }]),
    );
    await expect.poll(() => lines()[0]).toBe('const n: number = 1;');
    expect(root.querySelector('.cerebro-inlay__link')).toBeNull();
  });
});
