// The Problems tool window's File tab, as IntelliJ's: the active file's errors and warnings as its
// language server last gave them, in a tree under the file, the worst first. Double-click, Enter or
// F4 (Jump to Source) goes to one. The files with errors are marked in their tabs and in the
// Project tree, as IntelliJ marks problem files: their names underlined with the error's wave.
//
// IntelliJ's wording and rows, from its source (`ProblemsViewBundle.properties`, `ProblemNode.kt`,
// `FileNode.kt`): a problem's message and its line in grey (` :12`); the file's name, its folder
// and "N problems" in grey; "No problems in a.ts", "Analyzing a.ts", "Open file in editor to see
// problems". Sorted by severity, its default (`ProblemsViewState.sortBySeverity`).
//
// Open Editor Preview, as IntelliJ's (`ProblemsViewPanel`, `DescriptorPreview`, read from its
// source): off to start with, and kept with the View Options; on, the row selected shows in an
// editor of its file beside the tree (under it when the window is on the left or right), a problem
// selected there, half the room each to start with, the split kept. The editor edits the file, as
// IntelliJ's preview does.

import { onCleanup } from '@cerebro-ide/jsx';
import {
  computed,
  effect,
  ObservableMap,
  ObservableSet,
  signal,
  untracked,
} from '@cerebro-ide/reactive';
import { openContextMenu, openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import {
  CodeEditor,
  problemIcon,
  type EditorDocument,
  type Problem,
  type SoFar,
} from '@cerebro-ide/ui-editor';
import { Splitter } from '@cerebro-ide/ui-layout';
import { TreeModel, TreeView, type TreeSource } from '@cerebro-ide/ui-tree';
import { documentFor } from './documents.js';
import { fileIcon } from './file-icons.js';
import { icon } from './icons.js';
import { natural } from './compare.js';
import { todosFound } from './todo-words.js';

/** Each file's errors and warnings, by path, as its language server last gave them. */
export const fileProblems = new ObservableMap<string, readonly Problem[]>();

/** Files whose problems are asked for and not yet answered the first time. */
const analyzing = new ObservableSet<string>();

/**
 * Asks for a file's problems and keeps the answer, for the Problems tool window and the marks on
 * files with errors. No answer (no language server for it) is none.
 */
export async function askProblems(
  path: string,
  ask: (soFar: SoFar) => Promise<readonly Problem[] | null>,
  soFar?: SoFar,
): Promise<readonly Problem[] | null> {
  if (!fileProblems.has(path)) analyzing.add(path);
  try {
    const found = await ask((found, waiting) => {
      const kept = (fileProblems.get(path) ?? []).filter(({ source }) => source === waiting);
      fileProblems.set(path, [...found, ...kept]);
      soFar?.(found, waiting);
    });
    fileProblems.set(path, found ?? []);
    return found;
  } finally {
    analyzing.delete(path);
  }
}

/** Whether a file has errors: warnings don't mark it, as IntelliJ's problem files. */
export function hasErrors(path: string): boolean {
  return fileProblems.get(path)?.some((p) => p.severity === 'error') ?? false;
}

/** Whether a folder has a file with errors in it, at any depth: IntelliJ marks it too. */
export function hasErrorsBeneath(folder: string): boolean {
  const prefix = `${folder}/`;
  for (const [path, problems] of fileProblems) {
    if (path.startsWith(prefix) && problems.some((p) => p.severity === 'error')) return true;
  }
  return false;
}

/**
 * A row of the tree: the file, an inspection's group in it, or one of its problems. Flat, so a
 * reload compares them.
 */
type Row =
  | { kind: 'file'; key: string; path: string }
  | { kind: 'group'; key: string; path: string; inspection: string }
  | {
      kind: 'problem';
      key: string;
      path: string;
      severity: 'error' | 'warning' | 'weak';
      message: string;
      line: number;
      column: number;
      /** What it's grouped by: what found it, and its name for it; none if neither is said. */
      inspection: string;
    };

type ProblemRow = Extract<Row, { kind: 'problem' }>;

const RANK = { error: 0, warning: 1, weak: 2 } as const;

/** The View Options, as IntelliJ's (`ProblemsViewState`), kept in the browser's storage. */
const OPTIONS_KEY = 'cerebro.problems.view';

interface ViewOptions {
  /** The severities not shown: errors always are, as IntelliJ's filters stop below them. */
  hidden: ('warning' | 'weak')[];
  /** Group By Inspection (IntelliJ's `groupByToolId`). */
  byInspection: boolean;
  sortBySeverity: boolean;
  sortByName: boolean;
  /** Open Editor Preview (`ProblemsViewState.showPreview`). */
  showPreview: boolean;
  /** The tree's share of the room, with the preview (`ProblemsViewState.proportion`). */
  share: number;
}

/** A share of the room, kept from being all or none of it, as IntelliJ's splitter (0.1 to 0.9). */
const clampShare = (value: number) => Math.min(0.9, Math.max(0.1, value));

/** The View Options as kept, or IntelliJ's defaults: all shown, by severity, not by name. */
export function readViewOptions(): ViewOptions {
  try {
    // What's kept may be anything: read as what it might be.
    const stored = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}') as {
      hidden?: unknown;
      byInspection?: unknown;
      sortBySeverity?: unknown;
      sortByName?: unknown;
      showPreview?: unknown;
      share?: unknown;
    };
    return {
      hidden: Array.isArray(stored.hidden)
        ? stored.hidden.filter((s): s is 'warning' | 'weak' => s === 'warning' || s === 'weak')
        : [],
      byInspection: stored.byInspection === true,
      sortBySeverity: stored.sortBySeverity !== false,
      sortByName: stored.sortByName === true,
      showPreview: stored.showPreview === true,
      share: typeof stored.share === 'number' ? clampShare(stored.share) : 0.5,
    };
  } catch {
    return {
      hidden: [],
      byInspection: false,
      sortBySeverity: true,
      sortByName: false,
      showPreview: false,
      share: 0.5,
    };
  }
}

