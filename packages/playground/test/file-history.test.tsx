import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { keepEncoding } from '../src/chosen-encodings.js';
import { setupApplyChanges } from '../src/apply-changes.js';
import { annotationFor } from '../src/blame.js';
import type { Change } from '../src/changes.js';
import { useProjects, workspace } from '../src/environments.js';
import { GitTabs, GitWindow, HISTORY_MENU, setupFileHistory } from '../src/file-history.js';
import {
  closeHistory,
  gitTab,
  histories,
  setupLog,
  showHistory,
  type LogCommit,
} from '../src/git-log.js';
import { EMPTY_TREE } from '../src/git-refs.js';
import { addReviewNote } from '../src/review-notes.js';
import { logView, setLogView } from '../src/log-view.js';
import { readState } from '../src/repository-state.js';
import { closeAll, dialog, FakeHost, menuItem, menuItems, press, project } from './fakes.js';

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
  // The renamed file as it is.
  'fs.read': ({ path }: { path: string }) => {
    if (path === '/r/src/b.ts') return { text: 'new\nafter h0' };
    throw new Error('ENOENT');
  },
  'git.fileNames': ({ path }: { path: string }) => git.names[path] ?? [path],
  'git.branches': () => [],
  'git.tags': () => [],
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
  useProjects([project('/r', host), project('/s', host)]);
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
  workspace.close('/s');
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
          <GitTabs services={services} />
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
  ...(page()?.querySelectorAll<HTMLElement>('.playground-file-history .cerebro-tree-row') ?? []),
];
const subjects = () =>
  historyRows().map((row) => row.querySelector('.playground-log__message')?.textContent);
