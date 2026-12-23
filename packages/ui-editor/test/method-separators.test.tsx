import '@cerebro-ide/theme/themes.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { expect, it } from 'vitest';
import { CodeEditor, EditorDocument, type FileScope } from '../src/index.js';

const LINES = [
  'function first() {}',
  'const x = 1;',
  '/** Doc. */',
  '@decorated',
  'function second() {',
  '  function inner() {}',
  '}',
  'class C {',
  '  method() {}',
  '}',
];
const scope = (
  name: string,
  kind: string,
  from: number,
  to: number,
  children: FileScope[] = [],
): FileScope => ({
  name,
  kind,
  from: { line: from, column: 0 },
  to: { line: to, column: LINES[to]?.length ?? 0 },
  at: { line: from, column: 0 },
  children,
});

it('draws a line over each function and method, its comments too, but the file’s first and those within', async () => {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 400px; height: 400px;';
  document.body.append(container);
  const shown = signal(false);
  const doc = new EditorDocument(LINES.join('\n'));
  const scopes = [
    scope('first', 'function', 0, 0),
    scope('x', 'constant', 1, 1),
    scope('second', 'function', 4, 6, [scope('inner', 'function', 5, 5)]),
    scope('C', 'class', 7, 9, [scope('method', 'method', 8, 8)]),
  ];
  const handle = render(
    () => (
      <CodeEditor
        path="a.ts"
        document={doc}
        scopes={() => Promise.resolve(scopes)}
        methodSeparators={() => shown.get()}
      />
    ),
    container,
  );
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  /** The lines the separators are at the top of, from 1. */
  const over = () => {
    const lines = [...root.querySelectorAll('.cm-line')].map((l) => l.getBoundingClientRect().top);
    return [...root.querySelectorAll('.cerebro-methodSeparator')].map(
      (s) => lines.findIndex((top) => Math.abs(top - s.getBoundingClientRect().top) < 1) + 1,
    );
  };
  expect(over()).toEqual([]);
  shown.set(true);
  await expect.poll(over).toEqual([3, 9]);
  // They follow the text.
  doc.replace(`\n${LINES.join('\n')}`);
  await expect.poll(() => over().at(-1)).toBe(10);
  shown.set(false);
  await expect.poll(over).toEqual([]);
  handle.dispose();
  container.remove();
});
