// The file system, next to the repos: listing a folder for the project tree, reading and writing a
// file for the editor.

import type { Dirent } from 'node:fs';
import { dirname } from 'node:path';
import {
  cp,
  mkdir,
  open,
  readdir,
  rename,
  stat,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { decodeFile, encodeFile, isBinary, type Decoded } from './encoding.js';

export interface Entry {
  name: string;
  /** The entry's path: the folder's and its name, with `/` between, as git writes paths. */
  path: string;
  kind: 'file' | 'directory';
  /** The folders between the one listed and this one, when asked to leave them out (`src/main`). */
  above?: string;
  /** A file's size in bytes and when it was last changed, when asked for and it can be read. */
  size?: number;
  modified?: number;
}

/** Never listed: git's own folder. */
const HIDDEN = new Set(['.git']);

/**
 * A path with `/` between its parts, on every OS, as git writes paths (Windows takes either), so
 * paths from git and from the file system compare equal.
 */
export function toSlashes(path: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? path.replaceAll('\\', '/') : path;
}

/**
 * A folder's entries: folders first, then files, each by name ignoring case, as IntelliJ sorts; with
 * `details`, each file's size and time; `compact`, a folder with nothing but another folder in it
 * given as the innermost one, `above` it the names of those left out.
 */
export async function listFolder(
  folder: string,
  { details = false, compact = false }: { details?: boolean; compact?: boolean } = {},
): Promise<Entry[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  const base = toSlashes(folder).replace(/\/+$/, '');
  const listed = await Promise.all(
    entries
      .filter((e) => !HIDDEN.has(e.name))
      .map(async (e): Promise<Entry> => {
        const path = `${folder}/${e.name}`;
        const kind = (await isFolder(e, path)) ? 'directory' : 'file';
        const entry: Entry = { name: e.name, path: `${base}/${e.name}`, kind };
        if (kind === 'directory') {
          const inner = compact ? await onlyFolders(path) : [];
          const name = inner.at(-1);
          if (name === undefined) return entry;
          return {
            name,
            path: [entry.path, ...inner].join('/'),
            kind,
            above: [entry.name, ...inner.slice(0, -1)].join('/'),
          };
        }
        if (!details) return entry;
        // A broken link, or a file gone since: listed without them.
        const about = await stat(path).catch(() => undefined);
        return about ? { ...entry, size: about.size, modified: about.mtimeMs } : entry;
      }),
  );
  return listed.sort(
    (a, b) =>
      Number(a.kind === 'file') - Number(b.kind === 'file') || compare(shownName(a), shownName(b)),
  );
}

// One collator: `localeCompare` with options takes some fifty times as long (measured on 5,000).
const { compare } = new Intl.Collator(undefined, { sensitivity: 'base' });

/** An entry's path from the folder listed: its name, after the folders above it left out. */
export const shownName = ({ above, name }: Entry): string =>
  above === undefined ? name : `${above}/${name}`;

/** The folders in `path` that are each all there is in the one before; links aren't followed. */
async function onlyFolders(path: string): Promise<string[]> {
  // One that can't be read says why when it's opened.
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  const [only, ...others] = entries.filter((e) => !HIDDEN.has(e.name));
  if (!only?.isDirectory() || others.length > 0) return [];
  return [only.name, ...(await onlyFolders(`${path}/${only.name}`))];
}

/** Whether an entry is a folder, or a link to one; a broken link is a file. */
async function isFolder(entry: Dirent, path: string): Promise<boolean> {
  if (!entry.isSymbolicLink()) return entry.isDirectory();
  return stat(path).then(
    (target) => target.isDirectory(),
    () => false,
  );
}

/** The largest file the editor opens, in bytes. */
export const MAX_FILE_SIZE = 10 * 1024 * 1024;

/** Why a file isn't opened as text. */
export class UnreadableFile extends Error {
  constructor(
    readonly reason: 'binary' | 'too large',
    path: string,
  ) {
    super(reason === 'binary' ? `${path} is a binary file` : `${path} is too large to open`);
    this.name = 'UnreadableFile';
  }
}

/** What changes when a file's written: its time and size, to tell whether to read it again. */
export async function fileStamp(path: string): Promise<string> {
  const { mtimeMs, size } = await stat(path);
  return `${String(mtimeMs)}-${String(size)}`;
}

/** A file's bytes, as an image viewer shows them; one over MAX_FILE_SIZE isn't read. */
export async function readFileBytes(path: string): Promise<Uint8Array> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    if (size > MAX_FILE_SIZE) throw new UnreadableFile('too large', path);
    const bytes = new Uint8Array(size);
    // Until the end: a file that shrank since its size was read (an agent rewriting it) has fewer.
    let length = 0;
    while (length < size) {
      const { bytesRead } = await file.read(bytes, length, size - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return length === size ? bytes : bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}

/**
 * A text file's contents, with its byte order mark if it has one, so it's saved with it, and the
 * encoding they're in: `chosen`, if it isn't Unicode. A file with a NUL byte in its first 8 KB is
 * binary, as git decides, unless it's UTF-16; one over MAX_FILE_SIZE isn't read.
 */
export async function readEncodedFile(path: string, chosen?: string): Promise<Decoded> {
  const bytes = await readFileBytes(path);
  if (isBinary(bytes)) throw new UnreadableFile('binary', path);
  return decodeFile(bytes, chosen);
}

/** A text file's contents alone. */
export const readTextFile = async (path: string): Promise<string> =>
  (await readEncodedFile(path)).text;

/**
 * An editor's text as the file at `path` is written, for git to compare with its versions: in
 * UTF-8 when the file can't be read, or its encoding hasn't all of the text. `chosen`: the encoding
 * chosen for it, as `readEncodedFile` takes it.
 */
export async function textAsWritten(
  path: string,
  text: string,
  chosen?: string,
): Promise<string | Uint8Array> {
  try {
    return encodeFile(text, (await readEncodedFile(path, chosen)).encoding);
  } catch {
    return text;
  }
}

/**
 * Lines of files, from 0, for each file asked: empty where the file, or the line, can't be read. One
 * file after another: there may be more of them than can be open at once.
 */
export async function linesOf(
  files: readonly { path: string; lines: readonly number[] }[],
): Promise<string[][]> {
  const found: string[][] = [];
  for (const { path, lines } of files) {
    const text = await readTextFile(path).catch(() => '');
    const all = text.split(/\r\n|\r|\n/);
    found.push(lines.map((line) => all[line] ?? ''));
  }
  return found;
}

/**
 * Whether a file or folder is there: false when it, or a folder on its path, isn't; an error when
 * that can't be told (no permission).
 */
export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

/** What's at a path; nothing when there's nothing. */
export async function kindOf(path: string): Promise<'file' | 'folder' | null> {
  if (!(await exists(path))) return null;
  return (await stat(path)).isDirectory() ? 'folder' : 'file';
}

/** Fails (EEXIST) when a file or folder is at `path`. */
async function notThere(path: string): Promise<void> {
  if (await exists(path)) {
    throw Object.assign(new Error(`EEXIST: already exists, '${path}'`), { code: 'EEXIST' });
  }
}

/**
 * Makes an empty file, or a folder, and the folders on its path, as IntelliJ's New File and New
 * Directory do with a name like `a/b.ts`: an error (EEXIST) when it's there already, never over it.
 */
export async function createEntry(path: string, kind: 'file' | 'directory'): Promise<void> {
  await notThere(path);
  await mkdir(kind === 'directory' ? path : dirname(path), { recursive: true });
  if (kind === 'file') await writeFile(path, '', { flag: 'wx' });
}

/**
 * Makes a new scratch file of `text` in `folder` (made if it isn't there), its name as IntelliJ's
 * (ScratchFileCreator, read from its source): `scratch`, or `scratch_` and the lowest number no
 * file there has, whatever its extension, then the language's extension. Its path.
 */
export async function createScratch(folder: string, extension: string, text = ''): Promise<string> {
  await mkdir(folder, { recursive: true });
  const taken = new Set<number>();
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf('.');
    const name = (dot > 0 ? entry.name.slice(0, dot) : entry.name).toLowerCase();
    if (name === 'scratch') taken.add(0);
    else if (/^scratch_\d+$/.test(name)) taken.add(Number(name.slice('scratch_'.length)));
  }
  let number = 0;
  while (taken.has(number)) number++;
  const path = `${folder}/scratch${number === 0 ? '' : `_${String(number)}`}.${extension}`;
  await writeFile(path, text, { flag: 'wx' });
  return path;
}

/**
 * The files under a folder, at any depth: not git's folder's, nor installed packages'
 * (`node_modules`), which nothing refers to by a relative path.
 */
export async function filesUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => toSlashes(`${entry.parentPath}/${entry.name}`))
    .filter(
      (path) =>
        !path
          .slice(folder.length)
          .split('/')
          .some((part) => SKIPPED.has(part)),
    )
    .sort();
}

