// A file's history in a tab of the Git tool window, as IntelliJ's (`FileHistoryUi`,
// `FileHistoryPanel`, `FileHistoryTabsManager`, read from its source): "History: a.ts" beside the
// Log, its commits that change the file over its toolbar, and the selected one's change to it in a
// diff beside them (`FrameDiffPreview`, on to start with); its rows' menu IntelliJ's
// (`Vcs.FileHistory.ContextMenu`), with what Cerebro has of it.

import type { MenuItemSpec } from '@cerebro-ide/commands';
import type { Tab } from '@cerebro-ide/layout';
import { onCleanup, render } from '@cerebro-ide/jsx';
import { computed, effect, signal, untracked, type Disposable } from '@cerebro-ide/reactive';
import { Splitter, ToolTabs } from '@cerebro-ide/ui-layout';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton, ToolbarRow } from '@cerebro-ide/ui-toolbar';
import { TreeView } from '@cerebro-ide/ui-tree';
import { inChosen } from './chosen-encodings.js';
import { annotatedAt } from './blame.js';
import { type Change } from './changes.js';
import { diffTab } from './tab-ids.js';
import { createPatch, patchPaths } from './create-patch.js';
import { FileDiff, sideTitles, type DiffSides } from './diff-viewer.js';
import { documentFor, documentRead } from './documents.js';
import { askedTabSize } from './editor-config.js';
import { active, hostFor, type Host } from './environments.js';
import {
  BranchDropdown,
  closeHistory,
  CommitDetails,
  CommitRow,
  commitContext,
  getRevision,
  gitTab,
  GitLogView,
  histories,
  historyTitle,
  Log,
  messageOf,
  rangeOf,
  shortcutOf,
  showInLog,
  sizeColumns,
  VIEW_MENU,
  ViewOptions,
  type FileHistory,
  type FileTarget,
  type LogCommit,
} from './git-log.js';
import { icon } from './icons.js';
import { Branches } from './log-branches.js';
import { logView, setLogView, type LogViewOption } from './log-view.js';
import { stateOf } from './repository-state.js';
import { settingsFor } from './settings.js';
import { editorFontSize } from './viewing.js';

/** A history's rows' menu. */
export const HISTORY_MENU = 'log/history';

/** A history's View Options. */
export const HISTORY_VIEW_MENU = 'log/history/viewOptions';

/** The menu on a history's tab. */
const TAB_MENU = 'log/history/tab';

/** The history shown in the Git tool window, for the active worktree; the Log, if none. */
const shownHistory = computed(() => {
  const id = gitTab.get();
  const worktree = active()?.id;
  return histories.get().find((history) => history.id === id && history.worktree === worktree);
});

/** The active worktree's histories. */
const ownHistories = computed(() =>
  histories.get().filter((history) => history.worktree === active()?.id),
);

/**
 * The Git tool window's tabs, in its header while a file history is open: the Log, which can't be
 * closed, then the histories, as IntelliJ's (its Console tab isn't here).
 */
export function GitTabs(props: { services: MenuServices }): Node {
  const any = computed(() => ownHistories.get().length > 0);
  return (
    <>
      {() =>
        any.get() ? (
          <ToolTabs
            tabs={() => [
              {
                id: 'log',
                title: 'Log',
                active: shownHistory.get() === undefined,
                select: () => {
                  gitTab.set(undefined);
                },
              },
              ...ownHistories.get().map((history) => ({
                id: history.id,
                title: historyTitle(history),
                active: shownHistory.get() === history,
                select: () => {
                  gitTab.set(history.id);
                },
                close: () => {
                  closeHistory(history.id);
                },
                contextMenu: (event: MouseEvent) => {
                  openContextMenu(props.services, TAB_MENU, event, history);
                },
              })),
            ]}
          />
        ) : null
      }
    </>
  );
}

/**
 * The Git tool window: the Log, and the file histories open, each kept while its tab is open, as
 * IntelliJ keeps its tabs' (their selection, what's loaded), the one chosen shown.
 */
