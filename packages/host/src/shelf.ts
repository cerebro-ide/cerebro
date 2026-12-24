// Putting uncommitted changes aside and back, as IntelliJ's shelf and git's stash.
//
// The shelf is IntelliJ's own (it keeps patches in the project's folder); here each shelved list is
// a commit, kept by a ref in the worktree's own namespace (refs/worktree/), so git keeps it and
// other worktrees don't see it: the last commit's files, with the shelved ones as they were, made
// through a temporary index (the real one is untouched). Shelving takes the files back to their
// last commit; unshelving applies the difference again, as a patch.
//
// The stash is git's (`git stash`), as IntelliJ's Stash and Unstash Changes run it.

import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasConflicts } from './conflicts.js';
import { EMPTY_TREE, rollback, type Change, type Git } from './git.js';
import { applyDiff, withIndexCopy } from './patch.js';

/** Where a worktree's shelved lists are kept, a ref each. */
export const SHELF = 'refs/worktree/cerebro/shelf/';

/**
 * Where those deleted or unshelved are kept for a week, as IntelliJ's Recently Deleted: each by its
 * id, then when it was deleted.
 */
const DELETED = 'refs/worktree/cerebro/shelf-deleted/';
const KEPT_FOR = 7 * 24 * 60 * 60 * 1000;

/** Shelved lists are commits; git wants a name for them, whoever the user is. */
const IDENTITY = ['-c', 'user.name=Cerebro', '-c', 'user.email=cerebro@localhost'];

/** Paths as they are, not patterns: a file named `*.ts` is just that file. */
const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };

export interface Shelf {
  /** Its ref, under SHELF. */
  id: string;
  /** The commit holding the shelved files, and what they're compared with: the last commit then. */
  commit: string;
  base: string;
  /** What it was named when shelved. */
  message: string;
  /** When it was shelved, in milliseconds. */
  time: number;
  /** When it was deleted or unshelved: it's off the shelf, kept a while. */
  deleted?: number;
}

/** A stash, as `git stash list` gives it. */
export interface Stash {
  /** `stash@{0}`, the latest. */
  ref: string;
  /** Its commit, and the commit it was made on: its changes are between the two. */
  hash: string;
  parent: string;
  /**
   * The commits git keeps with it, and what each is compared with: what was staged ("index on
   * main: …", made on `parent`), and its untracked files, if it has them ("untracked files on
   * main: …", made on none: the empty tree).
   */
  parts: { hash: string; subject: string; base: string }[];
  /** Git's line for it: "On main: message", or "WIP on main: …" without one. */
  message: string;
  time: number;
}

let indexes = 0;
let shelves = 0;

/** The worktree's last commit; undefined before the first. */
async function head(worktree: string, run: Git): Promise<string | undefined> {
  try {
    return (await run(worktree, ['rev-parse', '--verify', 'HEAD'])).trim();
  } catch {
    return undefined;
  }
}

/**
 * Shelves the changes named, as IntelliJ's Shelve Changes: they're kept, under `message`, and the
 * files go back to their last commit; added and untracked ones are deleted. Resolves with the new
 * shelved list's id.
 */
export async function shelve(
  worktree: string,
  changes: readonly Change[],
  message: string,
  run: Git,
  now: () => number = Date.now,
): Promise<string> {
  const base = await head(worktree, run);
  const temp = join(tmpdir(), `cerebro-shelf-${String(process.pid)}-${String(++indexes)}`);
  try {
    const env = { GIT_INDEX_FILE: temp, ...LITERAL };
    if (base !== undefined) await run(worktree, ['read-tree', base], env);
    const paths = changes.flatMap((c) => (c.from === undefined ? [c.path] : [c.from, c.path]));
    await run(worktree, ['add', '--all', '--', ...paths], env);
    const tree = (await run(worktree, ['write-tree'], env)).trim();
    const parents = base === undefined ? [] : ['-p', base];
    const commit = (
      await run(worktree, [...IDENTITY, 'commit-tree', tree, ...parents, '-m', message])
    ).trim();
    const id = `${String(now())}-${String(++shelves)}`;
    await run(worktree, ['update-ref', `${SHELF}${id}`, commit]);
    await rollback(
      worktree,
      changes.filter((c) => c.status !== 'untracked'),
      true,
      run,
    );
    await Promise.all(
      changes
        .filter((c) => c.status === 'untracked')
        .map((c) => rm(join(worktree, c.path), { force: true })),
    );
    return id;
  } finally {
    await rm(temp, { force: true });
  }
}

