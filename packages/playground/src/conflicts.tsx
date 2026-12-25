// Merge conflicts, resolved as IntelliJ's (`MultipleFileMergeDialog`, `OneShotMergeFlowDelegate`,
// `GitDefaultMergeDialogCustomizer`, `TextMergeViewer`, their words from `VcsBundle`, `GitBundle`
// and `DiffBundle`). The Conflicts dialog lists the files in conflict, what each side did to them,
// with Accept Yours, Accept Theirs and Merge…; it closes once none is left. Merge… opens the merge
// window on each file selected: yours, the result and theirs (`MergeEditor`), with Apply
// non-conflicting changes, Accept Left, Accept Right and Apply; a binary file's shows both sides, one
// to be accepted. Git → Resolve Conflicts… and the
// Commit window's Merge Conflicts group open the dialog; so does Update Project, at conflicts. Its
// files can be grouped by directory, as IntelliJ's ("Group by directory", kept).

import { signal, untracked } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { mnemonic, openDialog } from '@cerebro-ide/ui-dialog';
import { formatFileSize } from '@cerebro-ide/ui-image';
import {
  EditorDocument,
  MergeEditor,
  type MergeControl,
  type MergeLeft,
  type Problem,
} from '@cerebro-ide/ui-editor';
import { inChosen } from './chosen-encodings.js';
import { changeContent, folderContent } from './changes.js';
import { BinaryDiff, fileActions } from './diff-viewer.js';
import { directoryTree } from './directory-tree.js';
import { documentFor } from './documents.js';
import { askedTabSize } from './editor-config.js';
import { active, currentHost, hostFor, showError, type Host } from './environments.js';
import { isImage } from './images.js';
import { lintersIn, withLinter } from './linters.js';
import { stateOf } from './repository-state.js';
import { changesIn } from './server-changes.js';
import { pairsTyped, settingsFor } from './settings.js';
import { refreshAll } from './shelf.js';
import { misspelledIn } from './spelling.js';
import { todosFound } from './todo-words.js';
import { editorFontSize } from './viewing.js';

type ConflictSide = 'modified' | 'deleted';

/** The host's `git.conflicts`. */
export interface Conflicts {
  operation?: 'merge' | 'rebase' | 'cherry-pick' | 'revert';
  files: { path: string; yours: ConflictSide; theirs: ConflictSide }[];
  yours?: string;
  theirs?: string;
  onto?: string;
  commit?: { hash: string; author: string; message: string };
}

/** The host's `git.mergeRevisions`. */
type Revisions =
  | { binary: false; base: string; yours?: string; theirs?: string }
  | { binary: true; yours: string | null; theirs: string | null };

/** While the dialog shows: Resolve Conflicts… can't open another. */
export const resolving = signal(false);

/** IntelliJ's Group by directory (`GROUP_MULTIFILE_MERGE_BY_DIRECTORY`): off to start, kept. */
const GROUP_KEY = 'cerebro.conflicts.groupByDirectory';

/** Whether the dialog groups its files, as last chosen; not where nothing can be kept. */
function grouped(): boolean {
  try {
    return localStorage.getItem(GROUP_KEY) === 'true';
  } catch {
    return false;
  }
}

type ConflictFile = Conflicts['files'][number];

/**
 * A row of the list: a file, or grouped by directory, a folder (its key ends in `/`), indented by
 * its depth. Selecting a folder selects the files under it, as IntelliJ's (`VcsTreeModelData.selected`).
 */
type Row =
  | { key: string; depth: number; file: ConflictFile }
  | { key: string; depth: number; folder: { name: string; count: number } };

interface Node {
  row: (depth: number) => Row;
  children: Node[];
}

/**
 * The list's rows: the files as the host lists them, or by directory, the folders open but those
 * collapsed (by key).
 */
function rowsOf(
  files: readonly ConflictFile[],
  grouped: boolean,
  collapsed: ReadonlySet<string> = new Set(),
): Row[] {
  if (!grouped) return files.map((file) => ({ key: file.path, depth: 0, file }));
  const nodes = directoryTree<ConflictFile, Node>(files, (file) => file.path, {
    file: (file) => ({ row: (depth) => ({ key: file.path, depth, file }), children: [] }),
    folder: ({ path, name, count, children }) => ({
      row: (depth) => ({ key: path, depth, folder: { name, count } }),
      children,
    }),
  });
  const flat = (list: Node[], depth: number): Row[] =>
    list.flatMap((node) => {
      const row = node.row(depth);
      return collapsed.has(row.key) ? [row] : [row, ...flat(node.children, depth + 1)];
    });
  return flat(nodes, 0);
}

