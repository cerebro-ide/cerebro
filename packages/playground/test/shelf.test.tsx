import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { REFRESH_MS, setupChanges, type Change } from '../src/changes.js';
import { useProjects, workspace } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import {
  CommitTabs,
  CommitWindow,
  readShelfOptions,
  setupShelf,
  showCommitTab,
  type Shelf,
  type Stash,
} from '../src/shelf.js';
import {
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  menuItems,
  press,
  project,
  savedBefore,
  unsavedEdit,
} from './fakes.js';

/** The worktree as git sees it. */
const git = {
  changes: [] as Change[],
  shelves: [] as Shelf[],
  stashes: [] as Stash[],
  /** Each shelved list's and stash's files, by their range. */
  files: {} as Record<string, Change[]>,
  failing: undefined as string | undefined,
  /** The next read of the shelf held until it resolves. */
  holdShelves: undefined as Promise<void> | undefined,
  /** The files in conflict: unshelving and unstashing say so while there are any. */
  conflicted: [] as string[],
};
const fails = (method: string) => {
  if (git.failing === method) throw new Error(`${method} failed`);
};
const done = (method: string) => () => {
  fails(method);
  return null;
};
/** Puts changes back: with conflicts, if there are to be. */
const back = (method: string) => () => {
  fails(method);
  return git.conflicted.length > 0 ? 'conflicts' : 'done';
};
const host = new FakeHost({
  'git.state': () => ({ conflicts: false }),
  'git.conflicts': () => ({
    files: git.conflicted.map((path) => ({ path, yours: 'modified', theirs: 'modified' })),
  }),
  'git.acceptSide': () => {
    git.conflicted = [];
    return null;
  },
  'git.ignored': () => [],
  'git.changes': ({ from, to }: { from?: string; to?: string }) => {
    fails('git.changes');
    return from === undefined ? git.changes : (git.files[`${from}..${String(to)}`] ?? []);
  },
  'agent.turns': () => [],
  'git.shelves': async () => {
    fails('git.shelves');
    // As they were when asked, answered once released.
    const shelves = git.shelves;
    const hold = git.holdShelves;
    git.holdShelves = undefined;
    await hold;
    return shelves;
  },
  'git.stashes': () => {
    fails('git.stashes');
    return git.stashes;
  },
  'git.shelve': done('git.shelve'),
  'git.unshelve': back('git.unshelve'),
  'git.unshelved': done('git.unshelved'),
  'git.deleteShelf': done('git.deleteShelf'),
  'git.restoreShelf': done('git.restoreShelf'),
  'git.renameShelf': done('git.renameShelf'),
  'git.stash': done('git.stash'),
  'git.unstash': back('git.unstash'),
  'git.dropStash': done('git.dropStash'),
  'git.clearStashes': done('git.clearStashes'),
  'git.branches': () => {
    fails('git.branches');
    return [{ ref: 'refs/heads/main' }, { ref: 'refs/remotes/origin/main' }];
  },
  // No patch file there yet.
  'fs.exists': ({ path }: { path: string }) => !path.endsWith('.patch'),
  'git.createPatch': ({ file }: { file?: string }) =>
    file === undefined ? { text: 'the patch' } : null,
});

const SHELF: Shelf = { id: 's1', commit: 'c1', base: 'b1', message: 'Half done', time: 0 };
const STASHES: Stash[] = [
  {
    ref: 'stash@{0}',
    hash: 'h0',
    parent: 'p0',
    parts: [
      { hash: 'i0', subject: 'index on main: 1a2b WIP', base: 'p0' },
      { hash: 'u0', subject: 'untracked files on main: 1a2b WIP', base: 'e0' },
    ],
    message: 'WIP on main',
    time: 0,
  },
  {
    ref: 'stash@{1}',
    hash: 'h1',
    parent: 'p1',
    parts: [{ hash: 'i1', subject: 'index on main: 3c4d Older', base: 'p1' }],
    message: 'Older',
    time: 0,
  },
];
const FROM_SHELF = { source: 'shelf' };
const FROM_STASH = { source: 'stash' };

/** The newest dialog: a question asked over another. */
const top = () =>
  [...document.querySelectorAll<HTMLElement>('.cerebro-dialog')].at(-1) as HTMLElement;
const topText = () => top().querySelector('.cerebro-dialog__content')?.textContent.trim();
/** A dialog's button, by its label. */
const button = (box: HTMLElement, label: string) =>
  [...box.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === label,
  ) as HTMLButtonElement;
const ok = (box: HTMLElement) =>
  box.querySelector<HTMLButtonElement>('.cerebro-dialog__button--primary') as HTMLButtonElement;
const checkboxes = (box: HTMLElement) => [
  ...box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
];

const commands = new CommandRegistry();
const menus = new MenuRegistry();
const keymap = new Keymap('other');
const services: MenuServices = { commands, menus, keymap };
const opened: Tab[] = [];
/** The files each diff opened goes through. */
const chains: (readonly string[] | undefined)[] = [];
const open = (tab: Tab, chain?: readonly string[]) => {
  opened.push(tab);
  chains.push(chain);
};
/** Those opened over a dialog, with the files each goes through. */
const over: [Tab, readonly string[] | undefined][] = [];
let shown = 0;
let dispose: (() => void) | undefined;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  useProjects([project('/r', host), project('/s', undefined)]);
  setupChanges(services, {
    open: (tab) => void opened.push(tab),
    activeTab: () => undefined,
    show: () => undefined,
    openAt: () => undefined,
    showHistory: () => undefined,
    showOccurrences: () => undefined,
    tests: { run: () => Promise.resolve(undefined), show: () => undefined },
  });
  setupShelf(services, {
    open,
    openOver: (tab, chain) => {
      over.push([tab, chain]);
    },
    show: () => {
      shown++;
    },
  });
});

/** Each test's own worktree: the window keeps each one's lists. */
let wt = '/r';
let tests = 0;
beforeEach(() => {
  wt = `/r/t${String(++tests)}`;
  workspace.openOrActivate({ id: wt, name: 'r', branch: 'main' });
  git.changes = [];
  git.shelves = [SHELF];
  git.stashes = STASHES;
  git.files = {
    'b1..c1': [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/b.ts', status: 'added' },
    ],
    'p0..h0': [{ path: 'b.ts', status: 'added' }],
    'p0..i0': [{ path: 'b.ts', status: 'added' }],
    'e0..u0': [{ path: 'new.ts', status: 'added' }],
  };
});

afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  opened.length = 0;
  chains.length = 0;
  host.asked.length = 0;
  git.failing = undefined;
  showCommitTab();
  workspace.close(wt);
  vi.restoreAllMocks();
});

