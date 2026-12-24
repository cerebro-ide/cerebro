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
  const files = new Map<string, string[]>();
  const paths = ((await hostFor(worktree)?.request('git.files', { path: worktree })) ??
    []) as string[];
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
