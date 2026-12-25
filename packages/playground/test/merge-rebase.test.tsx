import { CommandRegistry, displayText, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupConflicts } from '../src/conflicts.js';
import { useProjects, workspace } from '../src/environments.js';
import { setupInteractiveRebase } from '../src/interactive-rebase.js';
import { setupMergeRebase } from '../src/merge-rebase.js';
import { setupRebase } from '../src/rebase.js';
import { notifications } from '../src/notifications.js';
import { readState } from '../src/repository-state.js';
import {
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  popupItems,
  press,
  project,
  savedBefore,
  unsavedEdit,
} from './fakes.js';

/** The repository as the host sees it, and how what's asked of it goes. */
const git = {
  state: { conflicts: false } as Record<string, unknown>,
  /** What each continue or skip gives, in turn: done, conflicts, or an error. */
  stops: [] as ('done' | 'conflicts' | Error)[],
  conflicted: [] as string[],
  fails: undefined as Error | undefined,
  /** The branch rebased: none for a detached HEAD. */
  yours: 'feature' as string | undefined,
  tracking: {
    branch: 'feature' as string | undefined,
    upstream: { remote: 'origin', branch: 'main' } as
      { remote: string; branch: string } | undefined,
  },
  unmerged: ['refs/heads/v2', 'refs/remotes/origin/main'] as string[] | Error,
  /** The branches, local and remote (with a slash). */
  refs: [] as string[],
  merged: { kind: 'merged', files: 2, commits: 1 } as { kind: string; [key: string]: unknown },
  tags: ['v1.0'],
  /** What git knows, as `git.validRevision` answers. */
  known: (revision: string) => revision !== 'nowhere',
  /** What a rebase gives: done, conflicts, or an error. */
  rebased: 'done' as 'done' | 'conflicts' | Error,
};
const host = new FakeHost({
  'git.state': () => git.state,
  'git.continue': () => next(),
  'git.skipCommit': () => next(),
  'git.abort': () => {
    if (git.fails) throw git.fails;
    git.state = { conflicts: false };
    return null;
  },
  'git.conflicts': () => ({
    operation: 'rebase',
    yours: git.yours,
    theirs: 'main',
    files: git.conflicted.map((path) => ({ path, yours: 'modified', theirs: 'modified' })),
  }),
  'git.acceptSide': () => {
    git.conflicted = [];
    return null;
  },
  'git.shelves': () => [],
  'git.stashes': () => [],
  'git.tracking': () => git.tracking,
  'git.branches': () =>
    git.refs.map((b) => ({
      ref: b.includes('/') ? `refs/remotes/${b}` : `refs/heads/${b}`,
    })),
  'git.unmerged': () => {
    if (git.unmerged instanceof Error) throw git.unmerged;
    return git.unmerged;
  },
  'git.merge': () => {
    if (git.fails) throw git.fails;
    if (git.merged.kind === 'conflicts') git.conflicted = ['a.ts'];
    return git.merged;
  },
  'git.tags': () => git.tags,
  'git.validRevision': (p: { revision: string }) => git.known(p.revision),
  'git.rebase': () => {
    if (git.rebased instanceof Error) throw git.rebased;
    if (git.rebased === 'conflicts') git.conflicted = ['a.ts'];
    return git.rebased;
  },
  'git.continueUpdate': () => ({ kind: 'updated', files: 4, commits: 3, restored: true }),
});
const next = () => {
  const stop = git.stops.shift() ?? 'done';
  if (stop instanceof Error) throw stop;
  if (stop === 'conflicts') git.conflicted = ['a.ts'];
  return stop;
};

/** The project, its worktree on branch feature. */
const repository = () => project('/r/feature', host, [{ id: '/r/feature', branch: 'feature' }]);

const commands = new CommandRegistry();
const menus = new MenuRegistry();
const services: MenuServices = { commands, menus, keymap: new Keymap('other') };