/** The Commit window, with its tabs above it, as in its header. */
function mount(using: MenuServices = services): void {
  const box = document.createElement('div');
  box.style.height = '600px';
  box.style.display = 'flex';
  box.style.flexDirection = 'column';
  document.body.append(box);
  const handle = render(
    () => (
      <>
        <CommitTabs />
        <CommitWindow services={using} open={open} />
      </>
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
}

const tabs = () =>
  [...document.querySelectorAll('.cerebro-tool-tab')].map((t) => t.textContent.trim());
const tab = (title: string) =>
  [...document.querySelectorAll('.cerebro-tool-tab')].find(
    (t) => t.textContent.trim() === title,
  ) as HTMLElement;
const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((r) =>
    (
      (
        r.querySelector('.playground-shelf__message') ??
        r.querySelector('.cerebro-tree-row__content')
      )?.textContent ?? ''
    ).trim(),
  );
const row = (key: string) =>
  document.querySelector(`.cerebro-tree-row[data-key="${key}"]`) as HTMLElement;
const reads = (method: string) => host.params(method).length;

/** The Commit window on its Shelf or Stash tab, listing what git has. */
async function showTab(title: 'Shelf' | 'Stash', using = services): Promise<void> {
  mount(using);
  await expect.poll(tabs).toEqual(['Commit', 'Shelf', 'Stash']);
  await userEvent.click(tab(title));
  await expect.poll(() => document.querySelector('.playground-shelf__message')).not.toBeNull();
}

describe('the Commit window’s tabs', () => {
  it('show Shelf and Stash while they have something, each showing its lists', async () => {
    git.shelves = [];
    git.stashes = [];
    mount();
    await expect.poll(() => reads('git.shelves')).toBe(1);
    expect(tabs()).toEqual([]);
    git.shelves = [SHELF];
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(tabs).toEqual(['Commit', 'Shelf']);
    git.stashes = STASHES;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(tabs).toEqual(['Commit', 'Shelf', 'Stash']);
    await userEvent.click(tab('Stash'));
    await expect.poll(rows).toEqual(['WIP on main', 'Older']);
    expect(row('stash:h0').textContent).toContain(
      new Date(0).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }),
    );
    await userEvent.click(tab('Shelf'));
    await expect.poll(rows).toEqual(['Half done']);
    // A tab that empties shows Commit's again.
    git.shelves = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(tabs).toEqual(['Commit', 'Stash']);
    expect(document.querySelector('.playground-shelf__message')).toBeNull();
    // Ctrl/Cmd+K's: the Commit tab.
    await userEvent.click(tab('Stash'));
    showCommitTab();
    await expect.poll(() => document.querySelector('.playground-shelf__message')).toBeNull();
  });

  it('are read every few seconds and on focus while shown, redrawn only if changed', async () => {
    mount();
    await expect.poll(tabs).toHaveLength(3);
    await userEvent.click(tab('Shelf'));
    const drawn = row('shelf:s1');
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(() => reads('git.shelves')).toBe(2);
    expect(row('shelf:s1')).toBe(drawn);
    // Failing, it says so in the console.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.failing = 'git.shelves';
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => logged.mock.calls.length).toBe(1);
    expect(logged.mock.calls[0]?.[0]).toBe('Reading the shelf and stashes failed');
    // Not once closed.
    dispose?.();
    dispose = undefined;
    const now = reads('git.shelves');
    vi.advanceTimersByTime(REFRESH_MS);
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads('git.shelves')).toBe(now);
  });

  it('take the latest read when reads overlap, not an earlier one answered after', async () => {
    mount();
    await expect.poll(tabs).toHaveLength(3);
    let release!: () => void;
    git.holdShelves = new Promise((resolve) => (release = resolve));
    git.shelves = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => git.holdShelves).toBeUndefined();
    git.shelves = [SHELF, { ...SHELF, id: 's2', message: 'Newer' }];
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(tab('Shelf'));
    await expect.poll(rows).toEqual(['Half done', 'Newer']);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tabs()).toEqual(['Commit', 'Shelf', 'Stash']);
    expect(rows()).toEqual(['Half done', 'Newer']);
  });

  it('leave the commands off until they’re read', () => {
    expect(commands.isEnabled('vcs.shelve')).toBe(false);
    expect(commands.isEnabled('vcs.showShelf')).toBe(false);
    expect(commands.isEnabled('vcs.showStash')).toBe(false);
    expect(commands.isEnabled('stash.clear', FROM_STASH)).toBe(false);
    expect(commands.isEnabled('shelf.showDiff', FROM_SHELF)).toBe(false);
    expect(commands.isEnabled('shelf.unshelve', FROM_SHELF)).toBe(false);
  });

  it('leave a tab’s commands off with neither its menu nor the keyboard', async () => {
    await showTab('Shelf');
    expect(commands.isEnabled('shelf.delete')).toBe(false);
  });

  it('show the active worktree’s, and nothing once it closes', async () => {
    await showTab('Shelf');
    const first = wt;
    git.shelves = [{ ...SHELF, id: 's2', message: 'Elsewhere' }];
    wt = `/r/t${String(++tests)}`;
    workspace.openOrActivate({ id: wt, name: 'r', branch: 'main' });
    await expect.poll(rows).toEqual(['Elsewhere']);
    workspace.close(first);
    workspace.close(wt);
    await expect.poll(() => document.querySelector('.cerebro-tree')).toBeNull();
  });

  it('show nowhere without a host', async () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(host.asked).toEqual([]);
    expect(tabs()).toEqual([]);
    expect(commands.isEnabled('vcs.stash')).toBe(false);
    workspace.close('/s');
  });
});

