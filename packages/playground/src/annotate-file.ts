// Annotate with Git Blame (blame.tsx) for the editor's file, or a repository version: from the
// gutter's menu, the Project view's, a tab's, and Git → Current File.

import type { Tab } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { annotated, type Annotated } from './blame.js';
import { notCommitted } from './changes.js';
import type { TabContext } from './commands.js';
import { active, gitRepository, hostFor } from './environments.js';
import { projectTarget } from './project.js';
import { revisionOf } from './tab-ids.js';

/** A file in the active git worktree, or one as it was at a commit, by its tab's id. */
function fileIn(tab: string | undefined): Annotated | undefined {
  const env = active();
  if (!env || tab === undefined || !hostFor(env.id) || !gitRepository.get()) return undefined;
  // A repository version, as IntelliJ's AnnotateVcsVirtualFileAction annotates it.
  const version = revisionOf(tab);
  if (version) return { worktree: env.id, ...version };
  const prefix = `${env.id}/`;
  return tab.startsWith(prefix) ? { worktree: env.id, path: tab.slice(prefix.length) } : undefined;
}

export function setupAnnotateFile(
  { commands, menus }: MenuServices,
  setup: {
    /** The active editor tab's id. */
    activeTab: () => string | undefined;
    /** Opens a tab in the editor. */
    open: (tab: Tab) => void;
  },
): void {
  /** The file the Project view's menu is for, while it has the focus: null for a folder. */
  const inProject = (c: unknown) => {
    const node = projectTarget(c as TabContext | undefined);
    return node === undefined ? undefined : node?.kind === 'file' ? node.path : null;
  };
  /**
   * The file a command is for: the gutter's, the Project view's, the tab's (from its menu), or the
   * active editor's.
   */
  const target = (c: unknown) => {
    const gutter = (c as { file?: string } | undefined)?.file;
    if (gutter !== undefined) return gutter;
    const node = inProject(c);
    if (node !== undefined) return node ?? undefined;
    const menu = c as TabContext | undefined;
    return menu?.tabMenu ? menu.tab : setup.activeTab();
  };
  commands.register({
    id: 'vcs.annotate',
    label: 'A&nnotate with Git Blame',
    // Hidden for a file git hasn't committed, as IntelliJ's AnnotateToggleAction.
    visible: (c) => {
      const file = fileIn(target(c));
      return (
        file !== undefined && (file.hash !== undefined || !notCommitted(file.worktree, file.path))
      );
    },
    checked: (c) => annotated.has(target(c) as string),
    run: (c) => {
      const file = target(c) as string;
      if (annotated.has(file)) {
        annotated.delete(file);
        return;
      }
      annotated.set(file, fileIn(file) as Annotated);
      // From the Project view, in the file's editor, opened for it as IntelliJ's
      // AnnotateLocalFileAction opens one.
      if (inProject(c)) setup.open({ id: file, title: file.slice(file.lastIndexOf('/') + 1) });
    },
  });
  // The gutter's menu, Annotate first, as IntelliJ's; Git → Current File, after Uncommitted Changes.
  menus.contribute({ menu: 'editor/gutter', item: { command: 'vcs.annotate' }, group: 'a' });
  menus.contribute({
    menu: 'main/git',
    item: { submenu: 'main/git/file', label: 'Current File' },
    group: 'b',
    order: 1,
  });
  menus.contribute({ menu: 'main/git/file', item: { command: 'vcs.annotate' } });
}
