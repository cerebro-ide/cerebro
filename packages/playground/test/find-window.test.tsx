import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { workspace } from '../src/environments.js';
import { useProjects } from '../src/environments.js';
import {
  closeOtherSearches,
  closeSearch,
  FIND_GROUP_BY,
  FIND_TAB_MENU,
  FindTabs,
  FindView,
  occurrencesTree,
  preview,
  readGrouping,
  readOption,
  setupFindWindow,
  showOccurrences,
  type Occurrences,
} from '../src/find-window.js';
import { FakeHost, project, fileIcons } from './fakes.js';
import type { TextMatch } from '../src/find.js';
import { setupOccurrences } from '../src/occurrences.js';

const match = (path: string, line: number, text: string, ranges: [number, number][]) => ({
  path,
  line,
  text,
  ranges,
});
const shape = (items: ReturnType<typeof occurrencesTree>): unknown[] =>
  items.map((item) =>
    item.kind === 'line' ? item.key : [`${item.name} ${String(item.count)}`, shape(item.children)],
  );

const MATCHES: TextMatch[] = [
  match('/r/README.md', 0, 'shape of things', [[0, 5]]),
  match('/r/src/a.ts', 3, '  const shape = shape;', [
    [8, 13],
    [16, 21],
  ]),
  match('/r/src/a.ts', 9, 'shape', []),
  match('/r/src/b.ts', 1, 'shapes', [
    [0, 5],
    [2, 4],
  ]),
  match('/r/lib/x/c.ts', 0, 'Shape', [[0, 5]]),
];

const opened: { path: string; line: number; column: number }[] = [];
let dispose: (() => void) | undefined;

const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => ({ text: `text of ${path}\n` }),
});

beforeAll(() => {
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  // The tree alone, until a test asks for the preview.
  if (preview.on()) preview.toggle();
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  opened.length = 0;
});

function mount(): void {
  const handle = render(() => <FindView open={(at) => void opened.push(at)} />, document.body);
  dispose = () => {
    handle.dispose();
  };
}

const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((row) => row.textContent);
const row = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;

describe('the lines found, as a tree', () => {
  it('are under their folder, flattened, then their file; the worktree’s own files at the top', () => {
    const tree = occurrencesTree('/r', MATCHES);
    expect(shape(tree)).toEqual([
      ['README.md 1', ['line:/r/README.md:0']],
      [
        'src 4',
        [
          ['a.ts 2', ['line:/r/src/a.ts:3', 'line:/r/src/a.ts:9']],
          ['b.ts 2', ['line:/r/src/b.ts:1']],
        ],
      ],
      ['lib/x 1', [['c.ts 1', ['line:/r/lib/x/c.ts:0']]]],
    ]);
    // A path outside the worktree is a folder of its own.
    expect(occurrencesTree('/w', [match('/r/a.ts', 0, 'a', [[0, 1]])])[0]).toMatchObject({
      kind: 'folder',
      name: '/r',
    });
  });

  it('are under each folder, nested, by Directory Structure; under their file alone, not grouped', () => {
    const deeper = [...MATCHES, match('/r/lib/d.ts', 2, 'shape', [[0, 5]])];
    expect(shape(occurrencesTree('/r', deeper, 'structure'))).toEqual([
      ['README.md 1', ['line:/r/README.md:0']],
      [
        'src 4',
        [
          ['a.ts 2', ['line:/r/src/a.ts:3', 'line:/r/src/a.ts:9']],
          ['b.ts 2', ['line:/r/src/b.ts:1']],
        ],
      ],
      [
        'lib 2',
        [
          ['x 1', [['c.ts 1', ['line:/r/lib/x/c.ts:0']]]],
          ['d.ts 1', ['line:/r/lib/d.ts:2']],
        ],
      ],
    ]);
    expect(shape(occurrencesTree('/r', MATCHES, 'none'))).toEqual([
      ['README.md 1', ['line:/r/README.md:0']],
      ['src/a.ts 2', ['line:/r/src/a.ts:3', 'line:/r/src/a.ts:9']],
      ['src/b.ts 2', ['line:/r/src/b.ts:1']],
      ['lib/x/c.ts 1', ['line:/r/lib/x/c.ts:0']],
    ]);
  });
});