describe('the Shelf tab', () => {
  /** What Unshelve's dialog says it will do. */
  /** What Unshelve's dialog asks about: each list's heading, and its files, those checked marked. */
  const unshelving = async () =>
    [...(await dialog()).querySelectorAll('.playground-rollback p, .playground-rollback li')].map(
      (line) =>
        (line.querySelector<HTMLInputElement>('input')?.checked ? '✓ ' : '') + line.textContent,
    );

  it('expands a list to its files, read once, which open their diff', async () => {
    await showTab('Shelf');
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    expect(host.params('git.changes')).toContainEqual({ path: wt, from: 'b1', to: 'c1' });
    await userEvent.dblClick(row('shelf:s1:src/a.ts'));
    expect(opened.map((t) => t.id)).toEqual(['diff@b1..c1:src/a.ts']);
    // Through the list's files, as IntelliJ's shelf.
    expect(chains).toEqual([['src/a.ts', 'src/b.ts']]);
    // Collapsed and expanded again, its files aren't read again.
    const read = reads('git.changes');
    await userEvent.dblClick(row('shelf:s1'));
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    expect(reads('git.changes')).toBe(read);
    // Nor when the lists are read again.
    git.stashes = [STASHES[0] as Stash];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => reads('git.stashes')).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads('git.changes')).toBe(read);
    // Show Diff, from the keyboard on a file.
    await userEvent.click(row('shelf:s1:src/a.ts'));
    expect(commands.isEnabled('shelf.showDiff')).toBe(true);
    commands.execute('shelf.showDiff');
    expect(opened).toHaveLength(2);
    expect(chains[1]).toEqual(chains[0]);
    expect(keymap.shortcutsFor('shelf.showDiff')).toEqual(['Ctrl+D']);
    // Several: through those, a list among them left out.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s1:src/b.ts'));
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.showDiff');
    expect(opened).toHaveLength(3);
    expect(opened[2]).toEqual(opened[1]);
    expect(chains[2]).toEqual(['src/a.ts', 'src/b.ts']);
    // Not on a list, nor once the keyboard left.
    await userEvent.click(row('shelf:s1'));
    expect(commands.isEnabled('shelf.showDiff')).toBe(false);
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('shelf.unshelve')).toBe(false);
  });

  it('reads a list’s files again after a read failed', async () => {
    await showTab('Shelf');
    git.failing = 'git.changes';
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => reads('git.changes')).toBeGreaterThan(0);
    await userEvent.dblClick(row('shelf:s1'));
    git.failing = undefined;
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
  });

  it('unshelves a list, or a file’s, once agreed, then reads it all again', async () => {
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'), { button: 'right' });
    expect(await menuItems()).toEqual([
      'Unshelve…',
      'Show Diff',
      'Create Patch…',
      'Copy as Patch to Clipboard',
      'Rename…',
      'Delete',
    ]);
    await closeAll();
    // From files: those, a rename's both paths, as IntelliJ's; the list keeps the rest.
    git.files['b1..c1']?.push({ path: 'src/c.ts', status: 'renamed', from: 'old.ts' });
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/c.ts')).not.toBeNull();
    await userEvent.click(row('shelf:s1:src/c.ts'));
    commands.execute('shelf.unshelve');
    const heading = 'The changes shelved as “Half done”:';
    expect(await unshelving()).toEqual([heading, 'src/a.ts', 'src/b.ts', '✓ src/c.ts']);
    await press('Cancel');
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s1:src/a.ts'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.unshelve');
    expect(await unshelving()).toEqual([heading, '✓ src/a.ts', 'src/b.ts', '✓ src/c.ts']);
    await press('Cancel');
    expect(host.params('git.unshelve')).toEqual([]);
    const read = reads('git.shelves');
    commands.execute('shelf.unshelve', FROM_SHELF);
    await press('Unshelve');
    await expect
      .poll(() => host.params('git.unshelve'))
      .toEqual([{ path: wt, id: 's1', files: ['src/a.ts', 'old.ts', 'src/c.ts'] }]);
    // The list's row with it: all of it.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect(await unshelving()).toEqual([heading, '✓ src/a.ts', '✓ src/b.ts', '✓ src/c.ts']);
    await press('Unshelve');
    await expect.poll(() => host.params('git.unshelve')).toHaveLength(2);
    expect(host.params('git.unshelve')[1]).toEqual({ path: wt, id: 's1' });
    await expect.poll(() => reads('git.shelves')).toBe(read + 2);
    expect(keymap.shortcutsFor('shelf.unshelve')).toEqual(['Ctrl+Shift+U']);
    // Failing, it says why, and still reads it all again.
    git.failing = 'git.unshelve';
    commands.execute('shelf.unshelve', FROM_SHELF);
    await press('Unshelve');
    expect(await dialogText()).toBe('git.unshelve failed');
    expect((await dialog()).textContent).toContain('Couldn’t Unshelve');
    await expect.poll(() => reads('git.shelves')).toBe(read + 3);
  });

  it('resolves the conflicts of a list unshelved, which then leaves the shelf', async () => {
    git.shelves = [SHELF, { ...SHELF, id: 's2', message: 'Other' }];
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('shelf:s2'));
    await userEvent.keyboard('{/Shift}');
    // Closed with some left: the list stays, and the next isn't tried.
    git.conflicted = ['src/a.ts'];
    commands.execute('shelf.unshelveSilently', FROM_SHELF);
    expect((await dialog()).textContent).toContain(
      'The changes shelved as “Half done” conflict with the files:',
    );
    const read = reads('git.shelves');
    await press('Close');
    await expect.poll(() => reads('git.shelves')).toBe(read + 1);
    expect(notifications.all.get(0)).toMatchObject({
      title: 'Unshelved with conflicts',
      content: 'There are pending unresolved conflicts. “Half done” is still on the shelf.',
    });
    expect(host.params('git.unshelve')).toHaveLength(1);
    expect(host.params('git.unshelved')).toEqual([]);
    // Resolved: it leaves the shelf, and the next is unshelved.
    commands.execute('shelf.unshelveSilently', FROM_SHELF);
    await dialog();
    await press('Accept Theirs');
    await expect.poll(() => host.params('git.unshelve')).toHaveLength(3);
    expect(host.params('git.unshelved')).toEqual([{ path: wt, id: 's1' }]);
    expect(host.params('git.unshelve')[2]).toEqual({ path: wt, id: 's2' });
  });

  it('unshelves the files checked in its dialog, of those lists with some', async () => {
    git.shelves = [SHELF, { ...SHELF, id: 's2', message: 'Other' }];
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('shelf:s2'));
    await userEvent.keyboard('{/Shift}');
    commands.execute('shelf.unshelve', FROM_SHELF);
    const box = await dialog();
    const toggle = async (...at: number[]) => {
      for (const n of at) await userEvent.click(checkboxes(box)[n] as HTMLInputElement);
    };
    await toggle(0, 1, 2, 3);
    expect(ok(box).disabled).toBe(true);
    await toggle(3);
    await press('Unshelve');
    await expect
      .poll(() => host.params('git.unshelve'))
      .toEqual([{ path: wt, id: 's2', files: ['src/b.ts'] }]);
    // Its files can't be read.
    git.shelves = [{ ...SHELF, id: 's3', commit: 'c3' }];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => row('shelf:s3')).not.toBeNull();
    await userEvent.click(row('shelf:s3'));
    git.failing = 'git.changes';
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect(await dialogText()).toBe('git.changes failed');
  });

  it('keeps what’s unshelved on the shelf where asked to, from then on', async () => {
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    const option = async () => checkboxes(await dialog()).at(-1) as HTMLInputElement;
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect((await option()).checked).toBe(true);
    await userEvent.click(await option());
    // Cancelled, it's as it was.
    await press('Cancel');
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect((await option()).checked).toBe(true);
    await userEvent.click(await option());
    await press('Unshelve');
    const kept = { path: wt, id: 's1', keep: true };
    await expect.poll(() => host.params('git.unshelve')).toEqual([kept]);
    expect(readShelfOptions().keep).toBe(true);
    // Unshelved silently too; and on the shelf still once its conflicts are resolved.
    git.conflicted = ['src/a.ts'];
    commands.execute('shelf.unshelveSilently', FROM_SHELF);
    await dialog();
    const read = reads('git.shelves');
    await press('Accept Theirs');
    await expect.poll(() => reads('git.shelves')).toBe(read + 1);
    expect(host.params('git.unshelve')).toEqual([kept, kept]);
    expect(host.params('git.unshelved')).toEqual([]);
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect((await option()).checked).toBe(false);
    await userEvent.click(await option());
    await press('Unshelve');
    await expect.poll(() => readShelfOptions().keep).toBe(false);
  });

  it('makes a patch of a list, or of a file in it, under the list’s message, as IntelliJ’s', async () => {
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    commands.execute('shelf.createPatch', FROM_SHELF);
    // The base path checked against all the list's files.
    await expect.poll(async () => (await dialog()).textContent).toContain('Patch File Settings');
    await press('OK');
    await expect.poll(dialogText).toContain(`Successfully created patch ${wt}/Half_done.patch`);
    await press('Close');
    expect(host.params('git.changes')).toContainEqual({ path: wt, from: 'b1', to: 'c1' });
    expect(host.params('git.createPatch')).toEqual([
      {
        path: wt,
        from: 'b1',
        to: 'c1',
        base: wt,
        reverse: false,
        message: 'Half done',
        file: `${wt}/Half_done.patch`,
      },
    ]);
    // A file's, to the clipboard.
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    await userEvent.click(row('shelf:s1:src/a.ts'));
    commands.execute('shelf.copyPatch', FROM_SHELF);
    await expect.poll(() => copied.mock.calls).toEqual([['the patch']]);
    expect(host.params('git.createPatch')[1]).toEqual({
      path: wt,
      from: 'b1',
      to: 'c1',
      files: ['src/a.ts'],
      base: wt,
      reverse: false,
      message: 'Half done',
    });
    expect(notifications.all.get(0)?.title).toBe('Patch copied to clipboard');
    // Not a stash's.
    expect(commands.isEnabled('shelf.createPatch', FROM_STASH)).toBe(false);
  });

  it('has IntelliJ’s toolbar over the shelf: Unshelve Silently, Show Diff, Expand and Collapse All', async () => {
    await showTab('Shelf');
    const bar = document.querySelector('[role="toolbar"][aria-label="Shelf"]') as HTMLElement;
    const buttons = () => [...bar.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Unshelve Silently',
      'Show Diff',
      'View Options',
      'Expand All',
      'Collapse All',
    ]);
    const [silently, diff, view, expand, collapse] = buttons() as [
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
    ];
    expect([silently.disabled, diff.disabled]).toEqual([true, true]);
    expect(keymap.shortcutsFor('shelf.unshelveSilently')).toEqual(['Ctrl+Alt+U']);
    await userEvent.click(expand);
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    await userEvent.click(collapse);
    await expect.poll(() => row('shelf:s1:src/a.ts')).toBeNull();
    await userEvent.click(expand);
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    await userEvent.click(row('shelf:s1:src/a.ts'));
    await expect.poll(() => diff.disabled).toBe(false);
    await userEvent.click(diff);
    expect(opened.at(-1)?.id).toBe('diff@b1..c1:src/a.ts');
    // Its tooltips have their keys, where they have some.
    const tooltip = async (button: HTMLElement) => {
      await userEvent.hover(button);
      await expect.poll(() => document.querySelector('.cerebro-tooltip')).not.toBeNull();
      const text = document.querySelector('.cerebro-tooltip')?.textContent;
      await userEvent.unhover(button);
      await expect.poll(() => document.querySelector('.cerebro-tooltip')).toBeNull();
      return text;
    };
    expect(await tooltip(silently)).toContain('Ctrl+Alt+U');
    expect(await tooltip(view)).toBe('View Options');
    expect(await tooltip(expand)).toBe('Expand All');
    // Without asking: that file, as Unshelve would.
    await userEvent.click(silently);
    await expect
      .poll(() => host.params('git.unshelve'))
      .toEqual([{ path: wt, id: 's1', files: ['src/a.ts'] }]);
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });

  it('deletes a list, which Undo puts back', async () => {
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    commands.execute('shelf.delete', FROM_SHELF);
    await expect.poll(() => host.params('git.deleteShelf')).toEqual([{ path: wt, id: 's1' }]);
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Shelved changes deleted');
    expect(notifications.all.get(0)?.content).toBe(
      'The changes shelved as “Half done” can be put back for a week, from the shelf’s Recently Deleted.',
    );
    notifications.all.get(0)?.actions[0]?.run();
    await expect.poll(() => host.params('git.restoreShelf')).toEqual([{ path: wt, id: 's1' }]);
    // Stash's commands aren't the shelf's.
    expect(commands.isEnabled('stash.drop', FROM_SHELF)).toBe(false);
    expect(commands.isEnabled('stash.clear', FROM_SHELF)).toBe(false);
  });

  it('shows the recently deleted lists, to restore or delete for good', async () => {
    git.shelves = [
      { ...SHELF, id: 'd1', message: 'Gone', deleted: 1 },
      { ...SHELF, id: 'd2', message: 'Gone last', deleted: 2 },
    ];
    // With nothing on the shelf, its tab isn't there until they show, as Show Shelf makes them.
    mount();
    await expect.poll(() => commands.isEnabled('vcs.showShelf')).toBe(true);
    expect(tabs()).not.toContain('Shelf');
    commands.execute('vcs.showShelf');
    await expect.poll(tabs).toContain('Shelf');
    expect(readShelfOptions().showDeleted).toBe(true);
    await expect.poll(() => row('deleted')).not.toBeNull();
    expect(row('deleted').textContent).toBe('Recently Deleted2');
    // The group itself isn't one.
    await userEvent.click(row('deleted'));
    expect(commands.isEnabled('shelf.restore', FROM_SHELF)).toBe(false);
    expect(commands.isEnabled('shelf.delete', FROM_SHELF)).toBe(false);
    await userEvent.dblClick(row('deleted'));
    await expect.poll(() => row('shelf:d1')).not.toBeNull();
    // The latest deleted first.
    const keys = [...document.querySelectorAll<HTMLElement>('.cerebro-tree-row')];
    expect(keys.map((r) => r.dataset.key)).toEqual(['deleted', 'shelf:d2', 'shelf:d1']);
    await userEvent.click(row('shelf:d1'), { button: 'right' });
    const items = await menuItems();
    expect(items).toContain('Restore');
    await closeAll();
    await userEvent.click(row('shelf:d1'));
    expect(commands.isEnabled('shelf.unshelve', FROM_SHELF)).toBe(false);
    expect(commands.isEnabled('shelf.rename', FROM_SHELF)).toBe(false);
    commands.execute('shelf.restore', FROM_SHELF);
    await expect.poll(() => host.params('git.restoreShelf')).toEqual([{ path: wt, id: 'd1' }]);
    commands.execute('shelf.delete', FROM_SHELF);
    expect(await dialogText()).toBe('Delete the changes shelved as “Gone” for good?');
    await press('Cancel');
    expect(host.params('git.deleteShelf')).toEqual([]);
    const said = notifications.all.length;
    const read = reads('git.shelves');
    commands.execute('shelf.delete', FROM_SHELF);
    await press('Delete');
    await expect.poll(() => host.params('git.deleteShelf')).toEqual([{ path: wt, id: 'd1' }]);
    await expect.poll(() => reads('git.shelves')).toBe(read + 1);
    expect(notifications.all.length).toBe(said);
    // Off again, the tab goes.
    commands.execute('shelf.showDeleted', FROM_SHELF);
    await expect.poll(tabs).not.toContain('Shelf');
    expect(readShelfOptions()).toEqual({ byDirectory: false, showDeleted: false, keep: false });
  });

  it('groups a list’s files by directory, a folder standing for its files', async () => {
    git.files['b1..c1'] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/c.ts', status: 'renamed', from: 'old.ts' },
      { path: 'top.ts', status: 'modified' },
    ];
    await showTab('Shelf');
    await userEvent.click(
      document.querySelector('[aria-label="Shelf"] [aria-label="View Options"]') as Element,
    );
    expect(await menuItems()).toEqual(['Directory', 'Recently Deleted']);
    // Not kept, where nothing can be: it applies all the same.
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await userEvent.click(document.querySelector('.cerebro-menu-item') as Element);
    setItem.mockRestore();
    expect(commands.isChecked('shelf.groupByDirectory')).toBe(true);
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/')).not.toBeNull();
    expect(row('shelf:s1:src/').textContent).toBe('src2 files');
    await userEvent.dblClick(row('shelf:s1:src/'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    // Its diff goes through all the list's files.
    await userEvent.dblClick(row('shelf:s1:src/a.ts'));
    expect(opened.at(-1)?.id).toBe('diff@b1..c1:src/a.ts');
    expect(chains.at(-1)).toEqual(['src/a.ts', 'src/c.ts', 'top.ts']);
    await userEvent.click(row('shelf:s1:src/'));
    commands.execute('shelf.showDiff', FROM_SHELF);
    expect(chains.at(-1)).toEqual(['src/a.ts', 'src/c.ts']);
    // A file selected with its folder counts once.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s1:src/a.ts'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.unshelveSilently', FROM_SHELF);
    await expect
      .poll(() => host.params('git.unshelve'))
      .toEqual([{ path: wt, id: 's1', files: ['src/a.ts', 'old.ts', 'src/c.ts'] }]);
    commands.execute('shelf.groupByDirectory', FROM_SHELF);
    await expect.poll(() => row('shelf:s1:src/')).toBeNull();
  });

  it('starts with the View Options off where what’s kept can’t be read', () => {
    localStorage.setItem('cerebro.shelf.view', '{');
    expect(readShelfOptions()).toEqual({ byDirectory: false, showDeleted: false, keep: false });
    localStorage.removeItem('cerebro.shelf.view');
    expect(readShelfOptions()).toEqual({ byDirectory: false, showDeleted: false, keep: false });
  });

  it('renames a list in its row, as IntelliJ’s: Enter keeps it; Escape or leaving doesn’t', async () => {
    await showTab('Shelf');
    expect(menus.entries('shelf/item').slice(-2)).toEqual([
      { command: 'shelf.rename' },
      { command: 'shelf.delete' },
    ]);
    await userEvent.click(row('shelf:s1'));
    const field = () => document.querySelector<HTMLInputElement>('.playground-shelf__rename');
    commands.execute('shelf.rename', FROM_SHELF);
    await expect.poll(() => document.activeElement).toBe(field());
    expect(field()?.value).toBe('Half done');
    expect(field()?.selectionStart).toBe('Half done'.length);
    // Its keys aren't the tree's.
    await userEvent.keyboard(' now{ArrowUp}{Enter}');
    await expect
      .poll(() => host.params('git.renameShelf'))
      .toEqual([{ path: wt, id: 's1', message: 'Half done now' }]);
    expect(field()).toBeNull();
    expect(document.activeElement?.getAttribute('role')).toBe('tree');
    // Escape: the name kept.
    commands.execute('shelf.rename', FROM_SHELF);
    await expect.poll(() => document.activeElement).toBe(field());
    await userEvent.keyboard('x{Escape}');
    expect(field()).toBeNull();
    expect(row('shelf:s1').textContent).toContain('Half done');
    // Leaving it: kept too.
    commands.execute('shelf.rename', FROM_SHELF);
    await expect.poll(() => document.activeElement).toBe(field());
    (field() as HTMLInputElement).blur();
    expect(field()).toBeNull();
    expect(host.params('git.renameShelf')).toHaveLength(1);
  });

  it('unshelves or deletes every list selected, in turn, as IntelliJ’s; a patch wants one', async () => {
    git.shelves = [SHELF, { ...SHELF, id: 's2', message: 'Other' }];
    await showTab('Shelf');
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s2'));
    await userEvent.keyboard('{/Control}');
    expect(commands.isEnabled('shelf.createPatch', FROM_SHELF)).toBe(false);
    expect(commands.isEnabled('shelf.rename', FROM_SHELF)).toBe(false);
    commands.execute('shelf.unshelve', FROM_SHELF);
    const [half, other] = [SHELF.message, 'Other'].map((m) => `The changes shelved as “${m}”:`);
    const all = ['✓ src/a.ts', '✓ src/b.ts'];
    expect(await unshelving()).toEqual([half, ...all, other, ...all]);
    await press('Unshelve');
    await expect
      .poll(() => host.params('git.unshelve'))
      .toEqual([
        { path: wt, id: 's1' },
        { path: wt, id: 's2' },
      ]);
    // A file of one and another whole.
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/a.ts')).not.toBeNull();
    await userEvent.click(row('shelf:s1:src/a.ts'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s2'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.unshelve', FROM_SHELF);
    expect(await unshelving()).toEqual([half, '✓ src/a.ts', 'src/b.ts', other, ...all]);
    await press('Unshelve');
    await expect.poll(() => host.params('git.unshelve')).toHaveLength(4);
    expect(host.params('git.unshelve').slice(2)).toEqual([
      { path: wt, id: 's1', files: ['src/a.ts'] },
      { path: wt, id: 's2' },
    ]);
    // A file of each: each list's own.
    await userEvent.dblClick(row('shelf:s2'));
    await expect.poll(() => row('shelf:s2:src/a.ts')).not.toBeNull();
    await userEvent.click(row('shelf:s1:src/a.ts'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s2:src/a.ts'));
    await userEvent.keyboard('{/Control}');
    commands.execute('shelf.unshelveSilently', FROM_SHELF);
    await expect.poll(() => host.params('git.unshelve')).toHaveLength(6);
    expect(host.params('git.unshelve').slice(4)).toEqual([
      { path: wt, id: 's1', files: ['src/a.ts'] },
      { path: wt, id: 's2', files: ['src/a.ts'] },
    ]);
    await userEvent.click(row('shelf:s1'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('shelf:s2'));
    await userEvent.keyboard('{/Control}');
    // The first failing: said so, the rest left.
    git.failing = 'git.deleteShelf';
    commands.execute('shelf.delete', FROM_SHELF);
    expect(await dialogText()).toBe('git.deleteShelf failed');
    expect(host.params('git.deleteShelf')).toEqual([{ path: wt, id: 's1' }]);
    await closeAll();
    git.failing = undefined;
    commands.execute('shelf.delete', FROM_SHELF);
    await expect
      .poll(() => notifications.all.get(0)?.content)
      .toContain('The changes of 2 shelved lists can be put back');
  });

  it('is shown by Show Shelf, while there is one', async () => {
    mount();
    await expect.poll(tabs).toHaveLength(3);
    const before = shown;
    commands.execute('vcs.showShelf');
    expect(shown).toBe(before + 1);
    await expect.poll(rows).toEqual(['Half done']);
    git.shelves = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => commands.isEnabled('vcs.showShelf')).toBe(false);
  });

  it('is shown by Show Stash, while there is one', async () => {
    mount();
    await expect.poll(tabs).toHaveLength(3);
    const before = shown;
    commands.execute('vcs.showStash');
    expect(shown).toBe(before + 1);
    await expect.poll(rows).toEqual(['WIP on main', 'Older']);
    git.stashes = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => commands.isEnabled('vcs.showStash')).toBe(false);
  });
});

describe('the Stash tab', () => {
  it('has Apply and Pop under the stashes, as IntelliJ’s: Ctrl+Enter applies', async () => {
    await showTab('Stash');
    const [apply, pop] = [
      ...document.querySelectorAll<HTMLButtonElement>('.playground-shelf__buttons button'),
    ] as [HTMLButtonElement, HTMLButtonElement];
    expect([apply.textContent, pop.textContent]).toEqual(['Apply', 'Pop']);
    expect([apply.disabled, pop.disabled]).toEqual([true, true]);
    await userEvent.click(row('stash:h1'));
    await expect.poll(() => apply.disabled).toBe(false);
    await userEvent.click(pop);
    await expect
      .poll(() => host.params('git.unstash'))
      .toEqual([{ path: wt, ref: 'stash@{1}', pop: true, reinstateIndex: false }]);
    await userEvent.click(apply);
    await expect.poll(() => host.params('git.unstash')).toHaveLength(2);
    expect(host.params('git.unstash')[1]).toMatchObject({ ref: 'stash@{1}', pop: false });
    await userEvent.click(row('stash:h1'));
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect.poll(() => host.params('git.unstash')).toHaveLength(3);
    expect(host.params('git.unstash')[2]).toMatchObject({ pop: false });
    // Enter alone, or nothing to apply: not.
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('stash:h0'));
    await userEvent.keyboard('{Enter}{/Control}');
    expect(host.params('git.unstash')).toHaveLength(3);
  });

  it('resolves the conflicts of a stash put back, saying it’s kept', async () => {
    await showTab('Stash');
    await userEvent.click(row('stash:h1'));
    const title = () => notifications.all.get(0)?.title;
    const pop = async (command: string, press_: string) => {
      git.conflicted = ['src/a.ts'];
      const read = reads('git.stashes');
      commands.execute(command, FROM_STASH);
      expect((await dialog()).textContent).toContain(
        'The changes stashed as “Older” conflict with the files:',
      );
      await press(press_);
      await expect.poll(() => reads('git.stashes')).toBe(read + 1);
    };
    await pop('stash.apply', 'Close');
    expect(title()).toBe('Unstashed with conflicts');
    // Applied, it's kept as asked: nothing to say. Popped, it's kept as git does.
    const before = notifications.all.length;
    await pop('stash.apply', 'Accept Yours');
    expect(notifications.all.length).toBe(before);
    await pop('stash.pop', 'Accept Yours');
    expect(notifications.all.get(0)).toMatchObject({
      title: 'Unstashed',
      content: 'It had conflicts, so “Older” is still in the stash.',
    });
  });

  it('applies by Cmd+Enter on macOS too', async () => {
    await showTab('Stash', { commands, menus, keymap: new Keymap('mac') });
    await userEvent.click(row('stash:h1'));
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect
      .poll(() => host.params('git.unstash'))
      .toEqual([{ path: wt, ref: 'stash@{1}', pop: false, reinstateIndex: false }]);
  });

  it('pops, applies and drops the stash chosen', async () => {
    await showTab('Stash');
    await userEvent.click(row('stash:h1'), { button: 'right' });
    expect(await menuItems()).toEqual(['Show Diff', 'Pop', 'Apply', 'Drop', 'Clear']);
    await closeAll();
    await userEvent.click(row('stash:h1'));
    commands.execute('stash.pop');
    await expect
      .poll(() => host.params('git.unstash'))
      .toEqual([{ path: wt, ref: 'stash@{1}', pop: true, reinstateIndex: false }]);
    commands.execute('stash.apply', FROM_STASH);
    await expect.poll(() => host.params('git.unstash')).toHaveLength(2);
    expect(host.params('git.unstash')[1]).toMatchObject({ pop: false });
    commands.execute('stash.drop', FROM_STASH);
    expect(await dialogText()).toBe('Remove stash@{1}, “Older”?');
    await press('Cancel');
    commands.execute('stash.drop', FROM_STASH);
    await press('Drop');
    await expect.poll(() => host.params('git.dropStash')).toEqual([{ path: wt, ref: 'stash@{1}' }]);
    // A stash's files open their diff too.
    await userEvent.dblClick(row('stash:h0'));
    await expect.poll(() => row('stash:h0:b.ts')).not.toBeNull();
    await userEvent.dblClick(row('stash:h0:b.ts'));
    expect(opened.map((t) => t.id)).toEqual(['diff@p0..h0:b.ts']);
    expect(chains).toEqual([['b.ts']]);
    // Then what was staged, and its untracked files, as IntelliJ's; a part with none isn't there.
    expect(
      [...document.querySelectorAll('[data-key^="stash:h0:"]')].map((r) => r.textContent),
    ).toEqual(['b.ts', 'Index on main', 'Untracked files on main']);
    await userEvent.dblClick(row('stash:h0:u0'));
    await expect.poll(() => row('stash:h0:u0:new.ts')).not.toBeNull();
    await userEvent.dblClick(row('stash:h0:u0:new.ts'));
    expect(opened.at(-1)?.id).toBe('diff@e0..u0:new.ts');
    // Its rows act on the stash.
    await userEvent.click(row('stash:h0:u0'));
    commands.execute('stash.apply', FROM_STASH);
    await expect.poll(() => host.params('git.unstash')).toHaveLength(3);
    expect(host.params('git.unstash')[2]).toMatchObject({ ref: 'stash@{0}' });
    await userEvent.dblClick(row('stash:h1'));
    await expect.poll(() => row('stash:h1:i1')).toBeNull();
    // The shelf's commands aren't the stash's.
    expect(commands.isEnabled('shelf.unshelve', FROM_STASH)).toBe(false);
    // Two stashes: none of a stash's actions, as IntelliJ's `GitSingleStashAction`.
    await userEvent.click(row('stash:h0'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('stash:h1'));
    await userEvent.keyboard('{/Control}');
    expect(
      ['stash.pop', 'stash.apply', 'stash.drop'].map((id) => commands.isEnabled(id, FROM_STASH)),
    ).toEqual([false, false, false]);
  });

  it('clears every stash, once agreed', async () => {
    await showTab('Stash');
    commands.execute('stash.clear', FROM_STASH);
    expect(await dialogText()).toBe('Remove all stashes? They can’t be brought back.');
    await press('Cancel');
    commands.execute('stash.clear', FROM_STASH);
    await press('Clear');
    await expect.poll(() => host.params('git.clearStashes')).toEqual([{ path: wt }]);
    git.stashes = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => commands.isEnabled('stash.clear', FROM_STASH)).toBe(false);
  });
});

