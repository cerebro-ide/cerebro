import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  ANNOTATIONS_AFTER,
  DiffEditor,
  UnifiedDiffEditor,
  type AskAnnotation,
  type DiffEditorProps,
  type DiffSide,
  type TextAnnotation,
} from '../src/index.js';
import { annotatedLines } from '../src/unified.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const SIDES = { path: 'a.ts', original: 'same\nold\nlast', text: 'same\nnew\nlast' };

function mount(props: Partial<DiffEditorProps>, unified = false) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 300px;';
  document.body.append(container);
  const handle = render(
    () =>
      unified ? <UnifiedDiffEditor {...SIDES} {...props} /> : <DiffEditor {...SIDES} {...props} />,
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return (container.querySelector('.cerebro-editor-diff') as HTMLElement).shadowRoot as ShadowRoot;
}

/** Annotations that say whose line each is: its side and its number. */
const by = (side: DiffSide, overrides: Partial<TextAnnotation> = {}): TextAnnotation => ({
  lines: ['0', '1', '2'].map((line) => ({ texts: [`${side}${line}`] })),
  tooltip: (line) => `${side} line ${String(line)}`,
  menu: () => undefined,
  click: () => undefined,
  ...overrides,
});

const drawn = (root: ShadowRoot, within = '') =>
  [...root.querySelectorAll(`${within} .cerebro-annotation`)]
    .filter((a) => a.closest<HTMLElement>('.cm-gutterElement')?.style.visibility !== 'hidden')
    .map((a) => a.textContent);

/** A right-click on a line's number. */
const press = (root: ShadowRoot, within: string, line: number) => {
  const numbers = [
    ...root.querySelectorAll<HTMLElement>(`${within} .cm-lineNumbers .cm-gutterElement`),
  ].filter((e) => e.style.visibility !== 'hidden');
  const element = numbers[line] as HTMLElement;
  const { left, top } = element.getBoundingClientRect();
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: left + 2,
    clientY: top + 4,
  });
  element.dispatchEvent(event);
  return event;
};

describe('annotations in a diff', () => {
  it('show on the side annotated, asked of its text, until they’re closed', async () => {
    const annotated = signal<DiffSide | undefined>(undefined);
    const ask = vi.fn<AskAnnotation>(() => Promise.resolve(by('a')));
    const root = mount({
      annotate: (side) => (annotated.get() === side ? ask : undefined),
    });
    expect(root.querySelector('.cerebro-annotations')).toBeNull();
    annotated.set('a');
    await expect.poll(() => drawn(root, '.cm-diff-a')).toEqual(['a0', 'a1', 'a2']);
    expect(ask).toHaveBeenCalledExactlyOnceWith('same\nold\nlast');
    expect(root.querySelector('.cm-diff-b .cerebro-annotations')).toBeNull();
    annotated.set('b');
    await expect.poll(() => drawn(root, '.cm-diff-b')).toHaveLength(3);
    expect(root.querySelector('.cm-diff-a .cerebro-annotations')).toBeNull();
  });

  it('leave their own menu to a right-click on one, the gutter’s to one beside', async () => {
    const menu = vi.fn();
    const onGutterMenu = vi.fn();
    const root = mount({
      annotate: (side) => (side === 'b' ? () => Promise.resolve(by('b', { menu })) : undefined),
      onGutterMenu,
    });
    await expect.poll(() => drawn(root)).toHaveLength(3);
    press(root, '.cm-diff-a', 1);
    expect(onGutterMenu).toHaveBeenLastCalledWith('a', expect.any(MouseEvent));
    press(root, '.cm-diff-b', 1);
    expect(onGutterMenu).toHaveBeenLastCalledWith('b', expect.any(MouseEvent));
    root
      .querySelectorAll('.cm-diff-b .cerebro-annotation')[1]
      ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    root
      .querySelector('.cm-diff-b .cm-line')
      ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(menu).toHaveBeenCalledOnce();
    expect(onGutterMenu).toHaveBeenCalledTimes(2);
  });

  it('show in the unified viewer on their side’s lines, both sides’ at once', async () => {
    const annotated = signal<readonly DiffSide[]>(['b']);
    const asks = {
      a: vi.fn<AskAnnotation>(() => Promise.resolve(by('a'))),
      b: vi.fn<AskAnnotation>(() => Promise.resolve(by('b'))),
    };
    const onGutterMenu = vi.fn();
    const root = mount(
      {
        annotate: (side) => (annotated.get().includes(side) ? asks[side] : undefined),
        onGutterMenu,
      },
      true,
    );
    // same, old (the left's), new, last.
    await expect.poll(() => drawn(root)).toEqual(['b0', 'b1', 'b2']);
    expect(asks.b).toHaveBeenLastCalledWith('same\nnew\nlast');
    annotated.set(['a', 'b']);
    await expect.poll(() => drawn(root)).toEqual(['b0', 'a1', 'b1', 'b2']);
    expect(asks.a).toHaveBeenLastCalledWith('same\nold\nlast');
    annotated.set([]);
    await expect.poll(() => root.querySelector('.cerebro-annotations')).toBeNull();
    // The gutter made again, its rows as high as the lines once CodeMirror has measured them.
    const last = (selector: string) =>
      [...root.querySelectorAll(selector)].at(-1)?.getBoundingClientRect().top;
    await expect.poll(() => last('.cm-diff-numbers-b .cm-gutterElement')).toBe(last('.cm-line'));
    // Beside a removed line, the left's menu; beside another, the right's.
    for (const [line, side] of [
      [1, 'a'],
      [2, 'b'],
    ] as const) {
      press(root, '.cm-gutters', line);
      expect(onGutterMenu).toHaveBeenLastCalledWith(side, expect.any(MouseEvent));
    }
    // Nobody asked to be told: nothing.
    cleanup?.();
    expect(press(mount({}, true), '.cm-gutters', 1).defaultPrevented).toBe(false);
    cleanup?.();
    expect(press(mount({}), '.cm-diff-a', 1).defaultPrevented).toBe(false);
  });

  it('are asked for again in the unified viewer once an edit settles', async () => {
    const ask = vi.fn<AskAnnotation>(() => Promise.resolve(by('b')));
    const root = mount({ annotate: (s) => (s === 'b' ? ask : undefined), onEdit: vi.fn() }, true);
    await expect.poll(() => drawn(root)).toHaveLength(3);
    await userEvent.click(root.querySelectorAll('.cm-line')[2] as HTMLElement);
    await userEvent.keyboard('x');
    await vi.waitFor(
      () => {
        expect(ask).toHaveBeenLastCalledWith(expect.stringContaining('x'));
      },
      { timeout: ANNOTATIONS_AFTER * 4 },
    );
  });
});

