import { CommandRegistry, Keymap, MenuRegistry, type CommandSpec } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { openMenu, visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import type { Tab } from '@cerebro-ide/layout';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupBranches, type BranchRef } from '../src/branches.js';
import { compareTab, setupCompare } from '../src/compare-branches.js';
import { DiffWithWorkingTree, setupDiffWithWorkingTree } from '../src/diff-with-working-tree.js';
import { useProjects, workspace } from '../src/environments.js';
import { paneSettings, readPaneSettings, type BranchesSelection } from '../src/log-branches.js';
import { icon } from '../src/icons.js';
import { notifications } from '../src/notifications.js';
import { globalSettings } from '../src/settings.js';
import { readState } from '../src/repository-state.js';
import {
  answer,
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  menuItem,
  menuItems,
  popupItems,
  press,
  project,
  savedBefore,
  unsavedEdit,
} from './fakes.js';

/** The repository as the host sees it, and how what's asked of it goes. */
const git = {
  local: ['feature', 'main', 'side'],
  remote: ['origin/main', 'origin/side'],
  current: 'main' as string | undefined,
  /** The branch each local one tracks, by name. */
  upstreams: {} as Record<string, string>,
  /** The remote branch a branch deleted alone tracked, as the host says. */
  tracked: undefined as string | undefined,
  /** Why a remote branch's deletion fails, if it does. */
  remoteFailing: undefined as Error | undefined,
  tagRemotes: 0,
  remoteTag: { deleted: [], failed: [] } as
    { deleted: string[]; failed: { remote: string; error: string }[] } | Error,
  /** What a merge or rebase gives, or the error it fails with. */
  result: 'done' as unknown,
  conflicted: [] as string[],
  /** The tags, or why they can't be read. */
  tags: ['v1', 'v2'] as string[] | Error,
  /** What the reflog says was checked out last, or why it can't be read. */
  checkouts: [] as string[] | Error,
  /** HEAD's commit: null before the first. */
  head: 'c0' as string | null | Error,
  /** Whether the repository has remotes, as its state says. */
  remotes: true,
  /** Its remotes' names, or why they can't be read. */
  remoteNames: ['origin', 'upstream'] as string[] | Error,
  /** What pushing a tag gives (whether it was sent), or the error it fails with. */
  tagPushed: true as boolean | Error,
  /** Whether a local branch has commits its remote branch hasn't. */
  ownCommits: false,
  /** What a checkout fails with, unless forced or saving local changes. */
  inTheWay: undefined as Error | undefined,
  /** Whether Smart Checkout put the local changes back. */
  restored: true,
  /** The commits a log asks for. */
  log: [] as unknown[] | Error,
  /** Held until it resolves: a tag's push. */
  tagPushHeld: undefined as Promise<void> | undefined,
  /** What updating a branch gives, or the error it fails with. */
  updated: {} as { worktree?: string } | Error,
  /** What updating each of these gives, in place of `updated`. */
  updates: {} as Record<string, { worktree?: string } | Error>,
  /** Held until it resolves: the branches' reading. */
  branchesHeld: undefined as Promise<void> | undefined,
};
const fail = (method: string) => () => {
  if (git.result instanceof Error) throw git.result;
  return method === 'result' ? git.result : null;
};
/** A checkout's parameters about local changes in its way. */
interface Checkout {
  force?: boolean;
  save?: string;
}
/** A checkout: failing where local changes are in its way, unless forced or saving them. */
const checkingOut = (p: Checkout) => {
  if (git.inTheWay && !p.force && !p.save) throw git.inTheWay;
  fail('checkout')();
  return p.save ? { restored: git.restored } : null;
};
const host = new FakeHost({
  'git.branches': async () => {
    await git.branchesHeld;
    return [
      ...git.local.map((b) => ({
        ref: `refs/heads/${b}`,
        current: b === git.current,
        ...(git.upstreams[b] === undefined ? {} : { upstream: `refs/remotes/${git.upstreams[b]}` }),
      })),
      ...git.remote.map((b) => ({ ref: `refs/remotes/${b}`, current: false })),
    ];
  },
  'git.checkout': (p: Checkout) => checkingOut(p),
  'git.checkoutRevision': (p: Checkout) => checkingOut(p),
  'git.resolveRevision': () => {
    if (git.head instanceof Error) throw git.head;
    return git.head;
  },
  'git.recentCheckouts': () => {
    if (git.checkouts instanceof Error) throw git.checkouts;
    return git.checkouts;
  },
  'git.tags': () => {
    if (git.tags instanceof Error) throw git.tags;
    return git.tags;
  },
  'git.createBranch': (p: Checkout & { checkout: boolean }) =>
    p.checkout ? checkingOut(p) : fail('create')(),
  'git.renameBranch': fail('rename'),
  'git.deleteBranch': () => {
    if (git.result instanceof Error) throw git.result;
    return {
      hash: 'abc',
      unmerged: git.result === 'unmerged',
      ...(git.result === 'unmerged' ? { base: 'main' } : {}),
      ...(git.tracked === undefined ? {} : { tracked: git.tracked }),
    };
  },
  'git.log': () => {
    if (git.log instanceof Error) throw git.log;
    return git.log;
  },
  'git.deleteRemoteBranch': () => {
    if (git.remoteFailing) throw git.remoteFailing;
    return null;
  },
  'git.restoreBranch': () => null,
  'git.deleteTag': () => {
    if (git.result instanceof Error) throw git.result;
    return { hash: 'def', remotes: git.tagRemotes };
  },
  'git.deleteRemoteTag': () => {
    if (git.remoteTag instanceof Error) throw git.remoteTag;
    return git.remoteTag;
  },
  'git.remotes': () => {
    if (git.remoteNames instanceof Error) throw git.remoteNames;
    return git.remoteNames.map((name) => ({ name, url: `/remotes/${name}` }));
  },
  'git.hasCommitsNotIn': () => git.ownCommits,
  'git.pushTag': async () => {
    await git.tagPushHeld;
    if (git.tagPushed instanceof Error) throw git.tagPushed;
    return git.tagPushed;
  },
  'git.restoreTag': () => {
    if (git.result instanceof Error) throw git.result;
    return null;
  },
  'git.mergeBranch': (p: { save?: string }) => {
    if (git.inTheWay && !p.save) throw git.inTheWay;
    const result = fail('result')();
    if (!p.save) return result;
    return result === 'conflicts'
      ? { result, saved: { how: p.save } }
      : { result, restored: git.restored };
  },
  'git.restoreSaved': () => git.restored,
  'git.rebaseOnto': fail('result'),
  'git.rebase': fail('result'),
  'git.continue': () => 'done',
  'git.state': () => ({ conflicts: false, ...(git.remotes ? {} : { remotes: false }) }),
  'git.updateBranch': ({ branch }: { branch: string }) => {
    const updated = git.updates[branch] ?? git.updated;
    if (updated instanceof Error) throw updated;
    return updated;
  },
  'git.conflicts': () => ({
    operation: 'merge',
    files: git.conflicted.map((path) => ({ path, yours: 'modified', theirs: 'modified' })),
  }),
  'git.acceptSide': () => {
    git.conflicted = [];
    return null;
  },
  'git.shelves': () => [],
  'git.stashes': () => [],
});

const commands = new CommandRegistry();
const menus = new MenuRegistry();
const services: MenuServices = { commands, menus, keymap: new Keymap('other') };
const readWorktrees = vi.fn(() => Promise.resolve());
const open = vi.fn();
const openTab = vi.fn();
const button = document.createElement('button');
const compared: Tab[] = [];
let revealed = 0;
let pick: (button: HTMLElement) => unknown;

beforeAll(() => {
  // `side` is checked out in another worktree.
  useProjects([
    project('/r', host, [
      { id: '/r', branch: 'main' },
      { id: '/r-side', branch: 'side' },
    ]),
    project('/s', undefined),
  ]);
  document.body.append(button);
  ({ pick } = setupBranches(services, { readWorktrees, open, openTab }));
  setupCompare(services, (tab) => compared.push(tab));
  // The Log's Show Tags, in the popup's settings too, as the Log has it.
  commands.register({
    id: 'log.branches.showTags',
    label: 'Show Tags',
    checked: () => paneSettings.showTags.get(),
    run: () => {
      paneSettings.showTags.set(!paneSettings.showTags.peek());
    },
  });
  setupDiffWithWorkingTree(services, () => {
    revealed++;
  });
});

beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  git.current = 'main';
  git.result = 'done';
  git.conflicted = [];
  git.tags = ['v1', 'v2'];
  git.checkouts = [];
  git.upstreams = {};
  git.tracked = undefined;
  git.remoteFailing = undefined;
  git.tagRemotes = 0;
  git.remoteTag = { deleted: [], failed: [] };
  git.remotes = true;
  git.remoteNames = ['origin', 'upstream'];
  git.local = ['feature', 'main', 'side'];
  git.remote = ['origin/main', 'origin/side'];
  git.ownCommits = false;
  git.inTheWay = undefined;
  git.restored = true;
  git.log = [];
  git.tagPushed = true;
  git.updated = {};
  git.head = 'c0';
});

afterEach(async () => {
  await closeAll();
  host.asked.length = 0;
  readWorktrees.mockClear();
  open.mockClear();
  vi.restoreAllMocks();
});

const last = () => notifications.all.get(0);
/** Opens the popup, with the branches read. */
const popup = async () => {
  pick(button);
  await expect.poll(() => document.querySelectorAll('.cerebro-popup-item').length).toBe(9);
};
/** A row of the popup, by its branch's name. */
const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].find(
    (r) => r.querySelector('.cerebro-popup-item__label')?.textContent === name,
  ) as HTMLElement;
/** A branch's menu's items, opened from its row. */
const branchMenu = async (name: string) => {
  await userEvent.click(row(name));
  return menuItems();
};
/** Opens the popup and runs an item of a branch's menu, as clicked; waits for what it does. */
const choose = async (name: string, item: string) => {
  await popup();
  await branchMenu(name);
  await userEvent.click(menuItem(item));
};

