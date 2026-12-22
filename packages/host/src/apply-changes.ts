// The Log's Cherry-Pick and Revert Commit, as IntelliJ's (`GitApplyChangesProcess`, its
// `GitCherryPickProcess` and `GitRevertProcess`, read from its source): `git cherry-pick` or
// `git revert` of a commit, which may stop at conflicts; one whose changes are already here (or
// already undone) is skipped, as IntelliJ's default (`EmptyCherryPickResolutionStrategy.SKIP`).

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GitError, listChangesBetween, type Change, type Git, type GitBytes } from './git.js';

/** What applies a commit's changes: picks them, or undoes them. */
export type Applying = 'cherry-pick' | 'revert';

/** How it went: committed, skipped as empty, or stopped at conflicts. */
export type Applied = 'picked' | 'empty' | 'conflicts';

/** Git's own: no prompt, and no editor for its message, which is git's, as IntelliJ's. */
const APPLYING = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };

/** The file git keeps while each is under way. */
const HEAD: Record<Applying, string> = { 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD' };

/**
 * Applies `hash` onto HEAD: picks it (with `suffix`, its message saying where from, git's `-x`, as
 * IntelliJ's does for a commit on a protected remote branch), or reverts it. Measured (git 2.43):
 * an empty pick fails, CHERRY_PICK_HEAD there and no file unmerged; an empty revert fails saying
 * "nothing to commit", with no REVERT_HEAD; local changes or untracked files in the way fail with
 * nothing begun.
 */
export async function applyCommit(
  worktree: string,
  how: Applying,
  hash: string,
  suffix: boolean,
  run: Git,
): Promise<Applied> {
  try {
    await run(worktree, [how, ...(suffix ? ['-x'] : []), hash], APPLYING);
    return 'picked';
  } catch (error) {
    return stopped(worktree, how, error, run);
  }
}

/** Why it, or its `--continue`, stopped: at conflicts, or empty (then skipped); else its error. */
async function stopped(
  worktree: string,
  how: Applying,
  error: unknown,
  run: Git,
): Promise<Applied> {
  const under = await run(worktree, ['rev-parse', '--verify', '--quiet', HEAD[how]]).then(
    () => true,
    () => false,
  );
  if (!under) {
    // IntelliJ's `GitRevertProcess.isEmptyCommit`: git's own words.
    if (error instanceof GitError && /nothing (to commit|added to commit)/.test(error.output)) {
      return 'empty';
    }
    throw error;
  }
  if ((await run(worktree, ['ls-files', '-u'])) !== '') return 'conflicts';
  await run(worktree, [how, '--skip'], APPLYING);
  return 'empty';
}

/**
 * IntelliJ's Continue Cherry-Pick, and a pick or revert carried on once its conflicts are
 * resolved: the commit made with git's message (`--continue`), a pick's with its author.
 */
export async function continueApplying(
  worktree: string,
  how: Applying,
  run: Git,
): Promise<Applied> {
  try {
    await run(worktree, [how, '--continue'], APPLYING);
    return 'picked';
  } catch (error) {
    return stopped(worktree, how, error, run);
  }
}

/**
 * Applies what `from..to` changed in `paths` to the files as they are, uncommitted, or undoes it
 * (`reverse`): IntelliJ's Cherry-Pick Selected Changes and Revert Selected Changes
 * (`RevertCommittedStuffAbstractAction`, read from its source), which apply the changes' patch, or
 * the patch reversed. A rename needs both its paths, to be applied as one. With one line
 * around a hunk if all of them don't match, so it applies where its lines moved to: a hunk at line 1
 * with two lines before its change stays anchored to the file's start with `-C2` (measured, git
 * 2.43), and applies with `-C1`. If it doesn't apply, nothing is changed.
 */
export async function applyChanges(
  worktree: string,
  range: { from: string; to: string },
  paths: readonly string[],
  reverse: boolean,
  run: Git,
): Promise<void> {
  const patch = await patchOf(worktree, range, paths, run);
  if (patch === '') return;
  await run(worktree, ['apply', ...(reverse ? ['-R'] : []), '-C1', '-'], undefined, patch);
}

/** What `from..to` changed in `paths`, as a patch; empty if nothing. */
const patchOf = (
  worktree: string,
  range: { from: string; to: string },
  paths: readonly string[],
  run: Git,
) => run(worktree, ['diff', '--binary', '-M', range.from, range.to, '--', ...paths]);

/**
 * Undoes what an agent's turn (`range`, its snapshots) changed in `files`, by their paths after it,
 * in the files as they are. What was changed since stays, elsewhere in them; where it's on the
 * turn's own lines, or within three of them (git's context, whole: unlike `applyChanges`), nothing
 * is changed at all, and the files it's in are given.
 */
export async function rollBackTurn(
  worktree: string,
  range: { from: string; to: string },
  files: ReadonlySet<string>,
  run: Git,
): Promise<string[]> {
  const changes = (await listChangesBetween(worktree, range.from, range.to, run)).filter((change) =>
    files.has(change.path),
  );
  const undo = async (some: readonly Change[], ...options: string[]) => {
    // A rename's undone as one with both its paths.
    const paths = some.flatMap(({ path, from }) => (from === undefined ? [path] : [from, path]));
    const patch = await patchOf(worktree, range, paths, run);
    await run(worktree, ['apply', '-R', ...options, '-'], undefined, patch);
  };
  if (changes.length === 0) return [];
  try {
    await undo(changes);
    return [];
  } catch (error) {
    const blocked: string[] = [];
    for (const change of changes) {
      await undo([change], '--check').catch(() => blocked.push(change.path));
    }
    // Each would do alone: git failed for a reason of its own.
    if (blocked.length === 0) throw error;
    return blocked;
  }
}

/**
 * The file at `path` in the working tree as `hash` has it at `source` (where it was, if renamed
 * since), or deleted where `hash` hasn't it: IntelliJ's Get (`GetVersionAction`, read from its
 * source, and its providers: the Log's, which writes a change's after-version, and Compare with
 * Local's, its before-version), which deletes the file where there's none. Whether the commit has
 * it is asked first, so a commit git can't read fails rather than deleting the file.
 */
export async function getVersion(
  worktree: string,
  hash: string,
  path: string,
  run: Git,
  runBytes: GitBytes,
  source = path,
): Promise<void> {
  const file = join(worktree, path);
  const listed = await run(worktree, ['ls-tree', '--name-only', hash, '--', source]);
  if (listed.trim() === '') {
    await rm(file, { force: true });
    return;
  }
  const bytes = await runBytes(worktree, ['show', `${hash}:${source}`]);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, bytes);
}
