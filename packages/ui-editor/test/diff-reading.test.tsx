import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { EditorView } from '@codemirror/view';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  BULB_AFTER,
  DiffEditor,
  editorHistory,
  runEditorAction,
  UnifiedDiffEditor,
  type DiffReading,
  type Place,
  type Problem,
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
  hasContextActions: vi.fn(() => Promise.resolve(true)),
  contextActions: vi.fn(() => Promise.resolve()),
  link: vi.fn(),
  mouse: () => ({
    isShortcut: (event) => event.ctrlKey,
    isLink: (event) => event.ctrlKey,
    addsCaret: () => false,
    dragsColumn: () => false,
  }),
});

function mount(
  viewer: typeof DiffEditor | typeof UnifiedDiffEditor,
  asks: DiffReading,
  onEdit?: (text: string) => void,
  problems?: Problem[],
  original = ORIGINAL,
) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 300px;';
  document.body.append(container);
  const handle = render(
    () =>
      viewer({
        path: 'a.ts',
        original,
        text: TEXT,
        reading: asks,
        ...(onEdit ? { onEdit } : {}),
        ...(problems ? { problems: () => Promise.resolve(problems) } : {}),
      }),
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

it('shows no bulb on a removed line among a problem’s in the unified viewer', async () => {
  const asks = reading();
  const problem: Problem = {
    from: { line: 0, column: 0 },
    to: { line: 2, column: 4 },
    severity: 'warning',
    message: 'All of it.',
  };
  const original = TEXT.replace('const size = 2;', 'gone();');
  const root = mount(UnifiedDiffEditor, asks, vi.fn(), [problem], original);
  const bulb = () => root.querySelector('.cerebro-bulb');
  await userEvent.click(lineOf(root, 'const size'), start);
  await expect.poll(bulb).not.toBeNull();
  // By the keyboard: on a busy machine the press came so long after the mouse that the problem's
  // tooltip had opened, over this line.
  await userEvent.keyboard('{ArrowUp}');
  await expect.poll(bulb).toBeNull();
  const view = EditorView.findFromDOM(lineOf(root, 'gone();')) as EditorView;
  expect(view.state.doc.lineAt(view.state.selection.main.head).text).toBe('gone();');
  await new Promise((resolve) => setTimeout(resolve, 2 * BULB_AFTER));
  expect(bulb()).toBeNull();
  expect(vi.mocked(asks.hasContextActions).mock.calls).toEqual([
    [expect.objectContaining({ line: 1 })],
  ]);
});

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

  it('shows what can be done at the caret where the file’s edited, made as an edit undo takes back', async () => {
    const asks = reading();
    let text = TEXT;
    const root = mount(viewer, asks, (now) => {
      text = now;
    });
    const line = () => lineOf(root, 'size; //');
    await userEvent.click(line(), start);
    await userEvent.keyboard('{Home}');
    expect(runEditorAction(line(), 'contextActions')).toBe(true);
    const [at, box, edit] = vi.mocked(asks.contextActions).mock.lastCall ?? [];
    expect(at).toEqual(caret);
    const top = line().getBoundingClientRect().top;
    expect(Math.abs((box?.getBoundingClientRect().top ?? 0) - top)).toBeLessThan(6);
    // Beside a removed line, which typing there can't touch, and before the caret, which stays.
    const made = TEXT.replace('const now', '// why\nconst now').replace('= 2', '= 3');
    edit?.(made);
    await expect.poll(() => text).toBe(made);
    await expect.poll(() => lineOf(root, '= 3')).toBeDefined();
    await userEvent.keyboard('!');
    expect(text).toBe(made.replace('size; //', '!size; //'));
    editorHistory(line(), 'undo');
    await expect.poll(() => text).toBe(made);
    editorHistory(line(), 'undo');
    await expect.poll(() => text).toBe(TEXT);
    // Not on the other side's lines, nor where nothing's edited.
    const old = lineOf(root, 'size();');
    await userEvent.click(old, start);
    expect(runEditorAction(old, 'contextActions')).toBe(false);
    cleanup?.();
    const still = mount(viewer, asks);
    await userEvent.click(lineOf(still, 'size; //'), start);
    expect(runEditorAction(lineOf(still, 'size; //'), 'contextActions')).toBe(false);
  });

  it('shows a bulb at a problem something can be done at, where the file’s edited', async () => {
    const problem: Problem = {
      from: caret,
      to: { line: 2, column: 4 },
      severity: 'error',
      message: 'No size.',
    };
    const asks = reading();
    const root = mount(viewer, asks, vi.fn(), [problem]);
    const bulb = () => root.querySelector<HTMLElement>('.cerebro-bulb');
    const line = () => lineOf(root, 'size; //');
    await expect.poll(() => root.querySelector('.cerebro-problem')).not.toBeNull();
    const left = line().getBoundingClientRect().left;
    await userEvent.click(line(), start);
    await userEvent.keyboard('{Home}');
    await expect.poll(bulb).not.toBeNull();
    // Asked before Home, on a busy machine: it isn't again, as the problem and the line are the same.
    expect(asks.hasContextActions).toHaveBeenLastCalledWith(
      expect.objectContaining({ line: caret.line }),
    );
    const [box, beside] = [bulb(), line()].map((e) => (e as HTMLElement).getBoundingClientRect());
    expect(Math.abs((box as DOMRect).top - (beside as DOMRect).top)).toBeLessThan(6);
    expect((beside as DOMRect).left).toBe(left);
    await userEvent.click(bulb() as HTMLElement);
    expect(vi.mocked(asks.contextActions).mock.lastCall?.[0]).toEqual(caret);
    // Gone with the caret elsewhere: by a key, as documentation may be under the pointer.
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(bulb).toBeNull();
    cleanup?.();
    // Nothing can be done where it's only read.
    const still = mount(viewer, asks, undefined, [problem]);
    await expect.poll(() => still.querySelector('.cerebro-problem')).not.toBeNull();
    expect(still.querySelector('.cerebro-bulbs')).toBeNull();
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
