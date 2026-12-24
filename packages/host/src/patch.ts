// Create Patch…, as IntelliJ's (`CreatePatchCommitExecutor`, `PatchWriter`, `UnifiedDiffWriter`,
// read from its source): what a commit changed, or the working tree's changes, in files or all of
// them, as a patch whose paths are relative to a base path, reversed or not, under a message. Its diff is git's,
// which IntelliJ's own writer follows ("diff --git" headers, "a/" and "b/" paths, binaries as
// git's), with the message first as IntelliJ writes it.

import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EMPTY_TREE, type Git } from './git.js';

export interface PatchOptions {
  /** The folder the patch's paths are relative to: the repository's, a folder in it, or above it. */
  base: string;
  /** The patch undoing the changes instead. */
  reverse: boolean;
  /** Written first, as IntelliJ's "Subject: [PATCH] …" header, if any. */
  message?: string;
  /** Untracked files among the working tree's changes, in the patch as new files. */
  untracked?: readonly string[];
}

/** IntelliJ's header for a commit message (`writeCommitMessageHeader`): none for no message. */
export function messageHeader(message: string | undefined): string {
  const text = message?.trim() ?? '';
  return text === '' ? '' : `Subject: [PATCH] ${text}\n---\n`;
}

/** A path from `from` to `to` with forward slashes, as git takes it; `''` for the same folder. */
function between(from: string, to: string): string {
  return relative(from, to).split(sep).join('/');
}

/** Whether a relative path leads out of its folder: up, or to another drive (Windows). */
const outside = (path: string) => path === '..' || path.startsWith('../') || isAbsolute(path);

/**
 * Runs `git diff` into a file, for `use`, gone after it: a patch has the files' own bytes, in
 * whatever encoding they are, which read as UTF-8 text would be lost.
 */
export async function withDiff<T>(
  worktree: string,
  args: readonly string[],
  run: Git,
  use: (file: string) => Promise<T>,
  env?: Readonly<Record<string, string>>,
): Promise<T> {
  const temporary = await mkdtemp(join(tmpdir(), 'cerebro-diff-'));
  try {
    const file = join(temporary, 'patch');
    await run(worktree, ['diff', `--output=${file}`, ...args], env);
    return await use(file);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Applies what `git diff` gives for `args`, with `git apply`'s options; nothing if it's empty. */
export const applyDiff = (
  worktree: string,
  args: readonly string[],
  options: readonly string[],
  run: Git,
): Promise<void> =>
  withDiff(
    worktree,
    ['--binary', '-M', ...args],
    run,
    async (file) => {
      if ((await stat(file)).size > 0) await run(worktree, ['apply', ...options, file]);
    },
    { GIT_LITERAL_PATHSPECS: '1' },
  );

/**
 * Gives `use` the environment of a throwaway copy of the worktree's index, for git to work on
 * without the index itself touched; gone after it.
 */
export async function withIndexCopy<T>(
  worktree: string,
  run: Git,
  use: (env: Readonly<Record<string, string>>) => Promise<T>,
): Promise<T> {
  const temporary = await mkdtemp(join(tmpdir(), 'cerebro-patch-'));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, 'index') };
    const index = (await run(worktree, ['rev-parse', '--git-path', 'index'])).trim();
    // A repository with nothing added yet has no index (measured): the copy starts empty. The
    // copy keeps the index's times: git takes a file whose size and time in seconds match its
    // entry as unchanged unless the index is no older than it ("racy git"), so a copy made later
    // hid a change to the same size in the second of the checkout (measured, git 2.43).
    const original = resolve(worktree, index);
    if (existsSync(original)) {
      await copyFile(original, env.GIT_INDEX_FILE);
      const { atime, mtime } = await stat(original);
      await utimes(env.GIT_INDEX_FILE, atime, mtime);
    }
    return await use(env);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * The patch, as its files' bytes, of what `from..to` changed in `paths` (all of them, if none), or without `to`, the
 * working tree's changes since `from`; its paths relative to `options.base`. A base in the
 * repository keeps to what's under it (git's `--relative`), so changes outside it aren't in the
 * patch, which the dialog doesn't allow; a base above the repository prefixes its paths with the
 * folders between. Untracked files are in it as new files: marked to be added (`add -N`) in a copy
 * of the index, which git's diff is given, so the repository's own index isn't touched (measured,
 * git 2.43).
 */
