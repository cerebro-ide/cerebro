// Comparing files as they are, as IntelliJ's: Compare Files, for the two selected in the Project
// view (its `CompareTwoFiles`); Compare Directories, for two folders, what differs in the Changes
// tool window; Compare With…, for one and another chosen among the project's;
// Compare File with Editor, for one and the file being edited (`CompareFileWithEditor`); and
// Compare with Clipboard, for the editor's selection, or its file where nothing's selected
// (`CompareClipboardWithSelection`). Files show as any diff does, in a window or a tab, the one on
// the side that's the worktree's edited there; the clipboard's text is no file, so it shows in a
// dialog, as the history for a selection does.

import type { Tab } from '@cerebro-ide/layout';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { fileIn, selectedText } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import { tabPath } from './changes.js';
import { blankDiffTab, diffPath, diffRange, diffTab } from './tab-ids.js';
import type { TabContext } from './commands.js';
import { DiffViewer, FILE, sidesSwapped } from './diff-viewer.js';
import { showFoldersDiff } from './diff-with-working-tree.js';
import { documentRead, saveBeforeGit } from './documents.js';
import { target } from './edit.js';
import { tabSizeFor } from './editor-config.js';
import { active, hostFor, type Host } from './environments.js';
import { fileIcon } from './file-icons.js';
import { notificationsOf } from './notifications.js';
import { projectTargets, type FileNode } from './project.js';
import { settingsFor } from './settings.js';
import { editorFontSize } from './viewing.js';

const notifications = notificationsOf('files');

export interface CompareSetup {
  /** The tab shown in the active group: its file is the one being edited. */
  activeTab: () => string | undefined;
  open: (tab: Tab) => void;
  /** Puts a tab in the place of the tab `id`. */
  replace: (id: string, tab: Tab) => void;
}

/**
 * The diff of two files, `left` and `right` as they're given: of the one in the worktree, against
 * the other; undefined where neither is in it (two scratches).
 */
export function comparisonOf(worktree: string, left: string, right: string): Tab | undefined {
  const inside = (path: string) =>
    path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : undefined;
  const file = inside(right);
  if (file !== undefined) return diffTab(file, { from: `${FILE}${left}` });
  const other = inside(left);
  return other === undefined
    ? undefined
    : diffTab(other, { from: `${FILE}${right}`, swapped: true });
}