const viewOptions = readViewOptions();
const hidden = new ObservableSet<'warning' | 'weak'>(viewOptions.hidden);
const byInspection = signal(viewOptions.byInspection);
const sortBySeverity = signal(viewOptions.sortBySeverity);
const sortByName = signal(viewOptions.sortByName);
const showPreview = signal(viewOptions.showPreview);
const share = signal(viewOptions.share);

function saveViewOptions(): void {
  try {
    localStorage.setItem(
      OPTIONS_KEY,
      JSON.stringify({
        hidden: [...hidden],
        byInspection: byInspection.peek(),
        sortBySeverity: sortBySeverity.peek(),
        sortByName: sortByName.peek(),
        showPreview: showPreview.peek(),
        share: share.peek(),
      }),
    );
  } catch {
    // Not kept: they still apply until the page is reloaded.
  }
}

type Shown = Pick<ProblemRow, 'severity' | 'message' | 'line' | 'column'>;

/**
 * Two problems in the View Options' order, as IntelliJ's ProblemsViewNodeComparator: the worst
 * first, if sorted by severity; then by message and place, if by name, else by place and message.
 */
export function compareProblems(
  a: Shown,
  b: Shown,
  by: { severity: boolean; name: boolean },
): number {
  const place = a.line - b.line || a.column - b.column;
  return (
    (by.severity ? RANK[a.severity] - RANK[b.severity] : 0) ||
    (by.name ? natural(a.message, b.message) || place : place || natural(a.message, b.message))
  );
}

/**
 * A file's problems as rows: errors, warnings and weak warnings, as the View Options show and
 * sort them. A row's key is what it says, so a new answer keeps the same problem selected.
 */
function rowsOf(path: string): ProblemRow[] {
  const keys = new Set<string>();
  const by = { severity: sortBySeverity.get(), name: sortByName.get() };
  return (fileProblems.get(path) ?? [])
    .filter((p): p is Problem & { severity: ProblemRow['severity'] } => p.severity !== 'hint')
    .filter((p) => p.severity === 'error' || !hidden.has(p.severity))
    .map((p) => ({
      severity: p.severity,
      message: p.message,
      ...p.from,
      inspection: inspectionOf(p),
    }))
    .sort((a, b) => compareProblems(a, b, by))
    .map((p) => {
      const said = `${path}#${p.severity}:${String(p.line)}:${String(p.column)}:${p.message}`;
      // The same problem twice is two rows.
      let key = said;
      for (let n = 2; keys.has(key); n++) key = `${said}#${String(n)}`;
      keys.add(key);
      return { kind: 'problem', key, path, ...p };
    });
}

