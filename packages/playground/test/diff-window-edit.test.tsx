import { beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { diffSource } from '@cerebro-ide/ui-editor';
import type { DiffSpec } from '../src/bridge.js';
import { notesOf } from '../src/review-notes.js';
import { globalSettings, settingsFor } from '../src/settings.js';

// A diff window of a file as it is (diff-window.test has one between commits): its right side is
// its opener's document, told by the opener and edited there, as IntelliJ's diff edits the file's
// one document. Made once, as it's imported: each test goes on from where the last left it.

/** What the diff window asked of its opener: a document (null), or an edit. */
const asked: [string, string | null][] = [];
/** The file as last committed. */
let original = 'one\ntwo\n';
/** What it asked its host's language servers for the symbols of. */
const symbols: [string, unknown][] = [];
const SHAPE = {
  name: 'Shape',
  from: { line: 0, column: 0 },
  to: { line: 21, column: 0 },
  at: { line: 0, column: 0 },
  children: [],
};
let told: (path: string, text: string | null) => void = () => undefined;
const FILE = '/r/w/src/a.ts';
const AT_START = { from: { line: 0, column: 0 }, to: { line: 0, column: 0 } };
/** What its language server says at a place, none of definitions: the index's then. */
const READING = {
  'lsp.highlights': [],
  'lsp.hover': { text: 'The first. [More](https://a.dev/more)' },
  'lsp.definitions': null,
  'lsp.contextActions': [{ title: 'Add a mark', edits: [{ ...AT_START, text: '!' }] }],
  'index.definitions': [{ path: '/r/w/src/b.ts', line: 3, column: 1 }],
};
const reading: unknown[] = [];
let serverFixes = true;
/** What ESLint says of it, once it's run; and the text as it fixes it. */
const LINT = {
  problems: [
    {
      from: { line: 0, column: 0 },
      to: { line: 0, column: 3 },
      severity: 'error',
      message: 'No.',
      rule: 'no-one',
      fix: { ...AT_START, text: '1' },
      suggestions: [],
    },
  ],
};
let linted: string | undefined;
const browsed = vi.fn();
const annotated = vi.fn(() => Promise.resolve());
/** The problems asked for, by project. */
const problems: unknown[] = [];
const FIRST_WORD = { from: { line: 0, column: 0 }, to: { line: 0, column: 3 } };
// At a line, as Show Diff opens it from the editor's caret: its first, not the change at its second.
const SPEC: DiffSpec = { project: '/r', env: '/r/w', path: 'src/a.ts', line: 0 };

beforeAll(async () => {
  window.cerebro = {
    spelling: {
      misspelled: (words: readonly string[]) => words.filter((word) => word === 'speling'),
      suggestions: () => ['spelling'],
    },
    app: true,
    platform: 'linux',
    window: { setColours: () => undefined, setToolbarHeight: () => undefined },
    host: {
      // As on disk: the document has its edits, unsaved.
      request: (project: string, method: string, params: unknown) => {
        if (method === 'sessions.list') return Promise.reject(new Error('gone'));
        if (method === 'lsp.problems') {
          problems.push([project, params]);
          // No language server's, the first time.
          return problems.length === 1
            ? Promise.reject(new Error('none'))
            : Promise.resolve([
                { ...FIRST_WORD, severity: 'error', message: `Broken ${String(problems.length)}.` },
              ]);
        }
        if (method === 'eslint.lint') {
          return Promise.resolve((params as { fix?: true }).fix ? { fixed: linted } : LINT);
        }
        if (method in READING) {
          reading.push([project, method, params]);
          if (method === 'lsp.contextActions' && !serverFixes) return Promise.resolve(null);
          if ((params as { name?: string }).name === 'retyped') {
            return Promise.reject(new Error('no index'));
          }
          return Promise.resolve(READING[method as keyof typeof READING]);
        }
        if (method !== 'lsp.structure') {
          return Promise.resolve({ original, text: 'one\nsaved\n' });
        }
        symbols.push([project, params]);
        // No language server's, the first time.
        if (symbols.length === 1) return Promise.reject(new Error('none'));
        const lines = (params as { text: string }).text.split('\n').length;
        return Promise.resolve(lines > SHAPE.to.line ? [SHAPE] : []);
      },
    },
    shell: { browse: browsed },
    diff: {
      annotation: annotated,
      document: (path: string, text: string | null) => {
        asked.push([path, text]);
        if (text === null) {
          queueMicrotask(() => {
            told(path, 'one\nedited\n');
          });
        }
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

const root = () => document.querySelector('.cerebro-editor-diff')?.shadowRoot;
const sides = () =>
  [...(root()?.querySelectorAll('.cm-content') ?? [])].map((side) => side.textContent);
const right = () => root()?.querySelectorAll('.cm-content')[1] as HTMLElement;

/** What the popup lists; none without one. */
const popup = () =>
  [...document.querySelectorAll('.cerebro-popup-item__label')].map((l) => l.textContent);

describe('a diff window of a file as it is', () => {
  it('shows its opener’s document on the right, its edits unsaved too', async () => {
    await expect.poll(sides).toEqual(['onetwo', 'oneedited']);
    expect(asked).toEqual([[FILE, null]]);
  });

  it('starts at the line it was opened at', () => {
    expect(diffSource(root()?.host as Element)).toEqual({ line: 0, column: 0 });
  });

  it('edits the document through its opener, its own edits told back no news', async () => {
    await userEvent.click(right().querySelectorAll('.cm-line')[1] as Element);
    await userEvent.keyboard('{End}!');
    expect(asked.at(-1)).toEqual([FILE, 'one\nedited!\n']);
    await userEvent.keyboard('?');
    // Told back the first edit while the second is on its way: kept as typed.
    told(FILE, 'one\nedited!\n');
    told(FILE, 'one\nedited!?\n');
    expect(sides()).toEqual(['onetwo', 'oneedited!?']);
    // The caret where it was: the same editor.
    await userEvent.keyboard('.');
    expect(asked.at(-1)).toEqual([FILE, 'one\nedited!?.\n']);
    // Another text before it's told back: the edit will replace it, so it isn't shown.
    told(FILE, 'one\nelsewhere\n');
    expect(sides()).toEqual(['onetwo', 'oneedited!?.']);
    told(FILE, 'one\nedited!?.\n');
  });

  it('shows the document as it’s changed elsewhere (its file’s tab)', async () => {
    told(FILE, 'one\nretyped\n');
    await expect.poll(sides).toEqual(['onetwo', 'oneretyped']);
  });

  it('shows its errors, from its project’s language servers, asked for again with the focus back', async () => {
    const errors = () => root()?.querySelector('.cm-diff-b .cerebro-problems__count')?.textContent;
    await expect.poll(errors).toBe('1');
    expect(problems.at(-1)).toEqual([
      '/r',
      { worktree: '/r/w', path: FILE, text: 'one\nretyped\n' },
    ]);
    // Next Highlighted Error's key, and Find's.
    await userEvent.click(right());
    await userEvent.keyboard('{Control>}{End}{/Control}{F2}');
    expect(diffSource(root()?.host as Element)).toEqual({ line: 0, column: 0 });
    await userEvent.keyboard('{Control>}f{/Control}typed');
    const count = () => root()?.querySelector('.cm-diff-b .cerebro-find__count')?.textContent;
    await expect.poll(count).toBe('1/1');
    await userEvent.keyboard('{Escape}');
    expect(count()).toBeUndefined();
    const before = problems.length;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => problems.length).toBe(before + 1);
  });

  it('is read as its file is: documentation, and Go to Declaration by its key and its click, in its opener', async () => {
    const asked = { worktree: '/r/w', path: FILE, text: 'one\nretyped\n', line: 0, column: 0 };
    const goes = {
      env: '/r/w',
      action: 'navigate',
      given: ['goToDefinition', 'one', { path: FILE, text: 'one\nretyped\n', line: 0, column: 0 }],
    };
    const first = () => right().querySelector('.cm-line') as Element;
    await userEvent.click(first(), { position: { x: 12, y: 10 } });
    await userEvent.keyboard('{Home}{Control>}q{/Control}');
    await expect
      .poll(() => root()?.querySelector('.cerebro-quickDoc')?.textContent)
      .toContain('The first.');
    expect(reading).toContainEqual(['/r', 'lsp.hover', asked]);
    await expect.poll(() => reading).toContainEqual(['/r', 'lsp.highlights', asked]);
    root()?.querySelector<HTMLElement>('.cerebro-quickDoc .cerebro-doc__link')?.click();
    expect(browsed.mock.calls).toEqual([['https://a.dev/more']]);
    await userEvent.keyboard('{Control>}b{/Control}');
    expect(annotated.mock.calls).toEqual([[goes, true]]);
    await userEvent.keyboard('{Escape}');
    expect(root()?.querySelector('.cerebro-quickDoc')).toBeNull();
    await userEvent.keyboard('{Control>}');
    await userEvent.hover(first(), { position: { x: 12, y: 10 } });
    await expect.poll(() => root()?.querySelector('.cerebro-link')?.textContent).toBe('one');
    expect(reading).toContainEqual(['/r', 'index.definitions', { worktree: '/r/w', name: 'one' }]);
    // None said, nor asked of the index: no link.
    const second = right().querySelectorAll('.cm-line')[1] as Element;
    await userEvent.hover(second, { position: { x: 12, y: 10 } });
    await expect
      .poll(() => reading)
      .toContainEqual(['/r', 'index.definitions', { worktree: '/r/w', name: 'retyped' }]);
    await expect.poll(() => root()?.querySelector('.cerebro-link')).toBeNull();
    await userEvent.click(first(), { position: { x: 12, y: 10 } });
    await userEvent.keyboard('{/Control}');
    expect(annotated).toHaveBeenCalledTimes(2);
  });

  it('shows a bulb where its error can be fixed, by its language server or by ESLint', async () => {
    const bulb = () => root()?.querySelector<HTMLElement>('.cm-diff-b .cerebro-bulb');
    const at = async (line: number) => {
      await userEvent.click(right().querySelectorAll('.cm-line')[line] as Element);
      await userEvent.keyboard('{Home}');
    };
    await at(1);
    await expect.poll(bulb).toBeNull();
    await at(0);
    await expect.poll(bulb).not.toBeNull();
    await userEvent.click(bulb() as HTMLElement);
    await expect.poll(popup).toEqual(['Add a mark']);
    await userEvent.keyboard('{Escape}');
    await expect.poll(popup).toEqual([]);
    // No server's: none, then ESLint's.
    serverFixes = false;
    const asks = () =>
      reading.filter((asked) => (asked as string[])[1] === 'lsp.contextActions').length;
    const before = asks();
    await at(1);
    await at(0);
    await expect.poll(asks).toBeGreaterThan(before);
    expect(bulb()).toBeNull();
    settingsFor('/r/w').layers.repo.set('eslint.run', 'on');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => root()?.querySelector('.cerebro-problems')?.textContent).toMatch(/2/);
    await expect.poll(bulb).not.toBeNull();
    settingsFor('/r/w').layers.repo.reset('eslint.run');
    serverFixes = true;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => root()?.querySelector('.cerebro-problems')?.textContent).toMatch(/1/);
  });

  it('does what can be done at the caret (Alt+Enter), and undoes an edit by its key', async () => {
    const first = () => right().querySelector('.cm-line') as Element;
    const choose = async (title: string) => {
      await userEvent.click(first(), { position: { x: 12, y: 10 } });
      await userEvent.keyboard('{Home}{Alt>}{Enter}{/Alt}');
      await expect.poll(popup).toContain(title);
      await userEvent.keyboard(title);
      await expect.poll(() => popup()[0]).toBe(title);
      await userEvent.keyboard('{Enter}');
      await expect.poll(popup).toEqual([]);
    };
    const undo = async (text: string) => {
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(asked.at(-1)).toEqual([FILE, text]);
      told(FILE, text);
    };
    await choose('Add a mark');
    expect(asked.at(-1)).toEqual([FILE, '!one\nretyped\n']);
    // The keyboard's in the diff again, and the edit undone alone.
    await undo('one\nretyped\n');
    // None chosen.
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
    await expect.poll(popup).toEqual(['Add a mark']);
    await userEvent.keyboard('{Escape}');
    await expect.poll(popup).toEqual([]);
    // The file changed as they were listed: the places are another text's.
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
    await expect.poll(popup).toEqual(['Add a mark']);
    told(FILE, 'none\n');
    const edits = asked.length;
    await userEvent.keyboard('{Enter}');
    await expect.poll(popup).toEqual([]);
    expect(asked).toHaveLength(edits);
    told(FILE, 'one\nretyped\n');
    await expect.poll(sides).toEqual(['onetwo', 'oneretyped']);
    // ESLint's, of the file it's run on.
    settingsFor('/r/w').layers.repo.set('eslint.run', 'on');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => root()?.querySelector('.cerebro-problems')?.textContent).toMatch(/2/);
    linted = '1\nretyped\n';
    await choose('ESLint: Fix the whole file');
    await expect.poll(() => asked.at(-1)).toEqual([FILE, linted]);
    await undo('one\nretyped\n');
    settingsFor('/r/w').layers.repo.reset('eslint.run');
  });

  it('corrects a typo, renames one where it’s declared, and accepts it, in its opener', async () => {
    // None of a language server's.
    serverFixes = false;
    const text = '// a speling\nconst speling = 1;\n';
    told(FILE, text);
    await expect.poll(() => sides()[1]).toBe('// a spelingconst speling = 1;');
    annotated.mockClear();
    const titles = async (line: number, keys: string) => {
      await userEvent.click(right().querySelectorAll('.cm-line')[line] as Element);
      await userEvent.keyboard(`{Home}${keys}{Alt>}{Enter}{/Alt}`);
      await expect.poll(popup).not.toEqual([]);
      return popup();
    };
    const right5 = '{ArrowRight}'.repeat(7);
    expect(await titles(0, right5)).toEqual([
      "Typo: Change to 'spelling'",
      "Save 'speling' to dictionary",
      "Save 'speling' to project dictionary",
    ]);
    await userEvent.keyboard('{Escape}');
    // Its bulb, with the errors' counts.
    await expect.poll(() => root()?.querySelector('.cm-diff-b .cerebro-bulb')).not.toBeNull();
    expect(root()?.querySelector('.cerebro-problems__count--typo')?.textContent).toBe('2');
    expect((await titles(1, right5))[0]).toBe("Typo: Rename to 'spelling'");
    await userEvent.keyboard('{Enter}');
    const at = { path: FILE, text, line: 1, column: 7 };
    await expect
      .poll(() => annotated.mock.calls)
      .toEqual([[{ env: '/r/w', action: 'renameTypo', given: [at, 'spelling'] }, false]]);
    await titles(0, right5);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect
      .poll(() => annotated.mock.lastCall)
      .toEqual([{ env: '/r/w', action: 'acceptWord', given: ['speling'] }, false]);
    expect(globalSettings.get('editor.spelling.words')).toBe('speling');
    told(FILE, 'one\nretyped\n');
    await expect.poll(sides).toEqual(['onetwo', 'oneretyped']);
  });

  it('names what its folds are in, from its project’s language servers', async () => {
    // Between two changes: the caret's at the first line, which unfolds a fold there.
    const between = (end: string) => `${end}\n${'same\n'.repeat(20)}${end}\n`;
    const folds = () =>
      [...(root()?.querySelectorAll('.cm-diff-b .cm-diff-fold') ?? [])].map((fold) =>
        fold.textContent.trim(),
      );
    original = between('old');
    told(FILE, between('new'));
    window.dispatchEvent(new Event('focus'));
    await expect.poll(folds).toEqual(['Shape']);
    expect(symbols.at(-1)).toEqual(['/r', { worktree: '/r/w', path: FILE, text: between('new') }]);
    original = 'one\ntwo\n';
    window.dispatchEvent(new Event('focus'));
    told(FILE, 'one\nretyped\n');
    await expect.poll(sides).toEqual(['onetwo', 'oneretyped']);
  });

  it('takes review notes on the file, by their keys, and keeps one typed as the file changes', async () => {
    const cards = () =>
      [...(root()?.querySelectorAll('.cerebro-note__text') ?? [])].map((card) => card.textContent);
    const noted = () =>
      [...(root()?.querySelectorAll('.cerebro-noted') ?? [])].map((line) => line.textContent);
    // Not with the keyboard elsewhere.
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('{Control>}{Alt>}c{/Alt}{/Control}');
    expect(root()?.querySelector('.cerebro-note__field')).toBeNull();
    await userEvent.click(right().querySelectorAll('.cm-line')[1] as Element);
    await userEvent.keyboard('{Control>}{Alt>}c{/Alt}{/Control}');
    await userEvent.keyboard('Why');
    // The file changes elsewhere: what's typed stays, and the keyboard in it.
    told(FILE, 'zero\none\nretyped\n');
    const where = () => root()?.querySelector('.cerebro-note__lines')?.textContent;
    await expect.poll(where).toBe('line 3');
    await expect.poll(() => root()?.activeElement?.className).toBe('cerebro-note__field');
    await userEvent.keyboard('?{Enter}');
    await expect.poll(cards).toEqual(['Why?']);
    expect(notesOf('/r/w')).toMatchObject([{ path: FILE, line: 2, quote: 'retyped' }]);
    // Followed to its line, as the file changes with no editor.
    told(FILE, 'one\nretyped\n');
    await expect.poll(noted).toEqual(['retyped']);
    expect(notesOf('/r/w')).toMatchObject([{ line: 1 }]);
    // One on the older side, of the line removed.
    await userEvent.click(root()?.querySelectorAll('.cm-diff-a .cm-line')[1] as Element);
    await userEvent.keyboard('{Control>}{Alt>}c{/Alt}{/Control}');
    await userEvent.keyboard('Keep it{Enter}');
    await expect.poll(cards).toEqual(['Keep it', 'Why?']);
    expect(notesOf('/r/w')[1]).toMatchObject({ line: 1, quote: 'two', older: true });
  });
});