describe('the Git menu’s Uncommitted Changes', () => {
  it('shelves the files checked, with a comment, which it needs', async () => {
    git.changes = [
      { path: 'a.ts', status: 'modified' },
      { path: 'n.ts', status: 'untracked' },
    ];
    mount();
    await expect.poll(() => commands.isEnabled('vcs.shelve')).toBe(true);
    // The Comment field has the focus as the dialog opens, before its files' boxes: keys typed at
    // once go in it (measured: they went to a box when it took the focus a frame later, in #353's
    // CI on macOS).
    let focusedAtOpen: string | undefined;
    const opening = new MutationObserver(() => {
      if (!document.querySelector('.cerebro-dialog')) return;
      focusedAtOpen = document.activeElement?.className;
      opening.disconnect();
    });
    opening.observe(document.body, { childList: true, subtree: true });
    commands.execute('vcs.shelve');
    const box = await dialog();
    expect(focusedAtOpen).toBe('playground-shelf__message-field');
    const checks = [...box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    // What goes in starts checked: the tracked files.
    expect(checks.map((c) => c.checked)).toEqual([true, false]);
    const shelveButton = [...box.querySelectorAll('.cerebro-dialog__button')].find(
      (b) => b.textContent === 'Shelve Changes',
    ) as HTMLButtonElement;
    expect(shelveButton.disabled).toBe(true);
    await expect
      .poll(() => document.activeElement?.className)
      .toBe('playground-shelf__message-field');
    await userEvent.keyboard('Later');
    await userEvent.click(checks[1] as HTMLInputElement);
    await userEvent.click(checks[0] as HTMLInputElement);
    await press('Shelve Changes');
    await expect
      .poll(() => host.params('git.shelve'))
      .toEqual([{ path: wt, files: ['n.ts'], message: 'Later' }]);
    // Cancelled, nothing's shelved.
    commands.execute('vcs.shelve');
    await press('Cancel');
    expect(host.params('git.shelve')).toHaveLength(1);
  });

  it('stashes, with a message and the options chosen', async () => {
    mount();
    await expect.poll(() => commands.isEnabled('vcs.stash')).toBe(true);
    commands.execute('vcs.stash');
    const box = await dialog();
    await expect
      .poll(() => document.activeElement?.className)
      .toBe('playground-shelf__message-field');
    await userEvent.keyboard('Aside');
    const [keepIndex, untracked] = [
      ...box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ] as [HTMLInputElement, HTMLInputElement];
    await userEvent.click(keepIndex);
    await userEvent.click(untracked);
    await userEvent.click(untracked);
    await press('Create Stash');
    await expect
      .poll(() => host.params('git.stash'))
      .toEqual([{ path: wt, message: 'Aside', keepIndex: true, includeUntracked: false }]);
    commands.execute('vcs.stash');
    await press('Cancel');
    expect(host.params('git.stash')).toHaveLength(1);
    // Failing, it says why.
    git.failing = 'git.stash';
    commands.execute('vcs.stash');
    await press('Create Stash');
    expect(await dialogText()).toBe('git.stash failed');
  });

  it('unstashes the stash chosen, applied or popped, its index reinstated if asked', async () => {
    mount();
    await expect.poll(() => commands.isEnabled('vcs.unstash')).toBe(true);
    commands.execute('vcs.unstash');
    const box = await dialog();
    const radios = [...box.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.checked)).toEqual([true, false]);
    await userEvent.click(radios[1] as HTMLInputElement);
    const [pop, reinstate] = checkboxes(box);
    // OK says what it does, as IntelliJ's.
    expect(ok(box).textContent).toBe('Apply Stash');
    await userEvent.click(pop as HTMLInputElement);
    await userEvent.click(reinstate as HTMLInputElement);
    await press('Pop Stash');
    await expect
      .poll(() => host.params('git.unstash'))
      .toEqual([{ path: wt, ref: 'stash@{1}', pop: true, reinstateIndex: true }]);
    commands.execute('vcs.unstash');
    await press('Apply Stash');
    await expect.poll(() => host.params('git.unstash')).toHaveLength(2);
    expect(host.params('git.unstash')[1]).toEqual({
      path: wt,
      ref: 'stash@{0}',
      pop: false,
      reinstateIndex: false,
    });
    commands.execute('vcs.unstash');
    await press('Cancel');
    expect(host.params('git.unstash')).toHaveLength(2);
  });

  it('unstashes as a new branch, as IntelliJ’s: popped, its index reinstated; a name git takes', async () => {
    mount();
    await expect.poll(() => commands.isEnabled('vcs.unstash')).toBe(true);
    commands.execute('vcs.unstash');
    const box = await dialog();
    const name = box.querySelector<HTMLInputElement>('input[type="text"]') as HTMLInputElement;
    expect(name.title).toBe(
      'If non-empty name is entered, the stash is checked out as a new branch',
    );
    await userEvent.type(name, 'main');
    await expect.poll(() => ok(box).textContent).toBe('Branch');
    expect(box.querySelector('[role="alert"]')?.textContent).toBe(
      'Branch name main already exists',
    );
    expect(ok(box).disabled).toBe(true);
    expect(checkboxes(box).map((c) => [c.checked, c.disabled])).toEqual([
      [true, true],
      [true, true],
    ]);
    await userEvent.clear(name);
    await userEvent.type(name, 'origin/main');
    expect(box.querySelector('[role="alert"]')?.textContent).toBe(
      'Branch name origin/main conflicts with remote branch with the same name',
    );
    // Cleared: back as they were.
    await userEvent.clear(name);
    expect(ok(box).textContent).toBe('Apply Stash');
    expect(checkboxes(box).map((c) => [c.checked, c.disabled])).toEqual([
      [false, false],
      [false, false],
    ]);
    await userEvent.type(name, 'aside');
    await press('Branch');
    await expect
      .poll(() => host.params('git.unstash'))
      .toEqual([
        { path: wt, ref: 'stash@{0}', pop: false, reinstateIndex: false, branch: 'aside' },
      ]);
    // The branches unread: not checked against them.
    git.failing = 'git.branches';
    commands.execute('vcs.unstash');
    const again = await dialog();
    await userEvent.type(again.querySelector('input[type="text"]') as HTMLInputElement, 'main');
    expect(ok(again).disabled).toBe(false);
    await press('Cancel');
  });

  it('drops or clears from the Unstash dialog, as IntelliJ’s, then reads the stashes again', async () => {
    mount();
    await expect.poll(() => commands.isEnabled('vcs.unstash')).toBe(true);
    commands.execute('vcs.unstash');
    const box = await dialog();
    await userEvent.click(
      box.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1] as HTMLInputElement,
    );
    // Not agreed: nothing.
    await userEvent.click(button(box, 'Drop'));
    await expect.poll(topText).toBe('Remove stash@{1}, “Older”?');
    await userEvent.click(button(top(), 'Cancel'));
    expect(host.params('git.dropStash')).toEqual([]);
    git.stashes = [STASHES[0] as Stash];
    await userEvent.click(button(box, 'Drop'));
    await expect.poll(topText).toBe('Remove stash@{1}, “Older”?');
    await userEvent.click(button(top(), 'Drop'));
    await expect.poll(() => host.params('git.dropStash')).toEqual([{ path: wt, ref: 'stash@{1}' }]);
    // Read again, the first selected.
    await expect.poll(() => box.querySelectorAll('input[type="radio"]').length).toBe(1);
    expect(box.querySelector<HTMLInputElement>('input[type="radio"]')?.checked).toBe(true);
    await userEvent.click(button(box, 'Clear'));
    await userEvent.click(button(top(), 'Cancel'));
    expect(host.params('git.clearStashes')).toEqual([]);
    git.stashes = [];
    await userEvent.click(button(box, 'Clear'));
    await expect.poll(topText).toBe('Remove all stashes? They can’t be brought back.');
    await userEvent.click(button(top(), 'Clear'));
    await expect.poll(() => host.params('git.clearStashes')).toHaveLength(1);
    await expect.poll(() => box.textContent).toContain('No stashes');
    expect(
      ['View', 'Drop', 'Clear']
        .map((label) => button(box, label))
        .concat(ok(box))
        .map((b) => b.disabled),
    ).toEqual([true, true, true, true]);
    await press('Cancel');
  });

  it('shows what the stash chosen changes from the Unstash dialog, each file’s diff over it', async () => {
    mount();
    await expect.poll(() => commands.isEnabled('vcs.unstash')).toBe(true);
    commands.execute('vcs.unstash');
    const box = await dialog();
    await userEvent.click(button(box, 'View'));
    await expect.poll(() => top().textContent).toContain('stash@{0}');
    expect(rows()).toEqual([
      'WIP on main',
      'b.ts',
      'Index on main',
      'b.ts',
      'Untracked files on main',
      'new.ts',
    ]);
    await userEvent.dblClick([...top().querySelectorAll('.cerebro-tree-row')].at(-1) as Element);
    expect(over).toEqual([[expect.objectContaining({ title: 'new.ts' }), ['new.ts']]]);
    expect(opened).toEqual([]);
    await userEvent.click(button(top(), 'Close'));
    // The Unstash dialog's still there, to go on with.
    await press('Apply Stash');
    await expect.poll(() => host.params('git.unstash')).toHaveLength(1);
  });

  it('says when there are no stashes to unstash, or they can’t be read', async () => {
    git.stashes = [];
    mount();
    await expect.poll(() => commands.isEnabled('vcs.unstash')).toBe(true);
    commands.execute('vcs.unstash');
    expect(await dialogText()).toContain('No stashes');
    const box = await dialog();
    expect(ok(box).disabled).toBe(true);
    await userEvent.click(checkboxes(box)[0] as HTMLInputElement);
    expect(ok(box).textContent).toBe('Pop Stash');
    expect(ok(box).disabled).toBe(true);
    await press('Cancel');
    expect(host.params('git.unstash')).toEqual([]);
    git.failing = 'git.stashes';
    commands.execute('vcs.unstash');
    expect(await dialogText()).toBe('git.stashes failed');
    expect((await dialog()).textContent).toContain('Couldn’t Read the Stashes');
  });

  it('saves the documents first, as IntelliJ’s: before Shelve, Stash, Unstash… and Unshelve', async () => {
    git.changes = [{ path: 'a.ts', status: 'modified' }];
    await showTab('Shelf');
    const saved = async (method: string, run: () => Promise<void>) => {
      host.asked.length = 0;
      await unsavedEdit(host, `${wt}/a.ts`);
      await run();
      await expect.poll(() => host.params(method)).toHaveLength(1);
      return savedBefore(host, `${wt}/a.ts`, method);
    };
    await expect.poll(() => commands.isEnabled('vcs.shelve')).toBe(true);
    const shelve = async () => {
      commands.execute('vcs.shelve');
      await dialog();
      await expect
        .poll(() => document.activeElement?.className)
        .toBe('playground-shelf__message-field');
      await userEvent.keyboard('Later');
      await press('Shelve Changes');
    };
    expect(await saved('git.shelve', shelve)).toBe(true);
    const stash = async () => {
      commands.execute('vcs.stash');
      await press('Create Stash');
    };
    expect(await saved('git.stash', stash)).toBe(true);
    const unstash = async () => {
      commands.execute('vcs.unstash');
      await press('Apply Stash');
    };
    expect(await saved('git.unstash', unstash)).toBe(true);
    const unshelve = async () => {
      commands.execute('shelf.unshelve', FROM_SHELF);
      await press('Unshelve');
    };
    await userEvent.click(row('shelf:s1'));
    expect(await saved('git.unshelve', unshelve)).toBe(true);
    // The stash list's Apply doesn't, as IntelliJ's (`GitStashActions`).
    await userEvent.click(tab('Stash'));
    await expect.poll(() => row('stash:h1')).not.toBeNull();
    await userEvent.click(row('stash:h1'));
    const apply = () => {
      commands.execute('stash.apply', FROM_STASH);
      return Promise.resolve();
    };
    expect(await saved('git.unstash', apply)).toBe(false);
    expect(host.params('fs.write')).toEqual([]);
  });

  it('is in the Git menu, after Commit…', () => {
    expect(menus.entries('main/git')).toEqual([
      { command: 'changes.commit' },
      { separator: true },
      { submenu: 'main/git/uncommitted', label: '&Uncommitted Changes' },
    ]);
  });
});

it('binds no shortcuts without a keymap', () => {
  const alone = new CommandRegistry();
  setupShelf(
    { commands: alone, menus: new MenuRegistry() },
    { open: () => undefined, openOver: () => undefined, show: () => undefined },
  );
  expect(alone.isEnabled('vcs.stash')).toBe(true);
});
