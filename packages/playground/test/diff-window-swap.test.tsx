import { beforeAll, expect, it } from 'vitest';
import type { DiffSpec } from '../src/bridge.js';

// A diff window of two files (diff-window.test has a range's). Made once, as it's imported.

const asked: unknown[] = [];
const tabs: unknown[] = [];
const texts: Record<string, string> = { '/r/w/a.ts': 'first\n', '/r/w/b.ts': 'second\n' };
let told: (path: string, text: string | null) => void = () => undefined;
const SPEC: DiffSpec = {
  project: '/r',
  env: '/r/w',
  path: 'b.ts',
  range: { from: 'file:/r/w/a.ts' },
};

beforeAll(async () => {
  window.cerebro = {
    spelling: { misspelled: () => ['speling'], suggestions: () => [] },
    app: true,
    platform: 'linux',
    window: { setColours: () => undefined, setToolbarHeight: () => undefined },
    host: {
      request: (_project: string, method: string, params: { file: string; from?: string }) => {
        if (method !== 'git.diff') return Promise.resolve(method === 'sessions.list' ? [] : null);
        asked.push([params.file, params.from]);
        return Promise.resolve({
          original: texts[(params.from as string).slice('file:'.length)],
          text: texts[`/r/w/${params.file}`],
        });
      },
    },
    diff: {
      toTab: (spec: unknown) => {
        tabs.push(spec);
        return Promise.resolve();
      },
      document: (file: string) => {
        queueMicrotask(() => {
          told(file, texts[file] as string);
        });
        return Promise.resolve();
      },
      onDocument: (listener: typeof told) => {
        told = listener;
        return () => undefined;
      },
      onMove: () => () => undefined,
    },
  } as unknown as NonNullable<Window['cerebro']>;
  location.hash = `#diff=${encodeURIComponent(JSON.stringify(SPEC))}`;
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  await import('../src/diff-window.js');
});

const lines = () => {
  const root = document.querySelector('.cerebro-editor-diff')?.shadowRoot;
  return ['a', 'b'].map((side) => root?.querySelector(`.cm-diff-${side} .cm-line`)?.textContent);
};

it('shows two files the other way round with Swap Sides, and back', async () => {
  await expect.poll(lines).toEqual(['first', 'second']);
  expect(document.title).toBe('a.ts vs b.ts');
  const swap = () => document.querySelector('[data-command="diff.swapSides"]') as HTMLElement;
  swap().click();
  await expect.poll(lines).toEqual(['second', 'first']);
  expect(document.title).toBe('b.ts vs a.ts');
  expect(asked.at(-1)).toEqual(['a.ts', 'file:/r/w/b.ts']);
  // As it is, moved to a tab.
  (
    document.querySelector('.playground-diff__toolbar [aria-label="Settings"]') as HTMLElement
  ).click();
  const move = [...document.querySelectorAll<HTMLElement>('.cerebro-menu-item')].find((item) =>
    item.textContent.includes('Show Diff in Editor Tab'),
  );
  move?.click();
  await expect
    .poll(() => tabs)
    .toEqual([{ project: '/r', env: '/r/w', path: 'a.ts', range: { from: 'file:/r/w/b.ts' } }]);
  swap().click();
  await expect.poll(lines).toEqual(['first', 'second']);
});
