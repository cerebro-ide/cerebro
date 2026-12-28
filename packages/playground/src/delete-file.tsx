// Delete in the Project view's and the Commit window's menus, and its key, as IntelliJ's one action in
// both ($Delete, given what to delete by the view it's in; DeleteHandler): asked
// first in IntelliJ's words (DeleteUtil's message), then moved to the system's trash, as IntelliJ
// does by default (GeneralSettings' `deleteToBin`). The view is read again, and the tabs of what's
// gone close as files deleted outside Cerebro do. Only in the desktop app, whose shell has the trash.
// Safe delete, as WebStorm's (from memory, a claim), looks first for what refers to them.

import { mnemonic, openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { deletable, refreshChanges } from './changes.js';
import type { TabContext } from './commands.js';
import { active } from './environments.js';
import { notificationsOf } from './notifications.js';
import type { Occurrences } from './find-window.js';
import { Choice } from './project-view.js';
import { projectTargets, refreshTree, type FileNode } from './project.js';

const notifications = notificationsOf('files');

export interface DeleteSetup {
  /** Reads the open files again, closing the tabs of those gone. */
  reload: () => Promise<void>;
  /** Where a file or a folder is referred to, from outside it. */
  usages: (node: FileNode) => Promise<Occurrences>;
  /** Shows usages in the Find window. */
  show: (found: Occurrences) => void;
}

/** Whether what refers to them is looked for first. On to start with, Claude's choice, open to change. */
const safely = new Choice('safeDelete', true);

/** What refers to any of `nodes` from outside them all, a line once. */
async function usagesOfAll(
  nodes: readonly FileNode[],
  usages: DeleteSetup['usages'],
): Promise<Occurrences> {
  const found = await Promise.all(nodes.map(usages));
  const [first] = found as [Occurrences];
  if (nodes.length === 1) return first;
  const lines = new Map(
    found
      .flatMap(({ matches }) => matches)
      .filter(({ path }) => !nodes.some((n) => path === n.path || path.startsWith(`${n.path}/`)))
      .map((match) => [`${match.path}:${String(match.line)}`, match]),
  );
  const tab = `Usages of ${String(nodes.length)} files`;
  const matches = [...lines.values()];
  const again = () => usagesOfAll(nodes, usages);
  return { ...first, tab, title: `${tab} in Project`, matches, again };
}

/** Asked where they're used: whether they go all the same; the usages are shown if that's chosen. */
async function deleteUsed(found: Occurrences, show: DeleteSetup['show']): Promise<boolean> {
  const files = new Set(found.matches.map(({ path }) => path)).size;
  const chosen = await openDialog<'view' | 'delete'>({
    title: 'Usages Detected',
    ok: { label: '&View Usages', accept: () => 'view' },
    choices: [{ label: '&Delete Anyway', accept: () => 'delete' }],
    content: () => (
      <p class="cerebro-selectable">
        {`${found.title}: ${String(found.matches.length)} ${
          found.matches.length === 1 ? 'line' : 'lines'
        } in ${String(files)} ${files === 1 ? 'file' : 'files'}.`}
      </p>
    ),
  }).result;
  if (chosen === 'view') show(found);
  return chosen === 'delete';
}

/**
 * IntelliJ's question (IdeBundle's `prompt.delete.elements`, `warning.delete.all.files…`, put
 * together as DeleteUtil's `generateDeleteWarningMessage`): one by name, several counted by kind,
 * files first (Claude's choice: IntelliJ's order is a hash map's).
 */
export function deleteQuestion(nodes: readonly FileNode[]): string[] {
  const [node] = nodes as [FileNode];
  const undo = 'You might not be able to fully undo this operation!';
  if (nodes.length === 1) {
    if (node.kind === 'file') return [`Delete file "${node.name}"?`];
    return [
      `Delete directory "${node.name}"?`,
      `All files and subdirectories in "${node.name}" will be deleted.`,
      undo,
    ];
  }
  const files = nodes.filter((n) => n.kind === 'file').length;
  const folders = nodes.length - files;
  const counted = [
    files > 0 && `${String(files)} ${files === 1 ? 'file' : 'files'}`,
    folders > 0 && `${String(folders)} ${folders === 1 ? 'directory' : 'directories'}`,
  ].filter(Boolean);
  const question = `Delete ${counted.join(' and ')}?`;
  if (folders === 0) return [question];
  return [
    question,
    'All files and subdirectories in the selected directory(s) will be deleted.',
    undo,
  ];
}

/**
 * Delete, for the Project view's or the Commit window's selection, whichever has the focus, every
 * row of it: not with the worktree itself among them.
 */
export function setupDelete(services: MenuServices, setup: DeleteSetup): void {
  const { commands, menus, keymap } = services;
  const target = (context: unknown) => {
    const nodes = deletable(context) ?? projectTargets(context as TabContext | undefined);
    const env = active();
    const fine = nodes && nodes.length > 0 && !nodes.some((node) => node.path === env?.id);
    return fine && window.cerebro ? nodes : undefined;
  };
  commands.register({
    id: 'project.delete',
    label: '&Delete',
    dialog: true,
    enabled: (context) => target(context) !== undefined,
    run: async (context) => {
      const nodes = target(context) as FileNode[];
      const worktree = (active() as { id: string }).id;
      const yes = await openDialog<true>({
        title: 'Delete',
        ok: { label: 'Delete', accept: () => true },
        content: () => [
          ...deleteQuestion(nodes).map((line) => <p class="cerebro-selectable">{line}</p>),
          <label class="playground-rollback__option">
            <input
              type="checkbox"
              checked={safely.peek()}
              on:change={(event) => {
                safely.set((event.currentTarget as HTMLInputElement).checked);
              }}
            />
            {mnemonic('Sa&fe delete (with usage search)')}
          </label>,
        ],
      }).result;
      if (!yes) return;
      try {
        if (safely.peek()) {
          const found = await usagesOfAll(nodes, setup.usages);
          if (found.matches.length > 0 && !(await deleteUsed(found, setup.show))) return;
        }
        // One by one, as IntelliJ's; the first the trash won't take stops the rest, and those
        // before it are gone, so the view is read again all the same.
        for (const node of nodes) await window.cerebro?.shell.trash(node.path);
      } catch (error) {
        notifications.notify({
          title: 'Cannot Delete',
          content: (error as Error).message,
          type: 'error',
        });
      }
      await refreshTree(worktree);
      await refreshChanges(worktree);
      await setup.reload();
    },
  });
  keymap?.bindDefault('Delete', 'project.delete');
  // After Bookmarks, as IntelliJ's $Delete after its Refactoring group.
  menus.contribute({
    menu: 'project/node',
    item: { command: 'project.delete' },
    group: 'd-bookmarks',
    order: 1,
  });
  // On its own after Rollback and the patches, before the changelists' (group 'bb').
  menus.contribute({ menu: 'changes/item', item: { command: 'project.delete' }, group: 'ba' });
}
