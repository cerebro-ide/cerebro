import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { EditorDocument, type Documentation } from '@cerebro-ide/ui-editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DocumentationWindow,
  REST_DELAY,
  type DocumentationWindowProps,
} from '../src/documentation-window.js';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function mount(props: Omit<DocumentationWindowProps, 'link'>) {
  const container = document.createElement('div');
  document.body.append(container);
  const handle = render(() => <DocumentationWindow {...props} link={() => undefined} />, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return () =>
    container.querySelector('.cerebro-documentation')?.shadowRoot?.textContent ??
    container.textContent;
}

describe('the Documentation tool window', () => {
  it('shows the symbol’s at the caret, following it once it rests', async () => {
    const file = signal<string | undefined>(undefined);
    const caret = signal<{ line: number; column: number } | undefined>(undefined);
    const documentation = vi.fn(({ line }: { line: number }) =>
      Promise.resolve(line === 9 ? null : { text: `Line ${String(line)}.` }),
    );
    const said = mount({
      file: () => file.get(),
      caret: () => caret.get(),
      document: (path) =>
        Promise.resolve(path === '/gone.ts' ? { error: 'Gone' } : new EditorDocument('text')),
      documentation,
    });
    expect(said()).toBe('No documentation to show');
    file.set('/a.ts');
    caret.set({ line: 1, column: 2 });
    await expect.poll(said).toBe('Line 1.');
    expect(documentation).toHaveBeenLastCalledWith({
      path: '/a.ts',
      text: 'text',
      line: 1,
      column: 2,
    });
    // Passing over a line asks nothing about it.
    const asked = documentation.mock.calls.length;
    caret.set({ line: 2, column: 0 });
    await wait(20);
    caret.set({ line: 3, column: 0 });
    await expect.poll(said).toBe('Line 3.');
    expect(documentation).toHaveBeenCalledTimes(asked + 1);
    // Nothing there, a file that can't be read, or no file: what it showed stays.
    caret.set({ line: 9, column: 0 });
    await expect.poll(() => documentation.mock.calls.length).toBe(asked + 2);
    await wait(20);
    expect(said()).toBe('Line 3.');
    file.set('/gone.ts');
    await wait(REST_DELAY + 50);
    file.set(undefined);
    await wait(REST_DELAY + 50);
    expect(documentation).toHaveBeenCalledTimes(asked + 2);
    expect(said()).toBe('Line 3.');
  });

  it('leaves out an answer that comes once the caret is elsewhere', async () => {
    const caret = signal({ line: 1, column: 0 });
    const answers: ((found: Documentation) => void)[] = [];
    const said = mount({
      file: () => '/a.ts',
      caret: () => caret.get(),
      document: () => Promise.resolve(new EditorDocument('')),
      documentation: () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    });
    await expect.poll(() => answers.length).toBe(1);
    caret.set({ line: 2, column: 0 });
    await expect.poll(() => answers.length).toBe(2);
    answers[0]?.({ text: 'First.' });
    await wait(20);
    expect(said()).toBe('No documentation to show');
    answers[1]?.({ text: 'Second.' });
    await expect.poll(said).toBe('Second.');
  });
});
