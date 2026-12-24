// The Find tool window, as IntelliJ's: what Find in Files found, opened there ("Open in Find
// Window"), as a tree of folders, files and lines, each with how many matches it holds, and the
// selected line's file beside it (Preview Source). A double click or Enter on a line opens its file
// there, as Next and Previous Occurrence do (occurrences.ts), from anywhere. Each search is a tab
// in the window's header; a new one takes the selected tab's place unless that's pinned, or Find in
// Files' "Open results in new tab" is ticked (`UsageViewContentManagerImpl.addContent`). The window
// is registered the first time it's used, as IntelliJ's appears.

import { onCleanup, type Child } from '@cerebro-ide/jsx';
import { effect, signal, untracked } from '@cerebro-ide/reactive';
import { ToolTabs } from '@cerebro-ide/ui-layout';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active } from './environments.js';
import { placeOf, Preview, type TextMatch, type UsageType } from './find.js';
import { fileIcon, folderIcon } from './file-icons.js';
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
  /** What they're counted as; matches, if not given. */
  noun?: Noun;
  /** Searches again, for its tab's Rerun; nothing where it can't be, having said why. */
  again?: () => Promise<Occurrences | undefined>;
}

type Item =
  | { kind: 'type'; key: string; name: string; count: number; children: Item[] }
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

/** Searches the active worktree's selected tab's again, its lines in its place, pinned as it was. */
async function rerun(): Promise<void> {
  const worktree = (active() as { id: string }).id;
  // Enabled only for one that can be.
  const search = selectedIn(shown.peek().get(worktree)) as Search & Pick<Required<Search>, 'again'>;
  const found = await search.again();
  // Closed meanwhile, or another search in its place.
  const searches = shown.peek().get(worktree);
  if (!found || !searches?.list.includes(search)) return;
  const list = searches.list.map((s) => (s === search ? { ...s, ...found } : s));
  setSearches(worktree, { ...searches, list });
}

/** An option of the window's as kept in the browser's storage; `other` where it can't be read. */
export function readOption(key: string, other: boolean): boolean {
  try {
    const kept = localStorage.getItem(key);
    return kept === null ? other : kept === 'true';
  } catch {
    return other;
  }
}

/** An option of the window's, kept in the browser's storage: whether it's on, read reactively. */
function option(key: string, atFirst: boolean) {
  const on = signal(readOption(key, atFirst));
  return {
    on: (): boolean => on.get(),
    toggle(): void {
      on.set(!on.peek());
      try {
        localStorage.setItem(key, String(on.peek()));
      } catch {
        // Not kept: it still applies until the page is reloaded.
      }
    },
  };
}

/** Whether the selected line's file shows beside the tree: IntelliJ's Preview Source, on at first. */
export const preview = option('cerebro.find.preview', true);
/** Whether selecting a line opens its file, the focus left in the tree; off at first. */
export const toSource = option('cerebro.find.toSource', false);

/**
 * How the lines are grouped, as IntelliJ's Group By in its usage view (`UsageViewSettings`, read
 * from its source): by their folder's path (Group by Directory, on at first), by each folder in
 * turn (Directory Structure, off at first), not both, or neither (files alone). Kept in the
 * browser's storage, for every repository.
 */
export type Grouping = 'directory' | 'structure' | 'none';
const GROUPING_KEY = 'cerebro.find.groupBy';
const grouping = signal(readGrouping());

/** The grouping as kept; Group by Directory where it can't be read. */
export function readGrouping(): Grouping {
  try {
    const kept = localStorage.getItem(GROUPING_KEY);
    return kept === 'structure' || kept === 'none' ? kept : 'directory';
  } catch {
    return 'directory';
  }
}