export function GitWindow(props: {
  services: MenuServices;
  open: (tab: Tab, chain?: readonly string[]) => void;
}): Node {
  const element = (
    <div class="playground-git">
      <div class="playground-git__tab" hidden={() => shownHistory.get() !== undefined}>
        <GitLogView services={props.services} open={props.open} />
      </div>
    </div>
  ) as HTMLElement;
  const views = new Map<string, Disposable>();
  const following = effect(() => {
    const open = histories.get();
    untracked(() => {
      for (const [id, view] of views) {
        if (open.some((history) => history.id === id)) continue;
        view.dispose();
        views.delete(id);
      }
      for (const history of open) {
        if (views.has(history.id)) continue;
        views.set(
          history.id,
          render(
            () => (
              <div class="playground-git__tab" hidden={() => shownHistory.get() !== history}>
                <FileHistoryView services={props.services} history={history} open={props.open} />
              </div>
            ),
            element,
          ),
        );
      }
    });
    return undefined;
  });
  onCleanup(() => {
    following.dispose();
    for (const view of views.values()) view.dispose();
  });
  return element;
}

/** The selected commit's change to the file: none where it has none (a merge's, say). */
interface Picked {
  commit: LogCommit;
  change: Change | undefined;
}

function FileHistoryView(props: {
  services: MenuServices;
  history: FileHistory;
  open: (tab: Tab, chain?: readonly string[]) => void;
}): Node {
  const { services, history } = props;
  const { worktree, path } = history;
  // Opened from the desktop app's worktree, which has one.
  const host = hostFor(worktree) as Host;
  const log = new Log(host, worktree);
  const branches = new Branches(host, worktree);
  void branches.reload();
  const first = log.showHistory([path], history.revision);
  const reload = () => {
    log.forgetAuthors();
    void branches.reload();
    return log.reload();
  };
  // The commit asked for, selected once it's read: where the history has it, as IntelliJ's
  // `jumpToNearestCommit` selects it (an ancestor it has, where it hasn't: not here yet).
  const taking = effect(() => {
    const hash = history.wanted.get();
    if (hash === undefined) return undefined;
    history.wanted.set(undefined);
    void first.then(async () => {
      if (await log.find(hash)) log.model.select(hash);
    });
    return undefined;
  });
  // Read again as the Log is: when the refs change, and when the window gets the focus.
  let refs: string | undefined;
  const following = effect(() => {
    const now = stateOf(worktree).refs;
    if (now === undefined || now === refs) return undefined;
    const seen = refs !== undefined;
    refs = now;
    if (seen) void reload();
    return undefined;
  });
  const focused = () => void reload();
  window.addEventListener('focus', focused);
  // The selected commit, while it's loaded.
  const selected = computed(() => {
    const hash = log.model.selected;
    return log.commits.get().find((commit) => commit.hash === hash);
  });
  const picked = signal<Picked | undefined>(undefined);
  // Its change to the file, as IntelliJ's `FileHistoryModel.getSelectedChange`: among the
  // commit's changes (against its first parent), the one to the file under a name it's had.
  const picking = effect(() => {
    const commit = selected.get();
    untracked(() => {
      picked.set(undefined);
      if (!commit) return;
      // A file's history follows its names, read before its commits.
      const names = log.followed.peek() as readonly string[];
      void (
        host.request('git.changes', { path: worktree, ...rangeOf(commit) }) as Promise<Change[]>
      ).then(
        (changes) => {
          if (selected.peek() !== commit) return;
          const change = changes.find((c) => names.includes(c.path));
          picked.set({ commit, change });
        },
        (error: unknown) => {
          console.error('Reading a commit’s changes failed', error);
        },
      );
    });
    return undefined;
  });
  onCleanup(() => {
    taking.dispose();
    following.dispose();
    picking.dispose();
    window.removeEventListener('focus', focused);
  });
  /** What the commands for a file at a commit act on: the selected commit's change to the file. */
  const target: FileTarget = {
    selected: () => picked.get()?.change,
    showDiff: () => {
      const { commit, change } = picked.peek() as Picked & { change: Change };
      props.open(diffTab(change.path, rangeOf(commit)));
    },
    range: () => rangeOf((picked.peek() as Picked).commit),
    worktree,
    open: (tab) => {
      props.open(tab);
    },
    chosen: () => {
      const change = picked.get()?.change;
      return change ? [change] : [];
    },
    compared: () => target.chosen(),
    get: () => getRevision(host, worktree, (picked.peek() as Picked).commit.hash, target.chosen()),
    createPatch: () => {
      const { commit } = picked.peek() as Picked;
      const paths = target.chosen().flatMap(patchPaths);
      return createPatch({
        host,
        worktree,
        ...rangeOf(commit),
        files: paths,
        changed: paths,
        message: messageOf(commit),
      });
    },
  };
  const toolbarContext = () => ({ source: 'history', files: target, history: { log, branches } });
  const list = () => {
    const error = log.error.get();
    if (error !== undefined) return <p class="playground-project__empty">{error}</p>;
    if (log.loaded.get() && log.commits.get().length === 0) {
      return <p class="playground-project__empty">No commits</p>;
    }
    return (
      <TreeView
        model={log.model}
        label={`${historyTitle(history)} commits`}
        row={(commit) => <CommitRow commit={commit} log={log} />}
        // Show Diff, as IntelliJ's double click.
        onOpen={() => {
          if (target.selected()) target.showDiff();
        }}
        onContextMenu={(event, commit) => {
          openContextMenu(services, HISTORY_MENU, event, {
            ...commitContext(log, commit, reload),
            files: target,
          });
        }}
      />
    );
  };
  const commits = (
    <div class="playground-log__list" data-focus-first>
      {list}
    </div>
  ) as HTMLElement;
  const sizing = sizeColumns(commits, () => log.commits.get());
  onCleanup(() => {
    sizing.dispose();
  });
  const settings = settingsFor(worktree);
  const preview = (
    <div class="playground-file-history__diff" hidden={() => !logView('historyDiff')}>
      {() => {
        // Hidden, it isn't read.
        if (!logView('historyDiff')) return null;
        const at = picked.get();
        if (!at) return <p class="playground-project__empty">No commits selected</p>;
        const { commit, change } = at;
        // IntelliJ's diff's words for sides alike (DiffBundle's, a claim).
        if (!change) return <p class="playground-project__empty">Contents are identical</p>;
        const range = rangeOf(commit);
        const file = `${worktree}/${change.path}`;
        return (
          <FileDiff
            services={services}
            path={change.path}
            read={async () => {
              void documentFor(file);
              return (await host.request('git.diff', {
                path: worktree,
                file: change.path,
                ...inChosen(file),
                ...range,
              })) as DiffSides;
            }}
            worktree={worktree}
            now={() => documentRead(file)?.text.get().toString()}
            titles={sideTitles(range)}
            fontSize={() => editorFontSize(settings)}
            tabSize={askedTabSize(file, settings)}
          />
        );
      }}
    </div>
  ) as HTMLElement;
  // The list 70% wide to start with, as IntelliJ's (`vcs.history.diff.splitter.proportion`).
  preview.style.flexBasis = '30%';
  return (
    <div class="playground-file-history">
      <div class="playground-log__commits">
        <div class="playground-log__toolbar" role="toolbar" aria-label={historyTitle(history)}>
          <ToolbarRow
            label="Filters and actions"
            items={() => [
              <BranchDropdown services={services} log={log} branches={branches} />,
              <ToolbarButton
                commands={services.commands}
                command="log.refresh"
                icon={icon('refresh')}
                shortcut={shortcutOf(services, 'log.refresh')}
                context={toolbarContext}
              />,
              <ToolbarButton
                commands={services.commands}
                command="log.files.showDiff"
                icon={icon('diff')}
                shortcut={shortcutOf(services, 'log.files.showDiff')}
                context={toolbarContext}
              />,
              <ViewOptions services={services} menu={HISTORY_VIEW_MENU} context={toolbarContext} />,
            ]}
          />
          {/* At the right, as IntelliJ's (`Vcs.FileHistory.Toolbar.RightCorner`). */}
          <span class="playground-file-history__corner">
            <ToolbarButton
              commands={services.commands}
              command="log.history.showInLog"
              icon={icon('commit')}
              context={() => {
                const commit = selected.get();
                return commit && { ...commitContext(log, commit, reload), files: target };
              }}
            />
          </span>
        </div>
        {commits}
        {() => {
          const commit = logView('historyDetails') ? selected.get() : undefined;
          return commit ? <CommitDetails commits={[commit]} /> : null;
        }}
      </div>
      {() =>
        logView('historyDiff') ? (
          <Splitter
            line="vertical"
            start={() => preview.offsetWidth}
            onDrag={(width, delta) => {
              preview.style.flexBasis = `${String(Math.max(0, width - delta))}px`;
            }}
          />
        ) : null
      }
      {preview}
    </div>
  );
}

