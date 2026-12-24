// Local History, as IntelliJ's: the worktree's files as they were, recorded as they change, with
// what changed them, to compare with and revert to; whatever git does or doesn't have.
//
// Each record is a snapshot of the worktree (turns.ts's: every file git doesn't ignore, made
// through a copy of the index), after the one before it, so the records are a chain of commits
// kept by one ref in the worktree's own namespace, and a file's history is `git log` of it. A
// record is made only when something changed since the last, except a label put by the user.
// Records are made one after another, per worktree.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import { decodeFile } from './encoding.js';
import {
  bytesAt,
  gitBytes,
  GitError,
  listChangesBetween,
  parseNameStatus,
  type Change,
  type Git,
  type GitBytes,
} from './git.js';
import { IDENTITY, snapshot } from './turns.js';

/** The worktree's latest record; each after the one before it. */
export const HISTORY = 'refs/worktree/cerebro/history';

/** A file's version, as recorded. */
export interface Revision {
  /** The record's commit. */
  commit: string;
  /** When it was recorded, in milliseconds. */
  time: number;
  /** What made it ("Rollback", "External change", a label the user put); empty for a save. */
  label: string;
  /** Whether the user put the label: it's in every file's history. */
  put: boolean;
  /** The file's name in it, where that was another: it's been renamed since. */
  name?: string;
}

/** Paths as they are, not patterns: a file named `*.ts` is just that file. */
const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };

/** Each worktree's records under way, one after another. */
const queues = new Map<string, Promise<unknown>>();

/** Runs `task` after the worktree's records under way. */
function queued<T>(worktree: string, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(worktree) ?? Promise.resolve()).then(task, task);
  queues.set(
    worktree,
    next.catch(() => undefined),
  );
  return next;
}

/** The worktree's latest record; undefined before the first. */
async function latest(worktree: string, run: Git): Promise<string | undefined> {
  try {
    return (await run(worktree, ['rev-parse', '--verify', '--quiet', HISTORY])).trim();
  } catch {
    return undefined;
  }
}

/**
 * Records the worktree's files as they are, labelled: only if they changed since the last record,
 * unless `always` (a label the user puts). The first record is the files as they were found, with
 * no label but the user's. Resolves with the record's commit, or undefined if none was made.
 */
export function record(
  worktree: string,
  label: string,
  run: Git,
  options: { always?: boolean; now?: () => number } = {},
): Promise<string | undefined> {
  return queued(worktree, async () => {
    const last = await latest(worktree, run);
    const time = (options.now ?? Date.now)();
    const put = options.always === true;
    const message = { label: last === undefined && !put ? '' : label, time, put };
    const commit = await snapshot(worktree, last, JSON.stringify(message), run);
    if (last !== undefined && !put) {
      const [now, before] = (
        await run(worktree, ['rev-parse', `${commit}^{tree}`, `${last}^{tree}`])
      )
        .trim()
        .split('\n');
      if (now === before) return undefined;
    }
    await run(worktree, ['update-ref', HISTORY, commit]);
    return commit;
  });
}

/** A record's commit of `tree`, after `parent` (if any). */
async function commit(
  worktree: string,
  tree: string,
  parent: string | undefined,
  message: Omit<Revision, 'commit'>,
  run: Git,
): Promise<string> {
  const parents = parent === undefined ? [] : ['-p', parent];
  const args = [...IDENTITY, 'commit-tree', tree, ...parents, '-m', JSON.stringify(message)];
  return (await run(worktree, args)).trim();
}

let indexes = 0;

/** `tree` with the file at `path` (which it has) as `blob`. */
async function withBlob(
  worktree: string,
  tree: string,
  path: string,
  blob: string,
  mode: string,
  run: Git,
): Promise<string> {
  const index = join(tmpdir(), `cerebro-history-${String(process.pid)}-${String(++indexes)}`);
  const env = { ...LITERAL, GIT_INDEX_FILE: index };
  try {
    await run(worktree, ['read-tree', tree], env);
    await run(worktree, ['update-index', '--cacheinfo', `${mode},${blob},${path}`], env);
    return (await run(worktree, ['write-tree'], env)).trim();
  } finally {
    await rm(index, { force: true });
  }
}

/**
 * Records a file Cerebro saved, after the save, so a save doesn't wait for a record of the whole
 * worktree (a dozen git processes) before it writes: with the text saved, `after`, whatever's on
 * disk by then. `before` is what the file had before the save (their bytes, as the file's written):
 * if the last record doesn't have it (it changed outside Cerebro since, or there's no record yet),
 * it's recorded first, as `recording` would have before the change.
 */