describe('the branches popup', () => {
  it('opens from the Git menu’s Branches…, at the window’s top, beside New Branch…', async () => {
    const entries = JSON.stringify(menus.entries('main/git'));
    expect(entries.indexOf('git.branches')).toBeLessThan(entries.indexOf('git.newBranch'));
    expect(commands.get('git.branches')?.label).toBe('&Branches');
    commands.execute('git.branches');
    await expect.poll(() => document.querySelectorAll('.cerebro-popup-item').length).toBe(9);
    // Centred, not below the toolbar's button.
    const shown = (document.querySelector('.cerebro-popup') as HTMLElement).getBoundingClientRect();
    expect(Math.abs(shown.left + shown.width / 2 - window.innerWidth / 2)).toBeLessThanOrEqual(1);
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(commands.isEnabled('git.branches')).toBe(false);
  });

  it('lists New Branch… and Checkout Tag or Revision…, then the local and remote branches and the tags, the current checked', async () => {
    await popup();
    expect(await popupItems()).toEqual([
      'New Branch…',
      'Checkout Tag or Revision…',
      'main',
      'feature',
      'side',
      'origin/main',
      'origin/side',
      'v1',
      'v2',
    ]);
    expect(
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent),
    ).toEqual(['Local', 'Remote', 'Tags']);
    expect(row('main').querySelector('.cerebro-popup-item__icon svg')).not.toBeNull();
    // The worktree a branch is checked out in.
    expect(row('side').textContent).toContain('r-side');
    // Searched.
    await userEvent.keyboard('orig');
    expect(await popupItems()).toEqual(['origin/main', 'origin/side']);
  });

  it('greys New Branch… and Checkout Tag or Revision… before the first commit, as IntelliJ’s', async () => {
    git.head = null;
    git.local = [];
    git.remote = [];
    git.tags = [];
    pick(button);
    const off = () =>
      [...document.querySelectorAll('.cerebro-popup-item')].map(
        (item) => item.getAttribute('aria-disabled') === 'true',
      );
    await expect.poll(off).toEqual([true, true]);
    expect(await popupItems()).toEqual(['New Branch…', 'Checkout Tag or Revision…']);
    expect(
      [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].map((item) => item.title),
    ).toEqual([
      'Creating new branch is not possible before the first commit.',
      'Checkout is not possible before the first commit.',
    ]);
    expect(commands.isEnabled('git.newBranch')).toBe(false);
    expect(commands.isEnabled('git.checkoutRevision')).toBe(false);
    // Chosen: nothing, and the popup stays.
    await userEvent.keyboard('{Enter}');
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
    expect(document.querySelector('.cerebro-popup')).not.toBeNull();
    await closeAll();
    // Where HEAD can't be read, on: git says why, if they fail.
    git.head = new Error('fatal: not a git repository');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    pick(button);
    await expect.poll(off).toEqual([false, false]);
    expect(logged).toHaveBeenCalledWith('Reading HEAD failed', git.head);
  });

  it('lists the branches checked out last first, as IntelliJ’s Recent; Local without them', async () => {
    // The latest first; a detached HEAD's and a deleted branch's passed over.
    git.checkouts = ['main', 'HEAD', 'side', 'gone'];
    await popup();
    await expect
      .poll(popupItems)
      .toEqual([
        'New Branch…',
        'Checkout Tag or Revision…',
        'main',
        'side',
        'feature',
        'origin/main',
        'origin/side',
        'v1',
        'v2',
      ]);
    expect(
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent),
    ).toEqual(['Recent', 'Local', 'Remote', 'Tags']);
    // The one checked out keeps its check there.
    expect(row('main').querySelector('.cerebro-popup-item__icon svg')).not.toBeNull();
    await closeAll();
    // Where they can't be read (no commit yet), none is recent.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.checkouts = new Error('fatal: your current branch does not have any commits yet');
    await popup();
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the recent branches failed');
    await expect
      .poll(() => [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent))
      .toEqual(['Local', 'Remote', 'Tags']);
    logged.mockRestore();
  });

  it('keeps a branch’s actions off without a branch, so Find Action, which lists those on, doesn’t', async () => {
    await popup();
    const ids = menus
      .entries('git/branch')
      .flatMap((entry) => ('command' in entry ? [entry.command] : []));
    // Each of them, Push to a remote too.
    expect(ids).toEqual(
      expect.arrayContaining(['git.branch.checkout', 'git.branch.delete', 'git.tag.push.origin']),
    );
    expect(ids.filter((id) => commands.isEnabled(id))).toEqual([]);
  });

  it('has IntelliJ’s settings at its search field’s end: actions searched, recent and tags shown', async () => {
    git.checkouts = ['side', 'main'];
    pick(button);
    await expect.poll(popupItems).toContain('v2');
    const settings = document.querySelector(
      '.cerebro-popup [aria-label="Settings"]',
    ) as HTMLElement;
    const toggle = async (label: string) => {
      await userEvent.click(settings);
      await userEvent.click(menuItem(label));
    };
    await userEvent.hover(settings);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Settings');
    await userEvent.click(settings);
    expect(await menuItems()).toEqual([
      'Show Actions in Search Results',
      'Show Recent Branches',
      'Show Tags',
      'Restore Popup Size',
    ]);
    expect(document.querySelectorAll('.cerebro-menu-separator')).toHaveLength(2);
    await userEvent.keyboard('{Escape}');
    // Recent off: no Recent group, its branches under Local; the popup stays open.
    expect(
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent),
    ).toEqual(['Recent', 'Local', 'Remote', 'Tags']);
    await toggle('Show Recent Branches');
    await expect
      .poll(() => [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent))
      .toEqual(['Local', 'Remote', 'Tags']);
    expect(readPaneSettings().showRecent).toBe(false);
    // Tags off and on again: read again as they show.
    await toggle('Show Tags');
    await expect.poll(popupItems).not.toContain('v2');
    const read = host.params('git.tags').length;
    await toggle('Show Tags');
    await expect.poll(popupItems).toContain('v2');
    expect(host.params('git.tags').length).toBe(read + 1);
    // Actions off: none among what's searched; all of them with nothing typed.
    // Typed after its menu closes: the search field keeps the focus.
    const field = document.querySelector('.cerebro-popup input') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard('n');
    expect(field.value).toBe('n');
    await expect.poll(popupItems).toContain('New Branch…');
    await toggle('Show Actions in Search Results');
    await expect.poll(popupItems).not.toContain('New Branch…');
    expect(readPaneSettings().actionsInSearch).toBe(false);
    await userEvent.clear(field);
    await expect.poll(popupItems).toContain('New Branch…');
    expect(document.querySelector('.cerebro-popup')).not.toBeNull();
    paneSettings.showRecent.set(true);
    paneSettings.actionsInSearch.set(true);
  });

  it('opens at the size it was given, until Restore Popup Size', async () => {
    await popup();
    const element = () => document.querySelector('.cerebro-popup') as HTMLElement;
    const own = element().getBoundingClientRect().width;
    expect(commands.isEnabled('git.branches.restoreSize')).toBe(false);
    paneSettings.popupSize.set({ width: own + 90, height: 300 });
    await closeAll();
    await expect.poll(() => readPaneSettings().popupSize).toEqual({ width: own + 90, height: 300 });
    await popup();
    expect(element().getBoundingClientRect().width).toBe(own + 90);
    commands.execute('git.branches.restoreSize');
    expect(element().getBoundingClientRect().width).toBe(own);
    await closeAll();
    await expect.poll(() => readPaneSettings().popupSize).toBeUndefined();
  });

  it('has a tag’s Push to in a submenu from six remotes on, as IntelliJ’s', async () => {
    const before = git.remoteNames;
    git.remoteNames = ['a', 'b', 'c', 'd', 'e', 'f'];
    await popup();
    await branchMenu('v1');
    await expect.poll(menuItems).toContain('Push to');
    expect(await menuItems()).not.toContain('Push to a');
    await userEvent.click(menuItem('Push to'));
    await expect.poll(menuItems).toContain('Push to f');
    await closeAll();
    // Not a branch's.
    await popup();
    expect(await branchMenu('side')).not.toContain('Push to');
    git.remoteNames = before;
  });

  it('lists the tags while Show Tags is on, as IntelliJ’s; without them where they can’t be read', async () => {
    paneSettings.showTags.set(false);
    pick(button);
    await expect.poll(() => document.querySelectorAll('.cerebro-popup-item').length).toBe(7);
    expect(host.params('git.tags')).toEqual([]);
    await closeAll();
    paneSettings.showTags.set(true);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.tags = new Error('fatal: bad object');
    pick(button);
    await expect.poll(() => logged.mock.calls[0]?.[0] as unknown).toBe('Reading the tags failed');
    await expect.poll(() => document.querySelectorAll('.cerebro-popup-item').length).toBe(7);
  });

  it('a tag’s menu: Checkout, Merge, Push to each remote, and Delete, as IntelliJ’s', async () => {
    await popup();
    expect(await branchMenu('v1')).toEqual([
      'Checkout',
      'Show Diff with Working Tree',
      "Merge 'v1' into 'main'",
      'Push to origin',
      'Push to upstream',
      'Delete',
    ]);
    await closeAll();
    // Checkout detaches HEAD at it.
    await choose('v2', 'Checkout');
    await expect.poll(() => last()?.content).toBe('Checked out v2');
    expect(host.params('git.checkoutRevision')).toEqual([{ path: '/r', reference: 'v2' }]);
    // Merged, with no deletion proposed.
    await choose('v1', "Merge 'v1' into 'main'");
    await expect.poll(() => last()?.content).toBe('Merged v1 to main');
    expect(last()?.actions).toEqual([]);
    await choose('v1', 'Delete');
    await expect.poll(() => last()?.title).toBe('Deleted Tag: v1');
    expect(host.params('git.deleteTag')).toEqual([{ path: '/r', name: 'v1' }]);
  });

  it('marks favorites, as IntelliJ’s: starred, after the branch checked out; Space or a click on the icon', async () => {
    await popup();
    /** What a row's icon is: the check, a star, a star shown on the row highlighted, or its kind's. */
    const mark = (name: string) => {
      const at = row(name).querySelector('.cerebro-popup-item__icon') as HTMLElement;
      const unmarked = at.querySelector('.playground-branches-popup__unmarked');
      if (unmarked) {
        if (getComputedStyle(unmarked).display !== 'none') return 'hover';
        const kind = at.querySelector('.playground-branches-popup__kind path')?.getAttribute('d');
        return kind === branchIcon ? 'branch' : kind === tagIcon ? 'tag' : 'none';
      }
      return at.querySelector('path')?.getAttribute('d') === star ? 'star' : 'check';
    };
    const drawn = (name: string) =>
      (icon(name) as Element).querySelector('path')?.getAttribute('d') as string;
    const [branchIcon, tagIcon] = [drawn('git'), drawn('tag')];
    const star = row('origin/main')
      .querySelector('.cerebro-popup-item__icon path')
      ?.getAttribute('d');
    // origin/main is one to start with, as IntelliJ's; the one checked out keeps its check; the
    // others have a branch's icon, or a tag's.
    expect(['main', 'feature', 'side', 'origin/main', 'origin/side', 'v1'].map(mark)).toEqual([
      'check',
      'branch',
      'branch',
      'star',
      'branch',
      'tag',
    ]);
    // A click on side's icon marks it, the popup staying open; it goes after the one checked out.
    const sideIcon = row('side').querySelector('.cerebro-popup-item__icon') as HTMLElement;
    await userEvent.hover(sideIcon);
    expect(mark('side')).toBe('hover');
    await userEvent.click(sideIcon);
    await expect
      .poll(popupItems)
      .toEqual([
        'New Branch…',
        'Checkout Tag or Revision…',
        'main',
        'side',
        'feature',
        'origin/main',
        'origin/side',
        'v1',
        'v2',
      ]);
    expect(mark('side')).toBe('star');
    // Filled, as IntelliJ's; the one to click, an outline.
    const fill = (name: string) =>
      getComputedStyle(row(name).querySelector('.cerebro-popup-item__icon path') as Element).fill;
    expect(fill('side')).not.toBe('none');
    expect(fill('feature')).toBe('none');
    expect(document.querySelector('.cerebro-popup')).not.toBeNull();
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    // Space, on the row highlighted: side unmarked, and the search took no space.
    await userEvent.keyboard('sid');
    await userEvent.keyboard(' ');
    expect(mark('side')).toBe('hover');
    expect((document.querySelector('.cerebro-popup input') as HTMLInputElement).value).toBe('sid');
    // On an item that's not a branch, Space does nothing.
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace} ');
    expect(await popupItems()).toContain('feature');
  });

  it('shows each branch’s actions as IntelliJ’s: only those that apply', async () => {
    await popup();
    expect(await branchMenu('feature')).toEqual([
      'Checkout',
      "New Branch from 'feature'…",
      "Checkout and Rebase onto 'main'",
      "Compare with 'main'",
      'Show Diff with Working Tree',
      "Rebase 'main' onto 'feature'",
      "Merge 'feature' into 'main'",
      'Update',
      'Push…',
      'Rename…',
      'Delete',
    ]);
    await userEvent.keyboard('{Escape}');
    // The current branch: none of what it can't be to itself.
    expect(await branchMenu('main')).toEqual([
      "New Branch from 'main'…",
      'Show Diff with Working Tree',
      'Update',
      'Push…',
      'Rename…',
    ]);
    await userEvent.keyboard('{Escape}');
    // Checked out in another worktree: that worktree opened instead.
    expect(await branchMenu('side')).toEqual([
      'Open Worktree',
      "New Branch from 'side'…",
      "Compare with 'main'",
      'Show Diff with Working Tree',
      "Rebase 'main' onto 'side'",
      "Merge 'side' into 'main'",
      'Update',
      'Push…',
      'Rename…',
      'Delete',
    ]);
    await userEvent.keyboard('{Escape}');
    // A remote branch: not renamed.
    expect(await branchMenu('origin/side')).toEqual([
      'Checkout',
      "New Branch from 'origin/side'…",
      "Checkout and Rebase onto 'main'",
      "Compare with 'main'",
      'Show Diff with Working Tree',
      "Rebase 'main' onto 'origin/side'",
      "Merge 'origin/side' into 'main'",
      "Pull into 'main' Using Rebase",
      "Pull into 'main' Using Merge",
      'Delete',
    ]);
    // Compare with Current opens its tab.
    await userEvent.click(menuItem("Compare with 'main'"));
    expect(compared).toEqual([compareTab('main', 'origin/side')]);
  });

  it('stays open when a branch’s menu is closed; closes with it when an action is chosen', async () => {
    await popup();
    await branchMenu('feature');
    await userEvent.keyboard('{Escape}');
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    expect(document.querySelector('.cerebro-popup')).not.toBeNull();
    // Left goes back too.
    await branchMenu('feature');
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    expect(document.querySelector('.cerebro-popup')).not.toBeNull();
    await branchMenu('feature');
    await userEvent.click(menuItem('Checkout'));
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
  });

  it('keeps a branch’s menu open on Right, there being nothing to its right', async () => {
    await popup();
    await branchMenu('feature');
    await userEvent.keyboard('{ArrowRight}');
    expect(document.querySelector('.cerebro-menu')).not.toBeNull();
  });

  it('logs a failure to read the branches, or to read again after an action', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const branches = host.answers['git.branches'];
    host.answers['git.branches'] = () => {
      throw new Error('gone');
    };
    pick(button);
    await expect
      .poll(() => error.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the branches failed');
    await commands.get('git.branch.checkout')?.run({ name: 'feature', remote: false });
    expect(error.mock.calls[1]?.[0]).toBe('Reading again after "Could not checkout feature"');
    host.answers['git.branches'] = branches as never;
  });

  it('rebases only with a branch checked out, as IntelliJ', async () => {
    git.current = undefined;
    await popup();
    await branchMenu('feature');
    expect(menuItem("Rebase 'HEAD' onto 'feature'").getAttribute('aria-disabled')).toBe('true');
  });
});

