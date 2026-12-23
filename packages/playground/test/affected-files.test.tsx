import '@cerebro-ide/theme/themes.css';
import '../src/playground.css';
import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { Tab } from '@cerebro-ide/layout';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupAffectedFiles } from '../src/affected-files.js';
import type { Change } from '../src/changes.js';
import { HISTORY_MENU } from '../src/file-history.js';
import type { FileTarget, LogCommit } from '../src/git-log.js';
import { SELECTION_HISTORY_MENU } from '../src/selection-history.js';
import { closeAll, dialog, FakeHost, menuItem, menuItems } from './fakes.js';

const services: MenuServices = { commands: new CommandRegistry(), menus: new MenuRegistry() };
const opened: { tab: Tab; chain: readonly string[] | undefined }[] = [];
const CHANGES: Change[] = [
  { path: 'src/a.ts', status: 'modified' },
  { path: 'src/b.ts', status: 'added' },
];
const host = new FakeHost({ 'git.changes': () => CHANGES });
const commit: LogCommit = {
  hash: '1234567890abcdef',
  parents: ['p1'],
  author: 'Ada',
  email: 'ada@example.com',
  time: 0,
  subject: 'Two files',
  body: 'Both of them.',
  refs: [],
};

beforeAll(() => {
  setupAffectedFiles(services, (tab, chain) => {
    opened.push({ tab, chain });
  });
});

afterEach(async () => {
  await closeAll();
  opened.length = 0;
  host.asked.length = 0;
});

/** Chooses the item in a menu, for `context`. */
async function choose(menu: string, context: object) {
  openContextMenu(services, menu, new MouseEvent('contextmenu', { clientX: 5, clientY: 5 }), {
    commit,
    worktree: '/r',
    host,
    ...context,
  });
  expect(await menuItems()).toEqual(['Show All Affected Files']);
  await userEvent.click(menuItem('Show All Affected Files'));
  return dialog();
}
const rows = () => [
  ...document.querySelectorAll<HTMLElement>('.playground-affected .cerebro-tree-row'),
];
const selected = () =>
  document.querySelector('.playground-affected .cerebro-tree-row--selected')?.textContent;

describe('Show All Affected Files', () => {
  it('lists every file a commit changed from a file’s history, that file selected, each opening its diff', async () => {
    const files = { selected: () => CHANGES[1] } as Partial<FileTarget>;
    const box = await choose(HISTORY_MENU, { files });
    expect(box.textContent).toContain('Paths Affected in Revision 12345678');
    expect(box.textContent).toContain('Both of them.');
    await expect.poll(() => rows().length).toBe(3);
    expect(host.params('git.changes')).toEqual([{ path: '/r', from: 'p1', to: commit.hash }]);
    await expect.poll(selected).toContain('b.ts');
    await userEvent.dblClick(rows().find((r) => r.textContent.includes('a.ts')) as HTMLElement);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.tab.id).toContain('src/a.ts');
    expect(opened[0]?.chain).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('is in a selection’s history’s menu too, off without a commit', async () => {
    await choose(SELECTION_HISTORY_MENU, { path: 'src/a.ts' });
    await expect.poll(selected).toContain('a.ts');
    expect(services.commands.isEnabled('log.history.showAllAffected')).toBe(false);
  });

  it('shows a merge’s, against its parents', async () => {
    await choose(HISTORY_MENU, { commit: { ...commit, parents: ['p1', 'p2'] } });
    await expect.poll(() => host.params('git.changes').length).toBeGreaterThan(0);
    expect(host.params('git.changes')[0]).toMatchObject({ merged: ['p2'] });
  });
});
