import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  DiffEditor,
  EditorDocument,
  UnifiedDiffEditor,
  type LineCoverage,
} from '../src/index.js';

let cleanup: (() => void) | undefined;
afterEach(async () => {
  cleanup?.();
  await userEvent.cleanup();
});

/** The editor of a text, and what each line with a mark says, by the line's text. */
function mount(text: string, coverage: () => LineCoverage | undefined) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; inset: 0;';
  document.body.append(container);
  const handle = render(
    () => <CodeEditor path="a.txt" document={new EditorDocument(text)} coverage={coverage} />,
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = container.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
  const tops = (selector: string) =>
    [...root.querySelectorAll<HTMLElement>(selector)].map(
      (element) => [Math.round(element.getBoundingClientRect().top), element] as const,
    );
  const marks = () => {
    const lines = new Map(tops('.cm-line').map(([top, line]) => [top, line.textContent]));
    return tops('.cerebro-coverage__line')
      .filter(([, bar]) => bar.getBoundingClientRect().height > 0)
      .map(([top, bar]) => [lines.get(top), bar.title.slice(0, 9), bar.offsetHeight > 10]);
  };
  return { root, marks };
}

const COVERAGE = { covered: [0, 4], partial: [1], missed: [3] };
const RAN = 'one\ntwo\n\nfour\nfive';

describe('the lines a run ran', () => {
  it('are marked as they are, move with edits, and lose their mark once edited', async () => {
    const coverage = signal<LineCoverage | undefined>(undefined);
    const { root, marks } = mount(RAN, () => coverage.get());
    expect(root.querySelector('.cerebro-coverage')).toBeNull();
    coverage.set({ ...COVERAGE, text: RAN.replaceAll('\n', '\r\n') });
    const all = [
      ['one', 'Covered b', true],
      ['two', 'Covered, ', true],
      ['four', 'Not cover', true],
      ['five', 'Covered b', true],
    ];
    await expect.poll(marks).toEqual(all);
    const content = root.querySelector('.cm-content') as HTMLElement;
    content.focus();
    await userEvent.keyboard('{Control>}{Home}{/Control}{Enter}');
    await expect.poll(marks).toEqual(all);
    await userEvent.keyboard('x');
    await expect.poll(marks).toEqual(all.slice(1));
    // Lines joined have one mark at most, and none where that's another text.
    await userEvent.keyboard('{End}{Delete}');
    await expect.poll(marks).toEqual(all.slice(2));
    coverage.set(undefined);
    await expect.poll(() => root.querySelector('.cerebro-coverage')).toBeNull();
  });

  it('are those still as they ran, in a text that isn’t the one that did', async () => {
    const { marks } = mount('zero\none\nTWO\n\nfour\n', () => ({ ...COVERAGE, text: RAN }));
    await expect.poll(marks).toEqual([
      ['one', 'Covered b', true],
      ['four', 'Not cover', true],
    ]);
  });

  it.each([
    ['a diff', DiffEditor],
    ['a unified diff', UnifiedDiffEditor],
  ] as const)('are marked in %s, on the file’s side, as it’s edited too', async (_, Diff) => {
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; inset: 0;';
    document.body.append(container);
    const swapped = signal(false);
    const handle = render(
      () => () => {
        const [original, text] = ['one\nold\nfour', 'one\ntwo\n\nfour\nnew'];
        return (
          <Diff
            path="a.txt"
            {...(swapped.get()
              ? { original: text, text: original, fileSide: 'a' as const }
              : { original, text, onEdit: () => undefined })}
            coverage={() => ({ ...COVERAGE, text: RAN })}
          />
        );
      },
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = () => container.querySelector('.cerebro-editor-diff')?.shadowRoot as ShadowRoot;
    const marked = () => {
      const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
      const lines = [...root().querySelectorAll('.cm-line')];
      return [...root().querySelectorAll<HTMLElement>('.cerebro-coverage__line')]
        .filter((bar) => bar.offsetHeight > 0)
        .map((bar) => [
          bar.title.slice(0, 9),
          lines.filter((line) => top(line) === top(bar)).map((line) => line.textContent),
        ]);
    };
    const on = (title: string, text: string): unknown => [
      title,
      expect.arrayContaining([text]) as unknown,
    ];
    const all = [on('Covered b', 'one'), on('Covered, ', 'two'), on('Not cover', 'four')];
    await expect.poll(marked).toEqual(all);
    const two = [...root().querySelectorAll('.cm-line')].find((line) => line.textContent === 'two');
    await userEvent.click(two as Element);
    await userEvent.keyboard('x');
    await expect.poll(marked).toEqual([all[0], all[2]]);
    swapped.set(true);
    await expect.poll(marked).toEqual(all);
  });

  it('are marked once where two of the same become one', async () => {
    const { root, marks } = mount('}\n}\n', () => ({
      text: '}\n}\n',
      covered: [0, 1],
      partial: [],
      missed: [],
    }));
    await expect.poll(marks).toHaveLength(2);
    (root.querySelector('.cm-content') as HTMLElement).focus();
    await userEvent.keyboard('{Control>}{Home}{/Control}{Shift>}{ArrowDown}{/Shift}{Delete}');
    await expect.poll(marks).toHaveLength(1);
  });
});
