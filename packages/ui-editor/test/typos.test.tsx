import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  CodeEditor,
  DiffEditor,
  EditorDocument,
  typoAt,
  UnifiedDiffEditor,
  type Misspelled,
  type Problem,
} from '../src/index.js';

/** A dictionary that knows no word with `zz`, and what it was asked. */
const asked: string[] = [];
const zz: Misspelled = (words) => {
  asked.push(...words);
  return new Set(words.filter((word) => word.toLowerCase().includes('zz')));
};

let cleanup: (() => void) | undefined;
afterEach(async () => {
  cleanup?.();
  cleanup = undefined;
  asked.length = 0;
  await userEvent.cleanup();
});

/** `problems` shows the counts in the corner too, with no language server's. */
function mount(
  path: string,
  text: string,
  typos: () => Misspelled | undefined = () => zz,
  problems?: () => Promise<null>,
) {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 500px;';
  document.documentElement.dataset['cerebroTheme'] = 'dark';
  document.body.append(container);
  const doc = new EditorDocument(text);
  const handle = render(
    () => (
      <CodeEditor path={path} document={doc} typos={typos} {...(problems ? { problems } : {})} />
    ),
    container,
  );
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const marked = () => [...root.querySelectorAll('.cerebro-typo')].map((e) => e.textContent);
  return { root, marked, doc };
}