describe('Checkout', () => {
  it('checks out the branch and says so; reads the branches and worktrees again', async () => {
    await choose('feature', 'Checkout');
    await expect.poll(() => last()?.content).toBe('Checked out feature');
    expect(host.params('git.checkout')).toEqual([{ path: '/r', branch: 'feature', remote: false }]);
    await expect.poll(() => readWorktrees.mock.calls).toEqual([['/r']]);
  });

  it('saves the documents first, a branch or a revision, as IntelliJ’s `GitCheckoutOperation`', async () => {
    await unsavedEdit(host, '/r/a.ts');
    await choose('feature', 'Checkout');
    await expect.poll(() => host.params('git.checkout')).toHaveLength(1);
    expect(savedBefore(host, '/r/a.ts', 'git.checkout')).toBe(true);
    await unsavedEdit(host, '/r/a.ts');
    await checkoutReference('v2');
    await press('OK');
    await expect.poll(() => host.params('git.checkoutRevision')).toHaveLength(1);
    expect(savedBefore(host, '/r/a.ts', 'git.checkoutRevision')).toBe(true);
  });

  it('checks out a remote branch as a local one tracking it', async () => {
    // One with no local branch yet.
    git.local = ['feature', 'main'];
    git.remote = ['origin/main', 'origin/new', 'origin/side'];
    await choose('origin/new', 'Checkout');
    await expect.poll(() => last()?.content).toBe('Checked out new');
    expect(host.params('git.checkout')).toEqual([
      { path: '/r', branch: 'origin/new', remote: true },
    ]);
  });

  it('checks out a remote branch into its local one, moved there, when it has nothing of its own, as IntelliJ’s', async () => {
    git.upstreams = { side: 'origin/side' };
    await choose('origin/side', 'Checkout');
    await expect.poll(() => last()?.content).toBe('Checked out side');
    expect(host.params('git.hasCommitsNotIn')).toEqual([
      { path: '/r', branch: 'side', of: 'origin/side' },
    ]);
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side', from: 'origin/side', checkout: true, overwrite: true },
    ]);
    expect(host.params('git.checkout')).toEqual([]);
  });

  it('asks whether to rebase the local branch’s own commits onto the remote one, or drop them', async () => {
    git.ownCommits = true;
    await choose('origin/side', 'Checkout');
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Checkout origin/side');
    expect(box.querySelector('p')?.textContent).toBe(
      "Local branch 'side' has commits that do not exist in 'origin/side'. Rebase 'side' onto 'origin/side', or drop local commits?",
    );
    await press('Cancel');
    expect(host.params('git.createBranch')).toEqual([]);
    await choose('origin/side', 'Checkout');
    await dialog();
    await press('Drop Local Commits');
    await expect.poll(() => last()?.content).toBe('Checked out side');
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side', from: 'origin/side', checkout: true, overwrite: true },
    ]);
    await choose('origin/side', 'Checkout');
    await dialog();
    await press('Rebase onto Remote');
    await expect.poll(() => last()?.title).toBe('Rebase successful');
    expect(last()?.content).toBe('Checked out side and rebased it on origin/side');
    expect(host.params('git.rebase')).toEqual([
      { path: '/r', upstream: 'origin/side', branch: 'side' },
    ]);
    // Stopped at conflicts: as Continue Rebase.
    git.result = 'conflicts';
    git.conflicted = ['a.ts'];
    await choose('origin/side', 'Checkout');
    await dialog();
    await press('Rebase onto Remote');
    await expect
      .poll(() => document.querySelector('.cerebro-dialog__title')?.textContent)
      .toBe('Conflicts');
  });

  it('asks for another name when the local branch tracks another branch, as IntelliJ’s', async () => {
    git.upstreams = { side: 'origin/main' };
    await choose('origin/side', 'Checkout');
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Checkout origin/side');
    expect(box.querySelector('.cerebro-dialog-field__error')?.textContent).toBe(
      'Branch name side already exists. Change the name or overwrite existing branch',
    );
    await answer('side-2');
    await press('Create');
    await expect
      .poll(() => host.params('git.createBranch'))
      .toEqual([
        { path: '/r', name: 'side-2', checkout: true, overwrite: false, from: 'origin/side' },
      ]);
    expect(host.params('git.hasCommitsNotIn')).toEqual([]);
  });

  describe('with local changes in the way, as IntelliJ’s', () => {
    beforeEach(() => {
      git.inTheWay = new Error(
        'error: Your local changes to the following files would be overwritten by checkout:\n\ta.ts\n\tsrc/b.ts\nPlease commit your changes or stash them before you switch branches.\nAborting',
      );
    });

    it('asks, listing the files, and checks out nothing at Don’t Checkout', async () => {
      const told = notifications.all.length;
      await choose('feature', 'Checkout');
      const box = await dialog();
      expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Git Checkout Problem');
      expect(box.querySelector('p')?.textContent).toBe(
        'Your local changes to the following files would be overwritten by checkout.Cerebro IDE can shelve the changes, checkout and unshelve them after that.',
      );
      expect([...box.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        'a.ts',
        'src/b.ts',
      ]);
      await press("Don't Checkout");
      await expect.poll(() => host.params('git.branches').length).toBeGreaterThan(0);
      expect(host.params('git.checkout')).toHaveLength(1);
      // Nothing said, as IntelliJ's with one repository.
      expect(notifications.all.length).toBe(told);
    });

    it('saves them and puts them back at Smart Checkout, saying when they couldn’t go back', async () => {
      globalSettings.layers.global.set('git.saveChanges', 'stash');
      try {
        await choose('feature', 'Checkout');
        expect((await dialog()).querySelector('p')?.textContent).toContain(
          'Cerebro IDE can stash the changes, checkout and unstash them after that.',
        );
        await press('Smart Checkout');
        await expect.poll(() => last()?.content).toBe('Checked out feature');
        expect(host.params('git.checkout').at(-1)).toEqual({
          path: '/r',
          branch: 'feature',
          remote: false,
          save: 'stash',
        });
        git.restored = false;
        await choose('feature', 'Checkout');
        await dialog();
        await press('Smart Checkout');
        await expect.poll(() => last()?.content).toBe('Checked out feature');
        // Said before it, as checked out.
        expect(notifications.all.get(1)).toMatchObject({
          title: 'Local changes were not restored',
          content: 'Before checkout your uncommitted changes were saved to stash.',
          type: 'warning',
        });
      } finally {
        globalSettings.layers.global.reset('git.saveChanges');
      }
    });

    it('asks the same for a tag, a revision, a new branch, and a local branch reset', async () => {
      await choose('v1', 'Checkout');
      await dialog();
      await press('Force Checkout');
      await expect.poll(() => last()?.content).toBe('Checked out v1');
      expect(host.params('git.checkoutRevision').at(-1)).toEqual({
        path: '/r',
        reference: 'v1',
        force: true,
      });
      await checkoutReference('v2');
      await press('OK');
      await dialog();
      await press('Smart Checkout');
      await expect.poll(() => last()?.content).toBe('Checked out v2');
      expect(host.params('git.checkoutRevision').at(-1)).toMatchObject({ save: 'shelve' });
      // Not checked out: nothing said.
      await checkoutReference('v2');
      await press('OK');
      await dialog();
      await press("Don't Checkout");
      await expect.poll(() => host.params('git.checkoutRevision')).toHaveLength(5);
      expect(last()?.content).toBe('Checked out v2');
      await choose('feature', "New Branch from 'feature'…");
      await answer('fresh');
      await press('Create');
      await dialog();
      await press('Force Checkout');
      await expect
        .poll(() => host.params('git.createBranch').at(-1))
        .toMatchObject({ name: 'fresh', from: 'feature', checkout: true, force: true });
      git.upstreams = { side: 'origin/side' };
      await choose('origin/side', 'Checkout');
      await dialog();
      await press("Don't Checkout");
      await expect.poll(() => host.params('git.createBranch')).toHaveLength(3);
      expect(last()?.content).toBe('Checked out v2');
    });

    it('overwrites them at Force Checkout', async () => {
      await choose('feature', 'Checkout');
      await dialog();
      await press('Force Checkout');
      await expect.poll(() => last()?.content).toBe('Checked out feature');
      expect(host.params('git.checkout').at(-1)).toEqual({
        path: '/r',
        branch: 'feature',
        remote: false,
        force: true,
      });
    });
  });

  it('says why it couldn’t, in git’s words', async () => {
    git.result = new Error('Your local changes would be overwritten');
    await choose('feature', 'Checkout');
    await expect.poll(() => last()?.title).toBe('Could not checkout feature');
    expect(last()).toMatchObject({
      content: 'Your local changes would be overwritten',
      type: 'error',
    });
  });

  const suggestions = () =>
    [...document.querySelectorAll('.playground-git-branch__suggestion')].map((s) => s.textContent);
  /** Chooses Checkout Tag or Revision… from the popup, and types a reference in its dialog. */
  const checkoutReference = async (text: string) => {
    await popup();
    await userEvent.click(row('Checkout Tag or Revision…'));
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Checkout');
    await answer(text);
    return shown;
  };

  it('checks out a tag or revision typed, the branches and tags suggested, HEAD detached', async () => {
    const shown = await checkoutReference('');
    expect(shown.querySelector('.cerebro-dialog-field__label')?.textContent.trim()).toBe(
      'Enter reference (branch, tag) name or commit hash:',
    );
    // Nothing typed: nothing to check out.
    const ok = [...shown.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
      (b) => b.textContent === 'OK',
    ) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    await answer('sid');
    expect(suggestions()).toEqual(['side', 'origin/side']);
    await answer('v');
    expect(suggestions()).toEqual(['v1', 'v2']);
    await answer(' v2 ');
    await press('OK');
    await expect.poll(() => last()?.content).toBe('Checked out v2');
    expect(host.params('git.checkoutRevision')).toEqual([{ path: '/r', reference: 'v2' }]);
    await expect.poll(() => readWorktrees.mock.calls).toEqual([['/r']]);
  });

  it('checks out none when cancelled; says why git wouldn’t; does without the tags if unread', async () => {
    await checkoutReference('v1');
    await press('Cancel');
    expect(host.params('git.checkoutRevision')).toEqual([]);
    git.result = new Error('fatal: invalid reference: nope');
    await checkoutReference('nope');
    await press('OK');
    await expect.poll(() => last()?.title).toBe('Could not checkout nope');
    expect(last()).toMatchObject({ content: 'fatal: invalid reference: nope', type: 'error' });
    git.result = 'done';
    git.tags = new Error('no tags');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await checkoutReference('v');
    expect(suggestions()).toEqual([]);
    expect(logged).toHaveBeenCalledWith('Reading the tags failed', git.tags);
    await press('Cancel');
  });

  it('opens the worktree a branch is checked out in, instead', async () => {
    await choose('side', 'Open Worktree');
    expect(open).toHaveBeenCalledWith('/r-side');
  });
});

