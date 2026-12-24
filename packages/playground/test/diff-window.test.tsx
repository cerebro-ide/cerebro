import { beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { DiffSpec } from '../src/bridge.js';
import { notesOf } from '../src/review-notes.js';

// A diff window's page, as the app opens it: its hash names the diff, read through the opener's
// hosts. It's made once, as it's imported: each test goes on from where the last left it.

const requests: unknown[][] = [];
/** The files whose `.editorconfig` was asked for. */
const asked: unknown[] = [];
const jumps: unknown[] = [];
/** What git says of a side's lines: none in a commit, or why it can't. */
let blamed: unknown = { lines: [null, null, null], origins: [null, null, null], commits: [] };
/** What the host reads, as the file is now. */
let texts = { original: 'one\ntwo\n', text: 'one\nthree\n' };
const tabs: unknown[] = [];
/** Whether each move to a tab asked the opener's other diff windows to move too. */
const alls: unknown[] = [];
/** What annotations do in the opener, and whether it's shown. */
const does: unknown[] = [];
/** What the app calls when another diff window moved. */
let moved: (() => void) | undefined;
let tell: (path: string, text: string | null) => void = () => undefined;
const SPEC: DiffSpec = {
  project: '/r',
  env: '/r/w',
  path: 'src/a.ts',
  range: { from: '0123456789ab', to: 'abcdef0123456789abcdef0123456789abcdef01' },
};

beforeAll(async () => {
  window.cerebro = {
    spelling: { misspelled: () => ['speling'], suggestions: () => [] },
    app: true,
    platform: 'linux',
    window: { setColours: () => undefined, setToolbarHeight: () => undefined },
    host: {
      request: (project: string, method: string, params: unknown) => {
        // What its .editorconfig says: how wide a tab is.
        if (method === 'editorconfig.of') {
          asked.push([project, params]);
          return Promise.resolve({ file: '/r/w/.editorconfig', tabWidth: 7 });
        }
        if (method === 'sessions.list') {
          return Promise.resolve([{ id: 's1', name: 'Fix the parser', state: 'done' }]);
        }
        if (method === 'agent.writers') {
          return Promise.resolve({
            writers: [
              { turn: { start: 't', prompt: 'Fix it', session: 's1', started: 1 }, time: 2 },
            ],
            lines: [0, 0, 0],
          });
        }
        if (method === 'git.blame') {
          return blamed instanceof Error ? Promise.reject(blamed) : Promise.resolve(blamed);
        }
        requests.push([project, method, params]);
        return Promise.resolve(texts);
      },
    },
    diff: {
      jump: (at: unknown) => {
        jumps.push(at);
        return Promise.resolve();
      },
      annotation: (what: unknown, shows: boolean) => {
        does.push([what, shows]);
        return Promise.resolve();
      },
      toTab: (spec: unknown, all: unknown) => {
        tabs.push(spec);
        alls.push(all);
        return Promise.resolve();
      },
      onMove: (listener: () => void) => {
        moved = listener;
        return () => undefined;
      },
      document: () => Promise.resolve(),
      // Between commits: the file as it is, for its notes.
      onDocument: (listener: typeof tell) => {
        tell = listener;
        return () => undefined;
      },
    },
  } as unknown as NonNullable<Window['cerebro']>;
  location.hash = `#diff=${encodeURIComponent(JSON.stringify(SPEC))}`;
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  // The encoding chosen for the file, as the main window kept it.
  localStorage.setItem('cerebro.encodings', '{"/r/w/src/a.ts":"windows-1255"}');
  await import('../src/diff-window.js');
  localStorage.removeItem('cerebro.encodings');
});

const root = () => document.querySelector('.cerebro-editor-diff')?.shadowRoot;
const sides = () =>
  [...(root()?.querySelectorAll('.cm-content') ?? [])].map((side) => side.textContent);

describe('a diff window', () => {
  it('shows the diff its hash names, read through its opener’s project, titled after it', async () => {
    expect(document.title).toBe('a.ts (01234567..abcdef01)');
    expect(document.documentElement.classList).toContain('cerebro-platform-linux');
    expect(document.querySelector('.playground-diff-window__title')?.textContent).toBe(
      document.title,
    );
    await expect.poll(sides).toEqual(['onetwo', 'onethree']);
    expect(requests).toEqual([
      ['/r', 'git.diff', { path: '/r/w', file: 'src/a.ts', chosen: 'windows-1255', ...SPEC.range }],
    ]);
    // The diff's toolbar, as in a tab, with Jump to Source; one file alone, none of a list's.
    expect(document.querySelector('[data-command="diff.nextDifference"]')).not.toBeNull();
    expect(document.querySelector('[data-command="changes.jumpToSource"]')).not.toBeNull();
    expect(document.querySelector('[data-command="diff.nextFile"]')).toBeNull();
    expect(document.querySelector('.playground-diff-window__count')).toBeNull();
  });

  it('marks the lines the tests ran, as its opener says, until it’s hidden there', async () => {
    const opener = new BroadcastChannel('cerebro.coverage');
    const path = '/r/w/src/a.ts';
    const ask = { kind: 'ask', worktree: '/r/w', path };
    const heard: unknown[] = [];
    opener.onmessage = ({ data }: MessageEvent<unknown>) => heard.push(data);
    const bars = () => root()?.querySelectorAll('.cm-diff-b .cerebro-coverage').length;
    // Another worktree's changed: nothing's asked.
    opener.postMessage({ kind: 'changed', worktree: '/other' });
    opener.postMessage({ kind: 'changed', worktree: '/r/w' });
    await expect.poll(() => heard).toEqual([ask]);
    expect(bars()).toBe(0);
    const lines = { text: 'one\nthree\n', covered: [0], partial: [], missed: [1] };
    opener.postMessage({ kind: 'told', path, lines });
    await expect.poll(bars).toBe(1);
    opener.postMessage({ kind: 'changed', worktree: '/r/w' });
    await expect.poll(bars).toBe(0);
    expect(heard).toEqual([ask, ask]);
    opener.close();
  });

  it('has its tabs as wide as the file’s .editorconfig says, asked of its project’s host', async () => {
    expect(asked).toEqual([['/r', { path: '/r/w/src/a.ts' }]]);
    await expect
      .poll(() =>
        [...(root()?.querySelectorAll('.cm-content') ?? [])].map(
          (side) => getComputedStyle(side).tabSize,
        ),
      )
      .toEqual(['7', '7']);
  });

  it('jumps to the source in its opener, where the caret is (zero-based), on its key', async () => {
    // Its button on, once the diff shows.
    const button = document.querySelector(
      '[data-command="changes.jumpToSource"]',
    ) as HTMLButtonElement;
    await expect.poll(() => button.disabled).toBe(false);
    // With the keyboard elsewhere in the window: the diff's caret, at its first change.
    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard('{F4}');
    expect(jumps).toEqual([{ env: '/r/w', path: 'src/a.ts', line: 1, column: 0 }]);
    jumps.length = 0;
    const lines = root()?.querySelectorAll('.cm-diff-b .cm-line') as NodeListOf<HTMLElement>;
    await userEvent.click(lines[0] as HTMLElement);
    await userEvent.keyboard('{Home}{F4}');
    expect(jumps).toEqual([{ env: '/r/w', path: 'src/a.ts', line: 0, column: 0 }]);
  });
});

describe('its annotations', () => {
  const press = async () => {
    const number = [
      ...(root()?.querySelectorAll('.cm-diff-b .cm-lineNumbers .cm-gutterElement') ?? []),
    ].at(-1) as HTMLElement;
    await userEvent.click(number, { button: 'right' });
    await userEvent.click(document.querySelector('.cerebro-menu-item') as HTMLElement);
  };
  const authors = () =>
    [...(root()?.querySelectorAll('.cerebro-annotation__column:last-child') ?? [])].map(
      (e) => e.textContent,
    );

  it('name the sessions, and act in its opener, from a side’s gutter', async () => {
    await expect.poll(sides).toEqual(['onetwo', 'onethree']);
    await press();
    await expect.poll(authors).toContain('Fix the parser');
    const [, drawn] = root()?.querySelectorAll('.cm-diff-b .cerebro-annotation') ?? [];
    await userEvent.click(drawn as HTMLElement);
    const turn = { start: 't', prompt: 'Fix it', session: 's1', started: 1, time: 2 };
    expect(does).toEqual([[{ env: '/r/w', action: 'showTurn', given: ['/r/w', turn] }, true]]);
    does.length = 0;
    await press();
    expect(root()?.querySelector('.cerebro-annotations')).toBeNull();
  });

  it('say in its opener why they couldn’t be read, leaving it behind', async () => {
    blamed = new Error('fatal: no such path');
    await press();
    await expect
      .poll(() => does)
      .toEqual([[{ env: '/r/w', action: 'failed', given: ['fatal: no such path'] }, false]]);
    expect(root()?.querySelector('.cerebro-annotations')).toBeNull();
  });
});

describe('with the focus back', () => {
  it('reads the diff again, shown again only if it’s changed', async () => {
    const shown = root()?.querySelector('.cm-diff-b .cm-content');
    const before = requests.length;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => requests.length).toBe(before + 1);
    // The same texts: the same editor, the caret where it was.
    expect(root()?.querySelector('.cm-diff-b .cm-content')).toBe(shown);
    texts = { original: 'one\ntwo\n', text: 'one\nfour\n' };
    window.dispatchEvent(new Event('focus'));
    await expect.poll(sides).toEqual(['onetwo', 'onefour']);
  });
});

