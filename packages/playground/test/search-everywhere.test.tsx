import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import type { Place } from '../src/find.js';
import {
  ALL_LIMIT,
  MORE,
  searchEverywhere,
  type Result,
  type SearchSources,
  type SearchTab,
} from '../src/search-everywhere.js';
import { readLeftOut } from '../src/search-filter.js';
import { closeAll, doubleShift, FakeHost, popupItems, project } from './fakes.js';

/** The definitions the host's index has: a class, a function, and one outside the worktree. */
const DEFINITIONS = [
  { name: 'Widget', kind: 'class', path: '/r/src/widget.ts', line: 2, column: 13 },
  { name: 'makeWidget', kind: 'function', path: '/r/src/widget.ts', line: 9, column: 16 },
  { name: 'Window', kind: 'interface', path: '/lib/dom.d.ts', line: 0, column: 0 },
];
/** Index answers held back until released, by query. */
const held = new Map<string, () => void>();
let failing = false;
const host = new FakeHost({
  'index.symbols': async ({
    query,
    kinds,
    without = [],
  }: {
    query: string;
    kinds?: string[];
    without?: string[];
  }) => {
    if (failing) throw new Error('index gone');
    await new Promise<void>((resolve) => {
      if (query === 'held') held.set(query, resolve);
      else resolve();
    });
    return DEFINITIONS.filter(
      (d) => d.name.toLowerCase().includes(query.toLowerCase()) || query === 'held',
    )
      .filter((d) => !kinds || kinds.includes(d.kind))
      .filter((d) => !without.some((end) => d.path.endsWith(end)));
  },
  'search.text': async ({ query }: { query: string }) => {
    if (failing) throw new Error('rg gone');
    await new Promise<void>((resolve) => {
      if (query === 'held') held.set(query, resolve);
      else resolve();
    });
    return {
      matches: [
        {
          path: '/r/src/widget.ts',
          line: 4,
          text: `  const ${query} = 1;`,
          ranges: [[8, 8 + query.length]],
        },
      ],
      limited: false,
    };
  },
  'fs.read': () => ({ text: 'line 0\nline 1\nline 2\nexport class Widget {}\n' }),
});

const opened: Place[] = [];
const ran: string[] = [];
const result = (label: string): Result => ({ label, run: () => void ran.push(label) });
let recent: Result[] = [];
let actions = ['Close Widget', 'Undo'];
const sources: SearchSources = {
  files: () => ['widget.ts', 'window.ts', 'README.md'].map(result),
  others: () =>
    failing ? Promise.reject(new Error('no rg')) : Promise.resolve([result('window.js')]),
  recent: () => recent,
  actions: () => actions.map(result),
  settings: (query) => (query === 'zoom' ? [result('Zoomed')] : []),
  open: (at) => void opened.push(at),
  toRight: () => void ran.push('to the right'),
};

beforeAll(() => {
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});

afterEach(async () => {
  await closeAll();
  opened.length = 0;
  ran.length = 0;
  recent = [];
  actions = ['Close Widget', 'Undo'];
  failing = false;
  host.asked.length = 0;
  vi.restoreAllMocks();
});

const search = () => document.querySelector('.cerebro-popup__search') as HTMLInputElement;
/** The list's rows: group headers in brackets, then items' labels and details. */
const rows = () =>
  [...document.querySelectorAll('.cerebro-popup__group, .cerebro-popup-item')].map((row) =>
    row.classList.contains('cerebro-popup__group')
      ? `[${row.textContent}]`
      : [
          row.querySelector('.cerebro-popup-item__label')?.textContent,
          row.querySelector('.cerebro-popup-item__detail')?.textContent,
        ]
          .filter(Boolean)
          .join(' '),
  );
/** The preview's text: its editor is in a shadow root, as CodeMirror's styles need. */
const previewText = () =>
  [...document.querySelectorAll('.playground-find__preview *')]
    .map((e) => e.shadowRoot?.querySelector('.cm-content')?.textContent)
    .find((text) => text !== undefined);
const selectedTab = () =>
  document.querySelector('.cerebro-popup__header [aria-selected="true"]')?.textContent;

