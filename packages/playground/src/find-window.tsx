// The Find tool window, as IntelliJ's: what Find in Files found, opened there ("Open in Find
// Window"), as a tree of folders, files and lines, each with how many matches it holds, and the
// selected line's file beside it (Preview Source). A double click or Enter on a line opens its file
// there, as Next and Previous Occurrence do (occurrences.ts), from anywhere. Each search is a tab
// in the window's header; a new one takes the selected tab's place unless that's pinned, or Find in
// Files' "Open results in new tab" is ticked (`UsageViewContentManagerImpl.addContent`). The window
// is registered the first time it's used, as IntelliJ's appears.

import { onCleanup } from '@cerebro-ide/jsx';
import { signal, untracked } from '@cerebro-ide/reactive';
import { ToolTabs } from '@cerebro-ide/ui-layout';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active } from './environments.js';
import { placeOf, Preview, type TextMatch } from './find.js';
import { icon } from './icons.js';
import { provideOccurrences, treeOccurrences } from './occurrences.js';

/** A search's lines, as the Find window shows them. */
export interface Occurrences {
  /** The worktree searched. */
  worktree: string;
  /** Its tab's name, what was searched for: "Occurrences of 'shape'". */
  tab: string;
  /** What was searched for, and where: "Occurrences of 'shape' in Project". */
  title: string;
  matches: readonly TextMatch[];
  /** Whether the search stopped at its limit, with more to find. */
  limited: boolean;
}

type Item =
  | { kind: 'folder'; key: string; name: string; count: number; children: Item[] }
  | { kind: 'file'; key: string; name: string; count: number; children: Item[] }
  | { kind: 'line'; key: string; match: TextMatch };

/** A search in a tab of its own. */
interface Search extends Occurrences {
  id: number;
  /** Kept when another search is shown: IntelliJ's Pin Tab. */
  pinned: boolean;
}

/** A worktree's searches, in their tabs' order, and the selected one's id. */
interface Searches {
  list: readonly Search[];
  selected: number;
}

/** Each worktree's searches. */
const shown = signal<ReadonlyMap<string, Searches>>(new Map());
let lastId = 0;

const setSearches = (worktree: string, searches: Searches | undefined) => {
  const all = new Map(shown.peek());
  if (searches && searches.list.length > 0) all.set(worktree, searches);
  else all.delete(worktree);
  shown.set(all);
};

/** The worktree's selected search. */
const selectedIn = (searches: Searches | undefined) =>
  searches?.list.find((search) => search.id === searches.selected);

/**
 * Shows a search's lines in the Find window: in the selected tab's place, as IntelliJ's, unless
 * it's pinned or `newTab` (Find in Files' "Open results in new tab"); else in a tab after the rest.
 */
export function showOccurrences(occurrences: Occurrences, newTab = false): void {
  const searches = shown.peek().get(occurrences.worktree);
  const search: Search = { ...occurrences, id: ++lastId, pinned: false };
  const current = selectedIn(searches);
  const list =
    !current || current.pinned || newTab
      ? [...(searches?.list ?? []), search]
      : (searches as Searches).list.map((s) => (s === current ? search : s));
  setSearches(occurrences.worktree, { list, selected: search.id });
}

/** Whether the selected line's file shows beside the tree: IntelliJ's Preview Source, on at first. */
const PREVIEW_KEY = 'cerebro.find.preview';
const previewing = signal(readPreview());

