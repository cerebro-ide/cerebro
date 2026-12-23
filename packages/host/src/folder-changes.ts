// Two folders compared as they are, for Compare Directories: named together where a diff has a
// revision, so what differs between them, and each file's two sides, are asked for as any diff's.

import { join } from 'node:path';
import { readFileBytes, UnreadableFile } from './files.js';
import type { Change } from './git.js';

/**
 * Before the two: the right one's path in the worktree, encoded, a `:`, and the left one's whole
 * path. No ref's name has a `:`.
 */
const FOLDERS = /^folders:([^:]+):(.+)$/s;

/** The left folder's whole path, and the right one's in the worktree, if `from` names two. */
export function foldersIn(from: string): { left: string; right: string } | undefined {
  const [, right, left] = FOLDERS.exec(from) ?? [];
  return right === undefined || left === undefined
    ? undefined
    : { left, right: decodeURIComponent(right) };
}

/** A file's bytes; none where there's no file: nothing there, or a folder (a submodule). */
export async function bytesIfThere(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFileBytes(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      return undefined;
    }
    throw error;
  }
}

/** How many files are read at a time. */
const AT_ONCE = 32;

/**
 * What differs from the left folder to the right one, by the files' names in the worktree: `list`
 * gives a folder's, relative to it. One too large to read is taken as changed.
 */
export async function differingFiles(
  worktree: string,
  { left, right }: { left: string; right: string },
  list: (folder: string) => Promise<string[]>,
): Promise<Change[]> {
  const lists = await Promise.all([list(left), list(join(worktree, right))]);
  const names = [...new Set(lists.flat())].sort();
  const read = (path: string) =>
    bytesIfThere(path).catch((error: unknown) => {
      if (error instanceof UnreadableFile) return error;
      throw error;
    });
  const compare = async (name: string): Promise<Change[]> => {
    const [a, b] = await Promise.all([read(join(left, name)), read(join(worktree, right, name))]);
    const path = `${right}/${name}`;
    if (a === undefined && b === undefined) return [];
    if (a === undefined) return [{ path, status: 'added' }];
    if (b === undefined) return [{ path, status: 'deleted' }];
    const same = a instanceof Uint8Array && b instanceof Uint8Array && Buffer.compare(a, b) === 0;
    return same ? [] : [{ path, status: 'modified' }];
  };
  const changes: Change[] = [];
  for (let i = 0; i < names.length; i += AT_ONCE) {
    changes.push(...(await Promise.all(names.slice(i, i + AT_ONCE).map(compare))).flat());
  }
  return changes;
}