describe('the Find window', () => {
  it('says nothing was searched, until something is', () => {
    mount();
    expect(document.body.textContent).toBe('Nothing searched');
  });

  it('shows the active worktree’s last search, every folder open, each line’s matches bold', async () => {
    showOccurrences({ worktree: '/r', tab: 't', title: 'first', matches: [], limited: false });
    mount();
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toBe(
      'first0 matches in 0 files',
    );
    showOccurrences({
      worktree: '/r',
      tab: 't',
      title: "Occurrences of 'shape' in Project",
      matches: MATCHES,
      limited: true,
    });
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe("Occurrences of 'shape' in Project6 matches+ in 4+ files");
    expect(rows()).toEqual([
      'README.md1 match',
      '1shape of things',
      'src4 matches',
      'a.ts2 matches',
      '4const shape = shape;',
      '10shape',
      'b.ts2 matches',
      '2shapes',
      'lib/x1 match',
      'c.ts1 match',
      '1Shape',
    ]);
    const bold = (key: string) =>
      [...row(key).querySelectorAll('.playground-occurrences__match')].map((b) => b.textContent);
    expect(bold('line:/r/src/a.ts:3')).toEqual(['shape', 'shape']);
    // A match inside the one before isn't bold again.
    expect(bold('line:/r/src/b.ts:1')).toEqual(['shape']);
    // Another worktree's search isn't this one's.
    showOccurrences({ worktree: '/other', tab: 't', title: 'other', matches: [], limited: false });
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toContain(
      "Occurrences of 'shape'",
    );
    showOccurrences({
      worktree: '/r',
      tab: 't',
      title: 'one',
      matches: [match('/r/a.ts', 0, 'a', [[0, 1]])],
      limited: false,
    });
    await expect
      .poll(() => document.querySelector('.playground-occurrences__count')?.textContent)
      .toBe('1 match in 1 file');
  });

  it('opens a line’s file at its first match, by double click or Enter', async () => {
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
    mount();
    await expect.poll(() => row('line:/r/src/a.ts:3')).not.toBeNull();
    await userEvent.dblClick(row('line:/r/src/a.ts:3'));
    await userEvent.click(row('line:/r/src/a.ts:9'));
    await userEvent.keyboard('{Enter}');
    expect(opened).toEqual([
      { path: '/r/src/a.ts', line: 3, column: 8 },
      { path: '/r/src/a.ts', line: 9, column: 0 },
    ]);
    // Several lines: Enter opens each, as IntelliJ's usage view (`EditSourceOnEnterKeyHandler`).
    opened.length = 0;
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('line:/r/src/a.ts:3'));
    await userEvent.keyboard('{/Control}{Enter}');
    expect(opened).toEqual([
      { path: '/r/src/a.ts', line: 3, column: 8 },
      { path: '/r/src/a.ts', line: 9, column: 0 },
    ]);
  });

  it('goes to the next and previous line from Next and Previous Occurrence, past the files', async () => {
    const services = {
      commands: new CommandRegistry(),
      menus: new MenuRegistry(),
      keymap: new Keymap('other'),
    };
    setupOccurrences(services);
    // The page as the Find tool window.
    document.body.classList.add('cerebro-tool-window');
    document.body.dataset.id = 'find';
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
    mount();
    await expect.poll(() => row('file:/r/README.md')).not.toBeNull();
    await userEvent.click(row('file:/r/README.md'));
    services.commands.execute('navigate.nextOccurrence');
    services.commands.execute('navigate.nextOccurrence');
    services.commands.execute('navigate.previousOccurrence');
    expect(opened).toEqual([
      { path: '/r/README.md', line: 0, column: 0 },
      { path: '/r/src/a.ts', line: 3, column: 8 },
      { path: '/r/README.md', line: 0, column: 0 },
    ]);
    document.body.classList.remove('cerebro-tool-window');
    delete document.body.dataset.id;
  });
});

