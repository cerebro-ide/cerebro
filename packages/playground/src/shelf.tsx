// Putting changes aside, as IntelliJ's shelf and git's stash: the Commit tool window's Shelf and
// Stash tabs (in its header, after Commit, while there's something in them), the Git menu's
// Uncommitted Changes (Shelve Changes…, Show Shelf, Stash Changes…, Unstash Changes…), and
// Shelve Changes… in the Commit window's menu.
//
// Each tab lists its shelved lists or stashes, the latest first; each expands to its files, which
// open their diff (double click, Enter, Ctrl/Cmd+D). The shelf's lists unshelve (Ctrl/Cmd+Shift+U)
// or are deleted; stashes pop, apply, drop, or are all cleared, as IntelliJ's. The host does the
// work (`git.shelve`, `git.stash` and the rest). With several lists selected, Unshelve and Delete
// take them all, as IntelliJ's (`unshelveMultipleShelveChangeLists`, `MyShelveDeleteProvider`);
// a stash's actions want one alone, as IntelliJ's `GitSingleStashAction`.

import { formatSequence } from '@cerebro-ide/commands';
import type { Environment, Tab } from '@cerebro-ide/layout';
import { onCleanup, type Child } from '@cerebro-ide/jsx';
import { computed, ObservableMap, signal, untracked, type Signal } from '@cerebro-ide/reactive';
import { mnemonic, openDialog } from '@cerebro-ide/ui-dialog';
import { ToolTabs } from '@cerebro-ide/ui-layout';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { openContextMenu, openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import {
  ChangesView,
  changeContent,
  folderContent,
  REFRESH_MS,
  refreshChanges,
  toShelve,
  type Change,
} from './changes.js';
import { directoryTree } from './directory-tree.js';
import { diffTab, type Range } from './tab-ids.js';
import { copyPatch, createPatch, patchPaths } from './create-patch.js';
import { branchNameError } from './branch-name.js';
import { resolveConflicts } from './conflicts.js';
import { saveBeforeGit } from './documents.js';
import { active, currentHost, gitRepository, hostFor, type Host } from './environments.js';
import { folderIcon } from './file-icons.js';
import { icon } from './icons.js';
import { notificationsOf } from './notifications.js';
import { readState } from './repository-state.js';

const notifications = notificationsOf('shelf');

/** A shelved list, as the host gives it. */
export interface Shelf {
  id: string;
  commit: string;
  base: string;
  message: string;
  time: number;
  /** When it was deleted or unshelved: it's off the shelf, kept a while. */
  deleted?: number;
}

/** A stash, as the host gives it: `stash@{0}` is the latest. */
export interface Stash {
  ref: string;
  hash: string;
  parent: string;
  /**
   * What was staged, and its untracked files: commits git keeps with it, by their subjects, with
   * what each is compared with.
   */
  parts: { hash: string; subject: string; base: string }[];
  message: string;
  time: number;
}

/**
 * A row: a shelved list, the group of those recently deleted, a stash, a part of a stash (what was
 * staged, its untracked files), or a folder or a file in one, a file with what it's compared
 * between.
 */
type Item =
  | { kind: 'shelf'; shelf: Shelf }
  | { kind: 'deleted'; key: string; count: number }
  | { kind: 'stash'; stash: Stash }
  | { kind: 'folder'; key: string; name: string; count: number; children: Item[]; list: Item }
  | {
      kind: 'part';
      key: string;
      name: string;
      range: Required<Pick<Range, 'from' | 'to'>>;
      list: Item;
    }
  | { kind: 'file'; key: string; change: Change; range: Range; list: Item; under: string };

interface Lists {
  shelves: Signal<Shelf[]>;
  /** Those deleted or unshelved in the last week, the latest first. */
  deleted: Signal<Shelf[]>;
  stashes: Signal<Stash[]>;
  shelfModel: TreeModel<Item>;
  stashModel: TreeModel<Item>;
  /** What a shelved list changes. */
  changesOf: (shelf: Shelf) => Promise<Change[]>;
  /** A tree of one stash, its files under it. */
  treeOf: (stash: Stash) => TreeModel<Item>;
  refresh: () => Promise<void>;
}

/** Observable: the tabs show once a worktree's lists are first read. */
const all = new ObservableMap<string, Lists>();

/** What a shelved list's files are compared between. */
const rangeOf = ({ base, commit }: Shelf) => ({ from: base, to: commit });

const keyOf = (item: Item) =>
  item.kind === 'shelf'
    ? `shelf:${item.shelf.id}`
    : item.kind === 'stash'
      ? `stash:${item.stash.hash}`
      : item.key;

/** The Shelf tab's View Options, and Unshelve's, kept in the browser's storage: off to start with. */
const OPTIONS_KEY = 'cerebro.shelf.view';

interface ShelfOptions {
  byDirectory: boolean;
  showDeleted: boolean;
  /** What's unshelved stays on the shelf too. */
  keep: boolean;
}

/** The Shelf tab's View Options and Unshelve's, as kept. */
export function readShelfOptions(): ShelfOptions {
  try {
    const stored = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}') as Record<string, unknown>;
    const on = (option: keyof ShelfOptions) => stored[option] === true;
    return { byDirectory: on('byDirectory'), showDeleted: on('showDeleted'), keep: on('keep') };
  } catch {
    return { byDirectory: false, showDeleted: false, keep: false };
  }
}

const options = readShelfOptions();
const byDirectory = signal(options.byDirectory);
const showDeleted = signal(options.showDeleted);
const keepUnshelved = signal(options.keep);

/** Turns an option on or off, kept, and draws the shelves again. */
function setOption(option: Signal<boolean>, on: boolean): void {
  option.set(on);
  try {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({
        byDirectory: byDirectory.peek(),
        showDeleted: showDeleted.peek(),
        keep: keepUnshelved.peek(),
      } satisfies ShelfOptions),
    );
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
  for (const lists of all.values()) void lists.shelfModel.refresh();
}

type FileItem = Extract<Item, { kind: 'file' }>;

/** The files a row stands for: itself, or those under a folder. */
const filesIn = (item: Item): FileItem[] =>
  item.kind === 'file' ? [item] : item.kind === 'folder' ? item.children.flatMap(filesIn) : [];

/** The files the selected rows stand for, each once. */
const selectedFiles = (model: TreeModel<Item>): FileItem[] => [
  ...new Map(model.selectedNodes.flatMap(filesIn).map((file) => [file.key, file])).values(),
];

