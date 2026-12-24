import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { globalSettings } from '../src/settings.js';
import { setupLog } from '../src/git-log.js';
import { setupUpdate, updateProject, updating } from '../src/update.js';
import {
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  press,
  project,
  savedBefore,
  unsavedEdit,
} from './fakes.js';

/** How the host says the update went: what it gives, or the error it fails with. */
/** HEAD before and after an update. */
const RANGE = { start: 'a1', end: 'b2' };

/** A branch without an upstream: updates only from a branch chosen. */
const ALONE = { kind: 'noUpstream', branch: 'side' };

const git = {
  updated: { kind: 'nothing' } as unknown,
  /** How resetting to the upstream goes, each time it's asked. */
  reset: [] as unknown[],
  remotes: [] as string[],
  branches: [] as string[],
  /** Held until it resolves: an update under way. */
  hold: undefined as Promise<void> | undefined,
  /** The files in conflict, and how the update goes on once none is. */
  conflicted: [] as string[],
  continued: { kind: 'updated', files: 1, commits: 1, range: RANGE, restored: true } as unknown,
};
const host = new FakeHost({
  'git.state': () => ({ conflicts: git.conflicted.length > 0 }),
  'git.update': async ({ from }: { from?: unknown }) => {
    await git.hold;
    if (from && git.updated === ALONE) return { kind: 'nothing' };
    if (git.updated instanceof Error) throw git.updated;
    return git.updated;
  },
  'git.continueUpdate': () => git.continued,
  'git.resetToUpstream': () => {
    const next = git.reset.shift();
    if (next instanceof Error) throw next;
    return next;
  },
  'git.conflicts': () => ({
    operation: 'merge',
    files: git.conflicted.map((path) => ({ path, yours: 'modified', theirs: 'modified' })),
  }),
  'git.acceptSide': () => {
    git.conflicted = [];
    return null;
  },
  'git.tracking': () => ({ remotes: git.remotes }),
  'git.branches': () => git.branches.map((ref) => ({ ref })),
  'git.shelves': () => [],
  'git.stashes': () => [],
});

const commands = new CommandRegistry();
const menus = new MenuRegistry();
const keymap = new Keymap('other');
const services: MenuServices = { commands, menus, keymap };
const shown: string[] = [];

beforeAll(() => {
  useProjects([project('/r', host), project('/s', undefined)]);
  setupUpdate(services);
  for (const id of ['vcs.showShelf', 'vcs.showStash']) {
    commands.register({
      id,
      label: id,
      run: () => {
        shown.push(id);
      },
    });
  }
});

beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  git.updated = { kind: 'nothing' };
  git.hold = undefined;
  git.remotes = [];
  git.branches = [];
  git.conflicted = [];
  shown.length = 0;
});

afterEach(async () => {
  await closeAll();
  host.asked.length = 0;
  for (const id of ['git.updateMethod', 'git.saveChanges', 'vcs.showUpdateOptions']) {
    globalSettings.layers.global.reset(id);
  }
  vi.restoreAllMocks();
});

