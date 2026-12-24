import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { DiffEditor, editorHistory, historyNamesIn, UnifiedDiffEditor } from '../src/index.js';

let cleanup: (() => void) | undefined;

afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  await userEvent.cleanup();
});

describe.each([
  ['side by side', DiffEditor],
  ['unified', UnifiedDiffEditor],
] as const)('undo in a diff, %s', (_name, viewer) => {
  it('takes back what was typed, and does it again', async () => {
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 300px;';
    document.body.append(container);
    let text = 'one\nthree\n';
    const onEdit = (now: string) => {
      text = now;
    };
    const handle = render(
      () => viewer({ path: 'a.ts', original: 'one\ntwo\n', text, onEdit }),
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = (container.querySelector('.cerebro-editor-diff') as HTMLElement)
      .shadowRoot as ShadowRoot;
    const line = (of: string) =>
      [...root.querySelectorAll('.cm-line')].filter((l) => l.textContent === of).at(-1) as Element;
    await userEvent.click(line('three'));
    await userEvent.keyboard('{End}abc');
    expect(text).toBe('one\nthreeabc\n');
    const editor = () => [...root.querySelectorAll('.cm-content')].at(-1) as Element;
    const step = (action: 'undo' | 'redo') => editorHistory(editor(), action);
    const names = () => historyNamesIn(editor());
    expect(names()).toEqual({ undo: 'Typing', redo: undefined });
    expect(step('undo')).toBe(true);
    expect(names()).toEqual({ undo: undefined, redo: 'Typing' });
    await expect.poll(() => text).toBe('one\nthree\n');
    step('redo');
    await expect.poll(() => text).toBe('one\nthreeabc\n');
    // An unchanged line, one more, and none: each back in its place.
    await userEvent.click(line('one'));
    await userEvent.keyboard('{End}!{Enter}new');
    expect(text).toBe('one!\nnew\nthreeabc\n');
    while (text !== 'one\nthree\n') {
      const before = text;
      step('undo');
      await expect.poll(() => text).not.toBe(before);
    }
    await expect.poll(() => root.textContent.includes('abc')).toBe(false);
  });
});
