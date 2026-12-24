import { describe, expect, it } from 'vitest';
import type { Blame } from '../src/blame.js';
import { authorOf, visionOf } from '../src/code-vision.js';

const commit = (hash: string, author: string) => ({
  hash,
  author,
  email: '',
  time: 0,
  committed: 0,
  message: '',
});

/** A blame of each line's commit (null: changed since), by the commits' authors. */
const blamed = (lines: (string | null)[]): Blame => ({
  lines,
  origins: lines.map(() => 0),
  commits: [commit('a', 'Ann'), commit('b', 'Bob'), commit('c', 'Cy')],
});

describe('a definition’s author, in IntelliJ’s words', () => {
  const text = 'f() {\n  one;\n\n  two;\n}';

  it('is who has the most of its lines, +n for the others, * when some line is changed', () => {
    expect(authorOf(blamed(['a', 'a', 'a', 'a', 'a']), text, 0, 4)).toBe('Ann');
    expect(authorOf(blamed(['b', 'a', 'a', 'b', 'b']), text, 0, 4)).toBe('Bob +1');
    expect(authorOf(blamed(['a', 'a', 'a', null, 'a']), text, 0, 4)).toBe('Ann *');
    expect(authorOf(blamed(['a', 'b', 'a', 'c', null]), text, 0, 4)).toBe('Ann +2 *');
  });

  it('counts no blank line, and takes the first by name of two with as many', () => {
    // Bob's blank line doesn't make him the main author: Ann and Cy have two each.
    expect(authorOf(blamed(['c', 'a', 'b', 'c', 'a']), text, 0, 4)).toBe('Ann +1');
    // A changed blank line is still a change.
    expect(authorOf(blamed(['a', 'a', null, 'a', 'a']), text, 0, 4)).toBe('Ann *');
  });

  it('is new when none of its lines is committed', () => {
    expect(authorOf(blamed([null, null, null, null, null]), text, 0, 4)).toBe('new *');
    // Only its blank line committed.
    expect(authorOf(blamed([null, null, 'a', null, null]), text, 0, 4)).toBe('new *');
  });

  it('is only its own lines’', () => {
    expect(authorOf(blamed(['b', 'a', 'a', 'b', 'b']), text, 1, 3)).toBe('Ann +1');
  });
});

describe('the definitions’ code vision', () => {
  const definitions = [{ name: 'f', line: 0, column: 0, start: 0, end: 4, usages: 3 }];

  it('has their authors when the file is blamed, and none when it isn’t', () => {
    const text = 'f() {\n  one;\n\n  two;\n}';
    expect(visionOf(definitions, blamed(['a', 'a', 'a', 'a', 'a']), text)).toEqual([
      { name: 'f', line: 0, column: 0, usages: 3, author: 'Ann' },
    ]);
    expect(visionOf(definitions, null, text)).toEqual([
      { name: 'f', line: 0, column: 0, usages: 3 },
    ]);
    // Their usages not counted: none.
    expect(visionOf([{ name: 'f', line: 0, column: 0, start: 0, end: 4 }], null, text)).toEqual([
      { name: 'f', line: 0, column: 0 },
    ]);
  });
});
