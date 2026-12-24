import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import {
  compare,
  kindOf,
  lineChange,
  lineDiff,
  previousBlock,
  translateLine,
  type Change,
} from '../src/compare.js';

const text = (lines: readonly string[]) => Text.of([...lines]);
const run = (
  a: string[],
  b: string[],
  ...policies: Parameters<typeof compare> extends [unknown, unknown, ...infer P] ? P : never
) => compare(text(a), text(b), ...policies);
/** A change's marked text on each side. */
const marked = (a: string[], b: string[], change: Change) => {
  const join = (lines: string[], from: number, to: number) => lines.slice(from, to).join('\n');
  const [textA, textB] = [join(a, change.start1, change.end1), join(b, change.start2, change.end2)];
  return change.parts?.map((p) => [textA.slice(p.fromA, p.toA), textB.slice(p.fromB, p.toB)]);
};

describe('comparing two texts', () => {
  it('finds changed lines, and their changed words, as IntelliJ’s defaults', () => {
    const a = ['const a = 1;', 'same', 'gone'];
    const b = ['const b = 1;', 'same', 'added'];
    const changes = run(a, b);
    expect(
      changes.map(({ start1, end1, start2, end2, kind }) => ({ start1, end1, start2, end2, kind })),
    ).toEqual([
      { start1: 0, end1: 1, start2: 0, end2: 1, kind: 'modified' },
      { start1: 2, end1: 3, start2: 2, end2: 3, kind: 'modified' },
    ]);
    expect(marked(a, b, changes[0] as Change)).toEqual([['a', 'b']]);
    // Whole words, not the characters they share.
    expect(marked(a, b, changes[1] as Change)).toEqual([['gone', 'added']]);
  });

  it('marks lines added or removed whole, with no changed text', () => {
    expect(run(['a'], ['a', 'b'])).toEqual([
      { start1: 1, end1: 1, start2: 1, end2: 2, kind: 'inserted', parts: undefined },
    ]);
    expect(run(['a', 'b'], ['b'])).toEqual([
      { start1: 0, end1: 1, start2: 0, end2: 0, kind: 'deleted', parts: undefined },
    ]);
    expect([kindOf(false, true), kindOf(true, false), kindOf(true, true)]).toEqual([
      'inserted',
      'deleted',
      'modified',
    ]);
  });

  it('highlights by lines, characters, split changes, or not at all', () => {
    const a = ['value = 1;', 'other = 2;'];
    const b = ['valve = 10;', 'other = 20;'];
    expect(run(a, b, 'none', 'lines')).toEqual([
      { start1: 0, end1: 2, start2: 0, end2: 2, kind: 'modified', parts: undefined },
    ]);
    const [chars] = run(a, b, 'none', 'characters');
    expect(marked(a, b, chars as Change)).toEqual([
      ['u', 'v'],
      ['', '0'],
      ['', '0'],
    ]);
    // Split where the changed text is a line apart: each line its own change.
    const split = run(a, b, 'none', 'split');
    expect(split.map(({ start1, end1, start2, end2 }) => [start1, end1, start2, end2])).toEqual([
      [0, 1, 0, 1],
      [1, 2, 1, 2],
    ]);
    expect(split.map((c) => marked(a, b, c))).toEqual([
      [
        ['value', 'valve'],
        ['1', '10'],
      ],
      [['2', '20']],
    ]);
    // Changed text on one line alone isn't split.
    expect(run(['a b'], ['c d'], 'none', 'split')).toHaveLength(1);
    expect(run(a, b, 'none', 'none')).toEqual([]);
  });

  it('ignores white space at the lines’ ends when trimming, anywhere when ignoring it', () => {
    expect(run(['  x', 'y '], ['x', 'y'], 'trim')).toEqual([]);
    expect(run(['  x'], ['x'])).toHaveLength(1);
    expect(run(['a b'], ['a  b'], 'trim')).toHaveLength(1);
    expect(run(['a b'], ['ab'], 'whitespaces')).toEqual([]);
    // In a changed line, a change of white space alone isn't marked; trimmed, only at its ends.
    const a = ['x = 1'];
    const b = ['  x  =  2'];
    expect(marked(a, b, run(a, b, 'trim')[0] as Change)).toEqual([
      [' ', '  '],
      [' ', '  '],
      ['1', '2'],
    ]);
    expect(marked(a, b, run(a, b, 'whitespaces')[0] as Change)).toEqual([['1', '2']]);
    // White space after a change, too; an empty line changed.
    const [after] = run(['f(1 )'], ['f(2  )'], 'whitespaces');
    expect(marked(['f(1 )'], ['f(2  )'], after as Change)).toEqual([['1', '2']]);
    expect(marked([''], ['x'], run([''], ['x'])[0] as Change)).toEqual([['', 'x']]);
    expect(marked(a, b, run(a, b)[0] as Change)).toEqual([
      ['', '  '],
      [' ', '  '],
      [' ', '  '],
      ['1', '2'],
    ]);
  });

  it('ignores lines left blank too, with white space and empty lines ignored', () => {
    expect(run(['a', 'b'], ['a', '', '  ', 'b'], 'whitespacesAndEmptyLines')).toEqual([]);
    expect(run(['a', 'b'], ['a', '', 'b'], 'whitespaces')).toHaveLength(1);
    expect(run(['a'], ['a', '', 'c'], 'whitespacesAndEmptyLines')).toHaveLength(1);
  });

  it('finds a word changed in a very long line at once', () => {
    // 40,000 words: 20 s when each one's place was found by copying the others' (measured).
    const words = Array.from({ length: 40_000 }, (_, i) => `w${String(i)}`);
    const start = performance.now();
    const [change] = compare(
      Text.of([words.join(' ')]),
      Text.of([words.map((word, i) => (i === 7000 ? 'x' : word)).join(' ')]),
    );
    expect(performance.now() - start).toBeLessThan(1500);
    const from = words.slice(0, 7000).join(' ').length + 1;
    expect(change?.parts).toEqual([{ fromA: from, toA: from + 5, fromB: from, toB: from + 1 }]);
  });

  it('tells apart more different lines than characters below the surrogates', () => {
    const a = Array.from({ length: 56_000 }, (_, i) => `line ${String(i)}`);
    const b = [...a.slice(0, -1), 'changed'];
    expect(run(a, b, 'none', 'lines')).toEqual([
      {
        start1: 55_999,
        end1: 56_000,
        start2: 55_999,
        end2: 56_000,
        kind: 'modified',
        parts: undefined,
      },
    ]);
  });
});