const preview = () => page()?.querySelector('.playground-file-history__diff') as HTMLElement;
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
  it('closes from its tab’s menu, alone, all of them, or the others, the Log staying', async () => {
    mount();
    const open = () => {
      for (const name of ['a', 'b', 'c']) showHistory(`src/${name}.ts`);
    };
    const choose = async (tab: string, label: string) => {
      const title = [...document.querySelectorAll('.cerebro-tool-tab__title')].find(
        (e) => e.textContent === tab,
      ) as HTMLElement;
      await userEvent.click(title, { button: 'right' });
      expect(await menuItems()).toEqual(['Close Tab', 'Close All Tabs', 'Close Other Tabs']);
      await userEvent.click(menuItem(label));
    };
    open();
    await expect.poll(tabs).toEqual(['Log', 'History: a.ts', 'History: b.ts', 'History: c.ts *']);
    await choose('History: b.ts', 'Close Tab');
    expect(tabs()).toEqual(['Log', 'History: a.ts', 'History: c.ts *']);
    await choose('History: a.ts', 'Close Other Tabs');
    expect(tabs()).toEqual(['Log', 'History: a.ts *']);
    // None other: off, and not without a tab.
    expect(commands.isEnabled('log.history.closeOtherTabs', histories.get()[0])).toBe(false);
    expect(commands.isEnabled('log.history.closeTab', undefined)).toBe(false);
    open();
    // Another worktree's stay.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    showHistory('src/s.ts');
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    await expect.poll(() => tabs().length).toBe(4);
    await choose('History: b.ts', 'Close All Tabs');
    expect(tabs()).toEqual([]);
    expect(histories.get().map((h) => h.path)).toEqual(['src/s.ts']);
  });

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
    expect(host.params('git.graph').at(-1)).toEqual({
      worktree: '/r',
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
    // The commit's change to the file, under the name it had: a rename's both sides, in the encoding
    // chosen for it.
    keepEncoding('/r/src/b.ts', 'windows-1255');
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(diff).toEqual(['before h1', 'after h0']);
    expect(host.params('git.diff').at(-1)).toEqual({
      path: '/r',
      file: 'src/b.ts',
      from: 'h1',
      to: 'h0',
      chosen: 'windows-1255',
    });
    keepEncoding('/r/src/b.ts', 'utf-8');
    // A review note on the file as it is, where its line was then.
    addReviewNote('/r', '/r/src/b.ts', { line: 1, last: 1, quote: 'after h0' }, 'Why?');
    const note = () =>
      preview()
        .querySelector('.cerebro-editor-diff')
        ?.shadowRoot?.querySelector('.cm-diff-b .cerebro-note__text')?.textContent;
    await expect.poll(note).toBe('Why?');
    await userEvent.click(historyRows()[1] as HTMLElement);
    await expect.poll(diff).toEqual([`before ${EMPTY_TREE}`, 'after h1']);
    expect(host.params('git.diff').at(-1)).toMatchObject({ file: 'src/a.ts' });
  });

  it('is in its own tab for each file and revision, the one open shown again, closed back to the Log', async () => {
    git.byPaths['a.ts'] = history(3);
    git.byPaths['b.ts'] = history(1, 'b');
    mount();
    showHistory('a.ts');
    showHistory('b.ts');
    showHistory('a.ts', 'h1');
    expect(tabs()).toEqual(['Log', 'History: a.ts', 'History: b.ts', 'History: a.ts (h1) *']);
    // The one already open for it, as IntelliJ's (`VcsLogSingleFileHistoryProvider`).
    showHistory('b.ts');
    expect(tabs()).toEqual(['Log', 'History: a.ts', 'History: b.ts *', 'History: a.ts (h1)']);
    await expect.poll(subjects).toEqual(['Change 0']);
    // Chosen by its tab, the Log by its own.
    await userEvent.click(
      document.querySelector('.cerebro-tool-tab[data-tab="log"]') as HTMLElement,
    );
    expect(tabs()).toEqual(['Log *', 'History: a.ts', 'History: b.ts', 'History: a.ts (h1)']);
    expect(page()?.querySelector('.playground-log')).not.toBeNull();
    await userEvent.click(document.querySelectorAll('.cerebro-tool-tab')[3] as HTMLElement);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    // Its selection kept while another is shown.
    await userEvent.click(historyRows()[1] as HTMLElement);
    await userEvent.click(document.querySelectorAll('.cerebro-tool-tab')[1] as HTMLElement);
    await userEvent.click(document.querySelectorAll('.cerebro-tool-tab')[3] as HTMLElement);
    expect(historyRows()[1]?.classList.contains('cerebro-tree-row--selected')).toBe(true);
    // Closing another keeps it shown; closing it shows the Log.
    await userEvent.click(document.querySelectorAll('.cerebro-tool-tab__close')[0] as HTMLElement);
    expect(tabs()).toEqual(['Log', 'History: b.ts', 'History: a.ts (h1) *']);
    await userEvent.click(document.querySelectorAll('.cerebro-tool-tab__close')[1] as HTMLElement);
    expect(tabs()).toEqual(['Log *', 'History: b.ts']);
    // Another worktree's: none of them.
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    await expect.poll(tabs).toEqual([]);
    gitTab.set((histories.peek()[0] as { id: string }).id);
    expect(page()?.querySelector('.playground-log')).not.toBeNull();
  });

  it('selects the commit asked for once it’s read, as Show in File History', async () => {
    git.byPaths['a.ts'] = history(3);
    mount();
    showHistory('a.ts', undefined, 'h2');
    const selected = () =>
      page()
        ?.querySelector('.playground-file-history .cerebro-tree-row--selected')
        ?.getAttribute('data-key');
    await expect.poll(selected).toBe('h2');
    // Again in the tab open; one it hasn't, nothing.
    showHistory('a.ts', undefined, 'h1');
    await expect.poll(selected).toBe('h1');
    showHistory('a.ts', undefined, 'x9');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selected()).toBe('h1');
    expect(histories.peek()).toHaveLength(1);
  });

  it('says why it has no commits, or can’t be read', async () => {
    mount();
    showHistory('none.ts');
    await expect
      .poll(() => page()?.querySelector('.playground-project__empty')?.textContent)
      .toBe('No commits');
    const log = host.answers['git.log'] as (params: never) => unknown;
    host.answers['git.log'] = () => {
      throw new Error('fatal: bad revision');
    };
    showHistory('none.ts', 'h9');
    await expect
      .poll(() => page()?.querySelector('.playground-project__empty')?.textContent)
      .toBe('fatal: bad revision');
    host.answers['git.log'] = log;
  });

  it('shows where a commit doesn’t change the file against its first parent, and where its changes can’t be read', async () => {
    git.byPaths['a.ts'] = [
      { ...(history(1, 'm')[0] as LogCommit), parents: ['h0', 'x0'] },
      ...history(1),
    ];
    git.changes['h0..m0'] = [{ path: 'other.ts', status: 'modified' }];
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 0']);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(() => preview().textContent).toBe('Contents are identical');
    // Nothing to open on a double click.
    await userEvent.dblClick(historyRows()[0] as HTMLElement);
    expect(opened).toEqual([]);
    const changes = host.answers['git.changes'] as (params: never) => unknown;
    host.answers['git.changes'] = () => {
      throw new Error('fatal: bad object');
    };
    await userEvent.click(historyRows()[1] as HTMLElement);
    await expect
      .poll(() => error.mock.calls.filter(([text]) => text === 'Reading a commit’s changes failed'))
      .toHaveLength(1);
    expect(preview().textContent).toBe('No commits selected');
    host.answers['git.changes'] = changes;
    error.mockRestore();
  });

  it('shows the diff of the commit selected last, whatever’s read first; as wide as it’s dragged', async () => {
    git.byPaths['a.ts'] = history(2);
    git.changes['h1..h0'] = [{ path: 'a.ts', status: 'modified' }];
    git.changes[`${EMPTY_TREE}..h1`] = [{ path: 'a.ts', status: 'added' }];
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    // The first commit's changes come after the second's.
    const changes = host.answers['git.changes'] as (params: never) => unknown;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    host.answers['git.changes'] = async (params: { to: string }) => {
      if (params.to === 'h0') await held;
      return changes(params as never);
    };
    await userEvent.click(historyRows()[0] as HTMLElement);
    await userEvent.click(historyRows()[1] as HTMLElement);
    await expect.poll(diff).toEqual([`before ${EMPTY_TREE}`, 'after h1']);
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(diff()).toEqual([`before ${EMPTY_TREE}`, 'after h1']);
    host.answers['git.changes'] = changes;
    const splitter = page()?.querySelector(
      '.playground-file-history > .cerebro-splitter',
    ) as HTMLElement;
    const box = splitter.getBoundingClientRect();
    const drag = (by: number) => {
      const at = (x: number) => ({ clientX: x, clientY: box.top + 10, bubbles: true, button: 0 });
      splitter.dispatchEvent(new PointerEvent('pointerdown', at(box.left)));
      window.dispatchEvent(new PointerEvent('pointermove', at(box.left + by)));
      window.dispatchEvent(new PointerEvent('pointerup', at(box.left + by)));
    };
    const width = preview().offsetWidth;
    drag(-100);
    expect(preview().style.flexBasis).toBe(`${String(width + 100)}px`);
    drag(10_000);
    expect(preview().style.flexBasis).toBe('0px');
  });

  it('reads itself again from Refresh, when the refs change and when the window gets the focus', async () => {
    git.byPaths['a.ts'] = history(1);
    git.refs = 'a';
    await readState('/r');
    // The window has the focus before it's counted: run alone, the first click would give it.
    await userEvent.click(document.body);
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0']);
    const reads = () =>
      host.params('git.graph').filter((p) => (p as { filter?: unknown }).filter !== undefined)
        .length;
    const before = reads();
    git.byPaths['a.ts'] = history(2);
    await userEvent.click(page()?.querySelector('[aria-label="Refresh"]') as HTMLElement);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    expect(reads()).toBe(before + 1);
    // The same refs: nothing; others, read again.
    await readState('/r');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads()).toBe(before + 1);
    git.refs = 'b';
    await readState('/r');
    await expect.poll(reads).toBe(before + 2);
    window.dispatchEvent(new Event('focus'));
    await expect.poll(reads).toBe(before + 3);
    git.refs = undefined;
    // Closed, it reads nothing.
    closeHistory((histories.peek()[0] as { id: string }).id);
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads()).toBe(before + 3);
  });
});

