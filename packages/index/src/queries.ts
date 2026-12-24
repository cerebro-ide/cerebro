// What the index answers about a worktree, by name: symbols for a search, the definitions of a
// name, and its usages. Name matches, not semantic ones: the UI says so.

import { posix } from 'node:path';
import type { BlobIndex } from './blob-index.js';

export interface Symbol {
  name: string;
  kind: string;
  /** Relative to the worktree, `/`-separated. */
  path: string;
  line: number;
  column: number;
}

export interface Usage {
  path: string;
  line: number;
  column: number;
}

/** Which symbols are asked for: Search Everywhere's Classes, and its filter. */
export interface SymbolsAsked {
  /** At most this many. */
  limit?: number;
  /** Only of these kinds (`class`, `function`, ...). */
  kinds?: readonly string[] | undefined;
  /** None of the files whose paths end so, in lower case (`.py`). */
  without?: readonly string[] | undefined;
}

/**
 * Definitions whose name contains the query, ignoring case: exact names first, then prefixes, then
 * the rest, shorter names before longer, then by path.
 */
export function symbols(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  query: string,
  { limit = 200, kinds, without = [] }: SymbolsAsked = {},
): Symbol[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const found: (Symbol & { rank: number })[] = [];
  for (const [path, blob] of files) {
    if (without.some((end) => path.toLowerCase().endsWith(end))) continue;
    for (const d of index.blobs.get(blob)?.definitions ?? []) {
      if (kinds && !kinds.includes(d.kind)) continue;
      const name = d.name.toLowerCase();
      const at = name.indexOf(q);
      if (at < 0) continue;
      const rank = name === q ? 0 : at === 0 ? 1 : 2;
      found.push({ ...d, path, rank });
    }
  }
  return found
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.name.length - b.name.length ||
        a.path.localeCompare(b.path) ||
        a.line - b.line,
    )
    .slice(0, limit)
    .map(({ name, kind, path, line, column }) => ({ name, kind, path, line, column }));
}

/** Where a name is defined: every definition with exactly that name, by path. */
export function definitions(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  name: string,
): Symbol[] {
  return symbols(index, files, name, { limit: Infinity }).filter((s) => s.name === name);
}

/** The classes (`.`) or ids (`#`) that style sheets have rules for, by name, each with their files. */
export function styleNames(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  mark: '.' | '#',
): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const [path, blob] of files) {
    for (const { kind, name } of index.blobs.get(blob)?.definitions ?? []) {
      if (kind !== 'selector' || !name.startsWith(mark)) continue;
      const paths = found.get(name) ?? [];
      if (paths.at(-1) !== path) found.set(name, [...paths, path]);
    }
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b)));
}

/** Where a name appears: every identifier with exactly that name, by path and position. */
export function usages(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  name: string,
): Usage[] {
  return usagesAs(index, files, () => [name]);
}

/** Where any of the names `namesIn` says of a file appear in it, by path and position. */
function usagesAs(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  namesIn: (path: string) => string[],
): Usage[] {
  const found: Usage[] = [];
  for (const [path, blob] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const there: Usage[] = [];
    for (const name of namesIn(path)) {
      const positions = index.blobs.get(blob)?.identifiers.get(name) ?? [];
      for (let i = 0; i < positions.length; i += 2) {
        there.push({ path, line: positions[i] as number, column: positions[i + 1] as number });
      }
    }
    found.push(...there.sort((a, b) => a.line - b.line || a.column - b.column));
  }
  return found;
}

/** Whether a style sheet is a CSS module, whose classes markup can't name as they're written. */
export const isModule = (sheet: string): boolean => /\.module\.\w+$/.test(sheet);

/**
 * What a file's names of a sheet's classes are kept after: nothing, where markup names them, and what
 * the file imports the sheet by, as a CSS module (`moduleKey`).
 */
function sheetKeys(path: string, sheet: string): string[] {
  const from = posix.relative(posix.dirname(path), sheet);
  const imported = [from.startsWith('.') ? from : `./${from}`, posix.basename(sheet)];
  return isModule(sheet) ? imported : ['', ...imported];
}

/** Where a class or an id that a sheet has a rule for is named (`.button`, `#main`). */
export function styleUsages(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  sheet: string,
  name: string,
): Usage[] {
  return usagesAs(index, files, (path) => sheetKeys(path, sheet).map((key) => `${key}${name}`));
}

/** How many times each of a sheet's is named: the files gone over once, however many names. */
export function styleCounts(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  sheet: string,
  names: ReadonlySet<string>,
): Map<string, number> {
  const counts = new Map([...names].map((name) => [name, 0]));
  for (const [path, blob] of files) {
    const identifiers = index.blobs.get(blob)?.identifiers;
    if (!identifiers || identifiers.size === 0) continue;
    const keys = sheetKeys(path, sheet);
    for (const [name, count] of counts) {
      const there = keys.reduce(
        (sum, key) => sum + (identifiers.get(`${key}${name}`)?.length ?? 0) / 2,
        0,
      );
      counts.set(name, count + there);
    }
  }
  return counts;
}