function listsOf(worktree: string): Lists {
  // Made where it's shown, which needn't rerun when it is.
  let lists = untracked(() => all.get(worktree));
  if (!lists) {
    const host = hostFor(worktree) as NonNullable<ReturnType<typeof hostFor>>;
    const shelves = signal<Shelf[]>([]);
    const deleted = signal<Shelf[]>([]);
    const stashes = signal<Stash[]>([]);
    /** A list's files never change: read once, when it's first expanded. */
    const read = new Map<string, Promise<Change[]>>();
    const filesOf = async (
      list: Item,
      range: Required<Pick<Range, 'from' | 'to'>>,
      under = keyOf(list),
    ): Promise<FileItem[]> => {
      const id = `${range.from}..${range.to}`;
      let files = read.get(id);
      if (!files) {
        files = host.request('git.changes', { path: worktree, ...range }) as Promise<Change[]>;
        read.set(id, files);
        files.catch(() => read.delete(id));
      }
      return (await files).map((change) => ({
        kind: 'file',
        key: `${under}:${change.path}`,
        under,
        change,
        range,
        list,
      }));
    };
    /**
     * A stash's files, then a group for each part with some, as IntelliJ's Stash tab
     * (`GitStashProvider.toChangeObjects`, read from its source): named by its subject before the
     * colon, the first letter a capital ("Index on main", "Untracked files on main").
     */
    const stashFiles = async (item: Extract<Item, { kind: 'stash' }>): Promise<Item[]> => {
      const { stash } = item;
      const parts = await Promise.all(
        stash.parts.map(async ({ hash, subject, base }) => {
          const range = { from: base, to: hash };
          const key = `${keyOf(item)}:${hash}`;
          const name = subject.split(':')[0] as string;
          const files = await filesOf(item, range, key);
          const part: Item = {
            kind: 'part',
            key,
            name: name.charAt(0).toUpperCase() + name.slice(1),
            range,
            list: item,
          };
          return files.length === 0 ? [] : [part];
        }),
      );
      return [...(await filesOf(item, { from: stash.parent, to: stash.hash })), ...parts.flat()];
    };
    /** A shelved list's files, in folders with Group By Directory. */
    const shelfFiles = async (item: Extract<Item, { kind: 'shelf' }>): Promise<Item[]> => {
      const files = await filesOf(item, rangeOf(item.shelf));
      if (!byDirectory.peek()) return files;
      return directoryTree<FileItem, Item>(files, (file) => file.change.path, {
        file: (file) => file,
        folder: ({ path, ...folder }) => ({
          kind: 'folder',
          key: `${keyOf(item)}:${path}`,
          list: item,
          ...folder,
        }),
      });
    };
    const shelfItems = (of: Signal<Shelf[]>) =>
      of.peek().map((shelf): Item => ({ kind: 'shelf', shelf }));
    const model = (lists: () => Item[]) =>
      new TreeModel<Item>({
        children: (item) => {
          if (item === undefined) return lists();
          if (item.kind === 'deleted') return shelfItems(deleted);
          if (item.kind === 'shelf') return shelfFiles(item);
          if (item.kind === 'folder') return item.children;
          if (item.kind === 'part') return filesOf(item.list, item.range, item.key);
          return stashFiles(item as Extract<Item, { kind: 'stash' }>);
        },
        key: keyOf,
        isLeaf: (item) => item.kind === 'file',
      });
    const shelfModel = model(() => {
      const count = deleted.peek().length;
      // Last, as IntelliJ's.
      return showDeleted.peek() && count > 0
        ? [...shelfItems(shelves), { kind: 'deleted', key: 'deleted', count }]
        : shelfItems(shelves);
    });
    const stashModel = model(() => stashes.peek().map((stash) => ({ kind: 'stash', stash })));
    let last = '';
    // Reads asked for: only the latest one's answer is shown.
    let reads = 0;
    lists = {
      shelves,
      deleted,
      stashes,
      shelfModel,
      stashModel,
      changesOf: async (shelf) =>
        (await filesOf({ kind: 'shelf', shelf }, rangeOf(shelf))).map(({ change }) => change),
      treeOf: (stash) => model(() => [{ kind: 'stash', stash }]),
      refresh: async () => {
        const asked = ++reads;
        const [readShelves, readStashes] = (await Promise.all([
          host.request('git.shelves', { path: worktree }),
          host.request('git.stashes', { path: worktree }),
        ])) as [Shelf[], Stash[]];
        // A later read was asked for while this one ran: it has what's newer.
        if (asked !== reads) return;
        const json = JSON.stringify([readShelves, readStashes]);
        if (json === last) return;
        last = json;
        shelves.set(readShelves.filter((shelf) => shelf.deleted === undefined));
        // The latest deleted first.
        deleted.set(
          readShelves
            .filter((shelf) => shelf.deleted !== undefined)
            .sort((a, b) => (b.deleted as number) - (a.deleted as number)),
        );
        stashes.set(readStashes);
        await Promise.all([shelfModel.refresh(), stashModel.refresh()]);
      },
    };
    all.set(worktree, lists);
  }
  return lists;
}

/** The active worktree's lists, once read. Only looked up, as `current()` in changes.tsx. */
function current(): Lists | undefined {
  const env = active();
  return env && currentHost() && gitRepository.get() ? all.get(env.id) : undefined;
}

/** The active worktree: commands that act on one are enabled only while there is one. */
const worktree = () => (active() as Environment).id;

/** Whether the active environment is a git repository the host can work on. */
const inRepository = () =>
  active() !== undefined && currentHost() !== undefined && gitRepository.get();

/**
 * Reads the active worktree's changes and lists again, and its state for the Git menu: after
 * anything changes them.
 */
export async function refreshAll(worktree: string): Promise<void> {
  await Promise.all([refreshChanges(worktree), listsOf(worktree).refresh(), readState(worktree)]);
}

type View = 'shelf' | 'stash';
type CommitTab = 'commit' | View;

/** The Commit window's tab chosen; it shows while it has something in it. */
const chosen = signal<CommitTab>('commit');

/** Whether the shelf has recently deleted lists that show. */
const deletedShown = (lists: Lists) => showDeleted.get() && lists.deleted.get().length > 0;

/** The tabs that show: Commit, then Shelf and Stash while they have something in them. */
function tabs(): CommitTab[] {
  const lists = current();
  const shown: CommitTab[] = ['commit'];
  if (lists && (lists.shelves.get().length > 0 || deletedShown(lists))) shown.push('shelf');
  if (lists && lists.stashes.get().length > 0) shown.push('stash');
  return shown;
}

/** Ctrl/Cmd+K's: the Commit tab, where the message is. */
export function showCommitTab(): void {
  chosen.set('commit');
}

const shownTab = computed<CommitTab>(() => {
  const tab = chosen.get();
  return tabs().includes(tab) ? tab : 'commit';
});

