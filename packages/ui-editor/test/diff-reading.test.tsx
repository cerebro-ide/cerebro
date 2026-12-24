import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  DiffEditor,
  runEditorAction,
  UnifiedDiffEditor,
  type DiffReading,
  type Place,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

// `size` is on the file's second and third lines; among both sides', a line further.
const ORIGINAL = 'const old = 1;\nsize();\n';
const TEXT = 'const now = 1;\nconst size = 2;\nsize; // https://a.dev/x\n';
const SIZES = [
  { from: { line: 1, column: 6 }, to: { line: 1, column: 10 }, write: true },
  { from: { line: 2, column: 0 }, to: { line: 2, column: 4 }, write: false },
];

const reading = (): DiffReading => ({
  usages: vi.fn(() => Promise.resolve(SIZES)),
  documentation: vi.fn(() => Promise.resolve({ text: 'The size.' })),
  hasDefinition: vi.fn(() => Promise.resolve(true)),
  navigate: vi.fn(),
  link: vi.fn(),
  mouse: () => ({
    isShortcut: (event) => event.ctrlKey,
    isLink: (event) => event.ctrlKey,
    addsCaret: () => false,
    dragsColumn: () => false,
  }),
});

function mount(viewer: typeof DiffEditor | typeof UnifiedDiffEditor, asks: DiffReading) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 300px;';
  document.body.append(container);
  const handle = render(
    () => viewer({ path: 'a.ts', original: ORIGINAL, text: TEXT, reading: asks }),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-diff') as HTMLElement).shadowRoot as ShadowRoot;
}

const lineOf = (root: ShadowRoot, text: string, nth = 0) =>
  [...root.querySelectorAll('.cm-line')].filter((line) => line.textContent.includes(text))[
    nth
  ] as HTMLElement;
/** A press at a line's start, on its first word. */
const start = { position: { x: 12, y: 10 } };

describe.each([
  ['side by side', DiffEditor],
  ['unified', UnifiedDiffEditor],
] as const)('reading the file as it is in a diff, %s', (_name, viewer) => {
  const caret: Place = { line: 2, column: 0 };

  it('highlights the usages of the symbol at the caret, asked at its place in the file', async () => {
    const asks = reading();
    const root = mount(viewer, asks);
    await userEvent.click(lineOf(root, 'size; //'), start);
    await userEvent.keyboard('{Home}');
    await expect.poll(() => vi.mocked(asks.usages).mock.lastCall).toEqual([caret]);
    const tops = () =>
      [...root.querySelectorAll('.cerebro-usage')].map((usage) =>
        Math.round(usage.getBoundingClientRect().top),
      );
    const top = (line: HTMLElement) => Math.round(line.getBoundingClientRect().top);
    await expect.poll(() => tops().length).toBe(2);
    for (const [i, line] of [lineOf(root, 'const size'), lineOf(root, 'size; //')].entries()) {
      expect(Math.abs((tops()[i] as number) - top(line))).toBeLessThan(6);
    }
  });

  it('shows documentation by its action, and goes to the declaration, or to a web address', async () => {
    const asks = reading();
    const root = mount(viewer, asks);
    const line = lineOf(root, 'size; //');
    await userEvent.click(line, start);
    await userEvent.keyboard('{Home}');
    expect(runEditorAction(line, 'quickDocumentation')).toBe(true);
    await expect
      .poll(() => root.querySelector('.cerebro-quickDoc')?.textContent)
      .toContain('The size.');
    expect(asks.documentation).toHaveBeenLastCalledWith(caret);
    expect(runEditorAction(line, 'goToDefinition')).toBe(true);
    expect(asks.navigate).toHaveBeenLastCalledWith('goToDefinition', 'size', caret);
    expect(runEditorAction(line, 'findUsages')).toBe(true);
    expect(asks.navigate).toHaveBeenLastCalledWith('findUsages', 'size', caret);
    await userEvent.keyboard('{End}');
    expect(runEditorAction(line, 'goToDefinition')).toBe(true);
    expect(asks.link).toHaveBeenLastCalledWith('https://a.dev/x');
    // On no word, nowhere.
    await userEvent.keyboard('{Home}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    await userEvent.keyboard('{ArrowRight}');
    vi.mocked(asks.navigate).mockClear();
    runEditorAction(lineOf(root, 'const now'), 'goToDefinition');
    expect(asks.navigate).not.toHaveBeenCalled();
  });

  it('shows the word under the pointer as a link with the click’s modifiers held, the caret put there', async () => {
    const asks = reading();
    const root = mount(viewer, asks);
    const line = lineOf(root, 'size; //');
    await userEvent.keyboard('{Control>}');
    await userEvent.hover(line, start);
    await expect.poll(() => root.querySelector('.cerebro-link')?.textContent).toBe('size');
    expect(asks.hasDefinition).toHaveBeenLastCalledWith('size', caret);
    await userEvent.click(line, start);
    await userEvent.keyboard('{/Control}');
    expect(runEditorAction(line, 'goToDefinition')).toBe(true);
    expect(vi.mocked(asks.navigate).mock.lastCall?.[1]).toBe('size');
  });

  it('says nothing of the other side’s lines', async () => {
    const asks = reading();
    const root = mount(viewer, asks);
    const line = lineOf(root, 'size();');
    await userEvent.keyboard('{Control>}');
    await userEvent.hover(line, start);
    await userEvent.keyboard('{/Control}');
    await userEvent.click(line, start);
    expect(runEditorAction(line, 'goToDefinition')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(asks.hasDefinition).not.toHaveBeenCalled();
    expect(root.querySelector('.cerebro-link')).toBeNull();
    // The caret started on the file's first line, on the right side by side.
    for (const [at] of vi.mocked(asks.usages).mock.calls)
      expect(at).toEqual({ line: 0, column: 0 });
  });
});
