// Changelists, as IntelliJ's: the uncommitted changes of a worktree sorted into lists by hand, the
// user's from an agent's, say. One's active: files that change from then on go in it, and its files
// go into the commit unless taken out; another list's only once put in. There's one to start with,
// Changes. Git knows nothing of them: they're kept in the browser's storage, by worktree.

import { batch, computed, ObservableMap, signal } from '@cerebro-ide/reactive';
import { openDialog, prompt } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';

export interface Changelist {
  id: number;
  name: string;
  /** The commit message being written when another was made active, for when it's active again. */
  message?: string;
}

/** The list there is to start with. */
const FIRST: Changelist = { id: 0, name: 'Changes' };

interface Saved {
  lists: Changelist[];
  active: number;
  files: [string, number][];
}

/** A worktree's changelists, and which each changed file is in. */
export class Changelists {
  private readonly lists = signal<readonly Changelist[]>([FIRST]);
  private readonly current = signal(FIRST.id);
  /** The list of each file, by its path in the worktree. */
  private readonly files = new ObservableMap<string, number>();
  private readonly key: string;
  private readonly sorted = computed(() =>
    [...this.lists.get()].sort(
      (a, b) =>
        Number(b.id === this.current.get()) - Number(a.id === this.current.get()) ||
        a.name.localeCompare(b.name),
    ),
  );

  constructor(worktree: string) {
    this.key = `cerebro.changelists:${worktree}`;
    this.read();
    // Changed in another window: a diff's has them too, for what goes into the commit.
    window.addEventListener('storage', ({ key }) => {
      if (key === this.key) this.read();
    });
  }

  private read(): void {
    let saved: Saved = { lists: [FIRST], active: FIRST.id, files: [] };
    try {
      saved = (JSON.parse(localStorage.getItem(this.key) ?? 'null') as Saved | null) ?? saved;
    } catch {
      // Unreadable: the one list there is to start with.
    }
    batch(() => {
      this.lists.set(saved.lists);
      this.current.set(saved.active);
      this.files.clear();
      for (const [path, list] of saved.files) this.files.set(path, list);
    });
  }

  /** The lists, the active one first, then by name, as IntelliJ's (from memory, a claim). */
  get all(): readonly Changelist[] {
    return this.sorted.get();
  }

  /** Whether files changed from now on go in it. Read reactively. */
  isActive(id: number): boolean {
    return this.current.get() === id;
  }

  /** The list a file is in: the active one, for one that isn't known to have changed. */
  of(path: string): number {
    return this.files.get(path) ?? this.current.get();
  }

  /** The files changed, as read: new ones go in the active list, those no longer changed leave theirs. */
  place(paths: readonly string[]): void {
    const changed = new Set(paths);
    const gone = [...this.files.keys()].filter((path) => !changed.has(path));
    const fresh = paths.filter((path) => !this.files.has(path));
    if (gone.length === 0 && fresh.length === 0) return;
    for (const path of gone) this.files.delete(path);
    for (const path of fresh) this.files.set(path, this.current.peek());
    this.save();
  }

  /** Adds a list; its id. */
  add(name: string): number {
    const id = Math.max(...this.lists.peek().map((list) => list.id)) + 1;
    this.lists.set([...this.lists.peek(), { id, name }]);
    this.save();
    return id;
  }

  rename(id: number, name: string): void {
    this.lists.set(this.lists.peek().map((list) => (list.id === id ? { ...list, name } : list)));
    this.save();
  }

  /**
   * Makes a list active, `message` being the commit's as written for the one that was. Gives the
   * message for this one: what was written for it, else its name, as IntelliJ's; but for the first.
   */
  activate(id: number, message: string): string {
    const was = this.current.peek();
    this.lists.set(this.lists.peek().map((l) => (l.id === was ? { ...l, message } : l)));
    this.current.set(id);
    this.save();
    const { message: written, name } = this.lists.peek().find((l) => l.id === id) as Changelist;
    return written?.trim() ? written : id === FIRST.id ? '' : name;
  }

  /** Takes a list out, its files going to the active one: not the active one itself. */
  remove(id: number): void {
    this.lists.set(this.lists.peek().filter((list) => list.id !== id));
    this.move(
      [...this.files].filter(([, list]) => list === id).map(([path]) => path),
      this.current.peek(),
    );
  }

  move(paths: readonly string[], id: number): void {
    for (const path of paths) this.files.set(path, id);
    this.save();
  }

  private save(): void {
    const lists = this.lists.peek();
    const saved: Saved = {
      lists: [...lists],
      active: this.current.peek(),
      files: [...this.files],
    };
    try {
      // Every file's in the one list: nothing to keep.
      if (lists.length === 1 && lists[0]?.name === FIRST.name) localStorage.removeItem(this.key);
      else localStorage.setItem(this.key, JSON.stringify(saved));
    } catch {
      // Not kept: they're there until the window is reloaded.
    }
  }
}

