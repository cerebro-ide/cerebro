import { render } from '@cerebro-ide/jsx';
import { afterEach, expect, it } from 'vitest';
import {
  CodeEditor,
  DiffEditor,
  EditorDocument,
  MergeEditor,
  UnifiedDiffEditor,
} from '../src/index.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** How many rules the style sheets of the editors a view makes have in all. */
function rulesWith(view: () => Node): number {
  const container = document.createElement('div');
  document.body.append(container);
  const handle = render(view, container);
  cleanups.push(() => {
    handle.dispose();
    container.remove();
  });
  const roots = [...container.querySelectorAll('*')].flatMap((one) => one.shadowRoot ?? []);
  expect(roots.length).toBeGreaterThan(0);
  const sheets = new Set(roots.flatMap((root) => [...root.adoptedStyleSheets]));
  // The one CodeMirror gives every editor is the largest.
  return Math.max(...[...sheets].map((sheet) => sheet.cssRules.length));
}

it.each<[string, () => Node]>([
  ['an editor', () => <CodeEditor path="/a.ts" document={new EditorDocument('a')} />],
  ['a diff', () => <DiffEditor path="/a.ts" original="a" text="b" />],
  ['a unified diff', () => <UnifiedDiffEditor path="/a.ts" original="a" text="b" />],
  ['a merge', () => <MergeEditor path="/a.ts" base="a" yours="b" theirs="c" />],
])('%s after the first adds no rules to the style sheet every editor shares', (_, view) => {
  const first = rulesWith(view);
  expect(rulesWith(view)).toBe(first);
});