export function recordSave(
  worktree: string,
  path: string,
  texts: { before: string | Uint8Array; after: string | Uint8Array },
  label: string,
  run: Git,
  now: () => number = Date.now,
): Promise<void> {
  return queued(worktree, async () => {
    const last = await latest(worktree, run);
    const treeOf = async (commit: string) =>
      (await run(worktree, ['rev-parse', `${commit}^{tree}`])).trim();
    const found = await treeOf(await snapshot(worktree, last, '', run));
    const blobOf = async (text: string | Uint8Array) =>
      (
        await run(worktree, ['hash-object', '-w', '--stdin', `--path=${path}`], LITERAL, text)
      ).trim();
    // The file's mode, if git doesn't ignore it.
    const [mode, , onDisk] = (await run(worktree, ['ls-tree', found, '--', path], LITERAL)).split(
      /\s/,
    );
    /** The files as found, with the saved one as `blob`. */
    const treeWith = (blob: string) =>
      blob === onDisk ? found : withBlob(worktree, found, path, blob, mode as string, run);
    let tree = found;
    let parent = last;
    if (mode !== undefined && mode !== '') {
      // As saved: it may have been saved again since, or changed outside Cerebro.
      const after = await blobOf(texts.after);
      tree = await treeWith(after);
      const before = await blobOf(texts.before);
      const had =
        last === undefined
          ? undefined
          : await run(worktree, ['rev-parse', '--verify', '--quiet', `${last}:${path}`]).then(
              (output) => output.trim(),
              () => undefined,
            );
      if (had !== before) {
        const was = before === after ? tree : await treeWith(before);
        const label = last === undefined ? '' : 'External change';
        parent = await commit(worktree, was, last, { label, time: now(), put: false }, run);
        if (was === tree) {
          await run(worktree, ['update-ref', HISTORY, parent]);
          return;
        }
      }
    }
    if (parent === last && last !== undefined && tree === (await treeOf(last))) return;
    // The first record is the files as found, with no label.
    const named = parent === undefined ? '' : label;
    const made = await commit(
      worktree,
      tree,
      parent,
      { label: named, time: now(), put: false },
      run,
    );
    await run(worktree, ['update-ref', HISTORY, made]);
  });
}

/**
 * Records what Cerebro's about to change, if it changed outside Cerebro since the last record,
 * then the change itself. A record that fails (not a git repository) doesn't stop the change.
 */
export async function recording<T>(
  worktree: string,
  label: string,
  run: Git,
  change: () => Promise<T>,
): Promise<T> {
  const quietly = (label: string) => record(worktree, label, run).catch(() => undefined);
  await quietly('External change');
  const result = await change();
  await quietly(label);
  return result;
}

/** Whether `path` is `folder` or under it; the worktree's top is "". */
const under = (path: string, folder: string) =>
  folder === '' || path === folder || path.startsWith(`${folder}/`);

/**
 * The records a file or a folder changed in, and the file's name in each: through its renames, as
 * the records are one line of commits, where `--follow` misses nothing (it drops merges). On a
 * folder, `--follow` lists what it would without (measured).
 */
async function changedIn(worktree: string, path: string, run: Git): Promise<Map<string, string>> {
  const log = await run(
    worktree,
    ['log', '--follow', '--name-only', '--format=%x00%H', HISTORY, '--', path],
    LITERAL,
  );
  const folder = path === '.' ? '' : path;
  const names = new Map<string, string>();
  for (const entry of log.split('\0').slice(1)) {
    const [commit, ...listed] = entry.split('\n').filter(Boolean) as [string, ...string[]];
    // A file's own name; a folder's files are under it.
    const [name] = listed as [string];
    names.set(commit, listed.length === 1 && !under(name, folder) ? name : path);
  }
  return names;
}

/**
 * A file's versions, the latest first: the records in which it changed, and the labels the user
 * put, as IntelliJ shows them; through its renames, each under its name then.
 */
export async function fileHistory(worktree: string, path: string, run: Git): Promise<Revision[]> {
  if ((await latest(worktree, run)) === undefined) return [];
  const [all, changes] = await Promise.all([
    run(worktree, ['log', '-z', '--format=%H%x1f%s', HISTORY]),
    changedIn(worktree, path, run),
  ]);
  return all
    .split('\0')
    .filter(Boolean)
    .map((entry): Revision => {
      const [commit, subject] = entry.split('\x1f') as [string, string];
      const { label, time, put } = JSON.parse(subject) as Omit<Revision, 'commit'>;
      const name = changes.get(commit);
      return name !== undefined && name !== path
        ? { commit, time, label, put, name }
        : { commit, time, label, put };
    })
    .filter((revision) => revision.put || changes.has(revision.commit));
}

/** A record, and the files that changed in it, since the one before it. */
export interface RecentChange extends Omit<Revision, 'name' | 'put'> {
  before: string;
  changes: Change[];
}

