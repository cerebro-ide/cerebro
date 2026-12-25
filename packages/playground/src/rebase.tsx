// Git → Rebase…, as IntelliJ's (`GitRebase`, `GitRebaseDialog`, `GitRebaseOption`, their words from
// `GitBundle`): its dialog, then git's rebase, on as Continue Rebase goes when it stops; with
// --interactive, the commits first in the Rebasing Commits dialog.

import { effect, signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active, gitRepository, hostFor, type Host } from './environments.js';
import { currentBranch } from './git-fields.js';
import { branchField, gitOptions, type GitOption } from './git-options.js';
import { branchName, natural } from './git-refs.js';
import { rebaseInteractively, type RebaseFrom } from './interactive-rebase.js';
import { continueRebase } from './merge-rebase.js';
import { notificationsOf } from './notifications.js';
import { stateOf } from './repository-state.js';
import { refreshAll } from './shelf.js';

const notifications = notificationsOf('merge');

/**
 * IntelliJ's `GitRebaseOption`, in its order. --interactive's list has neither merges nor other
 * branches' rows, so it doesn't go with the options that make them (Cerebro's). The other branch (no flag in IntelliJ's popup) and --onto are fields of
 * the command, not options under it.
 */
const REBASE_OPTIONS: GitOption[] = [
  { flag: '', description: 'Select another branch to rebase', excludes: [], field: true },
  {
    flag: '--onto',
    description: 'Specify a new base for the rebased commits',
    excludes: [],
    field: true,
  },
  {
    flag: '--interactive',
    description: 'Edit commits before rebasing',
    excludes: ['--rebase-merges', '--update-refs'],
  },
  {
    flag: '--rebase-merges',
    description: 'Recreate commits topology',
    excludes: ['--interactive'],
  },
  { flag: '--keep-empty', description: 'Do not remove empty commits during rebase', excludes: [] },
  { flag: '--root', description: 'Rebase all commits in the branch', excludes: [] },
  {
    flag: '--update-refs',
    description: 'Auto-update branches pointing to rebased commits',
    excludes: ['--interactive'],
  },
  {
    flag: '--autosquash',
    description: 'Auto-squash commits marked for fixup or squash',
    excludes: ['--no-autosquash'],
  },
  {
    flag: '--no-autosquash',
    description: 'Override the Git config setting to disable automatic squashing',
    excludes: ['--autosquash'],
  },
];

/** What the Rebase dialog chose: the host's `git.rebase`'s. */
type RebaseChoice = Exclude<RebaseFrom, { hash: string }>;

/** Where the new base last chosen in a repository is kept, as IntelliJ's `newBase` setting. */
const baseKey = (worktree: string) => `cerebro.rebase.base:${worktree}`;

/**
 * IntelliJ's Rebase dialog: `git rebase`, then the base (a branch, tag or hash, suggested as it's
 * typed); with --onto, the new base first and the old one under it; with another branch, that
 * branch; the options under it, Modify options at the buttons' left. The base last chosen to start
 * with, when git still knows it. A base git doesn't know is said so on Rebase, as IntelliJ's.
 */