describe('New Branch', () => {
  it('makes a branch from HEAD, checked out, as IntelliJ’s dialog', async () => {
    await popup();
    await userEvent.click(row('New Branch…'));
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Create New Branch');
    await answer('fresh');
    await press('Create');
    await expect
      .poll(() => host.params('git.createBranch'))
      .toEqual([{ path: '/r', name: 'fresh', checkout: true, overwrite: false }]);
  });

  it('saves no document for a branch at HEAD, as IntelliJ’s `GitCheckoutNewBranchOperation`', async () => {
    const doc = await unsavedEdit(host, '/r/head.ts');
    await popup();
    await userEvent.click(row('New Branch…'));
    await dialog();
    await answer('fresh');
    await press('Create');
    await expect.poll(() => host.params('git.createBranch')).toHaveLength(1);
    expect(host.params('fs.write')).toEqual([]);
    expect(doc.modified.peek()).toBe(true);
  });

  it('refuses a name git won’t take or one taken, unless overwriting', async () => {
    await choose('side', "New Branch from 'side'…");
    const box = await dialog();
    const error = () => box.querySelector('.cerebro-dialog-field__error')?.textContent;
    const create = () =>
      [...box.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
        (b) => b.textContent === 'Create',
      ) as HTMLButtonElement;
    const [checkout, overwrite] = box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(overwrite?.disabled).toBe(true);
    await answer('HEAD');
    expect(error()).toBe('HEAD is a reserved keyword');
    await answer('a..b');
    expect(error()).toBe('Branch name a..b is not valid');
    await answer('bell\u0007');
    expect(error()).toBe('Branch name bell\u0007 is not valid');
    await answer('x.lock/y');
    expect(error()).toBe('Branch name x.lock/y is not valid');
    await answer('origin/main');
    expect(error()).toBe('Branch name origin/main conflicts with remote branch with the same name');
    await answer('feature');
    expect(error()).toBe(
      'Branch name feature already exists. Change the name or overwrite existing branch',
    );
    expect(create().disabled).toBe(true);
    expect(overwrite?.disabled).toBe(false);
    await userEvent.click(overwrite as HTMLInputElement);
    expect(error()).toBe('');
    await userEvent.click(checkout as HTMLInputElement);
    await press('Create');
    await expect
      .poll(() => host.params('git.createBranch'))
      .toEqual([{ path: '/r', name: 'feature', from: 'side', checkout: false, overwrite: true }]);
  });

  it('makes nothing when cancelled; says why git wouldn’t', async () => {
    await choose('side', "New Branch from 'side'…");
    await press('Cancel');
    expect(host.params('git.createBranch')).toEqual([]);
    git.result = new Error('fatal: cannot lock ref');
    await choose('side', "New Branch from 'side'…");
    await answer('fresh');
    await press('Create');
    await expect.poll(() => last()?.title).toBe('Could not create new branch');
  });

  describe('from a commit, in the Log’s menu', () => {
    const refresh = vi.fn(() => Promise.resolve());
    const at = (refs: string[]) => {
      const commit = {
        hash: 'abc1234567890def',
        parents: [],
        author: 't',
        email: 't@t',
        time: 0,
        subject: 's',
        body: '',
        refs,
      };
      return { commit, commits: [commit], worktree: '/r', host, refresh };
    };
    const run = (refs: string[]) => Promise.resolve(commands.get('log.newBranch')?.run(at(refs)));

    it('checks the commit out, as IntelliJ’s Checkout Revision, before the comparisons', async () => {
      const checkout = commands.get('log.checkoutRevision');
      expect(menus.entries('log/commit')).toContainEqual({ command: 'log.checkoutRevision' });
      expect(checkout?.text?.(at([]))).toBe("Checkout Revision 'abc12345'");
      expect(commands.isEnabled('log.checkoutRevision', at([]))).toBe(true);
      expect(commands.isEnabled('log.checkoutRevision')).toBe(false);
      await unsavedEdit(host, '/r/a.ts');
      await checkout?.run(at([]));
      expect(host.params('git.checkoutRevision')).toEqual([
        { path: '/r', reference: 'abc1234567890def' },
      ]);
      expect(savedBefore(host, '/r/a.ts', 'git.checkoutRevision')).toBe(true);
      expect(last()?.content).toBe('Checked out abc1234567890def');
      expect(refresh).toHaveBeenCalled();
      // Refused: said why.
      git.result = new Error('fatal: reference is not a tree');
      await checkout?.run(at([]));
      expect(last()).toMatchObject({
        title: 'Could not checkout abc1234567890def',
        content: 'fatal: reference is not a tree',
      });
    });

    it('has a Checkout submenu, the commit’s local branches first, as IntelliJ’s', async () => {
      const refs = ['HEAD -> refs/heads/main', 'refs/heads/a&b', 'refs/remotes/origin/main'];
      const entries = (names: string[], menu: string) =>
        visibleEntries({ commands, menus }, menu, at(names)).flatMap((entry) =>
          'label' in entry && /checkout/i.test('command' in entry ? entry.command : entry.submenu)
            ? [entry]
            : [],
        );
      expect(entries(refs, 'log/commit')).toEqual([
        { submenu: 'log/commit/checkout', label: 'Checkout' },
      ]);
      const [branch, revision] = entries(refs, 'log/commit/checkout');
      expect(branch).toMatchObject({ command: 'git.branch.checkout', label: 'a&&b' });
      expect(revision).toMatchObject({
        command: 'log.checkoutRevision',
        label: "Revision 'abc12345'",
      });
      // A click checks the branch out, not the commit.
      openMenu({ commands, menus }, 'log/commit/checkout', { x: 10, y: 10 }, { context: at(refs) });
      await userEvent.click(menuItem('a&b'));
      await expect
        .poll(() => host.params('git.checkout'))
        .toEqual([{ path: '/r', branch: 'a&b', remote: false }]);
      expect(host.params('git.checkoutRevision')).toEqual([]);
      // The current branch, one checked out in another worktree, a remote one, a tag: none to list.
      for (const none of [refs[0], 'refs/heads/side', refs[2], 'tag: refs/tags/v1']) {
        expect(entries([none as string], 'log/commit')).toMatchObject([
          { command: 'log.checkoutRevision', label: "Checkout Revision 'abc12345'" },
        ]);
      }
    });

    /** The commit's menu's branch and tag submenus, and Rebase: what they're called, and act on. */
    const refEntries = (refs: string[], menu = 'log/commit', commits = 1) => {
      const context = at(refs);
      return visibleEntries(
        { commands, menus },
        menu,
        commits === 1 ? context : { ...context, commits: [context.commit, context.commit] },
      ).flatMap((entry) =>
        'submenu' in entry && entry.label !== 'Checkout'
          ? [[entry.label, entry.submenu, entry.context]]
          : 'command' in entry && entry.command === 'log.rebaseOnto'
            ? [[entry.label]]
            : [],
      );
    };

    it('has a submenu for each branch and tag but the current branch, as IntelliJ’s', () => {
      const branch = (name: string, remote = false) => ({ name, remote, tag: false });
      expect(
        refEntries(['HEAD -> refs/heads/main', 'refs/heads/a&b', 'refs/remotes/origin/main']),
      ).toEqual([
        ["Branch 'a&&b'", 'git/branch', branch('a&b')],
        ["Branch 'origin/main'", 'git/branch', branch('origin/main', true)],
      ]);
      expect(refEntries(['refs/heads/a', 'tag: refs/tags/v1'])).toEqual([
        ["Branch 'a'", 'git/branch', branch('a')],
        ["Tag 'v1'", 'git/branch', { name: 'v1', remote: false, tag: true }],
      ]);
      // Past two branches, or one tag, in a submenu of them all.
      const many = ['a', 'b', 'c'].map((name) => `refs/heads/${name}`);
      const tags = ['tag: refs/tags/v1', 'tag: refs/tags/v2'];
      expect(refEntries([...many, ...tags])).toEqual([
        ['Branches', 'log/commit/branches', undefined],
        ['Tags', 'log/commit/tags', undefined],
      ]);
      expect(refEntries(many, 'log/commit/branches').map(([label]) => label)).toEqual([
        'a',
        'b',
        'c',
      ]);
      expect(refEntries(tags, 'log/commit/tags').map(([label]) => label)).toEqual(['v1', 'v2']);
      // Only the current branch there, or several commits selected: none.
      expect(refEntries(['HEAD -> refs/heads/main'])).toEqual([]);
      expect(refEntries(['refs/heads/a'], 'log/commit', 2)).toEqual([]);
    });

    it('rebases the current branch onto a commit with no branch, as IntelliJ’s', async () => {
      await popup();
      await userEvent.keyboard('{Escape}');
      expect(refEntries([])).toEqual([["Rebase 'main' onto 'abc12345'"]]);
      expect(refEntries(['tag: refs/tags/v1']).map(([label]) => label)).toEqual([
        "Rebase 'main' onto 'abc12345'",
        "Tag 'v1'",
      ]);
      expect(commands.isEnabled('log.rebaseOnto')).toBe(false);
      expect(commands.isEnabled('log.rebaseOnto', at([]))).toBe(true);
      await commands.get('log.rebaseOnto')?.run(at([]));
      expect(host.params('git.rebaseOnto')).toEqual([{ path: '/r', onto: 'abc1234567890def' }]);
      expect(last()).toMatchObject({
        title: 'Rebase successful',
        content: 'Rebased main on abc12345',
      });
      expect(refresh).toHaveBeenCalled();
    });

    it('makes a branch from the commit, as IntelliJ’s, and reads the Log again', async () => {
      expect(menus.entries('log/commit')).toContainEqual({ command: 'log.newBranch' });
      expect(commands.get('log.newBranch')).toMatchObject({ label: 'New Branch', dialog: true });
      // From the menu, or with the keys while the Log's commits have them: not elsewhere.
      expect(commands.isEnabled('log.newBranch', at([]))).toBe(true);
      expect(commands.isEnabled('log.newBranch')).toBe(false);
      const done = run(['tag: refs/tags/v1']);
      const box = await dialog();
      expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe(
        'Create Branch from abc12345',
      );
      expect((box.querySelector('input') as HTMLInputElement).value).toBe('');
      await answer('fix');
      await press('Create');
      await done;
      expect(host.params('git.createBranch')).toEqual([
        { path: '/r', name: 'fix', checkout: true, overwrite: false, from: 'abc1234567890def' },
      ]);
      expect(refresh).toHaveBeenCalled();
    });

    it('saves the documents first when it checks the branch out, else not', async () => {
      await unsavedEdit(host, '/r/a.ts');
      const done = run([]);
      await dialog();
      await answer('fix');
      await press('Create');
      await done;
      expect(savedBefore(host, '/r/a.ts', 'git.createBranch')).toBe(true);
      host.asked.length = 0;
      await unsavedEdit(host, '/r/a.ts');
      const unchecked = run([]);
      const box = await dialog();
      await answer('fix2');
      await userEvent.click(box.querySelector('input[type="checkbox"]') as HTMLInputElement);
      await press('Create');
      await unchecked;
      expect(host.params('git.createBranch')).toMatchObject([{ name: 'fix2', checkout: false }]);
      expect(host.params('fs.write')).toEqual([]);
    });

    it('suggests the one branch at the commit, a remote one without its remote', async () => {
      const suggested = async (refs: string[]) => {
        const done = run(refs);
        const value = ((await dialog()).querySelector('input') as HTMLInputElement).value;
        await press('Cancel');
        await done;
        return value;
      };
      expect(await suggested(['HEAD -> refs/heads/main', 'refs/remotes/origin/main'])).toBe('main');
      expect(await suggested(['refs/remotes/origin/side'])).toBe('side');
      expect(await suggested(['HEAD', 'refs/heads/a', 'refs/heads/b'])).toBe('');
      expect(host.params('git.createBranch')).toEqual([]);
    });

    it('checks the name against the branches as they are now, read as the dialog shows', async () => {
      git.local = [...git.local, 'later'];
      let release: () => void = () => undefined;
      git.branchesHeld = new Promise<void>((resolve) => {
        release = resolve;
      });
      const done = run([]);
      // Shown at once, as IntelliJ's: what's typed before they're read isn't lost.
      const box = await dialog();
      await answer('later');
      expect(box.querySelector('.cerebro-dialog-field__error')?.textContent).toBe('');
      release();
      git.branchesHeld = undefined;
      await expect
        .poll(() => box.querySelector('.cerebro-dialog-field__error')?.textContent)
        .toBe('Branch name later already exists. Change the name or overwrite existing branch');
      await press('Cancel');
      await done;
      git.local = git.local.filter((b) => b !== 'later');
      // Unread, it's logged, and checked against those read before.
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      git.branchesHeld = Promise.reject(new Error('gone'));
      const failing = run([]);
      await dialog();
      await expect
        .poll(() => logged.mock.calls[0])
        .toEqual(['Reading the branches failed', new Error('gone')]);
      git.branchesHeld = undefined;
      await press('Cancel');
      await failing;
    });
  });
});

