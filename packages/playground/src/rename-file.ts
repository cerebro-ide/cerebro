// Rename in the Project view's menu, and its key while the view has the focus, as IntelliJ's
// RenameElement there: a file's or folder's new name, asked for in IntelliJ's words
// (RefactoringBundle's `rename.0.to`). Saves under way, and unsaved edits, are saved first; then
// a file's language server changes what refers to it (TypeScript's, its imports: IntelliJ's
// "Search for references", on by default); the host renames it, never over another; the tabs of
// what moved follow it, as what's kept of its files does (bookmarks, review notes, their places), and it's selected again in the view. It's the editor's Rename command,
// whose keys each keymap gives: the editor runs its own (a symbol's, through its language
// server), and the Project view's selection takes this one.

import type { EditorArea } from '@cerebro-ide/layout';
import { prompt } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { TabContext } from './commands.js';
import { editFiles, saveAll, type FileEdits } from './documents.js';
import { active, hostFor, type Host } from './environments.js';
import type { Moved } from './kept-lists.js';
import { EDITOR_ACTIONS } from './keymaps.js';
import { notificationsOf } from './notifications.js';
import { editorHas, runInEditor } from './editor-actions.js';
import { projectTarget, selectNew, type FileNode } from './project.js';

const notifications = notificationsOf('files');

export interface RenameFileSetup {
  /** The editor area whose tabs follow what's renamed. */
  editor: () => EditorArea | undefined;
}

/**
 * Why a file or folder can't be renamed to `name` beside `entries`, in IntelliJ's words, or
 * undefined if it can: one name, not a path, and none there already.
 */
export function renameError(name: string, entries: readonly FileNode[]): string | undefined {
  if (name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
    return `'${name}' is an invalid file name`;
  }
  return entries.some((entry) => entry.name === name) ? `File ${name} already exists` : undefined;
}

/**
 * Where a file's name ends without its extension, as IntelliJ's `selectNameWithoutExtension`: what
 * Rename and Copy select. A folder's, or one with no extension, is the whole name.
 */
export function nameEnd(node: Pick<FileNode, 'name' | 'kind'>): number {
  const dot = node.kind === 'file' ? node.name.lastIndexOf('.') : -1;
  return dot > 0 ? dot : node.name.length;
}

/** `path` with `from`, or a folder holding it, as `to`; else undefined. */
export function movedPath(path: string, from: string, to: string): string | undefined {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : undefined;
}

/** Called as a file or folder has moved, before its tabs follow it. */
type MovedListener = (worktree: string, moved: Moved) => void;
const listeners = new Set<MovedListener>();

/** What's kept of a worktree's files by their paths follows them as they're moved. */
export function onMoved(listener: MovedListener): void {
  listeners.add(listener);
}

/** A file or folder moved, by Rename or by a Paste after Cut. */
export interface Moving {
  worktree: string;
  host: Host;
  node: FileNode;
  to: string;
  /** The editor area whose tabs follow it. */
  editor: EditorArea;
  /** What's done, as IntelliJ names it: in the Local History's label and a failure's title. */
  title: 'Rename' | 'Move';
  /** Whether what refers to a file changes with it: IntelliJ's "Search for references". */
  references: boolean;
  /** Whether it goes over a file there. */
  over?: boolean;
}

/**
 * Moves a file or folder: saves what's unsaved, changes what refers to a file as its language
 * server says, has the host move it, and has its tabs follow it and the view select it. Whether it
 * moved; why not is said.
 */
export async function moveEntry(moving: Moving): Promise<boolean> {
  const { worktree, host, node, to, editor, title } = moving;
  try {
    await saveAll();
    if (moving.references) {
      const edits = (await host.request('lsp.willRename', {
        worktree,
        path: node.path,
        to,
      })) as FileEdits[] | null;
      const { failed } = edits ? await editFiles(edits, title) : { failed: [] };
      if (failed.length > 0) {
        notifications.notify({
          title,
          content: `Not changed: ${failed.map((f) => `${f.path}: ${f.error}`).join(', ')}`,
          type: 'warning',
        });
      }
    }
    await host.request('fs.rename', {
      path: node.path,
      to,
      ...(moving.over ? { over: true } : {}),
    });
  } catch (error) {
    notifications.notify({
      title: `Cannot ${title}`,
      content: (error as Error).message,
      type: 'error',
    });
    return false;
  }
  const follow: Moved = (path) => movedPath(path, node.path, to);
  for (const listener of listeners) listener(worktree, follow);
  for (const tab of editor.groups.flatMap((group) => group.tabs)) {
    const moved = follow(tab.id);
    if (moved !== undefined) {
      editor.replaceTab(tab.id, { id: moved, title: moved.slice(moved.lastIndexOf('/') + 1) });
    }
  }
  if (to.startsWith(`${worktree}/`)) await selectNew(worktree, to);
  return true;
}

/**
 * Rename, as IntelliJ's RenameElement: the editor's, at its caret, when an editor has the keyboard
 * (or had it before a menu); else the Project view's selection, not the worktree itself.
 */
export function setupRenameFile(services: MenuServices, setup: RenameFileSetup): void {
  const { commands, menus } = services;
  const target = (context: unknown) => {
    const node = projectTarget(context as TabContext | undefined);
    const env = active();
    return node && env && hostFor(env.id) && node.path !== env.id ? node : undefined;
  };
  commands.register({
    id: EDITOR_ACTIONS.rename,
    label: '&Rename',
    dialog: true,
    enabled: (context) => editorHas('rename') || target(context) !== undefined,
    run: async (context) => {
      if (runInEditor('rename')) return;
      const node = target(context) as FileNode;
      const worktree = (active() as { id: string }).id;
      const host = hostFor(worktree) as NonNullable<ReturnType<typeof hostFor>>;
      const folder = node.path.slice(0, node.path.lastIndexOf('/'));
      const entries = (await host.request('fs.list', { path: folder })) as FileNode[];
      const name = await prompt({
        title: 'Rename',
        label: `Rename ${node.kind === 'file' ? 'file' : 'directory'} '${node.name}' to:`,
        value: node.name,
        selected: [0, nameEnd(node)],
        validate: (typed) => (typed === node.name ? undefined : renameError(typed, entries)),
        valid: (typed) => typed !== node.name,
      });
      if (name === undefined) return;
      await moveEntry({
        worktree,
        host,
        node,
        to: `${folder}/${name}`,
        editor: setup.editor() as EditorArea,
        title: 'Rename',
        references: true,
      });
    },
  });
  // Before Bookmarks, as IntelliJ's RenameElement before its Refactoring group.
  menus.contribute({
    menu: 'project/node',
    item: { command: EDITOR_ACTIONS.rename },
    group: 'd-bookmarks',
    order: -1,
  });
}
