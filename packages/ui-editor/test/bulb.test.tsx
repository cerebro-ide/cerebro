import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { BULB_AFTER, CodeEditor, EditorDocument, type Mark, type Problem } from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const TEXT = 'missing();\nold();\nfine();\n';
const PROBLEMS: Problem[] = [
  {
    from: { line: 0, column: 0 },
    to: { line: 0, column: 7 },
    severity: 'error',
    message: 'No missing.',
  },
  {
    from: { line: 1, column: 0 },
    to: { line: 1, column: 3 },
    severity: 'warning',
    message: 'Old.',
  },
];
const MARKS: Mark[] = [{ line: 0, kind: 'implements', name: 'missing' }];

/** An editor with a problem on each of its first two lines, and what can be done as `has` says. */
function mount(has: () => Promise<boolean>) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 400px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const asked = vi.fn(has);
  const shown = vi.fn();
  const doc = new EditorDocument(TEXT);
  const handle = render(
    () => (
      <CodeEditor
        path="a.ts"
        document={doc}
        marks={() => Promise.resolve(MARKS)}
        problems={() => Promise.resolve(PROBLEMS)}
        hasContextActions={asked}
        onContextActions={shown}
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
  const bulb = () => root.querySelector<HTMLElement>('.cerebro-bulb');
  const line = (n: number) => root.querySelectorAll('.cm-line')[n] as HTMLElement;
  return { root, asked, shown, bulb, line };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Puts the caret at a line's end, or its start, with real keys. */
const keys = (text: string) => userEvent.keyboard(text);

describe('the bulb', () => {
  it('shows by the caret’s line at a problem with something to do, red at an error, and lists it on a click', async () => {
    const { root, asked, shown, bulb, line } = mount(() => Promise.resolve(true));
    await expect.poll(bulb).not.toBeNull();
    // The caret starts in the error.
    expect(asked).toHaveBeenCalledWith({ line: 0, column: 0 });
    expect(bulb()?.className).toContain('cerebro-bulb--error');
    expect(bulb()?.querySelector('.cerebro-bulb__mark')).not.toBeNull();
    expect(bulb()?.title).toBe('Show Context Actions');
    // On the caret's line, beside its marker, and the text where it was.
    await expect.poll(() => root.querySelector('.cerebro-marker')).not.toBeNull();
    const middle = (e: Element) => {
      const box = e.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    expect(Math.abs(middle(bulb() as Element) - middle(line(0)))).toBeLessThan(3);
    const marker = root.querySelector('.cerebro-marker') as Element;
    expect(bulb()?.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      marker.getBoundingClientRect().right,
    );
    // Another button's press lists nothing; a click does, where Alt+Enter would.
    await userEvent.click(bulb() as Element, { button: 'right' });
    expect(shown).not.toHaveBeenCalled();
    await userEvent.click(bulb() as Element);
    expect(shown).toHaveBeenCalledExactlyOnceWith({ line: 0, column: 0 }, expect.anything());
  });

  it('is yellow at a warning, stays while the caret is in it, and goes as it leaves', async () => {
    const { asked, bulb, line } = mount(() => Promise.resolve(true));
    await expect.poll(bulb).not.toBeNull();
    await userEvent.click(line(1), { position: { x: 4, y: 8 } });
    await expect.poll(() => bulb()?.className).toBe('cerebro-bulb');
    expect(bulb()?.querySelector('.cerebro-bulb__mark')).toBeNull();
    const times = asked.mock.calls.length;
    await keys('{ArrowRight}');
    await wait(BULB_AFTER + 100);
    expect(bulb()).not.toBeNull();
    // Not asked again of the same problem.
    expect(asked).toHaveBeenCalledTimes(times);
    await keys('{End}');
    expect(bulb()).toBeNull();
    await wait(BULB_AFTER + 100);
    expect(asked).toHaveBeenCalledTimes(times);
  });

  it('doesn’t show with nothing to do, nor once the caret has left before the answer', async () => {
    const answers: ((any: boolean) => void)[] = [];
    const { bulb, line } = mount(() => new Promise((resolve) => answers.push(resolve)));
    await expect.poll(() => answers.length).toBe(1);
    await userEvent.click(line(1), { position: { x: 4, y: 8 } });
    await expect.poll(() => answers.length).toBe(2);
    answers[0]?.(true);
    answers[1]?.(false);
    await wait(50);
    expect(bulb()).toBeNull();
  });
});
