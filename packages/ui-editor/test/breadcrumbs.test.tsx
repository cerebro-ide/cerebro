import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { Text } from '@codemirror/state';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  EditorDocument,
  type BreadcrumbsPlace,
  type CodeEditorProps,
  type FileScope,
} from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const TEXT = 'class Shape {\n  area() {\n    return 1;\n  }\n}\n\nother();\n';
const SCOPES: FileScope[] = [
  {
    name: 'Shape',
    from: { line: 0, column: 0 },
    to: { line: 4, column: 1 },
    at: { line: 0, column: 6 },
    children: [
      {
        name: 'area',
        from: { line: 1, column: 2 },
        to: { line: 3, column: 3 },
        at: { line: 1, column: 2 },
        children: [],
      },
    ],
  },
];

function mount(props: Partial<CodeEditorProps> = {}) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 300px; height: 300px;';
  document.body.append(container);
  const handle = render(
    () => (
      <CodeEditor
        path="a.ts"
        document={new EditorDocument(TEXT)}
        scopes={() => Promise.resolve(SCOPES)}
        breadcrumbs={() => 'bottom'}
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
  const bar = () => root.querySelector<HTMLElement>('.cerebro-breadcrumbs');
  const crumbs = () => [...root.querySelectorAll<HTMLElement>('.cerebro-breadcrumbs__crumb')];
  const names = () => crumbs().map((crumb) => crumb.textContent);
  return { root, bar, crumbs, names };
}

describe('breadcrumbs', () => {
  it('are the symbols the caret is in, from the outermost, each saying its first line', async () => {
    const { root, bar, crumbs, names } = mount();
    await expect.poll(names).toEqual(['Shape']);
    await userEvent.click(root.querySelectorAll('.cm-line')[2] as Element);
    expect(names()).toEqual(['Shape', 'area']);
    expect(crumbs().map((crumb) => crumb.title)).toEqual(['class Shape {', 'area() {']);
    // Kept, empty, where the caret is in none.
    await userEvent.click(root.querySelectorAll('.cm-line')[6] as Element);
    expect(names()).toEqual([]);
    expect((bar()?.parentElement as HTMLElement).offsetHeight).toBe(25);
  });

  it('go to a symbol on a click, a place left for Back, the text focused', async () => {
    const onLeave = vi.fn();
    const onCaret = vi.fn();
    const { root, crumbs, names } = mount({ onLeave, onCaret });
    await expect.poll(names).toEqual(['Shape']);
    await userEvent.click(root.querySelectorAll('.cm-line')[2] as Element);
    onLeave.mockClear();
    await userEvent.click(crumbs()[0] as Element);
    expect(onCaret).toHaveBeenLastCalledWith({ line: 0, column: 6 }, undefined);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['Shape']);
    expect(root.activeElement?.classList.contains('cm-content')).toBe(true);
  });

  it('highlight a symbol’s text while the pointer is on it', async () => {
    const doc = new EditorDocument(TEXT);
    const { root, crumbs, names } = mount({ document: doc });
    await expect.poll(names).toEqual(['Shape']);
    const lines = root.querySelectorAll('.cm-line');
    await userEvent.click(lines[2] as Element);
    /** The lines behind which it shows, by number. */
    const highlighted = () => {
      const marks = [...root.querySelectorAll('.cerebro-pointed')].map((mark) =>
        mark.getBoundingClientRect(),
      );
      return [...root.querySelectorAll('.cm-line')].flatMap((line, i) => {
        const { top, height } = line.getBoundingClientRect();
        const middle = top + height / 2;
        return marks.some((mark) => mark.top < middle && middle < mark.bottom) ? [i + 1] : [];
      });
    };
    expect(highlighted()).toEqual([]);
    await userEvent.hover(crumbs()[1] as Element);
    await expect.poll(highlighted).toEqual([2, 3, 4]);
    // Over the caret's line's background, under the selection.
    const depth = (layer: string) =>
      Number(getComputedStyle(root.querySelector(layer) as Element).zIndex);
    expect(depth('.cerebro-pointedLayer')).toBeGreaterThan(depth('.cerebro-activeLineLayer'));
    expect(depth('.cerebro-pointedLayer')).toBeLessThan(depth('.cm-selectionLayer'));
    await userEvent.hover(crumbs()[0] as Element);
    await expect.poll(highlighted).toEqual([1, 2, 3, 4, 5]);
    await userEvent.hover(lines[6] as Element);
    await expect.poll(highlighted).toEqual([]);
    // Gone once the text changes, or the caret moves, as a click there moves it.
    await userEvent.hover(crumbs()[0] as Element);
    await expect.poll(() => highlighted().length).toBe(5);
    doc.text.set(Text.of(`${TEXT}more();`.split('\n')));
    await expect.poll(highlighted).toEqual([]);
    await userEvent.hover(crumbs()[1] as Element);
    await expect.poll(highlighted).toEqual([2, 3, 4]);
    await userEvent.click(crumbs()[1] as Element);
    await expect.poll(highlighted).toEqual([]);
  });

  it('go above the text or below it as asked, or nowhere', async () => {
    const place = signal<BreadcrumbsPlace | undefined>('top');
    const { bar, names } = mount({ breadcrumbs: () => place.get() });
    await expect.poll(names).toEqual(['Shape']);
    expect(bar()?.closest('.cm-panels-top')).not.toBeNull();
    place.set('bottom');
    expect(bar()?.closest('.cm-panels-bottom')).not.toBeNull();
    expect(names()).toEqual(['Shape']);
    place.set(undefined);
    expect(bar()).toBeNull();
  });

  it('take no room in a file without symbols', async () => {
    const place = signal<BreadcrumbsPlace>('top');
    const { root } = mount({
      scopes: () => Promise.resolve(null),
      breadcrumbs: () => place.get(),
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Nor a line of the panels'.
    const height = (panels: string) => (root.querySelector(panels) as HTMLElement).offsetHeight;
    expect(height('.cm-panels-top')).toBe(0);
    place.set('bottom');
    expect(height('.cm-panels-bottom')).toBe(0);
  });
});
