import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { diffTab } from '../src/tab-ids.js';
import {
  DiffWithWorkingTree,
  setupDiffWithWorkingTree,
  shortened,
  showDiffWithWorkingTree,
  showFolderDiffWithRef,
  showFoldersDiff,
} from '../src/diff-with-working-tree.js';
import { foldersRange } from '../src/diff-viewer.js';
import { setupLog } from '../src/git-log.js';
import { documentFor } from '../src/documents.js';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { useProjects } from '../src/environments.js';
import { closeAll, dialog, FakeHost, press, project } from './fakes.js';

/** The files each ref differs in from the working tree, as `git.changes` is asked for them. */
const differing: Record<string, unknown> = {
  feature: [
    { path: 'a.ts', status: 'modified' },
    { path: 'b.ts', status: 'added' },
    { path: 'c.ts', status: 'deleted' },
    { path: 'd.ts', status: 'renamed', from: 'old.ts' },
  ],
  same: [],
  gone: new Error("fatal: bad revision 'gone'"),
};
/** The working tree's own changes, as `git.changes` gives them without `from`. */
let local: { path: string; status: string }[] = [];
let getting: Error | undefined;
const host = new FakeHost({
  'git.changes': ({ from }: { from?: string }) => {
    if (from === undefined) return local;
    const answer = differing[from];
    if (answer instanceof Error) throw answer;
    return answer;
  },
  'git.getFrom': () => {
    if (getting) throw getting;
    return null;
  },
});
const reveal = vi.fn();
const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
setupDiffWithWorkingTree(services, reveal);
setupLog(services, () => undefined);
const opened: [Tab, readonly string[] | undefined][] = [];

let dispose: (() => void) | undefined;
afterEach(async () => {
  await closeAll();
  dispose?.();
  document.body.replaceChildren();
  opened.length = 0;
  host.asked.length = 0;
  local = [];
  getting = undefined;
});