/** Turns a grouping on, or off (to none), as IntelliJ's toggles, which turn the other off. */
function toggleGrouping(which: Exclude<Grouping, 'none'>): void {
  grouping.set(grouping.peek() === which ? 'none' : which);
  try {
    localStorage.setItem(GROUPING_KEY, grouping.peek());
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
}

/**
 * Whether a symbol's usages are grouped by what they do first, IntelliJ's Usage Type; on at first,
 * as its is (from memory, a claim).
 */
export const byType = option('cerebro.find.byType', true);

/** The groups, in their order: what changes the symbol first, what only names it last. */
const USAGE_TYPES: readonly (readonly [UsageType, string])[] = [
  ['write', 'Writes'],
  ['call', 'Calls'],
  ['read', 'Reads and references'],
  ['import', 'Imports'],
];

/** The Find window's Group By menu, from the button in its header. */
export const FIND_GROUP_BY = 'find/groupBy';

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
  commands.register({
    id: 'find.autoscrollToSource',
    label: 'Navigate with Single Click',
    checked: () => toSource.on(),
    run: () => {
      toSource.toggle();
    },
  });
  commands.register({
    id: 'find.rerun',
    label: 'Rerun',
    enabled: () => {
      const env = active();
      return selectedIn(env && shown.get().get(env.id))?.again !== undefined;
    },
    run: rerun,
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
  // In IntelliJ's order, by their texts (`UsageViewImpl.sortGroupingActions`).
  commands.register({
    id: 'find.groupByDirectoryStructure',
    label: 'Directory Structure',
    checked: () => grouping.get() === 'structure',
    run: () => {
      toggleGrouping('structure');
    },
  });
  commands.register({
    id: 'find.groupByDirectory',
    label: 'Group by Directory',
    checked: () => grouping.get() === 'directory',
    run: () => {
      toggleGrouping('directory');
    },
  });
  commands.register({
    id: 'find.groupByUsageType',
    label: 'Usage Type',
    checked: () => byType.on(),
    run: () => {
      byType.toggle();
    },
  });
  menus.contribute({ menu: FIND_GROUP_BY, item: { heading: 'Group By' }, group: 'a' });
  for (const command of [
    'find.groupByDirectoryStructure',
    'find.groupByDirectory',
    'find.groupByUsageType',
  ]) {
    menus.contribute({ menu: FIND_GROUP_BY, item: { command }, group: 'a' });
  }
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

/** What's counted, one and several. */
type Noun = readonly [one: string, several: string];

/** "3 matches", as IntelliJ counts a node's. */
const count = (n: number, [one, several]: Noun) => `${String(n)} ${n === 1 ? one : several}`;

/**
 * The lines as a tree, in the order found (by path, then line): per file, then per line, the files
 * grouped as `by` says. By directory, a node per folder (its path within the worktree, as
 * IntelliJ's flattened folders); by structure, a node per folder in each, nested. Not grouped, a
 * file's name is its path within the worktree (Claude's choice: the names alone can repeat). The
 * worktree's own files are at the top level, after the folders found before them.
 */
export function occurrencesTree(
  worktree: string,
  matches: readonly TextMatch[],
  by: Grouping = 'directory',
  /** Before each node's key: its usage type's, as each has its own nodes. */
  under = '',
): Item[] {
  const relative = (path: string) =>
    path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : path;
  const files = new Map<string, TextMatch[]>();
  for (const match of matches) {
    const lines = files.get(match.path);
    if (lines) lines.push(match);
    else files.set(match.path, [match]);
  }
  const fileItem = (path: string, lines: TextMatch[]): Item => ({
    kind: 'file',
    key: `${under}file:${path}`,
    name: by === 'none' ? relative(path) : (path.split('/').at(-1) as string),
    count: matchesIn(lines),
    children: lines.map((match) => ({
      kind: 'line',
      key: `${under}line:${path}:${String(match.line)}`,
      match,
    })),
  });
  type Folder = Extract<Item, { kind: 'folder' }>;
  const roots: Item[] = [];
  const folders = new Map<string, Folder>();
  /** The folder's node, made under its parent (or the top) the first time. */
  const folderOf = (path: string): Folder => {
    const made = folders.get(path);
    if (made) return made;
    const parent =
      by === 'structure' && path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const folder: Folder = {
      kind: 'folder',
      key: `${under}folder:${path}`,
      name: by === 'structure' ? path.slice(parent === '' ? 0 : parent.length + 1) : path,
      count: 0,
      children: [],
    };
    (parent === '' ? roots : folderOf(parent).children).push(folder);
    folders.set(path, folder);
    return folder;
  };
  for (const [path, lines] of files) {
    const within = relative(path);
    const folder =
      by !== 'none' && within.includes('/') ? within.slice(0, within.lastIndexOf('/')) : '';
    if (folder === '') {
      roots.push(fileItem(path, lines));
      continue;
    }
    folderOf(folder).children.push(fileItem(path, lines));
    // Its count, and each folder's above it.
    for (let at = folder; ; at = at.slice(0, at.lastIndexOf('/'))) {
      (folders.get(at) as Folder).count += matchesIn(lines);
      if (by !== 'structure' || !at.includes('/')) break;
    }
  }
  return roots;
}

/**
 * A symbol's usages as a tree: a node per usage type that has any, each with its lines as
 * `occurrencesTree` has them. A line with several types is under each, with that one's matches.
 */
export function usagesTree(worktree: string, matches: readonly TextMatch[], by: Grouping): Item[] {
  return USAGE_TYPES.flatMap(([type, name]): Item[] => {
    const lines = matches.flatMap((match): TextMatch[] => {
      const ranges = match.ranges.filter((_, i) => match.uses?.[i] === type);
      return ranges.length === 0 ? [] : [{ ...match, ranges }];
    });
    if (lines.length === 0) return [];
    const key = `type:${type}/`;
    const children = occurrencesTree(worktree, lines, by, key);
    return [{ kind: 'type', key, name, count: matchesIn(lines), children }];
  });
}

/** A line found: its number, then its text with the matches bold, and what's said of it. */
function Line(props: { match: TextMatch }) {
  const { text, ranges, note } = props.match;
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
    ...(note === undefined ? [] : [<span class="playground-occurrences__count">{note}</span>]),
  ];
}

/** Opens a file at a line; `focus` false, the focus left where it is. */
export type OpenLine = (
  at: { path: string; line: number; column: number },
  focus?: boolean,
) => void;

/** The active worktree's last search, as a tree; `open` opens a line's file there. */
export function FindView(props: { open: OpenLine }) {
  return (
    <div class="playground-occurrences">
      {() => {
        const env = active();
        const occurrences = selectedIn(env && shown.get().get(env.id));
        if (!occurrences) return <p class="playground-project__empty">Nothing searched</p>;
        // Made without tracking: the tree's model reads and writes its own state as it's made.
        // Made again when the grouping changes.
        const by = grouping.get();
        const typed = byType.on() && occurrences.matches.some((match) => match.uses);
        return untracked(() => (
          <Results
            window="find"
            worktree={occurrences.worktree}
            label={occurrences.title}
            matches={() => occurrences.matches}
            limited={() => occurrences.limited}
            title={(found) => [
              occurrences.title,
              <span class="playground-occurrences__count">{found}</span>,
            ]}
            noun={occurrences.noun ?? ['match', 'matches']}
            by={by}
            byType={typed}
            open={props.open}
          />
        ));
      }}
    </div>
  );
}

/** The tree's grouping, as chosen. Read reactively. */
export const groupedBy = (): Grouping => grouping.get();

/**
 * Lines found, as a tree, under a title and their count, with the selected one's file beside it: a
 * search's, or the TODO tool window's. Followed as they change, the tree's state kept.
 */
export function Results(props: {
  /** The tool window's, for Next and Previous Occurrence. */
  window: string;
  worktree: string;
  label: string;
  /** Read reactively. */
  matches: () => readonly TextMatch[];
  /** Whether there are more than those. Read reactively. */
  limited: () => boolean;
  /** The title, given the count: "3 matches in 2 files". */
  title: (found: string) => Child;
  noun: Noun;
  by: Grouping;
  /** Whether they're usages, grouped by type first. */
  byType?: boolean;
  open: OpenLine;
}) {
  const { noun } = props;
  const tree = props.byType ? usagesTree : occurrencesTree;
  let roots = tree(props.worktree, props.matches(), props.by);
  const model = new TreeModel<Item>({
    // Lines are leaves, never asked for children.
    children: (item) =>
      item === undefined ? roots : (item as Exclude<Item, { kind: 'line' }>).children,
    key: (item) => item.key,
    isLeaf: (item) => item.kind === 'line',
  });
  // Every folder and file open, as IntelliJ's results are; one closed stays so.
  const seen = new Set<string>();
  const expand = (items: Item[]) => {
    for (const item of items) {
      if (item.kind === 'line') continue;
      if (!seen.has(item.key)) model.expand(item);
      seen.add(item.key);
      expand(item.children);
    }
  };
  expand(roots);
  let first = true;
  const following = effect(() => {
    const matches = props.matches();
    if (!first) {
      roots = tree(props.worktree, matches, props.by);
      untracked(() => {
        expand(roots);
        void model.refresh();
      });
    }
    first = false;
    return undefined;
  });
  onCleanup(() => {
    following.dispose();
  });
  const openLine = (item: Item, focus = true) => {
    const { match } = item as Extract<Item, { kind: 'line' }>;
    props.open({ path: match.path, line: match.line, column: match.ranges[0]?.[0] ?? 0 }, focus);
  };
  // Navigate with Single Click: the line selected opened, the focus left in the tree; turned on, it
  // waits for the next one, as the Hierarchy window's.
  let selected = untracked(() => model.selected);
  const navigating = effect(() => {
    const key = model.selected;
    if (key === selected) return undefined;
    selected = key;
    untracked(() => {
      const item = model.rows.find((row) => row.key === key)?.node;
      if (toSource.on() && item?.kind === 'line') openLine(item, false);
    });
    return undefined;
  });
  onCleanup(() => {
    navigating.dispose();
  });
  // Its lines, for Next and Previous Occurrence.
  onCleanup(
    provideOccurrences(
      props.window,
      treeOccurrences(model, (item) => item.kind === 'line', openLine),
    ),
  );
  const found = () => {
    const matches = props.matches();
    const files = new Set(matches.map((m) => m.path)).size;
    const plus = props.limited() ? '+' : '';
    return `${count(matchesIn(matches), noun)}${plus} in ${String(files)}${plus} file${files === 1 ? '' : 's'}`;
  };
  /** The line selected, the lead's if several are: the preview's. */
  const selectedLine = () => {
    const lines = model.selectedNodes.filter((item) => item.kind === 'line');
    return lines.find((item) => item.key === model.selected) ?? lines[0];
  };
  return [
    <div class="playground-occurrences__title">{() => props.title(found())}</div>,
    <div class="playground-occurrences__body">
      <div class="playground-occurrences__tree">
        <TreeView
          model={model}
          label={props.label}
          row={(item) =>
            item.kind === 'line' ? (
              <Line match={item.match} />
            ) : (
              [
                item.kind === 'type'
                  ? null
                  : item.kind === 'file'
                    ? fileIcon(item.name)
                    : folderIcon(),
                <span class="playground-occurrences__name">{item.name}</span>,
                <span class="playground-occurrences__count">{count(item.count, noun)}</span>,
              ]
            )
          }
          openSelected
          onOpen={(item) => {
            openLine(item);
          }}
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