/** What a problem is grouped by, as its server names it: "ts(2304)", or the part that's said. */
function inspectionOf({ source = '', code = '' }: Problem): string {
  return source !== '' && code !== '' ? `${source}(${code})` : source || code;
}

/**
 * What's under the file: its problems, or their inspections' groups, each where its first problem
 * would be (so the worst first, sorted by severity). A problem without one stays under the file.
 */
function underFile(path: string): Row[] {
  const problems = rowsOf(path);
  if (!byInspection.get()) return problems;
  const seen = new Set<string>();
  return problems.flatMap((row): Row[] => {
    const { inspection } = row;
    if (inspection === '') return [row];
    if (seen.has(inspection)) return [];
    seen.add(inspection);
    return [{ kind: 'group', key: `${path}##${inspection}`, path, inspection }];
  });
}

const inGroup = (path: string, inspection: string) =>
  rowsOf(path).filter((row) => row.inspection === inspection);

const problemCount = (count: number) => (
  <span class="playground-change__folder">
    {count === 1 ? '1 problem' : `${String(count)} problems`}
  </span>
);

const fileName = (path: string) => path.split('/').at(-1) as string;

/** Whether the Problems tool window's tree has the keyboard: F4 then acts on it. */
const inside = signal(false);

/** The problems selected in the Problems tool window: set as it lists some, before it has the keys. */
let selected!: () => readonly ProblemRow[];

export interface ProblemsSetup {
  /** Opens a file at a line and column, zero-based, focusing the editor. */
  openAt: (at: { path: string; line: number; column: number }) => void;
}

/** The Problems tool window's commands: Jump to Source, with F4, and in its context menu. */
export function setupProblems(services: MenuServices, setup: ProblemsSetup): void {
  const { commands, menus, keymap } = services;
  /** From its context menu, or a shortcut while it has the keyboard. */
  const target = (context: unknown) =>
    (context as { source?: string } | undefined)?.source === 'problems' || inside.get()
      ? selected()
      : [];
  commands.register({
    id: 'problems.jumpToSource',
    label: '&Jump to Source',
    enabled: (c) => target(c).length > 0,
    // Each in turn, the last shown, as Enter does.
    run: (c) => {
      for (const { path, line, column } of target(c)) setup.openAt({ path, line, column });
    },
  });
  keymap?.bindDefault('F4', 'problems.jumpToSource');
  menus.contribute({
    menu: 'problems/item',
    item: { command: 'problems.jumpToSource' },
    group: 'a',
  });
  // View Options, as IntelliJ's for the File tab (ProblemsView.Options): Show, Group By, Sort By.
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Show' }, group: 'a' });
  for (const [severity, label] of [
    ['warning', 'Warning'],
    ['weak', 'Weak Warning'],
  ] as const) {
    const id = `problems.show.${severity}`;
    commands.register({
      id,
      label,
      checked: () => !hidden.has(severity),
      run: () => {
        if (hidden.has(severity)) hidden.delete(severity);
        else hidden.add(severity);
        saveViewOptions();
      },
    });
    menus.contribute({ menu: VIEW_MENU, item: { command: id }, group: 'a' });
  }
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Group By' }, group: 'b' });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Sort By' }, group: 'c' });
  for (const [id, label, option, group] of [
    ['problems.groupByInspection', 'Inspection', byInspection, 'b'],
    ['problems.sortBySeverity', 'Severity', sortBySeverity, 'c'],
    ['problems.sortByName', 'Name', sortByName, 'c'],
  ] as const) {
    commands.register({
      id,
      label,
      checked: () => option.get(),
      run: () => {
        option.set(!option.peek());
        saveViewOptions();
      },
    });
    menus.contribute({ menu: VIEW_MENU, item: { command: id }, group });
  }
}

/** The View Options' menu. */
const VIEW_MENU = 'problems/view';

