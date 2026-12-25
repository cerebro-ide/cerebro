// What of a file goes into the next commit: all of it, none, or some of its changes, as IntelliJ's
// partial commits. A change left out is known by its lines as last committed, which don't move as the
// file's edited: it stays out, however its lines go on changing. One with a line for each it had, or
// only lines added, can go in by the line, as Rollback Lines takes them; any other is all in or out.

import { Text } from '@codemirror/state';
import { compare, type LineRange } from './compare.js';

/** A change that isn't all in: the lines it's in place of, and its own, each with whether it goes in. */
export interface CommitPart {
  start1: number;
  end1: number;
  lines: [text: string, goes: boolean][];
}

/**
 * What goes into the commit: all of the file (true), none of it (false), or all but what's left out
 * of `parts`, in the file as committed that `base` is a digest of.
 */
export type Committing = boolean | { base: string; parts: CommitPart[] };

/** A change, and whether it goes in: undefined where only some of its lines do (`lines`, each). */
export interface CommitChange extends LineRange {
  goes: boolean | undefined;
  lines: boolean[];
}

/** Lines of a side: the file as committed (`a`), or as it is (`b`); from 0, the last included. */
export interface CommitLines {
  side: 'a' | 'b';
  first: number;
  last: number;
}

/** A text's lines, for the comparison: as an editor has them, whatever their line breaks. */
export const textOf = (text: string): Text => Text.of(text.split(/\r\n?|\n/));

/** A short digest of a text, to know it again (FNV-1a, and its length). */
function digestOf(text: Text): string {
  let hash = 0x811c9dc5;
  for (const char of text.toString()) {
    hash = Math.imul(hash ^ (char.codePointAt(0) as number), 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}.${String(text.length)}`;
}

/** The changes, whole lines each: as an editor marks them. */
const changedLines = (a: Text, b: Text) => compare(a, b, 'none', 'lines');

/** Whether each of a change's lines can go in without the others. */
const byLine = ({ start1, end1, start2, end2 }: LineRange) =>
  start1 === end1 || end1 - start1 === end2 - start2;

/** Whether two changes are in place of the same lines, or of lines beside each other. */
const touches = (a: { start1: number; end1: number }, b: { start1: number; end1: number }) =>
  a.start1 <= b.end1 && b.start1 <= a.end1;

const goesOf = (lines: readonly boolean[], none: boolean): boolean | undefined =>
  lines.length === 0 ? none : lines.every((goes) => goes === lines[0]) ? lines[0] : undefined;

/** Whether each line in `now` goes in, from what was said of the lines in its place before. */
function carried(before: CommitPart['lines'], now: readonly string[]): boolean[] {
  const was = before.map(([, goes]) => goes);
  const goes: boolean[] = [];
  let line = 0;
  for (const { start1, end1, start2, end2 } of changedLines(
    Text.of(before.length === 0 ? [''] : before.map(([text]) => text)),
    Text.of(now),
  )) {
    goes.push(...was.slice(line, start1));
    // Edited, a line stays as it was; a new one stays out, not having been chosen.
    for (let i = start2; i < end2; i++) {
      goes.push(end1 - start1 === end2 - start2 && was[start1 + i - start2] === true);
    }
    line = end1;
  }
  goes.push(...was.slice(line));
  return goes;
}

/** The file's changes since `base`, each with whether it goes into the commit. */
export function commitChanges(base: Text, now: Text, committing: Committing): CommitChange[] {
  const known = typeof committing === 'object' && committing.base === digestOf(base);
  return changedLines(base, now).map(({ start1, end1, start2, end2 }) => {
    const change = { start1, end1, start2, end2 };
    const all = (goes: boolean) => ({
      ...change,
      goes,
      lines: Array.from({ length: end2 - start2 }, () => goes),
    });
    // Committed since by someone else, what was left out can't be told from the rest: none goes in.
    if (!known) return all(committing === true);
    const parts = committing.parts.filter((part) => touches(part, change));
    if (parts.length === 0) return all(true);
    if (start2 === end2) return all(false);
    const lines = carried(
      parts.flatMap((part) => part.lines),
      Array.from({ length: end2 - start2 }, (_, i) => now.line(start2 + i + 1).text),
    );
    const goes = goesOf(lines, false);
    return goes === undefined && !byLine(change) ? all(false) : { ...change, goes, lines };
  });
}

/** Whether a change has any of these lines; where it has none on their side, the one it's by. */
export function changeHas(change: LineRange, { side, first, last }: CommitLines): boolean {
  const [start, end] = side === 'a' ? [change.start1, change.end1] : [change.start2, change.end2];
  return start <= last && Math.max(end, start + 1) > first;
}

/** What goes in once these lines of the changes do, or don't: each change's that can't be told apart, all. */
export function commitWith(
  base: Text,
  now: Text,
  committing: Committing,
  chosen: readonly CommitLines[],
  goes: boolean,
): Committing {
  const changes = commitChanges(base, now, committing).map((change) => {
    const on = chosen.filter((lines) => changeHas(change, lines));
    if (on.length === 0) return change;
    const { start1, end1, start2 } = change;
    const lines = change.lines.map((was, i) => {
      const its = byLine(change)
        ? on.some(({ side, first, last }) => {
            const line = side === 'b' ? start2 + i : start1 + (start1 === end1 ? 0 : i);
            return first <= line && line <= last;
          })
        : true;
      return its ? goes : was;
    });
    return { ...change, lines, goes: goesOf(lines, goes) };
  });
  const out = changes.filter((change) => change.goes !== true);
  if (out.length === 0) return true;
  if (changes.every((change) => change.goes === false)) return false;
  return {
    base: digestOf(base),
    parts: out.map(({ start1, end1, start2, lines }) => ({
      start1,
      end1,
      lines: lines.map((line, i) => [now.line(start2 + i + 1).text, line]),
    })),
  };
}

/** A text's lines, each with the line break after it: none after the last. */
const broken = (text: string) =>
  [...text.matchAll(/([^\r\n]*)(\r\n?|\n|$)/g)]
    .slice(0, textOf(text).lines)
    .map(([, line = '', end = '']) => ({ line, end }));

/** The file as the commit has it: as last committed, with the changes that go in. */
export function committedWith(base: string, now: string, committing: Committing): string {
  const [was, is] = [broken(base), broken(now)];
  const lines: { line: string; end: string }[] = [];
  let line = 0;
  for (const change of commitChanges(textOf(base), textOf(now), committing)) {
    const { start1, end1, start2, end2 } = change;
    // An unchanged line is as it is, for its line break.
    lines.push(...is.slice(line, start2));
    if (change.goes === true) lines.push(...is.slice(start2, end2));
    else if (change.goes === false) lines.push(...was.slice(start1, end1));
    else {
      change.lines.forEach((goes, i) => {
        if (goes) lines.push(is[start2 + i] as (typeof is)[number]);
        else if (start1 < end1) lines.push(was[start1 + i] as (typeof was)[number]);
      });
    }
    line = end2;
  }
  lines.push(...is.slice(line));
  // One that was followed may be the last here.
  return lines.map(({ line, end }, i) => (i < lines.length - 1 ? line + end : line)).join('');
}
