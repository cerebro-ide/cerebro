import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { CodeEditor, EditorDocument, type Pairs } from '../src/index.js';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
});

async function editor(text = '', path = 'a.ts') {
  const container = document.createElement('div');
  document.body.append(container);
  const pairs = signal<Pairs>({ brackets: true, quotes: true });
  const doc = new EditorDocument(text);
  const handle = render(
    () => <CodeEditor path={path} document={doc} pairs={() => pairs.get()} />,
    container,
  );
  dispose = () => {
    handle.dispose();
    container.remove();
  };
  const root = container.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
  await userEvent.click(root.querySelector('.cm-content') as HTMLElement);
  return { pairs, text: () => doc.text.get().toString() };
}

it('closes a bracket or a quote as it’s typed, and types over the closing one', async () => {
  const { text } = await editor();
  await userEvent.keyboard('f(');
  expect(text()).toBe('f()');
  await userEvent.keyboard('[['); // One `[`, as userEvent writes it.
  expect(text()).toBe('f([])');
  await userEvent.keyboard('"a"])');
  expect(text()).toBe('f(["a"])');
});

it('takes both of an empty pair with Backspace, and puts a pair around a selection', async () => {
  const { text } = await editor('abc');
  await userEvent.keyboard('{Control>}a{/Control}(');
  expect(text()).toBe('(abc)');
  await userEvent.keyboard('{Control>}{End}{/Control}{{{Backspace}');
  expect(text()).toBe('(abc)');
});

it('leaves an apostrophe within words alone', async () => {
  const { text } = await editor('', 'a.md');
  await userEvent.keyboard("don't");
  expect(text()).toBe("don't");
});

it('closes only what the settings say, as they change', async () => {
  const { pairs, text } = await editor();
  pairs.set({ brackets: false, quotes: true });
  await userEvent.keyboard("('");
  expect(text()).toBe("(''");
  await userEvent.keyboard('{Control>}a{/Control}{Backspace}');
  pairs.set({ brackets: true, quotes: false });
  await userEvent.keyboard("('");
  expect(text()).toBe("(')");
  await userEvent.keyboard('{Control>}a{/Control}{Backspace}');
  pairs.set({ brackets: false, quotes: false });
  await userEvent.keyboard("('");
  expect(text()).toBe("('");
});
