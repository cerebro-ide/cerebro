// The Project tool window: the active environment's files as a tree, under its worktree's folder,
// its name in bold and its path after, as IntelliJ's content root. In the desktop app they come
// from the host, folder by folder as they're opened, those git ignores in the ignored colour, as
// IntelliJ shows them; in a browser, from the sample paths. Each
// environment keeps its own tree, so switching back finds its folders as they were. While it shows,
// its folders are read again as the window gets the focus and every so often while it has it, as
// open files are, so files added or removed on disk show. A file with errors, and the folders it's
// in, have their names underlined with the error's wave, as IntelliJ marks problem files.
// Its Options menu's Behavior choices are IntelliJ's (`ProjectView.ToolWindow.Behavior.Actions`, in
// its order): Open Files with Single Click, Open Directories with Single Click, then Always Select
// Opened File, each off to start with (`ProjectViewState`), kept in the browser's storage.

import { onCleanup } from '@cerebro-ide/jsx';
import type { EditorArea, Tab } from '@cerebro-ide/layout';
import { effect, signal, untracked, type Signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView, type TreeSource } from '@cerebro-ide/ui-tree';
import { RELOAD_EVERY } from './documents.js';
import { target } from './edit.js';
import { active, currentHost, hostFor, type Host } from './environments.js';
import { fileIcon, folderIcon } from './file-icons.js';
import { icon } from './icons.js';
import { hasErrors, hasErrorsBeneath } from './problems.js';

export interface FileNode {
  path: string;
  name: string;
  /**
   * A group is the tree's, not a file or folder to act on: Scratches and Consoles, and Scratches in
   * it, whose path is the scratch files' folder.
   */
  kind: 'file' | 'directory' | 'group';
  /** Git ignores it: its name shows in the ignored colour, as in the Commit tool window. */
  ignored?: boolean;
}

/**
 * The sample paths as a tree, under the environment's folder: `src/main.ts` gives the folder `src`
 * with the file in it.
 */
function sampleSource(root: FileNode, paths: readonly string[]): TreeSource<FileNode> {
  return {
    children: (node) => {
      if (!node) return [root];
      const prefix = node === root ? '' : `${node.path}/`;
      const seen = new Map<string, FileNode>();
      for (const path of paths) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...rest] = path.slice(prefix.length).split('/');
        if (!name || seen.has(name)) continue;
        seen.set(name, {
          path: prefix + name,
          name,
          kind: rest.length > 0 ? 'directory' : 'file',
        });
      }
      return [...seen.values()].sort(
        (a, b) =>
          Number(a.kind === 'file') - Number(b.kind === 'file') || a.name.localeCompare(b.name),
      );
    },
    key: (node) => node.path,
    isLeaf: (node) => node.kind === 'file',
  };
}

/**
 * What Cut or Copy kept from the view, in its worktree, for Paste (file-clipboard.tsx). What's cut
 * shows greyed until it's pasted, or Escape in the view lets it go, as IntelliJ's.
 */
export const kept = signal<{ nodes: FileNode[]; worktree: string; cut: boolean } | undefined>(
  undefined,
);

const models = new Map<string, TreeModel<FileNode>>();

/** Scratches and Consoles, after the worktree's folder in the app, as IntelliJ's. */
const SCRATCHES_AND_CONSOLES: FileNode = {
  path: 'scratches-and-consoles',
  name: 'Scratches and Consoles',
  kind: 'group',
};

/**
 * A worktree's tree through its host: its folder, then Scratches and Consoles, with Scratches in it
 * once the app's folder of them has one, as IntelliJ shows it.
 */
function hostSource(host: Host, root: FileNode): TreeSource<FileNode> {
  const list = async (path: string) => (await host.request('fs.list', { path })) as FileNode[];
  return {
    children: async (node) => {
      if (!node) return [root, SCRATCHES_AND_CONSOLES];
      if (node !== SCRATCHES_AND_CONSOLES) return list(node.path);
      const folder = (await host.request('scratches.folder')) as string | null;
      if (folder === null || (await list(folder)).length === 0) return [];
      return [{ path: folder, name: 'Scratches', kind: 'group' }];
    },
    key: (node) => node.path,
    isLeaf: (node) => node.kind === 'file',
  };
}

