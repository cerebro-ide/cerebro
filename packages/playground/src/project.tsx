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
// Opened File, each off to start with (`ProjectViewState`), kept in the browser's storage; then
// Appearance's and Sort By's (project-view.ts).

import { onCleanup } from '@cerebro-ide/jsx';
import type { EditorArea, Environment, Tab } from '@cerebro-ide/layout';
import { computed, effect, signal, untracked } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView, type TreeSource } from '@cerebro-ide/ui-tree';
import { formatCommitDate } from './dates.js';
import { RELOAD_EVERY } from './documents.js';
import { target } from './edit.js';
import { natural } from './compare.js';
import { active, currentHost, hostFor, type Host } from './environments.js';
import { fileIcon, folderIcon } from './file-icons.js';
import { nestingDialog } from './file-nesting.js';
import { icon } from './icons.js';
import { fileStatusClass, folderStatusClass } from './file-status.js';
import { hasErrors, hasErrorsBeneath } from './problems.js';
import {
  arrange,
  Choice,
  compactFolders,
  fileDetails,
  foldersOnTop,
  formatSize,
  needsDetails,
  nestFiles,
  nestingRules,
  showIgnored,
  shownName,
  showScratches,
  sortBy,
  SORTS,
} from './project-view.js';
import { coverageShare } from './test-coverage.js';

export interface FileNode {
  path: string;
  name: string;
  /**
   * A group is the tree's, not a file or folder to act on: Scratches and Consoles, and Scratches in
   * it, whose path is the scratch files' folder.
   */
  kind: 'file' | 'directory' | 'group';
  /** A folder's, those it's all there is in, which aren't rows of their own (`src/main`). */
  above?: string;
  /** Git ignores it: its name shows in the ignored colour, as in the Commit tool window. */
  ignored?: boolean;
  /** A file's size and when it last changed, where the view's choices need them. */
  size?: number;
  modified?: number;
  /** Open from outside the worktree, under External Files. */
  external?: true;
  /** The files shown under this one, by the nesting rules (file-nesting.tsx). */
  nested?: readonly FileNode[];
}

/** A file is, but one with others nested under it. */
const isLeaf = (node: FileNode) => node.kind === 'file' && node.nested === undefined;

/**
 * The sample paths as a tree, under the environment's folder: `src/main.ts` gives the folder `src`
 * with the file in it.
 */
