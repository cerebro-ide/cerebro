// Show History for Selection, as IntelliJ's `VcsSelectionHistoryDialog` (read from its source):
// the selected lines followed back through the file's commits (`BlockLoader`, `Block`), each one's
// lines compared with the next one's. The latest first, the file as it is ("Local Changes") before
// them; with Changes only (IntelliJ's default), just the commits that changed the lines.

import type { Tab } from '@cerebro-ide/layout';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { computed, signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { previousBlock, type Block } from '@cerebro-ide/ui-editor';
import { inChosen } from './chosen-encodings.js';
import { diffTab } from './tab-ids.js';
import { formatCommitDate } from './dates.js';
import { DiffViewer } from './diff-viewer.js';
import { askedTabSize } from './editor-config.js';
import type { Host } from './environments.js';
import { rangeOf, type LogCommit } from './git-log.js';
import { settingsFor } from './settings.js';
import { editorFontSize } from './viewing.js';

/** A revision's menu, on its row. */
export const SELECTION_HISTORY_MENU = 'selectionHistory/revision';

/**
 * What a revision's menu acts on: the commit right-clicked, with what the Log's commit menu has
 * (`LogCommitContext`), the file's name in it, and the dialog, closed by Show in Git Log.
 */
interface RevisionContext {
  commit: LogCommit;
  commits: readonly LogCommit[];
  worktree: string;
  host: Host;
  path: string;
  close: () => void;
}

/**
 * The menu's commands, as IntelliJ's `VcsSelectionHistoryDialog.Popup` (its own Compare and Compare
 * with Local, `MyDiffAction` and `MyDiffAfterWithLocalAction`), with Show in Git Log after Copy
 * Revision Number (the Log's `Vcs.Log.SelectInLog`) and git's hosting group last: what Cerebro has
 * of them, in their order. `open` opens a diff (in a window of its own, in the app); `showInLog`
 * shows a commit in the Log, its file selected.
 */
export function setupSelectionHistory(
  services: MenuServices,
  setup: { open: (tab: Tab) => void; showInLog: (hash: string, path: string) => void },
): void {
  const { commands, menus } = services;
  // Off on Local Changes, which has no commit, as IntelliJ's.
  const enabled = (c: RevisionContext | undefined) => c?.commit !== undefined;
  commands.register<RevisionContext | undefined>({
    id: 'selectionHistory.compare',
    // IntelliJ's text for Show Diff here (`action.name.compare`): the commit's change to the file.
    label: 'Compare',
    icon: 'diff',
    enabled,
    run: (c) => {
      const { commit, path } = c as RevisionContext;
      setup.open(diffTab(path, rangeOf(commit)));
    },
  });
  commands.register<RevisionContext | undefined>({
    id: 'selectionHistory.compareWithLocal',
    label: 'Compare with Local',
    enabled,
    run: (c) => {
      const { commit, path } = c as RevisionContext;
      setup.open(diffTab(path, { from: commit.hash }));
    },
  });
  commands.register<RevisionContext | undefined>({
    id: 'selectionHistory.showInLog',
    label: 'Show in Git Log',
    icon: 'commit',
    enabled,
    run: (c) => {
      const { commit, path, close } = c as RevisionContext;
      // Claude's choice, open to change: IntelliJ's dialog isn't modal, and stays.
      close();
      setup.showInLog(commit.hash, path);
    },
  });
  for (const command of [
    'selectionHistory.compare',
    'selectionHistory.compareWithLocal',
    'log.copyRevision',
    'selectionHistory.showInLog',
  ]) {
    menus.contribute({ menu: SELECTION_HISTORY_MENU, item: { command } });
  }
  menus.contribute({
    menu: SELECTION_HISTORY_MENU,
    item: { command: 'github.openInBrowser', label: 'View in browser' },
    group: 'zz-hosting',
  });
}

/** What the dialog is for: a file's lines, from 0, `last` included, as its editor has them. */
export interface SelectionHistoryOf {
  host: Host;
  worktree: string;
  path: string;
  text: string;
  first: number;
  last: number;
}

/** A row: a commit, or the file as it is (no commit). */
type Revision = LogCommit | undefined;

/** The lines a version had, and where they started; `null` where it hadn't them (IntelliJ's `EMPTY_BLOCK`). */
export type Lines = { lines: string[]; start: number } | null;

/** How many commits are asked for at a time. */
const PAGE = 500;

/** Changes only, as last left (IntelliJ's `SHOW_ONLY_CHANGED_IN_SELECTION_DIFF`, true at first). */
let changesOnly = true;

const linesOf = (text: string) => text.split(/\r\n?|\n/);

/** A block of a text's lines. */
export const linesIn = (text: string, { start, end }: Block): Lines =>
  start === end ? null : { lines: linesOf(text).slice(start, end), start };

/** The lines of `before`, the version before `text`, that a block of `text`'s was: none without it. */
export const blockBefore = (text: string, before: string | null, block: Block): Block =>
  before === null ? { start: 0, end: 0 } : previousBlock(text, before, block);

/**
 * The versions whose lines differ from the one before them (`filteredRevisions`): each commit that
 * changed them, the file as it is if it did, and the commit they first appear in.
 */
export function changedRevisions<T>(revisions: readonly T[], blocks: readonly Lines[]): T[] {
  const same = (a: Lines, b: Lines) =>
    a === null || b === null ? a === b : a.lines.join('\n') === b.lines.join('\n');
  const result: T[] = [];
  for (let i = 1; i < revisions.length; i++) {
    const [newer, older] = [blocks[i - 1], blocks[i]];
    if (newer === undefined || older === undefined) break;
    if (!same(newer, older)) result.push(revisions[i - 1] as T);
    if (older === null) break;
  }
  const initial = blocks[revisions.length - 1];
  if (revisions.length > 1 && initial !== undefined && initial !== null) {
    result.push(revisions[revisions.length - 1] as T);
  }
  return result;
}

export async function showSelectionHistory(
  services: MenuServices,
  of: SelectionHistoryOf,
): Promise<void> {
  const { host, worktree, path } = of;
  const revisions = signal<readonly Revision[]>([]);
  const blocks = signal<readonly Lines[]>([
    linesIn(of.text, { start: of.first, end: of.last + 1 }),
  ]);
  const loading = signal<LogCommit | undefined | 'commits'>('commits');
  const failed = signal<string | undefined>(undefined);
  const selected = signal<Revision | null>(null);
  const onlyChanged = signal(changesOnly);
  /** Each commit's name for the file, as it was read under it. */
  const named = new Map<string, string>();
  const shown = () =>
    onlyChanged.get() ? changedRevisions(revisions.get(), blocks.get()) : revisions.get();

  const load = async () => {
    // Through the file's renames, as IntelliJ's file history: its names, the latest first.
    const names = (await host.request('git.fileNames', {
      worktree,
      revision: 'HEAD',
      path,
    })) as string[];
    const commits: LogCommit[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const page = (await host.request('git.log', {
        worktree,
        skip,
        max: PAGE,
        filter: { paths: [path], follow: true },
      })) as LogCommit[];
      commits.push(...page);
      if (page.length < PAGE) break;
    }
    revisions.set([undefined, ...commits]);
    let text = of.text;
    let block: Block = { start: of.first, end: of.last + 1 };
    let name = 0;
    const fileAt = (hash: string) =>
      host.request('git.fileAt', {
        path: worktree,
        hash,
        file: names[name],
        ...inChosen(`${worktree}/${path}`),
      }) as Promise<{
        text?: string;
      } | null>;
    for (const commit of commits) {
      // Gone: not in the earlier ones either, which aren't read (`createBlock`).
      if (block.start === block.end) {
        blocks.set([...blocks.peek(), null]);
        continue;
      }
      loading.set(commit);
      let read = await fileAt(commit.hash);
      // Not there under this name: before the commit that renamed it, under the one before.
      while (read === null && name < names.length - 1) {
        name += 1;
        read = await fileAt(commit.hash);
      }
      if (read !== null) named.set(commit.hash, names[name] as string);
      const before = read?.text ?? '';
      block = blockBefore(text, read && before, block);
      blocks.set([...blocks.peek(), linesIn(before, block)]);
      text = before;
    }
  };
  void load()
    .catch((error: unknown) => {
      failed.set((error as Error).message);
    })
    .finally(() => {
      loading.set(undefined);
    });

  /** The row selected: the first shown until one is chosen. */
  const current = (): Revision | null => {
    const rows = shown();
    const chosen = selected.get();
    return chosen !== null && rows.includes(chosen) ? chosen : rows.length > 0 ? rows[0] : null;
  };
  const settings = settingsFor(worktree);
  const status = () => {
    const at = loading.get();
    if (at === undefined) return '';
    if (at === 'commits') return 'Loading…';
    // IntelliJ's words (`selection.history.loading.revision.status`).
    return `Loading revision ${at.hash.slice(0, 8)}… (${String(blocks.get().length)}/${String(revisions.get().length)})`;
  };
  /**
   * What the diff shows: the selected row's lines and the ones before them. A computed, so the
   * diff is made again only when they change, not as each later revision is read.
   */
  const pair = computed(
    () => {
      const row = current();
      const index = row === null ? -1 : revisions.get().indexOf(row);
      const [newer, older] = [blocks.get()[index], blocks.get()[index + 1]];
      return {
        row,
        newer,
        // Undefined while it's read; none before the first commit.
        older: index + 1 === revisions.get().length ? null : older,
        why: failed.get(),
      };
    },
    {
      equals: (a, b) =>
        a.row === b.row && a.newer === b.newer && a.older === b.older && a.why === b.why,
    },
  );
  const diff = () => {
    const { row, newer, older, why } = pair.get();
    // IntelliJ's words (`selection.history.can.not.load.message`, `history.loading.revisions`),
    // for a log or a version that can't be read alike.
    if (why !== undefined) {
      return <p class="playground-code__note">{`Cannot load revision contents: ${why}`}</p>;
    }
    if (row === null) return <p class="playground-code__note">Loading affected revisions…</p>;
    if (newer === undefined || older === undefined) {
      return <p class="playground-code__note">Loading…</p>;
    }
    const side = (lines: Lines) => (lines ? lines.lines.join('\n') : '');
    return (
      <DiffViewer
        services={services}
        worktree={worktree}
        path={path}
        original={side(older)}
        text={side(newer)}
        firstLines={[older?.start ?? 0, newer?.start ?? 0]}
        fontSize={() => editorFontSize(settings)}
        tabSize={askedTabSize(`${worktree}/${path}`, settings)}
      />
    );
  };
  const move = (by: number) => {
    const rows = shown();
    if (rows.length === 0) return;
    const at = rows.indexOf(current() as Revision);
    selected.set(rows[Math.min(Math.max(at + by, 0), rows.length - 1)]);
  };
  const handle = openDialog<never>({
    // IntelliJ's words (`show.history.dialog.title.template`, `action.name.show.history.for.selection`).
    title: 'History for Selection',
    width: 1100,
    cancelLabel: '&Close',
    content: () => (
      <div class="playground-selection-history">
        <div class="playground-selection-history__diff">{diff}</div>
        <div class="playground-selection-history__bar">
          <label class="playground-checkbox">
            <input
              type="checkbox"
              checked={() => onlyChanged.get()}
              on:change={(event) => {
                changesOnly = (event.currentTarget as HTMLInputElement).checked;
                onlyChanged.set(changesOnly);
              }}
            />
            Changes only
          </label>
          <span class="playground-selection-history__status" role="status">
            {status}
          </span>
        </div>
        <div
          class="playground-selection-history__revisions"
          role="grid"
          aria-label="Revisions"
          tabIndex={0}
          autofocus
          on:keydown={(event) => {
            const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (by === undefined) return;
            event.preventDefault();
            move(by);
          }}
        >
          <div
            class="playground-selection-history__row playground-selection-history__head"
            role="row"
          >
            {['Version', 'Date', 'Author', 'Commit Message'].map((name) => (
              <span role="columnheader">{name}</span>
            ))}
          </div>
          {() =>
            shown().map((row) => (
              <div
                role="row"
                class={() =>
                  current() === row
                    ? 'playground-selection-history__row playground-selection-history__row--selected'
                    : 'playground-selection-history__row'
                }
                aria-selected={() => String(current() === row)}
                on:click={() => {
                  selected.set(row);
                }}
                // Selected first, as IntelliJ's table selects the row right-clicked.
                on:contextmenu={(event: MouseEvent) => {
                  event.preventDefault();
                  selected.set(row);
                  openContextMenu(
                    services,
                    SELECTION_HISTORY_MENU,
                    event,
                    row && {
                      commit: row,
                      commits: [row],
                      worktree,
                      host,
                      path: named.get(row.hash) ?? path,
                      close: () => {
                        handle.close();
                      },
                    },
                  );
                }}
              >
                <span role="gridcell">{row ? row.hash.slice(0, 8) : 'Local Changes'}</span>
                <span role="gridcell">{row ? formatCommitDate(row.time) : ''}</span>
                <span role="gridcell">{row?.author ?? ''}</span>
                <span role="gridcell">{row?.subject ?? ''}</span>
              </div>
            ))
          }
        </div>
        <div class="playground-selection-history__message">
          {/* IntelliJ's words (`selection.history.commit.message.label`). */}
          <div>Commit Message:</div>
          <div class="playground-selection-history__text cerebro-selectable">
            {() => {
              const row = current();
              return row ? [row.subject, row.body].filter((part) => part !== '').join('\n\n') : '';
            }}
          </div>
        </div>
      </div>
    ),
  });
  await handle.result;
}
