// The Git menu's Merge…, and its actions during a merge or a rebase, as IntelliJ's (`GitMerge`,
// `GitMergeDialog`, `GitMergeOption`, `GitMergeCommitAction`, `GitAbortOperationAction`,
// `GitRebaseContinue`, `GitRebaseAbort`, `GitRebaseSkip`, `GitRebaseProcess`,
// `GitAbortRebaseProcess`, their words from `GitBundle`): Merge…, its dialog, then on as Pull goes;
// after it, Commit Merge (once no file is in conflict) and Abort Merge; after Rebase, its menu:
// Abort Rebase, Continue Rebase and Skip Commit. Each shows only while its operation is under way.

import { signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { resolveConflicts, type Conflicts } from './conflicts.js';
import { active, currentHost, gitRepository, hostFor, type Host } from './environments.js';
import { branchName, natural } from './git-refs.js';
import { branchField, gitOptions, type GitOption } from './git-options.js';
import { mergeAction } from './merge-action.js';
import { withTypos } from './message-typos.js';
import { notificationsOf } from './notifications.js';
import { stateOf } from './repository-state.js';
import { refreshAll } from './shelf.js';

const notifications = notificationsOf('merge');

type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

/** IntelliJ's confirmation before aborting: Abort, or Cancel. */
async function confirmAbort(title: string, message: string): Promise<boolean> {
  const yes = await openDialog<true>({
    title,
    width: 420,
    ok: { label: 'Abort', accept: () => true },
    content: () => <p class="playground-abort">{message}</p>,
  }).result;
  return yes === true;
}

/** Abort's words, as IntelliJ's: `GitAbortOperationAction`'s, and `GitAbortRebaseProcess`'s. */
const ABORT: Record<
  Operation,
  { title: string; ask: (worktree: string) => string; done: string; failed: string }
> = {
  merge: {
    title: 'Abort Merge',
    ask: () => 'Abort merge?',
    done: 'Merge abort succeeded',
    failed: 'Merge abort failed',
  },
  rebase: {
    title: 'Abort Rebase',
    ask: (worktree) => `Abort rebase in ${worktree.split(/[\\/]/).at(-1) as string}?`,
    done: 'Abort rebase succeeded',
    failed: 'Abort rebase failed',
  },
  'cherry-pick': {
    title: 'Abort Cherry-pick',
    ask: () => 'Abort cherry-pick?',
    done: 'Cherry-pick abort succeeded',
    failed: 'Cherry-pick abort failed',
  },
  revert: {
    title: 'Abort Revert',
    ask: () => 'Abort revert?',
    done: 'Revert abort succeeded',
    failed: 'Revert abort failed',
  },
};

/** IntelliJ's Abort Merge, Abort Rebase, Abort Cherry-Pick and Abort Revert: asks, then git's `--abort`. */
export async function abort(host: Host, worktree: string, operation: Operation): Promise<void> {
  const words = ABORT[operation];
  if (!(await confirmAbort(words.title, words.ask(worktree)))) return;
  try {
    await host.request('git.abort', { path: worktree, operation });
    notifications.notify({ content: words.done });
  } catch (error) {
    notifications.notify({
      title: words.failed,
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  }
  await refreshAll(worktree);
}

/**
 * A Git menu action shown only while `operation` is under way in the active worktree (and `shows`
 * says so): run on it, what fails besides what git says (in a notification) logged.
 */
export function registerDuring(
  { commands }: MenuServices,
  id: string,
  label: string,
  operation: Operation,
  run: (host: Host, worktree: string) => Promise<void>,
  shows: (worktree: string) => boolean = () => true,
): void {
  /** The active worktree, and its host, while `operation` is under way in it. */
  const during = () => {
    const env = active();
    const host = currentHost();
    return env && host && stateOf(env.id).operation === operation
      ? { worktree: env.id, host }
      : undefined;
  };
  commands.register({
    id,
    label,
    visible: () => {
      const under = during();
      return under !== undefined && shows(under.worktree);
    },
    run: () => {
      const under = during();
      return under === undefined
        ? undefined
        : run(under.host, under.worktree).catch((error: unknown) => {
            console.error(`${label} failed`, error);
          });
    },
  });
}

/** IntelliJ's Commit Merge: the merge committed with git's message. */
async function commitMerge(host: Host, worktree: string): Promise<void> {
  try {
    await host.request('git.continue', { path: worktree });
  } catch (error) {
    notifications.notify({
      title: 'Merge commit failed',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  }
  await refreshAll(worktree);
}

/**
 * IntelliJ's Continue Rebase and Skip Commit, as its `GitRebaseProcess`; or on from a rebase just
 * stopped at conflicts (`stopped`, as the branches popup's Rebase onto). At conflicts, the Conflicts
 * dialog, then on once none is left; if some are, "Rebase stopped due to conflicts", with Resolve…,
 * Continue and Abort; at the end, "Rebase successful", and what it did (`done`, else git's).
 */
export async function continueRebase(
  host: Host,
  worktree: string,
  how: 'continue' | 'skip' | 'stopped' = 'continue',
  done?: string,
): Promise<void> {
  try {
    // The branch rebased, as git keeps it while the rebase is under way.
    const { yours } = (await host.request('git.conflicts', { path: worktree })) as Conflicts;
    let stopped =
      how === 'stopped' ||
      (await host.request(how === 'skip' ? 'git.skipCommit' : 'git.continue', {
        path: worktree,
      })) === 'conflicts';
    while (stopped && (await resolveConflicts(worktree))) {
      stopped = (await host.request('git.continue', { path: worktree })) === 'conflicts';
    }
    if (stopped) {
      notifications.notify({
        title: 'Rebase stopped due to conflicts',
        type: 'warning',
        display: 'sticky',
        actions: [
          { label: 'Resolve…', run: () => void resolveAndContinue(host, worktree, done) },
          { label: 'Continue', run: () => void continueRebase(host, worktree, 'continue', done) },
          { label: 'Abort', run: () => void abort(host, worktree, 'rebase') },
        ],
      });
    } else {
      notifications.notify({
        title: 'Rebase successful',
        content: done ?? (yours === undefined ? 'Rebased' : `Rebased ${yours}`),
      });
    }
  } catch (error) {
    notifications.notify({
      title: 'Continue rebase failed',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  }
  await refreshAll(worktree);
}

/** The stopped notification's Resolve…: the dialog, then on if none is left. */
async function resolveAndContinue(host: Host, worktree: string, done?: string): Promise<void> {
  if (await resolveConflicts(worktree)) await continueRebase(host, worktree, 'continue', done);
  else await refreshAll(worktree);
}

/** IntelliJ's `GitMergeOption`: each flag, what it does, and those it can't go with. */
const MERGE_OPTIONS: GitOption[] = [
  {
    flag: '--no-ff',
    description: 'Create a merge commit even if it can be fast-forwarded',
    excludes: ['--ff-only', '--squash'],
  },
  {
    flag: '--ff-only',
    description: 'Merge only if it can be fast-forwarded',
    excludes: ['--no-ff', '--squash', '-m'],
  },
  {
    flag: '--squash',
    description: 'Create a single commit for all merged changes',
    excludes: ['--no-ff', '--ff-only', '-m'],
  },
  {
    flag: '-m',
    description: 'Specify a message for the merge commit',
    excludes: ['--ff-only', '--squash', '--no-commit'],
  },
  { flag: '--no-commit', description: 'Do not commit the merge result', excludes: ['-m'] },
  {
    flag: '--no-verify',
    description: 'Bypass the pre-merge and commit message hooks',
    excludes: [],
  },
  {
    flag: '--allow-unrelated-histories',
    description: 'Allow merging histories that do not share a common ancestor.',
    excludes: [],
  },
];

/** What the Merge dialog chose. */
interface MergeChoice {
  branch: string;
  options: string[];
  message: string;
}

/** Where the branch last merged in a repository is kept, as IntelliJ keeps it per project. */
const branchKey = (worktree: string) => `cerebro.merge.branch:${worktree}`;

function keptBranch(worktree: string): string | null {
  try {
    return localStorage.getItem(branchKey(worktree));
  } catch {
    return null;
  }
}

/**
 * IntelliJ's Merge dialog, "Merge into main": `git merge` and the branch, its branches suggested as
 * it's typed, local then remote; the options chosen under it, each removable, and Modify options at
 * the buttons' left; with -m, the commit's message under them. The branch last merged to start with,
 * else the upstream, else the first. One merged already is said so, once the host says which are.
 */
async function askMerge(host: Host, worktree: string): Promise<MergeChoice | undefined> {
  const [tracking, refs] = (await Promise.all([
    host.request('git.tracking', { path: worktree }),
    host.request('git.branches', { worktree }),
  ])) as [
    { branch: string | undefined; upstream: { remote: string; branch: string } | undefined },
    { ref: string }[],
  ];
  const names = refs.map((r) => r.ref);
  const local = names.filter((r) => r.startsWith('refs/heads/'));
  const branches = [
    ...local
      .map(branchName)
      .filter((b) => b !== undefined)
      .sort(natural),
    ...names
      .filter((r) => !local.includes(r))
      .map(branchName)
      .filter((b) => b !== undefined)
      .sort(natural),
  ];
  const kept = keptBranch(worktree);
  const upstream = tracking.upstream && `${tracking.upstream.remote}/${tracking.upstream.branch}`;
  const branch = signal(
    [kept, upstream].find((b) => b != null && branches.includes(b)) ?? branches[0] ?? '',
  );
  /** Those not merged yet, once the host says (IntelliJ reads them in the background). */
  const unmerged = signal<(string | undefined)[] | undefined>(undefined);
  host.request('git.unmerged', { path: worktree }).then(
    (list) => {
      unmerged.set((list as string[]).map(branchName));
    },
    (error: unknown) => {
      console.error('Reading the branches not merged failed', error);
    },
  );
  const options = gitOptions(
    MERGE_OPTIONS,
    'Add Merge Options',
    `cerebro.merge.options:${worktree}`,
    640,
  );
  const message = signal('');
  const error = () => {
    const at = branch.get();
    if (at === '') return 'The merge branch should be selected.';
    if (!branches.includes(at)) return 'There is no matching branch.';
    const left = unmerged.get();
    return left === undefined || left.includes(at) ? undefined : `Branch '${at}' is already merged`;
  };
  const chosen = await openDialog<MergeChoice>({
    title: tracking.branch === undefined ? 'Merge Changes' : `Merge into ${tracking.branch}`,
    width: 560,
    ok: {
      label: 'Merge',
      enabled: () => error() === undefined,
      accept: () => ({
        branch: branch.peek(),
        options: options.chosen.peek(),
        message: message.peek(),
      }),
    },
    footer: options.link,
    content: () => (
      <div class="playground-git-command">
        <div class="playground-git-command__row">
          <span class="playground-git-command__git">git merge</span>
          {branchField(branch, () => branches)}
        </div>
        {options.shown}
        {() =>
          options.chosen.get().includes('-m') ? (
            <label class="playground-git-command__message">
              Commit message:
              {withTypos(
                (
                  <textarea
                    class="cerebro-dialog-field__input playground-git-command__message-field"
                    on:input={(event) => {
                      message.set((event.currentTarget as HTMLTextAreaElement).value);
                    }}
                  />
                ) as HTMLTextAreaElement,
                () => message.get(),
              )}
            </label>
          ) : null
        }
        <span class="cerebro-dialog-field__error" role="alert">
          {() => error() ?? ''}
        </span>
      </div>
    ),
  }).result;
  if (chosen) {
    options.keep();
    try {
      localStorage.setItem(branchKey(worktree), chosen.branch);
    } catch {
      // Not kept: the next merge starts at the upstream.
    }
  }
  return chosen;
}

/** Merges what the dialog chose, then goes on as IntelliJ's `GitMergeAction`. */
async function mergeChosen(host: Host, worktree: string, chosen: MergeChoice): Promise<void> {
  const withMessage = chosen.options.includes('-m');
  await mergeAction(
    host,
    worktree,
    'Merge',
    () =>
      host.request('git.merge', {
        path: worktree,
        branch: chosen.branch,
        options: chosen.options.filter((o) => o !== '-m'),
        // The message only when there's one, as IntelliJ's: else git's.
        ...(withMessage ? { message: chosen.message } : {}),
      }),
    !chosen.options.includes('--no-commit'),
  );
}

/** Git's actions for a merge or a rebase under way, as IntelliJ's, in its Git menu. */
export function setupMergeRebase(services: MenuServices): void {
  const { commands, menus } = services;
  const register = (
    id: string,
    label: string,
    operation: Operation,
    run: (host: Host, worktree: string) => Promise<void>,
    shows?: (worktree: string) => boolean,
  ) => {
    registerDuring(services, id, label, operation, run, shows);
  };
  /** The active worktree, and its host, in a git project. */
  const target = () => {
    const env = active();
    const host = env && hostFor(env.id);
    return env && host && gitRepository.get() ? { worktree: env.id, host } : undefined;
  };
  // Merge…: hidden while a merge is under way, as IntelliJ's; off during a rebase.
  commands.register({
    id: 'vcs.merge',
    label: '&Merge',
    dialog: true,
    visible: () => {
      const at = target();
      return at === undefined || stateOf(at.worktree).operation !== 'merge';
    },
    enabled: () => {
      const at = target();
      return at !== undefined && stateOf(at.worktree).operation === undefined;
    },
    run: () => {
      const at = target();
      if (!at) return undefined;
      return askMerge(at.host, at.worktree)
        .then((chosen) => chosen && mergeChosen(at.host, at.worktree, chosen))
        .then(() => refreshAll(at.worktree))
        .catch((error: unknown) => {
          console.error('Merge failed', error);
        });
    },
  });
  // Commit Merge shows once no file is in conflict: until then, Resolve Conflicts… does.
  register('vcs.commitMerge', 'Commit Merge', 'merge', commitMerge, (w) => !stateOf(w).conflicts);
  register('vcs.abortMerge', 'Abort Merge', 'merge', (h, w) => abort(h, w, 'merge'));
  register('vcs.abortRebase', 'Abort Rebase', 'rebase', (h, w) => abort(h, w, 'rebase'));
  register('vcs.continueRebase', 'Continue Rebase', 'rebase', (h, w) => continueRebase(h, w));
  register('vcs.skipCommit', 'Skip Commit', 'rebase', (h, w) => continueRebase(h, w, 'skip'));
  // IntelliJ's second group: Merge…, its actions, then the Rebase menu, then Resolve Conflicts….
  menus.contribute({ menu: 'main/git', item: { command: 'vcs.merge' }, group: 'am', order: -2 });
  menus.contribute({
    menu: 'main/git',
    item: { command: 'vcs.commitMerge' },
    group: 'am',
    order: -2,
  });
  menus.contribute({
    menu: 'main/git',
    item: { command: 'vcs.abortMerge' },
    group: 'am',
    order: -2,
  });
  menus.contribute({
    menu: 'main/git',
    item: { submenu: 'main/git/rebase', label: '&Rebase' },
    group: 'am',
  });
  for (const command of ['vcs.abortRebase', 'vcs.continueRebase', 'vcs.skipCommit']) {
    menus.contribute({ menu: 'main/git/rebase', item: { command } });
  }
}
