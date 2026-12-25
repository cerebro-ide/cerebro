// What goes into each worktree's next commit, as IntelliJ's: the active changelist's files unless
// they're taken out, another's and untracked ones only once they're put in; or only some lines of a
// file, chosen by its changes in a diff or its editor. What was chosen is kept in the page's storage,
// which the diffs' windows share, while the file's a change.

import type { CommitProps, Committing } from '@cerebro-ide/ui-editor';
import { changelistsOf } from './changelists.js';
import { KeptLists } from './kept-lists.js';

/** A file for which something else was chosen than what goes for its list. */
interface Chosen {
  path: string;
  committing: Committing;
}

const kept = new KeptLists<Chosen>('cerebro.committing');

/** Each list's by path: there may be thousands of files, each asked about for each row. */
const byPath = new WeakMap<readonly Chosen[], ReadonlyMap<string, Committing>>();

/** What was chosen for a worktree's files, by path; read reactively. */
function chosenIn(worktree: string): ReadonlyMap<string, Committing> {
  const list = kept.of(worktree);
  let known = byPath.get(list);
  if (!known) {
    known = new Map(list.map(({ path, committing }) => [path, committing]));
    byPath.set(list, known);
  }
  return known;
}

/** Whether a file goes in unless it's taken out: a tracked one, in the active changelist. */
function goesIn(worktree: string, path: string, untracked: boolean): boolean {
  const lists = changelistsOf(worktree);
  return !untracked && lists.isActive(lists.of(path));
}

/** What of a changed file goes into the next commit; read reactively. */
export const committingOf = (worktree: string, path: string, untracked = false): Committing =>
  chosenIn(worktree).get(path) ?? goesIn(worktree, path, untracked);

/** Chooses what goes in of some files: all of them, none, or lines. */
export function choose(
  worktree: string,
  files: readonly { path: string; untracked?: boolean }[],
  committing: Committing,
): void {
  const chosen = new Map(chosenIn(worktree));
  for (const { path, untracked = false } of files) {
    if (committing === goesIn(worktree, path, untracked)) chosen.delete(path);
    else chosen.set(path, committing);
  }
  keep(worktree, chosen);
}

const keep = (worktree: string, chosen: ReadonlyMap<string, Committing>) => {
  kept.keep(
    worktree,
    [...chosen].map(([path, committing]) => ({ path, committing })),
  );
};

/** Forgets what was chosen, but for the files that are `still` changes; for all of them without. */
export function forgetChosen(worktree: string, still: readonly string[] = []): void {
  const chosen = chosenIn(worktree);
  if (chosen.size === 0) return;
  const changed = new Set(still);
  const left = new Map([...chosen].filter(([path]) => changed.has(path)));
  if (left.size < chosen.size) keep(worktree, left);
}

/** What of a file goes in, for its diff or its editor to show and change. */
export const commitOf = (worktree: string, path: string): CommitProps => ({
  committing: () => committingOf(worktree, path),
  onCommitting: (committing) => {
    choose(worktree, [{ path }], committing);
  },
});