const known = new Map<string, Changelists>();

/** A worktree's changelists: the same ones wherever they're asked for. */
export function changelistsOf(worktree: string): Changelists {
  let lists = known.get(worktree);
  if (!lists) {
    lists = new Changelists(worktree);
    known.set(worktree, lists);
  }
  return lists;
}

/** What the changelists' commands act on, in the Commit window. */
export interface ChangelistsHere {
  lists: Changelists;
  /** The list whose row is selected, alone. */
  list: Changelist | undefined;
  /** The tracked files the selected rows stand for. */
  files: readonly string[];
  /** Makes a list the active one, with its commit message. */
  activate: (id: number) => void;
  /** Shows the lists as they are now. */
  changed: () => Promise<void>;
}

/** Asks for a list's name, which no other may have; undefined if cancelled. */
const askName = (lists: Changelists, title: string, was?: Changelist) =>
  prompt({
    title,
    label: 'Name:',
    ...(was ? { value: was.name } : {}),
    validate: (name) =>
      lists.all.some((list) => list.name === name && list.id !== was?.id)
        ? `There is already a changelist named “${name}”`
        : undefined,
  });

/** The commands on the Commit window's menu, acting on `here`: undefined where they can't. */
export function setupChangelists(
  { commands, menus, keymap }: MenuServices,
  here: (context: unknown) => ChangelistsHere | undefined,
): void {
  const there = (context: unknown) => here(context) as ChangelistsHere;
  const listOf = (context: unknown) => there(context).list as Changelist;
  /** The selected list, if it isn't the active one. */
  const inactive = (context: unknown) => {
    const at = here(context);
    return at?.list !== undefined && !at.lists.isActive(at.list.id);
  };

  commands.register({
    id: 'changes.newList',
    label: 'New Changelist',
    dialog: true,
    enabled: (c) => here(c) !== undefined,
    run: async (c) => {
      const { lists, changed } = there(c);
      const name = await askName(lists, 'New Changelist');
      if (name === undefined) return;
      lists.add(name);
      await changed();
    },
  });
  commands.register({
    id: 'changes.editList',
    label: 'Edit Changelist',
    dialog: true,
    visible: (c) => here(c)?.list !== undefined,
    run: async (c) => {
      const { lists, changed } = there(c);
      const list = listOf(c);
      const name = await askName(lists, 'Edit Changelist', list);
      if (name === undefined) return;
      lists.rename(list.id, name);
      await changed();
    },
  });
  commands.register({
    id: 'changes.activateList',
    label: 'Set Active Changelist',
    visible: inactive,
    run: async (c) => {
      const { activate, changed } = there(c);
      activate(listOf(c).id);
      await changed();
    },
  });
  commands.register({
    id: 'changes.removeList',
    label: 'Delete Changelist',
    visible: inactive,
    run: async (c) => {
      const { lists, files, changed } = there(c);
      const list = listOf(c);
      const active = lists.all[0] as Changelist;
      const sure =
        files.length === 0 ||
        (await openDialog<true>({
          title: 'Delete Changelist',
          content: () => (
            <p class="cerebro-selectable">
              {`Delete “${list.name}”? Its changes move to “${active.name}”.`}
            </p>
          ),
          ok: { label: 'Delete', accept: () => true },
        }).result);
      if (!sure) return;
      lists.remove(list.id);
      await changed();
    },
  });
  commands.register({
    id: 'changes.moveToList',
    label: 'Move to Another Changelist…',
    enabled: (c) => (here(c)?.files.length ?? 0) > 0,
    run: async (c) => {
      const { lists, files, changed } = there(c);
      const chosen = await openPicker<{ label: string; to: number | undefined }>({
        label: 'Move to Another Changelist',
        position: 'top',
        placeholder: 'Filter',
        items: (query) =>
          fuzzyFilter(
            [
              // Not one they're all in already.
              ...lists.all
                .filter(({ id }) => !files.every((path) => lists.of(path) === id))
                .map(({ id, name }) => ({ label: name, to: id })),
              { label: 'New Changelist…', to: undefined },
            ],
            query,
          ),
      }).result;
      if (!chosen) return;
      let { to } = chosen;
      if (to === undefined) {
        const name = await askName(lists, 'New Changelist');
        if (name === undefined) return;
        to = lists.add(name);
      }
      lists.move(files, to);
      await changed();
    },
  });
  keymap?.bindDefault('Alt+Shift+M', 'changes.moveToList');
  for (const command of ['moveToList', 'newList', 'editList', 'activateList', 'removeList']) {
    menus.contribute({
      menu: 'changes/item',
      item: { command: `changes.${command}` },
      group: 'bb',
    });
  }
}