/** The files the selected rows stand for: a folder's, those under it. */
const filesOf = (keys: readonly string[], files: readonly ConflictFile[]) =>
  files
    .map((file) => file.path)
    .filter((path) =>
      keys.some((key) => key === path || (key.endsWith('/') && path.startsWith(key))),
    );

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** What's being merged, over the dialog's list, as `GitDefaultMergeDialogCustomizer` says it. */
export function describe(conflicts: Conflicts): string {
  const { yours, theirs } = conflicts;
  if (conflicts.operation === 'merge') {
    const into = yours === undefined ? '' : ` into branch ${yours}`;
    return `Merging branch ${theirs ?? ''}${into}`;
  }
  if (conflicts.operation === 'rebase') {
    const branch = yours === undefined ? '' : ` branch ${yours}`;
    const onto =
      theirs === undefined
        ? (conflicts.onto ?? '')
        : `branch ${theirs}${conflicts.onto === undefined ? '' : `, revision ${conflicts.onto}`}`;
    const commit = conflicts.commit;
    return commit
      ? `Rebasing${branch} onto ${onto}. Current commit ${commit.hash} made by ${commit.author}:\n${commit.message}`
      : `Rebasing${branch} onto ${onto}`;
  }
  // As IntelliJ's revert says it (`GitApplyChangesConflictResolver`), with the commit's subject.
  if (conflicts.operation === 'revert' && conflicts.commit) {
    const { hash, author, message } = conflicts.commit;
    return `Conflicts during revert of commit ${hash} made by ${author}\n${message.split('\n', 1)[0] as string}`;
  }
  if (conflicts.operation === 'cherry-pick' && conflicts.commit) {
    const { hash, author, message } = conflicts.commit;
    return `Conflicts during cherry-picking commit ${hash} made by ${author}\n${message}`;
  }
  const n = conflicts.files.length;
  return `The following ${plural(n, 'file has', 'files have')} conflicts:`;
}

/** The merge window's titles over yours and theirs, as IntelliJ's for a merge and a rebase. */
export function paneTitles(conflicts: Conflicts): [string, string] {
  const { yours, theirs } = conflicts;
  if (conflicts.operation === 'merge') {
    return [`Changes from ${yours ?? 'HEAD'}`, `Changes from ${theirs ?? ''}`];
  }
  if (conflicts.operation === 'rebase') {
    return [
      `Rebasing ${conflicts.commit?.hash ?? ''} from ${yours ?? 'HEAD'}`,
      theirs === undefined
        ? 'Already rebased commits'
        : `Already rebased commits and commits from ${theirs}`,
    ];
  }
  if (conflicts.operation === 'cherry-pick') {
    return ['Local Changes', `Changes from cherry-pick ${conflicts.commit?.hash ?? ''}`];
  }
  // Changes put back, from the shelf or a stash: git keeps no more of where they're from.
  return ['Local Changes', 'Changes put back'];
}

/** The merge window's count of what's left, as IntelliJ's (`merge.differences.status.text`). */
export function leftText({ changes, conflicts }: MergeLeft): string {
  const count = (n: number, word: string) =>
    n === 0 ? `No ${word}s` : n === 1 ? `1 ${word}` : `${String(n)} ${word}s`;
  return `${count(changes, 'change')}, ${count(conflicts, 'conflict')}`;
}

/**
 * IntelliJ's question when Apply leaves some unprocessed
 * (`merge.dialog.apply.partially.resolved.changes.confirmation.message`).
 */
export function unprocessedText({ changes, conflicts }: MergeLeft): string {
  const verb = (changes === 0 ? conflicts : changes) === 1 ? 'is' : 'are';
  const some = (n: number, word: string) =>
    n === 0 ? '' : n === 1 ? `one ${word}` : `${String(n)} ${word}s`;
  const and = changes > 0 && conflicts > 0 ? ' and ' : '';
  return `There ${verb} ${some(changes, 'change')}${and}${some(conflicts, 'conflict')} left unprocessed.`;
}

/** How a file's merge ended: one side's version, or the text merged. */
type Merged = { side: 'yours' | 'theirs' } | { text: string };