it('opens the line selected, the focus left in the tree, by Navigate with Single Click', async () => {
  const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
  setupFindWindow(services);
  showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
  const focused: (boolean | undefined)[] = [];
  const handle = render(
    () => (
      <FindView
        open={(at, focus) => {
          opened.push(at);
          focused.push(focus);
        }}
      />
    ),
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
  await expect.poll(() => row('line:/r/src/a.ts:3')).not.toBeNull();
  expect(fileIcons()).toEqual([
    'markdown',
    'folder',
    'typeScript',
    'typeScript',
    'folder',
    'typeScript',
  ]);
  // Off at first; turned on, from the next line.
  await userEvent.click(row('line:/r/src/a.ts:3'));
  services.commands.execute('find.autoscrollToSource');
  expect(services.commands.isChecked('find.autoscrollToSource')).toBe(true);
  expect(opened).toEqual([]);
  await userEvent.keyboard('{ArrowDown}');
  await expect.poll(() => opened).toEqual([{ path: '/r/src/a.ts', line: 9, column: 0 }]);
  expect(focused).toEqual([false]);
  // A file has no line.
  await userEvent.click(row('file:/r/README.md'));
  expect(opened).toHaveLength(1);
  services.commands.execute('find.autoscrollToSource');
  localStorage.removeItem('cerebro.find.toSource');
});

it('says what’s said of a line after it: an error’s message', async () => {
  showOccurrences({
    worktree: '/r',
    tab: '1 error',
    title: '1 error',
    matches: [{ ...match('/r/a.ts', 0, 'let a = b;', [[8, 9]]), note: 'Cannot find name b' }],
    limited: false,
  });
  mount();
  await expect.poll(rows).toEqual(['a.ts1 match', '1let a = b;Cannot find name b']);
});

describe('the Find window’s tabs', () => {
  const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
  const menus: { menu: string; tab: unknown }[] = [];
  beforeAll(() => {
    setupFindWindow(services);
  });

  afterEach(() => {
    menus.length = 0;
    // None left for the next.
    for (const tab of tabs()) tab.querySelector<HTMLElement>('[aria-label^="Close"]')?.click();
  });

  function mountTabs(): void {
    const handle = render(
      () => [
        <FindTabs
          contextMenu={(_event, tab) => {
            menus.push({ menu: FIND_TAB_MENU, tab });
          }}
        />,
        <FindView open={(at) => void opened.push(at)} />,
      ],
      document.body,
    );
    dispose = () => {
      handle.dispose();
    };
  }
  const tabs = () => [...document.querySelectorAll<HTMLElement>('.cerebro-tool-tab')];
  const names = () => tabs().map((tab) => tab.textContent);
  const selected = () =>
    tabs()
      .filter((tab) => tab.getAttribute('aria-selected') === 'true')
      .map((tab) => tab.textContent);
  const search = (name: string, newTab = false) => {
    showOccurrences(
      { worktree: '/r', tab: name, title: name, matches: [], limited: false },
      newTab,
    );
  };
  const context = () => menus.at(-1)?.tab;

  it('are a search each: a new one in the selected one’s place, unless pinned or asked in a new tab', async () => {
    search('one');
    mountTabs();
    expect(names()).toEqual(['one']);
    search('two');
    await expect.poll(names).toEqual(['two']);
    search('three', true);
    await expect.poll(names).toEqual(['two', 'three']);
    expect(selected()).toEqual(['three']);
    // Pinned, from its menu: kept, with a pin, and the next in a tab after it.
    tabs()[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(services.commands.get('find.pinTab')?.checked?.(context())).toBe(false);
    services.commands.execute('find.pinTab', context());
    expect(services.commands.get('find.pinTab')?.checked?.(context())).toBe(true);
    await expect.poll(() => tabs()[1]?.querySelector('svg')).not.toBeNull();
    search('four');
    await expect.poll(names).toEqual(['two', 'three', 'four']);
    // Another selected, unpinned: the next takes its place.
    await userEvent.click(tabs()[0]?.querySelector('.cerebro-tool-tab__title') as HTMLElement);
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toContain('two');
    search('five');
    await expect.poll(names).toEqual(['five', 'three', 'four']);
    // Unpinned again.
    // A tab gone: neither pinned nor pinnable.
    services.commands.execute('find.pinTab', { worktree: '/r', id: -1 });
    expect(services.commands.get('find.pinTab')?.checked?.({ worktree: '/r', id: -1 })).toBe(false);
    tabs()[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    services.commands.execute('find.pinTab', context());
    expect(services.commands.get('find.pinTab')?.checked?.(context())).toBe(false);
    expect(services.commands.isEnabled('find.pinTab')).toBe(false);
    expect(services.commands.get('find.pinTab')?.checked?.(undefined)).toBe(false);
  });

  it('are searched again by Rerun, in their place, unless closed or replaced meanwhile', async () => {
    const enabled = () => services.commands.isEnabled('find.rerun');
    expect(enabled()).toBe(false);
    let answer: (found: Occurrences | undefined) => void = () => undefined;
    const one: Occurrences = {
      ...{ worktree: '/r', tab: 'one', title: 'one', matches: [], limited: false },
      again: () => new Promise((resolve) => (answer = resolve)),
    };
    showOccurrences(one);
    mountTabs();
    expect(enabled()).toBe(true);
    tabs()[0]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    services.commands.execute('find.pinTab', context());
    const title = () => document.querySelector('.playground-occurrences__title')?.textContent;
    const rerun = async (
      found: Occurrences | undefined,
      meanwhile = () => undefined as unknown,
    ) => {
      services.commands.execute('find.rerun');
      meanwhile();
      answer(found);
      await new Promise((resolve) => setTimeout(resolve, 10));
    };
    await rerun({ ...one, matches: MATCHES });
    expect(title()).toBe('one6 matches in 4 files');
    expect(services.commands.get('find.pinTab')?.checked?.(context())).toBe(true);
    // One that failed has said why; what was found stays.
    await rerun(undefined);
    expect(title()).toBe('one6 matches in 4 files');
    await rerun({ ...one, tab: 'late' }, () => {
      services.commands.execute('find.closeTab', context());
    });
    expect(names()).toEqual([]);
    // One that can't be, and none with no worktree open.
    search('two');
    expect(enabled()).toBe(false);
    workspace.close('/r');
    expect(enabled()).toBe(false);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  });

  it('close: the one after the selected is selected, else the one before; none left, nothing searched', async () => {
    search('a', true);
    search('b', true);
    search('c', true);
    mountTabs();
    await userEvent.click(tabs()[1]?.querySelector('.cerebro-tool-tab__title') as HTMLElement);
    tabs()[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(
      services.menus.entries(FIND_TAB_MENU).flatMap((e) => ('command' in e ? [e.command] : [])),
    ).toEqual(['find.closeTab', 'find.closeAllTabs', 'find.closeOtherTabs', 'find.pinTab']);
    services.commands.execute('find.closeTab', context());
    await expect.poll(names).toEqual(['a', 'c']);
    expect(selected()).toEqual(['c']);
    // The last: the one before.
    services.commands.execute('find.closeTab', { worktree: '/r', id: -1 });
    tabs()[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    services.commands.execute('find.closeTab', context());
    await expect.poll(names).toEqual(['a']);
    expect(selected()).toEqual(['a']);
    expect(services.commands.isEnabled('find.closeTab')).toBe(false);
    // Another tab than the selected: the selected stays.
    search('b', true);
    await expect.poll(names).toEqual(['a', 'b']);
    tabs()[0]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    closeSearch(context() as { worktree: string; id: number });
    await expect.poll(names).toEqual(['b']);
    expect(selected()).toEqual(['b']);
    await userEvent.click(tabs()[0]?.querySelector('[aria-label^="Close"]') as HTMLElement);
    await expect.poll(names).toEqual([]);
    expect(document.body.textContent).toBe('Nothing searched');
  });

  it('Close Other Tabs and Close All Tabs, as IntelliJ’s: pinned ones too', async () => {
    search('a', true);
    search('b', true);
    search('c', true);
    mountTabs();
    tabs()[0]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    services.commands.execute('find.pinTab', context());
    tabs()[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(services.commands.isEnabled('find.closeOtherTabs', context())).toBe(true);
    services.commands.execute('find.closeOtherTabs', context());
    await expect.poll(names).toEqual(['b']);
    expect(selected()).toEqual(['b']);
    // None other: off; a tab gone: off.
    expect(services.commands.isEnabled('find.closeOtherTabs', context())).toBe(false);
    expect(services.commands.isEnabled('find.closeOtherTabs', { worktree: '/r', id: -1 })).toBe(
      false,
    );
    expect(services.commands.isEnabled('find.closeAllTabs')).toBe(false);
    closeOtherSearches({ worktree: '/r', id: -1 });
    expect(names()).toEqual(['b']);
    search('d', true);
    await expect.poll(names).toEqual(['b', 'd']);
    tabs()[0]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    services.commands.execute('find.closeAllTabs', context());
    await expect.poll(names).toEqual([]);
    expect(document.body.textContent).toBe('Nothing searched');
  });

  it('are grouped as Group By says, as IntelliJ’s: Directory, or Directory Structure, kept', async () => {
    expect(services.menus.entries(FIND_GROUP_BY)).toEqual([
      { heading: 'Group By' },
      { command: 'find.groupByDirectoryStructure' },
      { command: 'find.groupByDirectory' },
      { command: 'find.groupByUsageType' },
    ]);
    const checked = (id: string) => services.commands.get(id)?.checked?.(undefined);
    expect(checked('find.groupByDirectory')).toBe(true);
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
    mountTabs();
    await expect.poll(() => row('folder:lib/x')).not.toBeNull();
    // One turns the other off.
    services.commands.execute('find.groupByDirectoryStructure');
    expect(checked('find.groupByDirectory')).toBe(false);
    expect(localStorage.getItem('cerebro.find.groupBy')).toBe('structure');
    await expect.poll(() => row('folder:lib')).not.toBeNull();
    expect(row('folder:lib/x').textContent).toBe('x1 match');
    services.commands.execute('find.groupByDirectory');
    expect(checked('find.groupByDirectoryStructure')).toBe(false);
    await expect.poll(() => row('folder:lib')).toBeNull();
    // Turned off: files alone.
    services.commands.execute('find.groupByDirectory');
    expect(readGrouping()).toBe('none');
    await expect.poll(() => row('folder:src')).toBeNull();
    expect(row('file:/r/src/a.ts').textContent).toBe('src/a.ts2 matches');
    // Storage that can't be used: still applies; read as Group by Directory.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    services.commands.execute('find.groupByDirectory');
    await expect.poll(() => row('folder:src')).not.toBeNull();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readGrouping()).toBe('directory');
    vi.restoreAllMocks();
    localStorage.removeItem('cerebro.find.groupBy');
  });

  it('are grouped by Usage Type first, a symbol’s usages, a line under each it has', async () => {
    const matches: TextMatch[] = [
      { ...match('/r/src/a.ts', 0, "import { n } from './n';", [[9, 10]]), uses: ['import'] },
      {
        ...match('/r/src/a.ts', 3, 'n = n + 1;', [
          [0, 1],
          [4, 5],
        ]),
        uses: ['write', 'read'],
      },
      { ...match('/r/b.ts', 1, 'n();', [[0, 1]]), uses: ['call'] },
    ];
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches, limited: false });
    mountTabs();
    await expect.poll(() => rows()[0]).toBe('Writes1 match');
    expect(rows()).toEqual([
      'Writes1 match',
      'src1 match',
      'a.ts1 match',
      '4n = n + 1;',
      'Calls1 match',
      'b.ts1 match',
      '2n();',
      'Reads and references1 match',
      'src1 match',
      'a.ts1 match',
      '4n = n + 1;',
      'Imports1 match',
      'src1 match',
      'a.ts1 match',
      "1import { n } from './n';",
    ]);
    // Each with its own match bold, and opened there.
    const line = row('type:read/line:/r/src/a.ts:3');
    expect(line.querySelectorAll('b')).toHaveLength(1);
    await userEvent.dblClick(line);
    expect(opened).toEqual([{ path: '/r/src/a.ts', line: 3, column: 4 }]);
    const type = services.commands.get('find.groupByUsageType');
    expect(type?.checked?.(undefined)).toBe(true);
    services.commands.execute('find.groupByUsageType');
    await expect.poll(() => rows()[0]).toBe('src3 matches');
    services.commands.execute('find.groupByUsageType');
    localStorage.removeItem('cerebro.find.byType');
    // A text's matches have none.
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
    await expect.poll(() => rows()[0]).toBe('README.md1 match');
  });

  it('show the selected line’s file beside the tree, with Preview Source on; kept as toggled', async () => {
    showOccurrences({ worktree: '/r', tab: 't', title: 't', matches: MATCHES, limited: false });
    mountTabs();
    expect(document.querySelector('.playground-occurrences__preview')).toBeNull();
    services.commands.execute('find.preview');
    expect(services.commands.get('find.preview')?.checked?.(undefined)).toBe(true);
    expect(localStorage.getItem('cerebro.find.preview')).toBe('true');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__preview')?.textContent)
      .toBe('Select a line to preview it');
    await userEvent.click(row('line:/r/src/a.ts:3'));
    await expect
      .poll(
        () =>
          document
            .querySelector('.playground-occurrences__preview .cerebro-editor-code')
            ?.shadowRoot?.querySelector('.cm-content')?.textContent,
      )
      .toContain('text of /r/src/a.ts');
    services.commands.execute('find.preview');
    expect(localStorage.getItem('cerebro.find.preview')).toBe('false');
    // Read back as it was kept, whatever it is at first.
    expect(readOption('cerebro.find.preview', true)).toBe(false);
    await expect.poll(() => document.querySelector('.playground-occurrences__preview')).toBeNull();
    localStorage.removeItem('cerebro.find.preview');
    // Where the storage can't be read: on, as IntelliJ's at first.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect([readOption('any', true), readOption('any', false)]).toEqual([true, false]);
    vi.restoreAllMocks();
  });
});
