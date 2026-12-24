// The files named by links in what an agent writes, in its Chat and its terminal, and by what tools
// print in a terminal.

import { linkAt } from '@cerebro-ide/ui-terminal';
import { hostFor, worktreeHolding } from './environments.js';
import { browse, localPath } from './markdown.js';

/** A place in a file, zero-based. */
export interface FilePlace {
  path: string;
  line: number;
  column: number;
}

/**
 * A file's name and the place after it, as tools and Claude write one (`a.ts:12`, `a.ts:12:5`), as
 * TypeScript does (`a.ts(12,5)`), or as GitHub (`a.ts#L12`); no `place` where none's written.
 */
export function placed(text: string): {
  name: string;
  place?: { line: number; column: number };
} {
  const at = /(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\)|#L(\d+).*)$/.exec(text);
  if (!at) return { name: text };
  const from0 = (n: string | undefined) => Math.max(Number(n ?? 1) - 1, 0);
  return {
    name: text.slice(0, at.index),
    place: { line: from0(at[1] ?? at[3] ?? at[5]), column: from0(at[2] ?? at[4]) },
  };
}

/**
 * The file a link names, and the place in it (`placed`): from a folder, or from the root. A `file:`
 * address may name the computer, as `ls --hyperlink`'s do. A folder's is without the slash it may end
 * in. None for another kind of address.
 */
export function linkedFile(folder: string, address: string): FilePlace | undefined {
  const { name: written, place } = placed(address);
  const name = written.replaceAll('\\', '/').replace(/^file:\/\/[^/]*(\/(?=[a-z]:))?/i, '');
  let path: string | undefined;
  try {
    path = /^([a-z]:)?\//i.test(name) ? decodeURI(name) : localPath(`${folder}/`, name);
  } catch {
    // A `%` that isn't an address's: not one.
  }
  if (path === undefined) return undefined;
  return { path: path.replace(/(?<=[^/:])\/+$/, ''), line: 0, column: 0, ...place };
}

/** Each worktree's files by their names, while they're being read: what's drawn at once reads once. */
const reading = new Map<string, Promise<Map<string, string[]>>>();

async function readFiles(worktree: string): Promise<Map<string, string[]>> {
  return byName(
    ((await hostFor(worktree)?.request('git.files', { path: worktree })) ?? []) as string[],
  );
}

/** Paths by their files' names. */
function byName(paths: readonly string[]): Map<string, string[]> {
  const files = new Map<string, string[]>();
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const same = files.get(name);
    if (same) same.push(path);
    else files.set(name, [path]);
  }
  return files;
}

function filesByName(worktree: string): Promise<Map<string, string[]>> {
  let files = reading.get(worktree);
  if (!files) {
    files = readFiles(worktree).finally(() => reading.delete(worktree));
    reading.set(worktree, files);
  }
  return files;
}

/**
 * The file a text is the name of, as Claude writes one in its replies' code: its path from the
 * folder, or the end of one (`chat.tsx:12`) when a single file of the worktree has it.
 */
export async function namedFile(folder: string, text: string): Promise<FilePlace | undefined> {
  if (linkAt(text, 0)?.end !== text.length) return undefined;
  const at = linkedFile(folder, text);
  if (!at) return undefined;
  const worktree = worktreeHolding(at.path);
  if (worktree === undefined) return undefined;
  let files: Map<string, string[]>;
  try {
    files = await filesByName(worktree);
  } catch {
    // Its host is gone: there's nothing to open it with.
    return undefined;
  }
  const same = (files.get(at.path.slice(at.path.lastIndexOf('/') + 1)) ?? []).map(
    (path) => `${worktree}/${path}`,
  );
  if (same.includes(at.path)) return at;
  const end = at.path.startsWith(`${folder}/`) ? at.path.slice(folder.length) : at.path;
  const ending = same.filter((path) => path.endsWith(end));
  return ending.length === 1 ? { ...at, path: ending[0] as string } : undefined;
}

/**
 * What opens a link in a terminal whose program runs in a folder: a web page in the browser, and a
 * file or a folder, when it's there and in an open project, with `openFile` or `openFolder`. A file
 * that isn't there may be named from elsewhere, as Vitest names a test from its package: the one file whose path ends so.
 */
export async function terminalLink(
  folder: string,
  address: string,
  openFile: (at: FilePlace) => void,
  openFolder?: (path: string) => void,
): Promise<(() => void) | undefined> {
  if (/^https?:/i.test(address)) {
    return () => {
      browse(address);
    };
  }
  const named = linkedFile(folder, address);
  if (!named || worktreeHolding(named.path) === undefined) return undefined;
  let at: FilePlace | undefined;
  try {
    const kind = await hostFor(named.path)?.request('fs.kind', { path: named.path });
    if (kind === 'folder') {
      return (
        openFolder &&
        (() => {
          openFolder(named.path);
        })
      );
    }
    at = kind ? named : await namedFile(folder, address);
  } catch {
    // Its host is gone: there's nothing to open it with.
  }
  return (
    at &&
    (() => {
      openFile(at);
    })
  );
}