const TITLES: Readonly<Record<CommitTab, string>> = {
  commit: 'Commit',
  shelf: 'Shelf',
  stash: 'Stash',
};

/** The Commit window's tabs, in its header, while Shelf or Stash has something. */
export function CommitTabs(): Node {
  return (
    <>
      {() =>
        tabs().length === 1 ? null : (
          <ToolTabs
            tabs={() =>
              tabs().map((tab) => ({
                id: tab,
                title: TITLES[tab],
                active: shownTab.get() === tab,
                select: () => {
                  chosen.set(tab);
                },
              }))
            }
          />
        )
      }
    </>
  );
}

/** What a tab's commands get from its menus: they act on it. */
const FROM_SHELF = { source: 'shelf' };
const FROM_STASH = { source: 'stash' };

/** Which tab has the keyboard, if either. */
const focused = signal<View | undefined>(undefined);

const viewOf = (context: unknown): View | undefined => {
  const source = (context as { source?: string } | undefined)?.source;
  return source === 'shelf' || source === 'stash' ? source : focused.get();
};

const modelOf = (lists: Lists, view: View) =>
  view === 'shelf' ? lists.shelfModel : lists.stashModel;

/** The selected row in the shelf's tree, once it's read. */
function selectedInShelf(): Item | undefined {
  const { shelfModel } = current() as Lists;
  return shelfModel.rows.find((row) => row.key === shelfModel.selected)?.node;
}

/**
 * The files Show Diff shows: the one selected, or with several rows or a folder, those selected of
 * the first one's list or part, as a diff window shows one range.
 */
function toShow(view: View | undefined): FileItem[] {
  const lists = current();
  if (!lists || !view) return [];
  const files = selectedFiles(modelOf(lists, view));
  return files.filter((file) => file.under === files[0]?.under);
}

/** Opens a file's diff, through its list's files, as IntelliJ's shelf. */
function openDiff(
  open: (tab: Tab, chain?: readonly string[]) => void,
  model: TreeModel<Item>,
  file: FileItem,
): void {
  // Its row's files: a stash's own, or a part's.
  const files = (model.loaded.get(file.under) as Item[]).flatMap(filesIn);
  open(
    diffTab(file.change.path, file.range),
    files.map((each) => each.change.path),
  );
}

/** The shelved lists or stashes the selected rows are in, each once, in the tree's order. */
function selectedLists(view: View): Item[] {
  const lists = current();
  if (!lists) return [];
  const found = new Map<string, Item>();
  for (const item of modelOf(lists, view).selectedNodes) {
    const list = 'list' in item ? item.list : item;
    found.set(keyOf(list), list);
  }
  return [...found.values()];
}

/** The shelved lists the selected rows are in: those on the shelf, or the recently deleted. */
const shelvesSelected = (context: unknown, deleted: boolean): Shelf[] =>
  viewOf(context) === 'shelf'
    ? selectedLists('shelf').flatMap((item) =>
        item.kind === 'shelf' && (item.shelf.deleted !== undefined) === deleted ? [item.shelf] : [],
      )
    : [];

/** The shelf's selected lists. */
const selectedShelves = (context: unknown) => shelvesSelected(context, false);
/** The recently deleted ones selected. */
const selectedDeleted = (context: unknown) => shelvesSelected(context, true);

/** A shelved list to unshelve: whole, or some of its changes. */
interface Taken {
  shelf: Shelf;
  changes?: readonly Change[];
}

/**
 * What Unshelve takes, as IntelliJ's (its dialog's changes, the selected ones checked): each list
 * whose row is selected, whole; else the files selected in it, or in its folders.
 */
function toUnshelve(): Taken[] {
  const { shelfModel } = current() as Lists;
  return selectedShelves(FROM_SHELF).map((shelf) => {
    const key = keyOf({ kind: 'shelf', shelf });
    if (shelfModel.selectedNodes.some((node) => keyOf(node) === key)) return { shelf };
    const files = selectedFiles(shelfModel).filter((file) => keyOf(file.list) === key);
    return { shelf, changes: files.map(({ change }) => change) };
  });
}

/** The shelf's list selected, when it's the one. */
const selectedShelf = (context: unknown) => {
  const shelves = selectedShelves(context);
  return shelves.length === 1 ? shelves[0] : undefined;
};

/** The stash selected, when it's the one. */
const selectedStash = (context: unknown) => {
  const view = viewOf(context);
  const items = view === 'stash' ? selectedLists(view) : [];
  const [item] = items;
  return items.length === 1 && item?.kind === 'stash' ? item.stash : undefined;
};

/** When a list was made, as IntelliJ shows it: the date and time. */
const when = (time: number) =>
  new Date(time).toLocaleString([], {
    dateStyle: 'short',
    timeStyle: 'short',
  });

/** The shelved list whose name is being edited in its row, by its id. */
const renaming = signal<string | undefined>(undefined);

/**
 * A shelved list's name, edited in its row, as IntelliJ's Rename… (`ShelveRenameTreeCellEditor`):
 * Enter keeps the text, whatever it is; Escape, or leaving it, keeps the name, as a Swing tree's
 * editor (a claim: `JTree`'s `invokesStopCellEditing` is false unless set, not read for this tree).
 * The caret at the end (a claim: Swing's text field's). The tree has the keyboard again after.
 */
function nameField(shelf: Shelf): Node {
  let done = false;
  const finish = (field: HTMLInputElement, keep: boolean) => {
    if (done) return;
    done = true;
    const tree = field.closest<HTMLElement>('[role="tree"]');
    renaming.set(undefined);
    tree?.focus();
    if (keep) {
      void change(worktree(), 'Couldn’t Rename', 'git.renameShelf', {
        id: shelf.id,
        message: field.value,
      });
    }
  };
  return (
    <input
      class="cerebro-dialog-field__input playground-shelf__rename"
      aria-label="Name"
      spellcheck={false}
      value={shelf.message}
      ref={(field) => {
        queueMicrotask(() => {
          field.focus();
          field.setSelectionRange(field.value.length, field.value.length);
        });
      }}
      on:keydown={(event) => {
        // Its keys, not the tree's.
        event.stopPropagation();
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          finish(event.currentTarget as HTMLInputElement, event.key === 'Enter');
        }
      }}
      on:blur={(event) => {
        finish(event.currentTarget as HTMLInputElement, false);
      }}
    />
  );
}

