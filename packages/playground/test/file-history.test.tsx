import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupApplyChanges } from '../src/apply-changes.js';
import type { Change } from '../src/changes.js';
import { useProjects, workspace } from '../src/environments.js';
import { GitTabs, GitWindow, HISTORY_MENU, setupFileHistory } from '../src/file-history.js';
import {
  closeHistory,
  EMPTY_TREE,
  gitTab,
  histories,
  PAGE,
  setupLog,
  showHistory,
  type LogCommit,
} from '../src/git-log.js';
import { readState } from '../src/repository-state.js';
import { closeAll, FakeHost, menuItem, menuItems, project } from './fakes.js';

/** `count` commits, the newest first, each the parent of the one before. */
function history(count: number, prefix = 'h'): LogCommit[] {
  return Array.from({ length: count }, (_, i) => ({
    hash: `${prefix}${String(i)}`,
    parents: i === count - 1 ? [] : [`${prefix}${String(i + 1)}`],
    author: 'Ada',
    email: 'ada@example.com',
    time: new Date(2026, 0, 2, 10, 15).getTime(),
    subject: `Change ${String(i)}`,
    body: '',
    refs: [],
  }));
}

const git = {
  /** The main Log's commits. */
  log: history(1, 'c'),
  /** A file's commits, by its path. */
  byPaths: {} as Record<string, LogCommit[]>,
  /** A commit's changes, by its range. */
  changes: {} as Record<string, Change[]>,
  names: {} as Record<string, string[]>,
  refs: undefined as string | undefined,
};
const host = new FakeHost({
  'git.log': ({ filter }: { filter?: { paths?: string[] } }) =>
    filter?.paths ? (git.byPaths[filter.paths.join(', ')] ?? []) : git.log,
  'git.changes': ({ from, to }: { from: string; to: string }) =>
    git.changes[`${from}..${to}`] ?? [],
  'git.diff': ({ from, to }: { from: string; to: string }) => ({
    original: `before ${from}`,
    text: `after ${to}`,
  }),
  'git.fileNames': ({ path }: { path: string }) => git.names[path] ?? [path],
  'git.branches': () => [],
  'git.authors': () => ({ authors: [], me: undefined }),
  'git.state': () => ({ conflicts: false, refs: git.refs }),
  'git.status': () => ({ files: [] }),
  'git.shelves': () => [],
  'git.stashes': () => [],
});
const commands = new CommandRegistry();
const services: MenuServices = { commands, menus: new MenuRegistry(), keymap: new Keymap('other') };
const opened: Tab[] = [];
let shown = 0;
let dispose: (() => void) | undefined;

beforeAll(() => {
  setupApplyChanges(services);
  setupLog(services, () => {
    shown++;
  });
  setupFileHistory(services, () => {
    shown++;
  });
  useProjects([project('/r', host)]);
});

beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});

afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  for (const history of histories.peek()) closeHistory(history.id);
  gitTab.set(undefined);
  host.asked.length = 0;
  opened.length = 0;
  git.byPaths = {};
  git.changes = {};
  git.names = {};
  workspace.close('/r');
});

function mount(): void {
  const box = document.createElement('div');
  box.style.width = '1400px';
  box.style.height = '600px';
  box.style.display = 'flex';
  box.style.flexDirection = 'column';
  document.body.append(box);
  const handle = render(
    () => (
      <>
        <div class="tabs">
          <GitTabs />
        </div>
        <GitWindow
          services={services}
          open={(tab) => {
            opened.push(tab);
          }}
        />
      </>
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
}

/** The tabs in the header, the shown one marked. */
const tabs = () =>
  [...document.querySelectorAll('.cerebro-tool-tab')].map(
    (tab) =>
      `${tab.querySelector('.cerebro-tool-tab__title')?.textContent ?? ''}${
        tab.getAttribute('aria-selected') === 'true' ? ' *' : ''
      }`,
  );
/** The tab shown: the Log's, or a history's. */
const page = () =>
  [...document.querySelectorAll<HTMLElement>('.playground-git__tab')].find((tab) => !tab.hidden);
const historyRows = () => [
  ...(page()?.querySelectorAll<HTMLElement>('.playground-history .cerebro-tree-row') ?? []),
];
const subjects = () =>
  historyRows().map((row) => row.querySelector('.playground-log__message')?.textContent);
const preview = () => page()?.querySelector('.playground-history__diff') as HTMLElement;
/** The diff's sides' texts, left then right. */
const diff = () =>
  [...preview().querySelectorAll('*')]
    .map((e) => e.shadowRoot)
    .filter((root) => root !== null)
    .flatMap((root) =>
      [...root.querySelectorAll('.cm-content')].map((c) =>
        [...c.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n'),
      ),
    );

describe('a file’s history, in a tab of the Git tool window', () => {
  it('opens beside the Log, its commits through the file’s renames, the selected one’s diff beside them', async () => {
    git.names['src/b.ts'] = ['src/b.ts', 'src/a.ts'];
    git.byPaths['src/b.ts'] = history(2);
    git.changes['h1..h0'] = [
      { path: 'src/b.ts', from: 'src/a.ts', status: 'renamed' },
      { path: 'other.ts', status: 'modified' },
    ];
    git.changes[`${EMPTY_TREE}..h1`] = [{ path: 'src/a.ts', status: 'added' }];
    mount();
    // No tabs while the Log is alone.
    expect(tabs()).toEqual([]);
    showHistory('src/b.ts');
    expect(shown).toBeGreaterThan(0);
    expect(tabs()).toEqual(['Log', 'History: b.ts *']);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    expect(host.params('git.fileNames')).toEqual([
      { worktree: '/r', revision: 'HEAD', path: 'src/b.ts' },
    ]);
    expect(host.params('git.log').at(-1)).toEqual({
      worktree: '/r',
      skip: 0,
      max: PAGE,
      branches: ['HEAD'],
      filter: { paths: ['src/b.ts'], follow: true },
    });
    // Its toolbar: the Branch filter on HEAD, as IntelliJ's starts, Refresh and Show Diff; Show
    // in Git Log at the right.
    const toolbar = page()?.querySelector('.playground-log__toolbar') as HTMLElement;
    expect(toolbar.getAttribute('aria-label')).toBe('History: b.ts');
    expect(toolbar.querySelector('.cerebro-toolbar-dropdown__text')?.textContent).toBe(
      'Branch: HEAD',
    );
    expect(
      [...toolbar.querySelectorAll('.cerebro-toolbar-button')].map((b) =>
        b.getAttribute('aria-label'),
      ),
    ).toEqual(expect.arrayContaining(['Refresh', 'Show Diff', 'Show in Git Log']));
    expect(preview().textContent).toBe('No commits selected');
    // The commit's change to the file, under the name it had: a rename's both sides.
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(diff).toEqual(['before h1', 'after h0']);
    expect(host.params('git.diff').at(-1)).toEqual({
      path: '/r',
      file: 'src/b.ts',
      from: 'h1',
      to: 'h0',
    });
    await userEvent.click(historyRows()[1] as HTMLElement);
    await expect.poll(diff).toEqual([`before ${EMPTY_TREE}`, 'after h1']);
    expect(host.params('git.diff').at(-1)).toMatchObject({ file: 'src/a.ts' });
  });
});
