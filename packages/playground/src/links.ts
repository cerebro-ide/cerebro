// The files named by links in what an agent writes, in its Chat and its terminal, and by what tools
// print in a terminal.

import { hostFor, worktreeHolding } from './environments.js';
import { browse, localPath } from './markdown.js';

/** A place in a file, zero-based. */
export interface FilePlace {
  path: string;
  line: number;
  column: number;
}

/**
 * The file a link names, and the place in it: from a folder, or from the root, its line as tools and
 * Claude write one (`a.ts:12`, `a.ts:12:5`), as TypeScript does (`a.ts(12,5)`), or as GitHub
 * (`a.ts#L12`). None for another kind of address.
 */
export function linkedFile(folder: string, address: string): FilePlace | undefined {
  const at = /(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\)|#L(\d+).*)$/.exec(address);
  const name = address
    .slice(0, at?.index)
    .replaceAll('\\', '/')
    .replace(/^file:\/\/(\/(?=[a-z]:))?/i, '');
  let path: string | undefined;
  try {
    path = /^([a-z]:)?\//i.test(name) ? decodeURI(name) : localPath(`${folder}/`, name);
  } catch {
    // A `%` that isn't an address's: not one.
  }
  if (path === undefined) return undefined;
  const [line, column] = [at?.[1] ?? at?.[3] ?? at?.[5], at?.[2] ?? at?.[4]];
  return { path, line: Number(line ?? 1) - 1, column: Number(column ?? 1) - 1 };
}

/**
 * What opens a link in a terminal whose program runs in a folder: a web page in the browser, and a
 * file, when it's there and in an open project, with `openFile`.
 */
export async function terminalLink(
  folder: string,
  address: string,
  openFile: (at: FilePlace) => void,
): Promise<(() => void) | undefined> {
  if (/^https?:/i.test(address)) {
    return () => {
      browse(address);
    };
  }
  const at = linkedFile(folder, address);
  if (!at || worktreeHolding(at.path) === undefined) return undefined;
  try {
    if (!(await hostFor(at.path)?.request('fs.exists', { path: at.path }))) return undefined;
  } catch {
    // Its host is gone: there's nothing to open it with.
    return undefined;
  }
  return () => {
    openFile(at);
  };
}
