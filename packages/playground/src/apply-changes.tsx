// The Log's Cherry-Pick and Revert Commit, as IntelliJ's (`VcsCherryPickAction`, `GitRevertAction`,
// `GitApplyChangesProcess` and its `GitCherryPickProcess` and `GitRevertProcess`,
// `GitCherryPickContinueProcess`, their words from `GitBundle`): a commit's changes applied onto
// HEAD, or undone. Already there (or undone), it's skipped; at conflicts, the Conflicts dialog, then
// the commit made; with some left, "Cherry-pick was performed with conflicts" (or Revert), with
// Resolve… and Abort. While a pick is under way, the Git menu has Continue Cherry-Pick (once no file
// is in conflict) and Abort Cherry-Pick; while a revert is, Abort Revert. With several commits
// selected, each in turn (picked the oldest first, reverted the newest first): those already there
// skipped, stopping at conflicts left or a failure, which name those that went through; then one
// notification for all.

import { signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { resolveConflicts } from './conflicts.js';
import type { Host } from './environments.js';
import { selectedCommit, type LogCommitContext } from './git-log.js';
import { abort, registerDuring } from './merge-rebase.js';
import { notificationsOf } from './notifications.js';
import { PROTECTED } from './push.js';
import { stateOf } from './repository-state.js';
import { refreshAll } from './shelf.js';

const notifications = notificationsOf('merge');

/** What applies a commit's changes: the host's. */
type Applying = 'cherry-pick' | 'revert';

/** The host's `git.cherryPick`, `git.revert` and `git.continueApplying`. */
type Applied = 'picked' | 'empty' | 'conflicts';

/** Each one's words, as IntelliJ's `operationName` and `appliedWord` make them. */
const WORDS: Record<Applying, { name: string; title: string; applied: string }> = {
  'cherry-pick': { name: 'cherry-pick', title: 'Cherry-pick', applied: 'applied' },
  revert: { name: 'revert', title: 'Revert', applied: 'reverted' },
};

/** A commit as IntelliJ's notifications name it (`commitDetails`): its short hash and subject. */
interface Named {
  hash: string;
  subject: string;
}

const details = (commit: Named) => `${commit.hash.slice(0, 8)} ${commit.subject}`;

/** The worktree one is under way in: Cherry-Pick and Revert Commit are off there until it's done. */
const applying = signal<string | undefined>(undefined);

/** At conflicts, the Conflicts dialog, then on (`--continue`) once none is left: how it ended. */
async function resolving(
  host: Host,
  worktree: string,
  how: Applying,
  result: Applied,
): Promise<Applied> {
  let applied = result;
  while (applied === 'conflicts' && (await resolveConflicts(worktree))) {
    applied = (await host.request('git.continueApplying', {
      path: worktree,
      operation: how,
    })) as Applied;
  }
  return applied;
}

const plural = (count: number) => (count === 1 ? 'commit' : 'commits');

/** The commits that went through before one stopped it, as IntelliJ's adds them. */
function succeeded(how: Applying, done: readonly Named[]): string {
  if (done.length === 0) return '';
  const commits = done.map(details).join('\n');
  return `\nHowever, ${WORDS[how].name} succeeded for the following ${plural(done.length)}:\n${commits}`;
}

/** Conflicts are left: said so, with Resolve… and Abort. */
function conflicted(
  host: Host,
  worktree: string,
  how: Applying,
  commit?: Named,
  done: readonly Named[] = [],
): void {
  const words = WORDS[how];
  notifications.notify({
    title: `${words.title} was performed with conflicts`,
    content: `${commit ? `${details(commit)}\n` : ''}There are unresolved conflicts in the working tree.${succeeded(how, done)}`,
    type: 'warning',
    display: 'sticky',
    actions: [
      {
        label: 'Resolve…',
        run: () => void resolveConflicts(worktree).then(() => refreshAll(worktree)),
      },
      { label: `Abort ${words.title}`, run: () => void abort(host, worktree, how) },
    ],
  });
}

/** How it went for all of them, as IntelliJ's `notifyResult`. */
function notifyResult(how: Applying, done: readonly Named[], skipped: readonly Named[]): void {
  const words = WORDS[how];
  const hashes = skipped.map((commit) => commit.hash.slice(0, 8)).join(', ');
  if (skipped.length === 0) {
    notifications.notify({
      title: `${words.title} successful`,
      content: done.map(details).join('\n'),
    });
  } else if (done.length > 0) {
    const applied = words.applied.charAt(0).toUpperCase() + words.applied.slice(1);
    const were = skipped.length === 1 ? 'was' : 'were';
    notifications.notify({
      title: `${applied} ${String(done.length)} ${plural(done.length)} from ${String(done.length + skipped.length)}`,
      content: `${done.map(details).join('\n')}\n${hashes} ${were} skipped, because all changes have already been ${words.applied}.`,
    });
  } else {
    notifications.notify({
      title: `Nothing to ${words.name}`,
      content: `All changes from ${hashes} have already been ${words.applied}`,
      type: 'warning',
    });
  }
}

/** Says why git wouldn't, in IntelliJ's words where it has its own. */
function failed(how: Applying, error: Error, commit: Named, done: readonly Named[]): void {
  const words = WORDS[how];
  const message = error.message;
  const untracked = /untracked working tree files would be overwritten/.test(message);
  const local =
    !untracked && /local changes to the following files would be overwritten/.test(message);
  const about = `${details(commit)}\n`;
  notifications.notify({
    title: untracked ? `Untracked Files Prevent ${words.title}` : `${words.title} failed`,
    content: local
      ? `${about}Your local changes will be overwritten by ${words.name}.\nCommit, stash, or revert them to proceed.${succeeded(how, done)}`
      : `${about}${message}${succeeded(how, done)}`,
    type: 'error',
    display: 'sticky',
  });
}

/**
 * Picks or reverts `at`'s commits, each in turn, and says how it went: picked the oldest first, as
 * IntelliJ's `VcsCherryPickManager` reverses the Log's order; reverted in it, the newest first.
 */
async function apply(how: Applying, at: LogCommitContext): Promise<void> {
  const { host, worktree } = at;
  const commits = how === 'cherry-pick' ? [...at.commits].reverse() : at.commits;
  const done: Named[] = [];
  const skipped: Named[] = [];
  applying.set(worktree);
  try {
    for (const commit of commits) {
      let result: Applied;
      try {
        result = (await (how === 'cherry-pick'
          ? host.request('git.cherryPick', {
              path: worktree,
              hash: commit.hash,
              protected: PROTECTED,
            })
          : host.request('git.revert', { path: worktree, hash: commit.hash }))) as Applied;
        result = await resolving(host, worktree, how, result);
      } catch (error) {
        failed(how, error as Error, commit, done);
        return;
      }
      if (result === 'conflicts') {
        conflicted(host, worktree, how, commit, done);
        return;
      }
      (result === 'picked' ? done : skipped).push(commit);
    }
    notifyResult(how, done, skipped);
  } finally {
    applying.set(undefined);
    await Promise.all([at.refresh(), refreshAll(worktree)]).catch((error: unknown) => {
      console.error(`Reading again after ${WORDS[how].title}`, error);
    });
  }
}

/** IntelliJ's Continue Cherry-Pick, from the Git menu. */
async function continuePick(host: Host, worktree: string): Promise<void> {
  try {
    const result = (await host.request('git.continueApplying', {
      path: worktree,
      operation: 'cherry-pick',
    })) as Applied;
    const applied = await resolving(host, worktree, 'cherry-pick', result);
    if (applied === 'conflicts') conflicted(host, worktree, 'cherry-pick');
    else if (applied === 'picked') notifications.notify({ title: 'Cherry-pick successful' });
    else {
      notifications.notify({
        title: 'Nothing to cherry-pick',
        content: 'Empty commit skipped (git cherry-pick --skip)',
        type: 'warning',
      });
    }
  } catch (error) {
    notifications.notify({
      title: 'Continue cherry-pick failed',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  }
  await refreshAll(worktree);
}

export function setupApplyChanges(services: MenuServices): void {
  const { commands, menus } = services;
  /** The commit right-clicked, or from the toolbar, the one selected. */
  const target = (context: unknown) =>
    (context as Partial<LogCommitContext> | undefined)?.commit === undefined
      ? selectedCommit()
      : (context as LogCommitContext);
  commands.register({
    id: 'log.cherryPick',
    label: 'Cherry-Pick',
    icon: 'cherryPick',
    enabled: (context) => {
      const at = target(context);
      return at !== undefined && applying.get() !== at.worktree;
    },
    run: (context) => {
      const at = target(context);
      return at && apply('cherry-pick', at);
    },
  });
  // After Copy Revision Number and Create Patch…, as IntelliJ's.
  menus.contribute({
    menu: 'log/commit',
    item: { command: 'log.cherryPick' },
    group: 'a',
    order: 1,
  });
  // Off for a merge commit, as IntelliJ's ("Can't revert merge commit").
  commands.register<LogCommitContext>({
    id: 'log.revert',
    label: 'Revert Commit',
    // "Revert Commits" for several, as IntelliJ's (`action.Git.Revert.In.Log.template.text`).
    text: (at) => (at.commits.length > 1 ? 'Revert Commits' : 'Revert Commit'),
    // Asked with no commit, as Find Action asks each command: off; off with a merge among them.
    enabled: (at?: LogCommitContext) =>
      at !== undefined &&
      at.commits.every((commit) => commit.parents.length < 2) &&
      applying.get() !== at.worktree,
    run: (at) => apply('revert', at),
  });
  // After Reset Current Branch to Here…, as IntelliJ's (Git.Log.ContextMenu).
  menus.contribute({ menu: 'log/commit', item: { command: 'log.revert' }, group: 'g', order: 1 });
  // Continue shows once no file is in conflict: until then, Resolve Conflicts… does.
  registerDuring(
    services,
    'vcs.continueCherryPick',
    'Continue Cherry-Pick',
    'cherry-pick',
    continuePick,
    (worktree) => !stateOf(worktree).conflicts,
  );
  registerDuring(services, 'vcs.abortCherryPick', 'Abort Cherry-Pick', 'cherry-pick', (h, w) =>
    abort(h, w, 'cherry-pick'),
  );
  registerDuring(services, 'vcs.abortRevert', 'Abort Revert', 'revert', (h, w) =>
    abort(h, w, 'revert'),
  );
  // Last in IntelliJ's Git menu: Abort Revert, then Cherry-Pick's.
  for (const command of ['vcs.abortRevert', 'vcs.continueCherryPick', 'vcs.abortCherryPick']) {
    menus.contribute({ menu: 'main/git', item: { command }, group: 'd' });
  }
}