function content(item: Item): Child {
  if (item.kind === 'file') return changeContent(item.change);
  if (item.kind === 'part') return [folderIcon(), item.name];
  if (item.kind === 'folder') return folderContent(item.name, item.count);
  if (item.kind === 'deleted') {
    return ['Recently Deleted', <span class="playground-change__folder">{item.count}</span>];
  }
  const [name, message, time] =
    item.kind === 'shelf'
      ? ['shelf', item.shelf.message, item.shelf.time]
      : ['stash', item.stash.message, item.stash.time];
  const shown = <span class="playground-shelf__message">{message}</span>;
  return [
    icon(name),
    item.kind === 'shelf'
      ? () => (renaming.get() === item.shelf.id ? nameField(item.shelf) : shown)
      : shown,
    <span class="playground-change__folder">{when(time)}</span>,
  ];
}

export interface ShelfSetup {
  /** Opens a tab in the active editor. */
  open: (tab: Tab, chain?: readonly string[]) => void;
  /** Opens a diff over a dialog. */
  openOver: (tab: Tab, chain?: readonly string[]) => void;
  /** Shows the Commit tool window. */
  show: () => void;
}

/** Says why something failed, as the Commit window does. */
const fail = (title: string) => (error: unknown) => {
  openDialog({
    title,
    content: () => <p class="cerebro-selectable">{(error as Error).message}</p>,
  });
};

/** Asks, as IntelliJ's confirmations: resolves whether the user agreed. */
async function confirm(title: string, text: string, label: string): Promise<boolean> {
  return (
    (await openDialog<true>({
      title,
      ok: { label, accept: () => true },
      content: () => <p>{text}</p>,
    }).result) === true
  );
}

/** Runs something that changes the worktree, said if it fails; then reads the lists again. */
async function changing(worktree: string, title: string, run: (host: Host) => Promise<unknown>) {
  try {
    await run(hostFor(worktree) as Host);
  } catch (error) {
    fail(title)(error);
  }
  await refreshAll(worktree);
}

/** Asks the host for each change to the worktree in turn, until one fails. */
const change = (worktree: string, title: string, method: string, ...each: object[]) =>
  changing(worktree, title, async (host) => {
    for (const params of each) await host.request(method, { path: worktree, ...params });
  });

/** Says that changes put back with conflicts are still where they were: `kept`. */
const stillThere = (title: string, kept: string) => {
  notifications.notify({ title, content: kept, type: 'warning' });
};
const WITH_CONFLICTS = 'There are pending unresolved conflicts.';

/**
 * Applies a stash. Where it conflicts with the files, the Conflicts dialog, as IntelliJ's
 * (`UnstashConflictResolver`); git then keeps a stash popped, which is said.
 */
const applyStash = (
  worktree: string,
  { ref, message }: Stash,
  options: { pop: boolean; reinstateIndex: boolean; branch?: string },
) =>
  changing(worktree, 'Couldn’t Unstash', async (host) => {
    const went = await host.request('git.unstash', { path: worktree, ref, ...options });
    if (went !== 'conflicts') return;
    const resolved = await resolveConflicts(
      worktree,
      `The changes stashed as “${message}” conflict with the files:`,
    );
    const kept = `“${message}” is still in the stash.`;
    if (!resolved) stillThere('Unstashed with conflicts', `${WITH_CONFLICTS} ${kept}`);
    else if (options.pop) stillThere('Unstashed', `It had conflicts, so ${kept}`);
  });

/** What's shelved in these lists, as the questions about them say it. */
function whose(shelves: readonly Shelf[]): string {
  const [shelf] = shelves as [Shelf];
  return shelves.length === 1
    ? `The changes shelved as “${shelf.message}”`
    : `The changes of ${String(shelves.length)} shelved lists`;
}

/** Puts recently deleted lists back on the shelf. */
const restoreShelves = (worktree: string, shelves: readonly Shelf[]) =>
  change(worktree, 'Couldn’t Restore', 'git.restoreShelf', ...shelves.map(({ id }) => ({ id })));

/** The Shelf tab's View Options menu. */
const VIEW_MENU = 'shelf/view';