describe('carrying a line into another text, as IntelliJ’s Diff.translateLine', () => {
  const before = 'a\nb\nc\nd\ne\n';
  // A line added before b, c changed to two lines, and e indented: the same line, trimmed.
  const after = 'a\r\nnew\r\nb\r\nC1\r\nC2\r\nd\r\n  e\r\n';
  it('shifts a line by the changes before it, unchanged ones trimmed', () => {
    expect(translateLine(before, after, 0)).toBe(0);
    expect(translateLine(before, after, 1)).toBe(2);
    expect(translateLine(before, after, 3)).toBe(5);
    expect(translateLine(before, after, 4)).toBe(6);
  });
  it('puts a line in a change at the change’s first line', () => {
    expect(translateLine(before, after, 2)).toBe(3);
    // Deleted: where it was.
    expect(translateLine('a\nx\nb', 'a\rb', 1)).toBe(1);
  });
});

describe('a block followed back to an earlier version, as IntelliJ’s Block', () => {
  it('moves with the lines added or removed before it', () => {
    expect(previousBlock('new\na\nb\nc', 'a\nb\nc', { start: 1, end: 3 })).toEqual({
      start: 0,
      end: 2,
    });
    expect(previousBlock('a\nb\nc', 'old\na\nb\nc', { start: 1, end: 2 })).toEqual({
      start: 2,
      end: 3,
    });
    // After it: not moved.
    expect(previousBlock('a\nb\nnew', 'a\nb', { start: 0, end: 1 })).toEqual({ start: 0, end: 1 });
  });

  it('keeps a change inside it, and white space isn’t one', () => {
    expect(previousBlock('a\nB\nB2\nc', 'a\nb\nc', { start: 0, end: 4 })).toEqual({
      start: 0,
      end: 3,
    });
    expect(previousBlock('  a\nb', 'a\nb', { start: 0, end: 1 })).toEqual({ start: 0, end: 1 });
  });

  it('grows to a change it overlaps, at either end or around it', () => {
    // Its top in a change.
    expect(previousBlock('a\nX\nY\nc', 'a\nP\nc', { start: 2, end: 4 })).toEqual({
      start: 1,
      end: 3,
    });
    // Its bottom.
    expect(previousBlock('a\nX\nY', 'a\nP', { start: 0, end: 2 })).toEqual({ start: 0, end: 2 });
    // All of it.
    expect(previousBlock('a\nX\nY\nd', 'a\nP\nd', { start: 1, end: 2 })).toEqual({
      start: 1,
      end: 2,
    });
  });

  it('keeps an empty block empty: after a change it’s in, as IntelliJ’s', () => {
    expect(previousBlock('a\nX\nd', 'a\nP\nQ\nd', { start: 2, end: 2 })).toEqual({
      start: 3,
      end: 3,
    });
    // Within one: after what the change was.
    expect(previousBlock('a\nX\nY\nd', 'a\nP\nd', { start: 2, end: 2 })).toEqual({
      start: 2,
      end: 2,
    });
  });
});