describe('a file history’s View Options', () => {
  afterEach(() => {
    setLogView('historyDetails', false);
    setLogView('historyDiff', true);
    setLogView('commitTime', false);
  });
  const choose = async (label: string) => {
    await userEvent.click(page()?.querySelector('[aria-label="View Options"]') as HTMLElement);
    const labels = await menuItems();
    await userEvent.click(menuItem(label));
    return labels;
  };

  it('shows the selected commit’s details under the list, and hides the diff', async () => {
    const [latest, oldest] = history(2) as [LogCommit, LogCommit];
    git.byPaths['a.ts'] = [{ ...latest, body: 'Because.' }, oldest];
    git.changes['h1..h0'] = [{ path: 'a.ts', status: 'modified' }];
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    const details = () =>
      [...(page()?.querySelectorAll('.playground-log__details p') ?? [])].map((p) => p.textContent);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(diff).toHaveLength(2);
    expect(details()).toEqual([]);
    expect(await choose('Details')).toEqual([
      'Diff Preview',
      'Details',
      'Compact References View',
      'Tag Names',
      'Commit Timestamp',
      'References on the Left',
      'Columns',
      'Highlight',
    ]);
    await expect.poll(() => details().slice(0, 2)).toEqual(['Change 0', 'Because.']);
    // Without the diff, neither it nor its splitter shows, and none is read.
    await choose('Diff Preview');
    await expect.poll(() => preview().offsetWidth).toBe(0);
    expect(page()?.querySelector('.playground-file-history > .cerebro-splitter')).toBeNull();
    const asked = host.params('git.diff').length;
    await userEvent.click(historyRows()[1] as HTMLElement);
    await expect.poll(() => details()[0]).toBe('Change 1');
    expect(host.params('git.diff')).toHaveLength(asked);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await choose('Diff Preview');
    await expect.poll(diff).toHaveLength(2);
    // The Log's options for a commit's row, from here too.
    await choose('Commit Timestamp');
    expect(logView('commitTime')).toBe(true);
  });
});

