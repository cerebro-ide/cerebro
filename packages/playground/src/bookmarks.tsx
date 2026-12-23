// Bookmarks, as IntelliJ's line bookmarks (`ToggleBookmarkAction`, `BookmarksManagerImpl` and the
// Bookmarks tool window's nodes, read from its source): Toggle Bookmark (F11) adds one on the
// caret's line to the worktree's list, named after it as IntelliJ's default list is named after
// the project, or takes it away. The editor shows them in its gutter and moves them with their
// lines. The Bookmarks tool window lists them by file, in the order added, each line by its number
// (IntelliJ's "Group line bookmarks", on by default); a double click or Enter opens a file, or a
// line. Next and Previous Line Bookmark go through them, and Show Bookmarks lists them in a popup.
// A bookmark can have a mnemonic, a digit or a letter, that's its alone (IntelliJ's `BookmarkType`):
// Toggle Bookmark 0 to 9 (Ctrl+Shift+digit) adds or takes one away, Go to Bookmark 0 to 9
// (Ctrl+digit) goes to it. Each reads as its description: its line's text, or one given it. In the
// Project tool window, the same commands bookmark the selected file or folder (IntelliJ's file
// bookmarks): going to one opens the file, or selects the folder there. They're kept between runs,
// per worktree.

import { onCleanup } from '@cerebro-ide/jsx';
import { computed, effect, signal, untracked } from '@cerebro-ide/reactive';
import { openDialog, prompt } from '@cerebro-ide/ui-dialog';
import type { BookmarkMark } from '@cerebro-ide/ui-editor';
import {
  fuzzyFilter,
  openPicker,
  type PickerItem,
  type PickerOptions,
} from '@cerebro-ide/ui-popup';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { documentFor, documentRead } from './documents.js';
import { active, hostFor } from './environments.js';
import { Preview } from './find.js';
import { fileIcon, folderIcon } from './file-icons.js';
import { icon } from './icons.js';
import { KeptLists, type Moved } from './kept-lists.js';
import { provideOccurrences } from './occurrences.js';
import type { FileNode } from './project.js';

/**
 * A bookmark's place: a file's line, zero-based; or, with no line, the file itself, or a folder, as
 * IntelliJ's file bookmarks (`FileBookmarkImpl`), added in the Project tool window.
 */
export interface BookmarkPlace {
  path: string;
  line?: number | undefined;
  folder?: true | undefined;
}

/**
 * A bookmark at its place; its mnemonic, if it has one; and its description, if it's been given
 * one (IntelliJ's custom description).
 */
export interface Bookmark extends BookmarkPlace {
  mnemonic?: string;
  description?: string;
}

/** A bookmark on a line. */
export type LineBookmark = Bookmark & { line: number };

const onLine = (bookmark: Bookmark): bookmark is LineBookmark => bookmark.line !== undefined;

/** Whether a bookmark is at a place. */
const isAt = (bookmark: Bookmark, at: BookmarkPlace) =>
  bookmark.path === at.path && bookmark.line === at.line;

/** The mnemonics a bookmark can have, in IntelliJ's order (`BookmarkType`'s): 1 to 9, 0, A to Z. */
export const MNEMONICS: readonly string[] = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/** Each worktree's bookmarks, in the order added. */
const lists = new KeptLists<Bookmark>('cerebro.bookmarks');

/** A worktree's bookmarks: as kept by an earlier run, the first time. */
export function bookmarksOf(worktree: string): readonly Bookmark[] {
  return lists.of(worktree);
}

function keep(worktree: string, list: readonly Bookmark[]): void {
  lists.keep(worktree, list);
}

/** Files moved: their bookmarks, and a folder's own, go with them. */
export function moveBookmarkedFiles(worktree: string, moved: Moved): void {
  lists.move(worktree, moved);
}

/** A file's bookmarks, as its editor shows them: their lines, zero-based, and mnemonics. */
export function bookmarkMarks(worktree: string, path: string): BookmarkMark[] {
  return bookmarksOf(worktree)
    .filter((bookmark): bookmark is LineBookmark => bookmark.path === path && onLine(bookmark))
    .map(({ line, mnemonic }) => ({ line, mnemonic }));
}