describe('Rename', () => {
  it('renames a branch, as IntelliJ’s dialog, refusing a name taken', async () => {
    await choose('feature', 'Rename…');
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Rename Branch feature');
    expect(box.querySelector('input[type="checkbox"]')).toBeNull();
    // Its own name too, as taken.
    expect(box.querySelector('.cerebro-dialog-field__error')?.textContent).toBe(
      'Branch name feature already exists',
    );
    await answer('side');
    expect(box.querySelector('.cerebro-dialog-field__error')?.textContent).toBe(
      'Branch name side already exists',
    );
    await answer('renamed');
    await press('Rename');
    await expect
      .poll(() => host.params('git.renameBranch'))
      .toEqual([{ path: '/r', from: 'feature', to: 'renamed' }]);
  });

  it('renames nothing when cancelled', async () => {
    await choose('feature', 'Rename…');
    await press('Cancel');
    expect(host.params('git.renameBranch')).toEqual([]);
  });
});

describe('Delete', () => {
  it('deletes the branch, saying if unmerged commits went with it, and restores it', async () => {
    git.result = 'unmerged';
    await choose('feature', 'Delete');
    await expect.poll(() => last()?.title).toBe('Deleted Branch: feature');
    expect(last()?.content).toBe('Unmerged commits were discarded');
    last()?.actions[0]?.run();
    await expect
      .poll(() => host.params('git.restoreBranch'))
      .toEqual([{ path: '/r', name: 'feature', hash: 'abc' }]);
    git.result = 'done';
    await choose('feature', 'Delete');
    await expect.poll(() => host.params('git.deleteBranch').length).toBe(2);
    expect(last()?.content).toBe('');
  });

  it('shows the unmerged commits discarded, as IntelliJ’s View Commits, restoring from there', async () => {
    git.result = 'unmerged';
    const commit = (hash: string, subject: string, parents = ['p']) => ({
      hash,
      parents,
      author: 'Ada',
      email: 'ada@x.org',
      time: 0,
      subject,
      body: '',
      refs: [],
    });
    // The first, a merge of the second.
    git.log = [commit('c2', 'Second', ['p', 'c1']), commit('c1', 'First')];
    await choose('feature', 'Delete');
    await expect.poll(() => last()?.title).toBe('Deleted Branch: feature');
    expect(last()?.actions.map((a) => a.label)).toEqual(['Restore', 'View Commits']);
    host.answers['git.changes'] = () => [{ path: 'a.ts', status: 'modified' }];
    last()?.actions[1]?.run();
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Branch Was Not Fully Merged',
    );
    expect(box.querySelector('p')?.textContent).toBe(
      'The branch feature was not fully merged to main.Below is the list of unmerged commits.',
    );
    expect(host.params('git.log')).toEqual([
      { worktree: '/r', skip: 0, max: 1000, branches: ['main..abc'] },
    ]);
    await expect
      .poll(() => [...box.querySelectorAll('.playground-log__subject')].map((s) => s.textContent))
      .toEqual(['Second', 'First']);
    // Its author's and date's columns as wide as what they show, as the Log's.
    const columns = box.querySelector('.playground-unmerged__commits') as HTMLElement;
    expect(columns.style.getPropertyValue('--playground-log-author')).toMatch(/^\d+px$/);
    // The first one's files, beside it: a merge's, against all its parents.
    await expect
      .poll(() => host.params('git.changes').at(-1))
      .toEqual({ path: '/r', from: 'p', to: 'c2', merged: ['c1'] });
    // Enter on one opens its diff, and doesn't press Restore.
    const file = () => box.querySelector<HTMLElement>('.playground-log__files .cerebro-tree-row');
    await userEvent.click(await vi.waitUntil(file));
    openTab.mockClear();
    await userEvent.keyboard('{Enter}');
    expect(openTab).toHaveBeenCalledOnce();
    expect(box.isConnected).toBe(true);
    delete host.answers['git.changes'];
    await press('Close');
    expect(host.params('git.restoreBranch')).toEqual([]);
    last()?.actions[1]?.run();
    await dialog();
    await press('Restore');
    await expect
      .poll(() => host.params('git.restoreBranch'))
      .toEqual([{ path: '/r', name: 'feature', hash: 'abc' }]);
    // None left (merged since): no files shown.
    git.log = [];
    last()?.actions[1]?.run();
    const empty = await dialog();
    expect(empty.querySelector('.playground-log__subject')).toBeNull();
    expect(empty.querySelector('.playground-unmerged')?.children).toHaveLength(1);
    await press('Close');
    // The commits not read: logged.
    git.log = new Error('bad range');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    last()?.actions[1]?.run();
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the unmerged commits failed');
    logged.mockRestore();
  });

  it('says why it wasn’t deleted', async () => {
    git.result = new Error('error: cannot delete branch');
    await choose('feature', 'Delete');
    await expect.poll(() => last()?.title).toBe("Branch feature wasn't deleted");
  });

  /** The checkbox of the Delete Remote Branch dialog, if it has one. */
  const tracking = async () => (await dialog()).querySelector<HTMLInputElement>('input');

  it('deletes a remote branch once asked, as IntelliJ, and the local one tracking it if chosen', async () => {
    // The current branch tracks it too: not proposed, as IntelliJ's.
    git.upstreams = { feature: 'origin/side', main: 'origin/side' };
    await choose('origin/side', 'Delete');
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Delete Remote Branch',
    );
    expect(await dialogText()).toBe(
      'Delete remote branch origin/side?Delete tracking local branch feature as well',
    );
    expect((await tracking())?.checked).toBe(false);
    await press('Cancel');
    expect(host.params('git.deleteRemoteBranch')).toEqual([]);
    await choose('origin/side', 'Delete');
    await userEvent.click((await tracking()) as HTMLInputElement);
    await press('Delete');
    await expect.poll(() => last()?.title).toBe('Deleted remote branch origin/side');
    expect(last()?.content).toBe('Also deleted local branch: feature');
    expect(host.params('git.deleteRemoteBranch')).toEqual([{ path: '/r', name: 'origin/side' }]);
    expect(host.params('git.deleteBranch')).toEqual([{ path: '/r', name: 'feature' }]);
    expect(readWorktrees).toHaveBeenCalled();
  });

  it('lists the local branches tracking it, deleting none unless chosen; with none, asks the rest', async () => {
    git.upstreams = { feature: 'origin/main', side: 'origin/main' };
    await choose('origin/main', 'Delete');
    expect(await dialogText()).toBe(
      'Delete remote branch origin/main?Delete tracking local branches: feature, side',
    );
    await press('Delete');
    await expect.poll(() => last()?.title).toBe('Deleted remote branch origin/main');
    expect(last()?.content).toBe('');
    expect(host.params('git.deleteBranch')).toEqual([]);
    // Several deleted, one failing: said, the rest listed.
    await choose('origin/main', 'Delete');
    await userEvent.click((await tracking()) as HTMLInputElement);
    const deleting = host.answers['git.deleteBranch'];
    host.answers['git.deleteBranch'] = ({ name }: { name: string }) => {
      if (name === 'side') throw new Error('error: side is in use');
      return { hash: 'abc', unmerged: false };
    };
    await press('Delete');
    await expect.poll(() => last()?.title).toBe('Deleted remote branch origin/main');
    expect(last()?.content).toBe('Also deleted local branch: feature');
    expect(notifications.all.get(1)).toMatchObject({
      title: "Branch side wasn't deleted",
      content: 'error: side is in use',
      type: 'error',
    });
    git.upstreams = { feature: 'origin/main', side: 'origin/main' };
    host.answers['git.deleteBranch'] = deleting as never;
    await choose('origin/main', 'Delete');
    await userEvent.click((await tracking()) as HTMLInputElement);
    await press('Delete');
    await expect.poll(() => last()?.content).toBe('Also deleted local branches: feature, side');
    // None tracking it: the question alone.
    git.upstreams = {};
    await choose('origin/side', 'Delete');
    expect(await dialogText()).toBe('Delete remote branch origin/side?');
    expect(await tracking()).toBeNull();
    await press('Cancel');
  });

  it('says why a remote branch wasn’t deleted, in git’s words', async () => {
    git.remoteFailing = new Error('error: unable to delete');
    await choose('origin/side', 'Delete');
    await press('Delete');
    await expect.poll(() => last()?.title).toBe('Failed to delete remote branch origin/side');
    expect(last()).toMatchObject({ content: 'error: unable to delete', type: 'error' });
  });

  it('offers to delete the remote branch a branch deleted alone tracked, unless it’s protected', async () => {
    git.tracked = 'origin/feature';
    await choose('feature', 'Delete');
    await expect.poll(() => last()?.title).toBe('Deleted Branch: feature');
    const actions = last()?.actions ?? [];
    expect(actions.map((a) => a.label)).toEqual(['Restore', 'Delete Tracked Branch']);
    actions[1]?.run();
    expect(await dialogText()).toBe('Delete remote branch origin/feature?');
    await press('Delete');
    await expect
      .poll(() => host.params('git.deleteRemoteBranch'))
      .toEqual([{ path: '/r', name: 'origin/feature' }]);
    // IntelliJ's protected branches, by default.
    for (const tracked of ['origin/main', 'up/master']) {
      git.tracked = tracked;
      host.asked.length = 0;
      await choose('feature', 'Delete');
      await expect.poll(() => host.params('git.deleteBranch').length).toBe(1);
      await expect.poll(() => last()?.actions.map((a) => a.label)).toEqual(['Restore']);
    }
  });
});