/** Opens Search Everywhere on a tab, and types `query`. */
async function open(tab: SearchTab, query = ''): Promise<{ done: Promise<void> }> {
  const done = searchEverywhere(sources, tab);
  await popupItems();
  if (query !== '') await userEvent.type(search(), query);
  return { done };
}

describe('Search Everywhere', () => {
  it('lists the files opened lately before anything’s typed, the first few and “… more”', async () => {
    recent = Array.from({ length: ALL_LIMIT + MORE + 1 }, (_, i) => result(`f${String(i)}.ts`));
    await open('all');
    expect(rows()).toEqual([
      '[Recent Files]',
      ...recent.slice(0, ALL_LIMIT).map((r) => r.label),
      '… more',
    ]);
    // Nothing to ask the index for yet.
    expect(host.params('index.symbols')).toEqual([]);
    await userEvent.click(document.querySelector('.cerebro-popup-item--more') as HTMLElement);
    await expect.poll(() => rows().length).toBe(1 + ALL_LIMIT + MORE + 1);
    await userEvent.click(document.querySelector('.cerebro-popup-item--more') as HTMLElement);
    await expect.poll(() => rows().at(-1)).toBe(`f${String(ALL_LIMIT + MORE)}.ts`);
  });

  it('lists each kind under its header, classes once, and the place each is at', async () => {
    await open('all', 'wi');
    await expect
      .poll(rows)
      .toEqual([
        '[Classes]',
        'Widget src/widget.ts:3',
        'Window /lib/dom.d.ts:1',
        '[Files]',
        'widget.ts',
        'window.ts',
        '[Symbols]',
        'makeWidget src/widget.ts:10',
        '[Actions]',
        'Close Widget',
      ]);
    expect(host.params('index.symbols').at(-2)).toEqual({
      worktree: '/r',
      query: 'wi',
      kinds: ['class', 'interface', 'enum', 'type'],
    });
    expect(host.params('index.symbols').at(-1)).toEqual({ worktree: '/r', query: 'wi' });
  });

  it('includes the non-project items, the ignored files, once it’s asked to', async () => {
    const box = () => document.querySelector('.playground-search__others') as HTMLElement;
    const checked = () => box().querySelector('input')?.checked;
    await open('files', 'wind');
    expect(rows()).toEqual(['window.ts']);
    await userEvent.click(box());
    expect(checked()).toBe(true);
    await expect.poll(rows).toEqual(['window.ts', 'window.js']);
    // The keyboard's still in the field.
    expect(document.activeElement).toBe(search());
    // Not where there's nothing of theirs.
    await userEvent.keyboard('{Tab}');
    expect(selectedTab()).toBe('Symbols');
    expect(box().hidden).toBe(true);
    await doubleShift();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    expect(checked()).toBe(true);
    // Double Shift: left out, in the same popup.
    await doubleShift();
    expect(document.querySelectorAll('.cerebro-popup')).toHaveLength(1);
    expect(checked()).toBe(false);
    expect(rows()).toEqual(['window.ts']);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    failing = true;
    await doubleShift();
    await expect.poll(() => error.mock.calls.length).toBe(1);
    error.mockRestore();
  });

  it('leaves out the kinds of All and the types of Files its filter has unchecked, and keeps them', async () => {
    const button = () => document.querySelector('.playground-search__filter') as HTMLElement;
    const popups = () => document.querySelectorAll('.cerebro-popup');
    const choice = (label: string) =>
      [
        ...(popups()[1] as Element).querySelectorAll<HTMLElement>('.cerebro-popup-item, button'),
      ].find((e) => e.textContent === label) as HTMLElement;
    const kept = () =>
      JSON.parse(localStorage.getItem('cerebro.search.filter') as string) as object;
    await open('all', 'wi');
    await expect.poll(() => rows().length).toBe(10);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(button());
    await userEvent.click(choice('Classes'));
    await userEvent.click(choice('Actions'));
    const first = () => popups()[0] as Element;
    const groups = () =>
      [...first().querySelectorAll('.cerebro-popup__group')].map((e) => e.textContent);
    expect(groups()).toEqual(['Files', 'Symbols']);
    await userEvent.click(choice('Classes'));
    expect(groups()).toEqual(['Classes', 'Files', 'Symbols']);
    await userEvent.click(choice('Invert'));
    expect(groups()).toEqual(['Actions']);
    await userEvent.click(choice('None'));
    expect(groups()).toEqual([]);
    expect(button().getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(choice('All'));
    expect(groups()).toHaveLength(4);
    // Closed alone; the other tabs have none, or their own.
    await userEvent.keyboard('{Escape}');
    expect(popups()).toHaveLength(1);
    expect(document.activeElement).toBe(search());
    await userEvent.keyboard('{Tab}{Tab}');
    await userEvent.clear(search());
    await userEvent.type(search(), 'd');
    expect(rows()).toEqual(['widget.ts', 'window.ts', 'README.md']);
    await userEvent.click(button());
    // Typed: its list too.
    await userEvent.keyboard('mark{Enter}');
    expect(first().querySelectorAll('.cerebro-popup-item')).toHaveLength(2);
    const none = { all: [], files: [], classes: [], symbols: [] };
    expect(kept()).toEqual({ ...none, files: ['Markdown'] });
    expect(readLeftOut()).toEqual({ ...none, files: ['Markdown'] });
    // It still applies where it can't be kept.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await userEvent.click(choice('All'));
    expect(first().querySelectorAll('.cerebro-popup-item')).toHaveLength(3);
    vi.restoreAllMocks();
    // Kept wrong, or of what there's none of now: nothing.
    for (const text of ['{', 'null', '{"all":1,"files":["Cobol"]}']) {
      localStorage.setItem('cerebro.search.filter', text);
      expect(readLeftOut()).toEqual(none);
    }
    localStorage.clear();
  });

  it('leaves languages out of Classes and of Symbols, each by its own filter', async () => {
    const button = () => document.querySelector('.playground-search__filter') as HTMLElement;
    const choose = async (label: string) => {
      await userEvent.click(button());
      await userEvent.keyboard(`${label}{Enter}{Escape}`);
      expect(document.activeElement).toBe(search());
    };
    await open('classes', 'wi');
    const classes = ['Widget src/widget.ts:3', 'Window /lib/dom.d.ts:1'];
    await expect.poll(rows).toEqual(classes);
    await choose('Python');
    await expect
      .poll(() => host.params('index.symbols').at(-1))
      .toMatchObject({
        kinds: expect.arrayContaining(['class']) as unknown,
        without: ['.py', '.pyi', '.pyw'],
      });
    await expect.poll(rows).toEqual(classes);
    await choose('TypeScript');
    await expect.poll(rows).toEqual([]);
    // Symbols has its own, and Actions none.
    await userEvent.keyboard('{Tab}{Tab}');
    await expect.poll(() => rows().length).toBe(3);
    expect(host.params('index.symbols').at(-1)).toEqual({ worktree: '/r', query: 'wi' });
    await userEvent.keyboard('{Tab}');
    expect(button().hidden).toBe(true);
    // As it was, for the others: what it leaves out is kept.
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{Tab}{/Shift}');
    await choose('Python');
    await choose('TypeScript');
    await expect.poll(rows).toEqual(classes);
    localStorage.clear();
  });

  it('shows the highlighted definition’s file, and opens it there', async () => {
    const { done } = await open('classes', 'Widget');
    await expect.poll(rows).toEqual(['Widget src/widget.ts:3']);
    await expect.poll(() => previewText()).toContain('export class Widget');
    await userEvent.keyboard('{Enter}');
    await done;
    expect(opened).toEqual([{ path: '/r/src/widget.ts', line: 2, column: 13, end: 19 }]);
  });

  it('opens what has a place in the right split with Shift+Enter, and only runs an action', async () => {
    const before = ran.length;
    void searchEverywhere(sources, 'symbols', 'makeWidget');
    await popupItems();
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(() => opened.at(-1)).toMatchObject({ path: '/r/src/widget.ts', line: 9 });
    expect(ran.slice(before)).toEqual(['to the right']);
    void searchEverywhere(sources, 'actions', 'Undo');
    await popupItems();
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(() => ran.slice(before)).toEqual(['to the right', 'Undo']);
  });

  it('opens all those selected, in the right split with Shift+Enter; actions run one at a time', async () => {
    const file = (name: string): Result => ({
      ...result(name),
      at: { path: `/r/${name}`, line: 0, column: 0 },
    });
    vi.spyOn(sources, 'files').mockReturnValue(['w1.ts', 'w2.ts', 'w3.ts'].map(file));
    const chosen = () =>
      [...document.querySelectorAll('.cerebro-popup-item[aria-selected="true"]')].length;
    let done = searchEverywhere(sources, 'files', 'w');
    await popupItems();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{Enter}');
    await done;
    expect(ran.splice(0)).toEqual(['w1.ts', 'w2.ts']);
    done = searchEverywhere(sources, 'files', 'w');
    await popupItems();
    await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{Enter}{/Shift}');
    await done;
    expect(ran.splice(0)).toEqual(['to the right', 'w1.ts', 'w2.ts', 'w3.ts']);
    done = searchEverywhere(sources, 'actions');
    await popupItems();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(chosen()).toBe(1);
    await userEvent.keyboard('{Enter}');
    await done;
    expect(ran).toEqual(['Undo']);
  });

  it('opens a file at the line written after its name, as tools and agents write a place', async () => {
    const widget = {
      ...result('widget.ts'),
      detail: 'src',
      at: { path: '/r/src/widget.ts', line: 0, column: 0 },
    };
    vi.spyOn(sources, 'files').mockReturnValue([widget, result('sample.ts')]);
    const place = { path: '/r/src/widget.ts', line: 3, column: 0 };
    for (const [query, at] of [
      ['widget.ts:4', place],
      ['src/widget.ts:4:8', { ...place, column: 7 }],
      ['/r/src/widget.ts(4,8)', { ...place, column: 7 }],
      ['widget.ts#L4', place],
      ['widget.ts:0', { ...place, line: 0 }],
    ] as const) {
      const done = searchEverywhere(sources, 'files', query);
      await popupItems();
      expect(rows()).toEqual(['widget.ts src']);
      await userEvent.keyboard('{Enter}');
      await done;
      expect(opened.at(-1)).toEqual(at);
    }
    expect(ran).toEqual([]);
    // Its line about to be typed; and one with no place, a browser's sample, opens as ever.
    const { done } = await open('files', 'sample.ts:');
    expect(rows()).toEqual(['sample.ts']);
    await userEvent.type(search(), '2');
    await userEvent.keyboard('{Enter}');
    await done;
    expect(ran).toEqual(['sample.ts']);
  });

  it('moves between the tabs with Tab and Shift+Tab, or a click, each listing its kind', async () => {
    const { done } = await open('symbols', 'wi');
    await expect
      .poll(rows)
      .toEqual(['Widget src/widget.ts:3', 'makeWidget src/widget.ts:10', 'Window /lib/dom.d.ts:1']);
    await userEvent.keyboard('{Tab}');
    expect(selectedTab()).toBe('Actions');
    expect(rows()).toEqual(['Close Widget']);
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{/Shift}');
    expect(selectedTab()).toBe('Files');
    expect(rows()).toEqual(['widget.ts', 'window.ts']);
    // Ctrl+Tab is not the popup's.
    await userEvent.keyboard('{Control>}{Tab}{/Control}');
    expect(selectedTab()).toBe('Files');
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{/Shift}{Shift>}{Tab}{/Shift}');
    expect(selectedTab()).toBe('Text');
    const tab = (label: string) =>
      [...document.querySelectorAll('.cerebro-popup__header button')].find(
        (b) => b.textContent === label,
      ) as HTMLElement;
    await userEvent.click(tab('Files'));
    expect(selectedTab()).toBe('Files');
    expect(document.activeElement).toBe(search());
    await userEvent.keyboard('{Enter}');
    await done;
    expect(ran).toEqual(['widget.ts']);
  });

  it('searches the text after typing pauses, and opens a line at its match', async () => {
    const { done } = await open('text', 'wid');
    await expect.poll(rows).toEqual(['const wid = 1;']);
    expect(host.params('search.text')).toEqual([{ path: '/r', query: 'wid' }]);
    await userEvent.keyboard('{Enter}');
    await done;
    expect(opened).toEqual([{ path: '/r/src/widget.ts', line: 4, column: 8, end: 11 }]);
  });

  it('takes only the latest answer, and none after it’s closed', async () => {
    await open('classes', 'held');
    await expect.poll(() => held.size).toBe(1);
    await userEvent.type(search(), 'x');
    await expect.poll(() => host.params('index.symbols').length).toBe(5);
    (held.get('held') as () => void)();
    held.clear();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rows()).toEqual([]);
    // Text typed then closed before the search runs asks for nothing.
    await userEvent.click(
      [...document.querySelectorAll('.cerebro-popup__header button')].find(
        (b) => b.textContent === 'Text',
      ) as HTMLElement,
    );
    await userEvent.keyboard('{Escape}');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(host.params('search.text')).toEqual([]);
  });

  it('ignores a text answer for a query since changed', async () => {
    const { done } = await open('text', 'held');
    await expect.poll(() => held.size).toBe(1);
    await userEvent.type(search(), 'x');
    await expect.poll(rows).toEqual(['const heldx = 1;']);
    (held.get('held') as () => void)();
    held.clear();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rows()).toEqual(['const heldx = 1;']);
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('lists nothing from the host when it fails', async () => {
    failing = true;
    const { done } = await open('all', 'wi');
    await expect.poll(() => host.params('index.symbols').length).toBe(4);
    expect(rows()).toEqual(['[Files]', 'widget.ts', 'window.ts', '[Actions]', 'Close Widget']);
    await userEvent.click(
      [...document.querySelectorAll('.cerebro-popup__header button')].find(
        (b) => b.textContent === 'Text',
      ) as HTMLElement,
    );
    await expect.poll(() => host.params('search.text').length).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector('.cerebro-popup__empty')?.textContent).toBe('Nothing found');
    await userEvent.keyboard('{Escape}');
    await done;
    expect(ran).toEqual([]);
  });

  it('lists the settings found after the actions, in Actions and in All', async () => {
    actions = ['Zoom In'];
    for (const tab of ['actions', 'all'] as const) {
      const { done } = await open(tab);
      await userEvent.keyboard('zoom');
      await expect.poll(popupItems).toEqual(['Zoom In', 'Zoomed']);
      await userEvent.keyboard('{Escape}');
      await done;
    }
    actions = ['Close Widget', 'Undo'];
  });

  it('lists an action first by its abbreviation, typed in full', async () => {
    const undo = { ...result('Undo'), abbreviations: ['Wi', 'x'] };
    const given = { ...sources, actions: () => [result('Close Widget'), undo] };
    for (const [tab, listed] of [
      ['actions', ['Undo', 'Close Widget']],
      ['all', ['[Top Hit]', 'Undo', '[Classes]']],
    ] as const) {
      const done = searchEverywhere(given, tab);
      await popupItems();
      await userEvent.keyboard('w');
      await expect.poll(rows).not.toContain('Undo');
      await userEvent.keyboard('i');
      await expect.poll(() => rows().slice(0, listed.length)).toEqual(listed);
      await userEvent.keyboard('{Escape}');
      await done;
    }
  });

  it('lists the actions as they were when it opened, not as its own field changes them', async () => {
    const { done } = await open('actions');
    // As the Edit commands, which are off once the focus is in the popup's field.
    actions = [];
    await userEvent.type(search(), 'o');
    expect(rows()).toEqual(['Undo', 'Close Widget']);
    await userEvent.keyboard('{Escape}');
    await done;
  });

  it('lists only files and actions with no worktree open', async () => {
    workspace.close('/r');
    try {
      await open('all', 'wi');
      expect(rows()).toEqual(['[Files]', 'widget.ts', 'window.ts', '[Actions]', 'Close Widget']);
      expect(host.asked).toEqual([]);
    } finally {
      workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    }
  });
});