/** The last records in which files changed, the latest first, at most `max`: Recent Changes. */
export async function recentChanges(
  worktree: string,
  run: Git,
  max = 100,
): Promise<RecentChange[]> {
  if ((await latest(worktree, run)) === undefined) return [];
  // Not the first: the files as found. A path is never empty, so two NULs are only between records.
  const format = '--format=%x00%H%x1f%P%x1f%s';
  const args = ['log', '-z', '-M', '--name-status', '--min-parents=1', format, `-n${String(max)}`];
  return `${await run(worktree, [...args, HISTORY])}\0`
    .slice(1)
    .split('\0\0')
    .flatMap((entry): RecentChange[] => {
      const end = entry.indexOf('\0\n');
      // A label the user put, with nothing changed.
      if (end < 0) return [];
      const [commit, before, subject] = entry.slice(0, end).split('\x1f') as [
        string,
        string,
        string,
      ];
      const { label, time } = JSON.parse(subject) as Omit<Revision, 'commit'>;
      return [
        { commit, before, time, label, changes: parseNameStatus(`${entry.slice(end + 2)}\0`) },
      ];
    });
}

/** How many records one `git grep` searches: Windows takes a command line of 32,767 characters. */
const SEARCHED = 500;

/**
 * The versions of a file or a folder that have a text, whatever its case: in the file, under its
 * name then, or in any of the folder's. Binary files aren't searched.
 */
export async function searchHistory(
  worktree: string,
  path: string,
  query: string,
  run: Git,
): Promise<string[]> {
  const names = new Map(
    (await fileHistory(worktree, path, run)).map(({ commit, name }) => [commit, name ?? path]),
  );
  const commits = [...names.keys()];
  const paths = [...new Set(names.values())];
  const found = new Set<string>();
  for (let from = 0; from < commits.length; from += SEARCHED) {
    const some = commits.slice(from, from + SEARCHED);
    const args = ['grep', '-lziIF', '-e', query, ...some, '--', ...paths];
    const output = await run(worktree, args, LITERAL).catch((error: unknown) => {
      if (error instanceof GitError && error.code === 1) return '';
      throw error;
    });
    for (const match of output.split('\0').filter(Boolean)) {
      const colon = match.indexOf(':');
      const commit = match.slice(0, colon);
      const name = names.get(commit) as string;
      // Not another file that had one of its names.
      if (under(match.slice(colon + 1), name === '.' ? '' : name)) found.add(commit);
    }
  }
  return commits.filter((commit) => found.has(commit));
}

/** A file's text in a record, read in `chosen` where it isn't Unicode; undefined if it wasn't there. */
export async function textIn(
  worktree: string,
  commit: string,
  path: string,
  run: GitBytes = gitBytes,
  chosen?: string,
): Promise<string | undefined> {
  const bytes = await bytesAt(worktree, commit, path, run);
  return bytes && decodeFile(bytes, chosen).text;
}

/** Puts a file back as it was in a record, as IntelliJ's Revert: deleted if it wasn't there. */
export async function revert(
  worktree: string,
  path: string,
  commit: string,
  run: Git,
): Promise<void> {
  // Under another name then: that name back as it was, and this one as it was (gone, mostly).
  const name = (await changedIn(worktree, path, run)).get(commit);
  if (name !== undefined && name !== path) await restore(worktree, name, commit, run);
  await restore(worktree, path, commit, run);
}

/** A file as it was in a record: deleted, if it wasn't there. */
async function restore(worktree: string, path: string, commit: string, run: Git): Promise<void> {
  try {
    await run(worktree, ['cat-file', '-e', `${commit}:${path}`]);
  } catch {
    await rm(join(worktree, path), { force: true });
    return;
  }
  await run(worktree, ['restore', `--source=${commit}`, '--worktree', '--', path], LITERAL);
}

/**
 * A folder's files changed since a record, to the latest (made first, so it's the files as they
 * are): IntelliJ's directory history lists them under the version selected. A file renamed into or
 * out of it is listed once, as renamed.
 */
export async function folderChanges(
  worktree: string,
  folder: string,
  commit: string,
  run: Git,
): Promise<Change[]> {
  const last = (await latest(worktree, run)) as string;
  return (await listChangesBetween(worktree, commit, last, run)).filter(
    (change) =>
      under(change.path, folder) || (change.from !== undefined && under(change.from, folder)),
  );
}

/** Puts a folder's files back as they were in a record: each changed since, as Revert puts a file. */
export async function revertFolder(
  worktree: string,
  folder: string,
  commit: string,
  run: Git,
): Promise<void> {
  for (const change of await folderChanges(worktree, folder, commit, run)) {
    await restore(worktree, change.path, commit, run);
    if (change.from !== undefined) await restore(worktree, change.from, commit, run);
  }
}