beforeAll(() => {
  useProjects([repository(), project('/s', undefined)]);
  setupConflicts(services);
  setupMergeRebase(services);
  setupRebase(services);
  setupInteractiveRebase(services, () => undefined);
});

beforeEach(() => {
  workspace.openOrActivate({ id: '/r/feature', name: 'feature', branch: 'feature' });
  git.stops = [];
  git.conflicted = [];
  git.fails = undefined;
  git.yours = 'feature';
  git.tracking = { branch: 'feature', upstream: { remote: 'origin', branch: 'main' } };
  git.unmerged = ['refs/heads/v2', 'refs/remotes/origin/main'];
  git.merged = { kind: 'merged', files: 2, commits: 1 };
  git.tags = ['v1.0'];
  git.known = (revision) => revision !== 'nowhere';
  git.rebased = 'done';
  git.refs = ['feature', 'v10', 'main', 'v2', 'origin/HEAD', 'origin/main', 'origin/feature'];
  localStorage.clear();
});

afterEach(async () => {
  await closeAll();
  host.asked.length = 0;
  vi.restoreAllMocks();
});

/** The Git menu's items as it shows them, its Rebase menu's after, in `state`. */
const menu = async (state: Record<string, unknown>) => {
  git.state = state;
  await readState('/r/feature');
  const labels = (name: string) =>
    visibleEntries(services, name).map((e) =>
      'command' in e ? displayText(e.label, e.dialog) : 'label' in e ? displayText(e.label) : '-',
    );
  return [...labels('main/git'), ...labels('main/git/rebase')];
};
const last = () => notifications.all.get(0);
/** Runs a command, as the menu does, giving what it does to wait on. */
const exec = (id: string) => Promise.resolve(commands.get(id)?.run(undefined));
const run = (id: string) => Promise.resolve({ done: exec(id) });

describe('the Git menu during a merge or a rebase', () => {
  it('shows each action only while it applies, as IntelliJ’s', async () => {
    // Merge… but while a merge is under way; during a rebase, off. Rebase… always.
    expect(await menu({ conflicts: false })).toEqual(['Merge…', 'Rebase…']);
    expect(commands.isEnabled('vcs.merge')).toBe(true);
    expect(await menu({ operation: 'merge', conflicts: true })).toEqual([
      'Abort Merge',
      'Rebase…',
      'Resolve Conflicts…',
    ]);
    expect(await menu({ operation: 'merge', conflicts: false })).toEqual([
      'Commit Merge',
      'Abort Merge',
      'Rebase…',
    ]);
    expect(await menu({ operation: 'rebase', conflicts: true })).toEqual([
      'Merge…',
      'Rebase…',
      'Rebase',
      'Resolve Conflicts…',
      'Abort Rebase',
      'Continue Rebase',
      'Skip Commit',
    ]);
    expect(commands.isEnabled('vcs.merge')).toBe(false);
    // Without a host, Merge… and Rebase… alone, off.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(visibleEntries(services, 'main/git').map((e) => 'command' in e && e.command)).toEqual([
      'vcs.merge',
      'vcs.rebase',
    ]);
    expect(commands.isEnabled('vcs.merge')).toBe(false);
    expect(commands.isEnabled('vcs.rebase')).toBe(false);
    expect(commands.get('vcs.merge')?.run(undefined)).toBeUndefined();
    await exec('vcs.abortMerge');
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });
});

describe('Commit Merge', () => {
  it('commits the merge, or says why it couldn’t', async () => {
    await menu({ operation: 'merge', conflicts: false });
    await exec('vcs.commitMerge');
    expect(host.params('git.continue')).toEqual([{ path: '/r/feature' }]);
    // The menu read again after.
    expect(host.params('git.state').length).toBeGreaterThan(1);
    git.stops = [new Error('nothing to commit')];
    await exec('vcs.commitMerge');
    expect(last()).toMatchObject({
      title: 'Merge commit failed',
      content: 'nothing to commit',
      type: 'error',
    });
  });
});