/**
 * An environment's tree: its worktree's folder, as IntelliJ's Project view shows a project's content
 * root, opened; its files through the host, else the samples.
 */
function modelFor(
  env: { id: string; name: string },
  samples: readonly string[],
): TreeModel<FileNode> {
  let model = models.get(env.id);
  if (!model) {
    const host = hostFor(env.id);
    const root: FileNode = { path: env.id, name: env.name, kind: 'directory' };
    const source: TreeSource<FileNode> = host
      ? hostSource(host, root)
      : sampleSource(root, samples);
    model = new TreeModel(source);
    model.expand(root);
    models.set(env.id, model);
  }
  return model;
}

/** A Behavior choice, kept under `key`: off unless kept on, or if storage can't be read. */
function option(key: string): Signal<boolean> {
  const value = signal(
    (() => {
      try {
        return localStorage.getItem(key) === 'true';
      } catch {
        return false;
      }
    })(),
  );
  return value;
}

/** IntelliJ's Open Files with Single Click (`autoscrollToSource`). */
export const openFilesOnClick = option('cerebro.project.openFilesWithSingleClick');
/** IntelliJ's Open Directories with Single Click (a toggle click count of 1). */
export const openDirectoriesOnClick = option('cerebro.project.openDirectoriesWithSingleClick');
/** IntelliJ's Always Select Opened File (`autoscrollFromSource`). */
export const alwaysSelectOpened = option('cerebro.project.alwaysSelectOpened');

/** WebStorm's Enable Preview Tab: a file selected opens in the preview tab. */
export const previewTab = option('cerebro.project.previewTab');

/**
 * How long after the selection moves Open Files with Single Click opens the file, as IntelliJ's
 * (`ide.autoscroll.to.source.delay`); a click opens it at once.
 */
export const OPEN_DELAY = 100;

/** The Options menu's Behavior choices, under their heading. */
export function setupProjectOptions(services: MenuServices): void {
  const { commands, menus } = services;
  menus.contribute({ menu: 'project/options', item: { heading: 'Behavior' } });
  for (const [id, label, value, key] of [
    ['project.previewTab', 'Enable Preview Tab', previewTab, 'cerebro.project.previewTab'],
    [
      'project.openFilesWithSingleClick',
      'Open Files with Single Click',
      openFilesOnClick,
      'cerebro.project.openFilesWithSingleClick',
    ],
    [
      'project.openDirectoriesWithSingleClick',
      'Open Directories with Single Click',
      openDirectoriesOnClick,
      'cerebro.project.openDirectoriesWithSingleClick',
    ],
    [
      'project.alwaysSelectOpened',
      'Always Select Opened File',
      alwaysSelectOpened,
      'cerebro.project.alwaysSelectOpened',
    ],
  ] as const) {
    commands.register({
      id,
      label,
      checked: () => value.get(),
      run: () => {
        value.set(!value.peek());
        try {
          localStorage.setItem(key, String(value.peek()));
        } catch {
          // Storage may be blocked; the choice holds until reload.
        }
      },
    });
    menus.contribute({ menu: 'project/options', item: { command: id } });
  }
}

/**
 * IntelliJ's Open in Right Split, for the file selected in the Project view: in the split at the
 * right of the active one, made if there's none.
 */
export function setupOpenInRightSplit(
  { commands, menus, keymap }: MenuServices,
  editor: () => EditorArea | undefined,
  open: (tab: Tab) => void,
): void {
  const file = (context?: unknown) => {
    const nodes = projectTargets(context as { tabMenu?: true } | undefined);
    return nodes?.length === 1 && nodes[0]?.kind === 'file' ? nodes[0] : undefined;
  };
  commands.register({
    id: 'project.openInRightSplit',
    label: 'Open in Right Split',
    enabled: (context) => file(context) !== undefined,
    visible: (context) => file(context) !== undefined,
    run: (context) => {
      const { path, name } = file(context) as FileNode;
      editor()?.activateRight();
      open({ id: path, title: name });
    },
  });
  keymap?.bindDefault('Shift+Enter', 'project.openInRightSplit');
  menus.contribute({
    menu: 'project/node',
    item: { command: 'project.openInRightSplit' },
    group: 'e-open',
    order: -1,
  });
}

