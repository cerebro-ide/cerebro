import { describe, expect, it } from 'vitest';
import {
  commitChanges,
  commitWith,
  committedWith,
  textOf,
  type CommitLines,
  type Committing,
} from '../src/commit-lines.js';

const BASE = 'a\nb\nc\nd\ne\nf\ng\n';
/** Two lines changed, two added, one gone. */
const NOW = 'A\nB\nc\nd\nx\ny\ne\ng\n';

/** Lines of the file as it is. */
const at = (first: number, last = first): CommitLines => ({ side: 'b', first, last });
const set = (
  lines: CommitLines[],
  goes: boolean,
  {
    base = BASE,
    now = NOW,
    committing = true,
  }: { base?: string; now?: string; committing?: Committing } = {},
) => commitWith(textOf(base), textOf(now), committing, lines, goes);
const goes = (committing: Committing, now = NOW, base = BASE) =>
  commitChanges(textOf(base), textOf(now), committing).map((change) =>
    change.goes === undefined ? change.lines : change.goes,
  );

describe('what goes into a commit', () => {
  it('is all of a file’s changes, or none, or those not left out', () => {
    expect(goes(true)).toEqual([true, true, true]);
    expect(goes(false)).toEqual([false, false, false]);
    const without = set([at(4, 5)], false);
    expect(goes(without)).toEqual([true, false, true]);
    expect(committedWith(BASE, NOW, without)).toBe('A\nB\nc\nd\ne\ng\n');
    expect(committedWith(BASE, NOW, true)).toBe(NOW);
    expect(committedWith(BASE, NOW, false)).toBe(BASE);
  });

  it('is by the line, where each is one added, or has the one it was', () => {
    const second = set([at(1)], false);
    expect(goes(second)).toEqual([[true, false], true, true]);
    expect(committedWith(BASE, NOW, second)).toBe('A\nb\nc\nd\nx\ny\ne\ng\n');
    // One added; and from the side as it was, by the line there.
    const both = set([at(4)], false, { committing: second });
    expect(goes(both)).toEqual([[true, false], [false, true], true]);
    expect(committedWith(BASE, NOW, both)).toBe('A\nb\nc\nd\ny\ne\ng\n');
    expect(goes(set([{ side: 'a', first: 0, last: 0 }], false))).toEqual([
      [false, true],
      true,
      true,
    ]);
    expect(goes(set([{ side: 'a', first: 4, last: 4 }], false))).toEqual([true, false, true]);
  });

  it('is all of a change whose lines were as many as others, and lines gone, by the one after', () => {
    const [base, now] = ['a\nb\nc\n', 'x\ny\nz\nc\n'];
    const part = set([at(1)], false, { base, now });
    expect(part).toBe(false);
    const gone = set([at(7)], false);
    expect(goes(gone)).toEqual([true, true, false]);
    expect(committedWith(BASE, NOW, gone)).toBe('A\nB\nc\nd\nx\ny\ne\nf\ng\n');
    expect(goes(set([{ side: 'a', first: 5, last: 5 }], false))).toEqual([true, true, false]);
  });

  it('is told simply once all goes in, or none', () => {
    const without = set([at(0)], false);
    expect(set([at(0)], true, { committing: without })).toBe(true);
    expect(set([at(0, 9)], false, { committing: without })).toBe(false);
    // From none, only what's put in.
    expect(goes(set([at(4)], true, { committing: false }))).toEqual([false, [true, false], false]);
    // None of them changed.
    expect(set([at(2)], false)).toBe(true);
  });

  it('stays as the file’s edited: what’s left out stays out, and a new line in it', () => {
    const without = set([at(1), at(4)], false);
    // Lines before them, and the ones left out edited.
    expect(goes(without, 'new\nA\nB2\nc\nd\nx2\ny\ne\ng\n')).toEqual([false, [false, true], true]);
    expect(goes(without, 'A\nB2\nc\nd\nx2\ny\ne\ng\n')).toEqual([
      [true, false],
      [false, true],
      true,
    ]);
    expect(goes(without, 'A\nB\nc\nd\nx\nnew\ny\ne\ng\n')[1]).toEqual([false, false, true]);
    // A change elsewhere goes in, as it would without any left out.
    expect(goes(without, 'A\nB\nc\nD\ne\nf\nG\n')).toEqual([[true, false], false, true]);
    // Taken out of the file, there's nothing left to leave out.
    expect(goes(without, 'A\nb\nc\nd\ny\ne\ng\n')).toEqual([true, true, true]);
    // Lines gone that were left out, and back.
    const gone = set([at(7)], false);
    expect(goes(gone, 'a\nb\nc\nd\ne\nF\ng\n')).toEqual([false]);
  });

  it('is none of it once another’s committed: what’s left out can’t be told', () => {
    const without = set([at(1)], false);
    expect(goes(without, NOW, 'A\nb\nc\nd\ne\nf\ng\n')).toEqual([false, false, false]);
  });

  it('keeps line breaks as they are, a last line’s too', () => {
    const [base, now] = ['a\r\nb', 'A\r\nb\r\nc'];
    const c = set([at(2)], false, { base, now });
    expect(committedWith(base, now, c)).toBe('A\r\nb');
    const a = set([at(0)], false, { base, now });
    expect(committedWith(base, now, a)).toBe('a\r\nb\r\nc');
    // The last as it was, followed now.
    const [one, two] = ['a', 'b\nc'];
    expect(committedWith(one, two, true)).toBe('b\nc');
    expect(
      committedWith('a\nx', 'b\nx\nc', set([at(0)], false, { base: 'a\nx', now: 'b\nx\nc' })),
    ).toBe('a\nx\nc');
    expect(committedWith('a', 'b', false)).toBe('a');
  });
});