/** The File tab: the active file's problems, in a tree under the file. */
export function ProblemsView(props: {
  services: MenuServices;
  /** The active editor tab's file, if one is open. */
  file: () => string | undefined;
  /** Opens a file at a line and column, zero-based, focusing the editor. */
  openAt: (at: { path: string; line: number; column: number }) => void;
  /** Whether the window is on the left or right: the preview goes under the tree, as IntelliJ's. */
  vertical: () => boolean;
  /** Asks a file's server for its problems, as its tab does. */
  problems: (path: string, text: string) => Promise<readonly Problem[] | null>;
}): Node {
  // Down the window's left, or across its top when it's on the left or right, as IntelliJ's
  // (`orientationChangedTo`): its tooltips and menu beside it, or under it.
  const side = () => (props.vertical() ? 'below' : 'right');
  return (
    <div
      class={() =>
        props.vertical()
          ? 'playground-problems playground-problems--vertical'
          : 'playground-problems'
      }
    >
      <div
        class="playground-problems__toolbar"
        role="toolbar"
        aria-label="Problems"
        aria-orientation={() => (props.vertical() ? 'horizontal' : 'vertical')}
      >
        <button
          type="button"
          class="cerebro-toolbar-button"
          aria-label="View Options"
          data-menu={VIEW_MENU}
          ref={tooltip({ text: () => 'View Options', placement: side })}
          on:click={(event) => {
            const anchor = event.currentTarget as HTMLElement;
            openMenu(props.services, VIEW_MENU, { anchor, placement: side() }, { owner: anchor });
          }}
        >
          {icon('eye')}
        </button>
        <button
          type="button"
          class={() =>
            showPreview.get()
              ? 'cerebro-toolbar-button cerebro-toolbar-button--pressed'
              : 'cerebro-toolbar-button'
          }
          aria-label="Open Editor Preview"
          aria-pressed={() => String(showPreview.get())}
          ref={tooltip({ text: () => 'Open Editor Preview', placement: side })}
          on:click={() => {
            showPreview.set(!showPreview.peek());
            saveViewOptions();
          }}
        >
          {icon('previewDetails')}
        </button>
      </div>
      <div class="playground-problems__file">
        {() => {
          const path = props.file();
          if (path === undefined) {
            return <p class="playground-project__empty">Open file in editor to see problems</p>;
          }
          return untracked(() => <FileView path={path} {...props} />);
        }}
      </div>
    </div>
  );
}

/** A file's problems, or why there are none: drawn again only when that changes. */
function FileView(props: {
  path: string;
  services: MenuServices;
  openAt: (at: { path: string; line: number; column: number }) => void;
  vertical: () => boolean;
  /** Asks a file's server for its problems, as its tab does. */
  problems: (path: string, text: string) => Promise<readonly Problem[] | null>;
}): Node {
  const { path } = props;
  const state = computed(() => {
    if (!fileProblems.has(path) && analyzing.has(path)) return 'analyzing';
    return rowsOf(path).length === 0 ? 'none' : 'some';
  });
  return (
    <>
      {() => {
        const now = state.get();
        if (now === 'analyzing') {
          return <p class="playground-project__empty">Analyzing {fileName(path)}</p>;
        }
        if (now === 'none') {
          return (
            <p class="playground-project__empty">
              No problems in {fileName(path)}
              {() =>
                hidden.size > 0 ? (
                  <>
                    <br />
                    Problems could be filtered out
                  </>
                ) : null
              }
            </p>
          );
        }
        return untracked(() => <FileProblems {...props} />);
      }}
    </>
  );
}