/** The shelf's and stash's commands, shortcuts and menus, and the Git menu's. */
export function setupShelf(services: MenuServices, setup: ShelfSetup): void {
  const { commands, menus, keymap } = services;

  commands.register({
    id: 'vcs.shelve',
    label: 'S&helve Changes',
    icon: 'shelf',
    dialog: true,
    enabled: (c) => inRepository() && (toShelve(c)?.files.length ?? 0) > 0,
    run: (c) => shelve(toShelve(c) as NonNullable<ReturnType<typeof toShelve>>),
  });
  commands.register({
    id: 'vcs.showShelf',
    label: 'Show &Shelf',
    enabled: () => {
      const lists = current();
      return lists !== undefined && lists.shelves.get().length + lists.deleted.get().length > 0;
    },
    run: () => {
      // With only recently deleted ones, they're what there is to show.
      if ((current() as Lists).shelves.peek().length === 0) setOption(showDeleted, true);
      chosen.set('shelf');
      setup.show();
    },
  });
  // As Show Shelf: where Update Project's View saved changes… goes, after a stash.
  commands.register({
    id: 'vcs.showStash',
    label: 'Show Stash',
    enabled: () => (current()?.stashes.get().length ?? 0) > 0,
    run: () => {
      chosen.set('stash');
      setup.show();
    },
  });
  commands.register({
    id: 'vcs.stash',
    label: 'Sta&sh Changes',
    dialog: true,
    enabled: inRepository,
    run: stash,
  });
  commands.register({
    id: 'vcs.unstash',
    label: '&Unstash Changes',
    dialog: true,
    enabled: inRepository,
    run: () => unstash(setup.openOver),
  });
  commands.register({
    id: 'shelf.showDiff',
    label: 'Show &Diff',
    icon: 'diff',
    enabled: (c) => toShow(viewOf(c)).length > 0,
    run: (c) => {
      const view = viewOf(c) as View;
      const files = toShow(view);
      const file = files[0] as FileItem;
      if (files.length === 1) openDiff(setup.open, modelOf(current() as Lists, view), file);
      else
        setup.open(
          diffTab(file.change.path, file.range),
          files.map((each) => each.change.path),
        );
    },
  });
  commands.register({
    id: 'shelf.unshelve',
    label: '&Unshelve',
    dialog: true,
    enabled: (c) => selectedShelves(c).length > 0,
    run: () => unshelve(worktree(), toUnshelve()),
  });
  // As IntelliJ's (`UnshelveSilentlyAction`, read from its source), first in the Shelf tab's
  // toolbar: the same, without asking.
  commands.register({
    id: 'shelf.unshelveSilently',
    label: 'Unshelve Silently',
    icon: 'unshelveSilent',
    enabled: (c) => selectedShelves(c).length > 0,
    run: () => unshelveTaken(worktree(), toUnshelve()),
  });
  // The Shelf tab's toolbar's, as IntelliJ's (`ShelvedChangesToolbar`).
  for (const [id, label, icon, act] of [
    ['shelf.expandAll', 'Expand All', 'expandAll', (model: TreeModel<Item>) => model.expandAll()],
    [
      'shelf.collapseAll',
      'Collapse All',
      'collapseAll',
      (model: TreeModel<Item>) => {
        model.collapseAll();
      },
    ],
  ] as const) {
    commands.register({
      id,
      label,
      icon,
      enabled: (c) => viewOf(c) !== undefined,
      run: (c) => act(modelOf(current() as Lists, viewOf(c) as View)),
    });
  }
  // Kept among the recently deleted, a list goes without asking, and Undo puts it back, as
  // IntelliJ's; one that's there goes for good, once agreed.
  commands.register({
    id: 'shelf.delete',
    label: '&Delete',
    enabled: (c) => selectedShelves(c).length + selectedDeleted(c).length > 0,
    run: async (c) => {
      const shelves = selectedShelves(c);
      const forGood = selectedDeleted(c);
      const path = worktree();
      if (forGood.length > 0) {
        const text = `Delete ${whose(forGood).replace(/^T/, 't')} for good?`;
        if (!(await confirm('Delete Shelved Changes', text, 'Delete'))) return;
      }
      await changing(path, 'Couldn’t Delete', async (host) => {
        for (const { id } of [...shelves, ...forGood]) {
          await host.request('git.deleteShelf', { path, id });
        }
        if (shelves.length === 0) return;
        notifications.notify({
          title: 'Shelved changes deleted',
          content: `${whose(shelves)} can be put back for a week, from the shelf’s Recently Deleted.`,
          actions: [
            {
              label: 'Undo',
              run: () => void restoreShelves(path, shelves),
            },
          ],
        });
      });
    },
  });
  commands.register({
    id: 'shelf.restore',
    label: 'Restore',
    visible: (c) => selectedDeleted(c).length > 0,
    enabled: (c) => selectedDeleted(c).length > 0,
    run: (c) => restoreShelves(worktree(), selectedDeleted(c)),
  });
  // View Options, as the Commit tab's.
  for (const [id, label, option] of [
    ['shelf.groupByDirectory', 'Directory', byDirectory],
    ['shelf.showDeleted', 'Recently Deleted', showDeleted],
  ] as const) {
    commands.register({
      id,
      label,
      checked: () => option.get(),
      // From its menu: elsewhere the name alone doesn't say what it does.
      enabled: (c) => viewOf(c) === 'shelf',
      run: () => {
        setOption(option, !option.peek());
      },
    });
  }
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Group By' }, group: 'a' });
  menus.contribute({ menu: VIEW_MENU, item: { command: 'shelf.groupByDirectory' }, group: 'a' });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Show' }, group: 'b' });
  menus.contribute({ menu: VIEW_MENU, item: { command: 'shelf.showDeleted' }, group: 'b' });
  // Rename…, as IntelliJ's (ShelvedChanges.Rename): the one list selected, its name edited in its
  // row.
  commands.register({
    id: 'shelf.rename',
    label: 'Rena&me…',
    enabled: (c) => selectedShelf(c) !== undefined,
    run: (c) => {
      renaming.set((selectedShelf(c) as Shelf).id);
    },
  });
  // Create Patch… and Copy as Patch to Clipboard, as IntelliJ's shelf (ShelvedChangesPopupMenu,
  // after Show Diff): the selected file's changes, or all its list's; under the list's message
  // (`extractCommitMessage`, the shelved list's description).
  for (const [id, label, make] of [
    ['shelf.createPatch', 'Create Patch…', createPatch],
    ['shelf.copyPatch', 'Copy as Patch to Clipboard', copyPatch],
  ] as const) {
    commands.register({
      id,
      label,
      enabled: (c) => selectedShelf(c) !== undefined,
      run: async (c) => {
        const shelf = selectedShelf(c) as Shelf;
        const item = selectedInShelf() as Item;
        const path = worktree();
        const host = hostFor(path) as Host;
        const range = { from: shelf.base, to: shelf.commit };
        const some = filesIn(item);
        const files = some.length > 0 ? some.flatMap((f) => patchPaths(f.change)) : undefined;
        const changed =
          files ??
          ((await host.request('git.changes', { path, ...range })) as Change[]).flatMap(patchPaths);
        await make({
          host,
          worktree: path,
          ...range,
          ...(files === undefined ? {} : { files }),
          changed,
          message: shelf.message,
        });
      },
    });
  }
  const unstashing = (id: string, label: string, pop: boolean) => {
    commands.register({
      id,
      label,
      enabled: (c) => selectedStash(c) !== undefined,
      run: async (c) => {
        await applyStash(worktree(), selectedStash(c) as Stash, { pop, reinstateIndex: false });
      },
    });
  };
  unstashing('stash.pop', '&Pop', true);
  unstashing('stash.apply', '&Apply', false);
  commands.register({
    id: 'stash.drop',
    label: '&Drop',
    enabled: (c) => selectedStash(c) !== undefined,
    run: async (c) => {
      await dropStash(worktree(), selectedStash(c) as Stash);
    },
  });
  commands.register({
    id: 'stash.clear',
    label: '&Clear',
    enabled: (c) => viewOf(c) === 'stash' && (current()?.stashes.get().length ?? 0) > 0,
    run: async () => {
      await clearStashes(worktree());
    },
  });

  // IntelliJ's shortcuts.
  keymap?.bindDefault('Mod+D', 'shelf.showDiff');
  keymap?.bindDefault('Mod+Shift+U', 'shelf.unshelve');
  keymap?.bindDefault('Mod+Alt+U', 'shelf.unshelveSilently');
  keymap?.bindDefault('Delete', 'shelf.delete');
  keymap?.bindDefault('Delete', 'stash.drop');

  // IntelliJ's Git menu, after View and Navigate: Commit…, then Uncommitted Changes.
  menus.contribute({ menu: 'main', item: { submenu: 'main/git', label: '&Git' }, order: 7 });
  menus.contribute({ menu: 'main/git', item: { command: 'changes.commit' }, group: 'a' });
  menus.contribute({
    menu: 'main/git',
    item: { submenu: 'main/git/uncommitted', label: '&Uncommitted Changes' },
    group: 'b',
  });
  const add = (menu: string, command: string, group: string) => {
    menus.contribute({ menu, item: { command }, group });
  };
  add('main/git/uncommitted', 'vcs.shelve', 'a');
  add('main/git/uncommitted', 'vcs.showShelf', 'a');
  add('main/git/uncommitted', 'vcs.stash', 'b');
  add('main/git/uncommitted', 'vcs.unstash', 'b');
  add('changes/item', 'vcs.shelve', 'b');
  add('shelf/item', 'shelf.unshelve', 'a');
  add('shelf/item', 'shelf.restore', 'a');
  add('shelf/item', 'shelf.showDiff', 'a');
  add('shelf/item', 'shelf.createPatch', 'a');
  add('shelf/item', 'shelf.copyPatch', 'a');
  // Rename… before Delete, as IntelliJ's (ShelvedChangesPopupMenu).
  add('shelf/item', 'shelf.rename', 'b');
  add('shelf/item', 'shelf.delete', 'b');
  add('stash/item', 'shelf.showDiff', 'a');
  add('stash/item', 'stash.pop', 'b');
  add('stash/item', 'stash.apply', 'b');
  add('stash/item', 'stash.drop', 'c');
  add('stash/item', 'stash.clear', 'c');
}

