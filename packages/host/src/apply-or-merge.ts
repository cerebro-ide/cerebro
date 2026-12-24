// Changes put into the files as they are, uncommitted: a shelved list's, or some files' of a commit.
// As a patch where they apply, and else merged, as IntelliJ's patch applier goes on to offer.

import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasConflicts } from './conflicts.js';
import type { Git } from './git.js';
import { applyDiff, withIndexCopy } from './patch.js';

/** Paths as they are, not patterns: a file named `*.ts` is just that file. */
export const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };

let indexes = 0;

/**
 * Applies what `from..to` changed to the files as they are, where their lines are: all of it, or in
 * `files` (a rename's both paths). Where it doesn't apply (a file changed since in the same place),
 * it's merged into them: 'conflicts' says some are left in conflict, for the Conflicts dialog.
 */
export async function applyOrMerge(
  worktree: string,
  { from, to }: { from: string; to: string },
  files: readonly string[] | undefined,
  as: string,
  run: Git,
): Promise<'done' | 'conflicts'> {
  const only = files === undefined ? [] : ['--', ...files];
  // With one line around a hunk if all of them don't match, so it applies where its lines moved
  // to: git anchors a hunk at line 1 to the file's start until it drops some, as IntelliJ's
  // applier finds them elsewhere. A five-line file's hunk, two lines before its change and two
  // after, failed with `-C2` once a line was added above it, and applies with `-C1` (measured, git
  // 2.43).
  try {
    await applyDiff(worktree, [from, to, ...only], ['-C1'], run);
    return 'done';
  } catch (error) {
    // Files in conflict already are for resolving first.
    if (await hasConflicts(worktree, run)) throw error;
    const theirs = files ? await treeWith(worktree, from, to, files, run) : to;
    return (await mergeInto(worktree, from, theirs, as, run)) ? 'done' : 'conflicts';
  }
}

/** The tree of `from`, but for `files`, which are as `other` has them. */
export async function treeWith(
  worktree: string,
  from: string,
  other: string,
  files: readonly string[],
  run: Git,
): Promise<string> {
  const temp = join(tmpdir(), `cerebro-tree-${String(process.pid)}-${String(++indexes)}`);
  try {
    const env = { GIT_INDEX_FILE: temp, ...LITERAL };
    await run(worktree, ['read-tree', from], env);
    await run(worktree, ['reset', '-q', other, '--', ...files], env);
    return (await run(worktree, ['write-tree'], env)).trim();
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * Merges what `theirs` changed since `base` into the files as they are, uncommitted changes
 * included, by git's own merge, as `git stash apply` does; false if it left files in conflict. It
 * works on a copy of the index with every file as on disk, so local changes are a side of the merge
 * rather than in its way; the real index is given only the files in conflict, for the Conflicts
 * dialog. `as` is what git's markers call the changes.
 */
async function mergeInto(
  worktree: string,
  base: string,
  theirs: string,
  as: string,
  run: Git,
): Promise<boolean> {
  return withIndexCopy(worktree, run, async (index) => {
    const env = { ...index, ...LITERAL };
    await run(worktree, ['add', '--update'], env);
    // Those it adds may be there untracked.
    const touched = await run(worktree, [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      base,
      theirs,
    ]);
    const there = touched.split('\0').filter((path) => path && existsSync(join(worktree, path)));
    if (there.length > 0) await run(worktree, ['add', '--force', '--', ...there], env);
    const ours = (await run(worktree, ['write-tree'], env)).trim();
    try {
      await run(worktree, ['merge-recursive', base, '--', ours, theirs], {
        ...env,
        // What git's markers call the sides.
        [`GITHEAD_${ours}`]: 'Local changes',
        [`GITHEAD_${theirs}`]: as,
      });
      return true;
    } catch (error) {
      const unmerged = await run(worktree, ['ls-files', '-u', '-z'], env);
      if (unmerged === '') throw error;
      const paths = new Set([...unmerged.matchAll(/\t([^\0]+)\0/g)].map((m) => m[1] as string));
      // Each one's entry removed (mode 0), then its versions as the merge left them.
      const none = '0'.repeat(ours.length);
      const removed = [...paths].map((path) => `0 ${none}\t${path}\0`).join('');
      await run(worktree, ['update-index', '-z', '--index-info'], undefined, removed + unmerged);
      return false;
    }
  });
}