describe('the Log’s branches pane', () => {
  const refresh = vi.fn(() => Promise.resolve());
  const at = (selection: BranchesSelection) => ({ source: 'log' as const, selection, refresh });
  const head = (branch?: string) => at({ kind: 'head', branch });
  const ref = (name: string, current = false) => at({ kind: 'branch', ref: name, current });
  const run = (id: string, context: unknown) => Promise.resolve(commands.get(id)?.run(context));
  afterEach(() => {
    refresh.mockClear();
  });

  it('New Branch: from HEAD, its branch suggested; or from a branch’s commit, as IntelliJ’s', async () => {
    expect(commands.get('log.branches.newBranch')).toMatchObject({
      label: 'New Branch',
      icon: 'add',
      dialog: true,
    });
    // Off for a directory, or nothing selected.
    expect(commands.isEnabled('log.branches.newBranch', at(undefined))).toBe(false);
    expect(commands.isEnabled('log.branches.newBranch', undefined)).toBe(false);
    expect(commands.isEnabled('log.branches.newBranch', head('main'))).toBe(true);
    const shown = async (context: unknown) => {
      const done = run('log.branches.newBranch', context);
      const box = await dialog();
      const title = box.querySelector('.cerebro-dialog__title')?.textContent;
      const value = (box.querySelector('input') as HTMLInputElement).value;
      return { done, title, value };
    };
    const fromHead = await shown(head('main'));
    expect([fromHead.title, fromHead.value]).toEqual(['Create New Branch', 'main']);
    await answer('fix');
    await press('Create');
    await fromHead.done;
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'fix', checkout: true, overwrite: false },
    ]);
    expect(refresh).toHaveBeenCalledTimes(1);
    // HEAD detached: nothing suggested.
    const detached = await shown(head());
    expect(detached.value).toBe('');
    await press('Cancel');
    await detached.done;
    const local = await shown(ref('refs/heads/side'));
    expect([local.title, local.value]).toEqual(['Create Branch from side', 'side']);
    await answer('side2');
    await press('Create');
    await local.done;
    expect(host.params('git.createBranch').at(-1)).toMatchObject({ name: 'side2', from: 'side^0' });
    // A remote one's name without its remote.
    const remote = await shown(ref('refs/remotes/origin/fix/x'));
    expect([remote.title, remote.value]).toEqual(['Create Branch from origin/fix/x', 'fix/x']);
    await press('Cancel');
    await remote.done;
  });

  it('Update Selected: the branch checked out by Update Project; another from what it tracks, as IntelliJ’s', async () => {
    expect(commands.get('log.branches.update')).toMatchObject({
      label: 'Update Selected',
      icon: 'update',
    });
    const tracking = (name: string, current = false) =>
      at({
        kind: 'branch',
        ref: `refs/heads/${name}`,
        current,
        upstream: 'refs/remotes/origin/main',
      });
    const on = (context: unknown) => commands.isEnabled('log.branches.update', context);
    const why = (context: unknown) => commands.get('log.branches.update')?.whyDisabled?.(context);
    // Off for a branch that tracks none, a directory, or nothing selected.
    expect(on(ref('refs/heads/side'))).toBe(false);
    expect(why(ref('refs/heads/side'))).toBe("Tracked branch is not configured for 'side'");
    expect(why(head('main'))).toBe("Tracked branch is not configured for 'main'");
    expect(why(at(undefined))).toBeUndefined();
    expect(on(at(undefined))).toBe(false);
    expect(on(tracking('side'))).toBe(true);
    expect(on(at({ kind: 'head', branch: 'main', upstream: 'refs/remotes/origin/main' }))).toBe(
      true,
    );
    // The branch checked out: Update Project.
    const update = vi.fn();
    commands.register({ id: 'vcs.update', label: 'Update Project', run: update });
    await run('log.branches.update', tracking('main', true));
    await run('log.branches.update', at({ kind: 'head', branch: 'main', upstream: 'x' }));
    expect(update).toHaveBeenCalledTimes(2);
    expect(host.params('git.updateBranch')).toEqual([]);
    // Another: fetched into, the Log read again.
    const notify = vi.spyOn(notifications, 'notify');
    await run('log.branches.update', tracking('side'));
    expect(host.params('git.updateBranch')).toEqual([{ path: '/r', branch: 'side' }]);
    expect(notify).toHaveBeenLastCalledWith({ title: 'Fetched 1 target', kind: 'branches' });
    expect(refresh).toHaveBeenCalledTimes(1);
    git.updated = { worktree: '/r-side' };
    await run('log.branches.update', tracking('side'));
    expect(notify).toHaveBeenLastCalledWith({
      title: 'Updated 1 branch checked out in other worktrees',
      kind: 'branches',
    });
    git.updated = new Error('not a fast-forward');
    await run('log.branches.update', tracking('side'));
    expect(notify).toHaveBeenLastCalledWith({
      title: 'Update failed',
      content: 'not a fast-forward',
      type: 'error',
      display: 'sticky',
      kind: 'branches',
    });
    // Off while it runs, as a fetch.
    git.updated = {};
    const running = run('log.branches.update', tracking('side'));
    expect(on(tracking('side'))).toBe(false);
    expect(why(tracking('side'))).toBe('A fetch is running');
    const feature = { name: 'feature', remote: false };
    expect(commands.get('git.branch.update')?.whyDisabled?.(feature)).toBe('A fetch is running');
    await running;
    expect(on(tracking('side'))).toBe(true);
    // Off without a remote.
    git.remotes = false;
    await readState('/r');
    expect(on(tracking('side'))).toBe(false);
    git.remotes = true;
    await readState('/r');
    // Without a host, nowhere to update.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(on(tracking('side'))).toBe(false);
  });

  it('Update Selected takes several: one that fails leaves the others, and the one checked out goes last', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    const several = (...names: string[]) =>
      at({
        kind: 'several',
        branches: names.map((name) => ({
          ref: `refs/heads/${name}`,
          current: name === 'main',
          ...(name === 'local' ? {} : { upstream: 'refs/remotes/origin/main' }),
        })),
      });
    const on = (context: unknown) => commands.isEnabled('log.branches.update', context);
    expect(on(several('a', 'b'))).toBe(true);
    expect(on(several('a', 'local'))).toBe(false);
    const notify = vi.spyOn(notifications, 'notify');
    const asked: number[] = [];
    const execute = vi.spyOn(commands, 'execute').mockImplementation((id) => {
      if (id === 'vcs.update') asked.push(host.params('git.updateBranch').length);
      return true;
    });
    git.updated = {};
    git.updates = {
      b: new Error('not a fast-forward'),
      d: { worktree: '/r-d' },
      e: { worktree: '/r-e' },
    };
    await run('log.branches.update', several('main', 'a', 'b', 'c', 'd', 'e'));
    git.updates = {};
    execute.mockRestore();
    expect(
      host.params('git.updateBranch').map((params) => (params as { branch: string }).branch),
    ).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(asked).toEqual([5]);
    expect(notify.mock.calls.map(([n]) => [n.title, n.content])).toEqual([
      ['Fetched 2 targets', undefined],
      ['Updated 2 branches checked out in other worktrees', undefined],
      ['Update failed', 'b: not a fast-forward'],
    ]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('Delete Branch: SafeDelete’s keys, as IntelliJ’s', () => {
    expect(services.keymap?.shortcutsFor('log.branches.delete')).toEqual(['Alt+Delete']);
    const keymap = new Keymap('mac');
    setupBranches(
      { commands: new CommandRegistry(), menus: new MenuRegistry(), keymap },
      { readWorktrees, open, openTab },
    );
    expect(keymap.shortcutsFor('log.branches.delete')).toEqual(['Meta+Delete']);
  });

  it('Delete Branch: not the current one or a protected remote one; the Log read again', async () => {
    expect(commands.get('log.branches.delete')).toMatchObject({
      label: 'Delete Branch',
      icon: 'delete',
    });
    const on = (context: unknown) => commands.isEnabled('log.branches.delete', context);
    expect([on(undefined), on(at(undefined)), on(head('main'))]).toEqual([false, false, false]);
    const why = (context: unknown) => commands.get('log.branches.delete')?.whyDisabled?.(context);
    expect(on(ref('refs/heads/main', true))).toBe(false);
    expect(why(ref('refs/heads/main', true))).toBe("'main' is checked out");
    expect(on(ref('refs/remotes/origin/main'))).toBe(false);
    expect(why(ref('refs/remotes/origin/main'))).toBe("'origin/main' is protected");
    expect(on(ref('refs/remotes/origin/side'))).toBe(true);
    expect(on(ref('refs/heads/feature'))).toBe(true);
    await run('log.branches.delete', ref('refs/heads/feature'));
    expect(last()?.title).toBe('Deleted Branch: feature');
    expect(host.params('git.deleteBranch')).toEqual([{ path: '/r', name: 'feature' }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    const remote = run('log.branches.delete', ref('refs/remotes/origin/side'));
    expect(await dialogText()).toBe('Delete remote branch origin/side?');
    await press('Delete');
    await remote;
    expect(host.params('git.deleteRemoteBranch')).toEqual([{ path: '/r', name: 'origin/side' }]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('Delete Branch: several at once, each saying how it went, the Log read again once', async () => {
    const several = (...refs: string[]) =>
      at({ kind: 'several', branches: refs.map((r) => ({ ref: r, current: false })) });
    const on = (context: unknown) => commands.isEnabled('log.branches.delete', context);
    expect(on(several('refs/heads/feature', 'refs/remotes/origin/main'))).toBe(false);
    const both = several('refs/heads/feature', 'refs/tags/v1');
    expect(on(both)).toBe(true);
    await run('log.branches.delete', both);
    expect(host.params('git.deleteBranch')).toEqual([{ path: '/r', name: 'feature' }]);
    expect(host.params('git.deleteTag')).toEqual([{ path: '/r', name: 'v1' }]);
    expect(last()?.title).toBe('Deleted Tag: v1');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('Delete Branch on a tag: deleted unasked, and restored, as IntelliJ’s', async () => {
    expect(commands.isEnabled('log.branches.delete', ref('refs/tags/v1'))).toBe(true);
    await run('log.branches.delete', ref('refs/tags/release/v1'));
    expect(host.params('git.deleteTag')).toEqual([{ path: '/r', name: 'release/v1' }]);
    expect(last()?.title).toBe('Deleted Tag: release/v1');
    expect(refresh).toHaveBeenCalledTimes(1);
    const deleted = last();
    deleted?.actions[0]?.run();
    await expect.poll(() => last()?.title).toBe('Rollback Successful');
    expect(last()?.content).toBe('Restored tag release/v1');
    expect(host.params('git.restoreTag')).toEqual([
      { path: '/r', name: 'release/v1', hash: 'def' },
    ]);
    // Why it wasn't, in git's words; a restore that fails too.
    git.result = new Error('fatal: tag not found');
    await run('log.branches.delete', ref('refs/tags/v1'));
    expect(last()).toMatchObject({
      title: "Tag v1 wasn't deleted",
      content: 'fatal: tag not found',
    });
    deleted?.actions[0]?.run();
    await expect.poll(() => last()?.title).toBe('Could not Restore release/v1');
  });

  it('offers Delete on Remote when there are remotes, as IntelliJ’s', async () => {
    await run('log.branches.delete', ref('refs/tags/v1'));
    expect(last()?.actions.map((a) => a.label)).toEqual(['Restore']);
    git.tagRemotes = 1;
    git.remoteTag = { deleted: ['origin'], failed: [] };
    await run('log.branches.delete', ref('refs/tags/v1'));
    const one = last();
    expect(one?.actions.map((a) => a.label)).toEqual(['Restore', 'Delete on Remote']);
    one?.actions[1]?.run();
    await expect.poll(() => last()?.title).toBe('Deleted Tag on Remote: v1');
    expect(host.params('git.deleteRemoteTag')).toEqual([{ path: '/r', name: 'v1', hash: 'def' }]);
    git.tagRemotes = 2;
    git.remoteTag = { deleted: [], failed: [] };
    await run('log.branches.delete', ref('refs/tags/v2'));
    const two = last();
    expect(two?.actions[1]?.label).toBe('Delete on Remotes');
    two?.actions[1]?.run();
    await expect.poll(() => last()?.title).toBe("Tag Doesn't Exist on Remotes: v2");
    // Where it failed, in git's words, remote by remote; and a failure to ask at all.
    git.remoteTag = {
      deleted: ['origin'],
      failed: [{ remote: 'moved', error: 'rejected (stale info)' }],
    };
    two?.actions[1]?.run();
    await expect.poll(() => last()?.title).toBe('Failed to delete tag v2 on Remotes');
    expect(last()).toMatchObject({ content: 'moved: rejected (stale info)', type: 'error' });
    expect(notifications.all.get(1)?.title).toBe('Deleted Tag on Remotes: v2');
    // Failed on every remote that has it: the failure alone.
    git.remoteTag = { deleted: [], failed: [{ remote: 'moved', error: 'rejected' }] };
    const before = notifications.all.length;
    two?.actions[1]?.run();
    await expect.poll(() => notifications.all.length).toBe(before + 1);
    expect(last()).toMatchObject({ title: 'Failed to delete tag v2 on Remotes', type: 'error' });
    git.remoteTag = new Error('fatal: no such remote');
    one?.actions[1]?.run();
    await expect.poll(() => last()?.content).toBe('fatal: no such remote');
    expect(last()?.title).toBe('Failed to delete tag v1 on Remote');
  });
});

describe('Merge into Current', () => {
  it('merges and says so, proposing to delete a local branch merged', async () => {
    await choose('feature', "Merge 'feature' into 'main'");
    await expect.poll(() => last()?.content).toBe('Merged feature to main');
    expect(host.params('git.mergeBranch')).toEqual([{ path: '/r', branch: 'feature' }]);
    expect(last()?.actions.map((a) => a.label)).toEqual(['Delete feature']);
    last()?.actions[0]?.run();
    await expect
      .poll(() => host.params('git.deleteBranch'))
      .toEqual([{ path: '/r', name: 'feature' }]);
  });

  it('saves the documents first, as IntelliJ’s `GitMergeOperation`', async () => {
    await unsavedEdit(host, '/r/a.ts');
    await choose('feature', "Merge 'feature' into 'main'");
    await expect.poll(() => host.params('git.mergeBranch')).toHaveLength(1);
    expect(savedBefore(host, '/r/a.ts', 'git.mergeBranch')).toBe(true);
  });

  it('proposes nothing for a remote branch, or one already merged', async () => {
    await choose('origin/side', "Merge 'origin/side' into 'main'");
    await expect.poll(() => last()?.content).toBe('Merged origin/side to main');
    expect(last()?.actions).toEqual([]);
    git.result = 'upToDate';
    await choose('feature', "Merge 'feature' into 'main'");
    await expect.poll(() => last()?.content).toBe('Already up to date');
    expect(last()?.actions).toEqual([]);
  });

  it('stopped at conflicts, commits the merge once they’re resolved', async () => {
    git.result = 'conflicts';
    git.conflicted = ['a.ts'];
    await choose('feature', "Merge 'feature' into 'main'");
    await dialog();
    await press('Accept Yours');
    await expect.poll(() => last()?.content).toBe('Merged feature to main');
    expect(host.params('git.continue')).toEqual([{ path: '/r' }]);
  });

  it('warns of the conflicts left when the dialog is closed with some', async () => {
    git.result = 'conflicts';
    git.conflicted = ['a.ts'];
    await choose('feature', "Merge 'feature' into 'main'");
    await dialog();
    await press('Close');
    await expect.poll(() => last()?.title).toBe('feature Merged with Conflicts');
    expect(last()?.type).toBe('warning');
    expect(host.params('git.continue')).toEqual([]);
  });

  describe('with local changes in the way, as IntelliJ’s Smart Merge', () => {
    beforeEach(() => {
      git.inTheWay = new Error(
        'error: Your local changes to the following files would be overwritten by merge:\n\ta.ts\nPlease commit your changes or stash them before you merge.\nAborting',
      );
    });
    const merge = async () => {
      await choose('feature', "Merge 'feature' into 'main'");
      return dialog();
    };

    it('asks, with no Force, and merges nothing at Don’t Merge', async () => {
      const box = await merge();
      expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Git Merge Problem');
      expect(box.querySelector('p')?.textContent).toBe(
        'Your local changes to the following files would be overwritten by merge.Cerebro IDE can shelve the changes, merge and unshelve them after that.',
      );
      expect(
        [...box.querySelectorAll('.cerebro-dialog__button')].map((b) => b.textContent),
      ).toEqual(expect.not.arrayContaining(['Force Checkout']));
      const told = notifications.all.length;
      await press("Don't Merge");
      await expect.poll(() => host.params('git.branches').length).toBeGreaterThan(0);
      expect(host.params('git.mergeBranch')).toHaveLength(1);
      expect(notifications.all.length).toBe(told);
    });

    it('saves them, merges, and puts them back, saying when they couldn’t go back', async () => {
      await merge();
      await press('Smart Merge');
      await expect.poll(() => last()?.content).toBe('Merged feature to main');
      expect(host.params('git.mergeBranch').at(-1)).toEqual({
        path: '/r',
        branch: 'feature',
        save: 'shelve',
      });
      git.restored = false;
      await merge();
      await press('Smart Merge');
      await expect
        .poll(() => notifications.all.get(1)?.title)
        .toBe('Local changes were not restored');
      expect(notifications.all.get(1)?.content).toBe(
        'Before merge your uncommitted changes were saved to shelf.',
      );
    });

    it('at conflicts, puts them back once they’re resolved and the merge committed', async () => {
      git.result = 'conflicts';
      git.conflicted = ['a.ts'];
      await merge();
      await press('Smart Merge');
      await dialog();
      await press('Accept Yours');
      await expect.poll(() => last()?.content).toBe('Merged feature to main');
      expect(host.params('git.restoreSaved')).toEqual([{ path: '/r', saved: { how: 'shelve' } }]);
      expect(
        host.asked.map((a) => a.method).filter((m) => /continue|restoreSaved/.test(m)),
      ).toEqual(['git.continue', 'git.restoreSaved']);
      git.restored = false;
      git.conflicted = ['a.ts'];
      await merge();
      await press('Smart Merge');
      await dialog();
      await press('Accept Yours');
      await expect
        .poll(() => notifications.all.get(1)?.title)
        .toBe('Local changes were not restored');
    });

    it('keeps them saved when the conflicts are left, and says so', async () => {
      git.result = 'conflicts';
      git.conflicted = ['a.ts'];
      await merge();
      await press('Smart Merge');
      await dialog();
      await press('Close');
      await expect.poll(() => last()?.title).toBe('Local changes were not restored');
      expect(notifications.all.get(1)?.title).toBe('feature Merged with Conflicts');
      expect(host.params('git.restoreSaved')).toEqual([]);
    });
  });

  it('says why it couldn’t', async () => {
    git.result = new Error('not something we can merge');
    await choose('feature', "Merge 'feature' into 'main'");
    await expect.poll(() => last()?.title).toBe('Could not merge feature');
  });
});

describe('Rebase Current onto Selected', () => {
  it('rebases and says so', async () => {
    await choose('feature', "Rebase 'main' onto 'feature'");
    await expect.poll(() => last()?.title).toBe('Rebase successful');
    expect(last()?.content).toBe('Rebased main on feature');
    expect(host.params('git.rebaseOnto')).toEqual([{ path: '/r', onto: 'feature' }]);
  });

  it('stopped at conflicts, goes on as Continue Rebase does', async () => {
    git.result = 'conflicts';
    git.conflicted = ['a.ts'];
    await choose('feature', "Rebase 'main' onto 'feature'");
    await dialog();
  });

  it('says why it couldn’t', async () => {
    git.result = new Error('invalid upstream');
    await choose('feature', "Rebase 'main' onto 'feature'");
    await expect.poll(() => last()?.title).toBe('Rebase failed');
  });
});

describe('Update', () => {
  it('updates a local branch as the Log’s Update Selected does: off where it tracks none', async () => {
    git.upstreams = { main: 'origin/main', feature: 'origin/feature' };
    await popup();
    const on = (name: string) => commands.isEnabled('git.branch.update', { name, remote: false });
    const update = commands.get('git.branch.update') as CommandSpec<BranchRef>;
    const shown = (b: BranchRef) => update.visible?.(b);
    expect(on('feature')).toBe(true);
    expect(on('side')).toBe(false);
    expect(update.whyDisabled?.({ name: 'side', remote: false })).toBe(
      "Tracked branch is not configured for 'side'",
    );
    // Without a branch, as Find Action asks: off.
    expect(commands.isEnabled('git.branch.update')).toBe(false);
    expect(shown({ name: 'origin/side', remote: true })).toBe(false);
    expect(shown({ name: 'v1', remote: false, tag: true })).toBe(false);
    // Another: fetched into, and the branches read again.
    await userEvent.click(row('feature'));
    await userEvent.click(menuItem('Update'));
    await expect.poll(() => last()?.title).toBe('Fetched 1 target');
    expect(host.params('git.updateBranch')).toEqual([{ path: '/r', branch: 'feature' }]);
    await expect.poll(() => readWorktrees.mock.calls).toEqual([['/r']]);
    // The one checked out: Update Project.
    const execute = vi.spyOn(commands, 'execute').mockReturnValue(true);
    await update.run({ name: 'main', remote: false });
    expect(execute).toHaveBeenCalledWith('vcs.update');
    execute.mockRestore();
    // Not without remotes.
    git.remotes = false;
    await readState('/r');
    expect(shown({ name: 'feature', remote: false })).toBe(false);
    git.remotes = true;
    await readState('/r');
  });
});

describe('Push', () => {
  it('opens the Push dialog for the branch, checked out or not, as IntelliJ’s', async () => {
    // What it would push isn't answered here: the dialog doesn't open, and that's logged.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await choose('feature', 'Push…');
    await expect
      .poll(() => host.params('git.outgoing'))
      .toEqual([{ path: '/r', source: 'feature' }]);
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading what to push failed');
    await choose('main', 'Push…');
    expect(commands.isEnabled('git.branch.push')).toBe(false);
    await expect.poll(() => host.params('git.outgoing').at(-1)).toEqual({ path: '/r' });
  });
});

describe('a tag’s Push to', () => {
  it('pushes the tag to the remote chosen, and says how it went, as IntelliJ’s', async () => {
    await choose('v1', 'Push to upstream');
    await expect.poll(() => last()?.title).toBe('Pushed tag v1 to upstream');
    expect(host.params('git.pushTag')).toEqual([{ path: '/r', name: 'v1', remote: 'upstream' }]);
    git.tagPushed = false;
    await choose('v2', 'Push to origin');
    await expect.poll(() => last()?.title).toBe('Everything is up to date');
    // Refused: where, in IntelliJ's words; failed: git's.
    git.tagPushed = new Error('!\trefs/tags/v1:refs/tags/v1\t[rejected] (already exists)');
    await choose('v1', 'Push to origin');
    await expect.poll(() => last()?.title).toBe('Push rejected');
    expect(last()?.content).toBe('Push to origin was rejected');
    git.tagPushed = new Error('fatal: unable to access');
    await choose('v1', 'Push to origin');
    await expect.poll(() => last()?.title).toBe('Push failed');
    expect(last()?.content).toBe('fatal: unable to access');
    // Off without a tag, as Find Action asks, and for a branch.
    const v1 = { name: 'v1', remote: false, tag: true };
    expect(commands.isEnabled('git.tag.push.origin', v1)).toBe(true);
    expect(commands.isEnabled('git.tag.push.origin')).toBe(false);
    expect(commands.isEnabled('git.tag.push.origin', { name: 'main', remote: false })).toBe(false);
  });

  it('is off while a push runs', async () => {
    let finish = () => undefined as unknown;
    git.tagPushHeld = new Promise<void>((resolve) => (finish = resolve));
    await choose('v1', 'Push to origin');
    const v1 = { name: 'v1', remote: false, tag: true };
    await expect.poll(() => commands.isEnabled('git.tag.push.origin', v1)).toBe(false);
    finish();
    await expect.poll(() => commands.isEnabled('git.tag.push.origin', v1)).toBe(true);
    git.tagPushHeld = undefined;
  });

  it('follows the remotes: one per remote; none where they can’t be read', async () => {
    git.remoteNames = ['fork'];
    await popup();
    expect(await branchMenu('v1')).toContain('Push to fork');
    expect(commands.get('git.tag.push.origin')).toBeUndefined();
    await closeAll();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.remoteNames = new Error('fatal: not a git repository');
    await popup();
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the remotes failed');
    await expect.poll(() => commands.get('git.tag.push.fork')).toBeUndefined();
    expect(await branchMenu('v1')).not.toContain('Push to fork');
  });
});

describe('Pull into Current', () => {
  it('updates the current branch from a remote one, by rebase or merge, as IntelliJ’s', async () => {
    // The update isn't answered here: it fails, and says so.
    await choose('origin/side', "Pull into 'main' Using Merge");
    await expect.poll(() => last()?.title).toBe('Update failed');
    await choose('origin/side', "Pull into 'main' Using Rebase");
    await expect.poll(() => host.params('git.update')).toHaveLength(2);
    expect(host.params('git.update')).toMatchObject([
      { path: '/r', method: 'merge', from: { remote: 'origin', branch: 'side' } },
      { path: '/r', method: 'rebase', from: { remote: 'origin', branch: 'side' } },
    ]);
    // Off with HEAD detached, or without a branch, as Find Action asks.
    const side = { name: 'origin/side', remote: true };
    expect(commands.isEnabled('git.branch.pullMerge', side)).toBe(true);
    expect(commands.isEnabled('git.branch.pullMerge')).toBe(false);
    git.current = undefined;
    await popup();
    expect(commands.isEnabled('git.branch.pullRebase', side)).toBe(false);
    for (const id of ['git.branch.pullRebase', 'git.branch.rebase', 'log.rebaseOnto']) {
      expect(commands.get(id)?.whyDisabled?.(side)).toBe('No branch is checked out');
    }
  });
});

describe('Show Diff with Working Tree', () => {
  it('shows the files that differ from the branch’s or tag’s, the documents saved first, as IntelliJ’s', async () => {
    const box = document.createElement('div');
    document.body.append(box);
    const view = render(() => <DiffWithWorkingTree services={services} open={open} />, box);
    const before = revealed;
    await unsavedEdit(host, '/r/a.ts');
    await choose('v1', 'Show Diff with Working Tree');
    await expect.poll(() => revealed).toBe(before + 1);
    expect(box.querySelector('.playground-compare__explanation')?.textContent).toBe(
      'Difference between current working tree on main and files in v1: Swap Branches',
    );
    expect(host.params('git.changes')).toContainEqual({ path: '/r', from: 'v1' });
    expect(savedBefore(host, '/r/a.ts', 'git.changes')).toBe(true);
    view.dispose();
    box.remove();
  });
});

describe('Checkout and Rebase onto Current', () => {
  it('checks out the branch and rebases it onto the current one in one step, as IntelliJ’s', async () => {
    await choose('feature', "Checkout and Rebase onto 'main'");
    await expect.poll(() => last()?.title).toBe('Rebase successful');
    expect(last()?.content).toBe('Checked out feature and rebased it on main');
    expect(host.params('git.rebase')).toEqual([
      { path: '/r', upstream: 'HEAD', branch: 'feature' },
    ]);
    expect(host.params('git.createBranch')).toEqual([]);
  });

  it('makes a remote branch’s local branch first, tracking it', async () => {
    git.local = ['feature', 'main'];
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    await expect.poll(() => last()?.content).toBe('Checked out side and rebased it on main');
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side', from: 'origin/side', checkout: false, overwrite: false },
    ]);
    expect(host.params('git.rebase')).toEqual([{ path: '/r', upstream: 'HEAD', branch: 'side' }]);
  });

  it('resets a local branch of that name to the remote one, when it has nothing of its own', async () => {
    git.upstreams = { side: 'origin/side' };
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    await expect.poll(() => last()?.content).toBe('Checked out side and rebased it on main');
    expect(host.params('git.hasCommitsNotIn')).toEqual([
      { path: '/r', branch: 'side', of: 'origin/side' },
    ]);
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side', from: 'origin/side', checkout: false, overwrite: true },
    ]);
  });

  it('asks before dropping the local branch’s own commits, as IntelliJ’s', async () => {
    git.ownCommits = true;
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Checkout origin/side');
    expect(box.querySelector('p')?.textContent).toBe(
      "Local branch 'side' has commits that do not exist in 'origin/side'. Do you want to drop local commits?",
    );
    await press('Cancel');
    expect(host.params('git.createBranch')).toEqual([]);
    expect(host.params('git.rebase')).toEqual([]);
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    await dialog();
    await press('Drop Local Commits');
    await expect.poll(() => last()?.content).toBe('Checked out side and rebased it on main');
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side', from: 'origin/side', checkout: false, overwrite: true },
    ]);
    expect(host.params('git.rebase')).toEqual([{ path: '/r', upstream: 'HEAD', branch: 'side' }]);
  });

  it('asks for another name when the local branch tracks another, the branch only made', async () => {
    git.upstreams = { side: 'origin/main' };
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Checkout origin/side');
    // IntelliJ's dialog here offers Overwrite, not Checkout.
    expect(
      [...box.querySelectorAll('.playground-rollback__option')].map((o) => o.textContent.trim()),
    ).toEqual(['Overwrite existing branch']);
    await press('Cancel');
    expect(host.asked).not.toContain('git.createBranch');
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    await dialog();
    await answer('side-2');
    await press('Create');
    await expect.poll(() => last()?.content).toBe('Checked out side-2 and rebased it on main');
    expect(host.params('git.createBranch')).toEqual([
      { path: '/r', name: 'side-2', from: 'origin/side', checkout: false, overwrite: false },
    ]);
    expect(host.params('git.rebase')).toEqual([{ path: '/r', upstream: 'HEAD', branch: 'side-2' }]);
  });

  it('won’t reset the current branch, in IntelliJ’s words', async () => {
    await choose('origin/main', "Checkout and Rebase onto 'main'");
    await expect.poll(() => last()?.title).toBe('Checkout and Rebase failed');
    expect(last()?.content).toBe('Cannot overwrite current branch main');
    expect(host.params('git.createBranch')).toEqual([]);
    expect(host.params('git.rebase')).toEqual([]);
  });

  it('stopped at conflicts, goes on as Continue Rebase does', async () => {
    git.result = 'conflicts';
    git.conflicted = ['a.ts'];
    await choose('feature', "Checkout and Rebase onto 'main'");
    await dialog();
  });

  it('says why it couldn’t, in git’s words', async () => {
    git.result = new Error('a branch named side already exists');
    await choose('origin/side', "Checkout and Rebase onto 'main'");
    await expect.poll(() => last()?.title).toBe('Checkout and Rebase failed');
    expect(last()?.content).toBe('a branch named side already exists');
    expect(host.params('git.rebase')).toEqual([]);
  });
});

describe('without a host', () => {
  it('does nothing, and New Branch isn’t there to run', async () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(commands.isEnabled('git.newBranch')).toBe(false);
    await commands.get('git.branch.checkout')?.run({ name: 'feature', remote: false });
    // The popup lists what it last read.
    pick(button);
    expect(await popupItems()).toContain('New Branch…');
    expect(host.asked).toEqual([]);
  });
});