const last = () => notifications.all.get(0);
/** How many times View Commits showed the Git tool window. */
let shownLog = 0;
const radios = async () =>
  [...(await dialog()).querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((r) => [
    r.parentElement?.textContent,
    r.checked,
  ]);
/** Updates without the dialog, as after Don't show again. */
const silently = () => {
  globalSettings.layers.global.set('vcs.showUpdateOptions', false);
};
/** Runs Update Project silently and waits for its notification. */
const updated = async (as: unknown) => {
  git.updated = as;
  silently();
  const before = notifications.all.length;
  commands.execute('vcs.update');
  await expect.poll(() => notifications.all.length).toBeGreaterThan(before);
};

describe('Update Project', () => {
  it('asks Merge or Rebase first, as IntelliJ’s dialog, and keeps the choice', async () => {
    expect(keymap.shortcutsFor('vcs.update')).toEqual(['Ctrl+T']);
    expect(JSON.stringify(menus.entries('main/git'))).toContain('vcs.update');
    commands.execute('vcs.update');
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Update Project');
    expect(await radios()).toEqual([
      ['Merge', true],
      ['Rebase', false],
      ['Branch Default', false],
    ]);
    await userEvent.click(shown.querySelectorAll('input[type="radio"]')[1] as HTMLElement);
    await press('OK');
    await expect
      .poll(() => host.params('git.update'))
      .toEqual([{ path: '/r', method: 'rebase', save: 'shelve' }]);
    expect(globalSettings.get('git.updateMethod')).toBe('rebase');
    // Asked again next time, with the choice kept.
    await expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
    commands.execute('vcs.update');
    expect(await radios()).toEqual([
      ['Merge', false],
      ['Rebase', true],
      ['Branch Default', false],
    ]);
    await userEvent.click((await dialog()).querySelectorAll('input[type="radio"]')[2] as Element);
    await press('OK');
    await expect
      .poll(() => host.params('git.update')[1])
      .toEqual({ path: '/r', method: 'branchDefault', save: 'shelve' });
  });

  it('saves the documents first, as IntelliJ’s `VcsUpdateTask`', async () => {
    await unsavedEdit(host, '/r/a.ts');
    commands.execute('vcs.update');
    await press('OK');
    await expect.poll(() => host.params('git.update')).toHaveLength(1);
    expect(savedBefore(host, '/r/a.ts', 'git.update')).toBe(true);
  });

  it('rebases on another remote branch without asking, as Pull’s --rebase', async () => {
    await updateProject('/r', { remote: 'upstream', branch: 'dev' });
    expect(host.params('git.update')).toEqual([
      { path: '/r', method: 'rebase', save: 'shelve', from: { remote: 'upstream', branch: 'dev' } },
    ]);
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });

  it('asks which remote branch to update a branch without an upstream from', async () => {
    git.updated = ALONE;
    git.remotes = ['origin', 'team/fork'];
    git.branches = [
      'refs/heads/side',
      'refs/remotes/origin/HEAD',
      'refs/remotes/origin/main',
      'refs/remotes/team/fork/side',
    ];
    silently();
    const ask = async () => {
      await expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
      host.asked.length = 0;
      commands.execute('vcs.update');
      const box = await dialog();
      await expect.poll(() => box.textContent).toContain('side has no tracked branch.');
      return {
        field: box.querySelector('input[aria-label="Branch"]') as HTMLInputElement,
        track: box.querySelector('input[type="checkbox"]') as HTMLInputElement,
      };
    };
    // The one of its name, tracked from then on.
    let { field, track } = await ask();
    expect([field.value, track.checked]).toEqual(['team/fork/side', true]);
    await userEvent.fill(field, 'origin/HEAD');
    await expect
      .poll(async () =>
        [...(await dialog()).querySelectorAll('button')].find((b) => b.textContent === 'Update'),
      )
      .toMatchObject({ disabled: true });
    await userEvent.fill(field, 'team/fork/side');
    await press('Update');
    await expect.poll(() => last()?.title).toBe('Nothing to update');
    expect(host.params('git.update')).toEqual([
      { path: '/r', method: 'merge', save: 'shelve' },
      {
        path: '/r',
        method: 'merge',
        save: 'shelve',
        from: { remote: 'team/fork', branch: 'side', track: true },
      },
    ]);
    // Without one, main, not tracked unless asked.
    git.branches.pop();
    ({ field, track } = await ask());
    expect([field.value, track.checked]).toEqual(['origin/main', false]);
    await userEvent.click(track);
    await press('Update');
    await expect
      .poll(() => host.params('git.update')[1])
      .toMatchObject({ from: { remote: 'origin', branch: 'main', track: true } });
    git.branches = ['refs/remotes/origin/master'];
    expect((await ask()).field.value).toBe('origin/master');
    await press('Cancel');
    git.branches = ['refs/remotes/origin/dev'];
    expect((await ask()).field.value).toBe('');
    await press('Cancel');
    await expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
    expect(host.params('git.update')).toHaveLength(1);
  });

  it('asks it for Reset to the Remote Branch too', async () => {
    git.remotes = ['origin'];
    git.branches = ['refs/remotes/origin/side'];
    git.reset = [ALONE, { kind: 'nothing' }];
    commands.execute('vcs.update');
    await dialog();
    await press('Reset to the Remote Branch');
    await expect.poll(async () => (await dialog()).textContent).toContain('no tracked branch');
    await press('Update');
    await expect
      .poll(() => host.params('git.resetToUpstream')[1])
      .toEqual({
        path: '/r',
        save: 'shelve',
        from: { remote: 'origin', branch: 'side', track: true },
      });
  });

  it('does nothing when the dialog is cancelled', async () => {
    commands.execute('vcs.update');
    await dialog();
    await press('Cancel');
    expect(host.params('git.update')).toEqual([]);
  });

  it('doesn’t ask again after Don’t show again, until the setting brings it back', async () => {
    commands.execute('vcs.update');
    const shown = await dialog();
    await userEvent.click(shown.querySelector('input[type="checkbox"]') as HTMLElement);
    await press('OK');
    expect(globalSettings.get('vcs.showUpdateOptions')).toBe(false);
    await expect.poll(() => host.params('git.update')).toHaveLength(1);
    await expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
    globalSettings.layers.global.set('git.saveChanges', 'stash');
    commands.execute('vcs.update');
    await expect.poll(() => host.params('git.update')).toHaveLength(2);
    expect(host.params('git.update')[1]).toEqual({ path: '/r', method: 'merge', save: 'stash' });
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });

  it('resets to the remote branch, asking first when commits would be lost', async () => {
    const losing = (head: string, ...subjects: string[]) => ({
      kind: 'losing',
      upstream: 'origin/main',
      head,
      commits: subjects.map((subject) => ({ hash: 'abcdef0123456', subject })),
    });
    const reset = { kind: 'reset', upstream: 'origin/main', lost: 2, restored: true };
    /** The dialog's button pressed, then done once the command can run again. */
    const resetting = async (...went: unknown[]) => {
      git.reset = went;
      commands.execute('vcs.update');
      await dialog();
      await press('Reset to the Remote Branch');
    };
    const done = () => expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
    // Once more, HEAD having moved while it asked.
    await resetting(losing('h1', 'one', 'two'), losing('h2', 'three'), reset);
    await expect.poll(async () => (await dialog()).textContent).toContain('These 2 commits');
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Reset to origin/main',
    );
    expect(await dialogText()).toContain('abcdef01 one');
    await press('Reset');
    await expect.poll(async () => (await dialog()).textContent).toContain('This commit isn’t');
    await press('Reset');
    await expect.poll(() => last()?.title).toBe('Reset to origin/main');
    expect(last()?.content).toBe('2 local commits dropped');
    const at = { path: '/r', save: 'shelve' };
    expect(host.params('git.resetToUpstream')).toEqual([
      at,
      { ...at, losing: 'h1' },
      { ...at, losing: 'h2' },
    ]);
    expect(host.params('git.update')).toEqual([]);
    // The method kept is the other two's.
    expect(globalSettings.get('git.updateMethod')).toBe('merge');
    await done();
    // Cancelled, nothing's said.
    const before = notifications.all.length;
    await resetting(losing('h1', 'one'));
    await expect.poll(async () => (await dialog()).textContent).toContain('This commit isn’t');
    await press('Cancel');
    await done();
    expect(notifications.all.length).toBe(before);
    // Nothing lost, and local changes that didn't go back.
    await resetting({ ...reset, lost: 0, restored: false });
    await expect.poll(() => last()?.title).toBe('Local changes were not restored');
    expect(notifications.all.get(1)).toMatchObject({ title: 'Reset to origin/main' });
    expect(notifications.all.get(1)?.content).toBe('');
    await done();
    await resetting({ kind: 'nothing' });
    await expect.poll(() => last()?.title).toBe('Nothing to update');
    await done();
    await resetting(new Error('no network'));
    await expect.poll(() => last()?.title).toBe('Update failed');
    await done();
  });

  it('is disabled while one runs, and outside a git project with a host', async () => {
    let release!: () => void;
    git.hold = new Promise((resolve) => (release = resolve));
    silently();
    commands.execute('vcs.update');
    await expect.poll(() => updating.get()).toBe(true);
    expect(commands.isEnabled('vcs.update')).toBe(false);
    release();
    await expect.poll(() => updating.get()).toBe(false);
    expect(commands.isEnabled('vcs.update')).toBe(true);
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(commands.isEnabled('vcs.update')).toBe(false);
  });

  it('doesn’t start from elsewhere (the Push dialog’s banner) while one runs, or without a host', async () => {
    let release!: () => void;
    git.hold = new Promise((resolve) => (release = resolve));
    silently();
    commands.execute('vcs.update');
    await expect.poll(() => updating.get()).toBe(true);
    await updateProject('/r');
    await updateProject('/s');
    release();
    await expect.poll(() => updating.get()).toBe(false);
    expect(host.params('git.update')).toHaveLength(1);
  });

  it('says what it brought, in IntelliJ’s words, with View Commits', async () => {
    await updated({ kind: 'updated', files: 2, commits: 1, range: RANGE, restored: true });
    expect(last()).toMatchObject({ title: '2 files updated in 1 commit', type: 'information' });
    const view = last()?.actions[0];
    expect(view?.label).toBe('View Commits');
    setupLog({ commands: new CommandRegistry(), menus: new MenuRegistry() }, () => {
      shownLog++;
    });
    view?.run();
    expect(shownLog).toBe(1);
    await updated({ kind: 'updated', files: 1, commits: 3, range: RANGE, restored: true });
    expect(last()?.title).toBe('1 file updated in 3 commits');
    await updated({ kind: 'nothing' });
    expect(last()).toMatchObject({ title: 'Nothing to update', type: 'warning' });
  });

  it('says why it couldn’t, in IntelliJ’s words', async () => {
    const cases: [unknown, string, string][] = [
      [
        { kind: 'unfinished', state: 'merge' },
        'Cannot update',
        'You have unfinished merge. These conflicts must be resolved before update.',
      ],
      [
        { kind: 'unfinished', state: 'rebase' },
        'Cannot update',
        'You have unfinished rebase process. These conflicts must be resolved before update.',
      ],
      [
        { kind: 'unfinished', state: 'unmerged' },
        'Cannot update',
        'Unmerged files detected. These conflicts must be resolved before update.',
      ],
      [
        { kind: 'detached' },
        'Cannot Update: No Current Branch',
        "You are in the 'detached HEAD' state, which means that you're not on any branch. Checkout a branch to be able to update the project.",
      ],
      [{ kind: 'noUpstream', branch: 'alone' }, 'Cannot update', 'alone has no tracked branch'],
      [
        new Error('fatal: could not read from remote repository'),
        'Update failed',
        'fatal: could not read from remote repository',
      ],
    ];
    for (const [as, title, content] of cases) {
      await updated(as);
      expect(last()).toMatchObject({ title, content, type: 'error', display: 'sticky' });
    }
  });

  it('says when local changes saved weren’t put back, and shows them', async () => {
    await updated({ kind: 'updated', files: 1, commits: 1, range: RANGE, restored: false });
    expect(last()).toMatchObject({
      title: 'Local changes were not restored',
      content: 'Before update your uncommitted changes were saved to shelf.',
      type: 'warning',
    });
    last()?.actions[0]?.run();
    expect(shown).toEqual(['vcs.showShelf']);
    // A rebase's conflicts, the changes stashed: both said.
    globalSettings.layers.global.set('git.saveChanges', 'stash');
    git.conflicted = ['a.ts'];
    git.updated = { kind: 'conflicts', method: 'rebase', saved: true, resume: {} };
    silently();
    commands.execute('vcs.update');
    await dialog();
    await press('Close');
    await expect
      .poll(() => notifications.all.get(1))
      .toMatchObject({
        title: 'Cannot continue rebase',
        content:
          'There are pending unresolved conflicts. Then you may continue rebase. You also may abort rebase to restore the original branch and stop rebasing.',
      });
    expect(last()?.content).toBe('Before update your uncommitted changes were saved to stash.');
    last()?.actions[0]?.run();
    expect(shown).toEqual(['vcs.showShelf', 'vcs.showStash']);
  });

  it('resolves the conflicts of local changes put back, which stay saved', async () => {
    const went = { kind: 'updated', files: 1, commits: 1, range: RANGE, restored: false };
    git.conflicted = ['a.ts'];
    git.updated = went;
    silently();
    commands.execute('vcs.update');
    expect((await dialog()).textContent).toContain(
      'Your uncommitted changes, put back after update, conflict with the files:',
    );
    await press('Close');
    await expect.poll(() => last()?.title).toBe('Local changes were restored with conflicts');
    expect(last()?.content).toBe('Before update your uncommitted changes were saved to shelf.');
    await expect.poll(() => commands.isEnabled('vcs.update')).toBe(true);
    commands.execute('vcs.update');
    await dialog();
    await press('Accept Yours');
    await expect.poll(() => last()?.title).toBe('Local changes were merged back');
  });

  it('shows the Conflicts dialog at conflicts, and carries on once none is left', async () => {
    const resume = { method: 'merge', before: 'abc', commits: 1 };
    git.conflicted = ['a.ts'];
    git.updated = { kind: 'conflicts', method: 'merge', saved: false, resume };
    silently();
    commands.execute('vcs.update');
    expect(await dialogText()).toContain(
      'Merge conflicts detected. Resolve them before continuing update.',
    );
    await press('Accept Yours');
    await expect.poll(() => last()?.title).toBe('1 file updated in 1 commit');
    expect(host.params('git.continueUpdate')).toEqual([{ path: '/r', resume }]);
  });

  it('says conflicts are left when the dialog is closed, and Resolve… shows it again', async () => {
    git.conflicted = ['a.ts'];
    git.updated = { kind: 'conflicts', method: 'merge', saved: false, resume: {} };
    silently();
    commands.execute('vcs.update');
    await dialog();
    await press('Close');
    await expect.poll(last).toMatchObject({
      title: 'Cannot complete update',
      content: 'There are pending unresolved conflicts.',
      type: 'warning',
      display: 'sticky',
    });
    expect(host.params('git.continueUpdate')).toEqual([]);
    const shelves = host.params('git.shelves').length;
    last()?.actions[0]?.run();
    // What's being merged, this time.
    expect(await dialogText()).toContain('Merging branch');
    await press('Accept Yours');
    await expect.poll(() => host.params('git.shelves').length).toBeGreaterThan(shelves);
  });

  it('logs what fails resolving from the notification', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.conflicted = ['a.ts'];
    git.updated = { kind: 'conflicts', method: 'merge', saved: false, resume: {} };
    silently();
    commands.execute('vcs.update');
    await dialog();
    await press('Close');
    await expect.poll(() => last()?.title).toBe('Cannot complete update');
    // The host gone by then: listing the conflicts fails.
    useProjects([project('/r', new FakeHost({})), project('/s', undefined)]);
    last()?.actions[0]?.run();
    await expect.poll(() => error.mock.calls.length).toBe(1);
    expect(error.mock.calls[0]?.[0]).toBe('Resolving the conflicts failed');
    useProjects([project('/r', host), project('/s', undefined)]);
  });

  it('reads the Commit window’s lists again after', async () => {
    await updated({ kind: 'nothing' });
    await expect.poll(() => host.params('git.shelves')).toEqual([{ path: '/r' }]);
  });

  it('logs what fails outside the update', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A host that can't list the shelves: the lists read after fail.
    const failing = new FakeHost({ 'git.update': () => ({ kind: 'nothing' }) });
    useProjects([project('/r', host), project('/t', failing)]);
    workspace.openOrActivate({ id: '/t', name: 't', branch: 'main' });
    silently();
    commands.execute('vcs.update');
    await expect.poll(() => error.mock.calls.length).toBe(1);
    expect(error.mock.calls[0]?.[0]).toBe('Updating the project failed');
    useProjects([project('/r', host), project('/s', undefined)]);
  });
});