/**
 * Asked before the result's changes are lost, as IntelliJ's (MergeUtil.showConfirmDiscardChangesDialog,
 * its words from DiffBundle): `action` is the button's name.
 */
async function discardChanges(action: string): Promise<boolean> {
  const sure = await openDialog<true>({
    title: action,
    content: () => (
      <p class="playground-merge__question">
        There are unsaved changes in the result file. Discard changes and {action.toLowerCase()}{' '}
        anyway?
      </p>
    ),
    ok: { label: `Discard Changes and ${action}`, accept: () => true },
    cancelLabel: 'Continue Merge',
  }).result;
  return sure === true;
}

/** The merge window's buttons that take a side whole; `accept` is given the button's name too. */
const acceptButtons = (accept: (side: 'yours' | 'theirs', action: string) => void) => (
  <div class="playground-merge__accept">
    {(
      [
        ['yours', 'Accept Left'],
        ['theirs', 'Accept Right'],
      ] as const
    ).map(([side, label]) => (
      <button
        class="cerebro-dialog__button"
        on:click={() => {
          accept(side, label);
        }}
      >
        {label}
      </button>
    ))}
  </div>
);

/**
 * The merge window for a binary file: an image's sides compared as its diff shows them, another's
 * named with their sizes, and one of them accepted. There's no result to edit, so no Apply.
 */
function chooseSide(
  path: string,
  title: string,
  width: number,
  { yours, theirs }: Extract<Revisions, { binary: true }>,
  titles: readonly [string, string],
): Promise<Merged | undefined> {
  const image = isImage(path);
  const handle = openDialog<Merged>({
    title,
    ...(image ? { width } : {}),
    content: () =>
      image ? (
        <div class="playground-merge">
          <BinaryDiff
            path={path}
            sides={{ binary: true, original: yours, text: theirs }}
            titles={titles}
          />
        </div>
      ) : (
        <div class="playground-merge__sides">
          {([yours, theirs] as const).map((side, i) => (
            <>
              <span>{i === 0 ? 'Left:' : 'Right:'}</span>
              <span>{titles[i]}</span>
              <span>{side === null ? 'Deleted' : formatFileSize(atob(side).length)}</span>
            </>
          ))}
        </div>
      ),
    footer: () =>
      acceptButtons((side) => {
        handle.close({ side });
      }),
    cancelLabel: 'Cancel',
  });
  return handle.result;
}