export async function createPatch(
  worktree: string,
  range: { from: string; to?: string | undefined },
  paths: readonly string[],
  options: PatchOptions,
  run: Git,
): Promise<Uint8Array> {
  // The paths' folder: below the repository's (`--relative`), or the folders above it as prefixes.
  const inside = between(worktree, options.base);
  let folder = '';
  if (outside(inside)) {
    const above = between(options.base, worktree);
    if (outside(above)) throw new Error(`${options.base} holds none of the repository`);
    folder = `${above}/`;
  }
  const working = range.to === undefined;
  // The working tree's side has no name to put first: reversed, it's `-R`, which swaps the "a/"
  // and "b/" too, so they're given swapped (measured, git 2.43). A commit's is from `to` to `from`.
  const swapped = working && options.reverse;
  const [src, dst] = swapped ? ['b/', 'a/'] : ['a/', 'b/'];
  const ends = working
    ? [range.from]
    : options.reverse
      ? [range.to as string, range.from]
      : [range.from, range.to as string];
  const args = [
    '--binary',
    '-M',
    '--no-color',
    '--no-ext-diff',
    ...(swapped ? ['-R'] : []),
    ...(inside === '' || folder !== '' ? [] : [`--relative=${inside}`]),
    ...(folder === '' && !swapped
      ? []
      : [`--src-prefix=${src}${folder}`, `--dst-prefix=${dst}${folder}`]),
    ...ends,
    '--',
    ...paths,
  ];
  const patch = (env?: Readonly<Record<string, string>>) =>
    withDiff(
      worktree,
      args,
      run,
      async (file) =>
        Buffer.concat([Buffer.from(messageHeader(options.message)), await readFile(file)]),
      env,
    );
  const untracked = working ? (options.untracked ?? []) : [];
  if (untracked.length === 0) return await patch();
  return withIndexCopy(worktree, run, async (env) => {
    await run(worktree, ['add', '-N', '--', ...untracked], env);
    return patch(env);
  });
}

/** A side of a change: the file at a path as a commit has it. */
interface Side {
  rev: string;
  path: string;
}

/** A change to a file between two sides: none before for a new file, none after for a deleted one. */
interface Zipped {
  before?: Side;
  after?: Side;
}

/** What a commit changed against its first parent (its root's against nothing), renames found. */
async function commitChanges(worktree: string, commit: string, run: Git): Promise<Zipped[]> {
  const parent = (await run(worktree, ['rev-list', '--parents', '-n', '1', commit]))
    .trim()
    .split(' ')[1];
  const from = parent ?? EMPTY_TREE;
  const fields = (
    await run(worktree, ['diff-tree', '-r', '-M', '-z', '--name-status', from, commit])
  ).split('\0');
  const changes: Zipped[] = [];
  for (let i = 0; i + 1 < fields.length;) {
    const status = fields[i] as string;
    const paths = fields.slice(i + 1, i + (/^[RC]/.test(status) ? 3 : 2));
    i += paths.length + 1;
    const [first, last = first] = paths as [string, string?];
    changes.push({
      ...(status === 'A' ? {} : { before: { rev: from, path: first } }),
      ...(status === 'D' ? {} : { after: { rev: commit, path: last } }),
    });
  }
  return changes;
}

/**
 * Several commits' changes as one, as IntelliJ's Log gives Create Patch several
 * (`VcsLogUtil.collectChanges`, `CommittedChangesTreeBrowser.zipChanges`, read from its source):
 * oldest first, each change to a file that a change before it left joined to it, from the first's
 * before to the last's after; a file made and then deleted is left out.
 */
function zip(changes: readonly Zipped[]): Zipped[] {
  const zipped: Zipped[] = [];
  for (const change of changes) {
    const at = change.before
      ? zipped.findIndex((one) => one.after?.path === change.before?.path)
      : -1;
    if (at < 0) {
      zipped.push(change);
      continue;
    }
    const [old] = zipped.splice(at, 1) as [Zipped];
    if (old.before || change.after) {
      zipped.push({
        ...(old.before ? { before: old.before } : {}),
        ...(change.after ? { after: change.after } : {}),
      });
    }
  }
  return zipped;
}

/**
 * A tree of the files on one side of the changes, each as its commit has it, made in a throwaway
 * index so the repository's isn't touched.
 */
async function treeOf(worktree: string, sides: readonly Side[], run: Git): Promise<string> {
  const temporary = await mkdtemp(join(tmpdir(), 'cerebro-patch-'));
  try {
    const env = { GIT_INDEX_FILE: join(temporary, 'index') };
    const entries: string[] = [];
    for (const rev of new Set(sides.map((side) => side.rev))) {
      const paths = sides.filter((side) => side.rev === rev).map((side) => side.path);
      const listed = await run(worktree, [
        'ls-tree',
        '-r',
        '-z',
        '--full-tree',
        rev,
        '--',
        ...paths,
      ]);
      entries.push(...listed.split('\0').filter((entry) => entry !== ''));
    }
    // `ls-tree`'s "mode type object<TAB>path", which `--index-info` takes as it is.
    if (entries.length > 0) {
      await run(worktree, ['update-index', '-z', '--index-info'], env, `${entries.join('\0')}\0`);
    }
    return (await run(worktree, ['write-tree'], env)).trim();
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * The two trees whose diff is several commits' changes zipped as IntelliJ's (`zip`), given oldest
 * first: each file before its first change, and after its last.
 */
export async function zippedRange(
  worktree: string,
  commits: readonly string[],
  run: Git,
): Promise<{ from: string; to: string }> {
  const changes: Zipped[] = [];
  for (const commit of commits) changes.push(...(await commitChanges(worktree, commit, run)));
  const zipped = zip(changes);
  const sides = (key: 'before' | 'after') => zipped.flatMap((change) => change[key] ?? []);
  return {
    from: await treeOf(worktree, sides('before'), run),
    to: await treeOf(worktree, sides('after'), run),
  };
}

/** Writes a patch to `file`, making its folders first, as IntelliJ's `PatchWriter`. */
export async function writePatch(file: string, patch: Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, patch);
}