function FileProblems(props: {
  path: string;
  services: MenuServices;
  openAt: (at: { path: string; line: number; column: number }) => void;
  vertical: () => boolean;
  /** Asks a file's server for its problems, as its tab does. */
  problems: (path: string, text: string) => Promise<readonly Problem[] | null>;
}): Node {
  const { path } = props;
  const source: TreeSource<Row> = {
    children: (node) => {
      if (node === undefined) return [{ kind: 'file', key: path, path }];
      return node.kind === 'group' ? inGroup(path, node.inspection) : underFile(path);
    },
    key: (node) => node.key,
    isLeaf: (node) => node.kind === 'problem',
  };
  const model = new TreeModel(source);
  // The file shows open, as IntelliJ's.
  model.expanded.add(path);
  /** The groups that have shown: a new one shows open, one folded since stays so. */
  const shown = new Set<string>();
  // New answers, and the View Options, show as they come, the selection kept where it was.
  const watch = effect(() => {
    const under = underFile(path);
    untracked(() => {
      for (const { kind, key } of under) {
        if (kind !== 'group' || shown.has(key)) continue;
        shown.add(key);
        model.expanded.add(key);
      }
      void model.refresh();
    });
    return undefined;
  });
  selected = () => model.selectedNodes.filter((row) => row.kind === 'problem');
  // The list it replaces, for another file, has gone first.
  onCleanup(() => {
    watch.dispose();
    inside.set(false);
  });
  // Only a problem is opened: the file's row, and a group's, fold.
  const go = (row: Row) => {
    const { line, column } = row as ProblemRow;
    props.openAt({ path, line, column });
  };
  const { vertical } = props;
  const tree = (
    <div
      class="playground-problems__tree"
      on:focusin={() => {
        inside.set(true);
      }}
      on:focusout={() => {
        // The tree is all that takes the focus in it.
        inside.set(false);
      }}
    >
      <TreeView
        model={model}
        label="Problems"
        row={(row) => {
          if (row.kind === 'file') {
            return [
              fileIcon(row.path),
              fileName(row.path),
              <span class="playground-change__folder">
                {row.path.split('/').slice(0, -1).join('/')}
              </span>,
              () => problemCount(rowsOf(row.path).length),
            ];
          }
          if (row.kind === 'group') {
            return [row.inspection, () => problemCount(inGroup(row.path, row.inspection).length)];
          }
          return [
            <span class="playground-problems__icon">{problemIcon(row.severity)}</span>,
            <span class="playground-problems__message">{row.message}</span>,
            <span class="playground-change__folder">:{row.line + 1}</span>,
          ];
        }}
        openSelected
        onOpen={go}
        onContextMenu={(event, row) => {
          if (row.kind === 'problem') {
            openContextMenu(props.services, 'problems/item', event, { source: 'problems' });
          }
        }}
      />
    </div>
  ) as HTMLElement;
  // The tree's share, while the preview shows; all the room otherwise.
  const sizing = effect(() => {
    tree.style.flex = showPreview.get() ? `0 0 ${String(share.get() * 100)}%` : '';
    return undefined;
  });
  onCleanup(() => {
    sizing.dispose();
  });
  /** The row selected: what the preview shows. */
  const chosen = computed(() => model.rows[model.selectedIndex]?.node);
  // Nothing selected, nothing shown (IntelliJ's preview closes); else the same editor stays.
  const any = computed(() => chosen.get() !== undefined);
  return (
    <div
      class={() =>
        vertical()
          ? 'playground-problems__split playground-problems__split--vertical'
          : 'playground-problems__split'
      }
    >
      {tree}
      {() =>
        showPreview.get() ? (
          <>
            <Splitter
              line={vertical() ? 'horizontal' : 'vertical'}
              start={() => {
                const whole = (tree.parentElement as HTMLElement).getBoundingClientRect();
                const part = tree.getBoundingClientRect();
                return vertical()
                  ? { part: part.height, whole: whole.height }
                  : { part: part.width, whole: whole.width };
              }}
              onDrag={(start, delta) => {
                share.set(clampShare((start.part + delta) / start.whole));
              }}
              onResizing={(active) => {
                if (!active) saveViewOptions();
              }}
            />
            <div class="playground-problems__preview">
              {() =>
                any.get()
                  ? untracked(() => (
                      <ProblemPreview
                        path={path}
                        row={() => chosen.get()}
                        problems={props.problems}
                      />
                    ))
                  : null
              }
            </div>
          </>
        ) : null
      }
    </div>
  );
}

/**
 * The preview: the file in an editor, editing it, as IntelliJ's (`DescriptorPreview`, made
 * `editable`); a problem selected shows it there, the focus left in the tree. The same editor
 * stays while the selection moves within the file, as IntelliJ's reuses it. Its problems are
 * underlined, as the file's tab underlines them, asked for the same way.
 */
function ProblemPreview(props: {
  path: string;
  row: () => Row | undefined;
  problems: (path: string, text: string) => Promise<readonly Problem[] | null>;
}): Node {
  const doc = signal<EditorDocument | undefined>(undefined);
  void documentFor(props.path).then((found) => {
    if (!('error' in found)) doc.set(found);
  });
  // A new place for each problem chosen: the editor reveals each once.
  const place = computed(() => {
    const row = props.row();
    return row?.kind === 'problem'
      ? { line: row.line, column: row.column, focus: false }
      : undefined;
  });
  return (
    <>
      {() => {
        const document = doc.get();
        return document ? (
          <CodeEditor
            path={props.path}
            document={document}
            reveal={() => place.get()}
            revealFocus={false}
            todos={todosFound}
            problems={(text) => props.problems(props.path, text)}
          />
        ) : null;
      }}
    </>
  );
}
