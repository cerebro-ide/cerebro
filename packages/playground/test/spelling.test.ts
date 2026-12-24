import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { globalSettings } from '../src/settings.js';
import { misspelled, setupSpelling, typoActions } from '../src/spelling.js';

const wrong = /^(speling|recieve|worktree|Gizzle|gizzle|colour)$/;
const spelling = {
  misspelled: vi.fn((words: readonly string[]) => words.filter((word) => wrong.test(word))),
  suggestions: vi.fn((word: string) => (word === 'recieve' ? ['receive', 'relieve'] : [])),
};
const give = (platform: string) => {
  window.cerebro = { platform, spelling } as unknown as NonNullable<Window['cerebro']>;
};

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
    expect(misspelled.get()).toBeUndefined();
    give('linux');
    setupSpelling();
    vi.advanceTimersByTime(200_000);
    expect(spelling.misspelled).toHaveBeenCalledTimes(61);
    expect(misspelled.get()).toBeUndefined();
  });

  it('is told once the checker has its dictionaries', () => {
    give('linux');
    spelling.misspelled.mockReturnValueOnce([]);
    setupSpelling();
    const at = { path: 'a.ts', text: '// recieve', line: 0, column: 5 };
    expect(misspelled.get()).toBeUndefined();
    expect(typoActions(at)).toEqual([]);
    // The American one alone: the British one's words are wrong yet.
    vi.advanceTimersByTime(1000);
    expect(misspelled.get()).toBeUndefined();
    spelling.misspelled.mockReturnValueOnce(['speling']);
    vi.advanceTimersByTime(1000);
    expect(misspelled.get()).toBeDefined();
    const calls = spelling.misspelled.mock.calls.length;
    vi.advanceTimersByTime(5000);
    expect(spelling.misspelled.mock.calls.length).toBe(calls);
  });

  it('leaves out programmers’ words and those accepted, asks of each once, and can be off', () => {
    give('darwin');
    setupSpelling();
    const of = (...words: string[]) => [...(misspelled.get()?.(words) ?? ['off'])];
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

  it('offers other words for a typo, and to accept it', () => {
    give('darwin');
    setupSpelling();
    const text = 'let a;\n// we recieve a gizzle\n';
    const actions = typoActions({ path: 'a.ts', text, line: 1, column: 8 });
    const place = { from: { line: 1, column: 6 }, to: { line: 1, column: 13 } };
    expect(actions.slice(0, 2)).toEqual([
      { title: "Typo: Change to 'receive'", edits: [{ ...place, text: 'receive' }] },
      { title: "Typo: Change to 'relieve'", edits: [{ ...place, text: 'relieve' }] },
    ]);
    expect(actions.map(({ title }) => title).at(-1)).toBe("Save 'recieve' to dictionary");
    for (const column of [8, 17]) {
      const save = typoActions({ path: 'a.ts', text, line: 1, column }).at(-1);
      (save as { run: () => void }).run();
    }
    expect(globalSettings.get('editor.spelling.words')).toBe('recieve, gizzle');
    expect([...(misspelled.get()?.(['recieve']) ?? [])]).toEqual([]);
    expect(typoActions({ path: 'a.ts', text, line: 1, column: 8 })).toEqual([]);
    globalSettings.layers.global.reset('editor.spelling.words');
  });
});