describe('Abort Merge and Abort Rebase', () => {
  it('ask first, as IntelliJ’s, then abort and say so', async () => {
    await menu({ operation: 'merge', conflicts: true });
    let done = exec('vcs.abortMerge');
    await dialog();
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toBe('Abort Merge');
    expect(await dialogText()).toBe('Abort merge?');
    await press('Cancel');
    await done;
    expect(host.params('git.abort')).toEqual([]);
    done = exec('vcs.abortMerge');
    await press('Abort');
    await done;
    expect(host.params('git.abort')).toEqual([{ path: '/r/feature', operation: 'merge' }]);
    expect(last()).toMatchObject({ title: '', content: 'Merge abort succeeded' });
    await menu({ operation: 'rebase', conflicts: true });
    done = exec('vcs.abortRebase');
    expect(await dialogText()).toBe('Abort rebase in feature?');
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toBe('Abort Rebase');
    await press('Abort');
    await done;
    expect(last()).toMatchObject({ content: 'Abort rebase succeeded' });
  });

  it('say why they couldn’t', async () => {
    git.fails = new Error('fatal: no rebase in progress');
    for (const [operation, command, title] of [
      ['merge', 'vcs.abortMerge', 'Merge abort failed'],
      ['rebase', 'vcs.abortRebase', 'Abort rebase failed'],
    ] as const) {
      await menu({ operation, conflicts: false });
      const done = exec(command);
      await press('Abort');
      await done;
      expect(last()).toMatchObject({
        title,
        content: 'fatal: no rebase in progress',
        type: 'error',
        display: 'sticky',
      });
    }
  });
});

describe('Continue Rebase and Skip Commit', () => {
  it('say the rebase succeeded, naming the branch rebased', async () => {
    await menu({ operation: 'rebase', conflicts: false });
    await exec('vcs.continueRebase');
    expect(last()).toMatchObject({ title: 'Rebase successful', content: 'Rebased feature' });
    // A detached HEAD's: no branch to name.
    git.yours = undefined;
    await exec('vcs.skipCommit');
    expect(host.params('git.skipCommit')).toEqual([{ path: '/r/feature' }]);
    expect(last()).toMatchObject({ title: 'Rebase successful', content: 'Rebased' });
  });

  it('show the Conflicts dialog at conflicts, and go on once none is left', async () => {
    await menu({ operation: 'rebase', conflicts: false });
    git.stops = ['conflicts', 'done'];
    const { done } = await run('vcs.continueRebase');
    expect(await dialogText()).toContain('Rebasing branch feature onto branch main');
    await press('Accept Yours');
    await done;
    expect(host.params('git.continue')).toHaveLength(2);
    expect(last()?.title).toBe('Rebase successful');
  });

  it('say the rebase stopped when the dialog’s closed, with Resolve…, Continue and Abort', async () => {
    await menu({ operation: 'rebase', conflicts: true });
    git.stops = ['conflicts'];
    let { done } = await run('vcs.skipCommit');
    await dialog();
    await press('Close');
    await done;
    const stopped = last();
    expect(stopped).toMatchObject({
      title: 'Rebase stopped due to conflicts',
      type: 'warning',
      display: 'sticky',
    });
    expect(stopped?.actions.map((a) => a.label)).toEqual(['Resolve…', 'Continue', 'Abort']);
    // Resolve…: the dialog again, closed with files left; then resolved, and on.
    stopped?.actions[0]?.run();
    await dialog();
    await press('Close');
    await expect.poll(() => host.params('git.state').length).toBeGreaterThan(1);
    stopped?.actions[0]?.run();
    await dialog();
    await press('Accept Yours');
    await expect.poll(() => last()?.title).toBe('Rebase successful');
    // Continue and Abort.
    git.conflicted = ['a.ts'];
    stopped?.actions[1]?.run();
    await expect.poll(() => host.params('git.continue').length).toBeGreaterThan(1);
    stopped?.actions[2]?.run();
    await press('Abort');
    await expect.poll(() => host.params('git.abort')).toHaveLength(1);
    ({ done } = await run('vcs.continueRebase'));
    await done;
  });

  it('say why the rebase couldn’t go on', async () => {
    await menu({ operation: 'rebase', conflicts: false });
    git.stops = [new Error('error: you have unstaged changes')];
    await exec('vcs.continueRebase');
    expect(last()).toMatchObject({
      title: 'Continue rebase failed',
      content: 'error: you have unstaged changes',
      type: 'error',
    });
  });
});

