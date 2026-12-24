// A worktree's view of the shared index: each source file's path and the blob hash of its content.
// Committed or staged content has its hash from git's index; files changed in the working tree, and
// untracked ones git doesn't ignore, are hashed as git would store them, so their content is
// parsed too. Only blobs the index hasn't seen are parsed.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Blob, BlobIndex } from './blob-index.js';
import { languageOf, type LanguageId } from './languages.js';
import type { Parsing } from './parsing.js';

/** Runs git with `args` in `cwd`, resolving with its output. */
export type Git = (cwd: string, args: readonly string[]) => Promise<string>;

export interface IndexedWorktree {
  /** Source file paths, relative and `/`-separated, to their blob hashes. */
  files: Map<string, string>;
  /** How many blobs were parsed this time; the rest were in the index already. */
  parsed: number;
}

/** Splits git's NUL-separated output. */
const entries = (output: string) => output.split('\0').filter(Boolean);

/** Hashes files as git would store them, a batch of paths at a time. */
async function hashFiles(worktree: string, paths: readonly string[], git: Git) {
  const hashes = new Map<string, string>();
  for (let i = 0; i < paths.length; i += 500) {
    const batch = paths.slice(i, i + 500);
    const output = await git(worktree, ['hash-object', '--', ...batch]);
    output
      .split('\n')
      .filter(Boolean)
      .forEach((hash, j) => hashes.set(batch[j] as string, hash.trim()));
  }
  return hashes;
}

/** Told how far indexing has got: files done of the total, as each batch is parsed. */
export type Progress = (done: number, total: number) => void;

/** What parses so many files, where not this thread (`parsingThreads`). */
export type ParsingFor = (files: number) => Parsing | undefined;

/** Files parsed between progress reports, and between yields to other work. */
export const BATCH = 100;

/**
 * Indexes a worktree's source files, parsing only the contents the index doesn't have. Every
 * BATCH files it reports progress and yields, so other requests (and the host's other work) aren't
 * held up by a large first indexing. A folder that isn't in a git repository is indexed from the
 * files `outside` lists, when it's given.
 */
export async function indexWorktree(
  index: BlobIndex,
  worktree: string,
  git: Git,
  progress?: Progress,
  outside?: (folder: string) => Promise<string[]>,
  threads?: ParsingFor,
): Promise<IndexedWorktree> {
  let listed: string;
  try {
    listed = await git(worktree, ['ls-files', '-s', '-z']);
  } catch (error) {
    // A folder opened without git: its files as `outside` lists them, each hashed as git would.
    if (!outside || !(error instanceof Error && /not a git repository/i.test(error.message))) {
      throw error;
    }
    const paths = (await outside(worktree)).filter((path) => languageOf(path));
    return parseFiles(
      index,
      worktree,
      await hashFiles(worktree, paths, git),
      git,
      progress,
      threads,
    );
  }
  const files = new Map<string, string>();
  // `<mode> <blob> <stage>\t<path>`; symbolic links (120000) aren't files to parse.
  for (const entry of entries(listed)) {
    const tab = entry.indexOf('\t');
    const [mode, blob] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    if (mode !== '120000' && languageOf(path)) files.set(path, blob as string);
  }
  const deleted = entries(await git(worktree, ['ls-files', '-d', '-z']));
  for (const path of deleted) files.delete(path);
  const changed = [
    ...entries(await git(worktree, ['ls-files', '-m', '-z'])),
    ...entries(await git(worktree, ['ls-files', '--others', '--exclude-standard', '-z'])),
  ].filter((path) => languageOf(path) && !deleted.includes(path));
  for (const [path, hash] of await hashFiles(worktree, changed, git)) files.set(path, hash);
  return parseFiles(index, worktree, files, git, progress, threads);
}

/** A file's text, or undefined when it's gone (deleted since it was listed). */
function readSource(worktree: string, path: string): string | undefined {
  try {
    return readFileSync(join(worktree, path), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Parses the files whose contents the index doesn't have, reporting progress and yielding. What's
 * stored under a hash is always the parse of the content it names: a file is listed and hashed
 * first and read later, and an agent may write it in between, so after a batch is read git hashes
 * its files again, and a file whose hash has changed is left for the next pass. Git's hash is of
 * the content as git stores it (line endings converted), so it's git that hashes, not the host.
 */
async function parseFiles(
  index: BlobIndex,
  worktree: string,
  files: Map<string, string>,
  git: Git,
  progress?: Progress,
  threads?: ParsingFor,
): Promise<IndexedWorktree> {
  // By content: the same at two paths is parsed once.
  const contents = new Map([...files].map(([path, blob]) => [blob, path]));
  const missing = [...contents].filter(([blob]) => !index.has(blob));
  let parsed = 0;
  let next = 0;
  let done = files.size - missing.length;
  const parsing: Parsing = threads?.(missing.length) ?? {
    lanes: 1,
    parse: (sources) =>
      Promise.resolve(sources.map(({ text, language }) => index.parse(text, language))),
    end: () => undefined,
  };
  /** Takes a batch after another, until none is left. */
  const lane = async () => {
    while (next < missing.length) {
      const batch = missing.slice(next, (next += BATCH));
      const read = new Map<string, string>();
      for (const [, path] of batch) {
        const source = readSource(worktree, path);
        if (source !== undefined) read.set(path, source);
      }
      const now = await hashFiles(worktree, [...read.keys()], git);
      const same = [...read].filter(([path]) => now.get(path) === files.get(path));
      const blobs = await parsing.parse(
        same.map(([path, text]) => ({ text, language: languageOf(path) as LanguageId })),
      );
      for (const [i, [path]] of same.entries()) {
        index.blobs.set(files.get(path) as string, blobs[i] as Blob);
      }
      parsed += same.length;
      done += batch.length;
      if (done < files.size) {
        progress?.(done, files.size);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: parsing.lanes }, lane));
  } finally {
    parsing.end();
  }
  progress?.(files.size, files.size);
  return { files, parsed };
}