function sampleSource(root: FileNode, paths: readonly string[]): TreeSource<FileNode> {
  return {
    children: (node) => {
      if (!node) return [root];
      if (node.nested) return node.nested;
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
      return arrange([...seen.values()]);
    },
    key: (node) => node.path,
    isLeaf,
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

/** The files open from outside the worktree, after its folder, while there are any. */
const EXTERNAL_FILES: FileNode = { path: 'external-files', name: 'External Files', kind: 'group' };

/** The files open in a worktree's editor from outside it, scratch files too, by their paths. */
function openedOutside({ id, editor }: Environment): string[] {
  const open = editor.groups.flatMap((group) => group.tabs.map((tab) => tab.id));
  // A tab of anything else isn't known by a full path.
  return [...new Set(open)]
    .filter((path) => /^([a-z]:)?\//i.test(path) && !path.startsWith(`${id}/`))
    .sort(natural);
}

/**
 * A worktree's tree through its host: its folder, the files open from outside it, then Scratches
 * and Consoles, with Scratches in it once the app's folder of them has one, as IntelliJ shows it.
 */
function hostSource(host: Host, root: FileNode, env: Environment): TreeSource<FileNode> {
  const list = async (path: string) =>
    (await host.request('fs.list', {
      path,
      ...(needsDetails() ? { details: true } : {}),
      ...(compactFolders.peek() ? { compact: true } : {}),
    })) as FileNode[];
  const scratches = () => host.request('scratches.folder') as Promise<string | null>;
  const external = async (): Promise<FileNode[]> => {
    const paths = untracked(() => openedOutside(env));
    const folder = paths.length > 0 ? await scratches() : null;
    return paths
      .filter((path) => folder === null || !path.startsWith(`${folder}/`))
      .map((path) => ({
        path,
        name: path.slice(path.lastIndexOf('/') + 1),
        kind: 'file',
        external: true,
      }));
  };
  return {
    children: async (node) => {
      if (!node) {
        return [
          root,
          ...((await external()).length > 0 ? [EXTERNAL_FILES] : []),
          ...(showScratches.peek() ? [SCRATCHES_AND_CONSOLES] : []),
        ];
      }
      if (node.nested) return node.nested;
      if (node === EXTERNAL_FILES) return external();
      if (node !== SCRATCHES_AND_CONSOLES) return arrange(await list(node.path));
      const folder = await scratches();
      if (folder === null || (await list(folder)).length === 0) return [];
      return [{ path: folder, name: 'Scratches', kind: 'group' }];
    },
    key: (node) => node.path,
    isLeaf,
  };
}

/**
 * An environment's tree: its worktree's folder, as IntelliJ's Project view shows a project's content
 * root, opened; its files through the host, else the samples.
 */
function modelFor(env: Environment, samples: readonly string[]): TreeModel<FileNode> {
  let model = models.get(env.id);
  if (!model) {
    const host = hostFor(env.id);
    const root: FileNode = { path: env.id, name: env.name, kind: 'directory' };
    const source: TreeSource<FileNode> = host
      ? hostSource(host, root, env)
      : sampleSource(root, samples);
    model = new TreeModel(source);
    model.expand(root);
    models.set(env.id, model);
  }
  return model;
}

/** IntelliJ's Open Files with Single Click (`autoscrollToSource`). */
export const openFilesOnClick = new Choice('openFilesWithSingleClick');
/** IntelliJ's Open Directories with Single Click (a toggle click count of 1). */
export const openDirectoriesOnClick = new Choice('openDirectoriesWithSingleClick');
/** IntelliJ's Always Select Opened File (`autoscrollFromSource`). */
export const alwaysSelectOpened = new Choice('alwaysSelectOpened');

/** WebStorm's Enable Preview Tab: a file selected opens in the preview tab. */
export const previewTab = new Choice('previewTab');

/**
 * How long after the selection moves Open Files with Single Click opens the file, as IntelliJ's
 * (`ide.autoscroll.to.source.delay`); a click opens it at once.
 */
export const OPEN_DELAY = 100;

/** Every tree read again, as after a choice of what they show. */
function refreshTrees(): void {
  for (const model of models.values()) void model.refresh();
}

/** The Options menu: Behavior's choices, then Appearance's, with Sort By's in a menu of their own. */
export function setupProjectOptions({ commands, menus }: MenuServices): void {
  const add = (menu: string, name: string, label: string, choice: Choice, changed?: () => void) => {
    const id = `project.${name}`;
    commands.register({
      id,
      label,
      checked: () => choice.get(),
      run: () => {
        choice.set(!choice.peek());
        changed?.();
      },
    });
    menus.contribute({ menu, item: { command: id } });
  };
  const options = 'project/options';
  menus.contribute({ menu: options, item: { heading: 'Behavior' } });
  add(options, 'previewTab', 'Enable Preview Tab', previewTab);
  add(options, 'openFilesWithSingleClick', 'Open Files with Single Click', openFilesOnClick);
  add(
    options,
    'openDirectoriesWithSingleClick',
    'Open Directories with Single Click',
    openDirectoriesOnClick,
  );
  add(options, 'alwaysSelectOpened', 'Always Select Opened File', alwaysSelectOpened);

  menus.contribute({ menu: options, item: { heading: 'Appearance' } });
  add(options, 'compactFolders', 'Compact Middle Directories', compactFolders, refreshTrees);
  add(options, 'ignoredFiles', 'Ignored Files', showIgnored, refreshTrees);
  add(options, 'scratches', 'Scratches and Consoles', showScratches, refreshTrees);
  add(options, 'fileDetails', 'File Details', fileDetails, refreshTrees);
  commands.register({
    id: 'project.fileNesting',
    label: 'File Nesting',
    dialog: true,
    run: async () => {
      const chosen = await nestingDialog({
        on: nestFiles.peek(),
        rules: nestingRules.value.peek(),
      });
      if (!chosen) return;
      nestFiles.set(chosen.on);
      nestingRules.set(chosen.rules);
      refreshTrees();
    },
  });
  menus.contribute({ menu: options, item: { command: 'project.fileNesting' } });

  const sorting = 'project/sortBy';
  menus.contribute({ menu: options, item: { submenu: sorting, label: 'Sort By' } });
  for (const [by, label] of SORTS) {
    const id = `project.sortBy.${by}`;
    commands.register({
      id,
      label,
      checked: () => sortBy.value.get() === by,
      run: () => {
        sortBy.set(by);
        refreshTrees();
      },
    });
    menus.contribute({ menu: sorting, item: { command: id } });
  }
  add(sorting, 'foldersOnTop', 'Folders Always on Top', foldersOnTop, refreshTrees);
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
export async function selectInTree(path: string, samples: readonly string[]): Promise<boolean> {
  const env = active();
  if (!env) return false;
  const app = currentHost() !== undefined;
  const root = app ? `${env.id}/` : '';
  // One from outside the worktree is under External Files, if it's open; a scratch file isn't.
  if (!path.startsWith(root)) {
    if (!app) return false;
    const model = modelFor(env, samples);
    // Just opened, it may not be listed yet.
    await model.refresh();
    return model.reveal([EXTERNAL_FILES.path, path]);
  }
  const parts = path.slice(root.length).split('/');
  const keys = [env.id, ...parts.map((_, i) => root + parts.slice(0, i + 1).join('/'))];
  const model = modelFor(env, samples);
  if (await model.reveal(keys)) return true;
  // Nested under another file of its folder, which is read by now: through that one.
  const siblings = model.loaded.get(keys.at(-2) as string);
  const above = siblings?.find((node) => node.nested?.some((one) => one.path === path));
  return above ? model.reveal([...keys.slice(0, -1), above.path, path]) : false;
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
        // One opened from outside the worktree, or closed, shows at once.
        const outside = computed(() => openedOutside(env).join('\n'));
        let shown = untracked(() => outside.get());
        const listing = effect(() => {
          if (outside.get() !== shown) {
            shown = outside.peek();
            refresh();
          }
          return undefined;
        });
        onCleanup(() => {
          following.dispose();
          listing.dispose();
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
                    node.ignored
                      ? 'playground-change--ignored'
                      : node.kind === 'directory'
                        ? folderStatusClass(node.path)
                        : fileStatusClass(node.path),
                    (node.kind === 'directory'
                      ? hasErrorsBeneath(node.path)
                      : [node, ...(node.nested ?? [])].some((one) => hasErrors(one.path))) &&
                      'playground-problem-file',
                  ]
                    .filter(Boolean)
                    .join(' ')
                }
              >
                {shownName(node)}
              </span>,
              // The worktree's folder: its name in bold, then where it is, as IntelliJ's.
              node.path === env.id && hostFor(env.id) && (
                <span class="playground-project__location">{node.path}</span>
              ),
              // One from outside it: its folder.
              node.external && (
                <span class="playground-project__location">
                  {node.path.slice(0, node.path.lastIndexOf('/'))}
                </span>
              ),
              () => {
                const share = coverageShare(env.id, node.path);
                return share && <span class="playground-project__location">{share}</span>;
              },
              () =>
                fileDetails.get() &&
                node.modified !== undefined && (
                  <span class="playground-project__location">
                    {`${formatCommitDate(node.modified)}, ${formatSize(node.size as number)}`}
                  </span>
                ),
            ]}
            openSelected
            // A file with others nested under it opens as any; its arrow shows them.
            openParents={(node) => node.kind === 'file'}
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
