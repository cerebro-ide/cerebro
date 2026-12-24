// Update Project, as IntelliJ's (Git → Update Project…, Ctrl+T): its dialog first, Merge or Rebase,
// with Don't show again (Version Control → Show options before update brings it back); then the
// host fetches the upstream's remote and merges or rebases, local changes in the way shelved or
// stashed meanwhile (Version Control → Git's settings). "Updating…" on the status bar meanwhile.
// How it went is a notification, in IntelliJ's words: "2 files updated in 1 commit", "Nothing to
// update", or why it couldn't. At conflicts, the Conflicts dialog shows; once none is left, the
// update carries on (the merge committed, the rebase continued), as IntelliJ's `GitConflictResolver`.
// The dialog's Reset to the Remote Branch, at its left, puts the branch where its upstream is instead,
// after asking when commits would be lost. Closed with some left, the notification's Resolve… shows the dialog again, carrying on no more.

import { signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { resolveConflicts } from './conflicts.js';
import { saveBeforeGit } from './documents.js';
import { active, currentHost, gitRepository, hostFor, type Host } from './environments.js';
import { branchField } from './git-options.js';
import { viewCommits, type HashRange } from './git-log.js';
import { notificationsOf } from './notifications.js';
import { globalSettings, save } from './settings.js';
import { refreshAll } from './shelf.js';

const notifications = notificationsOf('update');

type UpdateMethod = 'merge' | 'rebase';
/** What's chosen: Branch Default does as git's configuration says for the branch. */
type Method = UpdateMethod | 'branchDefault';
const METHODS: Readonly<Record<Method, string>> = {
  merge: 'Merge',
  rebase: 'Rebase',
  branchDefault: 'Branch Default',
};

interface NoUpstream {
  kind: 'noUpstream';
  branch: string;
}

/** What stops an update, or leaves nothing to do. */
type NotUpdated =
  | { kind: 'unfinished'; state: 'merge' | 'rebase' | 'unmerged' }
  | { kind: 'detached' }
  | NoUpstream
  | { kind: 'nothing' };

/** How an update went: the host's `git.update`. */
type Updated =
  | NotUpdated
  | { kind: 'updated'; files: number; commits: number; range: HashRange; restored: boolean }
  | { kind: 'conflicts'; method: UpdateMethod; saved: boolean; resume: unknown };

/** How resetting to the upstream went, or the commits it would lose: the host's `git.resetToUpstream`. */
type Reset =
  | NotUpdated
  | { kind: 'losing'; upstream: string; head: string; commits: { hash: string; subject: string }[] }
  | { kind: 'reset'; upstream: string; lost: number; restored: boolean };

/** A remote branch to update from in the upstream's place; `track`: made the upstream first. */
interface UpdateFrom {
  remote: string;
  branch: string;
  track?: boolean;
}

/** While an update runs. */
export const updating = signal(false);

/** The app's commands, for View saved changes…: given by `setupUpdate`. */
let commands: MenuServices['commands'];

const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/** IntelliJ's words for what stopped an update before it started. */
const UNFINISHED = {
  merge: 'You have unfinished merge. These conflicts must be resolved before update.',
  rebase: 'You have unfinished rebase process. These conflicts must be resolved before update.',
  unmerged: 'Unmerged files detected. These conflicts must be resolved before update.',
} as const;

/** Asks how to update, as IntelliJ's Update Project dialog; undefined when cancelled. */
async function askMethod(): Promise<Method | 'reset' | undefined> {
  const method = signal(globalSettings.get('git.updateMethod') as Method);
  const silent = signal(false);
  const handle = openDialog<Method | 'reset'>({
    title: 'Update Project',
    width: 480,
    ok: { accept: () => method.peek() },
    footer: () => (
      <button
        class="cerebro-dialog__button"
        on:click={() => {
          handle.close('reset');
        }}
      >
        Reset to the Remote Branch
      </button>
    ),
    content: () => [
      <div role="radiogroup" aria-label="Update method">
        {(Object.keys(METHODS) as Method[]).map((value) => (
          <label class="playground-rollback__option">
            <input
              type="radio"
              name="update-method"
              checked={() => method.get() === value}
              on:change={() => {
                method.set(value);
              }}
            />
            {METHODS[value]}
          </label>
        ))}
      </div>,
      <label class="playground-rollback__option playground-update__silent">
        <input
          type="checkbox"
          on:change={(event) => {
            silent.set((event.currentTarget as HTMLInputElement).checked);
          }}
        />
        Don't show again
      </label>,
    ],
  });
  const chosen = await handle.result;
  // Resetting is for this once: neither it nor Don't show again is kept.
  if (chosen === undefined || chosen === 'reset') return chosen;
  // Kept, as IntelliJ's dialog keeps it in the settings.
  globalSettings.layers.global.set('git.updateMethod', chosen);
  if (silent.peek()) globalSettings.layers.global.set('vcs.showUpdateOptions', false);
  save(globalSettings, ['global']);
  return chosen;
}

/**
 * Asks which remote branch to update a branch without an upstream from, as IntelliJ's (its words are
 * from memory, a claim); undefined when cancelled, null with none to choose from. The one of the same
 * name to start with, else main or master; tracked from then on if it's the same name's, as an
 * update from main needn't make Push go there.
 */
async function chooseUpstream(
  host: Host,
  worktree: string,
  current: string,
): Promise<UpdateFrom | undefined | null> {
  const [{ remotes }, branches] = (await Promise.all([
    host.request('git.tracking', { path: worktree }),
    host.request('git.branches', { worktree }),
  ])) as [{ remotes: string[] }, { ref: string }[]];
  /** Each remote's branches, by their names here; a remote's own name may have slashes. */
  const offered = new Map(
    remotes.flatMap((remote) => {
      const prefix = `refs/remotes/${remote}/`;
      return branches.flatMap(({ ref }): [string, UpdateFrom][] => {
        const branch = ref.slice(prefix.length);
        return ref.startsWith(prefix) && branch !== 'HEAD'
          ? [[`${remote}/${branch}`, { remote, branch }]]
          : [];
      });
    }),
  );
  if (offered.size === 0) return null;
  const names = [...offered.keys()].sort();
  const named = (branch: string) => names.find((name) => offered.get(name)?.branch === branch);
  const same = named(current);
  const chosen = signal(same ?? named('main') ?? named('master') ?? '');
  const track = signal(same !== undefined);
  return openDialog<UpdateFrom>({
    title: 'Choose Upstream Branch',
    width: 480,
    ok: {
      label: 'Update',
      enabled: () => offered.has(chosen.get()),
      accept: () => ({ ...(offered.get(chosen.peek()) as UpdateFrom), track: track.peek() }),
    },
    content: () => [
      <p>{current} has no tracked branch. Update it from:</p>,
      branchField(chosen, () => names),
      <label class="playground-rollback__option playground-update__silent">
        <input
          type="checkbox"
          checked={() => track.get()}
          on:change={(event) => {
            track.set((event.currentTarget as HTMLInputElement).checked);
          }}
        />
        Set as the tracked branch
      </label>,
    ],
  }).result;
}

/** What the Conflicts dialog says over the list during an update, as IntelliJ's. */
const DURING = {
  merge: 'Merge conflicts detected. Resolve them before continuing update.',
  rebase: 'Merge conflicts detected. Resolve them before continuing rebase.',
} as const;

/**
 * IntelliJ's, when what was saved before an operation (`update`, `checkout`) stays saved
 * (`GitPreservingProcess`): View saved changes… shows the shelf, or the stashes.
 */
export function notRestored(operation: string, saveChanges: 'shelve' | 'stash'): void {
  stillSaved('Local changes were not restored', operation, saveChanges);
}

/**
 * When what was saved before an operation couldn't be put back as it was: merged into the files with
 * conflicts, the Conflicts dialog, as IntelliJ's (`UnstashConflictResolver`), and what was saved is
 * kept, said so; else as `notRestored`.
 */
export async function restoredWithConflicts(
  worktree: string,
  operation: string,
  saveChanges: 'shelve' | 'stash',
): Promise<void> {
  const state = await hostFor(worktree)?.request('git.state', { path: worktree });
  if (!(state as { conflicts: boolean } | undefined)?.conflicts) {
    notRestored(operation, saveChanges);
    return;
  }
  const resolved = await resolveConflicts(
    worktree,
    `Your uncommitted changes, put back after ${operation}, conflict with the files:`,
  );
  stillSaved(
    resolved ? 'Local changes were merged back' : 'Local changes were restored with conflicts',
    operation,
    saveChanges,
  );
}

/** Says that what was saved before an operation still is, View saved changes… showing where. */
function stillSaved(title: string, operation: string, saveChanges: 'shelve' | 'stash'): void {
  notifications.notify({
    title,
    content: `Before ${operation} your uncommitted changes were saved to ${saveChanges === 'shelve' ? 'shelf' : 'stash'}.`,
    type: 'warning',
    display: 'sticky',
    actions: [
      {
        label: 'View saved changes…',
        run: () => {
          commands.execute(saveChanges === 'shelve' ? 'vcs.showShelf' : 'vcs.showStash');
        },
      },
    ],
  });
}

/** Says how an update went, as IntelliJ's notifications. */
async function report(
  worktree: string,
  updated: Updated,
  saveChanges: 'shelve' | 'stash',
): Promise<void> {
  const notify = notifications.notify.bind(notifications);
  const failed = (title: string, content: string) => {
    notify({ title, content, type: 'error', display: 'sticky', group: 'update' });
  };
  switch (updated.kind) {
    case 'unfinished':
      failed('Cannot update', UNFINISHED[updated.state]);
      return;
    case 'detached':
      failed(
        'Cannot Update: No Current Branch',
        "You are in the 'detached HEAD' state, which means that you're not on any branch. Checkout a branch to be able to update the project.",
      );
      return;
    case 'noUpstream':
      failed('Cannot update', `${updated.branch} has no tracked branch`);
      return;
    case 'nothing':
      notify({ title: 'Nothing to update', type: 'warning', group: 'update' });
      return;
    case 'updated':
      notify({
        title: `${plural(updated.files, 'file')} updated in ${plural(updated.commits, 'commit')}`,
        group: 'update',
        actions: [
          {
            label: 'View Commits',
            run: () => {
              viewCommits(updated.range);
            },
          },
        ],
      });
      if (!updated.restored) await restoredWithConflicts(worktree, 'update', saveChanges);
      return;
    case 'conflicts': {
      // IntelliJ's `notifyUnresolvedRemain`, its Resolve… showing the dialog again.
      const pending = 'There are pending unresolved conflicts.';
      notify({
        ...(updated.method === 'merge'
          ? { title: 'Cannot complete update', content: pending }
          : {
              title: 'Cannot continue rebase',
              content: `${pending} Then you may continue rebase. You also may abort rebase to restore the original branch and stop rebasing.`,
            }),
        type: 'warning',
        display: 'sticky',
        group: 'update',
        actions: [
          {
            label: 'Resolve…',
            run: () => {
              void resolveConflicts(worktree)
                .then(() => refreshAll(worktree))
                .catch((error: unknown) => {
                  console.error('Resolving the conflicts failed', error);
                });
            },
          },
        ],
      });
      if (updated.saved) notRestored('update', saveChanges);
    }
  }
}

/**
 * Resets a worktree's branch to its upstream, local changes kept; asks first when commits the upstream
 * hasn't would be lost, naming them. Or to `from`. A branch without an upstream is given back.
 */
async function resetToUpstream(
  host: Host,
  worktree: string,
  save: 'shelve' | 'stash',
  from?: UpdateFrom,
): Promise<NoUpstream | undefined> {
  const params = { path: worktree, save, ...(from ? { from } : {}) };
  let went = (await host.request('git.resetToUpstream', params)) as Reset;
  // Asked again if HEAD has moved meanwhile.
  while (went.kind === 'losing') {
    const { upstream, head, commits } = went;
    const sure = await openDialog<true>({
      title: `Reset to ${upstream}`,
      width: 520,
      content: () => [
        <p class="cerebro-selectable">
          {commits.length === 1
            ? 'This commit isn’t'
            : `These ${String(commits.length)} commits aren’t`}{' '}
          in {upstream}, and will be lost from the branch:
        </p>,
        <ul class="playground-rollback__files">
          {commits.map(({ hash, subject }) => (
            <li>
              {hash.slice(0, 8)} {subject}
            </li>
          ))}
        </ul>,
      ],
      ok: { label: 'Reset', accept: () => true },
    }).result;
    if (!sure) return undefined;
    went = (await host.request('git.resetToUpstream', { ...params, losing: head })) as Reset;
  }
  if (went.kind === 'noUpstream') return went;
  if (went.kind !== 'reset') {
    await report(worktree, went, save);
    return undefined;
  }
  notifications.notify({
    title: `Reset to ${went.upstream}`,
    content: went.lost === 0 ? '' : `${plural(went.lost, 'local commit')} dropped`,
    group: 'update',
  });
  if (!went.restored) await restoredWithConflicts(worktree, 'update', save);
  return undefined;
}

/**
 * Merges the upstream, or another remote branch, or rebases on it, through its conflicts to its end.
 * A branch without an upstream is given back.
 */
async function takeUpstream(
  host: Host,
  worktree: string,
  method: Method,
  save: 'shelve' | 'stash',
  from?: UpdateFrom,
): Promise<NoUpstream | undefined> {
  let updated = (await host.request('git.update', {
    path: worktree,
    method,
    save,
    ...(from ? { from } : {}),
  })) as Updated;
  // At conflicts, the dialog; with none left, on to the next stop, or the end.
  while (
    updated.kind === 'conflicts' &&
    (await resolveConflicts(worktree, DURING[updated.method]))
  ) {
    updated = (await host.request('git.continueUpdate', {
      path: worktree,
      resume: updated.resume,
    })) as Updated;
  }
  if (updated.kind === 'noUpstream') return updated;
  await report(worktree, updated, save);
  return undefined;
}

/**
 * Updates a worktree's branch from its upstream, after the Update Project dialog while Show options
 * before update is on; or from another remote branch: rebased on it, as Pull's --rebase does
 * (IntelliJ's `GitPull` runs the update for it), or by `method`, as the branches popup's Pull into
 * Current Using Rebase and Using Merge do.
 */
export async function updateProject(
  worktree: string,
  from?: { remote: string; branch: string },
  given?: UpdateMethod,
): Promise<void> {
  const host = hostFor(worktree);
  if (!host || updating.peek()) return;
  const method = from
    ? (given ?? 'rebase')
    : globalSettings.get('vcs.showUpdateOptions') === false
      ? (globalSettings.get('git.updateMethod') as Method)
      : await askMethod();
  if (method === undefined) return;
  const saveChanges = globalSettings.get('git.saveChanges') as 'shelve' | 'stash';
  updating.set(true);
  try {
    await saveBeforeGit();
    const go = (at?: UpdateFrom) =>
      method === 'reset'
        ? resetToUpstream(host, worktree, saveChanges, at)
        : takeUpstream(host, worktree, method, saveChanges, at);
    const alone = await go(from);
    if (alone) {
      const chosen = await chooseUpstream(host, worktree, alone.branch);
      if (chosen) await go(chosen);
      else if (chosen === null) await report(worktree, alone, saveChanges);
    }
  } catch (error) {
    // Git's words: the fetch failed, or the merge or rebase couldn't start.
    notifications.notify({
      title: 'Update failed',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
      group: 'update',
    });
  } finally {
    updating.set(false);
  }
  // What the update changed, and what it saved, in the Commit window.
  await refreshAll(worktree);
}

/** Git → Update Project…, with IntelliJ's Ctrl+T. */
export function setupUpdate(services: MenuServices): void {
  const { menus, keymap } = services;
  commands = services.commands;
  commands.register({
    id: 'vcs.update',
    label: 'Update Project',
    icon: 'update',
    dialog: true,
    enabled: () =>
      active() !== undefined &&
      currentHost() !== undefined &&
      gitRepository.get() &&
      !updating.get(),
    run: () =>
      updateProject((active() as NonNullable<ReturnType<typeof active>>).id).catch(
        (error: unknown) => {
          console.error('Updating the project failed', error);
        },
      ),
  });
  keymap?.bindDefault('Mod+T', 'vcs.update');
  menus.contribute({ menu: 'main/git', item: { command: 'vcs.update' }, group: 'a', order: 2 });
}