async function askRebase(host: Host, worktree: string): Promise<RebaseChoice | undefined> {
  const [refs, tags] = (await Promise.all([
    host.request('git.branches', { worktree }),
    host.request('git.tags', { path: worktree }),
  ])) as [{ ref: string }[], string[]];
  const names = refs.map((r) => r.ref);
  const local = names
    .filter((r) => r.startsWith('refs/heads/'))
    .map(branchName)
    .filter((b) => b !== undefined)
    .sort(natural);
  const remote = names
    .filter((r) => r.startsWith('refs/remotes/'))
    .map(branchName)
    .filter((b) => b !== undefined)
    .sort(natural);
  const refsToo = [...local, ...remote, ...[...tags].sort(natural)];
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(baseKey(worktree));
  } catch {
    // None kept.
  }
  const keep =
    kept !== null &&
    ((await host.request('git.validRevision', { path: worktree, revision: kept })) as boolean);
  const upstream = signal(keep ? (kept as string) : '');
  const onto = signal('');
  const branch = signal('');
  const options = gitOptions(
    REBASE_OPTIONS,
    'Add Rebase Options',
    `cerebro.rebase.options:${worktree}`,
    640,
  );
  const has = (flag: string) => options.chosen.get().includes(flag);
  /** What Rebase found git doesn't know: the field's name and its text then. */
  const unknown = signal<{ field: 'onto' | 'upstream'; text: string } | undefined>(undefined);
  // As IntelliJ's: --onto moves the base to its field, and back when it goes.
  let ontoBefore = false;
  const moving = effect(() => {
    const now = has('--onto');
    if (now === ontoBefore) return;
    ontoBefore = now;
    if (now) {
      onto.set(upstream.peek());
      upstream.set('');
    } else {
      upstream.set(onto.peek());
      onto.set('');
    }
  });
  /** Whether Rebase found git doesn't know the field's text, still as it was then. */
  const notKnown = (field: 'onto' | 'upstream') => {
    const missing = unknown.get();
    return missing?.field === field && (field === 'onto' ? onto : upstream).get() === missing.text;
  };
  // In IntelliJ's order (`doValidateAll`): the base, the new base, a rebase under way, the branch.
  const error = () => {
    if (!has('--root')) {
      if (upstream.get() === '') return has('--onto') ? 'Select an upstream' : 'Select a new base';
      if (notKnown('upstream')) return 'There is no such branch or tag';
    }
    if (has('--onto')) {
      if (onto.get() === '') return 'Select a new base';
      if (notKnown('onto')) return 'There is no such branch or tag';
    }
    if (stateOf(worktree).operation === 'rebase') {
      return 'Interactive rebase is already in progress for this Git root';
    }
    if (has('')) {
      const at = branch.get();
      if (at === '') return 'Select a branch to switch to';
      if (!local.includes(at)) return `Branch '${at}' does not exist`;
    }
    return undefined;
  };
  const choice = (): RebaseChoice => {
    // Each field shown is filled: Rebase is off until it is.
    const base = has('--root') ? undefined : upstream.peek();
    const newBase = has('--onto') ? onto.peek() : undefined;
    const other = has('') ? branch.peek() : undefined;
    return {
      options: options.chosen.peek().filter((o) => o !== '' && o !== '--onto' && o !== '--root'),
      ...(newBase === undefined ? {} : { onto: newBase }),
      ...(base === undefined ? {} : { upstream: base }),
      ...(other === undefined ? {} : { branch: other }),
    };
  };
  const chosen = await openDialog<RebaseChoice>({
    title: 'Rebase',
    width: 640,
    ok: {
      label: 'Rebase',
      enabled: () => error() === undefined,
      // As IntelliJ's `RevValidator`: the bases asked of git on Rebase only.
      check: async () => {
        const { onto: newBase, upstream: base } = choice();
        for (const [field, text] of [
          ['onto', newBase],
          ['upstream', base],
        ] as const) {
          if (text === undefined) continue;
          const valid = (await host.request('git.validRevision', {
            path: worktree,
            revision: text,
          })) as boolean;
          if (!valid) {
            unknown.set({ field, text });
            return false;
          }
        }
        return true;
      },
      accept: choice,
    },
    footer: options.link,
    // As IntelliJ's: each field built once, moved as options change, the base focused at first.
    content: () => {
      const newBase = branchField(onto, () => refsToo, {
        label: 'New base',
        placeholder: () => 'new base (branch or hash)',
        focus: false,
      });
      const base = branchField(upstream, () => refsToo, {
        label: 'Base',
        placeholder: () => (has('--onto') ? 'old base (branch or hash)' : 'branch or hash'),
        disabled: () => has('--root'),
      });
      const other = branchField(branch, () => local, {
        label: 'Branch to rebase',
        placeholder: () => 'source branch',
        focus: false,
      });
      return (
        <div class="playground-git-command">
          <div class="playground-git-command__row">
            <span class="playground-git-command__git">git rebase</span>
            {() =>
              has('--onto')
                ? [<span class="playground-git-command__git">--onto</span>, newBase]
                : [base, has('') ? other : null]
            }
          </div>
          {() =>
            has('--onto') ? (
              <div class="playground-git-command__row">
                {base}
                {has('') ? other : null}
              </div>
            ) : null
          }
          {options.shown}
          <span class="cerebro-dialog-field__error" role="alert">
            {() => error() ?? ''}
          </span>
        </div>
      );
    },
  }).result;
  moving.dispose();
  if (chosen) {
    options.keep();
    try {
      localStorage.setItem(baseKey(worktree), chosen.onto ?? chosen.upstream ?? '');
    } catch {
      // Not kept: the next rebase starts empty.
    }
  }
  return chosen;
}

/**
 * Rebases as chosen, with --interactive by the Rebasing Commits dialog; on through the Conflicts dialog when it stops, as IntelliJ's.
 */
async function rebaseChosen(host: Host, worktree: string, chosen: RebaseChoice): Promise<void> {
  const base = chosen.onto ?? chosen.upstream;
  const branch = chosen.branch ?? currentBranch(worktree) ?? 'HEAD';
  const done = base === undefined ? `Rebased ${branch}` : `Rebased ${branch} on ${base}`;
  if (chosen.options.includes('--interactive')) {
    const options = chosen.options.filter((o) => o !== '--interactive');
    const autosquash =
      options.includes('--autosquash') ||
      (!options.includes('--no-autosquash') &&
        ((await host.request('git.autoSquashes', { path: worktree })) as boolean));
    await rebaseInteractively({ host, worktree, from: { ...chosen, options }, autosquash, done });
    await refreshAll(worktree);
    return;
  }
  try {
    const result = await host.request('git.rebase', { path: worktree, ...chosen });
    if (result === 'conflicts') {
      await continueRebase(host, worktree, 'stopped', done);
      return;
    }
    notifications.notify({ title: 'Rebase successful', content: done });
  } catch (error) {
    notifications.notify({
      title: 'Rebase failed',
      content: (error as Error).message,
      type: 'error',
      display: 'sticky',
    });
  }
  await refreshAll(worktree);
}

/** Git → Rebase…, as IntelliJ's: there whatever's under way, its dialog saying when a rebase is. */
export function setupRebase(services: MenuServices): void {
  const { commands, menus } = services;
  const target = () => {
    const env = active();
    const host = env && hostFor(env.id);
    return env && host && gitRepository.get() ? { worktree: env.id, host } : undefined;
  };
  commands.register({
    id: 'vcs.rebase',
    label: 'Rebase',
    dialog: true,
    enabled: () => target() !== undefined,
    run: () => {
      const { host, worktree } = target() as { host: Host; worktree: string };
      return askRebase(host, worktree)
        .then((chosen) => chosen && rebaseChosen(host, worktree, chosen))
        .catch((error: unknown) => {
          console.error('Rebase failed', error);
        });
    },
  });
  // After Merge… and its actions, before the Rebase menu.
  menus.contribute({ menu: 'main/git', item: { command: 'vcs.rebase' }, group: 'am', order: -1 });
}
