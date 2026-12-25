import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { compare } from '../src/compare.js';
import { changesTo } from '../src/document.js';
import { mergeChanges } from '../src/merge.js';
import { changesBetween, characterChanges } from '../src/sequences.js';

const numbered = (count: number, name = 'line') =>
  Array.from({ length: count }, (_, i) => `${name} ${String(i)}`);
/** `was` with the changes to `now` made in it. */
const changed = (was: string, now: string) => {
  let [text, at] = ['', 0];
  for (const { from, to, insert } of changesTo(Text.of(was.split('\n')), now)) {
    text += was.slice(at, from) + insert;
    at = to;
  }
  return text + was.slice(at);
};
/** How long `run` takes, in milliseconds. */
const took = (run: () => void) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

describe('sequences with much different', () => {
  it('are cut at what there’s one of on both sides, each change in between told', () => {
    // Every other line new: 24,000 changes, past what's looked for at once.
    const a = numbered(12_000);
    const b = a.map((line, i) => (i % 2 === 0 ? `new ${String(i)}` : line));
    const changes = changesBetween(a, b);
    expect(changes).toHaveLength(6000);
    expect(changes[1]).toEqual({ fromA: 2, toA: 3, fromB: 2, toB: 3 });
    expect(changes.at(-1)).toEqual({ fromA: 11_998, toA: 11_999, fromB: 11_998, toB: 11_999 });
  });

  it('are cut at the most that’s in the same order in both', () => {
    // Three lines kept among new ones, and one moved from the end to the start.
    const [gone, added] = [numbered(9000, 'gone'), numbered(9000, 'new')];
    const third = (lines: string[], i: number) => lines.slice(i * 3000, (i + 1) * 3000);
    const a = [...third(gone, 0), 'x', ...third(gone, 1), 'y', ...third(gone, 2), 'z', 'moved'];
    const b = ['moved', ...third(added, 0), 'x', ...third(added, 1), 'y', ...third(added, 2), 'z'];
    expect(changesBetween(a, b)).toEqual([
      { fromA: 0, toA: 3000, fromB: 0, toB: 3001 },
      { fromA: 3001, toA: 6001, fromB: 3002, toB: 6002 },
      { fromA: 6002, toA: 9002, fromB: 6003, toB: 9003 },
      { fromA: 9003, toA: 9004, fromB: 9004, toB: 9004 },
    ]);
  });

  it('are one change with nothing in common, or nothing there’s one of', () => {
    const whole = [{ fromA: 0, toA: 6000, fromB: 0, toB: 6000 }];
    expect(changesBetween(numbered(6000), numbered(6000, 'new'))).toEqual(whole);
    // 60,000 lines on both sides, each there twice, the other way round.
    const twice = numbered(60_000).flatMap((line) => [line, line]);
    expect(changesBetween(twice, twice.toReversed())).toEqual([
      { fromA: 0, toA: 120_000, fromB: 0, toB: 120_000 },
    ]);
  });
});

describe('more different lines than there are characters for them', () => {
  const base = numbered(70_000);
  const edit = (at: number) => base.map((line, i) => (i === at ? 'edited' : line));

  it('are told apart in a diff', () => {
    // These two had the same character once: swapped, they were no change.
    const swapped = [...base];
    [swapped[100], swapped[63_588]] = [base[63_588] as string, base[100] as string];
    const lines = compare(Text.of(base), Text.of(swapped), 'none', 'lines');
    expect(lines.map(({ start1, end1 }) => [start1, end1])).toEqual([
      [100, 101],
      [63_588, 63_589],
    ]);
  });

  it('are told apart in a merge: no side’s change lost', () => {
    const changes = mergeChanges(Text.of(base), Text.of(edit(65_000)), Text.of(edit(69_000)));
    expect(changes.map(({ kind, base: { from } }) => [kind, from])).toEqual([
      ['yours', 65_000],
      ['theirs', 69_000],
    ]);
  });
});

describe('a data file written anew on one line', () => {
  const items = Array.from({ length: 12_000 }, (_, i) => ({ id: i, at: [i * 7, i % 13] }));
  const [was, now] = [JSON.stringify(items, null, 2), JSON.stringify(items)];

  it('is compared soon, its white space the change', () => {
    let parts: readonly unknown[] | undefined;
    const time = took(() => {
      parts = compare(Text.of(was.split('\n')), Text.of([now]))[0]?.parts;
    });
    // 5 to 23 s for files as large (measured), under 0.5 s now.
    expect(time).toBeLessThan(3000);
    expect((parts as unknown[]).length).toBeGreaterThan(12_000);
  });

  it('is read again soon, as it is', () => {
    let text = '';
    // Over 50 s for files as large (measured), 1.5 s at most now.
    expect(
      took(() => {
        text = changed(was, now);
      }),
    ).toBeLessThan(5000);
    expect(text).toBe(now);
  });
});

describe('a large text by its characters', () => {
  const lines = numbered(6000);

  it('has the characters changed in each block of lines', () => {
    const a = lines.join('\n');
    const b = lines.map((line, i) => (i === 10 || i === 5000 ? `${line}!` : line)).join('\n');
    const at = (line: number) =>
      a.indexOf(`line ${String(line)}\n`) + `line ${String(line)}`.length;
    expect(characterChanges(a, b)).toEqual([
      { fromA: at(10), toA: at(10), fromB: at(10), toB: at(10) + 1 },
      { fromA: at(5000), toA: at(5000), fromB: at(5000) + 1, toB: at(5000) + 2 },
    ]);
  });

  it('is all new from an empty one, and gone to one', () => {
    const text = lines.join('\n');
    const all = text.length;
    expect(characterChanges('', text)).toEqual([{ fromA: 0, toA: 0, fromB: 0, toB: all }]);
    expect(characterChanges(text, '')).toEqual([{ fromA: 0, toA: all, fromB: 0, toB: 0 }]);
  });
});
