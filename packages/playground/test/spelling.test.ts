import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifications } from '../src/notifications.js';
import { globalSettings, setSettingsRepository, settingsFor } from '../src/settings.js';
import { misspelledIn, setupSpelling, typoActions } from '../src/spelling.js';

const wrong = /^(speling|recieve|worktree|Gizzle|gizzle|colour)$/;
const spelling = {
  misspelled: vi.fn((words: readonly string[]) => words.filter((word) => wrong.test(word))),
  suggestions: vi.fn((word: string) =>
    word === 'recieve' ? ['receive', 'relieve', 're cieve'] : [],
  ),
};
const give = (platform: string) => {
  window.cerebro = { platform, spelling } as unknown as NonNullable<Window['cerebro']>;
};

/** For what isn't renamed. */
const rename = () => Promise.reject(new Error('Not asked'));

describe('spelling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    spelling.misspelled.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.cerebro;
  });

  // First, as it's kept once the checker is ready.
  it('is given up on when they don’t come, and none in a browser', () => {
    setupSpelling();
    expect(misspelledIn(undefined)).toBeUndefined();
    give('linux');
    setupSpelling();
    vi.advanceTimersByTime(200_000);
    expect(spelling.misspelled).toHaveBeenCalledTimes(61);
    expect(misspelledIn(undefined)).toBeUndefined();
  });

  it('is told once the checker has its dictionaries', () => {
    give('linux');
    spelling.misspelled.mockReturnValueOnce([]);
    setupSpelling();
    const at = { path: 'a.ts', text: '// recieve', line: 0, column: 5 };
    expect(misspelledIn(undefined)).toBeUndefined();
    expect(typoActions(at, undefined, rename)).toEqual([]);
    // The American one alone: the British one's words are wrong yet.
    vi.advanceTimersByTime(1000);
    expect(misspelledIn(undefined)).toBeUndefined();
    spelling.misspelled.mockReturnValueOnce(['speling']);
    vi.advanceTimersByTime(1000);
    expect(misspelledIn(undefined)).toBeDefined();
    const calls = spelling.misspelled.mock.calls.length;
    vi.advanceTimersByTime(5000);
    expect(spelling.misspelled.mock.calls.length).toBe(calls);
  });

  it('leaves out programmers’ words and those accepted, asks of each once, and can be off', () => {
    give('darwin');
    setupSpelling();
    const of = (...words: string[]) => [...(misspelledIn(undefined)?.(words) ?? ['off'])];
    expect(of('fine', 'recieve', 'worktree', 'Gizzle')).toEqual(['recieve', 'Gizzle']);
    const calls = spelling.misspelled.mock.calls.length;
    expect(of('recieve')).toEqual(['recieve']);
    expect(spelling.misspelled.mock.calls.length).toBe(calls);
    globalSettings.layers.global.set('editor.spelling.words', 'gizzle, other');
    expect(of('recieve', 'Gizzle')).toEqual(['recieve']);
    globalSettings.layers.global.set('editor.spelling.check', false);
    expect(of('recieve')).toEqual(['off']);
    globalSettings.layers.global.reset('editor.spelling.check');
    globalSettings.layers.global.reset('editor.spelling.words');
  });

  it('renames a name everywhere for a typo where it’s declared, saying why it can’t be', async () => {
    give('darwin');
    setupSpelling();
    const asked = {
      path: 'a.ts',
      text: 'let my_recieve = 1;\n',
      line: 0,
      column: 9,
      worktree: '/r',
    };
    const rename = vi.fn(() => Promise.resolve<string | undefined>(undefined));
    const actions = typoActions(asked, undefined, rename);
    // With nothing to rename it by, the word alone is.
    expect(typoActions(asked, undefined)[0]).toMatchObject({ title: "Typo: Change to 'receive'" });
    // Two words aren't a name.
    expect(actions.map(({ title }) => title)).toEqual([
      "Typo: Rename to 'my_receive'",
      "Typo: Rename to 'my_relieve'",
      "Save 'recieve' to dictionary",
    ]);
    const first = actions[0] as { run: () => void };
    const balloons = notifications.all.length;
    first.run();
    expect(rename).toHaveBeenCalledWith(asked, 'my_receive');
    rename.mockResolvedValue('Not a name.');
    first.run();
    await vi.waitUntil(() => notifications.all.length > balloons);
    expect(notifications.all.length).toBe(balloons + 1);
    expect(notifications.all.get(0)?.content).toBe('Not a name.');
  });

  it('offers other words for a typo, and to accept it', () => {
    give('darwin');
    setupSpelling();
    const text = 'let a;\n// we recieve a gizzle\n';
    const actions = typoActions({ path: 'a.ts', text, line: 1, column: 8 }, undefined, rename);
    const place = { from: { line: 1, column: 6 }, to: { line: 1, column: 13 } };
    expect(actions.slice(0, 2)).toEqual([
      { title: "Typo: Change to 'receive'", edits: [{ ...place, text: 'receive' }] },
      { title: "Typo: Change to 'relieve'", edits: [{ ...place, text: 'relieve' }] },
    ]);
    expect(actions.map(({ title }) => title).at(-1)).toBe("Save 'recieve' to dictionary");
    for (const column of [8, 17]) {
      const save = typoActions({ path: 'a.ts', text, line: 1, column }, undefined, rename).at(-1);
      (save as { run: () => void }).run();
    }
    expect(globalSettings.get('editor.spelling.words')).toBe('recieve, gizzle');
    // Kept for the next time the app's opened.
    expect(localStorage.getItem('cerebro.settings.global.user')).toContain('recieve, gizzle');
    expect([...(misspelledIn(undefined)?.(['recieve']) ?? [])]).toEqual([]);
    expect(typoActions({ path: 'a.ts', text, line: 1, column: 8 }, undefined, rename)).toEqual([]);
    globalSettings.layers.global.reset('editor.spelling.words');
  });

  it('takes a word for right in one project alone, in each of its worktrees', () => {
    give('darwin');
    setupSpelling();
    setSettingsRepository((worktree) => worktree.split('-')[0]);
    globalSettings.layers.global.set('editor.spelling.words', 'gizzle');
    const wrongIn = (worktree: string | undefined) => [
      ...(misspelledIn(worktree)?.(['recieve', 'gizzle']) ?? ['off']),
    ];
    expect(wrongIn('/r-2')).toEqual(['recieve']);
    const at = { path: '/r-1/a.ts', text: '// recieve', line: 0, column: 5 };
    // In no project, there's none to save it in.
    expect(typoActions(at, undefined).at(-1)?.title).toBe("Save 'recieve' to dictionary");
    const save = typoActions(at, '/r-1').at(-1) as { title: string; run: () => void };
    expect(save.title).toBe("Save 'recieve' to project dictionary");
    save.run();
    // With the words of every project, not instead of them.
    expect(wrongIn('/r-1')).toEqual([]);
    expect(wrongIn('/r-2')).toEqual([]);
    expect(wrongIn('/other')).toEqual(['recieve']);
    expect(wrongIn(undefined)).toEqual(['recieve']);
    expect(globalSettings.get('editor.spelling.words')).toBe('gizzle');
    // Kept for the next time the app's opened.
    expect(localStorage.getItem('cerebro.settings.repo./r')).toContain('recieve');
    settingsFor('/r-1').layers.repo.reset('editor.spelling.words');
    globalSettings.layers.global.reset('editor.spelling.words');
    setSettingsRepository(() => undefined);
  });
});