describe('what fails besides', () => {
  it('is logged: the lists read after, say', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await menu({ operation: 'merge', conflicts: false });
    host.answers['git.shelves'] = () => {
      throw new Error('gone');
    };
    await exec('vcs.commitMerge');
    expect(error.mock.calls[0]?.[0]).toBe('Commit Merge failed');
    host.answers['git.shelves'] = () => [];
    // Without a host, nothing runs.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(await exec('vcs.commitMerge')).toBeUndefined();
  });
});

describe('Merge…', () => {
  /** Opens the dialog from the Git menu, out of any merge or rebase. */
  const open = async () => {
    await menu({ conflicts: false });
    const done = exec('vcs.merge');
    const shown = await dialog();
    const field = shown.querySelector('.playground-git-branch__field') as HTMLInputElement;
    return {
      done,
      shown,
      field,
      title: shown.querySelector('.cerebro-dialog__title')?.textContent,
      error: () => shown.querySelector('[role="alert"]')?.textContent,
      ok: () =>
        [...shown.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
          (b) => b.textContent === 'Merge',
        ) as HTMLButtonElement,
      /** Types a branch, replacing what's there. */
      type: async (text: string) => {
        await userEvent.clear(field);
        if (text !== '') await userEvent.type(field, text);
      },
      /** Chooses options in Add Merge Options, by their descriptions. */
      choose: async (...descriptions: string[]) => {
        await userEvent.click(
          [...shown.querySelectorAll('button')].find(
            (b) => b.textContent === 'Modify options',
          ) as HTMLElement,
        );
        await popupItems();
        for (const description of descriptions) {
          await userEvent.click(
            [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].find(
              (r) => r.querySelector('.cerebro-popup-item__label')?.textContent === description,
            ) as HTMLElement,
          );
        }
        await userEvent.keyboard('{Escape}');
        await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
      },
    };
  };

  it('asks in IntelliJ’s dialog, from the upstream, and merges it', async () => {
    const { title, shown, field, done, type } = await open();
    expect(title).toBe('Merge into feature');
    expect(shown.querySelector('.playground-git-command__git')?.textContent).toBe('git merge');
    expect(field.value).toBe('origin/main');
    // Local branches, then remote ones, each in natural order; no remote HEAD.
    await type('');
    expect(
      [...document.querySelectorAll('.playground-git-branch__suggestion')].map(
        (s) => s.textContent,
      ),
    ).toEqual(['feature', 'main', 'v2', 'v10', 'origin/feature', 'origin/main']);
    await type('origin/main');
    await press('Merge');
    await done;
    expect(host.params('git.merge')).toEqual([
      { path: '/r/feature', branch: 'origin/main', options: [] },
    ]);
    expect(last()?.title).toBe('2 files updated in 1 commit');
  });

  it('has the branch focused and selected as the dialog shows, for keys typed at once', async () => {
    /** What has the focus, and what of it is selected, as the dialog is first in the page. */
    const asShown = new Promise<[Element | null, string]>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.cerebro-dialog')) return;
        observer.disconnect();
        const field = document.activeElement as HTMLInputElement | null;
        resolve([
          field,
          field?.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) ?? '',
        ]);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    const { field, done } = await open();
    expect(await asShown).toEqual([field, 'origin/main']);
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('saves the documents first, as IntelliJ’s `GitMergeAction`', async () => {
    await unsavedEdit(host, '/r/feature/a.ts');
    const { done, type } = await open();
    await type('origin/main');
    await press('Merge');
    await done;
    expect(savedBefore(host, '/r/feature/a.ts', 'git.merge')).toBe(true);
  });

  it('starts at the branch merged last, kept for the repository', async () => {
    const first = await open();
    await first.type('v2');
    await press('Merge');
    await first.done;
    expect((await open()).field.value).toBe('v2');
  });

  it('says what’s wrong with the branch, one merged already once the host says', async () => {
    const { error, ok, type } = await open();
    await type('');
    expect(error()).toBe('The merge branch should be selected.');
    expect(ok().disabled).toBe(true);
    await type('nowhere');
    expect(error()).toBe('There is no matching branch.');
    await type('main');
    expect(error()).toBe("Branch 'main' is already merged");
    expect(ok().disabled).toBe(true);
    await type('v2');
    expect(error()).toBe('');
  });

  it('doesn’t say what’s merged when the host can’t, and logs why', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.unmerged = new Error('no');
    const { error, type } = await open();
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the branches not merged failed');
    await type('main');
    expect(error()).toBe('');
  });

  it('is Merge Changes when detached, from the first branch without an upstream', async () => {
    git.tracking = { branch: undefined, upstream: undefined };
    const { title, field } = await open();
    expect(title).toBe('Merge Changes');
    expect(field.value).toBe('feature');
    // No branch at all (a repository without commits): none.
    await closeAll();
    git.refs = [];
    expect((await open()).field.value).toBe('');
  });

  it('merges with the options chosen, and with -m, the message written', async () => {
    const { shown, choose, done } = await open();
    await choose(
      'Specify a message for the merge commit',
      'Create a merge commit even if it can be fast-forwarded',
    );
    const label = shown.querySelector('.playground-git-command__message') as HTMLElement;
    expect(label.textContent.trim()).toBe('Commit message:');
    await userEvent.type(label.querySelector('textarea') as HTMLElement, 'Merged it');
    await press('Merge');
    await done;
    expect(host.params('git.merge')).toEqual([
      { path: '/r/feature', branch: 'origin/main', options: ['--no-ff'], message: 'Merged it' },
    ]);
    // Kept for next time; -m's message isn't.
    const again = await open();
    expect(
      [...again.shown.querySelectorAll('.playground-git-options__option')].map(
        (o) => o.firstChild?.textContent,
      ),
    ).toEqual(['-m', '--no-ff']);
    expect(again.shown.querySelector('textarea')?.value).toBe('');
  });

  it('says why it failed, in IntelliJ’s words for Merge', async () => {
    git.fails = new Error(
      'error: Your local changes to the following files would be overwritten by merge:\n\ta.ts',
    );
    const first = await open();
    await press('Merge');
    await first.done;
    expect(last()).toMatchObject({
      title: 'Git Merge Failed',
      content:
        'Your local changes will be overwritten by merge.\nCommit, stash, or revert them to proceed.',
    });
    git.fails = new Error('merge: nope - not something we can merge');
    const second = await open();
    await press('Merge');
    await second.done;
    expect(last()).toMatchObject({ title: 'Git Merge failed', content: git.fails.message });
  });

  it('shows the Conflicts dialog at conflicts, then commits the merge, but with --no-commit', async () => {
    git.merged = { kind: 'conflicts', resume: { method: 'merge', before: 'abc', commits: 3 } };
    const first = await open();
    await press('Merge');
    await expect.poll(dialogText).toContain('a.ts');
    await press('Accept Yours');
    await first.done;
    expect(host.params('git.continueUpdate')).toEqual([
      { path: '/r/feature', resume: { method: 'merge', before: 'abc', commits: 3 } },
    ]);
    expect(last()?.title).toBe('4 files updated in 3 commits');
    const second = await open();
    await second.choose('Do not commit the merge result');
    await press('Merge');
    await expect.poll(dialogText).toContain('a.ts');
    await press('Accept Yours');
    await second.done;
    expect(host.params('git.continueUpdate')).toHaveLength(1);
  });

  it('does nothing when cancelled, and starts afresh when nothing can be kept', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const first = await open();
    await press('Cancel');
    await first.done;
    expect(host.params('git.merge')).toEqual([]);
    const second = await open();
    await second.type('v2');
    await press('Merge');
    await second.done;
    expect((await open()).field.value).toBe('origin/main');
  });

  it('logs what fails outside the merge', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useProjects([
      project('/r/feature', new FakeHost({ 'git.state': () => ({ conflicts: false }) })),
      project('/s', undefined),
    ]);
    await exec('vcs.merge');
    expect(logged.mock.calls[0]?.[0]).toBe('Merge failed');
    useProjects([repository(), project('/s', undefined)]);
  });
});