/**
 * Selects a file in the active environment's tree, opening the folders down to it, as IntelliJ's
 * Select Opened File. `path` is a tab's: the file's full path in the app, a sample's own.
 */
export function selectInTree(path: string, samples: readonly string[]): Promise<boolean> {
  const env = active();
  if (!env) return Promise.resolve(false);
  const app = currentHost() !== undefined;
  const root = app ? `${env.id}/` : '';
  if (!path.startsWith(root)) return Promise.resolve(false);
  const parts = path.slice(root.length).split('/');
  const keys = parts.map((_, i) => root + parts.slice(0, i + 1).join('/'));
  return modelFor(env, samples).reveal([env.id, ...keys]);
}

/** Reads a worktree's tree again, as after a file's made or deleted in it. */
export async function refreshTree(worktree: string): Promise<void> {
  await models.get(worktree)?.refresh();
}

/** Selects what was just made in a worktree, its tree read again first to have it. */
export async function selectNew(worktree: string, path: string): Promise<boolean> {
  await refreshTree(worktree);
  return selectInTree(path, []);
}

/**
 * The Project view's selected file, its full path, while the view has the focus (or had it before
 * a menu took it), as IntelliJ's actions take the files of the view with the focus: null when
 * what's selected there isn't a file; undefined when the view hasn't the focus.
 */
export function projectFile(): string | null | undefined {
  const node = projectNode();
  return node === undefined ? undefined : node?.kind === 'file' ? node.path : null;
}

/**
 * The Project view's selection, for a command that acts on it while the view has the focus, as
 * IntelliJ's actions take the focused view's: none (undefined) when its context is a tab's menu,
 * whose tab it acts on; else as `projectNode`.
 */
export function projectTarget(context?: { tabMenu?: true }): FileNode | null | undefined {
  return context?.tabMenu ? undefined : projectNode();
}

/**
 * Every file and folder selected in the Project view, as `projectTarget` for one: in the order they
 * show, without what's inside another of them (IntelliJ's `PsiTreeUtil.filterAncestors`, as its
 * Delete takes them). Undefined where `projectTarget` is.
 */
export function projectTargets(context?: { tabMenu?: true }): FileNode[] | undefined {
  if (projectTarget(context) === undefined) return undefined;
  const model = models.get((active() as { id: string }).id) as TreeModel<FileNode>;
  const nodes = model.selectedNodes.filter((node) => node.kind !== 'group');
  return nodes.filter(
    (node) =>
      !nodes.some((other) => other.kind === 'directory' && node.path.startsWith(`${other.path}/`)),
  );
}

/**
 * What's selected in the Project tool window, a file or a folder, while it has the focus: null when
 * nothing is; undefined when it hasn't the focus.
 */
export function projectNode(): FileNode | null | undefined {
  const env = active();
  if (!env || !target()?.closest('.playground-project')) return undefined;
  const model = models.get(env.id) as TreeModel<FileNode>;
  const node = model.rows.find((row) => row.key === model.selected)?.node;
  // A group is nothing to act on.
  return node === undefined || node.kind === 'group' ? null : node;
}