describe('the sides’ annotations among a unified text’s lines', () => {
  const lines = [
    { a: 0, b: 0 },
    { a: 1, b: undefined },
    { a: undefined, b: 1 },
  ];
  const texts = (annotation: TextAnnotation | undefined) =>
    annotation?.lines.map((line) => line?.texts[0]);

  it('ask the side a line is of, by its number there', async () => {
    const said: string[] = [];
    const side = (s: DiffSide) =>
      by(s, {
        menu: (line) => said.push(`menu ${s}${String(line)}`),
        click: (line) => said.push(`click ${s}${String(line)}`),
        hover: (line) => {
          said.push(`hover ${s}${String(line)}`);
          return Promise.resolve(undefined);
        },
      });
    const both = annotatedLines({ lines }, { a: side('a'), b: side('b') });
    expect(texts(both)).toEqual(['b0', 'a1', 'b1']);
    expect(both.tooltip(1)).toBe('a line 1');
    both.menu(2, new MouseEvent('contextmenu'));
    both.click(0);
    await both.hover?.(1);
    expect(said).toEqual(['menu b1', 'click b0', 'hover a1']);
    // The left's alone: on the unchanged lines too.
    const left = annotatedLines({ lines }, { a: by('a') });
    expect(texts(left)).toEqual(['a0', 'a1', undefined]);
    expect(await left.hover?.(0)).toBeUndefined();
    expect(left.later).toBeUndefined();
  });

  it('are what’s known better of either later, the rest as it was', async () => {
    const better = by('b', { lines: [{ texts: ['better'] }, null] });
    const later = (first: TextAnnotation | undefined) => by('b', { later: Promise.resolve(first) });
    const a = by('a');
    expect(texts(await annotatedLines({ lines }, { a, b: later(better) }).later)).toEqual([
      'better',
      'a1',
      undefined,
    ]);
    expect(texts(await annotatedLines({ lines }, { a, b: later(undefined) }).later)).toEqual([
      'b0',
      'a1',
      'b1',
    ]);
    const older = by('a', { later: Promise.resolve(by('a', { lines: [] })) });
    expect(texts(await annotatedLines({ lines }, { a: older }).later)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