/** The bookmark with a mnemonic, if one has it. */
export function bookmarkWith(worktree: string, mnemonic: string): Bookmark | undefined {
  return bookmarksOf(worktree).find((bookmark) => bookmark.mnemonic === mnemonic);
}

/**
 * A bookmark with a mnemonic at a place, as IntelliJ's `toggle(bookmark, type)`: one with it there
 * already is taken away; one without it there, or none, gets it. Another bookmark with it is
 * taken away, once `rewrite` says so (IntelliJ's question).
 */
export async function toggleMnemonic(
  worktree: string,
  at: BookmarkPlace,
  mnemonic: string,
  rewrite: (taken: Bookmark) => Promise<boolean>,
): Promise<void> {
  const here = (bookmark: Bookmark) => isAt(bookmark, at);
  const found = bookmarksOf(worktree).find(here);
  if (found?.mnemonic === mnemonic) {
    keep(
      worktree,
      bookmarksOf(worktree).filter((bookmark) => bookmark !== found),
    );
    return;
  }
  const taken = bookmarkWith(worktree, mnemonic);
  if (taken && !(await rewrite(taken))) return;
  const list = bookmarksOf(worktree).filter((bookmark) => bookmark.mnemonic !== mnemonic);
  const index = list.findIndex(here);
  keep(
    worktree,
    index < 0
      ? [...list, { ...placeOf(at), mnemonic }]
      : list.with(index, { ...(list[index] as Bookmark), mnemonic }),
  );
}

/** A place as it's kept: with no fields that aren't there. */
const placeOf = (at: BookmarkPlace): BookmarkPlace => ({
  path: at.path,
  ...(at.line === undefined ? {} : { line: at.line }),
  ...(at.folder ? { folder: true } : {}),
});

/** The bookmark at a place, if there's one. */
export function bookmarkAt(worktree: string, at: BookmarkPlace): Bookmark | undefined {
  return bookmarksOf(worktree).find((bookmark) => isAt(bookmark, at));
}

/** Gives the bookmark at a place `change`d fields, if there's one there. */
function change(
  worktree: string,
  at: BookmarkPlace,
  changed: (bookmark: Bookmark) => Bookmark,
): void {
  const found = bookmarkAt(worktree, at);
  if (!found) return;
  keep(
    worktree,
    bookmarksOf(worktree).map((bookmark) => (bookmark === found ? changed(found) : bookmark)),
  );
}

/** Remove Mnemonic, as IntelliJ's (`DeleteBookmarkTypeAction`): the line's bookmark, without it. */
export function removeMnemonic(worktree: string, at: BookmarkPlace): void {
  change(worktree, at, (bookmark) => {
    const rest = { ...bookmark };
    delete rest.mnemonic;
    return rest;
  });
}

/**
 * A bookmark's description, as IntelliJ's: the one it was given; else its line's text, trimmed
 * (`createDescription`), once its file's read (asked for here); none for a file's or a folder's.
 * Read reactively.
 */
export function descriptionOf(bookmark: Bookmark): string {
  if (bookmark.description !== undefined) return bookmark.description;
  if (!onLine(bookmark)) return '';
  const doc = documentRead(bookmark.path);
  if (!doc) {
    void documentFor(bookmark.path);
    return '';
  }
  const text = doc.text.get();
  return bookmark.line < text.lines ? text.line(bookmark.line + 1).text.trim() : '';
}

/** Gives the line's bookmark a description, if there's one there. */
export function describe(worktree: string, at: BookmarkPlace, description: string): void {
  change(worktree, at, (bookmark) => ({ ...bookmark, description }));
}

/**
 * Rename Bookmark, as IntelliJ's (`EditBookmarkAction`): asks for the line's bookmark's description,
 * its own to start with (BookmarkBundle's words).
 */
export async function renameBookmark(worktree: string, at: BookmarkPlace): Promise<void> {
  const found = bookmarkAt(worktree, at);
  if (!found) return;
  const description = await prompt({
    title: 'Bookmark Description',
    label: 'Enter a short bookmark description',
    value: descriptionOf(found),
  });
  if (description !== undefined) describe(worktree, at, description);
}

/** Where "Don't ask again" before a mnemonic's rewritten is kept (IntelliJ's `rewriteBookmarkType`). */
const REWRITE_ASKS = 'cerebro.bookmarks.rewrite';

