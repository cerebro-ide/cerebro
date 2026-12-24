// What the index answers about a worktree, by name: symbols for a search, the definitions of a
// name, and its usages. Name matches, not semantic ones: the UI says so.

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

/**
 * Definitions whose name contains the query, ignoring case: exact names first, then prefixes, then
 * the rest, shorter names before longer, then by path. At most `limit`; only of these `kinds`
 * (`class`, `function`, ...), when given: Search Everywhere's Classes.
 */
export function symbols(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  query: string,
  limit = 200,
  kinds?: readonly string[],
): Symbol[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const found: (Symbol & { rank: number })[] = [];
  for (const [path, blob] of files) {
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
  return symbols(index, files, name, Infinity).filter((s) => s.name === name);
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
  const found: Usage[] = [];
  for (const [path, blob] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const positions = index.blobs.get(blob)?.identifiers.get(name) ?? [];
    for (let i = 0; i < positions.length; i += 2) {
      found.push({ path, line: positions[i] as number, column: positions[i + 1] as number });
    }
  }
  return found;
}

/** How many times each of some names appears: the files gone over once, however many names. */
export function usageCounts(
  index: BlobIndex,
  files: ReadonlyMap<string, string>,
  names: ReadonlySet<string>,
): Map<string, number> {
  const counts = new Map([...names].map((name) => [name, 0]));
  for (const blob of files.values()) {
    const identifiers = index.blobs.get(blob)?.identifiers;
    for (const [name, count] of counts) {
      counts.set(name, count + (identifiers?.get(name)?.length ?? 0) / 2);
    }
  }
  return counts;
}