describe('lineChange', () => {
  const before = 'const a = 1;\nkeep();\nold();\n';
  const after = 'const a = 2;\nkeep();\nold();\nadded();\n\n';
  it('gives a line’s words changed in a commit', () => {
    expect(lineChange(before, after, 0)).toEqual({
      text: 'const a = 2;',
      parts: [{ from: 10, to: 11, kind: 'modified' }],
    });
  });

  it('gives all of a line added, or blank, or in a file added, as inserted', () => {
    const whole = (text: string) => ({
      text,
      parts: [{ from: 0, to: text.length, kind: 'inserted' }],
    });
    expect(lineChange(before, after, 3)).toEqual(whole('added();'));
    expect(lineChange(before, after, 4)).toEqual(whole(''));
    expect(lineChange(null, after, 1)).toEqual(whole('keep();'));
  });

  it('gives nothing for a line unchanged, or past the end', () => {
    expect(lineChange(before, after, 1)).toBeUndefined();
    expect(lineChange(before, after, 9)).toBeUndefined();
  });

  it('gives the words changed in one line of several changed together', () => {
    expect(lineChange('a b c\nd e f', 'a B c\nd e F', 1)).toEqual({
      text: 'd e F',
      parts: [{ from: 4, to: 5, kind: 'modified' }],
    });
  });
});

describe('lineDiff', () => {
  const drawn = (was: string, now: string) =>
    lineDiff(was, now).map(
      ({ kind, text }) => `${{ kept: ' ', deleted: '-', inserted: '+' }[kind]}${text}`,
    );

  it('is the lines taken out and put in, among those left, in one column', () => {
    expect(drawn('a\nb\nc\nd', 'a\nB\nB2\nc\nd\ne')).toEqual([
      ' a',
      '-b',
      '+B',
      '+B2',
      ' c',
      ' d',
      '+e',
    ]);
    expect(drawn('a\nb', 'b')).toEqual(['-a', ' b']);
    expect(drawn('a', 'a')).toEqual([' a']);
  });
});
