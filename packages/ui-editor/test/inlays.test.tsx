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

function mount(document_: EditorDocument, inlays: () => AskInlays | undefined) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const handle = render(
    () => <CodeEditor path="a.ts" document={document_} inlays={inlays} />,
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
});