describe('typos', () => {
  it('are in comments, strings of several words, and names where they’re declared', async () => {
    const { marked } = mount(
      'a.tsx',
      [
        '// A fuzzle, (gizzmo) the wuzz’s and “buzzle”; ends-withzz.',
        '/** @param {string} wizzle its `codezz` is a/pathzz, x.dotzz and callzz() */',
        `const wizzle = 'keyzz', other = 'two worzz here';`,
        'function runGizzmo(BIGZZ: Typezz) { return usezz + `tpl worzz ${wizzle}`; }',
        'const p = <p className="btnzz">Textzz here</p>;',
      ].join('\n'),
    );
    await expect
      .poll(marked)
      .toEqual([
        ...['fuzzle', 'gizzmo', 'wuzz', 'buzzle', 'withzz'],
        ...['wizzle', 'worzz', 'Gizzmo', 'worzz', 'Textzz'],
      ]);
    // Words of three letters, in capitals, or of the file's own names in a comment aren't.
    expect(asked).not.toContain('The');
    expect(asked).not.toContain('BIGZZ');
    expect(asked).not.toContain('its');
  });

  it('are in Markdown’s text, not its code, addresses or HTML', async () => {
    const { marked } = mount(
      'a.md',
      [
        '# Titlezz *emzz*',
        '',
        "Doesn't fizz's `codezz` [linkzz](http://zz.dev/azz) <b class='bzz'>boldzz</b> v2zz.",
        '',
        '```js',
        'const inzz = 1; // commentzz',
        '```',
        '',
        '| Headzz | b |',
        '|--|--|',
        '| Cellzz | d |',
      ].join('\n'),
    );
    await expect
      .poll(marked)
      .toEqual(['Titlezz', 'emzz', 'fizz', 'linkzz', 'boldzz', 'Headzz', 'Cellzz']);
    // Whole, for the dictionary to know it.
    expect(asked).toContain("Doesn't");
  });

  it('are none in a language that isn’t known, nor without a dictionary, and follow it', async () => {
    const given = signal<Misspelled | undefined>(undefined);
    const { marked, doc } = mount('a.ts', '// fuzzle\n', () => given.get());
    expect(marked()).toEqual([]);
    given.set(zz);
    await expect.poll(marked).toEqual(['fuzzle']);
    doc.edit([{ from: 3, to: 9, insert: 'right wuzzle' }]);
    await expect.poll(marked).toEqual(['wuzzle']);
    given.set((words) => zz(words));
    await expect.poll(marked).toEqual(['wuzzle']);
    given.set(() => new Set());
    await expect.poll(marked).toEqual([]);
    cleanup?.();
    expect(mount('a.unknown', '# fuzzle').marked()).toEqual([]);
  });

  it('say what they are, with the pointer over one', async () => {
    const { root, marked } = mount('a.ts', '// some fuzzle here\n');
    await expect.poll(marked).toEqual(['fuzzle']);
    const said = () => root.querySelector('.cerebro-problemTooltip')?.textContent;
    await userEvent.hover(root.querySelector('.cerebro-typo') as HTMLElement);
    await expect.poll(said).toBe("Typo: In word 'fuzzle'");
    const line = root.querySelector('.cm-line') as HTMLElement;
    await userEvent.hover(line, { position: { x: 12, y: 8 } });
    await expect.poll(said).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(said()).toBeUndefined();
  });

  it('are found at a place, for what can be done about one', () => {
    const text = 'let a;\n// a fuzzle here\n';
    const at = (pos: number, path = 'a.ts') => typoAt(path, text, pos, zz);
    expect(at(12)).toEqual({ word: 'fuzzle', from: 12, to: 18 });
    expect(at(18)).toEqual({ word: 'fuzzle', from: 12, to: 18 });
    // In a name, with the name whole: another word for it renames that.
    expect(typoAt('a.ts', 'const myFuzzle = 1;', 10, zz)).toEqual({
      word: 'Fuzzle',
      from: 8,
      to: 14,
      name: { text: 'myFuzzle', from: 6 },
    });
    expect([at(20), at(3), at(12, 'a.unknown')]).toEqual([undefined, undefined, undefined]);
  });

  it('are counted over the whole file, gone to by F2, and have the bulb', async () => {
    const lines = Array.from({ length: 450 }, (_, i) => `let a${String(i)};`);
    lines[2] = '// fuzzle';
    lines[440] = '// wuzzle';
    const container = document.createElement('div');
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 500px;';
    document.body.append(container);
    const doc = new EditorDocument(lines.join('\n'));
    const dictionary = signal<Misspelled | undefined>(zz);
    const problems = signal<Problem[]>([]);
    const shown = vi.fn();
    const has = vi.fn(() => Promise.resolve(true));
    const handle = render(
      () => (
        <CodeEditor
          path="a.ts"
          document={doc}
          typos={() => dictionary.get()}
          problems={() => Promise.resolve(problems.get())}
          onShowProblems={shown}
          marks={() => Promise.resolve([])}
          hasContextActions={has}
          onContextActions={vi.fn()}
        />
      ),
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = container.querySelector('.cerebro-editor-code')?.shadowRoot as ShadowRoot;
    const count = () => root.querySelector<HTMLElement>('.cerebro-problems__count');
    await expect.poll(() => count()?.title).toBe('2 typos');
    await userEvent.click(count() as HTMLElement);
    expect(shown).not.toHaveBeenCalled();
    const line = () => root.querySelector('.cm-activeLine')?.textContent;
    await userEvent.click(root.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{F2}');
    await expect.poll(line).toBe('// fuzzle');
    await expect.poll(() => root.querySelector('.cerebro-bulb')).not.toBeNull();
    expect(root.querySelector('.cerebro-bulb--error')).toBeNull();
    expect(has).toHaveBeenCalledWith({ line: 2, column: 3 });
    await userEvent.keyboard('{F2}');
    await expect.poll(line).toBe('// wuzzle');
    // Edited, it's gone; one before another moves it along.
    await userEvent.keyboard('{Control>}{Delete}{/Control}');
    await expect.poll(() => count()?.title).toBe('1 typo');
    doc.edit([{ from: 0, to: 0, insert: '// new\n' }]);
    await userEvent.keyboard('{F2}');
    await expect.poll(line).toBe('// fuzzle');
    await userEvent.keyboard('{Home}{Shift>}{End}{/Shift}{Delete}');
    await expect.poll(() => root.querySelector('.cerebro-problems__ok')).not.toBeNull();
    // Gone through again with none left: as it was.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(root.querySelector('.cerebro-problems__ok')).not.toBeNull();
    // One the code turns out to have for a name isn't one any more.
    await userEvent.keyboard('// fuzzle');
    await expect.poll(() => count()?.title).toBe('1 typo');
    doc.edit([{ from: 0, to: 0, insert: 'fuzzle();\n' }]);
    await expect.poll(() => root.querySelector('.cerebro-problems__ok')).not.toBeNull();
    doc.edit([{ from: 0, to: 'fuzzle();'.length, insert: '' }]);
    // Not looked for any more: none counted.
    await expect.poll(() => count()?.title).toBe('1 typo');
    dictionary.set(undefined);
    await expect.poll(() => root.querySelector('.cerebro-problems__ok')).not.toBeNull();
  });

  it('are counted in a file that takes long to parse, to its end', async () => {
    // About 220 kB: parsed in some 0.5 s (measured), 20 ms at a time.
    const code = Array.from({ length: 50 }, () => 'f(a, [b, { c: d }]);'.repeat(220)).join('\n');
    const none = () => Promise.resolve(null);
    const { root } = mount('a.ts', `${code}\n// fuzzle\n`, undefined, none);
    await expect
      .poll(() => root.querySelector('.cerebro-problems')?.textContent, { timeout: 30_000 })
      .toBe('1');
  }, 40_000);

  it('are counted where no language server answers, with no tick when there are none', async () => {
    const none = () => Promise.resolve(null);
    const { root, doc } = mount('a.ts', '// fuzzle\n', undefined, none);
    const corner = () => root.querySelector<HTMLElement>('.cerebro-problems');
    await expect.poll(() => corner()?.hidden).toBe(false);
    expect(corner()?.textContent).toBe('1');
    doc.edit([{ from: 0, to: '// fuzzle'.length, insert: '' }]);
    await expect.poll(() => corner()?.hidden).toBe(true);
  });

  it.each([
    ['a diff', DiffEditor],
    ['a unified diff', UnifiedDiffEditor],
  ] as const)('are marked in %s, but not in what’s gone', async (_, Diff) => {
    const wrong = signal<Misspelled | undefined>(zz);
    const container = document.createElement('div');
    document.body.append(container);
    const handle = render(
      () => (
        <Diff
          path="a.ts"
          original={'// a gozzle\n// a fuzzle\n'}
          text={'// a wuzzle\n// a fuzzle\n'}
          typos={() => wrong.get()}
        />
      ),
      container,
    );
    cleanup = () => {
      handle.dispose();
      container.remove();
    };
    const root = container.querySelector('.cerebro-editor-diff')?.shadowRoot;
    const marked = () =>
      [...(root?.querySelectorAll('.cerebro-typo') ?? [])].map((typo) => typo.textContent);
    await expect.poll(marked).toEqual(['wuzzle', 'fuzzle']);
    wrong.set(undefined);
    await expect.poll(marked).toEqual([]);
  });
});