/** A history's commands and its rows' menu. */
export function setupFileHistory(services: MenuServices, show: () => void): void {
  const { commands, menus } = services;
  // A tab's menu, as the Find window's tabs' (`ToolWindowContentUi`): the Log's own stays.
  const others = (history: FileHistory) => ownHistories.get().filter((h) => h !== history);
  for (const [id, label, closing] of [
    ['log.history.closeTab', 'Close Tab', (history) => [history]],
    ['log.history.closeAllTabs', 'Close &All Tabs', () => ownHistories.get()],
    ['log.history.closeOtherTabs', 'Close &Other Tabs', others],
  ] as const satisfies readonly [string, string, (h: FileHistory) => readonly FileHistory[]][]) {
    commands.register<FileHistory | undefined>({
      id,
      label,
      enabled: (c) => c !== undefined && closing(c).length > 0,
      run: (c) => {
        const history = c as FileHistory;
        for (const { id: closed } of closing(history)) closeHistory(closed);
        // The tab kept shows, as the Find window's.
        if (closing === others) gitTab.set(history.id);
      },
    });
    menus.contribute({ menu: TAB_MENU, item: { command: id }, group: 'a' });
  }
  // IntelliJ's Show in Git Log (`Vcs.Log.SelectInLog`): the commit selected in the Log, its file
  // among its changes.
  commands.register<{ commit: LogCommit; files: FileTarget } | undefined>({
    id: 'log.history.showInLog',
    label: 'Show in Git Log',
    icon: 'commit',
    enabled: (c) => c !== undefined,
    run: (c) => {
      const { commit, files } = c as { commit: LogCommit; files: FileTarget };
      show();
      showInLog(commit.hash, files.selected()?.path ?? '');
    },
  });
  // The file as the commit left it, annotated, in a tab of its own: Annotate Revision's.
  commands.register<{ files: FileTarget } | undefined>({
    id: 'log.history.annotate',
    label: 'Annotate',
    enabled: (c) => (c?.files.selected()?.status ?? 'deleted') !== 'deleted',
    run: (c) => {
      const { files } = c as { files: FileTarget };
      const { path } = files.selected() as Change;
      files.open(annotatedAt(files.worktree, { path, hash: files.range().to as string }));
    },
  });
  // Its View Options, as IntelliJ's (`Vcs.FileHistory.PresentationSettings`): what shows around the
  // list, then the Log's for its rows.
  const view = (item: MenuItemSpec, group: string) => {
    menus.contribute({ menu: HISTORY_VIEW_MENU, item, group });
  };
  view({ heading: 'Show' }, 'a');
  for (const [option, label] of [
    ['historyDiff', 'Diff Preview'],
    ['historyDetails', 'Details'],
  ] as const satisfies [LogViewOption, string][]) {
    commands.register({
      id: `log.view.${option}`,
      label,
      enabled: (c) => (c as { source?: string } | undefined)?.source === 'history',
      checked: () => logView(option),
      run: () => {
        setLogView(option, !logView(option));
      },
    });
    view({ command: `log.view.${option}` }, 'a');
  }
  for (const option of [
    'compactRefs',
    'tagNames',
    'commitTime',
    'refsLeft',
  ] satisfies LogViewOption[]) {
    view({ command: `log.view.${option}` }, 'a');
  }
  view({ submenu: `${VIEW_MENU}/columns`, label: 'Columns' }, 'b');
  view({ submenu: `${VIEW_MENU}/highlight`, label: 'Highlight' }, 'c');
  // IntelliJ's `Vcs.FileHistory.ContextMenu`, with git's (`Git.FileHistory.ContextMenu`, before
  // `VcsHistoryActionsGroup`), in their order: what Cerebro has of them.
  for (const [command, group] of [
    ['log.copyRevision', 'a'],
    ['log.files.createPatch', 'a'],
    ['log.files.get', 'b'],
    ['log.history.annotate', 'b'],
    ['log.files.openRepositoryVersion', 'b'],
    ['log.files.compareWithLocal', 'b'],
    ['log.files.showDiff', 'b'],
    ['log.history.showInLog', 'b'],
    ['log.revert', 'c'],
    ['log.fixup', 'c'],
    ['log.squashInto', 'c'],
    ['log.newTag', 'd'],
  ] as const) {
    menus.contribute({ menu: HISTORY_MENU, item: { command }, group });
  }
  // Last, as git's hosting group in `VcsHistoryActionsGroup`, its text the Log's.
  menus.contribute({
    menu: HISTORY_MENU,
    item: { command: 'github.openInBrowser', label: 'View in browser' },
    group: 'zz-hosting',
  });
}