/**
 * IntelliJ's question before a mnemonic another bookmark has is given to this one ("Rewrite
 * Mnemonic", BookmarkBundle's words), unless told not to ask again; whether to go on. "Don't ask
 * again" is kept only on OK, as IntelliJ's (`DoNotAskOption`, `shouldSaveOptionsOnCancel`).
 */
export async function rewriteAsked(taken: Bookmark): Promise<boolean> {
  try {
    if (localStorage.getItem(REWRITE_ASKS) === 'false') return true;
  } catch {
    // Not read: asked.
  }
  const again = signal(false);
  // A file's or a folder's by its name, a line's with its line (BookmarkBundle's two questions).
  const name =
    taken.path.slice(taken.path.lastIndexOf('/') + 1) +
    (onLine(taken) ? `:${String(taken.line + 1)}` : '');
  const answer = await openDialog<true>({
    title: 'Rewrite Mnemonic',
    ok: { label: 'OK', accept: () => true },
    content: () => (
      <div class="playground-question">
        <p>{`‘${taken.mnemonic as string}’ mnemonic is already taken by ‘${name}’. Do you want to rewrite it?`}</p>
        <label class="playground-checkbox">
          <input
            type="checkbox"
            checked={() => again.get()}
            on:change={(event) => {
              again.set((event.currentTarget as HTMLInputElement).checked);
            }}
          />
          Don’t ask again
        </label>
      </div>
    ),
  }).result;
  if (answer !== true) return false;
  if (again.peek()) {
    try {
      localStorage.setItem(REWRITE_ASKS, 'false');
    } catch {
      // Not kept: asked next time.
    }
  }
  return true;
}

/**
 * What IntelliJ's Toggle Bookmark Mnemonic does on a line (`ChooseBookmarkTypeAction`): adds a
 * bookmark with one where there's none, assigns one to a bookmark without, changes a bookmark's.
 */
export function mnemonicChoice(worktree: string, at: BookmarkPlace): string {
  const found = bookmarkAt(worktree, at);
  if (!found) return 'Add Mnemonic Bookmark';
  return found.mnemonic === undefined ? 'Assign Mnemonic' : 'Change Mnemonic';
}

/** The chooser's buttons by row, as IntelliJ's two grids of four rows: the digits, then the letters. */
const GRID = [0, 1, 2, 3].map((row) => [
  ...[0, 1, 2].map((column) => MNEMONICS.slice(0, 10)[row * 3 + column]),
  ...[0, 1, 2, 3, 4, 5, 6].map((column) => MNEMONICS.slice(10)[row * 7 + column]),
]);