/** The merge window for one file: what to resolve it with, or undefined if cancelled. */
async function mergeFile(
  worktree: string,
  host: Host,
  conflicts: Conflicts,
  path: string,
): Promise<Merged | undefined> {
  const file = `${worktree}/${path}`;
  const revisions = (await host.request('git.mergeRevisions', {
    path: worktree,
    file: path,
    ...inChosen(file),
  })) as Revisions;
  const title = `Merge Revisions for ${file}`;
  const width = Math.min(window.innerWidth - 80, 1400);
  if (revisions.binary) return chooseSide(path, title, width, revisions, paneTitles(conflicts));
  const settings = settingsFor(worktree);
  /** What the file's language server says of a text of it; null without one. */
  const serverProblems = (text: string) =>
    host.request('lsp.problems', { worktree, path: file, text }).catch(() => null) as Promise<
      Problem[] | null
    >;
  // Given as the merge editor shows, after the toolbar that reads it.
  const control = signal<MergeControl | undefined>(undefined);
  const [leftTitle, rightTitle] = paneTitles(conflicts);
  /** Whether to go on with `action`: asked first if the result has changed, as IntelliJ. */
  const unlessChanged = (action: string) =>
    (control.peek() as MergeControl).modified() ? discardChanges(action) : Promise.resolve(true);
  /** Takes a side as the result, asked first if the result has changed. */
  const accept = (side: 'yours' | 'theirs', action: string) => {
    void unlessChanged(action).then((sure) => {
      if (sure) handle.close({ side });
    });
  };
  const handle = openDialog<Merged>({
    title,
    width,
    content: () => (
      <div class="playground-merge">
        <div class="playground-merge__toolbar">
          <span>Apply non-conflicting changes:</span>
          {(['yours', 'all', 'theirs'] as const).map((side) => (
            <button
              class="playground-link"
              on:click={() => {
                control.peek()?.applyNonConflicting(side);
              }}
            >
              {{ yours: 'Left', all: 'All', theirs: 'Right' }[side]}
            </button>
          ))}
          {/* After them, as IntelliJ's toolbar (`MagicResolvedConflictsAction`, its words). */}
          <button
            class="playground-link playground-merge__resolve"
            disabled={() => !(control.get()?.canResolveSimple() ?? false)}
            on:click={() => {
              control.peek()?.resolveSimple();
            }}
          >
            Resolve Simple Conflicts
          </button>
          <span class="playground-merge__left">
            {() => {
              const left = control.get()?.left() ?? { changes: 0, conflicts: 0 };
              return left.changes + left.conflicts === 0
                ? 'All changes have been processed'
                : leftText(left);
            }}
          </span>
        </div>
        <div class="playground-merge__titles">
          <span>{leftTitle}</span>
          <span>Result</span>
          <span>{rightTitle}</span>
        </div>
        <div class="playground-merge__panes">
          <MergeEditor
            path={path}
            base={revisions.base}
            yours={revisions.yours ?? ''}
            theirs={revisions.theirs ?? ''}
            fontSize={() => editorFontSize(settings)}
            tabSize={askedTabSize(file, settings)}
            todos={todosFound}
            pairs={() => pairsTyped(settings)}
            problems={(text, soFar) =>
              withLinter(
                host.request.bind(host),
                { worktree, path: file, text },
                serverProblems(text),
                soFar,
              )
            }
            actions={fileActions(host.request.bind(host), {
              worktree,
              path: file,
              text: () => control.get()?.text(),
            })}
            elsewhere={() => [changesIn(worktree), lintersIn(worktree)].join()}
            typos={() => misspelledIn(worktree)}
            control={(given) => {
              if (settings.get('diff.merge.autoApplyNonConflicting') === true) {
                given.applyNonConflicting('all');
              }
              control.set(given);
            }}
          />
        </div>
      </div>
    ),
    footer: () => acceptButtons(accept),
    ok: {
      label: 'Apply',
      // Asked first, as IntelliJ, when changes are left unprocessed.
      check: async () => {
        const left = (control.peek() as MergeControl).left();
        if (left.changes + left.conflicts === 0) return true;
        return (
          (await openDialog<true>({
            title: 'Apply Changes',
            content: () => (
              <p class="playground-merge__question">
                {unprocessedText(left)}
                <br />
                Save changes and mark the conflict resolved anyway?
              </p>
            ),
            ok: { label: 'Apply Changes', accept: () => true },
            cancelLabel: 'Continue Merge',
          }).result) === true
        );
      },
      accept: () => ({ text: (control.peek() as MergeControl).text() }),
    },
    confirmCancel: () => unlessChanged('Cancel Merge'),
  });
  const merged = await handle.result;
  // Cancelled, nothing's written: the server is given the file's own text back, or it would go on
  // answering for other files with the result's.
  if (!merged) {
    void documentFor(file).then((loaded) => {
      if (loaded instanceof EditorDocument) void serverProblems(loaded.text.peek().toString());
    });
  }
  return merged;
}

/**
 * Shows the Conflicts dialog until it's closed, or no file is left in conflict; says whether none
 * is. `description` is what's said over the list instead of what's being merged.
 */