export function ProjectTree(props: {
  samples: readonly string[];
  /**
   * Opens a file in the active environment's editor, focused; with `focus` false, the focus left
   * where it is, as Open Files with Single Click opens it.
   */
  open: (tab: Tab, focus?: boolean) => void;
  /** Opens a file in the preview tab, the focus left where it is. */
  preview: (tab: Tab) => void;
  /** Opens the view's menu on the row it's asked on, selected (`projectNode`). */
  menu: (event: MouseEvent) => void;
}): Node {
  // Open Files with Single Click, as IntelliJ's (`AutoScrollToSourceHandler`, read from its
  // source): a file selected while the tree has the focus opens a moment later, the focus left in
  // the tree; a click on one opens it at once, selected already or not. With Enable Preview Tab, it
  // opens in the preview tab, as WebStorm's, that option on or off.
  const opens = () => previewTab.get() || openFilesOnClick.get();
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const preview = (node: FileNode | undefined) => {
    clearTimeout(waiting);
    if (node?.kind !== 'file') return;
    const tab = { id: node.path, title: node.name };
    if (previewTab.peek()) props.preview(tab);
    else props.open(tab, false);
  };
  onCleanup(() => {
    clearTimeout(waiting);
  });
  return (
    <div
      class="playground-project"
      on:click={(event) => {
        // A plain click on a row, not the second of a double click (Ctrl and Shift choose rows).
        const mods = event.ctrlKey || event.altKey || event.shiftKey || event.metaKey;
        const row = (event.target as Element).closest<HTMLElement>('.cerebro-tree-row');
        const env = active();
        if (!opens() || event.detail !== 1 || mods || !row || !env) return;
        const model = modelFor(env, props.samples);
        preview(model.rows.find((one) => one.key === row.dataset.key)?.node);
      }}
      on:keydown={(event) => {
        // Escape lets go of what's cut, and does nothing else then (PsiCopyPasteManager's
        // EscapeHandler).
        const mods = event.ctrlKey || event.altKey || event.shiftKey || event.metaKey;
        if (event.key !== 'Escape' || mods || kept.get()?.cut !== true) return;
        kept.set(undefined);
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {() => {
        const env = active();
        if (!env) return <p class="playground-project__empty">No environment open</p>;
        const model = modelFor(env, props.samples);
        // A folder that can't be read shows why in the tree.
        const refresh = () => void model.refresh();
        const timer = setInterval(() => {
          if (document.hasFocus()) refresh();
        }, RELOAD_EVERY);
        window.addEventListener('focus', refresh);
        onCleanup(() => {
          clearInterval(timer);
          window.removeEventListener('focus', refresh);
        });
        // The selection moved: its file opened a moment later, if it's the one row selected. Turned
        // on, it waits for the next move, as IntelliJ's.
        const following = effect(() => {
          const key = model.selected;
          clearTimeout(waiting);
          const focused = document.activeElement?.closest('.playground-project') != null;
          if (key === undefined || !focused || !untracked(opens)) {
            return undefined;
          }
          waiting = setTimeout(() => {
            const one = model.selection.size === 1;
            preview(one ? model.rows.find((row) => row.key === key)?.node : undefined);
          }, OPEN_DELAY);
          return undefined;
        });
        onCleanup(() => {
          following.dispose();
        });
        return (
          <TreeView
            model={model}
            label={`${env.name} files`}
            row={(node) => [
              node.kind === 'directory'
                ? folderIcon()
                : node.kind === 'group'
                  ? icon('note')
                  : fileIcon(node.name),
              <span
                class={() =>
                  [
                    node.path === env.id && 'playground-project__root',
                    kept.get()?.cut === true &&
                      kept.get()?.nodes.some((one) => one.path === node.path) === true &&
                      'playground-project--cut',
                    node.ignored && 'playground-change--ignored',
                    (node.kind === 'directory'
                      ? hasErrorsBeneath(node.path)
                      : hasErrors(node.path)) && 'playground-problem-file',
                  ]
                    .filter(Boolean)
                    .join(' ')
                }
              >
                {node.name}
              </span>,
              // The worktree's folder: its name in bold, then where it is, as IntelliJ's.
              node.path === env.id && hostFor(env.id) && (
                <span class="playground-project__location">{node.path}</span>
              ),
            ]}
            openSelected
            toggleOnClick={() => openDirectoriesOnClick.get()}
            onOpen={(node) => {
              props.open({ id: node.path, title: node.name });
            }}
            onContextMenu={(event) => {
              props.menu(event);
            }}
          />
        );
      }}
    </div>
  );
}