/** The button after `from` in a direction, past the grid's gaps, round to the other side. */
function nextInGrid(from: string, dx: number, dy: number): string {
  const row = GRID.findIndex((cells) => cells.includes(from));
  let [x, y] = [GRID[row]?.indexOf(from) as number, row];
  for (;;) {
    x = (x + dx + 10) % 10;
    y = (y + dy + 4) % 4;
    const cell = GRID[y]?.[x];
    if (cell !== undefined) return cell;
  }
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Toggle Bookmark Mnemonic, as IntelliJ's chooser (`BookmarkTypeChooser`, Ctrl+F11): the mnemonics
 * in a grid, those in use and the line's own coloured, as its legend says. Typing one chooses it;
 * a click selects one, and a click on the selected one, Enter or OK chooses it. The line's bookmark
 * then gets it, as IntelliJ's `setType` (choosing its own leaves it), or a bookmark with it is added.
 */
export async function chooseMnemonic(
  worktree: string,
  at: BookmarkPlace,
  rewrite: (taken: Bookmark) => Promise<boolean>,
): Promise<void> {
  const title = mnemonicChoice(worktree, at);
  const list = bookmarksOf(worktree);
  const found = bookmarkAt(worktree, at);
  const current = found?.mnemonic;
  const used = new Set(list.map((bookmark) => bookmark.mnemonic));
  const selected = signal(current);
  // The bookmark's description to start with, as IntelliJ's; none for a new one.
  const description = signal(found ? descriptionOf(found) : '');
  const result = (mnemonic: string) => ({ mnemonic, description: description.peek() });
  const chosen = await openDialog<{ mnemonic: string; description: string }>({
    title,
    ok: {
      enabled: () => selected.get() !== undefined,
      accept: () => result(selected.peek() as string),
    },
    content: (dialog) => {
      const buttons = new Map<string, HTMLButtonElement>();
      // One button in Tab's order, as IntelliJ's first alone (its focus traversal policy): the one
      // the arrows last moved to, so Tab goes on to the description.
      const tabStop = signal(MNEMONICS[0]);
      const button = (mnemonic: string) => {
        const element = (
          <button
            type="button"
            tabIndex={() => (tabStop.get() === mnemonic ? 0 : -1)}
            on:focus={() => {
              tabStop.set(mnemonic);
            }}
            class={() =>
              `playground-mnemonic${selected.get() === mnemonic ? ' playground-mnemonic--current' : used.has(mnemonic) ? ' playground-mnemonic--used' : ''}`
            }
            on:click={() => {
              if (selected.peek() === mnemonic) dialog.close(result(mnemonic));
              else selected.set(mnemonic);
            }}
          >
            {mnemonic}
          </button>
        ) as HTMLButtonElement;
        buttons.set(mnemonic, element);
        return element;
      };
      return (
        <div class="playground-mnemonics">
          <ul class="playground-mnemonics__comment">
            <li>Quickly set: type or double-click mnemonic</li>
            <li>Provide note: select mnemonic, add description, and press Enter</li>
          </ul>
          <div
            class="playground-mnemonics__grid"
            on:keydown={(event) => {
              const focused = (event.target as HTMLElement).textContent;
              if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
              const arrow = ARROWS[event.key];
              const typed = event.key.toUpperCase();
              if (arrow) {
                buttons.get(nextInGrid(focused, ...arrow))?.focus();
              } else if (event.key === 'Enter') {
                dialog.close(result(focused));
              } else if (typed.length === 1 && MNEMONICS.includes(typed)) {
                dialog.close(result(typed));
              } else {
                return;
              }
              event.preventDefault();
            }}
          >
            <div class="playground-mnemonics__digits">{MNEMONICS.slice(0, 10).map(button)}</div>
            <div class="playground-mnemonics__letters">{MNEMONICS.slice(10).map(button)}</div>
          </div>
          <input
            class="cerebro-dialog-field__input playground-mnemonics__description"
            type="text"
            placeholder="Description (Optional)"
            aria-label="Description"
            spellcheck={false}
            value={description.peek()}
            on:input={(event) => {
              description.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
          <div class="playground-mnemonics__legend">
            <span class="playground-mnemonics__key playground-mnemonics__key--used">
              Already used
            </span>
            <span class="playground-mnemonics__key playground-mnemonics__key--current">
              Current
            </span>
          </div>
        </div>
      );
    },
  }).result;
  if (chosen === undefined) return;
  if (chosen.mnemonic !== current) await toggleMnemonic(worktree, at, chosen.mnemonic, rewrite);
  // As IntelliJ's: given only when there's one.
  if (chosen.description !== '') describe(worktree, at, chosen.description);
}

/** A bookmark at a place, added last; or, there already, taken away. */
export function toggleBookmark(worktree: string, at: BookmarkPlace): void {
  const list = bookmarksOf(worktree);
  const others = list.filter((bookmark) => !isAt(bookmark, at));
  keep(worktree, others.length < list.length ? others : [...list, placeOf(at)]);
}

/**
 * A file's bookmarks where an edit has moved them, in their order: as many as before, unless the
 * edit took some away (the last ones' places then go).
 */
export function moveBookmarks(worktree: string, path: string, lines: readonly number[]): void {
  const list = bookmarksOf(worktree);
  const order = list
    .flatMap((bookmark, index) =>
      bookmark.path === path && onLine(bookmark) ? [{ bookmark, index }] : [],
    )
    .sort((a, b) => a.bookmark.line - b.bookmark.line);
  const moved = new Map(order.map(({ index }, i) => [index, lines[i]]));
  keep(
    worktree,
    list.flatMap((bookmark, index) => {
      if (!moved.has(index)) return [bookmark];
      const line = moved.get(index);
      return line === undefined ? [] : [{ ...bookmark, line }];
    }),
  );
}

/** Bookmarks in IntelliJ's order for going through them: by path, then line. */
const byPlace = (a: LineBookmark, b: LineBookmark) =>
  a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1;

/**
 * The bookmark after a place, or before it, among all the worktree's, as IntelliJ's Next and
 * Previous Line Bookmark (`NextBookmarkService`): by path, then line, with no going round (its
 * registry's `ide.bookmark.occurrence.cyclic.iteration.allowed`, off by default). From nowhere, the
 * first, or the last. With `inFile`, among that file's alone, as its Next and Previous Line
 * Bookmark in Editor (`NextBookmarkInEditor`).
 */
export function nextBookmark(
  worktree: string,
  from: LineBookmark | undefined,
  forward: boolean,
  inFile?: string,
): LineBookmark | undefined {
  // Line bookmarks', as IntelliJ's (its `LineBookmark`s alone).
  const sorted = bookmarksOf(worktree)
    .filter(onLine)
    .filter((bookmark) => inFile === undefined || bookmark.path === inFile)
    .sort(byPlace);
  if (!from) return forward ? sorted[0] : sorted.at(-1);
  return forward
    ? sorted.find((bookmark) => byPlace(bookmark, from) > 0)
    : sorted.findLast((bookmark) => byPlace(bookmark, from) < 0);
}

/** Goes to a bookmark: its line, its file, or, for a folder, the folder in the Project tool window. */
export type GoTo = (bookmark: Bookmark) => void;

/**
 * Show Bookmarks, as IntelliJ's (`ShowLineBookmarksAction`, Shift+F11): a popup titled
 * "Bookmarks" with the worktree's list, its lines not grouped by file (as IntelliJ's popup, where
 * "Group line bookmarks" is off), in the order added, each as its file's name, ":" and its line,
 * then its folder; the first highlighted, its place previewed (a file's from its start). Choosing
 * one goes to it.
 */
export async function showBookmarks(
  worktree: { id: string; name: string },
  go: GoTo,
): Promise<void> {
  // Read as the list's drawn: descriptions come as their files are read.
  const items = () =>
    bookmarksOf(worktree.id).map((bookmark) => ({
      ...choiceOf(worktree.id, bookmark),
      group: worktree.name,
    }));
  await pickBookmark(worktree.id, go, {
    label: 'Bookmarks',
    position: 'top',
    header: () => <span class="playground-popup__title">Bookmarks</span>,
    empty: 'No bookmarks added.',
    items: (query) => fuzzyFilter(items(), query),
    preview: (item) =>
      item && !item.bookmark.folder ? (
        <Preview at={{ path: item.bookmark.path, line: item.bookmark.line ?? 0, column: 0 }} />
      ) : null,
  });
}

type BookmarkChoice = PickerItem & { bookmark: Bookmark };

/**
 * A popup of bookmarks, as IntelliJ's: the one chosen is gone to, or the one whose mnemonic is typed
 * while nothing's been searched for yet, as its Go to Bookmark actions in these popups
 * (`GotoBookmarkTypeAction`'s `checkSpeedSearch`).
 */
async function pickBookmark(
  worktree: string,
  go: GoTo,
  options: PickerOptions<BookmarkChoice>,
): Promise<void> {
  let typed: Bookmark | undefined;
  const picker = openPicker({
    ...options,
    onKey: (event) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return false;
      if ((event.target as HTMLInputElement).value !== '') return false;
      typed = bookmarkWith(worktree, event.key.toUpperCase());
      if (typed) picker.close();
      return typed !== undefined;
    },
  });
  // Read once it's closed: a mnemonic typed closes it with nothing chosen.
  const result = await picker.result;
  const chosen = typed ?? result?.bookmark;
  if (chosen) go(chosen);
}

/** A bookmark's file's or folder's name, and the folder it's in, if not the worktree's own. */
function nameOf(worktree: string, bookmark: Bookmark) {
  const relative = bookmark.path.slice(worktree.length + 1);
  const slash = relative.lastIndexOf('/');
  return {
    name: relative.slice(slash + 1),
    folder: slash < 0 ? undefined : relative.slice(0, slash),
  };
}

/**
 * A bookmark as IntelliJ's popups list it, not under its file (`addTextTo`): its file's or folder's
 * name, a line's with " :" and its line, then its folder; with a description, it first, then the
 * rest muted, the folder in brackets. With its icon.
 */
function choiceOf(worktree: string, bookmark: Bookmark): BookmarkChoice {
  const { name, folder } = nameOf(worktree, bookmark);
  const place = onLine(bookmark) ? `${name} :${String(bookmark.line + 1)}` : name;
  const description = descriptionOf(bookmark);
  return {
    ...(description === ''
      ? { label: place, ...(folder === undefined ? {} : { detail: folder }) }
      : { label: description, detail: folder === undefined ? place : `${place}  (${folder})` }),
    icon: () => bookmarkIcon(bookmark),
    bookmark,
  };
}

/**
 * Go to Mnemonic, as IntelliJ's (`ShowTypeBookmarksAction`, Ctrl+Shift+F11): a popup of the
 * bookmarks with mnemonics, in their mnemonics' order, the first highlighted. Typing one's mnemonic
 * goes to it, as Enter or a click on one does.
 */
export async function goToMnemonic(
  worktree: { id: string; name: string },
  go: GoTo,
): Promise<void> {
  const items = () =>
    MNEMONICS.flatMap((mnemonic) => {
      const bookmark = bookmarkWith(worktree.id, mnemonic);
      return bookmark ? [choiceOf(worktree.id, bookmark)] : [];
    });
  await pickBookmark(worktree.id, go, {
    label: 'Go to Mnemonic',
    position: 'top',
    header: () => <span class="playground-popup__title">Go to Mnemonic</span>,
    items: (query) => fuzzyFilter(items(), query),
  });
}

/**
 * A bookmark's icon, as IntelliJ's (`wrapIcon`): a line's is its type's, the bookmark or its
 * mnemonic on a square; a file's or a folder's is its own, after its mnemonic if it has one.
 */
function bookmarkIcon(bookmark: Bookmark) {
  const own = onLine(bookmark) ? null : bookmark.folder ? folderIcon() : fileIcon(bookmark.path);
  if (bookmark.mnemonic === undefined) return own ?? icon('bookmark');
  const mnemonic = (
    <span class="playground-bookmark-mnemonic" aria-label={`Bookmark ${bookmark.mnemonic}`}>
      {bookmark.mnemonic}
    </span>
  );
  // One element, so a popup's icon cell lays them out in a row too.
  return own ? <span class="playground-bookmark-icons">{[mnemonic, own]}</span> : mnemonic;
}

/**
 * The window's nodes: the list; a file, bookmarked or holding its lines' bookmarks (IntelliJ's
 * `FileNode`, made for the lines when the file has none of its own); a folder; a line; what's in a
 * folder, which has no bookmark there.
 */
type Node =
  | { kind: 'list'; key: string; name: string }
  | { kind: 'file'; key: string; path: string; bookmark: Bookmark | undefined }
  | { kind: 'folder'; key: string; bookmark: Bookmark }
  | { kind: 'line'; key: string; bookmark: LineBookmark }
  | { kind: 'entry'; key: string; entry: FileNode; bookmark: undefined };

/** What Delete takes away in the window's tree, while it's there. */
interface Deleting {
  /** The bookmarks of the rows selected: a file's lines' with it. */
  selected: () => readonly Bookmark[];
  delete: () => void;
}

/** The window's tree, while it has the keyboard: Delete's key then acts on it. */
const focusedTree = signal<Deleting | undefined>(undefined);

/** What the tree's menu gives its commands: the tree, and the bookmark of the row it's opened on. */
export interface BookmarkRowContext {
  tree: Deleting;
  /** None with several rows selected, or on a file with lines' bookmarks alone. */
  bookmark: Bookmark | undefined;
}

/** The menu of the window's rows. */
const ROW_MENU = 'bookmarks/item';

/** The window's Delete, and its rows' menu, as IntelliJ's (`BookmarksView`'s popup, a claim). */
export function setupBookmarksView(services: MenuServices): void {
  const { commands, menus, keymap } = services;
  const treeOf = (context: unknown) =>
    (context as Partial<BookmarkRowContext> | undefined)?.tree ?? focusedTree.get();
  commands.register({
    id: 'bookmarks.delete',
    label: 'Delete Bookmark',
    enabled: (context) => (treeOf(context)?.selected().length ?? 0) > 0,
    run: (context) => {
      (treeOf(context) as Deleting).delete();
    },
  });
  keymap?.bindDefault('Delete', 'bookmarks.delete');
  for (const [command, group] of [
    ['bookmarks.rename', 'a'],
    ['bookmarks.toggleMnemonic', 'a'],
    ['bookmarks.removeMnemonic', 'a'],
    ['bookmarks.delete', 'b'],
  ] as const) {
    menus.contribute({ menu: ROW_MENU, item: { command }, group });
  }
}

/** The active worktree's bookmarks, as a tree. */
export function BookmarksView(props: { go: GoTo; services: MenuServices }) {
  // The tree stays as its bookmarks change, its rows' selection and the keyboard with it.
  const empty = computed(() => {
    const env = active();
    return env === undefined || bookmarksOf(env.id).length === 0;
  });
  return (
    <div class="playground-occurrences">
      {() => {
        const env = active();
        if (!env) return null;
        if (empty.get()) {
          // IntelliJ's status text (BookmarkBundle).
          return (
            <div class="playground-project__empty">
              <p>No bookmarks added.</p>
              <p>Add Bookmark (F11) to code lines.</p>
            </div>
          );
        }
        return <Tree env={env} go={props.go} services={props.services} />;
      }}
    </div>
  );
}

function Tree(props: { env: { id: string; name: string }; go: GoTo; services: MenuServices }) {
  const { env } = props;
  const listed = () => bookmarksOf(env.id);
  // Each file's and folder's node in the order of its first bookmark, as IntelliJ's grouping
  // (`prepareGroup`): a file's lines under it.
  const topsOf = () => {
    const tops = new Map<string, Node>();
    for (const bookmark of listed()) {
      const key = bookmark.path;
      if (bookmark.folder) tops.set(key, { kind: 'folder', key, bookmark });
      else if (!onLine(bookmark)) tops.set(key, { kind: 'file', key, path: key, bookmark });
      else if (!tops.has(key)) tops.set(key, { kind: 'file', key, path: key, bookmark: undefined });
    }
    return [...tops.values()];
  };
  const linesOf = (path: string) =>
    listed().filter(
      (bookmark): bookmark is LineBookmark => bookmark.path === path && onLine(bookmark),
    );
  // A bookmarked folder's files and folders, read as it's opened, as IntelliJ's `FolderNode` lists
  // them. Keyed by the folder's row too: they can have bookmarks, and rows, of their own.
  const entriesOf = async (key: string, path: string): Promise<Node[]> => {
    const entries = (await hostFor(env.id)?.request('fs.list', { path })) as FileNode[] | undefined;
    return (entries ?? []).map((entry) => ({
      kind: 'entry',
      key: `${key}>${entry.name}`,
      entry,
      bookmark: undefined,
    }));
  };
  const top: Node = { kind: 'list', key: 'list', name: env.name };
  const model = new TreeModel<Node>({
    children: (node) => {
      if (node === undefined) return [top];
      if (node.kind === 'list') return topsOf();
      if (node.kind === 'folder') return entriesOf(node.key, node.bookmark.path);
      if (node.kind === 'entry') return entriesOf(node.key, node.entry.path);
      return linesOf(node.key).map((bookmark) => ({
        kind: 'line' as const,
        key: `${bookmark.path}:${String(bookmark.line)}`,
        bookmark,
      }));
    },
    key: (node) => node.key,
    isLeaf: (node) =>
      node.kind === 'line' ||
      (node.kind === 'entry' && node.entry.kind === 'file') ||
      (node.kind === 'file' && linesOf(node.key).length === 0),
  });
  // Open, as IntelliJ's, a file as its first bookmark's added too; one closed stays so; a folder
  // isn't until it's opened. Read again as
  // the bookmarks change.
  model.expand(top);
  const seen = new Set<string>();
  const watch = effect(() => {
    const tops = topsOf();
    untracked(() => {
      for (const { key, kind } of tops) {
        if (kind !== 'folder' && !seen.has(key)) model.expanded.add(key);
        seen.add(key);
      }
      void model.refresh();
    });
    return undefined;
  });
  const deleting: Deleting = {
    selected: () =>
      listed().filter((bookmark) =>
        model.selectedNodes.some((node) =>
          node.kind === 'list'
            ? false
            : node.kind === 'file'
              ? node.path === bookmark.path
              : node.bookmark === bookmark,
        ),
      ),
    delete: () => {
      const at = model.rows.findIndex((row) => model.selection.has(row.key));
      const gone = new Set(deleting.selected());
      keep(
        env.id,
        listed().filter((bookmark) => !gone.has(bookmark)),
      );
      // Then the row in the first one's place, for the keyboard to go on from.
      void model.refresh().then(() => {
        const { rows } = model;
        model.select(rows[Math.min(at, rows.length - 1)]?.key);
      });
    },
  };
  onCleanup(() => {
    watch.dispose();
    if (focusedTree.peek() === deleting) focusedTree.set(undefined);
  });
  // Next and Previous Occurrence, as IntelliJ's (`BookmarksView`, `BookmarkOccurrence`): the line
  // bookmarks, in the list's order (its snapshot's), from the selected node's bookmark; from a node
  // without one, the first or the last; no going round. Each selected, then opened.
  const step = (forward: boolean) => {
    const list = listed();
    const lines = list.filter(onLine);
    const node = model.rows.find((row) => row.key === model.selected)?.node;
    const from = node && node.kind !== 'list' && node.bookmark ? list.indexOf(node.bookmark) : -1;
    if (from < 0) return forward ? lines[0] : lines.at(-1);
    const rest = forward ? list.slice(from + 1) : list.slice(0, from).reverse();
    return rest.find(onLine);
  };
  onCleanup(
    provideOccurrences('bookmarks', {
      has: (forward) => step(forward) !== undefined,
      go: (forward) => {
        const bookmark = step(forward) as LineBookmark;
        const key = `${bookmark.path}:${String(bookmark.line)}`;
        model.select(key);
        void model.reveal([top.key, bookmark.path, key]);
        props.go(bookmark);
      },
    }),
  );
  return (
    <div
      class="playground-bookmarks"
      on:focusin={() => {
        focusedTree.set(deleting);
      }}
      on:focusout={() => {
        focusedTree.set(undefined);
      }}
    >
      <TreeView
        model={model}
        onContextMenu={(event, node) => {
          if (node.kind === 'list' || node.kind === 'entry') return;
          const context: BookmarkRowContext = {
            tree: deleting,
            bookmark: model.selection.size === 1 ? node.bookmark : undefined,
          };
          openContextMenu(props.services, ROW_MENU, event, context);
        }}
        label="Bookmarks"
        openParents
        row={(node) => {
          if (node.kind === 'list') {
            return [
              // IntelliJ's is its bookmark group icon (a claim: the bookmark's drawn in its place).
              icon('bookmark'),
              <b class="playground-occurrences__name">{node.name}</b>,
              <span class="playground-occurrences__count">Default</span>,
            ];
          }
          if (node.kind === 'line') {
            // With the bookmark's icon, as IntelliJ's line nodes (`wrapIcon(null)`: its type's).
            return [
              bookmarkIcon(node.bookmark),
              <span class="playground-occurrences__count">{`${String(node.bookmark.line + 1)}:`}</span>,
              <span class="playground-occurrences__text">
                {() => descriptionOf(node.bookmark)}
              </span>,
            ];
          }
          if (node.kind === 'entry') {
            const { kind, path, name } = node.entry;
            return [
              kind === 'file' ? fileIcon(path) : folderIcon(),
              <span class="playground-occurrences__name">{name}</span>,
            ];
          }
          // As IntelliJ's `addTextTo`: the name, then the folder; with a description, it first, then
          // the rest muted, the folder in brackets.
          const bookmark = node.bookmark;
          const { name, folder } = nameOf(env.id, bookmark ?? { path: node.key });
          const description = bookmark?.description ?? '';
          return [
            bookmark ? bookmarkIcon(bookmark) : fileIcon(node.key),
            description === '' ? (
              <span class="playground-occurrences__name">{name}</span>
            ) : (
              [
                <span class="playground-occurrences__name">{description}</span>,
                <span class="playground-occurrences__count">{name}</span>,
              ]
            ),
            folder === undefined ? null : (
              <span class="playground-occurrences__count">
                {description === '' ? folder : `(${folder})`}
              </span>
            ),
          ];
        }}
        onOpen={(node) => {
          if (node.kind === 'entry') {
            const { path, kind } = node.entry;
            props.go(kind === 'file' ? { path } : { path, folder: true });
            return;
          }
          // A file without a bookmark of its own: opened, as a file bookmark is.
          if (node.kind !== 'list') props.go(node.bookmark ?? { path: node.key });
        }}
      />
    </div>
  );
}