/** Never looked in by `filesUnder`. */
const SKIPPED = new Set(['.git', 'node_modules']);

/**
 * Renames or moves a file or folder, as IntelliJ's Rename and Move in the Project view: an error
 * (EEXIST) when `to` is there already, unless asked to go `over` a file there (a rename on Linux
 * and macOS would replace one unasked).
 */
export async function renameEntry(path: string, to: string, over = false): Promise<void> {
  if (!over) await notThere(to);
  await mkdir(dirname(to), { recursive: true });
  await rename(path, to);
}

/**
 * Copies a file or folder to `to`, making the folders on its way, as IntelliJ's Copy in the Project
 * view: an error (EEXIST) when `to` is there already, unless asked to go `over` it (a folder's
 * files then join it, those of the same name replaced). Never into itself, in IntelliJ's words.
 */
export async function copyEntry(path: string, to: string, over = false): Promise<void> {
  if (to.startsWith(`${path}/`)) {
    throw new Error(
      dirname(to) === path
        ? 'Cannot place directory into itself.'
        : 'Cannot place directory into its subdirectory.',
    );
  }
  if (!over) await notThere(to);
  await mkdir(dirname(to), { recursive: true });
  await cp(path, to, { recursive: true, force: over, errorOnExist: !over });
}

/** Saves a file, text as UTF-8, over what's there; the file must exist, so a typo makes none. */
export async function writeTextFile(
  path: string,
  content: string | Uint8Array,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const file = await open(path, 'r+');
  try {
    await empty(file, platform);
    await file.writeFile(content);
  } finally {
    await file.close();
  }
}