export function setupCompareFiles(services: MenuServices, setup: CompareSetup): void {
  const { commands, menus } = services;
  /** The files selected in the Project view, while it has the focus: none with a folder in them. */
  const selected = (context: unknown): string[] => {
    const nodes = projectTargets(context as TabContext | undefined) ?? [];
    const env = active();
    return env && hostFor(env.id) && nodes.every((node) => node.kind === 'file')
      ? nodes.map((node) => node.path)
      : [];
  };
  /** The two as a diff, if they can be one. */
  const compared = (left: string | undefined, right: string | undefined) => {
    const env = active();
    return env && left !== undefined && right !== undefined && left !== right
      ? comparisonOf(env.id, left, right)
      : undefined;
  };
  const show = async (tab: Tab) => {
    // Read from the disk, so the edits are saved first.
    await saveBeforeGit();
    setup.open(tab);
  };

  /** The diff of two files in the active tab, the other way round. */
  const swapped = () => {
    const id = setup.activeTab();
    const path = id === undefined ? undefined : diffPath(id);
    const env = active();
    if (id === undefined || path === undefined || !env) return undefined;
    const other = sidesSwapped(env.id, path, diffRange(id));
    return other && { id, tab: diffTab(other.path, other.range) };
  };
  commands.register({
    id: 'diff.swapSides',
    label: 'Swap Sides',
    icon: 'swapSides',
    enabled: () => swapped() !== undefined,
    run: async () => {
      const { id, tab } = swapped() as { id: string; tab: Tab };
      await saveBeforeGit();
      setup.replace(id, tab);
    },
  });

  /** The two folders selected in the Project view, the worktree's both: each one's node. */
  const folders = (context: unknown) => {
    const nodes = projectTargets(context as TabContext | undefined) ?? [];
    const env = active();
    const both =
      env &&
      hostFor(env.id) &&
      nodes.length === 2 &&
      nodes.every((node) => node.kind === 'directory' && node.path.startsWith(`${env.id}/`));
    return both ? nodes : undefined;
  };
  commands.register({
    id: 'files.compareFolders',
    label: 'Compare Directories',
    icon: 'diff',
    visible: (context) => folders(context) !== undefined,
    enabled: (context) => folders(context) !== undefined,
    run: async (context) => {
      const [left, right] = folders(context) as [FileNode, FileNode];
      const worktree = (active() as { id: string }).id;
      await saveBeforeGit();
      showFoldersDiff(
        hostFor(worktree) as Host,
        worktree,
        left.path,
        right.path.slice(worktree.length + 1),
      );
    },
  });

  const two = (context: unknown) => {
    const files = selected(context);
    return files.length === 2 ? compared(files[0], files[1]) : undefined;
  };
  commands.register({
    id: 'files.compare',
    label: 'Compare Files',
    icon: 'diff',
    visible: (context) => selected(context).length === 2,
    enabled: (context) => two(context) !== undefined,
    run: (context) => show(two(context) as Tab),
  });

  const one = (context: unknown) => {
    const files = selected(context);
    return files.length === 1 ? files[0] : undefined;
  };
  commands.register({
    id: 'files.compareWith',
    label: 'Compare With',
    dialog: true,
    visible: (context) => one(context) !== undefined,
    run: async (context) => {
      const file = one(context) as string;
      const worktree = (active() as { id: string }).id;
      try {
        const paths = (await hostFor(worktree)?.request('git.files', {
          path: worktree,
        })) as string[];
        const items = paths
          .filter((path) => `${worktree}/${path}` !== file)
          .map((path) => {
            const slash = path.lastIndexOf('/');
            return {
              path,
              label: path.slice(slash + 1),
              icon: () => fileIcon(path),
              ...(slash < 0 ? {} : { detail: path.slice(0, slash) }),
            };
          });
        const title = `Compare ${file.slice(file.lastIndexOf('/') + 1)} With`;
        const chosen = await openPicker({
          label: title,
          header: () => <span class="playground-popup__title">{title}</span>,
          placeholder: 'Search for a file',
          position: 'top',
          items: (query) => fuzzyFilter(items, query),
        }).result;
        // The one chosen is in the worktree, so there's a diff.
        if (chosen) await show(comparisonOf(worktree, file, `${worktree}/${chosen.path}`) as Tab);
      } catch (error) {
        notifications.notify({
          title: 'Cannot Compare Files',
          content: (error as Error).message,
          type: 'error',
        });
      }
    },
  });

  const withEditor = (context: unknown) => {
    const tab = setup.activeTab();
    return compared(one(context), tab === undefined ? undefined : tabPath(tab));
  };
  commands.register({
    id: 'files.compareWithEditor',
    label: 'Compare File with Editor',
    visible: (context) => withEditor(context) !== undefined,
    run: (context) => show(withEditor(context) as Tab),
  });
  for (const command of [
    'files.compare',
    'files.compareFolders',
    'files.compareWith',
    'files.compareWithEditor',
  ]) {
    menus.contribute({ menu: 'project/node', item: { command }, group: 'g-compare' });
  }

  commands.register({
    id: 'diff.blank',
    label: 'Open Blank Diff',
    icon: 'diff',
    run: () => {
      setup.open(blankDiffTab());
    },
  });

  /** The editor's selection, or its whole text, with its file; none out of a file's editor. */
  const edited = () => {
    const element = target();
    const path = element && fileIn(element);
    const doc = path === undefined ? undefined : documentRead(path);
    if (!element || path === undefined || !doc) return undefined;
    const picked = selectedText(element);
    return { path, text: picked === '' ? doc.text.peek().toString() : picked };
  };
  commands.register({
    id: 'files.compareWithClipboard',
    label: 'Compare with Clipboard',
    enabled: () => edited() !== undefined,
    run: async () => {
      const { path, text } = edited() as { path: string; text: string };
      const clipboard = await navigator.clipboard.readText();
      const settings = settingsFor(active()?.id);
      openDialog<never>({
        title: `Clipboard vs ${path.slice(path.lastIndexOf('/') + 1)}`,
        width: 1100,
        cancelLabel: '&Close',
        content: () => (
          <div class="playground-compare-clipboard">
            <DiffViewer
              services={services}
              worktree={active()?.id}
              path={path}
              original={clipboard}
              text={text}
              fontSize={() => editorFontSize(settings)}
              tabSize={() => tabSizeFor(path, settings)}
              focus
            />
          </div>
        ),
      });
    },
  });
  menus.contribute({
    menu: 'editor/content',
    item: { command: 'files.compareWithClipboard' },
    group: 'i-compare',
  });
}