/** The worktree's shelved lists, those recently deleted too, the latest first. */
export async function listAllShelves(worktree: string, run: Git): Promise<Shelf[]> {
  const output = await run(worktree, [
    'for-each-ref',
    '--format=%(refname)%09%(objectname)%09%(parent)%09%(subject)',
    SHELF,
    DELETED,
  ]);
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [ref, commit, parent, message] = line.split('\t') as [string, string, string, string];
      const gone = ref.startsWith(DELETED);
      const [id, deleted] = ref.slice((gone ? DELETED : SHELF).length).split('/') as [
        string,
        string,
      ];
      return {
        id,
        commit,
        base: parent || EMPTY_TREE,
        message,
        time: Number(id.split('-')[0]),
        ...(gone ? { deleted: Number(deleted) } : {}),
      };
    })
    .sort((a, b) => b.time - a.time);
}

/** The lists on the worktree's shelf, the latest first. */
export const listShelves = async (worktree: string, run: Git): Promise<Shelf[]> =>
  (await listAllShelves(worktree, run)).filter((shelf) => shelf.deleted === undefined);

/** The ref keeping a list. */
const refOf = ({ id, deleted }: Pick<Shelf, 'id' | 'deleted'>) =>
  deleted === undefined ? `${SHELF}${id}` : `${DELETED}${id}/${String(deleted)}`;

/** Makes and deletes refs, all or none. */
const updateRefs = (worktree: string, changes: readonly string[], run: Git) =>
  run(worktree, ['update-ref', '--stdin'], undefined, `${changes.join('\n')}\n`);

/** A shelved list, by its id; an error if there's none. */
async function shelfOf(worktree: string, id: string, run: Git): Promise<Shelf> {
  const shelf = (await listShelves(worktree, run)).find((s) => s.id === id);
  if (!shelf) throw new Error(`No shelved changes ${id}`);
  return shelf;
}

/**
 * Unshelves a list, as IntelliJ's Unshelve: its changes are applied to the files as they are, where
 * their lines are, and it leaves the shelf. If they don't apply (a file changed since in the same
 * place), they're merged into the files: 'conflicts' says some are left in conflict, for the
 * Conflicts dialog, the list still on the shelf until `unshelved` takes it off. With `files` (a rename's both paths), only theirs, as IntelliJ's
 * with files selected: they leave the list, which keeps the rest, or leaves the shelf with none.
 */
export async function unshelve(
  worktree: string,
  id: string,
  run: Git,
  files?: readonly string[],
): Promise<'done' | 'conflicts'> {
  const shelf = await shelfOf(worktree, id, run);
  const only = files === undefined ? [] : ['--', ...files];
  // With one line around a hunk if all of them don't match, so it applies where its lines moved
  // to: git anchors a hunk at line 1 to the file's start until it drops some, as IntelliJ's
  // applier finds them elsewhere. A five-line file's hunk, two lines before its change and two
  // after, failed with `-C2` once a line was added above it, and applies with `-C1` (measured, git
  // 2.43), as the Log's Revert Selected Changes.
  try {
    await applyDiff(worktree, [shelf.base, shelf.commit, ...only], ['-C1'], run);
  } catch (error) {
    // Files in conflict already are for resolving first.
    if (await hasConflicts(worktree, run)) throw error;
    const shelved = files
      ? await treeWith(worktree, shelf.base, shelf.commit, files, run)
      : shelf.commit;
    if (!(await mergeInto(worktree, shelf.base, shelved, run))) return 'conflicts';
  }
  await unshelved(worktree, id, run, files);
  return 'done';
}