/** How long a save waits for another process to let go of the file's mapping, in milliseconds. */
export const MAPPED_WAIT = 2000;

/** How often a save tries again while the file is mapped, in milliseconds. */
const MAPPED_RETRY = 10;

/**
 * Empties a file to save over it. Windows doesn't resize a file another process has mapped into
 * memory (Microsoft's SetEndOfFile docs), and git maps a file over 32 KB while it reads it: the
 * Local History's `git add --all`, or an agent's. Measured on Windows: 37 saves of 300 of a 2 MB
 * file failed beside the Local History's records. Node calls that error UNKNOWN (libuv has no
 * name for ERROR_USER_MAPPED_FILE), so on Windows an UNKNOWN is tried again until `wait` is over.
 */
export async function empty(
  file: Pick<FileHandle, 'truncate'>,
  platform: NodeJS.Platform = process.platform,
  wait = MAPPED_WAIT,
): Promise<void> {
  const until = performance.now() + wait;
  for (;;) {
    try {
      await file.truncate(0);
      return;
    } catch (error) {
      const mapped = platform === 'win32' && (error as NodeJS.ErrnoException).code === 'UNKNOWN';
      if (!mapped || performance.now() >= until) throw error;
      await sleep(MAPPED_RETRY);
    }
  }
}