describe('a file history’s rows’ menu, as IntelliJ’s', () => {
  it('has what Cerebro has of IntelliJ’s, in its order', async () => {
    git.byPaths['a.ts'] = history(2);
    git.changes['h1..h0'] = [{ path: 'a.ts', status: 'modified' }];
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(diff).toHaveLength(2);
    await userEvent.click(historyRows()[0] as HTMLElement, { button: 'right' });
    expect(await menuItems()).toEqual([
      'Copy Revision Number',
      'Create Patch…',
      'Get from Revision',
      'Annotate',
      'Open Repository Version',
      'Compare with Local',
      'Show Diff',
      'Show in Git Log',
      'Revert Commit',
    ]);
  });

  it('acts on the selected commit’s change to the file', async () => {
    git.byPaths['a.ts'] = history(2);
    git.changes['h1..h0'] = [{ path: 'a.ts', status: 'modified' }];
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(diff).toHaveLength(2);
    const choose = async (label: string) => {
      await userEvent.click(historyRows()[0] as HTMLElement, { button: 'right' });
      await menuItems();
      await userEvent.click(menuItem(label));
    };
    await choose('Show Diff');
    expect(opened.at(-1)?.id).toContain('a.ts');
    await choose('Open Repository Version');
    expect(opened.at(-1)?.id).toContain('h0');
    // The same tab, its lines annotated as they were there.
    const { id } = opened.at(-1) as Tab;
    expect(annotationFor(id)).toBeUndefined();
    await choose('Annotate');
    expect(opened.at(-1)?.id).toBe(id);
    expect(annotationFor(id)).toBeDefined();
    host.answers['fs.exists'] = (params: { path: string }) => params.path === '/r';
    host.answers['git.createPatch'] = () => null;
    await choose('Create Patch…');
    await dialog();
    await press('OK');
    await press('Close');
    expect(host.params('git.createPatch')).toEqual([
      {
        path: '/r',
        from: 'h1',
        to: 'h0',
        base: '/r',
        reverse: false,
        message: 'Change 0',
        file: '/r/Change_0.patch',
        files: ['a.ts'],
      },
    ]);
    host.answers['git.getVersion'] = () => null;
    await choose('Get from Revision');
    await expect
      .poll(() => host.params('git.getVersion').at(-1))
      .toEqual({ path: '/r', hash: 'h0', file: 'a.ts' });
    delete host.answers['git.getVersion'];
    // A double click, and the toolbar's Show Diff, as IntelliJ's.
    opened.length = 0;
    await userEvent.dblClick(historyRows()[0] as HTMLElement);
    await userEvent.click(page()?.querySelector('[aria-label="Show Diff"]') as HTMLElement);
    expect(opened).toHaveLength(2);
  });

  it('shows the commit in the Log, its file selected: Show in Git Log, from the menu or the toolbar', async () => {
    git.byPaths['a.ts'] = history(2);
    git.changes['h1..h0'] = [{ path: 'a.ts', status: 'modified' }];
    git.log = [...history(2), ...history(1, 'c')];
    mount();
    showHistory('a.ts');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    const button = page()?.querySelector('[aria-label="Show in Git Log"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await userEvent.click(historyRows()[0] as HTMLElement);
    await expect.poll(() => button.disabled).toBe(false);
    const before = shown;
    await userEvent.click(button);
    expect(shown).toBe(before + 1);
    expect(gitTab.peek()).toBeUndefined();
    await expect
      .poll(() =>
        page()
          ?.querySelector('.playground-log__commits .cerebro-tree-row--selected')
          ?.getAttribute('data-key'),
      )
      .toBe('h0');
    // From the menu, the other commit.
    gitTab.set((histories.peek()[0] as { id: string }).id);
    await userEvent.click(historyRows()[1] as HTMLElement, { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Show in Git Log'));
    expect(gitTab.peek()).toBeUndefined();
    await expect
      .poll(() =>
        page()
          ?.querySelector('.playground-log__commits .cerebro-tree-row--selected')
          ?.getAttribute('data-key'),
      )
      .toBe('h1');
    git.log = history(1, 'c');
  });

  it('is the menu `HISTORY_MENU` names', () => {
    expect(HISTORY_MENU).toBe('log/history');
  });
});
