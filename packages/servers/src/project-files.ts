// A folder's files of some kinds, for a server that looks through them all.

import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** Whether a path ends with one of the extensions (`.md`), whatever its case. */
export const isOf = (extensions: readonly string[], path: string): boolean =>
  extensions.some((extension) => path.toLowerCase().endsWith(extension));

/**
 * A folder's files with one of the extensions: those git has or would take, so not an ignored copy
 * of the project (an agent's worktree in it); without git, all but `node_modules`' and hidden
 * folders'.
 */
export async function projectFiles(
  folder: string,
  extensions: readonly string[],
): Promise<string[]> {
  try {
    const { stdout } = await promisify(execFile)(
      'git',
      [
        ...['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--'],
        ...extensions.map((extension) => `:(icase)*${extension}`),
      ],
      { cwd: folder, maxBuffer: 64 * 1024 * 1024 },
    );
    return [...new Set(stdout.split('\0'))].filter(Boolean).map((path) => join(folder, path));
  } catch {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(
      entries.map(async (entry) => {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          return entry.name === 'node_modules' || entry.name.startsWith('.')
            ? []
            : projectFiles(path, extensions);
        }
        return isOf(extensions, entry.name) ? [path] : [];
      }),
    );
    return found.flat();
  }
}