/** Takes a list off the shelf once it's unshelved, or `files` off the list, which keeps the rest. */
export async function unshelved(
  worktree: string,
  id: string,
  run: Git,
  files?: readonly string[],
): Promise<void> {
  const shelf = await shelfOf(worktree, id, run);
  if (files !== undefined && (await keepRest(worktree, shelf, files, run))) return;
  await deleteShelf(worktree, id, run);
}

/** The tree of `from`, but for `files`, which are as `other` has them. */
async function treeWith(
  worktree: string,
  from: string,
  other: string,
  files: readonly string[],
  run: Git,
): Promise<string> {
  const temp = join(tmpdir(), `cerebro-shelf-${String(process.pid)}-${String(++indexes)}`);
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
 * dialog.
 */
async function mergeInto(
  worktree: string,
  base: string,
  theirs: string,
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
        [`GITHEAD_${theirs}`]: 'Shelved changes',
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

/** A list's commit made again with another tree or message, on the same last commit. */
async function commitAgain(
  worktree: string,
  { base }: Shelf,
  tree: string,
  message: string,
  run: Git,
): Promise<string> {
  const parents = base === EMPTY_TREE ? [] : ['-p', base];
  return (
    await run(worktree, [...IDENTITY, 'commit-tree', tree, ...parents, '-m', message])
  ).trim();
}

/**
 * A shelved list without `files`: they're as on its last commit in its commit made again, kept
 * under its ref, and are a list of their own among the recently deleted. False if nothing's left,
 * for it to leave the shelf.
 */
async function keepRest(
  worktree: string,
  shelf: Shelf,
  files: readonly string[],
  run: Git,
): Promise<boolean> {
  const tree = await treeWith(worktree, shelf.commit, shelf.base, files, run);
  const before = (await run(worktree, ['rev-parse', `${shelf.base}^{tree}`])).trim();
  if (tree === before) return false;
  const commit = await commitAgain(worktree, shelf, tree, shelf.message, run);
  const taken = await treeWith(worktree, shelf.base, shelf.commit, files, run);
  const now = Date.now();
  const part = { id: `${String(now)}-${String(++shelves)}`, deleted: now };
  await updateRefs(
    worktree,
    [
      `update ${refOf(shelf)} ${commit} ${shelf.commit}`,
      `create ${refOf(part)} ${await commitAgain(worktree, shelf, taken, shelf.message, run)}`,
    ],
    run,
  );
  return true;
}

/**
 * Renames a shelved list, as IntelliJ's Rename… (`ShelveChangesManager.renameChangeList`): its
 * commit made again under `message`, the same files on the same last commit; any text, as
 * IntelliJ takes the edited one.
 */
export async function renameShelf(
  worktree: string,
  id: string,
  message: string,
  run: Git,
): Promise<void> {
  const shelf = await shelfOf(worktree, id, run);
  const tree = (await run(worktree, ['rev-parse', `${shelf.commit}^{tree}`])).trim();
  const commit = await commitAgain(worktree, shelf, tree, message, run);
  // Only if it's still the one read.
  await run(worktree, ['update-ref', `${SHELF}${id}`, commit, shelf.commit]);
}

/**
 * Takes a list off the shelf, kept among the recently deleted for a week; one that's there is gone
 * for good. Those there longer go too.
 */
export async function deleteShelf(
  worktree: string,
  id: string,
  run: Git,
  now: () => number = Date.now,
): Promise<void> {
  const all = await listAllShelves(worktree, run);
  const shelf = all.find((s) => s.id === id);
  if (!shelf) throw new Error(`No shelved changes ${id}`);
  const deleted = now();
  const old = all.filter((s) => s !== shelf && deleted - (s.deleted ?? deleted) > KEPT_FOR);
  await updateRefs(
    worktree,
    [
      ...(shelf.deleted === undefined ? [`create ${refOf({ id, deleted })} ${shelf.commit}`] : []),
      ...[shelf, ...old].map((s) => `delete ${refOf(s)} ${s.commit}`),
    ],
    run,
  );
}

/** Puts a recently deleted list back on the shelf, as IntelliJ's Restore. */
export async function restoreShelf(worktree: string, id: string, run: Git): Promise<void> {
  const shelf = (await listAllShelves(worktree, run)).find((s) => s.id === id);
  if (shelf?.deleted === undefined) throw new Error(`No deleted shelved changes ${id}`);
  await updateRefs(
    worktree,
    [`create ${refOf({ id })} ${shelf.commit}`, `delete ${refOf(shelf)} ${shelf.commit}`],
    run,
  );
}

/** The worktree's stashes, the latest first; none before the first commit. */
export async function listStashes(worktree: string, run: Git): Promise<Stash[]> {
  let output: string;
  try {
    output = await run(worktree, ['stash', 'list', '-z', '--format=%gd%x1f%H%x1f%P%x1f%ct%x1f%gs']);
  } catch {
    return [];
  }
  const stashes = output
    .split('\0')
    .filter(Boolean)
    .map((record) => {
      const [ref, hash, parents, time, message] = record.split('\x1f') as [
        string,
        string,
        string,
        string,
        string,
      ];
      const [parent, ...others] = parents.split(' ') as [string, ...string[]];
      return { ref, hash, parent, others, message, time: Number(time) * 1000 };
    });
  const others = stashes.flatMap((stash) => stash.others);
  // Their subjects, in one read.
  const subjects = new Map(
    others.length === 0
      ? []
      : (await run(worktree, ['log', '--no-walk=unsorted', '-z', '--format=%H%x1f%s', ...others]))
          .split('\0')
          .filter(Boolean)
          .map((record) => record.split('\x1f') as [string, string]),
  );
  return stashes.map(({ others: hashes, ...stash }) => ({
    ...stash,
    parts: hashes.map((hash, at) => ({
      hash,
      subject: subjects.get(hash) as string,
      base: at === 0 ? stash.parent : EMPTY_TREE,
    })),
  }));
}

/** Stashes the worktree's changes, as IntelliJ's Stash dialog: Keep index, Include untracked. */
export async function stash(
  worktree: string,
  message: string,
  options: { keepIndex: boolean; includeUntracked: boolean },
  run: Git,
): Promise<void> {
  await run(worktree, [
    'stash',
    'push',
    ...(options.keepIndex ? ['--keep-index'] : []),
    ...(options.includeUntracked ? ['--include-untracked'] : []),
    ...(message === '' ? [] : ['-m', message]),
  ]);
}

/**
 * Applies a stash, as IntelliJ's Unstash dialog: Pop stash drops it after; Reinstate index.
 * 'conflicts' says git left files in conflict, for the Conflicts dialog; the stash is then kept.
 */
export async function unstash(
  worktree: string,
  ref: string,
  options: { pop: boolean; reinstateIndex: boolean; branch?: string },
  run: Git,
): Promise<'done' | 'conflicts'> {
  // On a new branch, as IntelliJ's As new branch: made where the stash was, which git then
  // drops, its index reinstated.
  if (options.branch !== undefined) {
    await run(worktree, ['stash', 'branch', options.branch, ref]);
    return 'done';
  }
  // Files in conflict already are for resolving first: git refuses.
  const before = await hasConflicts(worktree, run);
  try {
    await run(worktree, [
      'stash',
      options.pop ? 'pop' : 'apply',
      ...(options.reinstateIndex ? ['--index'] : []),
      ref,
    ]);
  } catch (error) {
    if (before || !(await hasConflicts(worktree, run))) throw error;
    return 'conflicts';
  }
  return 'done';
}

/** Drops a stash. */
export async function dropStash(worktree: string, ref: string, run: Git): Promise<void> {
  await run(worktree, ['stash', 'drop', ref]);
}

/** Drops every stash. */
export async function clearStashes(worktree: string, run: Git): Promise<void> {
  await run(worktree, ['stash', 'clear']);
}