describe('its title', () => {
  it('is the file’s name, and the commits it’s between', async () => {
    const { titleOf } = await import('../src/diff-window.js');
    expect(titleOf({ project: '/r', env: '/r', path: 'a/b.ts' })).toBe('b.ts');
    // Against a branch or a tag, as it is: its name.
    const spec = { project: '/r', env: '/r', path: 'a/b.ts' };
    expect(titleOf({ ...spec, range: { from: 'refs/remotes/origin/main' } })).toBe(
      'b.ts (origin/main)',
    );
    expect(titleOf({ ...spec, range: { from: 'a^{tree}', to: 'b^{tree}' } })).toBe(
      'b.ts (several commits)',
    );
    expect(titleOf({ ...spec, range: { from: 'file:/r/c.ts' } })).toBe('c.ts vs b.ts');
  });

  it('moves to a tab of its opener, between the same commits, from its Settings', async () => {
    await userEvent.click(document.querySelector('[data-menu="diff/settings"]') as Element);
    const item = [...document.querySelectorAll('.cerebro-menu [role^="menuitem"]')].find((i) =>
      i.textContent.includes('Show Diff in Editor Tab'),
    ) as Element;
    await userEvent.click(item);
    expect(tabs).toEqual([SPEC]);
    // Every other diff window of the opener moves too, as IntelliJ's.
    expect(alls).toEqual([true]);
    localStorage.removeItem('cerebro.diff');
  });

  it('moves to a tab when told, another diff window having moved, the others not told again', () => {
    moved?.();
    expect(tabs).toEqual([SPEC, SPEC]);
    expect(alls).toEqual([true, false]);
  });

  it('closes on Escape, as IntelliJ’s, unless something in it took the key', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    try {
      const content = root()?.querySelectorAll<HTMLElement>('.cm-content')[1] as HTMLElement;
      await userEvent.click(content);
      // Taken by what has the focus (a popup's field, say): the window stays.
      const take = (event: KeyboardEvent) => {
        event.preventDefault();
      };
      content.addEventListener('keydown', take);
      await userEvent.keyboard('{Escape}');
      expect(close).not.toHaveBeenCalled();
      content.removeEventListener('keydown', take);
      await userEvent.keyboard('{Escape}');
      expect(close).toHaveBeenCalledOnce();
    } finally {
      close.mockRestore();
    }
  });

  it('takes review notes between commits, on the file as it is, read for them', async () => {
    // Its line isn't in the file any more, as its opener tells it.
    tell('/r/w/src/a.ts', 'one\n');
    await userEvent.click(root()?.querySelectorAll('.cm-diff-b .cm-line')[1] as Element);
    await userEvent.keyboard('{Control>}{Alt>}c{/Alt}{/Control}');
    await userEvent.keyboard('Why?{Enter}');
    const [note] = notesOf('/r/w');
    expect(note).toMatchObject({ path: '/r/w/src/a.ts', line: 1, gone: true, text: 'Why?' });
    await expect
      .poll(() => root()?.querySelector('.cm-diff-b .cerebro-note__text')?.textContent)
      .toBe('Why?');
  });
});