function mount() {
  const box = document.createElement('div');
  box.style.height = '400px';
  document.body.append(box);
  const handle = render(
    () => (
      <DiffWithWorkingTree services={services} open={(tab, chain) => opened.push([tab, chain])} />
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
}

const show = (ref: string) => {
  showDiffWithWorkingTree({ host, worktree: '/r', ref, current: 'main' });
};
const text = (selector: string) => document.querySelector(selector)?.textContent;

describe('Show Diff with Working Tree’s window', () => {
  it('says nothing is compared before anything is', () => {
    mount();
    expect(text('.playground-project__empty')).toBe('Nothing compared');
    // As Find Action lists it then.
    expect(services.commands.get('vcsChanges.get')?.text?.(undefined)).toBe('Get from Branch');
  });

  it('lists the files that differ, in IntelliJ’s words, each opening its diff', async () => {
    mount();
    show('feature');
    expect(reveal).toHaveBeenCalled();
    expect(text('.playground-compare__explanation')).toBe(
      'Difference between current working tree on main and files in feature: Swap Branches',
    );
    await expect
      .poll(() => [...document.querySelectorAll('.cerebro-tree-row')].map((r) => r.textContent))
      .toEqual([
        expect.stringContaining('a.ts'),
        expect.stringContaining('b.ts'),
        expect.stringContaining('c.ts'),
        expect.stringContaining('d.ts'),
      ]);
    expect(host.params('git.changes').at(-1)).toEqual({ path: '/r', from: 'feature' });
    await userEvent.dblClick(document.querySelector('.cerebro-tree-row') as HTMLElement);
    expect(opened).toEqual([
      [diffTab('a.ts', { from: 'feature' }), ['a.ts', 'b.ts', 'c.ts', 'd.ts']],
    ]);
    // Against the working tree: no commit to show the file's history up to, or revert.
    for (const label of ['History Up to Here', 'Revert Selected Changes']) {
      expect(
        (document.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
  });

  it('says when none differ, or why they can’t be read; each comparison in place of the last', async () => {
    mount();
    show('same');
    await expect
      .poll(() => text('.playground-working-tree-diff .playground-project__empty'))
      .toBe('No differences');
    show('gone');
    await expect
      .poll(() => text('.playground-working-tree-diff .playground-project__empty'))
      .toBe("fatal: bad revision 'gone'");
    expect(document.querySelectorAll('.playground-working-tree-diff')).toHaveLength(1);
    // The same again: read again.
    const asked = host.params('git.changes').length;
    show('gone');
    await expect.poll(() => host.params('git.changes').length).toBe(asked + 1);
  });

  /** The row of `path`, once the list shows it. */
  const fileRow = async (path: string) => {
    await expect
      .poll(() => document.querySelector(`.cerebro-tree-row[data-key="${path}"]`))
      .not.toBeNull();
    return document.querySelector(`.cerebro-tree-row[data-key="${path}"]`) as HTMLElement;
  };
  const getButton = () =>
    document.querySelector('[aria-label="Get from Branch"]') as HTMLButtonElement;
  const asked = () => host.params('git.getFrom');

  it('gets the selected file as the branch has it, from the toolbar or its menu, as IntelliJ’s', async () => {
    mount();
    show('feature');
    const reads = () => host.params('git.changes').filter((p) => (p as { from?: string }).from);
    await userEvent.click(await fileRow('a.ts'));
    const before = reads().length;
    await userEvent.click(getButton());
    await expect
      .poll(asked)
      .toEqual([{ path: '/r', ref: 'feature', checkout: ['a.ts'], remove: [] }]);
    // Read again after.
    await expect.poll(() => reads().length).toBe(before + 1);
    // Not in the branch: removed. Deleted here: back. Renamed: the branch's name back.
    for (const path of ['b.ts', 'c.ts', 'd.ts']) {
      await userEvent.click(await fileRow(path), { button: 'right' });
      await userEvent.click(document.querySelector('.cerebro-menu-item__label') as HTMLElement);
      await expect.poll(() => asked().length).toBe(['b.ts', 'c.ts', 'd.ts'].indexOf(path) + 2);
    }
    expect(asked().slice(1)).toEqual([
      { path: '/r', ref: 'feature', checkout: [], remove: ['b.ts'] },
      { path: '/r', ref: 'feature', checkout: ['c.ts'], remove: [] },
      { path: '/r', ref: 'feature', checkout: ['old.ts'], remove: ['d.ts'] },
    ]);
  });

  it('swaps its sides from its link, as IntelliJ’s, and keeps them so', async () => {
    const swap = () =>
      userEvent.click(document.querySelector('.playground-link') as HTMLButtonElement);
    const words = () => text('.playground-compare__explanation');
    mount();
    show('feature');
    // As the host gives them swapped.
    const straight = differing.feature;
    differing.feature = [
      { path: 'b.ts', status: 'deleted' },
      { path: 'c.ts', status: 'added' },
    ];
    await swap();
    expect(words()).toBe(
      'Difference between files in feature and current working tree on main: Swap Branches',
    );
    expect(localStorage.getItem('cerebro.compare.swapped')).toBe('true');
    expect(host.params('git.changes').at(-1)).toEqual({
      path: '/r',
      from: 'feature',
      swapped: true,
    });
    // Each file's diff swapped too.
    await userEvent.dblClick(await fileRow('c.ts'));
    expect(opened.at(-1)?.[0]).toEqual(diffTab('c.ts', { from: 'feature', swapped: true }));
    // Get still makes a file as the branch has it; Edit Source opens those here.
    const source = () => services.commands.get('log.files.editSource')?.enabled?.(undefined);
    expect(source()).toBe(false);
    await userEvent.click(getButton());
    await expect
      .poll(asked)
      .toEqual([{ path: '/r', ref: 'feature', checkout: ['c.ts'], remove: [] }]);
    await userEvent.click(await fileRow('b.ts'));
    expect(source()).toBe(true);
    await userEvent.click(getButton());
    await expect
      .poll(() => asked().at(-1))
      .toEqual({ path: '/r', ref: 'feature', checkout: [], remove: ['b.ts'] });
    // Back again, where it can't be kept too.
    const kept = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await swap();
    kept.mockRestore();
    expect(words()).toContain('Difference between current working tree on main and files in');
    expect(host.params('git.changes').at(-1)).toEqual({ path: '/r', from: 'feature' });
    differing.feature = straight;
    localStorage.removeItem('cerebro.compare.swapped');
  });

  it('reads whether they were swapped as it starts, and not where nothing’s kept', () => {
    mount();
    show('same');
    /** What the window says, set up as a new session does. */
    const words = () => {
      setupDiffWithWorkingTree(
        { commands: new CommandRegistry(), menus: new MenuRegistry() },
        reveal,
      );
      return text('.playground-compare__explanation');
    };
    localStorage.setItem('cerebro.compare.swapped', 'true');
    expect(words()).toContain('files in same and current working tree on main');
    localStorage.removeItem('cerebro.compare.swapped');
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(words()).toContain('current working tree on main and files in same');
    read.mockRestore();
  });

  it('has no menu on a folder’s row, only on a file’s', async () => {
    differing.inFolders = [{ path: 'src/a.ts', status: 'modified' }];
    mount();
    show('inFolders');
    await userEvent.click(await fileRow('folder:src/'), { button: 'right' });
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    expect(asked()).toEqual([]);
  });

  it('is off with no file selected', async () => {
    mount();
    show('feature');
    await fileRow('a.ts');
    expect(getButton().disabled).toBe(true);
    await services.commands.get('vcsChanges.get')?.run(undefined);
    expect(asked()).toEqual([]);
  });

  it('asks first when the file has local changes, which would be lost', async () => {
    local = [{ path: 'a.ts', status: 'modified' }];
    mount();
    show('feature');
    await userEvent.click(await fileRow('a.ts'));
    await userEvent.click(getButton());
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      "Get from Branch 'feature'",
    );
    expect(box.querySelector('p')?.textContent).toBe('File a.ts has been locally modified.');
    await press('Cancel');
    expect(asked()).toEqual([]);
    await userEvent.click(getButton());
    await dialog();
    await press('Overwrite Modified File');
    await expect.poll(() => asked().length).toBe(1);
  });

  it('asks over an edit not saved yet too, as IntelliJ’s, and saves it only once it may go', async () => {
    const doc = (await documentFor('/r/a.ts')) as EditorDocument;
    doc.edit([{ from: 0, to: 0, insert: 'x' }]);
    mount();
    show('feature');
    await userEvent.click(await fileRow('a.ts'));
    await userEvent.click(getButton());
    const box = await dialog();
    expect(box.querySelector('p')?.textContent).toBe('File a.ts has been locally modified.');
    await press('Cancel');
    expect(asked()).toEqual([]);
    expect(doc.modified.peek()).toBe(true);
    doc.edit([{ from: 0, to: 1, insert: '' }]);
  });

  it('says why it couldn’t, in IntelliJ’s error dialog', async () => {
    getting = new Error('fatal: could not write a.ts');
    mount();
    show('feature');
    await userEvent.click(await fileRow('a.ts'));
    await userEvent.click(getButton());
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Cannot Copy Changes');
    expect(box.querySelector('p')?.textContent).toBe('fatal: could not write a.ts');
    await press('OK');
  });
});

describe('a commit’s Compare with Local', () => {
  const hash = 'c0ffee0123456789';
  // Its Get reads the worktree's state again, from its project's host.
  beforeAll(() => {
    useProjects([project('/r', host)]);
    host.answers['git.shelves'] = () => [];
    host.answers['git.stashes'] = () => [];
    host.answers['git.state'] = () => ({ conflicts: false });
  });
  const row = async (path: string) => {
    await expect
      .poll(() => document.querySelector(`.cerebro-tree-row[data-key="${path}"]`))
      .not.toBeNull();
    return document.querySelector(`.cerebro-tree-row[data-key="${path}"]`) as HTMLElement;
  };

  it('is in the Log’s commit menu, and shows what differs in the window, in IntelliJ’s words', async () => {
    expect(services.menus.entries('log/commit')).toContainEqual({
      command: 'log.compareWithLocal',
    });
    differing[hash] = differing.feature;
    mount();
    services.commands.execute('log.compareWithLocal', {
      host,
      worktree: '/r',
      commit: { hash },
      commits: [{ hash }],
    });
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Changes Between c0ffee01 and local version');
    expect(reveal).toHaveBeenCalled();
    await row('a.ts');
    expect(host.params('git.changes').at(-1)).toEqual({ path: '/r', from: hash });
  });

  it('gets a file as the commit has it, from where it was if renamed since', async () => {
    host.answers['git.getVersion'] = () => null;
    differing[hash] = differing.feature;
    mount();
    services.commands.execute('log.compareWithLocal', {
      host,
      worktree: '/r',
      commit: { hash },
      commits: [{ hash }],
    });
    const get = () => document.querySelector('[aria-label="Get"]') as HTMLButtonElement;
    /** How often the window has read what differs from the commit. */
    const reads = () =>
      host.params('git.changes').filter((p) => (p as { from?: string }).from === hash).length;
    for (const path of ['d.ts', 'b.ts']) {
      await userEvent.click(await row(path));
      const before = reads();
      await userEvent.click(get());
      // Read again after each.
      await expect.poll(reads).toBeGreaterThan(before);
    }
    // Added since: not in the commit, so the host deletes it.
    expect(host.params('git.getVersion')).toEqual([
      { path: '/r', hash, file: 'd.ts', source: 'old.ts' },
      { path: '/r', hash, file: 'b.ts' },
    ]);
    delete host.answers['git.getVersion'];
  });

  it('keeps to the Log’s affected paths, named after the title, as IntelliJ’s', async () => {
    differing[hash] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/b.ts', status: 'modified' },
      { path: 'lib/c.ts', status: 'modified' },
      { path: 'docs/d.md', status: 'modified' },
    ];
    mount();
    services.commands.execute('log.compareWithLocal', {
      host,
      worktree: '/r',
      commit: { hash },
      commits: [{ hash }],
      affected: ['src/a.ts', 'lib/'],
    });
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Changes Between c0ffee01 and local version in src/a.ts, lib');
    await row('src/a.ts');
    await row('lib/c.ts');
    expect(document.querySelector('.cerebro-tree-row[data-key="src/b.ts"]')).toBeNull();
    expect(document.querySelector('.cerebro-tree-row[data-key="docs/d.md"]')).toBeNull();
  });
});

describe('two commits’ Compare Versions', () => {
  const [upper, lower] = ['beef0123456789ab', 'c0ffee0123456789'];
  const context = (hashes: string[], affected?: string[]) => ({
    host,
    worktree: '/r',
    commit: { hash: hashes[0] },
    commits: hashes.map((hash) => ({ hash })),
    ...(affected ? { affected } : {}),
  });
  const commandsIn = (hashes: string[]) =>
    visibleEntries(services, 'log/commit', context(hashes)).flatMap((entry) =>
      'command' in entry ? [entry.command] : [],
    );

  it('is in the Log’s commit menu with two selected, before Compare with Local, as IntelliJ’s', () => {
    const two = commandsIn([upper, lower]);
    expect(two.indexOf('log.compareVersions')).toBe(two.indexOf('log.compareWithLocal') - 1);
    expect(commandsIn([upper])).not.toContain('log.compareVersions');
    expect(commandsIn([upper, lower, 'abcd1234'])).not.toContain('log.compareVersions');
  });

  it('shows what differs from the lower to the upper, in IntelliJ’s words, without Get or Refresh', async () => {
    differing[lower] = differing.feature;
    mount();
    services.commands.execute('log.compareVersions', context([upper, lower]));
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Changes Between c0ffee01 and beef0123');
    expect(reveal).toHaveBeenCalled();
    await expect
      .poll(() => document.querySelector('.cerebro-tree-row[data-key="a.ts"]'))
      .not.toBeNull();
    expect(host.params('git.changes').at(-1)).toEqual({ path: '/r', from: lower, to: upper });
    expect(document.querySelectorAll('.playground-changes__toolbar button')).toHaveLength(0);
    // Its file's menu has no Get, and Get does nothing.
    await userEvent.click(
      document.querySelector('.cerebro-tree-row[data-key="a.ts"]') as HTMLElement,
    );
    expect(visibleEntries(services, 'vcsChanges/file')).toEqual([]);
    expect(services.commands.isEnabled('vcsChanges.get')).toBe(false);
    services.commands.execute('vcsChanges.get');
    expect(host.params('git.getFrom')).toEqual([]);
  });

  it('keeps to the Log’s affected paths, named after the title', async () => {
    differing[lower] = differing.feature;
    mount();
    services.commands.execute('log.compareVersions', context([upper, lower], ['a.ts', 'lib/']));
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Changes Between c0ffee01 and beef0123 in a.ts, lib');
  });
});

describe('a folder’s Compare with Branch or Tag', () => {
  const ref = 'refs/heads/feature';
  beforeAll(() => {
    useProjects([project('/r', host)]);
    host.answers['git.shelves'] = () => [];
    host.answers['git.stashes'] = () => [];
    host.answers['git.state'] = () => ({ conflicts: false });
  });

  it('shows the folder’s files that differ, in IntelliJ’s words, and gets one as the branch has it', async () => {
    host.answers['git.getVersion'] = () => null;
    differing[ref] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/b.ts', status: 'renamed', from: 'old/b.ts' },
      { path: 'lib/c.ts', status: 'modified' },
    ];
    mount();
    showFolderDiffWithRef(host, '/r', ref, { path: 'src', name: 'src' });
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Difference Between feature and main (Local) Versions in src');
    expect(reveal).toHaveBeenCalled();
    const row = (path: string) =>
      document.querySelector<HTMLElement>(`.cerebro-tree-row[data-key="${path}"]`);
    await expect.poll(() => row('src/b.ts')).not.toBeNull();
    expect(row('lib/c.ts')).toBeNull();
    // Refresh, as a commit's: IntelliJ's same dialog.
    expect(document.querySelector('[aria-label="Refresh"]')).not.toBeNull();
    await userEvent.click(row('src/b.ts') as HTMLElement);
    await userEvent.click(document.querySelector('[aria-label="Get"]') as HTMLElement);
    await expect
      .poll(() => host.params('git.getVersion'))
      .toEqual([{ path: '/r', ref, file: 'src/b.ts', source: 'old/b.ts' }]);
    delete host.answers['git.getVersion'];
    // The worktree's own: all its files.
    showFolderDiffWithRef(host, '/r', ref, { path: '', name: 'r' });
    await expect
      .poll(() => text('.playground-compare__explanation'))
      .toBe('Difference Between feature and main (Local) Versions in r');
    await expect.poll(() => row('lib/c.ts')).not.toBeNull();
  });
});

describe('Refresh', () => {
  const hash = 'c0ffee0123456789';
  const refresh = () =>
    document.querySelector<HTMLButtonElement>('[data-command="vcsChanges.refresh"]');
  const reads = () =>
    host.params('git.changes').filter((p) => (p as { from?: string }).from === hash).length;

  it('reads a commit’s comparison again, first in its toolbar, on IntelliJ’s key', async () => {
    differing[hash] = differing.feature;
    mount();
    services.commands.execute('log.compareWithLocal', {
      host,
      worktree: '/r',
      commit: { hash },
      commits: [{ hash }],
    });
    await expect.poll(refresh).not.toBeNull();
    const button = refresh() as HTMLButtonElement;
    expect(button.parentElement?.firstElementChild).toBe(button);
    expect(button.getAttribute('aria-label')).toBe('Refresh');
    await expect.poll(reads).toBeGreaterThan(0);
    const before = reads();
    await userEvent.click(button);
    await expect.poll(reads).toBe(before + 1);
    // Its key, IntelliJ's Refresh, while the window has the keyboard: not elsewhere, where the
    // Log's Refresh takes it.
    expect(services.keymap?.commandsFor('Ctrl+F5')).toContain('vcsChanges.refresh');
    // The window is drawn again as it's read: its button anew.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(services.commands.isEnabled('vcsChanges.refresh')).toBe(false);
    refresh()?.focus();
    expect(services.commands.isEnabled('vcsChanges.refresh')).toBe(true);
  });

  it('isn’t in a branch’s comparison, which IntelliJ reads once', async () => {
    mount();
    show('feature');
    await expect
      .poll(() => document.querySelector('[aria-label="Get from Branch"]'))
      .not.toBeNull();
    expect(refresh()).toBeNull();
    expect(services.commands.isEnabled('vcsChanges.refresh', { source: 'compare' })).toBe(false);
  });
});

describe('shortened', () => {
  it('cuts a text over 100 characters to 97 and three dots, as IntelliJ’s', () => {
    expect(shortened('a'.repeat(100))).toBe('a'.repeat(100));
    expect(shortened('a'.repeat(101))).toBe(`${'a'.repeat(97)}...`);
  });
});

describe('Compare Directories', () => {
  it('lists what differs, a folder out of the worktree by its whole path', async () => {
    const { from } = foldersRange('/s/a', 'b');
    differing[from] = [{ path: 'b/x.ts', status: 'modified' }];
    mount();
    showFoldersDiff(host, '/r', '/s/a', 'b');
    expect(text('.playground-compare__explanation')).toBe('Difference Between /s/a and b');
    const tree = await vi.waitUntil(() => document.querySelector('[role="tree"]'));
    expect(tree.getAttribute('aria-label')).toBe('Changes Between /s/a and b');
    await userEvent.dblClick(
      await vi.waitUntil(() => document.querySelector('.cerebro-tree-row[data-key="b/x.ts"]')),
    );
    expect(opened).toEqual([[diffTab('b/x.ts', { from }), ['b/x.ts']]]);
  });
});