export async function resolveConflicts(worktree: string, description?: string): Promise<boolean> {
  const host = hostFor(worktree);
  if (!host || resolving.peek()) return false;
  const read = async () => (await host.request('git.conflicts', { path: worktree })) as Conflicts;
  const first = await read();
  if (first.files.length === 0) return true;
  const conflicts = signal(first);
  const byDirectory = signal(grouped());
  /** The folders collapsed, by key: none to start with, nor once grouped again, as IntelliJ's. */
  const collapsed = signal<ReadonlySet<string>>(new Set());
  const rows = () => rowsOf(conflicts.get().files, byDirectory.get(), collapsed.get());
  /** The rows selected, by key; the first file's to start with, as IntelliJ's. */
  const selected = signal<readonly string[]>([first.files[0]?.path as string]);
  const busy = signal(false);
  /** Reads the files again: the selection keeps the rows still there, else the first file's. */
  const reload = async () => {
    const now = await read();
    conflicts.set(now);
    const there = new Set(
      rowsOf(now.files, byDirectory.peek(), collapsed.peek()).map((row) => row.key),
    );
    const kept = selected.peek().filter((key) => there.has(key));
    selected.set(kept.length > 0 || !now.files[0] ? kept : [now.files[0].path]);
    return now;
  };
  resolving.set(true);
  const handle = openDialog<never>({
    title: 'Conflicts',
    width: 700,
    content: (dialog) => {
      /** Runs an action on the selection, then reads the files again; closes once none is left. */
      const act = async (run: (files: readonly string[]) => Promise<void>) => {
        busy.set(true);
        try {
          await run(filesOf(selected.peek(), conflicts.peek().files));
        } catch (error) {
          showError('Cannot Resolve Conflict', (error as Error).message);
        } finally {
          busy.set(false);
        }
        if ((await reload()).files.length === 0) dialog.close();
      };
      const accept = (side: 'yours' | 'theirs') =>
        act(async (files) => {
          await host.request('git.acceptSide', { path: worktree, files, side });
        });
      // Each file selected in turn, until one is cancelled.
      const merge = () =>
        act(async (files) => {
          for (const path of files) {
            const merged = await mergeFile(worktree, host, conflicts.peek(), path);
            if (merged === undefined) return;
            await ('side' in merged
              ? host.request('git.acceptSide', { path: worktree, files: [path], side: merged.side })
              : host.request('git.resolve', {
                  path: worktree,
                  file: path,
                  text: merged.text,
                  ...inChosen(`${worktree}/${path}`),
                }));
          }
        });
      const none = () => selected.get().length === 0 || busy.get();
      const keys = () => untracked(rows).map((row) => row.key);
      const select = (key: string, event: MouseEvent) => {
        if (event.ctrlKey || event.metaKey) {
          const now = selected.peek();
          selected.set(now.includes(key) ? now.filter((k) => k !== key) : [...now, key]);
        } else if (event.shiftKey && selected.peek().length > 0) {
          const all = keys();
          const from = all.indexOf(selected.peek()[0] as string);
          const to = all.indexOf(key);
          selected.set(all.slice(Math.min(from, to), Math.max(from, to) + 1));
        } else selected.set([key]);
      };
      /**
       * Collapses or expands a folder, as a tree's arrow does. It's what's selected then (its arrow
       * and its double click select it, Left and Right act on it), so nothing selected is hidden.
       */
      const toggle = (key: string) => {
        const now = new Set(collapsed.peek());
        if (!now.delete(key)) now.add(key);
        collapsed.set(now);
      };
      /**
       * Right and Left, as a tree's (ui-tree's `right` and `left`): Right expands a folder, or goes
       * to its first row; Left collapses it, or goes to the folder a row is in.
       */
      const sideways = (right: boolean) => {
        const all = untracked(rows);
        const at = all.findIndex((row) => row.key === selected.peek().at(-1));
        const row = all[at];
        if (!row) return;
        const open = 'folder' in row && !collapsed.peek().has(row.key);
        if (right) {
          if (!('folder' in row)) return;
          if (!open) toggle(row.key);
          else selected.set([(all[at + 1] as Row).key]);
          return;
        }
        if (open) {
          toggle(row.key);
          return;
        }
        const parent = all.slice(0, at).findLast((above) => above.depth < row.depth);
        if (parent) selected.set([parent.key]);
      };
      const moveBy = (step: number) => {
        const all = keys();
        const at = all.indexOf(selected.peek().at(-1) as string);
        // There's always one: the dialog closes when none is left.
        selected.set([all[Math.min(Math.max(at + step, 0), all.length - 1)] as string]);
      };
      /** Grouped or not, the same files stay selected, as IntelliJ's (`OnGroupingChangeTreeStateStrategy`). */
      const group = (grouped: boolean) => {
        const files = filesOf(selected.peek(), conflicts.peek().files);
        collapsed.set(new Set());
        byDirectory.set(grouped);
        try {
          localStorage.setItem(GROUP_KEY, String(grouped));
        } catch {
          // Not kept: it still applies until the page is reloaded.
        }
        selected.set(files);
      };
      const status = (side: ConflictSide) => (side === 'modified' ? 'Modified' : 'Deleted');
      const column = (name: string, branch: string | undefined) =>
        branch === undefined ? name : `${name} (${branch})`;
      return (
        <div class="playground-conflicts">
          <p class="playground-conflicts__description cerebro-selectable">
            {() => description ?? describe(conflicts.get())}
          </p>
          <div class="playground-conflicts__body">
            <div class="playground-conflicts__list">
              <table
                class="playground-conflicts__table"
                tabIndex={0}
                aria-multiselectable="true"
                on:keydown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    moveBy(event.key === 'ArrowDown' ? 1 : -1);
                  } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                    event.preventDefault();
                    sideways(event.key === 'ArrowRight');
                  }
                }}
              >
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>{() => column('Yours', conflicts.get().yours)}</th>
                    <th>{() => column('Theirs', conflicts.get().theirs)}</th>
                  </tr>
                </thead>
                <tbody>
                  {() =>
                    rows().map((row) => (
                      <tr
                        class="playground-conflicts__row"
                        aria-selected={() => String(selected.get().includes(row.key))}
                        on:mousedown={(event) => {
                          select(row.key, event);
                        }}
                        on:dblclick={() => {
                          // A folder's double click is its tree's, as IntelliJ's: it toggles.
                          if (!('file' in row)) {
                            toggle(row.key);
                            return;
                          }
                          selected.set([row.key]);
                          void merge();
                        }}
                      >
                        <td>
                          <span
                            class="playground-conflicts__name"
                            style={{ '--depth': String(row.depth) }}
                          >
                            {byDirectory.peek() ? (
                              <span
                                class={[
                                  'cerebro-tree-row__arrow',
                                  'folder' in row &&
                                    !collapsed.peek().has(row.key) &&
                                    'cerebro-tree-row__arrow--open',
                                  'file' in row && 'cerebro-tree-row__arrow--none',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                                on:mousedown={(event) => {
                                  // The arrow toggles, and selects its folder, as ui-tree's.
                                  event.stopPropagation();
                                  selected.set([row.key]);
                                  toggle(row.key);
                                }}
                              >
                                <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                                  <path
                                    d="M6 4l4 4-4 4"
                                    fill="none"
                                    stroke="currentColor"
                                    stroke-width="1.5"
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                  />
                                </svg>
                              </span>
                            ) : null}
                            {'file' in row
                              ? changeContent(
                                  { path: row.file.path, status: 'conflict' },
                                  !byDirectory.peek(),
                                )
                              : folderContent(row.folder.name, row.folder.count)}
                          </span>
                        </td>
                        <td>{'file' in row ? status(row.file.yours) : ''}</td>
                        <td>{'file' in row ? status(row.file.theirs) : ''}</td>
                      </tr>
                    ))
                  }
                </tbody>
              </table>
            </div>
            <div class="playground-conflicts__buttons">
              <button
                class="cerebro-dialog__button"
                disabled={none}
                on:click={() => void accept('yours')}
              >
                {mnemonic('Accept &Yours')}
              </button>
              <button
                class="cerebro-dialog__button"
                disabled={none}
                on:click={() => void accept('theirs')}
              >
                {mnemonic('Accept &Theirs')}
              </button>
              <button class="cerebro-dialog__button" disabled={none} on:click={() => void merge()}>
                {mnemonic('&Merge…')}
              </button>
            </div>
          </div>
          <label class="playground-conflicts__group">
            <input
              type="checkbox"
              checked={() => byDirectory.get()}
              on:change={(event) => {
                group((event.target as HTMLInputElement).checked);
              }}
            />
            Group by directory
          </label>
        </div>
      );
    },
  });
  try {
    await handle.result;
  } finally {
    resolving.set(false);
  }
  return (await read()).files.length === 0;
}

/** Git → Resolve Conflicts…, as IntelliJ's, after Merge and Rebase. */
export function setupConflicts(services: MenuServices): void {
  const { commands, menus } = services;
  commands.register({
    id: 'vcs.resolveConflicts',
    label: 'Resolve Conflicts',
    dialog: true,
    // As IntelliJ's, only while files are in conflict.
    visible: () => {
      const env = active();
      return env !== undefined && currentHost() !== undefined && stateOf(env.id).conflicts;
    },
    enabled: () => !resolving.get(),
    run: async () => {
      const worktree = (active() as NonNullable<ReturnType<typeof active>>).id;
      try {
        await resolveConflicts(worktree);
      } catch (error) {
        showError('Cannot Resolve Conflicts', (error as Error).message);
      }
      await refreshAll(worktree).catch((error: unknown) => {
        console.error('Reading the changes failed', error);
      });
    },
  });
  // IntelliJ's second group, where Merge and Rebase go, after their actions.
  menus.contribute({
    menu: 'main/git',
    item: { command: 'vcs.resolveConflicts' },
    group: 'am',
    order: 1,
  });
}