/** A dialog's files, each with a checkbox: those `checked`, by their paths. */
function FileChecks(props: { files: readonly Change[]; checked: Signal<Set<string>> }): Node {
  const { checked } = props;
  return (
    <ul class="playground-rollback__files">
      {props.files.map((change) => (
        <li>
          <label class="playground-rollback__option">
            <input
              type="checkbox"
              checked={() => checked.get().has(change.path)}
              on:change={(event) => {
                const next = new Set(checked.peek());
                if ((event.currentTarget as HTMLInputElement).checked) next.add(change.path);
                else next.delete(change.path);
                checked.set(next);
              }}
            />
            <span class={`playground-change playground-change--${change.status}`}>
              {change.path}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/**
 * IntelliJ's Shelve Changes dialog: the uncommitted files, each with a checkbox (those the user
 * chose start checked), and a comment, which names the shelved list.
 */
async function shelve(offered: { files: Change[]; chosen: Change[] }): Promise<void> {
  const path = worktree();
  const checked = signal(new Set(offered.chosen.map((change) => change.path)));
  const message = signal('');
  const files = await openDialog<string[]>({
    title: 'Shelve Changes',
    width: 480,
    ok: {
      label: 'Shelve Changes',
      enabled: () => checked.get().size > 0 && message.get().trim() !== '',
      accept: () => [...checked.peek()],
    },
    content: () => (
      <div class="playground-rollback">
        <FileChecks files={offered.files} checked={checked} />
        <label class="playground-shelf__field">
          Comment:
          <input
            type="text"
            class="playground-shelf__message-field"
            autofocus
            on:input={(event) => {
              message.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
        </label>
      </div>
    ),
  }).result;
  if (!files) return;
  // As IntelliJ's, through its commit workflow (`AbstractCommitWorkflow`).
  await saveBeforeGit();
  await change(path, 'Couldn’t Shelve', 'git.shelve', { files, message: message.peek() });
}

/** IntelliJ's Stash dialog: a message, Keep index, Include untracked; then Create Stash. */
async function stash(): Promise<void> {
  const path = worktree();
  const message = signal('');
  const keepIndex = signal(false);
  const includeUntracked = signal(false);
  const option = (label: string, value: Signal<boolean>) => (
    <label class="playground-rollback__option">
      <input
        type="checkbox"
        checked={() => value.get()}
        on:change={(event) => {
          value.set((event.currentTarget as HTMLInputElement).checked);
        }}
      />
      {mnemonic(label)}
    </label>
  );
  const agreed = await openDialog<true>({
    title: 'Stash',
    width: 420,
    ok: { label: 'Create Stash', accept: () => true },
    content: () => (
      <div class="playground-rollback">
        <label class="playground-shelf__field">
          {mnemonic('&Message:')}
          <input
            type="text"
            class="playground-shelf__message-field"
            autofocus
            on:input={(event) => {
              message.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
        </label>
        {option('Keep &index', keepIndex)}
        {option('Include untracked', includeUntracked)}
      </div>
    ),
  }).result;
  if (!agreed) return;
  // As IntelliJ's `GitStash`, a `GitRepositoryAction`.
  await saveBeforeGit();
  await change(path, 'Couldn’t Stash', 'git.stash', {
    message: message.peek(),
    keepIndex: keepIndex.peek(),
    includeUntracked: includeUntracked.peek(),
  });
}

/**
 * IntelliJ's Unshelve Changes dialog (`UnshelveWithDialogAction`): the lists' files, each with a
 * checkbox, those `taken` checked, and whether they leave the shelf.
 */
async function unshelve(path: string, taken: readonly Taken[]): Promise<void> {
  const { changesOf } = listsOf(path);
  let offered: { shelf: Shelf; files: Change[]; checked: Signal<Set<string>> }[];
  try {
    offered = await Promise.all(
      taken.map(async ({ shelf, changes }) => {
        const files = await changesOf(shelf);
        return { shelf, files, checked: signal(new Set((changes ?? files).map((c) => c.path))) };
      }),
    );
  } catch (error) {
    fail('Couldn’t Read the Shelved Changes')(error);
    return;
  }
  const remove = signal(!keepUnshelved.peek());
  const agreed = await openDialog<true>({
    title: 'Unshelve Changes',
    width: 480,
    ok: {
      label: 'Unshelve',
      enabled: () => offered.some(({ checked }) => checked.get().size > 0),
      accept: () => true,
    },
    content: () => (
      <div class="playground-rollback">
        {offered.flatMap(({ shelf, files, checked }) => [
          <p>{`${whose([shelf])}:`}</p>,
          <FileChecks files={files} checked={checked} />,
        ])}
        <label class="playground-rollback__option">
          <input
            type="checkbox"
            checked={() => remove.get()}
            on:change={(event) => {
              remove.set((event.currentTarget as HTMLInputElement).checked);
            }}
          />
          Remove successfully applied files from the shelf
        </label>
      </div>
    ),
  }).result;
  if (agreed !== true) return;
  setOption(keepUnshelved, !remove.peek());
  const chosen = offered.flatMap(({ shelf, files, checked }): Taken[] => {
    const changes = files.filter((change) => checked.peek().has(change.path));
    if (changes.length === 0) return [];
    return [changes.length === files.length ? { shelf } : { shelf, changes }];
  });
  await unshelveTaken(path, chosen);
}

/**
 * Unshelves what's taken, the documents saved first, as IntelliJ's Unshelve and Unshelve Silently:
 * whole lists, or some files of them. Where one conflicts with the files, the Conflicts dialog, as
 * IntelliJ's merge: it leaves the shelf once they're resolved, and else stays, the rest not tried.
 * All stay on it with Unshelve's option so, Unshelve Silently's too.
 */
async function unshelveTaken(path: string, taken: readonly Taken[]): Promise<void> {
  await saveBeforeGit();
  const keep = keepUnshelved.peek();
  await changing(path, 'Couldn’t Unshelve', async (host) => {
    for (const { shelf, changes } of taken) {
      // A rename's both paths.
      const files = changes?.flatMap((c) => (c.from === undefined ? [c.path] : [c.from, c.path]));
      const params = { path, id: shelf.id, ...(files ? { files } : {}) };
      const how = await host.request('git.unshelve', { ...params, ...(keep ? { keep } : {}) });
      if (how !== 'conflicts') continue;
      const resolved = await resolveConflicts(path, `${whose([shelf])} conflict with the files:`);
      if (!resolved) {
        stillThere(
          'Unshelved with conflicts',
          `${WITH_CONFLICTS} “${shelf.message}” is still on the shelf.`,
        );
        return;
      }
      if (!keep) await host.request('git.unshelved', params);
    }
  });
}

/** Drops a stash, once agreed: the Stash tab's Drop and Unstash's. Whether it was agreed. */
async function dropStash(path: string, { ref, message }: Stash): Promise<boolean> {
  const agreed = await confirm('Drop Stash', `Remove ${ref}, “${message}”?`, 'Drop');
  if (agreed) await change(path, 'Couldn’t Drop the Stash', 'git.dropStash', { ref });
  return agreed;
}

/** Drops every stash, once agreed: the Stash tab's Clear and Unstash's. Whether it was agreed. */
async function clearStashes(path: string): Promise<boolean> {
  const agreed = await confirm(
    'Clear Stashes',
    'Remove all stashes? They can’t be brought back.',
    'Clear',
  );
  if (agreed) await change(path, 'Couldn’t Clear the Stashes', 'git.clearStashes', {});
  return agreed;
}

/** What a stash changes, as the Stash tab shows it, over the dialog it's chosen in. */
async function viewStash(path: string, stash: Stash, open: ShelfSetup['openOver']): Promise<void> {
  const model = listsOf(path).treeOf(stash);
  await model.load(undefined);
  await model.expandAll();
  await openDialog({
    title: stash.ref,
    width: 560,
    cancelLabel: '&Close',
    content: () => (
      <div class="playground-unstash__view">
        <TreeView
          model={model}
          label={`Changes in ${stash.ref}`}
          row={content}
          onOpen={(item) => {
            openDiff(open, model, item as FileItem);
          }}
        />
      </div>
    ),
  }).result;
}

/**
 * IntelliJ's Unstash Changes dialog (`GitUnstashDialog`, read from its source): the stashes, the
 * first selected, with View, Drop and Clear beside them, the last two reading them again; Pop stash and Reinstate
 * index; and As new branch. OK says what it does: Apply Stash, Pop Stash, or Branch, which pops
 * the stash onto a new branch made where it was, its index reinstated, so both are checked and
 * off while a name is typed.
 */
async function unstash(openOver: ShelfSetup['openOver']): Promise<void> {
  const path = worktree();
  const host = hostFor(path) as Host;
  const read = async () => (await host.request('git.stashes', { path })) as Stash[];
  const stashes = signal<Stash[]>([]);
  let names: { ref: string }[];
  try {
    const [listed, branches] = await Promise.all([
      read(),
      // Where they can't be read, a name isn't checked against them: git says, if it's taken.
      (host.request('git.branches', { worktree: path }) as Promise<{ ref: string }[]>).catch(
        () => [],
      ),
    ]);
    stashes.set(listed);
    names = branches;
  } catch (error) {
    fail('Couldn’t Read the Stashes')(error);
    return;
  }
  const named = (prefix: string) =>
    names.flatMap(({ ref }) => (ref.startsWith(prefix) ? [ref.slice(prefix.length)] : []));
  const ref = signal(stashes.peek()[0]?.ref);
  const pop = signal(false);
  const reinstateIndex = signal(false);
  const branch = signal('');
  const branching = () => branch.get() !== '';
  const error = () =>
    branching()
      ? branchNameError(branch.get(), named('refs/heads/'), named('refs/remotes/'))
      : undefined;
  /**
   * Read again after Drop or Clear, the first selected, as IntelliJ's. (Where they can't be, Drop
   * and Clear's own reading of the lists has failed first.)
   */
  const reread = async () => {
    stashes.set(await read());
    ref.set(stashes.peek()[0]?.ref);
  };
  const selected = () => stashes.peek().find((s) => s.ref === ref.peek());
  const drop = async () => {
    if (await dropStash(path, selected() as Stash)) await reread();
  };
  const clear = async () => {
    if (await clearStashes(path)) await reread();
  };
  const checkbox = (label: string, value: Signal<boolean>) => (
    <label class="playground-rollback__option">
      <input
        type="checkbox"
        checked={() => branching() || value.get()}
        disabled={branching}
        on:change={(event) => {
          value.set((event.currentTarget as HTMLInputElement).checked);
        }}
      />
      {mnemonic(label)}
    </label>
  );
  const chosen = await openDialog<true>({
    title: 'Unstash Changes',
    width: 480,
    ok: {
      label: () => (branching() ? 'Branch' : pop.get() ? 'Pop Stash' : 'Apply Stash'),
      enabled: () => ref.get() !== undefined && error() === undefined,
      accept: () => true,
    },
    content: () => (
      <div class="playground-rollback">
        <p>Stashes:</p>
        <div class="playground-unstash__stashes">
          <ul class="playground-rollback__files" role="listbox" aria-label="Stashes">
            {() =>
              stashes.get().length === 0
                ? [<li>No stashes</li>]
                : stashes.get().map((stash) => (
                    <li>
                      <label class="playground-rollback__option">
                        <input
                          type="radio"
                          name="stash"
                          checked={() => ref.get() === stash.ref}
                          on:change={() => {
                            ref.set(stash.ref);
                          }}
                        />
                        {`${stash.ref}: ${stash.message}`}
                      </label>
                    </li>
                  ))
            }
          </ul>
          <div class="playground-unstash__buttons">
            <button
              type="button"
              class="cerebro-dialog__button"
              title="Show what the selected stash changes"
              disabled={() => ref.get() === undefined}
              on:click={() => {
                void viewStash(path, selected() as Stash, openOver);
              }}
            >
              {mnemonic('&View')}
            </button>
            <button
              type="button"
              class="cerebro-dialog__button"
              title="Delete selected stash"
              disabled={() => ref.get() === undefined}
              on:click={() => {
                void drop();
              }}
            >
              {mnemonic('&Drop')}
            </button>
            <button
              type="button"
              class="cerebro-dialog__button"
              title="Delete all stashes in the repository"
              disabled={() => stashes.get().length === 0}
              on:click={() => {
                void clear();
              }}
            >
              {mnemonic('&Clear')}
            </button>
          </div>
        </div>
        <div class="playground-unstash__options">
          {checkbox('&Pop stash', pop)}
          {checkbox('Reinstate &index', reinstateIndex)}
        </div>
        <label class="cerebro-dialog-field">
          <span class="cerebro-dialog-field__label">{mnemonic('As new &branch:')}</span>
          <input
            class={() =>
              error() === undefined
                ? 'cerebro-dialog-field__input'
                : 'cerebro-dialog-field__input cerebro-dialog-field__input--invalid'
            }
            type="text"
            spellcheck={false}
            title="If non-empty name is entered, the stash is checked out as a new branch"
            aria-invalid={() => String(error() !== undefined)}
            on:input={(event) => {
              branch.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
          <span class="cerebro-dialog-field__error" role="alert">
            {() => error() ?? ''}
          </span>
        </label>
      </div>
    ),
  }).result;
  const applied = selected();
  if (chosen === undefined || applied === undefined) return;
  // As IntelliJ's `GitUnstash`, a `GitRepositoryAction`; the stash list's Apply and Pop don't.
  await saveBeforeGit();
  await applyStash(path, applied, {
    pop: pop.peek(),
    reinstateIndex: reinstateIndex.peek(),
    ...(branching() ? { branch: branch.peek() } : {}),
  });
}

/**
 * The Shelf tab's toolbar, above its tree, as IntelliJ's (`ShelvedChangesToolbar`, read from its
 * source): Unshelve Silently, Show Diff, View Options, then Expand All and Collapse All.
 */
function ShelfToolbar(props: { services: MenuServices }): Node {
  const { services } = props;
  const button = (command: string) => (
    <ToolbarButton
      commands={services.commands}
      command={command}
      icon={icon(services.commands.get(command)?.icon as string)}
      shortcut={() => {
        const keymap = services.keymap as NonNullable<MenuServices['keymap']>;
        const key = keymap.shortcutsFor(command)[0];
        return key === undefined ? undefined : formatSequence(key, keymap.platform);
      }}
      context={() => FROM_SHELF}
    />
  );
  return (
    <div class="playground-changes__toolbar" role="toolbar" aria-label="Shelf">
      {button('shelf.unshelveSilently')}
      {button('shelf.showDiff')}
      <span class="playground-changes__separator" />
      <button
        type="button"
        class="cerebro-toolbar-button"
        aria-label="View Options"
        data-menu={VIEW_MENU}
        ref={tooltip({ text: () => 'View Options', placement: 'below' })}
        on:click={(event) => {
          const anchor = event.currentTarget as HTMLElement;
          openMenu(
            props.services,
            VIEW_MENU,
            { anchor, placement: 'below' },
            { context: FROM_SHELF, owner: anchor },
          );
        }}
      >
        {icon('eye')}
      </button>
      <span class="playground-changes__separator" />
      {button('shelf.expandAll')}
      {button('shelf.collapseAll')}
    </div>
  );
}

/**
 * The Stash tab's buttons, below its tree, as IntelliJ's (`SavedPatchesComponents.buildBottomToolbar`,
 * read from its source): Apply, the default, and Pop, for the stash selected.
 */
function StashButtons(props: { services: MenuServices }): Node {
  const { commands } = props.services;
  const button = (command: string, label: string, primary: boolean) => (
    <button
      type="button"
      class={
        primary
          ? 'cerebro-dialog__button cerebro-dialog__button--primary'
          : 'cerebro-dialog__button'
      }
      disabled={() => !commands.isEnabled(command, FROM_STASH)}
      on:click={() => {
        commands.execute(command, FROM_STASH);
      }}
    >
      {label}
    </button>
  );
  return (
    <div class="playground-shelf__buttons">
      {button('stash.apply', 'Apply', true)}
      {button('stash.pop', 'Pop', false)}
    </div>
  );
}

/** A Shelf or Stash tab's tree, of a worktree's lists. */
function ListView(props: {
  view: View;
  worktree: Environment;
  services: MenuServices;
  open: (tab: Tab, chain?: readonly string[]) => void;
}): Node {
  const { view, worktree } = props;
  const lists = listsOf(worktree.id);
  return (
    <div
      class="playground-changes"
      on:focusin={() => {
        focused.set(view);
      }}
      on:focusout={() => {
        // Only its tree takes the focus.
        focused.set(undefined);
      }}
      // Apply's key, as IntelliJ's: the Commit window's (CommitActionsPanel).
      on:keydown={(event: KeyboardEvent) => {
        const mac = props.services.keymap?.platform === 'mac';
        if (view !== 'stash' || event.key !== 'Enter') return;
        if (!(event.ctrlKey || (mac && event.metaKey))) return;
        event.preventDefault();
        if (props.services.commands.isEnabled('stash.apply', FROM_STASH)) {
          props.services.commands.execute('stash.apply', FROM_STASH);
        }
      }}
    >
      {view === 'shelf' ? <ShelfToolbar services={props.services} /> : null}
      <TreeView
        model={modelOf(lists, view)}
        label={`${worktree.name} ${view}`}
        row={content}
        onOpen={(item) => {
          // A file opens its diff, as in IntelliJ's shelf.
          openDiff(props.open, modelOf(lists, view), item as FileItem);
        }}
        onContextMenu={(event) => {
          openContextMenu(
            props.services,
            `${view}/item`,
            event,
            view === 'shelf' ? FROM_SHELF : FROM_STASH,
          );
        }}
      />
      {view === 'stash' ? <StashButtons services={props.services} /> : null}
    </div>
  );
}

/**
 * The Commit tool window: the tab chosen in its header. Its shelved lists and stashes are read every
 * few seconds while it shows, as its changes are.
 */
export function CommitWindow(props: {
  services: MenuServices;
  open: (tab: Tab, chain?: readonly string[]) => void;
}): Node {
  return (
    <>
      {() => {
        const env = active();
        if (!env || !currentHost() || !gitRepository.get()) return null;
        const lists = listsOf(env.id);
        const refresh = () => {
          lists.refresh().catch((error: unknown) => {
            console.error('Reading the shelf and stashes failed', error);
          });
        };
        refresh();
        const timer = setInterval(refresh, REFRESH_MS);
        window.addEventListener('focus', refresh);
        onCleanup(() => {
          clearInterval(timer);
          window.removeEventListener('focus', refresh);
        });
        return null;
      }}
      {() => {
        const tab = shownTab.get();
        return tab === 'commit' ? (
          <ChangesView services={props.services} open={props.open} />
        ) : (
          <ListView
            view={tab}
            // Shelf and Stash show only while the active worktree's lists have something.
            worktree={active() as Environment}
            services={props.services}
            open={props.open}
          />
        );
      }}
    </>
  );
}