describe('Rebase…', () => {
  /** Opens the dialog from the Git menu, in `state`. */
  const open = async (state: Record<string, unknown> = { conflicts: false }) => {
    await menu(state);
    const done = exec('vcs.rebase');
    const shown = await dialog();
    const field = (label: string) =>
      shown.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) as HTMLInputElement;
    return {
      done,
      shown,
      field,
      error: () => shown.querySelector('[role="alert"]')?.textContent,
      ok: () =>
        [...shown.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
          (b) => b.textContent === 'Rebase',
        ) as HTMLButtonElement,
      /** Types into a field, by its label, replacing what's there. */
      type: async (label: string, text: string) => {
        await userEvent.clear(field(label));
        if (text !== '') await userEvent.type(field(label), text);
      },
      /** Toggles options in Add Rebase Options, by their descriptions. */
      choose: async (...descriptions: string[]) => {
        await userEvent.click(
          [...shown.querySelectorAll('button')].find(
            (b) => b.textContent === 'Modify options',
          ) as HTMLElement,
        );
        await popupItems();
        for (const description of descriptions) {
          await userEvent.click(
            [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].find(
              (r) => r.querySelector('.cerebro-popup-item__label')?.textContent === description,
            ) as HTMLElement,
          );
        }
        await userEvent.keyboard('{Escape}');
        await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
      },
      chips: () =>
        [...shown.querySelectorAll('.playground-git-options__option')].map(
          (o) => o.firstChild?.textContent,
        ),
    };
  };

  it('asks in IntelliJ’s dialog, and rebases the branch on the base', async () => {
    const { shown, field, done, error, ok, type } = await open();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Rebase');
    expect(shown.querySelector('.playground-git-command__git')?.textContent).toBe('git rebase');
    expect(field('Base').placeholder).toBe('branch or hash');
    expect(error()).toBe('Select a new base');
    expect(ok().disabled).toBe(true);
    // Local branches, then remote ones, then tags.
    await type('Base', 'v');
    expect(
      [...document.querySelectorAll('.playground-git-branch__suggestion')].map(
        (s) => s.textContent,
      ),
    ).toEqual(['v2', 'v10', 'v1.0']);
    await type('Base', 'main');
    expect(error()).toBe('');
    await press('Rebase');
    await done;
    expect(host.params('git.rebase')).toEqual([
      { path: '/r/feature', options: [], upstream: 'main' },
    ]);
    expect(last()).toMatchObject({
      title: 'Rebase successful',
      content: 'Rebased feature on main',
    });
  });

  it('moves the base to --onto’s new base, and back, the old one asked under it', async () => {
    const { field, done, error, type, choose } = await open();
    await type('Base', 'main');
    await choose('Specify a new base for the rebased commits');
    expect(field('New base').value).toBe('main');
    expect(field('Base').value).toBe('');
    expect(field('Base').placeholder).toBe('old base (branch or hash)');
    // The fields moved, the focus left where it was.
    expect(document.activeElement?.closest('.cerebro-popup')).toBeNull();
    expect(error()).toBe('Select an upstream');
    await choose('Specify a new base for the rebased commits');
    expect(field('Base').value).toBe('main');
    await choose('Specify a new base for the rebased commits');
    await type('Base', 'v2');
    await type('New base', '');
    expect(error()).toBe('Select a new base');
    await type('New base', 'main');
    await press('Rebase');
    await done;
    expect(host.params('git.rebase')).toEqual([
      { path: '/r/feature', options: [], onto: 'main', upstream: 'v2' },
    ]);
    // The new base is the one kept.
    expect((await open()).field('Base').value).toBe('main');
  });

  it('lists the commits first with --interactive, those marked in place when git is set so', async () => {
    const rows = () =>
      [...document.querySelectorAll('.playground-rebase__subject')].map((s) => s.textContent);
    const commit = (hash: string, message: string) => ({ hash, subject: message, message });
    host.answers['git.rebaseCommits'] = () => [
      commit('aaaa1111', 'One'),
      commit('bbbb2222', 'Two'),
      commit('cccc3333', 'fixup! One'),
    ];
    host.answers['git.commits'] = () => [];
    host.answers['git.interactiveRebase'] = () => 'done';
    let set = true;
    host.answers['git.autoSquashes'] = () => set;
    const { done, type, choose, chips } = await open();
    await type('Base', 'main');
    await choose('Edit commits before rebasing');
    expect(chips()).toEqual(['--interactive']);
    await press('Rebase');
    await expect.poll(rows).toEqual(['One', 'fixup! One', 'Two']);
    await press('Start Rebasing');
    await done;
    const from = { path: '/r/feature', options: [], upstream: 'main' };
    expect(host.params('git.rebaseCommits')).toEqual([from]);
    expect(host.params('git.interactiveRebase')).toEqual([
      {
        ...from,
        expected: ['aaaa1111', 'bbbb2222', 'cccc3333'],
        entries: [
          { action: 'pick', hash: 'aaaa1111' },
          { action: 'fixup', hash: 'cccc3333' },
          { action: 'pick', hash: 'bbbb2222' },
        ],
      },
    ]);
    expect(host.params('git.rebase')).toEqual([]);
    expect(last()).toMatchObject({ content: 'Rebased feature on main' });
    // Not set so: as they are, but with --autosquash; never with --no-autosquash.
    set = false;
    for (const [option, order] of [
      [undefined, ['One', 'Two', 'fixup! One']],
      ['Auto-squash commits marked for fixup or squash', ['One', 'fixup! One', 'Two']],
    ] as const) {
      const again = await open();
      if (option !== undefined) await again.choose(option);
      await press('Rebase');
      await expect.poll(rows).toEqual(order);
      await press('Cancel');
      await again.done;
    }
    set = true;
    const { choose: change, done: end } = await open();
    await change(
      'Auto-squash commits marked for fixup or squash',
      'Override the Git config setting to disable automatic squashing',
    );
    await press('Rebase');
    await expect.poll(rows).toEqual(['One', 'Two', 'fixup! One']);
    await press('Cancel');
    await end;
    localStorage.clear();
  });

  it('rebases from the root, another branch, with the options chosen', async () => {
    const { field, done, error, type, choose, chips } = await open();
    await choose(
      'Rebase all commits in the branch',
      'Select another branch to rebase',
      'Recreate commits topology',
    );
    expect(chips()).toEqual(['--root', '--rebase-merges']);
    expect(field('Base').disabled).toBe(true);
    expect(error()).toBe('Select a branch to switch to');
    await type('Branch to rebase', 'nope');
    expect(error()).toBe("Branch 'nope' does not exist");
    await type('Branch to rebase', 'v2');
    expect(error()).toBe('');
    await press('Rebase');
    await done;
    expect(host.params('git.rebase')).toEqual([
      { path: '/r/feature', options: ['--rebase-merges'], branch: 'v2' },
    ]);
    expect(last()).toMatchObject({ title: 'Rebase successful', content: 'Rebased v2' });
    // The options are kept, but the fields'.
    const again = await open();
    expect(again.chips()).toEqual(['--root', '--rebase-merges']);
    expect(again.field('Branch to rebase')).toBeNull();
    // With --onto and another branch: both under the new base.
    await again.choose(
      'Specify a new base for the rebased commits',
      'Select another branch to rebase',
    );
    const rows = again.shown.querySelectorAll('.playground-git-command__row');
    expect(
      [...(rows[1]?.querySelectorAll('input') ?? [])].map((i) => i.getAttribute('aria-label')),
    ).toEqual(['Base', 'Branch to rebase']);
    expect(again.field('Base').disabled).toBe(true);
    expect(again.error()).toBe('Select a new base');
  });

  it('says on Rebase that git doesn’t know a base, until it’s changed', async () => {
    const { done, error, ok, type, choose } = await open();
    await type('Base', 'nowhere');
    await userEvent.click(ok());
    await expect.poll(error).toBe('There is no such branch or tag');
    expect(ok().disabled).toBe(true);
    await type('Base', 'main');
    expect(error()).toBe('');
    // --onto's new base, asked first.
    await choose('Specify a new base for the rebased commits');
    await type('Base', 'v2');
    await type('New base', 'nowhere');
    await userEvent.click(ok());
    await expect.poll(error).toBe('There is no such branch or tag');
    await type('Base', 'nowhere');
    await type('New base', 'v10');
    await userEvent.click(ok());
    await expect.poll(error).toBe('There is no such branch or tag');
    await press('Cancel');
    await done;
    expect(host.params('git.rebase')).toEqual([]);
  });

  it('starts at the base last chosen while git still knows it', async () => {
    const first = await open();
    await first.type('Base', 'v2');
    await press('Rebase');
    await first.done;
    const second = await open();
    expect(second.field('Base').value).toBe('v2');
    await press('Cancel');
    await second.done;
    git.known = (revision) => revision !== 'v2';
    expect((await open()).field('Base').value).toBe('');
  });

  it('says when a rebase is under way', async () => {
    const { error, ok, type } = await open({ operation: 'rebase', conflicts: true });
    await type('Base', 'main');
    expect(error()).toBe('Interactive rebase is already in progress for this Git root');
    expect(ok().disabled).toBe(true);
  });

  it('shows the Conflicts dialog at conflicts, and goes on once none is left', async () => {
    git.rebased = 'conflicts';
    const { done, type } = await open();
    await type('Base', 'main');
    await press('Rebase');
    await expect.poll(dialogText).toContain('a.ts');
    await press('Accept Yours');
    await done;
    expect(host.params('git.continue')).toHaveLength(1);
    expect(last()).toMatchObject({
      title: 'Rebase successful',
      content: 'Rebased feature on main',
    });
  });

  it('says why it failed, in git’s words; HEAD when detached', async () => {
    git.rebased = new Error('fatal: invalid upstream');
    const first = await open();
    await first.type('Base', 'main');
    await press('Rebase');
    await first.done;
    expect(last()).toMatchObject({
      title: 'Rebase failed',
      content: 'fatal: invalid upstream',
      type: 'error',
      display: 'sticky',
    });
    git.rebased = 'done';
    useProjects([
      project('/r/feature', host, [{ id: '/r/feature', branch: 'detached' }]),
      project('/s', undefined),
    ]);
    const second = await open();
    await press('Rebase');
    await second.done;
    expect(last()?.content).toBe('Rebased HEAD on main');
    useProjects([repository(), project('/s', undefined)]);
  });

  it('starts afresh when nothing can be kept', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const first = await open();
    await first.type('Base', 'v2');
    await press('Rebase');
    await first.done;
    expect((await open()).field('Base').value).toBe('');
  });

  it('logs what fails outside the rebase', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tags = host.answers['git.tags'];
    delete host.answers['git.tags'];
    await menu({ conflicts: false });
    await exec('vcs.rebase');
    expect(logged.mock.calls[0]?.[0]).toBe('Rebase failed');
    host.answers['git.tags'] = tags as NonNullable<typeof tags>;
  });
});