/** Part of a stack trace: its text, and the project's file it names a place in, if it does. */
export interface TracePart {
  text: string;
  at?: FilePlace;
}

/**
 * A file and a place in it as a trace has them: `a.ts:12:5`, an address with a dev server's query
 * before its line, TypeScript's `a.ts(12,5)`, and Python's `File "a.py", line 12`.
 */
const TRACED =
  /File "(?<python>[^"\n]+)", line (?<row>\d+)|(?<file>(?:[a-z][\w+-]*:\/\/)?[^\s()'"`<>[\]]+\.\w+)(?:\?[^\s():]*)?(?::(?<line>\d+)(?::(?<column>\d+))?|\((?<l>\d+),(?<c>\d+)\))/gi;

/**
 * The file a trace's path or address is of, from this machine or another: the one whose path is the
 * longest end of it, where one alone has it. A package's, in `node_modules`, is none.
 */
function fileEnding(files: Map<string, string[]>, written: string): string | undefined {
  const path = written.replaceAll('\\', '/').replace(/^[a-z][\w+-]*:\/\/[^/]*/i, '');
  if (path.includes('node_modules/')) return undefined;
  const named = path.split('/').filter((part) => part !== '' && part !== '.');
  const same = files.get(named.at(-1) as string) ?? [];
  // A name alone is one file's only where nothing else was written.
  for (let from = 0; from < Math.max(named.length - 1, 1); from++) {
    const end = named.slice(from).join('/');
    if (same.includes(end)) return end;
    const ending = same.filter((file) => file.endsWith(`/${end}`));
    if (ending.length > 0) return ending.length === 1 ? ending[0] : undefined;
  }
  return undefined;
}

/** A place a trace names: the file's path as it's written there. */
interface Traced {
  written: string;
  line: number;
  /** None where it says the line alone. */
  column?: number;
}

/**
 * Where places in built files come from, by their source maps, each by its place in `traced`: those
 * whose file has a map in the worktree, and whose source is one of its files. A line alone isn't
 * enough: a bundle's has many sources.
 */
async function sourcesOf(
  worktree: string,
  files: Map<string, string[]>,
  traced: readonly Traced[],
): Promise<Map<number, Traced>> {
  const sources = new Map<number, Traced>();
  const host = hostFor(worktree);
  const isBuilt = ({ written, column }: Traced) => column !== undefined && BUILT.test(written);
  if (!host || !traced.some(isBuilt)) return sources;
  const maps = byName((await host.request('sourceMaps.files', { path: worktree })) as string[]);
  // Each map is read once.
  const asked = new Map<string, number[]>();
  for (const [i, place] of traced.entries()) {
    const map = isBuilt(place) ? fileEnding(maps, `${place.written}.map`) : undefined;
    if (map !== undefined) asked.set(map, [...(asked.get(map) ?? []), i]);
  }
  await Promise.all(
    [...asked].map(async ([map, at]) => {
      const places = at.map((i) => traced[i] as Traced);
      const found = (await host.request('sourceMaps.places', {
        path: `${worktree}/${map}`,
        places: places.map(({ line, column }) => ({ line, column })),
      })) as ({ source: string; line: number; column: number } | null)[];
      for (const [n, i] of at.entries()) {
        const place = found[n];
        const file = place && fileEnding(files, place.source);
        if (file) sources.set(i, { written: file, line: place.line, column: place.column });
      }
    }),
  );
  return sources;
}

/** A file a build may have made, with a source map. */
const BUILT = /\.[cm]?js$/i;

/**
 * A stack trace's text in parts, those that name a place in a file of the project's with it
 * (`fileEnding`). One in a built file is where that comes from, by its source map, said after it.
 */
export async function tracedPlaces(worktree: string, trace: string): Promise<TracePart[]> {
  const files = await filesByName(worktree);
  const matches = [...trace.matchAll(TRACED)];
  const traced = matches.map(({ groups }): Traced => {
    const { python, row, file, line, column, l, c } = groups as Record<string, string>;
    const from0 = (n: string) => Math.max(Number(n) - 1, 0);
    const at = column ?? c;
    return {
      written: (python ?? file) as string,
      line: from0((row ?? line ?? l) as string),
      ...(at !== undefined && { column: from0(at) }),
    };
  });
  // A map that can't be read, as a build that's writing them leaves one, says nothing.
  const sources = await sourcesOf(worktree, files, traced).catch(() => new Map<number, Traced>());
  const parts: TracePart[] = [];
  let read = 0;
  for (const [i, found] of matches.entries()) {
    const source = sources.get(i);
    const named = traced[i] as Traced;
    const { written, line, column = 0 } = source ?? named;
    const path = source ? written : fileEnding(files, written);
    if (path === undefined) continue;
    const from = source ? ` → ${path}:${String(line + 1)}:${String(column + 1)}` : '';
    parts.push(
      { text: trace.slice(read, found.index) },
      { text: found[0] + from, at: { path: `${worktree}/${path}`, line, column } },
    );
    read = found.index + found[0].length;
  }
  return [...parts, { text: trace.slice(read) }];
}
