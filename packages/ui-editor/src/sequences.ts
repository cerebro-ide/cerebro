// What changed between two texts, for the diff, the merge and a file read again: by lines, words or
// characters, with CodeMirror's `diff`. It finds the fewest changes there are, however long that
// takes: with little in common, 5 to 23 seconds for a file's diff and over 50 for reading it again
// (measured 2026-12-25: a lock file in a new format, data files written anew on one line), the window
// frozen. So it's told to give up, and what it leaves then is cut into pieces, compared one by one.

import { diff } from '@codemirror/merge';

/** What's different: from `fromA` to `toA` in one is from `fromB` to `toB` in the other. */
export interface SequenceChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

/**
 * How many changes deep `diff` looks for the fewest. Of 11,200 changed files in Cerebro's and
 * ag-charts' histories, none came out different for it (measured; 10 of Cerebro's did at 2,000).
 */
const LIMIT = { scanLimit: 5000 };

/** The characters items are given: past the ASCII ones, and short of the surrogates. */
const FIRST = 0x100;
const LAST = 0xd7ff;

/**
 * Each item as one character, for `diff`: those on both sides one each, and the rest, which match
 * nothing, one for each side. Undefined with none on both, so nothing to look for, or more than there
 * are characters.
 */
function encode(a: readonly string[], b: readonly string[]): [string, string] | undefined {
  const inA = new Set(a);
  const codes = new Map<string, string>();
  for (const item of b) {
    if (inA.has(item) && !codes.has(item)) {
      codes.set(item, String.fromCharCode(FIRST + codes.size));
    }
  }
  if (codes.size === 0 || codes.size > LAST - FIRST + 1) return undefined;
  const coded = (items: readonly string[], other: string) =>
    items.map((item) => codes.get(item) ?? other).join('');
  return [coded(a, 'a'), coded(b, 'b')];
}

/**
 * The changes from `a` to `b`, sequences of lines or words. What `diff` leaves as one large change on
 * giving up is cut at the items there's one of on each side of it, in the same order in both, and
 * what's between them compared piece by piece, as git's patience diff. With none to cut at, it stays
 * one change: coarser than it could be, never wrong.
 */
export function changesBetween(a: readonly string[], b: readonly string[]): SequenceChange[] {
  if (a.length + b.length === 0) return [];
  const coded = encode(a, b);
  const found = coded
    ? diff(...coded, LIMIT)
    : [{ fromA: 0, toA: a.length, fromB: 0, toB: b.length }];
  return found.flatMap(({ fromA, toA, fromB, toB }) => {
    const change = { fromA, toA, fromB, toB };
    // It gives up only on what takes that many: a smaller change is as it should be.
    if (toA - fromA + (toB - fromB) < LIMIT.scanLimit) return [change];
    const [itemsA, itemsB] = [a.slice(fromA, toA), b.slice(fromB, toB)];
    const anchors = anchorsOf(itemsA, itemsB);
    if (anchors.length === 0) return [change];
    const pieces: SequenceChange[] = [];
    let [startA, startB] = [0, 0];
    for (const [endA, endB] of [...anchors, [itemsA.length, itemsB.length] as const]) {
      const between = changesBetween(itemsA.slice(startA, endA), itemsB.slice(startB, endB));
      for (const piece of between) pieces.push(shifted(piece, fromA + startA, fromB + startB));
      [startA, startB] = [endA + 1, endB + 1];
    }
    return pieces;
  });
}

const shifted = (change: SequenceChange, a: number, b: number): SequenceChange => ({
  fromA: change.fromA + a,
  toA: change.toA + a,
  fromB: change.fromB + b,
  toB: change.toB + b,
});

/** Where each item is that there's one of; -1 for one there's more of. */
function single(items: readonly string[]): Map<string, number> {
  const at = new Map<string, number>();
  for (const [i, item] of items.entries()) at.set(item, at.has(item) ? -1 : i);
  return at;
}

/** The most items there's one of on each side that are in the same order in both, by their places. */
function anchorsOf(a: readonly string[], b: readonly string[]): (readonly [number, number])[] {
  interface Link {
    place: readonly [number, number];
    before: Link | undefined;
  }
  const inB = single(b);
  // The longest rising run of places in `b`: the last link of the best run of each length so far.
  const ends: Link[] = [];
  for (const [item, i] of single(a)) {
    const j = inB.get(item) ?? -1;
    if (i < 0 || j < 0) continue;
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((ends[middle] as Link).place[1] < j) low = middle + 1;
      else high = middle;
    }
    ends[low] = { place: [i, j], before: ends[low - 1] };
  }
  const anchors: (readonly [number, number])[] = [];
  for (let link = ends.at(-1); link; link = link.before) anchors.push(link.place);
  return anchors.reverse();
}

/** The changes between two texts cut into pieces, as offsets in the texts. */
function byPieces(a: readonly string[], b: readonly string[]): SequenceChange[] {
  // Pushed to, not copied at each piece: a rewritten block of 2,000 lines took seconds.
  const starts = (pieces: readonly string[]) => {
    const at = [0];
    let end = 0;
    for (const piece of pieces) at.push((end += piece.length));
    return at;
  };
  const [atA, atB] = [starts(a), starts(b)];
  return changesBetween(a, b).map((c) => ({
    fromA: atA[c.fromA] as number,
    toA: atA[c.toA] as number,
    fromB: atB[c.fromB] as number,
    toB: atB[c.toB] as number,
  }));
}

/** Words, runs of white space, and each other character, as IntelliJ's `ByWord` splits text. */
const WORDS = /[\p{L}\p{N}_]+|\s+|[^]/gu;
const LINES = /[^\n]*\n|[^\n]+/g;
const cut = (text: string, by: RegExp): readonly string[] => text.match(by) ?? [];

/** The changes from `a` to `b` by whole words, as offsets. */
export const wordChanges = (a: string, b: string) => byPieces(cut(a, WORDS), cut(b, WORDS));

/** The most text, both sides', compared by its characters. */
const BY_CHARACTER = 50_000;

/**
 * The changes from `a` to `b` by characters, as offsets. In more text than can be compared so at once,
 * those of each block of lines changed; and in a block with as much, its words.
 */
export function characterChanges(a: string, b: string): SequenceChange[] {
  const small = (textA: string, textB: string) => textA.length + textB.length <= BY_CHARACTER;
  const characters = (textA: string, textB: string) =>
    diff(textA, textB, LIMIT).map((change) => shifted(change, 0, 0));
  if (small(a, b)) return characters(a, b);
  return byPieces(cut(a, LINES), cut(b, LINES)).flatMap(({ fromA, toA, fromB, toB }) => {
    const [textA, textB] = [a.slice(fromA, toA), b.slice(fromB, toB)];
    const changes = (small(textA, textB) ? characters : wordChanges)(textA, textB);
    return changes.map((change) => shifted(change, fromA, fromB));
  });
}