/** Preview Source as kept; on where it can't be read. */
export function readPreview(): boolean {
  try {
    return localStorage.getItem(PREVIEW_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** Preview Source: whether it shows, and turning it on or off, kept in the browser's storage. */
export const preview = {
  on: (): boolean => previewing.get(),
  toggle(): void {
    previewing.set(!previewing.peek());
    try {
      localStorage.setItem(PREVIEW_KEY, String(previewing.peek()));
    } catch {
      // Not kept: it still applies until the page is reloaded.
    }
  },
};

/** What a Find tab's menu acts on: its worktree and its search. */
export interface FindTabContext {
  worktree: string;
  id: number;
}

/** A Find tab's search, by its menu's context. */
function searchOf(context: FindTabContext): { searches: Searches; search: Search } | undefined {
  const searches = shown.peek().get(context.worktree);
  const search = searches?.list.find((s) => s.id === context.id);
  return searches && search ? { searches, search } : undefined;
}

/** Pin Tab: whether the tab's search is pinned, and pinning or unpinning it. */
export const pinning = {
  pinned: (context: FindTabContext): boolean => searchOf(context)?.search.pinned ?? false,
  toggle(context: FindTabContext): void {
    const found = searchOf(context);
    if (!found) return;
    const list = found.searches.list.map((s) =>
      s === found.search ? { ...s, pinned: !s.pinned } : s,
    );
    setSearches(context.worktree, { ...found.searches, list });
  },
};

/** Closes a Find tab: the one after it is selected, else the one before, as IntelliJ's. */
export function closeSearch(context: FindTabContext): void {
  const found = searchOf(context);
  if (!found) return;
  const { searches, search } = found;
  const at = searches.list.indexOf(search);
  const list = searches.list.filter((s) => s !== search);
  const next = list[Math.min(at, list.length - 1)];
  setSearches(context.worktree, {
    list,
    selected: searches.selected === search.id && next ? next.id : searches.selected,
  });
}

/**
 * Close Other Tabs: every search but the tab's closed, pinned ones too, and the tab selected, as
 * IntelliJ's `ToolWindowCloseOtherTabsAction` (a pinned tab is still closeable).
 */
export function closeOtherSearches(context: FindTabContext): void {
  const found = searchOf(context);
  if (found) setSearches(context.worktree, { list: [found.search], selected: found.search.id });
}

/** Close All Tabs: every search closed, as IntelliJ's `ToolWindowCloseAllTabsAction`. */
export function closeAllSearches(context: FindTabContext): void {
  setSearches(context.worktree, undefined);
}

/** The menu on a Find tab. */
export const FIND_TAB_MENU = 'find/tab';

/**
 * The Find window's commands: Preview Source, and its tabs' Close Tab, Close All Tabs, Close Other
 * Tabs and Pin Tab, in the order of IntelliJ's tab menu (`ToolWindowContentUi`).
 */
export function setupFindWindow({ commands, menus }: Pick<MenuServices, 'commands' | 'menus'>) {
  commands.register({
    id: 'find.preview',
    label: 'Preview Source',
    checked: () => preview.on(),
    run: () => {
      preview.toggle();
    },
  });
  const tab = (c: unknown) => c as FindTabContext | undefined;
  commands.register({
    id: 'find.pinTab',
    label: 'Pin Tab',
    enabled: (c) => tab(c) !== undefined,
    checked: (c) => {
      const context = tab(c);
      return context !== undefined && pinning.pinned(context);
    },
    run: (c) => {
      pinning.toggle(tab(c) as FindTabContext);
    },
  });
  commands.register({
    id: 'find.closeTab',
    label: 'Close Tab',
    enabled: (c) => tab(c) !== undefined,
    run: (c) => {
      closeSearch(tab(c) as FindTabContext);
    },
  });
  commands.register({
    id: 'find.closeAllTabs',
    label: 'Close &All Tabs',
    enabled: (c) => tab(c) !== undefined,
    run: (c) => {
      closeAllSearches(tab(c) as FindTabContext);
    },
  });
  commands.register({
    id: 'find.closeOtherTabs',
    label: 'Close &Other Tabs',
    enabled: (c) => {
      const context = tab(c);
      const found = context && searchOf(context);
      return found !== undefined && found.searches.list.length > 1;
    },
    run: (c) => {
      closeOtherSearches(tab(c) as FindTabContext);
    },
  });
  for (const command of ['find.closeTab', 'find.closeAllTabs', 'find.closeOtherTabs']) {
    menus.contribute({ menu: FIND_TAB_MENU, item: { command }, group: 'a' });
  }
  menus.contribute({ menu: FIND_TAB_MENU, item: { command: 'find.pinTab' }, group: 'b' });
}

/** The Find window's tabs, in its header: the active worktree's searches. */
export function FindTabs(props: { contextMenu: (event: MouseEvent, tab: FindTabContext) => void }) {
  return () => {
    const env = active();
    const searches = env && shown.get().get(env.id);
    if (!env || !searches) return null;
    return (
      <ToolTabs
        tabs={() =>
          searches.list.map((search) => {
            const context = { worktree: env.id, id: search.id };
            return {
              id: String(search.id),
              title: search.tab,
              ...(search.pinned ? { icon: () => icon('pin') } : {}),
              active: search.id === searches.selected,
              select: () => {
                setSearches(env.id, { ...searches, selected: search.id });
              },
              close: () => {
                closeSearch(context);
              },
              contextMenu: (event: MouseEvent) => {
                props.contextMenu(event, context);
              },
            };
          })
        }
      />
    );
  };
}

const matchesIn = (lines: readonly TextMatch[]) =>
  lines.reduce((sum, line) => sum + line.ranges.length, 0);

/** "3 matches", as IntelliJ counts a node's. */
const count = (n: number) => `${String(n)} ${n === 1 ? 'match' : 'matches'}`;

/**
 * The lines as a tree: a node per folder (its path within the worktree, as IntelliJ's flattened
 * folders), then per file, then per line, in the order found (by path, then line).
 */
export function occurrencesTree(worktree: string, matches: readonly TextMatch[]): Item[] {
  const relative = (path: string) =>
    path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : path;
  const folders = new Map<string, Map<string, TextMatch[]>>();
  for (const match of matches) {
    const path = relative(match.path);
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const files = folders.get(folder) ?? new Map<string, TextMatch[]>();
    files.set(match.path, [...(files.get(match.path) ?? []), match]);
    folders.set(folder, files);
  }
  const fileItems = (files: Map<string, TextMatch[]>): Item[] =>
    [...files].map(([path, lines]) => ({
      kind: 'file',
      key: `file:${path}`,
      name: path.split('/').at(-1) as string,
      count: matchesIn(lines),
      children: lines.map((match) => ({
        kind: 'line',
        key: `line:${path}:${String(match.line)}`,
        match,
      })),
    }));
  // The worktree's own files at the top, as IntelliJ lists them after its folders: not nested.
  return [...folders].flatMap(([folder, files]): Item[] =>
    folder === ''
      ? fileItems(files)
      : [
          {
            kind: 'folder',
            key: `folder:${folder}`,
            name: folder,
            count: matchesIn([...files.values()].flat()),
            children: fileItems(files),
          },
        ],
  );
}

/** A line found: its number, then its text with the matches bold. */
function Line(props: { match: TextMatch }) {
  const { text, ranges } = props.match;
  const indent = text.length - text.trimStart().length;
  const parts: (string | Node)[] = [];
  let at = indent;
  for (const [from, to] of ranges) {
    if (from < at) continue;
    parts.push(
      text.slice(at, from),
      <b class="playground-occurrences__match">{text.slice(from, to)}</b>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return [
    <span class="playground-occurrences__number">{String(props.match.line + 1)}</span>,
    <span class="playground-occurrences__text">{parts}</span>,
  ];
}

/** The active worktree's last search, as a tree; `open` opens a line's file there. */
export function FindView(props: {
  open: (at: { path: string; line: number; column: number }) => void;
}) {
  return (
    <div class="playground-occurrences">
      {() => {
        const env = active();
        const occurrences = selectedIn(env && shown.get().get(env.id));
        if (!occurrences) return <p class="playground-project__empty">Nothing searched</p>;
        // Made without tracking: the tree's model reads and writes its own state as it's made.
        return untracked(() => <Results occurrences={occurrences} open={props.open} />);
      }}
    </div>
  );
}

/** A search's lines, as a tree, under its title and count. */
function Results(props: {
  occurrences: Occurrences;
  open: (at: { path: string; line: number; column: number }) => void;
}) {
  const { occurrences } = props;
  const roots = occurrencesTree(occurrences.worktree, occurrences.matches);
  const model = new TreeModel<Item>({
    // Lines are leaves, never asked for children.
    children: (item) =>
      item === undefined ? roots : (item as Exclude<Item, { kind: 'line' }>).children,
    key: (item) => item.key,
    isLeaf: (item) => item.kind === 'line',
  });
  // Every folder and file open, as IntelliJ's results are.
  const expand = (items: Item[]) => {
    for (const item of items) {
      if (item.kind === 'line') continue;
      model.expand(item);
      expand(item.children);
    }
  };
  expand(roots);
  const openLine = (item: Item) => {
    const { match } = item as Extract<Item, { kind: 'line' }>;
    props.open({ path: match.path, line: match.line, column: match.ranges[0]?.[0] ?? 0 });
  };
  // Its lines, for Next and Previous Occurrence.
  onCleanup(
    provideOccurrences(
      'find',
      treeOccurrences(model, (item) => item.kind === 'line', openLine),
    ),
  );
  const files = new Set(occurrences.matches.map((m) => m.path)).size;
  const plus = occurrences.limited ? '+' : '';
  /** The line selected, the lead's if several are: the preview's. */
  const selectedLine = () => {
    const lines = model.selectedNodes.filter((item) => item.kind === 'line');
    return lines.find((item) => item.key === model.selected) ?? lines[0];
  };
  return [
    <div class="playground-occurrences__title">
      {occurrences.title}
      <span class="playground-occurrences__count">
        {`${count(matchesIn(occurrences.matches))}${plus} in ${String(files)}${plus} file${files === 1 ? '' : 's'}`}
      </span>
    </div>,
    <div class="playground-occurrences__body">
      <div class="playground-occurrences__tree">
        <TreeView
          model={model}
          label={occurrences.title}
          row={(item) =>
            item.kind === 'line' ? (
              <Line match={item.match} />
            ) : (
              [
                <span class="playground-occurrences__name">{item.name}</span>,
                <span class="playground-occurrences__count">{count(item.count)}</span>,
              ]
            )
          }
          openSelected
          onOpen={openLine}
        />
      </div>
      {() => {
        if (!preview.on()) return null;
        const line = selectedLine();
        // Each line's own: the preview opens at it.
        return (
          <div class="playground-occurrences__preview">
            {line ? (
              untracked(() => <Preview at={placeOf(line.match)} />)
            ) : (
              <p class="playground-project__empty">Select a line to preview it</p>
            )}
          </div>
        );
      }}
    </div>,
  ];
}
