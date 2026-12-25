// The Git tool window's Log, as IntelliJ's: the commits of every branch, remote branch and tag,
// newest first, each with its place in the graph, its subject and the refs at it, its author and
// date. Commits load a page at a time, the next as the list scrolls near its end; the list is read
// again when the window shows and when the app gets the focus back, as files on disk are. Beside
// it, the selected commit's changed files (a double click or Enter opens a file's diff, F4 the file)
// and its details: its message, hash, author and date. On its left, the branches; a double click
// on one, or the toolbar's Branch filter, shows that branch's commits alone. The toolbar's text
// filter shows the commits whose messages have the text, or the commits a hash names (Enter
// applies it, Ctrl+L focuses it); Refresh reads it all again.
//
// From IntelliJ: the refs' colours (VcsLogStandardColors: the current branch and HEAD in the tip's
// yellow, local branches green, remote ones purple, tags grey) and the graph's (DefaultColorGenerator,
// its first eight), and the author's and date's columns sized from what they show
// (VcsLogGraphTable). Claims: the lane's width, the dot's size, and the dates as "Today 10:15" or
// the system's short date and time.

import { EMPTY_TREE } from './git-refs.js';
import { chordFromEvent, formatSequence, literal, type Platform } from '@cerebro-ide/commands';
import { onCleanup, type Child } from '@cerebro-ide/jsx';
import { openDialog } from '@cerebro-ide/ui-dialog';
import {
  computed,
  effect,
  signal,
  untracked,
  type Disposable,
  type Signal,
} from '@cerebro-ide/reactive';
import type { Tab } from '@cerebro-ide/layout';
import { Splitter } from '@cerebro-ide/ui-layout';
import { openContextMenu, openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { fuzzyFilter, showSearchHistory, type PickerItem } from '@cerebro-ide/ui-popup';
import { ToolbarButton, ToolbarDropdown, ToolbarRow } from '@cerebro-ide/ui-toolbar';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { TreeModel, treeRowHeight, TreeView } from '@cerebro-ide/ui-tree';
import { isFavorite, setFavorite } from './branch-favorites.js';
import {
  changeContent,
  fileTab,
  folderContent,
  replacing,
  type Change,
  OPENED_AT_MOST,
} from './changes.js';
import { hashIn, isTree, treeRevision } from './diff-viewer.js';
import { allDiffsTab, diffTab, revisionTab, type Range } from './tab-ids.js';
import { createPatch, patchPaths } from './create-patch.js';
import { applyFiles } from './apply-files.js';
import { directoryTree } from './directory-tree.js';
import { saveBeforeGit } from './documents.js';
import { formatCommitDate } from './dates.js';
import { active, gitRepository, hostFor, showError, type Host } from './environments.js';
import { Toggle } from './find.js';
import { branchField } from './git-options.js';
import { icon } from './icons.js';
import { notificationsOf } from './notifications.js';
import { stateOf } from './repository-state.js';
import { numbered } from './select-in.js';
import { refreshAll } from './shelf.js';
import {
  branchName,
  Branches,
  BranchesPane,
  paneSettings,
  savePaneSettings,
  type BranchesContext,
  type BranchesSelection,
  type BranchFilter,
} from './log-branches.js';
import {
  openFilterPicker,
  periodText,
  pickDate,
  pickUser,
  usersText,
  usersTooltip,
  type Period,
} from './log-filters.js';
import { pathsText, pathsTooltip, pickPaths, shortenText } from './log-paths.js';
import type { FileNode } from './project.js';
import { displayable, exactly, ME, resolveUsers, type Author } from './log-users.js';
import {
  colorToken,
  GraphLayout,
  UNFOLDED,
  type Fold,
  type Folding,
  type GraphCommit,
  type GraphRow,
  type PrintElement,
} from './log-graph.js';
import { logView, setLogView } from './log-view.js';
import { SearchHistory } from './search-history.js';
import { copyText } from './paste-history.js';

const notifications = notificationsOf('git');

/** A commit, as the host's `git.log` gives it. */
export interface LogCommit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  /** Who committed it, where that isn't its author. */
  committer?: string;
  time: number;
  /** When it was committed, where that's another time. */
  committed?: number;
  subject: string;
  body: string;
  refs: string[];
}

/**
 * How the graph is laid out, as IntelliJ's Graph Options (`PermanentGraph.Options`), one at a time:
 * by commit date (IntelliJ's default), topologically, or by first parents alone (`git.log`'s
 * `graph`).
 */
export type LogGraph = 'date' | 'topological' | 'firstParent';

const GRAPH_KEY = 'cerebro.log.graph';

function readGraph(): LogGraph {
  try {
    const stored = localStorage.getItem(GRAPH_KEY);
    return stored === 'topological' || stored === 'firstParent' ? stored : 'date';
  } catch {
    return 'date';
  }
}

const LONG_EDGES_KEY = 'cerebro.log.longEdges';

function readLongEdges(): boolean {
  try {
    return localStorage.getItem(LONG_EDGES_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveLongEdges(on: boolean): void {
  try {
    localStorage.setItem(LONG_EDGES_KEY, String(on));
  } catch {
    // Not kept, where storage can't be had.
  }
}

function saveGraph(graph: LogGraph): void {
  try {
    localStorage.setItem(GRAPH_KEY, graph);
  } catch {
    // Not kept, where storage can't be had.
  }
}

/** How many commits a page holds. */
export const PAGE = 1000;

/** Rows from the end of those loaded at which the next page loads. */
const AHEAD = 100;

/** A ref's label at a commit. */
export interface Ref {
  name: string;
  kind: 'head' | 'local' | 'remote' | 'tag';
}

const ORDER: Record<Ref['kind'], number> = { head: 0, local: 1, remote: 2, tag: 3 };

/**
 * The labels of a commit's refs, as git decorates it in full: the branch checked out (`HEAD ->`)
 * as the tip, HEAD alone when it's detached; a remote's HEAD isn't one, as IntelliJ hides it.
 */
export function refsOf(decorations: readonly string[]): Ref[] {
  const refs: Ref[] = [];
  for (const decoration of decorations) {
    if (decoration === 'HEAD') refs.push({ name: 'HEAD', kind: 'head' });
    else if (decoration.startsWith('HEAD -> refs/heads/')) {
      refs.push({ name: decoration.slice('HEAD -> refs/heads/'.length), kind: 'head' });
    } else if (decoration.startsWith('refs/heads/')) {
      refs.push({ name: decoration.slice('refs/heads/'.length), kind: 'local' });
    } else if (decoration.startsWith('refs/remotes/') && !decoration.endsWith('/HEAD')) {
      refs.push({ name: decoration.slice('refs/remotes/'.length), kind: 'remote' });
    } else if (decoration.startsWith('tag: refs/tags/')) {
      refs.push({ name: decoration.slice('tag: refs/tags/'.length), kind: 'tag' });
    }
  }
  return refs.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

/**
 * A column's width, in pixels: IntelliJ's is 16 of its 22 pixel rows (`PaintParameters`), here 17 of
 * the tree's 24, as its painter rounds it; its dot 4 of 22 (3.5). In lower rows (`treeRowHeight`)
 * they're the same.
 */
const COLUMN = 17;
const CENTER = Math.floor(COLUMN / 2);
/** IntelliJ's arrow: 0.3 of a row long, at an angle whose cosine squared is 0.7. */
const ARROW = 0.3;
const ARROW_COS = Math.sqrt(0.7);
const ARROW_SIN = Math.sqrt(0.3);

const x = (position: number) => position * COLUMN + CENTER;

/** IntelliJ's arrow at (tipX, tipY), its two lines, each `long`, back toward (fromX, fromY). */
function arrowHead(long: number, fromX: number, fromY: number, tipX: number, tipY: number): string {
  const dx = fromX - tipX;
  const dy = fromY - tipY;
  const d = Math.hypot(dx, dy);
  const end = (sin: number) => {
    const sx = (long * dx) / d;
    const sy = (long * dy) / d;
    return `${String(tipX + sx * ARROW_COS - sy * sin)} ${String(tipY + sx * sin + sy * ARROW_COS)}`;
  };
  return `M${end(ARROW_SIN)} L${String(tipX)} ${String(tipY)} L${end(-ARROW_SIN)}`;
}

/**
 * One of the elements of a row `height` high, as IntelliJ's `SimpleGraphCellPainter` draws it: a
 * line to the column in the row above or below is drawn to that row's middle, twice its half, and
 * cut at the row's edge, so the two halves meet; an arrow at its middle. A line straight down or up
 * (or cut short) runs to the row's edge, an arrow at its end.
 */
function graphElement(element: PrintElement, height: number): Node {
  const color = `playground-log__color-${String(colorToken(element.color))}`;
  const middle = height / 2;
  const arrow = ARROW * height;
  if (element.kind === 'node') {
    return (
      <circle
        class={`playground-log__dot ${color}`}
        cx={String(x(element.position))}
        cy={String(middle)}
        r="3.5"
      />
    );
  }
  const down = element.direction === 'down';
  const x1 = x(element.position);
  const to = element.kind === 'edge' ? element.to : element.position;
  let d: string;
  if (to === element.position) {
    // A terminal arrow stops short of the edge, as IntelliJ's (half the dot's radius, and 1).
    const gap = element.kind === 'terminal' ? 3.5 / 2 + 1 : 0;
    const y2 = down ? height - gap : gap;
    d = `M${String(x1)} ${String(middle)} L${String(x1)} ${String(y2)}`;
    if (element.kind === 'terminal' || element.arrow) {
      d += ` ${arrowHead(arrow, x1, middle, x1, y2)}`;
    }
  } else {
    const x2 = x(to);
    const y2 = down ? height + middle : middle - height;
    d = `M${String(x1)} ${String(middle)} L${String(x2)} ${String(y2)}`;
    if (element.kind === 'edge' && element.arrow) {
      d += ` ${arrowHead(arrow, x1, middle, (x1 + x2) / 2, (middle + y2) / 2)}`;
    }
  }
  if (element.kind === 'edge' && element.dotted && !element.arrow) {
    // IntelliJ's dashes (`getDashLength`): over an edge's length, whole dashes and spaces of half a
    // row less 2, starting half a dash in.
    const length = to === element.position ? height : Math.hypot(x(to) - x1, height);
    const space = height / 2 - 2;
    const dash = length / Math.max(1, Math.floor(length / height)) - space;
    return (
      <path
        class={`playground-log__line ${color}`}
        d={d}
        stroke-dasharray={`${String(dash)} ${String(space)}`}
        stroke-dashoffset={String(dash / 2)}
      />
    );
  }
  return <path class={`playground-log__line ${color}`} d={d} />;
}

/** What clicks on a row's graph do. */
interface GraphClicks {
  go: (hash: string) => void;
  /** None where the graph doesn't fold. */
  fold?: ((line: Fold) => void) | undefined;
  unfold: (line: Fold) => void;
  /** The pointer is on a line, dotted or not; on none. */
  point: (line?: Fold, dotted?: boolean) => void;
  /** Whether a line is in the run the pointer is on. Read reactively. */
  pointed: (line: Fold) => boolean;
}

/**
 * An element as drawn, with what a click on it, or near it, does, without selecting the row it's
 * in: an arrow goes to the commit it leads to, as WebStorm's (its documentation, "Log tab"); a line
 * folds the run of commits it's in; a dotted one opens it.
 */
function clickable(element: PrintElement, drawn: Node, clicks: GraphClicks, height: number): Node {
  const { fold } = clicks;
  if (element.kind === 'node') return drawn;
  const { position, direction, leads } = element;
  const line = element.kind === 'edge' ? element.line : undefined;
  let click: () => void;
  let area: Node;
  let look: string | (() => string) = 'playground-log__leading';
  let hover: { 'on:mouseenter'?: () => void; 'on:mouseleave'?: () => void } = {};
  if (leads !== undefined) {
    click = () => {
      clicks.go(leads);
    };
    area = (
      <rect
        class="playground-log__leading-area"
        x={String(x(position) - COLUMN / 2)}
        y={direction === 'down' ? String(height / 2) : '0'}
        width={String(COLUMN)}
        height={String(height / 2)}
      />
    );
  } else if (line && fold) {
    const { dotted } = element as { dotted: boolean };
    click = () => {
      (dotted ? clicks.unfold : fold)(line);
    };
    look = () =>
      clicks.pointed(line)
        ? 'playground-log__folding playground-log__folding--pointed'
        : 'playground-log__folding';
    hover = {
      'on:mouseenter': () => {
        clicks.point(line, dotted);
      },
      'on:mouseleave': () => {
        clicks.point();
      },
    };
    // The line itself, wide enough to hit.
    area = <path class="playground-log__folding-area" d={(drawn as Element).getAttribute('d')} />;
  } else return drawn;
  return (
    <g
      class={look}
      {...hover}
      on:mousedown={(event) => {
        event.stopPropagation();
        event.preventDefault();
      }}
      on:click={(event) => {
        event.stopPropagation();
        click();
      }}
    >
      {drawn}
      {area}
    </g>
  );
}

/** A row's graph: its lines, then its dot over them; nothing while the graph isn't read. */
function Graph(props: { row: GraphRow | undefined; clicks: GraphClicks }) {
  const row = props.row;
  // The rows are made again as it changes.
  const height = treeRowHeight.peek();
  return (
    <svg
      class="playground-log__graph"
      width={String((row?.width ?? 0) * COLUMN)}
      height={String(height)}
      aria-hidden="true"
    >
      {row?.elements.map((element) =>
        clickable(element, graphElement(element, height), props.clicks, height),
      ) ?? []}
    </svg>
  );
}

/** What the Log's text filter asks the host for (its `git.log` filter's `text`). */
export interface TextFilter {
  text: string;
  regex: boolean;
  matchCase: boolean;
}

/** What the Log's filters ask the host for, beyond the branch (`git.log`'s `filter`). */
export interface LogFilter {
  text?: TextFilter;
  authors?: string[];
  after?: number;
  before?: number;
  noMerges?: boolean;
  paths?: readonly string[];
  /** The one file in `paths` followed through its renames: Show History's. */
  follow?: boolean;
}

/** The authors, and who "me" is: the host's `git.authors`. */
export interface Authors {
  authors: Author[];
  me: Author | undefined;
}

/** Whether two graphs are of the same commits, joined as they were, with the same refs. */
const sameGraph = (a: readonly GraphCommit[], b: readonly GraphCommit[]) =>
  a.length === b.length &&
  a.every((commit, i) => {
    const other = b[i] as GraphCommit;
    return (
      commit.hash === other.hash &&
      commit.parents.join(' ') === other.parents.join(' ') &&
      commit.refs.join('\n') === other.refs.join('\n')
    );
  });

/** What the Log has loaded, and loads. */
export class Log {
  readonly commits = signal<readonly LogCommit[]>([]);
  /** Why it couldn't be read. */
  readonly error = signal<string | undefined>(undefined);
  readonly loaded = signal(false);
  /** The file to select among a commit's changes, as shown in the Log from an annotation. */
  readonly file = signal<{ hash: string; path: string } | undefined>(undefined);
  /** The branches it shows the commits of; every ref's, if none. */
  readonly branches = signal<readonly BranchFilter[] | undefined>(undefined);
  /** The text its commits' messages have, or a hash; any, if none. */
  readonly text = signal<string | undefined>(undefined);
  /** How the text is matched, as IntelliJ's text filter settings (both off to start with). */
  readonly regex = signal(false);
  readonly matchCase = signal(false);
  /** The User filter's names (ME for "me"); anyone's, if none. */
  readonly users = signal<readonly string[] | undefined>(undefined);
  /** The Date filter's period; any time, if none. */
  readonly period = signal<Period | undefined>(undefined);
  /** The Paths filter's files and folders, from the repository's top; any, if none. */
  readonly paths = signal<readonly string[] | undefined>(undefined);
  /**
   * The Paths filter's one file's names through its renames, the latest first, while it's followed
   * as IntelliJ's file history follows it (Show History); undefined while it isn't.
   */
  readonly followed = signal<readonly string[] | undefined>(undefined);
  /** Graph Options' No Merges, a filter as IntelliJ's (its parent filter): off to start with. */
  readonly noMerges = signal(false);
  /** How the graph is laid out, Graph Options' other choice: kept, as IntelliJ's. */
  readonly graphOptions = signal<LogGraph>(readGraph());
  /** The authors, once read: what the User filter's names stand for, and its popup lists. */
  readonly authors = signal<Authors | undefined>(undefined);
  private reading: Promise<Authors> | undefined;
  /** The filter's branches' commits the current branch hasn't; none while there's nothing to compare. */
  private readonly notPicked = signal<ReadonlySet<string> | undefined>(undefined);
  private askedPicks = false;
  /** Counts the changes of what's shown: what was asked for before the last one is dropped. */
  private filtering = 0;
  /** The whole graph, laid out; undefined until it's read. Rows drawn follow it. */
  private readonly layout = signal<GraphLayout | undefined>(undefined);
  /**
   * The commits of the branch checked out, of those in the graph: HEAD's, and those it leads to.
   * None while the graph has them alone, or not HEAD's own.
   */
  private readonly current = computed(() => {
    // Laid out from `whole`, which isn't read reactively.
    this.layout.get();
    const found = new Set<string>();
    const head = this.whole.find((commit) =>
      commit.refs.some((ref) => ref === 'HEAD' || ref.startsWith('HEAD -> ')),
    );
    const [branch, another] = this.branches.peek() ?? [];
    if (!head) return found;
    const own = branch === 'HEAD' || head.refs.includes(`HEAD -> ${String(branch)}`);
    if (own && another === undefined) return found;
    const left = [head.hash];
    for (let hash = left.pop(); hash !== undefined; hash = left.pop()) {
      if (found.has(hash)) continue;
      found.add(hash);
      left.push(...(this.parents.get(hash) ?? []));
    }
    return found;
  });
  /** The authors "me" is; none while they're all me, whose commits then don't stand out. */
  private readonly mine = computed(() => {
    const known = this.authors.get();
    const mine = known ? resolveUsers([ME], known.authors, known.me) : [];
    return new Set(mine.length === known?.authors.length ? [] : mine);
  });
  /** What it was laid out from, to lay it out again. */
  private whole: readonly GraphCommit[] = [];
  /** Each commit's parents in the graph: in a filtered log, the nearest of its ancestors shown. */
  private parents: ReadonlyMap<string, readonly string[]> = new Map();
  /** View Options' Long Edges, as IntelliJ's (`SHOW_LONG_EDGES`): kept, off to start with. */
  readonly longEdges = signal(readLongEdges());
  /**
   * The commits folded away, by Graph Options' Collapse Linear Branches or a click on a line, until
   * Expand Linear Branches or the filters change: the rows are then the commits it leaves.
   */
  private readonly folding = signal<Folding>(UNFOLDED);
  /** Whether a line of the graph is in the run the pointer is on; none while it's on none. */
  readonly pointed = signal<((line: Fold) => boolean) | undefined>(undefined);
  /** Whether any commits are folded away. Read reactively. */
  readonly collapsed = computed(() => {
    const { all, folds } = this.folding.get();
    return all || folds.length > 0;
  });
  /** All there are, loaded. */
  private done = false;
  private loading: Promise<void> | undefined;
  readonly model: TreeModel<LogCommit>;

  constructor(
    readonly host: Host,
    readonly worktree: string,
  ) {
    this.model = new TreeModel<LogCommit>({
      children: () => this.commits.peek(),
      key: (commit) => commit.hash,
      isLeaf: () => true,
    });
  }

  /** Reads the authors again, for the User filter. */
  readAuthors(): Promise<Authors> {
    this.reading = (
      this.host.request('git.authors', { worktree: this.worktree }) as Promise<Authors>
    ).then((authors) => {
      this.authors.set(authors);
      return authors;
    });
    return this.reading;
  }

  /** Whether a commit is the branch checked out's. Read reactively. */
  isCurrent(commit: LogCommit): boolean {
    return this.current.get().has(commit.hash);
  }

  /** Whether I wrote a commit: no while the authors, read for it, aren't. Read reactively. */
  isMine(commit: LogCommit): boolean {
    if (!this.reading) {
      this.readAuthors().catch((error: unknown) => {
        console.error('Reading the authors failed', error);
      });
    }
    return this.mine.get().has(exactly({ name: commit.author, email: commit.email }));
  }

  /**
   * Whether the current branch has a commit already, or one with its changes, while the Branch
   * filter has other branches: no until that's read, for this. Read reactively.
   */
  isPicked(commit: LogCommit): boolean {
    if (!this.askedPicks) this.askPicks();
    const missing = this.notPicked.get();
    return missing !== undefined && !missing.has(commit.hash);
  }

  private askPicks(): void {
    this.askedPicks = true;
    const branches = this.branches.peek();
    // Not a range's, or HEAD's own.
    if (!branches?.every((branch) => branch.startsWith('refs/'))) return;
    const { filtering } = this;
    this.host.request('git.notPicked', { path: this.worktree, branches }).then(
      (hashes) => {
        if (this.filtering !== filtering) return;
        this.notPicked.set(hashes === null ? undefined : new Set(hashes as string[]));
      },
      (error: unknown) => {
        console.error('Finding the commits not cherry-picked failed', error);
      },
    );
  }

  /** Reads the authors anew when next they're needed: the Log is read again. */
  forgetAuthors(): void {
    this.reading = undefined;
  }

  /** What the filters ask for, the User filter's names as the authors they stand for. */
  private async filters(): Promise<LogFilter | undefined> {
    const filter: LogFilter = {};
    const text = this.text.peek();
    if (text !== undefined) {
      filter.text = { text, regex: this.regex.peek(), matchCase: this.matchCase.peek() };
    }
    const users = this.users.peek();
    if (users) {
      const { authors, me } = await (this.reading ?? this.readAuthors());
      filter.authors = resolveUsers(users, authors, me);
    }
    Object.assign(filter, this.period.peek());
    const paths = this.paths.peek();
    if (paths) filter.paths = paths;
    if (this.followed.peek()) filter.follow = true;
    if (this.noMerges.peek()) filter.noMerges = true;
    return Object.keys(filter).length === 0 ? undefined : filter;
  }

  /** A page of the graph's commits, by their hashes, after the first `skip`. */
  private ask(layout: GraphLayout, skip: number): Promise<LogCommit[]> {
    return this.read(layout.shown.slice(skip, skip + PAGE));
  }

  /** These commits, by their hashes. */
  private async read(hashes: readonly string[]): Promise<LogCommit[]> {
    if (hashes.length === 0) return [];
    return (await this.host.request('git.commits', {
      worktree: this.worktree,
      hashes,
    })) as LogCommit[];
  }

  /** The whole graph, as the filters and Graph Options ask for it. */
  private async askGraph(): Promise<GraphCommit[]> {
    const filter = await this.filters();
    const { commits, refs } = (await this.host.request('git.graph', {
      worktree: this.worktree,
      ...(this.branches.peek() === undefined ? {} : { branches: this.branches.peek() }),
      ...(filter ? { filter } : {}),
      ...(this.graphOptions.peek() === 'date' ? {} : { graph: this.graphOptions.peek() }),
    })) as { commits: string[]; refs: Record<string, string[]> };
    return commits.map((line) => {
      const [hash, ...parents] = line.split(' ') as [string, ...string[]];
      return { hash, parents, refs: refs[hash] ?? [] };
    });
  }

  /**
   * A commit's row of the graph; undefined while the graph isn't read.
   */
  graphRow(hash: string): GraphRow | undefined {
    const layout = this.layout.get();
    const row = layout?.rowOf(hash);
    return row === undefined ? undefined : layout?.row(row);
  }

  /** Long edges drawn whole, or cut short: the graph laid out again, as IntelliJ's. */
  showLongEdges(on: boolean): void {
    this.longEdges.set(on);
    saveLongEdges(on);
    this.layout.set(this.lay(this.whole));
  }

  /**
   * Whether linear branches can be collapsed, as IntelliJ's (its `CollapsedController`): in the
   * graph sorted by date or topologically, with no filter but the Branch filter. Read reactively.
   */
  collapsible(): boolean {
    return (
      this.graphOptions.get() !== 'firstParent' &&
      !this.noMerges.get() &&
      [this.text, this.users, this.period, this.paths].every((filter) => filter.get() === undefined)
    );
  }

  /** Collapse Linear Branches (on) or Expand Linear Branches: the rows read again. */
  collapse(on: boolean): Promise<void> {
    this.folding.set({ ...UNFOLDED, all: on });
    this.filtering++;
    return this.reload(true);
  }

  /** The whole graph, laid out as the View and Graph Options have it. */
  private lay(whole: readonly GraphCommit[]): GraphLayout {
    return new GraphLayout(whole, this.longEdges.peek(), this.folding.peek());
  }

  /** The pointer on a line of the graph, or on none: the run it's in, or a dotted one alone. */
  point(line?: Fold, dotted = false): void {
    this.pointed.set(
      line &&
        (dotted
          ? ([up, down]) => up === line[0] && down === line[1]
          : (this.layout.peek() as GraphLayout).run(line)),
    );
  }

  /** Folds the run of commits a line is in away, and selects the commit above it. */
  async fold(line: Fold): Promise<void> {
    const run = (this.layout.peek() as GraphLayout).around(line);
    const folding = this.folding.peek();
    this.folding.set({ ...folding, folds: [...folding.folds, run] });
    await this.refold();
    if (await this.find(run[0])) this.model.select(run[0]);
  }

  /** Shows the commits a dotted line hides. */
  unfold([up, down]: Fold): Promise<void> {
    const { all, opened, folds } = this.folding.peek();
    this.folding.set({
      all,
      opened: [...opened, up],
      folds: folds.filter((fold) => fold[0] !== up || fold[1] !== down),
    });
    return this.refold();
  }

  /**
   * The graph as it's now folded, as far down as it's loaded, so that the list stays where it is:
   * only the commits not loaded yet are read, a page of them at most. Then the graph's read again,
   * for a reading this one overtook.
   */
  private async refold(): Promise<void> {
    // The line clicked goes, without the pointer leaving it.
    this.point();
    const filtering = ++this.filtering;
    const layout = this.lay(this.whole);
    const known = new Map(this.commits.peek().map((commit) => [commit.hash, commit]));
    // The first commit is never folded away: nothing's above it.
    const last = [...known.keys()].findLast((hash) => layout.rowOf(hash) !== undefined) as string;
    const loaded = (layout.rowOf(last) as number) + 1;
    let shown = layout.shown.slice(0, Math.max(loaded, PAGE));
    const missing = shown.filter((hash) => !known.has(hash)).slice(0, PAGE + 1);
    const over = missing[PAGE];
    if (over !== undefined) {
      missing.pop();
      shown = shown.slice(0, shown.indexOf(over));
    }
    try {
      for (const commit of await this.read(missing)) known.set(commit.hash, commit);
    } catch (error) {
      this.error.set((error as Error).message);
      return;
    }
    // Folded again, or filtered, since.
    if (this.filtering !== filtering) return;
    const commits = shown.map((hash) => known.get(hash)).filter((commit) => commit !== undefined);
    this.layout.set(layout);
    this.take(commits, [], shown.length === layout.shown.length);
    await this.reload();
  }

  private take(
    page: readonly LogCommit[],
    from: readonly LogCommit[],
    done = page.length < PAGE,
  ): void {
    this.done = done;
    this.commits.set([...from, ...page]);
    void this.model.load(undefined, true);
  }

  /**
   * Reads the graph again, and its first page's commits, by their hashes; what's loaded beyond it
   * goes. Nothing more is read if the graph's the same, unless it's to be replaced: a new filter's.
   */
  async reload(replace = false): Promise<void> {
    const filtering = this.filtering;
    // The current branch may have more, which isn't in this graph.
    if (this.askedPicks) this.askPicks();
    try {
      const whole = await this.askGraph();
      // Asked for before a filter changed: the new filter's is on its way.
      if (this.filtering !== filtering) return;
      if (replace || !this.loaded.peek() || !sameGraph(whole, this.whole)) {
        const longEdges = this.longEdges.peek();
        const layout = this.lay(whole);
        const page = await this.ask(layout, 0);
        if (this.filtering !== filtering) return;
        this.whole = whole;
        this.parents = new Map(whole.map((commit) => [commit.hash, commit.parents]));
        // Laid out again only if Long Edges changed while the page was read.
        this.layout.set(longEdges === this.longEdges.peek() ? layout : this.lay(whole));
        this.take(page, []);
      }
      this.error.set(undefined);
    } catch (error) {
      this.error.set((error as Error).message);
    }
    this.loaded.set(true);
  }

  /** Shows these branches' commits alone, or all (undefined, or none). */
  filter(branches: readonly BranchFilter[] | undefined): Promise<void> {
    this.branches.set(branches?.length === 0 ? undefined : branches);
    return this.refilter();
  }

  /** Shows the commits a text matches, or all (undefined, or blank, as IntelliJ's). */
  search(text: string | undefined): Promise<void> {
    this.text.set(text?.trim() === '' ? undefined : text);
    return this.refilter();
  }

  /** Shows the commits of these users alone, or anyone's (undefined). */
  filterUsers(users: readonly string[] | undefined): Promise<void> {
    this.users.set(users);
    return this.refilter();
  }

  /** Shows the commits that aren't merges alone, or all. */
  filterMerges(noMerges: boolean): Promise<void> {
    this.noMerges.set(noMerges);
    return this.refilter();
  }

  /** Lays the graph out another way, kept for the Logs read from now on. */
  layOut(graph: LogGraph): Promise<void> {
    this.graphOptions.set(graph);
    saveGraph(graph);
    return this.refilter();
  }

  /** Shows the commits made in a period alone, or at any time (undefined). */
  filterPeriod(period: Period | undefined): Promise<void> {
    this.period.set(period);
    return this.refilter();
  }

  /**
   * Shows the commits after `start` up to `end` alone (git's `start..end`): IntelliJ's View
   * Commits, whose tab has only the range and the Log's Paths filter, so the others are cleared.
   */
  showRange(range: HashRange): Promise<void> {
    this.followed.set(undefined);
    return this.showOnly(`${range.start}..${range.end}`, this.paths.peek());
  }

  /**
   * Shows the commits of HEAD that change `paths`, one file's through its renames: IntelliJ's file
   * history, whose other branches are off to start with (`FileHistoryUiProperties`'
   * `isShowOtherBranches`). A folder's (ending in "/"), or several paths', aren't followed, as
   * IntelliJ's aren't. The worktree's own folder ("/") has every commit.
   */
  async showHistory(paths: readonly string[], revision = 'HEAD'): Promise<void> {
    const file = fileAlone(paths);
    const names =
      file === undefined
        ? undefined
        : ((await this.host.request('git.fileNames', {
            worktree: this.worktree,
            revision,
            path: file,
          })) as string[]);
    this.followed.set(names);
    return this.showOnly(revision, paths.includes('/') ? undefined : paths);
  }

  /** The branch's commits that change the paths (any, if undefined), the other filters cleared. */
  private showOnly(branch: BranchFilter, paths: readonly string[] | undefined): Promise<void> {
    this.branches.set([branch]);
    this.text.set(undefined);
    this.users.set(undefined);
    this.period.set(undefined);
    this.paths.set(paths);
    this.noMerges.set(false);
    return this.refilter();
  }

  /** Shows the commits that change these paths alone, or every commit (undefined). */
  filterPaths(paths: readonly string[] | undefined): Promise<void> {
    this.paths.set(paths);
    this.followed.set(undefined);
    return this.refilter();
  }

  /** Turns Regex or Match Case on or off; the text filter, if any, applies with it. */
  setOption(option: 'regex' | 'matchCase', on: boolean): Promise<void> {
    this[option].set(on);
    return this.text.peek() === undefined ? Promise.resolve() : this.refilter();
  }

  private async refilter(): Promise<void> {
    this.filtering++;
    this.askedPicks = false;
    this.notPicked.set(undefined);
    // A new graph, as IntelliJ's visible graph made anew for new filters: expanded (a claim).
    this.folding.set(UNFOLDED);
    // A page on its way, of the filter before, is dropped as these replace the list.
    await this.reload(true);
  }

  /** Loads the next page, once, unless all are loaded; dropped if the list is read again first. */
  more(): void {
    if (this.done || this.loading) return;
    const before = this.commits.peek();
    this.loading = this.ask(this.layout.peek() as GraphLayout, before.length)
      .then(
        (page) => {
          if (this.commits.peek() === before) this.take(page, before);
        },
        (error: unknown) => {
          this.error.set((error as Error).message);
        },
      )
      .finally(() => {
        this.loading = undefined;
      });
  }

  /** Clears every filter, as a Log tab IntelliJ opens to show a commit the others don't. */
  clearFilters(): Promise<void> {
    this.branches.set(undefined);
    this.text.set(undefined);
    this.users.set(undefined);
    this.period.set(undefined);
    this.paths.set(undefined);
    this.followed.set(undefined);
    this.noMerges.set(false);
    return this.refilter();
  }

  /**
   * The paths a commit's changes are kept to under Show Only Affected Changes: a followed file's
   * names, else the Paths filter's; none, if none. Read reactively.
   */
  affected(): readonly string[] | undefined {
    return this.followed.get() ?? this.paths.get();
  }

  /**
   * Selects a commit, loading pages until it's among them, as IntelliJ's `jumpToCommit`; with the
   * filters cleared if they leave it out. Says whether it was found.
   */
  async select(hash: string): Promise<boolean> {
    // A commit collapsed linear branches hide: they're expanded, where IntelliJ expands its own.
    if (this.collapsed.peek() && this.layout.peek()?.rowOf(hash) === undefined) {
      await this.collapse(false);
    }
    const found =
      (await this.find(hash)) ||
      (this.filtered() && (await this.clearFilters(), await this.find(hash)));
    if (found) this.model.select(hash);
    return found;
  }

  /** Loads pages until a commit is among them, or all are; says whether it is. */
  async find(hash: string): Promise<boolean> {
    while (this.indexOf(hash) < 0 && !this.done && this.error.peek() === undefined) {
      this.more();
      await this.loading;
    }
    return this.indexOf(hash) >= 0;
  }

  /**
   * The commits a commit's row joins in the graph, in the Log's order, as IntelliJ's
   * `getAdjacentRows`: its parents (those not loaded yet last, in git's order), or its children,
   * all loaded before it (the list is in `--date-order`).
   */
  adjacent(commit: LogCommit, parents: boolean): string[] {
    const commits = this.commits.peek();
    const joined = (hash: string) => this.parents.get(hash) ?? [];
    if (!parents) {
      return commits.filter((c) => joined(c.hash).includes(commit.hash)).map((c) => c.hash);
    }
    const at = (hash: string) => {
      const index = this.indexOf(hash);
      return index < 0 ? commits.length : index;
    };
    return [...joined(commit.hash)].sort((a, b) => at(a) - at(b));
  }

  /** Whether any filter applies. */
  private filtered(): boolean {
    return (
      this.noMerges.peek() ||
      [this.branches, this.text, this.users, this.period, this.paths].some(
        (filter) => filter.peek() !== undefined,
      )
    );
  }

  /** A commit loaded, by its hash. */
  commit(hash: string): LogCommit | undefined {
    return this.commits.peek().find((commit) => commit.hash === hash);
  }

  /** Where a commit is among those loaded. */
  indexOf(hash: string): number {
    return this.commits.peek().findIndex((commit) => commit.hash === hash);
  }
}

/**
 * Where a message matches the text filter, as IntelliJ's matchingRanges: each place the text is,
 * from the end of the last (in any case unless Match Case), or each match of the expression.
 */
export function matchRanges(message: string, filter: TextFilter): [number, number][] {
  let pattern: RegExp;
  try {
    const source = filter.regex ? filter.text : filter.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    pattern = new RegExp(source, filter.matchCase ? 'g' : 'gi');
  } catch {
    // git's expressions aren't all JavaScript's: one JavaScript can't read shows no matches.
    return [];
  }
  return [...message.matchAll(pattern)]
    .filter((match) => match[0] !== '')
    .map((match) => [match.index, match.index + match[0].length]);
}

/** A message with the text filter's matches marked, as IntelliJ's Log marks them (on by default). */
function Message(props: { message: string; log: Log }) {
  const { message, log } = props;
  return (
    <span class="playground-log__message">
      {() => {
        const text = log.text.get();
        if (text === undefined) return message;
        const ranges = matchRanges(message, {
          text,
          regex: log.regex.get(),
          matchCase: log.matchCase.get(),
        });
        const parts: Child[] = [];
        let at = 0;
        for (const [start, end] of ranges) {
          parts.push(message.slice(at, start));
          parts.push(<span class="playground-log__match">{message.slice(start, end)}</span>);
          at = end;
        }
        parts.push(message.slice(at));
        return parts;
      }}
    </span>
  );
}

/** The space between a commit's subject and its labels, and between labels (the CSS's). */
const LABEL_GAP = 8;
/** A label's mark's width, and how far each mark after it in a combined mark goes (the CSS's). */
const MARK = 8;
const MARK_STEP = 3;

/**
 * The room the refs' labels have in a subject `column` pixels wide, whose message takes `message`
 * (IntelliJ's GraphCommitCellRenderer.getAvailableWidth): what the message leaves, and at least
 * half the column, or all but 80 pixels of it, the message cut short to make it.
 */
export function labelsRoom(column: number, message: number): number {
  return Math.max(0, column - message, column / 2, column - 80);
}

/**
 * How many labels, `widths` wide, show with their names in `room`; the rest show as one mark,
 * `rest(i)` wide for those from the i-th on (IntelliJ's LabelPainter): each while it fits with
 * room for the mark of those after it.
 */
export function fittingLabels(
  widths: readonly number[],
  rest: (from: number) => number,
  room: number,
): number {
  let used = 0;
  for (const [i, width] of widths.entries()) {
    const next = used + (i > 0 ? LABEL_GAP : 0) + width;
    const after = i < widths.length - 1 ? LABEL_GAP + rest(i + 1) : 0;
    if (next + after > room) return i;
    used = next;
  }
  return widths.length;
}

/**
 * The kinds a combined mark shows, as IntelliJ's LabelPainter.getColors: each once, in order,
 * twice if more than one ref is of it.
 */
export function markKinds(refs: readonly Ref[]): Ref['kind'][] {
  const counts = new Map<Ref['kind'], number>();
  for (const { kind } of refs) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].flatMap(([kind, count]) => (count > 1 ? [kind, kind] : [kind]));
}

/**
 * A commit's subject: its message, then the labels of its refs, as many as fit with their names
 * and the rest as one mark (with the first's name, cut short, when none fits), as IntelliJ's; all of
 * them with their names when they aren't to be compact, the message cut short.
 * They're fitted again as the subject's width changes.
 */
function Subject(props: {
  commit: LogCommit;
  log: Log;
  compactRefs: boolean;
  tagNames: boolean;
  refsLeft: boolean;
}): Node {
  const refs = refsOf(props.commit.refs);
  const message = (<Message message={props.commit.subject} log={props.log} />) as HTMLElement;
  // Without tag names, a tag's mark alone, which tells its name when it's pointed at.
  const unnamed = (ref: Ref) => ref.kind === 'tag' && !props.tagNames;
  const labels = refs.map(
    (ref) =>
      (
        <span
          class={`playground-log__ref playground-log__ref--${ref.kind}`}
          title={unnamed(ref) ? ref.name : undefined}
        >
          {unnamed(ref) ? null : ref.name}
        </span>
      ) as HTMLElement,
  );
  const rest = (<span class="playground-log__rest" hidden />) as HTMLElement;
  const subject = (
    <span class="playground-log__subject">
      {props.refsLeft ? [labels, rest, message] : [message, labels, rest]}
    </span>
  ) as HTMLElement;
  if (refs.length === 0 || !props.compactRefs) return subject;
  const fit = () => {
    for (const label of labels) label.hidden = false;
    rest.hidden = true;
    const widths = labels.map((label) => label.getBoundingClientRect().width);
    const room = labelsRoom(subject.clientWidth, message.scrollWidth + LABEL_GAP);
    const shown = fittingLabels(
      widths,
      (from) => MARK + (markKinds(refs.slice(from)).length - 1) * MARK_STEP,
      room,
    );
    for (const [i, label] of labels.entries()) label.hidden = i >= shown;
    if (shown === refs.length) return;
    rest.replaceChildren(
      <span class="playground-log__marks">
        {markKinds(refs.slice(shown)).map((kind) => (
          <span class={`playground-log__mark playground-log__mark--${kind}`} />
        ))}
      </span>,
      ...(shown === 0
        ? [<span class="playground-log__rest-name">{(refs[0] as Ref).name}</span>]
        : []),
    );
    rest.style.maxWidth = `${String(room)}px`;
    rest.title = refs
      .slice(shown)
      .map((ref) => ref.name)
      .join(', ');
    rest.hidden = false;
  };
  const observer = new ResizeObserver(fit);
  observer.observe(subject);
  onCleanup(() => {
    observer.disconnect();
  });
  return subject;
}

/**
 * How many rows a column is measured from, and the widest it's made: IntelliJ's
 * (VcsLogGraphTable's MAX_ROWS_TO_CALC_WIDTH and MAX_DEFAULT_DYNAMIC_COLUMN_WIDTH).
 */
const MEASURED_ROWS = 1000;
const MAX_COLUMN = 300;

/**
 * A column's width from what its rows show, as IntelliJ's (VcsLogStringCellRenderer): the widest of
 * the first rows' texts with a `*` after it, at most 300 pixels.
 */
export function columnWidth(texts: readonly string[], measure: (text: string) => number): number {
  const widths = texts.slice(0, MEASURED_ROWS).map((text) => measure(`${text}*`));
  return Math.min(MAX_COLUMN, Math.ceil(Math.max(0, ...widths)));
}

/**
 * Sizes the author's and date's columns of the commits listed in `element` from what they show, as
 * IntelliJ's, again as they change.
 */
export function sizeColumns(element: HTMLElement, commits: () => readonly LogCommit[]): Disposable {
  const metrics = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
  const size = (shown: readonly LogCommit[]) => {
    const { fontSize, fontFamily } = getComputedStyle(element);
    // In bold, as my commits' authors are.
    metrics.font = `600 ${fontSize} ${fontFamily}`;
    const measure = (text: string) => metrics.measureText(text).width;
    for (const [name, texts] of [
      ['hash', shown.map(shortHash)],
      ['author', shown.map(authorText)],
      ['date', shown.map((commit) => formatCommitDate(timeOf(commit)))],
    ] as const) {
      element.style.setProperty(
        `--playground-log-${name}`,
        `${String(columnWidth(texts, measure))}px`,
      );
    }
  };
  const sizing = effect(() => {
    size(commits());
    return undefined;
  });
  // Its font is known once it's on the page: measured again then.
  const observer = new ResizeObserver(() => {
    size(untracked(commits));
  });
  observer.observe(element);
  return {
    dispose() {
      sizing.dispose();
      observer.disconnect();
    },
  };
}

/** A commit's author, marked where someone else committed it (`getAuthorPresentation`). */
const authorText = (commit: LogCommit) =>
  commit.committer === undefined ? commit.author : `${commit.author}*`;

const shortHash = (commit: LogCommit) => commit.hash.slice(0, 8);

/** When a commit was made, as View Options have it: authored, or committed. Read reactively. */
const timeOf = (commit: LogCommit) =>
  logView('commitTime') ? (commit.committed ?? commit.time) : commit.time;

/**
 * A commit's row: its graph and subject, the refs at it, and the columns View Options have; and
 * highlighted as they say.
 */
export function CommitRow(props: { commit: LogCommit; log: Log }) {
  const { commit, log } = props;
  // Drawn near the end of what's loaded: the next page loads.
  if (log.indexOf(commit.hash) >= log.commits.peek().length - AHEAD) log.more();
  return [
    () => (
      <Graph
        row={log.graphRow(commit.hash)}
        clicks={{
          go: (hash) => void goTo(log, hash),
          fold: log.collapsible() ? (line) => void log.fold(line) : undefined,
          unfold: (line) => void log.unfold(line),
          point: (line, dotted) => {
            log.point(line, dotted);
          },
          pointed: (line) => log.pointed.get()?.(line) ?? false,
        }}
      />
    ),
    () => (
      <Subject
        commit={commit}
        log={log}
        compactRefs={logView('compactRefs')}
        tagNames={logView('tagNames')}
        refsLeft={logView('refsLeft')}
      />
    ),
    () =>
      logView('author') && (
        <span
          class="playground-log__author"
          title={
            commit.committer === undefined
              ? commit.email
              : `${commit.email}, committed by ${commit.committer}`
          }
        >
          {authorText(commit)}
        </span>
      ),
    () =>
      logView('date') && (
        <span class="playground-log__date">{formatCommitDate(timeOf(commit))}</span>
      ),
    () => logView('hash') && <span class="playground-log__hash">{shortHash(commit)}</span>,
    // What the row's looks follow (its CSS).
    <span
      hidden
      class={() =>
        [
          logView('myCommits') && log.isMine(commit) && 'playground-log__is-mine',
          logView('mergeCommits') && commit.parents.length > 1 && 'playground-log__is-merge',
          logView('currentBranch') && log.isCurrent(commit) && 'playground-log__is-current',
          logView('notPicked') && log.isPicked(commit) && 'playground-log__is-picked',
        ]
          .filter(Boolean)
          .join(' ')
      }
    />,
  ];
}

/**
 * The commits a commit's changes are between: its first parent and it. A merge's files are those
 * it changes against its other parents too (`otherParents`), each shown against the first, where
 * IntelliJ's diff shows all its parents (not yet).
 */
export const rangeOf = (commit: LogCommit) => ({
  from: commit.parents[0] ?? EMPTY_TREE,
  to: commit.hash,
});

/**
 * What several commits changed together, given newest first, when each follows the one before it:
 * from the oldest's parent to the newest. Undefined when they don't.
 */
export const lineRange = (commits: readonly LogCommit[]): Range | undefined =>
  commits.every((commit, i) => i === 0 || commits[i - 1]?.parents[0] === commit.hash)
    ? {
        from: rangeOf(commits.at(-1) as LogCommit).from,
        to: (commits[0] as LogCommit).hash,
      }
    : undefined;

/** A commit's whole message: its subject, then its body. */
export const messageOf = (commit: LogCommit) =>
  commit.body === '' ? commit.subject : `${commit.subject}\n\n${commit.body}`;

/** A commit's author and when, as IntelliJ's details give them, after its short hash. */
const signature = (commit: LogCommit) =>
  `${commit.hash.slice(0, 8)} ${commit.author} <${commit.email}> on ${new Date(
    commit.time,
  ).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;

/**
 * How a commit's files show, kept in the browser's storage:
 * - grouped by directory, as IntelliJ's changes trees are to start with (ChangesTree's
 *   DEFAULT_GROUPING_KEYS), kept apart from the Commit window's, as IntelliJ keeps them;
 * - only those the Log's Paths filter holds, or all (IntelliJ's Show Only Affected Changes, off to
 *   start with: VcsLogUiPropertiesImpl).
 */
const FILES_KEY = 'cerebro.log.files';

export function readFilesSettings(): {
  byDirectory: boolean;
  onlyAffected: boolean;
  toParents: boolean;
} {
  try {
    const stored = JSON.parse(localStorage.getItem(FILES_KEY) ?? '{}') as {
      byDirectory?: unknown;
      onlyAffected?: unknown;
      toParents?: unknown;
    };
    return {
      byDirectory: stored.byDirectory !== false,
      onlyAffected: stored.onlyAffected === true,
      toParents: stored.toParents === true,
    };
  } catch {
    return { byDirectory: true, onlyAffected: false, toParents: false };
  }
}

const filesSettings = readFilesSettings();
const filesByDirectory = signal(filesSettings.byDirectory);
const onlyAffected = signal(filesSettings.onlyAffected);
/** IntelliJ's Show Changes to Parents: a merge's changes against each parent too, under its own. */
const toParents = signal(filesSettings.toParents);

function saveFilesSettings() {
  try {
    localStorage.setItem(
      FILES_KEY,
      JSON.stringify({
        byDirectory: filesByDirectory.peek(),
        onlyAffected: onlyAffected.peek(),
        toParents: toParents.peek(),
      }),
    );
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
}

/**
 * Whether a change touches one of `paths` (the Paths filter's: a folder's ends with "/"), before
 * or after a rename, as IntelliJ's (FileHistoryUtil.affectsFile and affectsDirectory).
 */
const affects = (change: Change, paths: readonly string[]) =>
  [change.path, change.from].some(
    (path) =>
      path !== undefined && paths.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p)),
  );

/** A file's right-click menu among a commit's files. */
const FILES_MENU = 'log/files';

/** The files' Group By menu, from the button over them. */
const FILES_GROUP_BY = 'log/files/groupBy';
/** View Options' menu (IntelliJ's `Vcs.Log.PresentationSettings`), from its toolbar button. */
/** The Log's View Options; its Columns and Highlight are a file's history's too. */
export const VIEW_MENU = 'log/viewOptions';
/** Graph Options' menu, from its button after the filters. */
const GRAPH_MENU = 'log/graphOptions';

/**
 * Makes each file as `revision` (a commit's hash, or a branch or a tag in full: `refs/heads/main`)
 * has it at `source` (where it was, if renamed since), or deletes it where the commit hasn't it, as
 * IntelliJ's Get (`GetVersionAction`): asked first, once, where any has a change here, untracked or
 * not saved yet too, then the edits saved; then read again. One that can't be got stops the rest.
 */
export async function getRevision(
  host: Host,
  worktree: string,
  revision: string,
  files: readonly { path: string; source?: string }[],
): Promise<void> {
  const paths = files.map((file) => file.path);
  if (!(await replacing(host, worktree, paths, 'Get Revision'))) return;
  await saveBeforeGit();
  try {
    for (const { path, source = path } of files) {
      await host.request('git.getVersion', {
        path: worktree,
        ...(revision.startsWith('refs/') ? { ref: revision } : { hash: revision }),
        file: path,
        ...(source === path ? {} : { source }),
      });
    }
  } catch (error) {
    // IntelliJ's words.
    showError('Get Revision Content', `Cannot load revision: ${(error as Error).message}`);
  }
  await refreshAll(worktree);
}

/**
 * Files at a commit, as the commands for them act on them: those selected in a commit's files, or a
 * file history's file at its selected revision.
 */
export interface FileTarget {
  /** The file selected, if any and it can be opened. */
  selected: () => Change | undefined;
  /** Opens the first of `compared`'s diff, with one: through them, if several rows are selected. */
  showDiff: () => void;
  /**
   * What the selected file, or `compared`, differ between: the commit's, or under "Changes to …" a
   * merge's parent and it. Without `to`, the working tree. Asked only while a file is selected.
   */
  range: () => Range;
  worktree: string;
  /** Opens a tab: a file, or a diff, through the files of `chain`. */
  open: (tab: Tab, chain?: readonly string[]) => void;
  /**
   * The files the selected rows stand for, a folder's with it, each once, in the order they show,
   * as IntelliJ's changes browser's selected changes; none if they can't be opened.
   */
  chosen: () => Change[];
  /**
   * What a diff shows: the file selected, or with several rows, those chosen that differ between the
   * same two as the first, as a diff window shows one range.
   */
  compared: () => Change[];
  /** Makes those chosen as the commit left them: Get from Revision. */
  get: () => Promise<void>;
  /** Create Patch… of what the commit changed in those of `compared`. */
  createPatch: () => Promise<void>;
}

/** A commit's files' list, as its commands act on it. */
interface FilesTarget extends FileTarget {
  /** Applies to the files what the commit changed in the chosen ones, or undoes it (`reverse`). */
  apply: (reverse: boolean) => Promise<void>;
  /** Whether it lists a file, chosen or not, and they can be opened. */
  any: () => boolean;
  /** Its rows, which Expand and Collapse All open and close. */
  tree: TreeModel<ChangeNode>;
  /** The Log's Paths filter's paths, which Show Only Affected Changes keeps to; none, if none. */
  affected: () => readonly string[] | undefined;
}

/** The list of a commit's files that has the keyboard, if one has. */
const focusedFiles = signal<FilesTarget | undefined>(undefined);

/** The file a command acts on: the one it came from, else the list with the keyboard's. */
const filesOf = (context: unknown): FileTarget | undefined =>
  (context as { files?: FileTarget } | undefined)?.files ?? focusedFiles.get();

/** The list a command for a commit's files acts on: as `filesOf`, but only a list. */
const listOf = (context: unknown): FilesTarget | undefined => {
  const files = filesOf(context);
  return files && 'tree' in files ? (files as FilesTarget) : undefined;
};

/** Whether files are chosen in a commit's files, not the working tree's. */
const chosenAtCommit = (context: unknown) => {
  const files = filesOf(context);
  return files !== undefined && files.chosen().length > 0 && files.range().to !== undefined;
};

/** The files a diff shows, for a command. */
const toCompare = (context: unknown): Change[] => filesOf(context)?.compared() ?? [];

/**
 * Whether the files are as a commit left them: not the working tree's, nor those of commits that
 * don't follow one another, which are of no one commit.
 */
const ofCommit = (context: unknown) => {
  const to = filesOf(context)?.range().to;
  return to !== undefined && !isTree(to);
};

/** Whether a file is selected in a commit's files. */
const atCommit = (context: unknown) =>
  filesOf(context)?.selected() !== undefined && ofCommit(context);

/** A row of a commit's files: a file's change, or a folder of them. */
/** A file or folder under "Changes to …" has `parent`, the merge's parent its change is against. */
type ChangeNode =
  | { kind: 'file'; change: Change; parent?: string }
  | {
      kind: 'folder';
      path: string;
      name: string;
      count: number;
      children: ChangeNode[];
      parent?: string;
    }
  /** IntelliJ's "Changes to …": a merge's changes against one of its parents. */
  | { kind: 'parent'; hash: string; text: string; children: ChangeNode[] }
  /** IntelliJ's row where a merge has no changes of its own, over its parents'. */
  | { kind: 'note'; text: string };

/** A row's key: a file's is its path, which selects it from outside; under a parent, after it. */
function fileNodeKey(node: ChangeNode): string {
  const under = (parent: string | undefined) => (parent === undefined ? '' : `${parent}:`);
  switch (node.kind) {
    case 'file':
      return `${under(node.parent)}${node.change.path}`;
    case 'folder':
      return `folder:${under(node.parent)}${node.path}`;
    case 'parent':
      return `parent:${node.hash}`;
    case 'note':
      return 'note';
  }
}

/**
 * The files as rows: by directory, all folders open, as IntelliJ's; else as git lists them. Under
 * "Changes to …", `parent` is the merge's parent they're against.
 */
function fileNodes(
  changes: readonly Change[],
  opened: (key: string) => void,
  parent?: string,
): ChangeNode[] {
  const under = parent === undefined ? {} : { parent };
  const file = (change: Change): ChangeNode => ({ kind: 'file', change, ...under });
  if (!filesByDirectory.get()) return changes.map(file);
  return directoryTree<Change, ChangeNode>(changes, (change) => change.path, {
    file,
    folder: (folder) => {
      const node: ChangeNode = { kind: 'folder', ...folder, ...under };
      opened(fileNodeKey(node));
      return node;
    },
  });
}

/** A merge's parents, each with its subject where it's known; none for another commit. */
export const mergeParents = (
  commit: LogCommit,
  find: (hash: string) => LogCommit | undefined,
): MergeParent[] | undefined =>
  commit.parents.length > 1
    ? commit.parents.map((hash) => ({ hash, subject: find(hash)?.subject }))
    : undefined;

/** A merge's parent, as its files name it ("Changes to …"). */
interface MergeParent {
  hash: string;
  subject?: string | undefined;
}

/**
 * The files changed between two commits, as a tree: the Log's selected commit's, and the Push
 * dialog's. With `open`, Enter or a double click opens a file's diff, and F4 the file itself, as
 * IntelliJ's Jump to Source; with `openDiff` alone, only the diff.
 */
export function CommitFiles(props: {
  services: MenuServices;
  host: Host;
  worktree: string;
  /** Without `to`: from a commit to the working tree. */
  range: Range;
  /** What the tree is, for a screen reader. */
  label: string;
  /** What shows when nothing differs; nothing, if not given. */
  empty?: string;
  /**
   * A merge's parents: its files are only those it changes against all of them, as IntelliJ lists
   * a merge's ("No merged conflicts" when there are none); under Show Changes to Parents, its
   * changes against each parent too.
   */
  parents?: readonly MergeParent[] | undefined;
  open?: (tab: Tab, chain?: readonly string[]) => void;
  /**
   * In place of `open`, where only a diff can be opened: in a window of its own over a dialog, which
   * an editor's tab, or the Log, would be behind.
   */
  openDiff?: (tab: Tab, chain?: readonly string[]) => void;
  /** The file to select once they're read. */
  selected?: string | undefined;
  /** Given, as it shows, what reads the selected file's change (reactively). */
  selection?: (selected: () => Change | undefined) => void;
  /** A file's context menu: the file is selected first. */
  onContextMenu?: (event: MouseEvent, change: Change) => void;
  /** The Log's Paths filter's paths, read reactively: Show Only Affected Changes keeps to them. */
  affected?: () => readonly string[] | undefined;
  /** The only files listed, those these paths touch: a comparison made under that option. */
  paths?: readonly string[] | undefined;
  /** The commit's message, a patch's header. */
  message?: string;
}) {
  const { range, open, onContextMenu: menu } = props;
  // One or the other is given.
  const openDiff = (props.openDiff ?? open) as NonNullable<typeof open>;
  /** All it changes, as read. */
  const read = signal<readonly Change[]>([]);
  const affected = () => props.affected?.();
  /** Those shown: under Show Only Affected Changes, those the Paths filter's paths touch. */
  const changes = computed(() => {
    const paths = affected();
    const only = props.paths;
    const all = only ? read.get().filter((change) => affects(change, only)) : read.get();
    return onlyAffected.get() && paths ? all.filter((change) => affects(change, paths)) : all;
  });
  const parents = props.parents ?? [];
  /** The merge's parents but the first, whose changes it's compared with too. */
  const merged = parents.slice(1).map((parent) => parent.hash);
  const showingParents = computed(() => toParents.get() && parents.length > 0);
  /** Under Show Changes to Parents, what it changes against each parent, as read. */
  const byParent = signal<readonly { parent: MergeParent; changes: readonly Change[] }[]>([]);
  let nodes: ChangeNode[] = [];
  /** The file rows, by key, as they were last made. */
  let fileByKey = new Map<string, Extract<ChangeNode, { kind: 'file' }>>();
  const files = new TreeModel<ChangeNode>({
    // Only the root, folders and parents have any.
    children: (node) =>
      node?.kind === 'folder' || node?.kind === 'parent' ? node.children : nodes,
    key: fileNodeKey,
    isLeaf: (node) => node.kind === 'file' || node.kind === 'note',
  });
  /** The selected file's row. */
  const selectedFile = () => {
    const key = files.selected;
    return key === undefined ? undefined : fileByKey.get(key);
  };
  /** What a file's change is between: under "Changes to …", that parent and the merge. */
  const rangeFor = (node: Extract<ChangeNode, { kind: 'file' }> | undefined): Range =>
    node?.parent === undefined ? range : { ...range, from: node.parent };
  const failed = signal<string | undefined>(undefined);
  /** The rows' last loading. */
  let loading: Promise<void> = Promise.resolve();
  const showDiff = (node: Extract<ChangeNode, { kind: 'file' }>) => {
    // Through the files beside it, as IntelliJ's.
    const beside = [...fileByKey.values()].filter((other) => other.parent === node.parent);
    openDiff(
      diffTab(node.change.path, rangeFor(node)),
      beside.map((other) => other.change.path),
    );
  };
  /** The file rows the selected rows stand for, each once, in the order they show. */
  const chosenFiles = (): Extract<ChangeNode, { kind: 'file' }>[] => {
    // Read again as the rows change.
    changes.get();
    byParent.get();
    const under = (node: ChangeNode): Extract<ChangeNode, { kind: 'file' }>[] =>
      node.kind === 'file' ? [node] : node.kind === 'note' ? [] : node.children.flatMap(under);
    const all = files.selectedNodes.flatMap(under);
    return all.filter((node, at) => all.findIndex((other) => other === node) === at);
  };
  /** Those that differ between the same two as the first: under one parent of a merge, or none. */
  const comparedFiles = () => {
    const all = chosenFiles();
    return all.filter((node) => node.parent === all[0]?.parent);
  };
  const several = () => files.selection.size > 1;
  const target: FilesTarget = {
    selected: () => {
      // Read again as the rows change.
      changes.get();
      byParent.get();
      return open ? selectedFile()?.change : undefined;
    },
    showDiff: () => {
      if (!several()) {
        showDiff(selectedFile() as Extract<ChangeNode, { kind: 'file' }>);
        return;
      }
      const paths = target.compared().map((change) => change.path);
      openDiff(diffTab(paths[0] as string, target.range()), paths);
    },
    range: () => rangeFor(several() ? comparedFiles()[0] : selectedFile()),
    worktree: props.worktree,
    open: (tab, chain) => open?.(tab, chain),
    chosen: () => (open ? chosenFiles().map((node) => node.change) : []),
    any: () =>
      open !== undefined &&
      (changes.get().length > 0 || byParent.get().some((one) => one.changes.length > 0)),
    compared: () => {
      if (several()) return comparedFiles().map((node) => node.change);
      // Read again as the rows change.
      changes.get();
      byParent.get();
      const change = selectedFile()?.change;
      return change ? [change] : [];
    },
    apply: async (reverse) => {
      const chosen = chosenFiles();
      // As IntelliJ's, which saves all documents first.
      await saveBeforeGit();
      try {
        // Those against each parent of a merge together, as each is one patch.
        for (const from of new Set(chosen.map((node) => rangeFor(node).from))) {
          const applied = await applyFiles(props.host, props.worktree, {
            from: hashIn(from),
            to: hashIn(range.to as string),
            // A rename's both, applied as one.
            files: chosen
              .filter((node) => rangeFor(node).from === from)
              .flatMap(({ change }) =>
                change.from === undefined ? [change.path] : [change.from, change.path],
              ),
            reverse,
          });
          if (!applied) break;
        }
      } catch (error) {
        // IntelliJ's words (VcsBundle's, `choice` for each).
        const [title, verb] = reverse ? ['Revert', 'revert'] : ['Apply', 'apply'];
        showError(`${title} Changes`, `Failed to ${verb} changes: ${(error as Error).message}`);
      }
      await refreshAll(props.worktree);
    },
    get: () =>
      getRevision(
        props.host,
        props.worktree,
        hashIn(range.to as string),
        chosenFiles().map((node) => ({ path: node.change.path })),
      ),
    createPatch: () => {
      const paths = comparedFiles().flatMap((node) => patchPaths(node.change));
      return createPatch({
        host: props.host,
        worktree: props.worktree,
        from: hashIn(rangeFor(comparedFiles()[0]).from),
        to: hashIn(range.to as string),
        files: paths,
        changed: paths,
        message: props.message,
      });
    },
    tree: files,
    affected,
  };
  onCleanup(() => {
    if (focusedFiles.peek() === target) focusedFiles.set(undefined);
  });
  // Again as they're read, or grouped otherwise.
  const grouping = effect(() => {
    const opened = (key: string) => {
      files.expanded.add(key);
    };
    const own = changes.get();
    nodes = fileNodes(own, opened);
    if (showingParents.get()) {
      const paths = affected();
      const groups = byParent.get().flatMap(({ parent, changes: all }): ChangeNode[] => {
        const shown =
          onlyAffected.get() && paths ? all.filter((change) => affects(change, paths)) : all;
        if (shown.length === 0) return [];
        const subject = parent.subject === undefined ? '' : ` ${shortenText(parent.subject, 50)}`;
        const node: ChangeNode = {
          kind: 'parent',
          hash: parent.hash,
          text: `Changes to ${parent.hash.slice(0, 8)}${subject}`,
          children: fileNodes(shown, opened, parent.hash),
        };
        opened(fileNodeKey(node));
        return [node];
      });
      nodes = [
        ...(own.length === 0 ? [{ kind: 'note', text: 'No merged conflicts' } as const] : []),
        ...nodes,
        ...groups,
      ];
    }
    fileByKey = new Map();
    const index = (node: ChangeNode) => {
      if (node.kind === 'file') fileByKey.set(fileNodeKey(node), node);
      if (node.kind === 'folder' || node.kind === 'parent') node.children.forEach(index);
    };
    nodes.forEach(index);
    // The roots and every group and folder loaded, for what each holds now.
    loading = untracked(() => files.refresh());
    return undefined;
  });
  // Each parent's changes, read the first time they're shown.
  let parentsAsked = false;
  const readingParents = effect(() => {
    if (!showingParents.get() || parentsAsked) return undefined;
    parentsAsked = true;
    Promise.all(
      parents.map(
        (parent) =>
          props.host.request('git.changes', {
            path: props.worktree,
            from: parent.hash,
            to: range.to,
          }) as Promise<Change[]>,
      ),
    ).then(
      (lists) => {
        byParent.set(parents.map((parent, i) => ({ parent, changes: lists[i] as Change[] })));
      },
      (error: unknown) => {
        failed.set((error as Error).message);
      },
    );
    return undefined;
  });
  onCleanup(() => {
    grouping.dispose();
    readingParents.dispose();
  });
  props.selection?.(() => {
    changes.get();
    return selectedFile()?.change;
  });
  /** Some were read, and Show Only Affected Changes hides them all. */
  const allHidden = computed(() => changes.get().length === 0 && read.get().length > 0);
  /** Read, and none differ. */
  const none = signal(false);
  const empty = merged.length > 0 ? 'No merged conflicts' : props.empty;
  void props.host
    .request('git.changes', {
      path: props.worktree,
      ...range,
      ...(merged.length > 0 ? { merged } : {}),
    })
    .then(
      (listed) => {
        read.set(listed as Change[]);
        none.set((listed as Change[]).length === 0);
        void loading.then(() => {
          files.select(props.selected);
        });
      },
      (error: unknown) => {
        failed.set((error as Error).message);
      },
    );
  return () => {
    const error = failed.get();
    if (error === undefined && none.get() && empty !== undefined && !showingParents.get()) {
      return <p class="playground-project__empty">{empty}</p>;
    }
    return error === undefined ? (
      <div
        class="playground-log__files"
        on:focusin={() => {
          focusedFiles.set(target);
        }}
        on:focusout={(event) => {
          const to = event.relatedTarget as Node | null;
          if (!(event.currentTarget as HTMLElement).contains(to)) focusedFiles.set(undefined);
        }}
        on:keydown={(event) => {
          // A dialog keeps its keys from the app's shortcuts, those for what's behind it: Show Diff's
          // is for this list, as its button says.
          const { keymap, commands } = props.services;
          const chord = chordFromEvent(event);
          if (
            chord !== undefined &&
            keymap?.commandsFor(chord).includes('log.files.showDiff') &&
            (event.currentTarget as HTMLElement).closest('[aria-modal="true"]')
          ) {
            event.preventDefault();
            commands.execute('log.files.showDiff', { files: target });
          }
        }}
      >
        <div class="playground-log__files-toolbar" role="toolbar" aria-label="Changes">
          <ToolbarButton
            commands={props.services.commands}
            command="log.files.showDiff"
            icon={icon('diff')}
            shortcut={shortcutOf(props.services, 'log.files.showDiff')}
            context={() => ({ files: target })}
          />
          <ToolbarButton
            commands={props.services.commands}
            command="log.files.showAllDiffs"
            icon={icon('allDiffs')}
            context={() => ({ files: target })}
          />
          <ToolbarButton
            commands={props.services.commands}
            command="log.files.revert"
            icon={icon('rollback')}
            context={() => ({ files: target })}
          />
          <ToolbarButton
            commands={props.services.commands}
            command="log.files.showHistory"
            icon={icon('history')}
            context={() => ({ files: target })}
          />
          {/* While the Log has a Paths filter, as IntelliJ's (HAS_AFFECTED_FILES). */}
          {() =>
            affected() ? (
              <ToolbarButton
                commands={props.services.commands}
                command="log.files.showOnlyAffected"
                icon={icon('folder')}
                context={() => ({ files: target })}
              />
            ) : null
          }
          <button
            type="button"
            class="cerebro-toolbar-button"
            aria-label="Group By"
            data-menu={FILES_GROUP_BY}
            ref={tooltip({ text: () => 'Group By' })}
            on:click={(event) => {
              const anchor = event.currentTarget as HTMLElement;
              openMenu(
                props.services,
                FILES_GROUP_BY,
                { anchor, placement: 'below' },
                { owner: anchor, context: { files: target } },
              );
            }}
          >
            {icon('groupBy')}
          </button>
          {/* At its end, as IntelliJ's TreeActionsToolbarPanel puts them. */}
          <div class="playground-log__files-tree-actions">
            {(['log.files.expandAll', 'log.files.collapseAll'] as const).map((command) => (
              <ToolbarButton
                commands={props.services.commands}
                command={command}
                icon={icon(command === 'log.files.expandAll' ? 'expandAll' : 'collapseAll')}
                context={() => ({ files: target })}
              />
            ))}
          </div>
        </div>
        {() =>
          allHidden.get() ? (
            // IntelliJ's words (VcsLogChangesTreeComponents), and its link that shows them all.
            <p class="playground-project__empty">
              No changes that affect selected paths.{' '}
              <button
                type="button"
                class="playground-link"
                on:click={() => {
                  props.services.commands.execute('log.files.showOnlyAffected', { files: target });
                }}
              >
                Show changes for all paths
              </button>
            </p>
          ) : (
            <TreeView
              model={files}
              label={props.label}
              row={(node) => {
                if (node.kind === 'folder') return folderContent(node.name, node.count);
                if (node.kind === 'file') {
                  return changeContent(node.change, !filesByDirectory.peek());
                }
                return <span>{node.text}</span>;
              }}
              {...(menu || open
                ? {
                    // A file's: the one given, else IntelliJ's for a commit's; a folder has none.
                    onContextMenu: (event: MouseEvent, node: ChangeNode) => {
                      if (node.kind !== 'file') return;
                      if (menu) menu(event, node.change);
                      else openContextMenu(props.services, FILES_MENU, event, { files: target });
                    },
                  }
                : {})}
              onOpen={(node) => {
                // A folder or a parent opens and closes instead; a note does nothing.
                if (node.kind === 'file') showDiff(node);
              }}
            />
          )
        }
      </div>
    ) : (
      <p class="playground-project__empty">{error}</p>
    );
  };
}

/** The most commits whose details show at once, as IntelliJ's (from memory, a claim). */
const DETAILS_AT_MOST = 50;

/**
 * Each commit's message, then its hash, author and date: under their files, in the Log and in Push.
 */
export function CommitDetails(props: { commits: readonly LogCommit[] }): Node {
  const { commits } = props;
  const more = commits.length - DETAILS_AT_MOST;
  return (
    <div class="playground-log__details cerebro-selectable">
      {commits.slice(0, DETAILS_AT_MOST).map((commit) => (
        <div class="playground-log__details-commit">
          <p class="playground-log__details-subject">{commit.subject}</p>
          {commit.body === '' ? null : <p class="playground-log__details-body">{commit.body}</p>}
          <p class="playground-log__details-signature">{signature(commit)}</p>
        </div>
      ))}
      {more > 0 ? (
        <p class="playground-log__details-signature">{`${String(more)} more ${more === 1 ? 'commit' : 'commits'}`}</p>
      ) : null}
    </div>
  );
}

/**
 * The files several commits changed together, given newest first, as IntelliJ's Log shows those
 * selected: each from before the first that changed it to after the last. Of commits that don't
 * follow one another, the host makes the two sides (`git.zippedRange`), as it does for their patch.
 */
export function SeveralCommitsFiles(
  props: Omit<Parameters<typeof CommitFiles>[0], 'range' | 'message'> & {
    commits: readonly LogCommit[];
  },
) {
  const { commits, ...rest } = props;
  const range = signal(lineRange(commits));
  const failed = signal<string | undefined>(undefined);
  if (!range.peek()) {
    props.host
      .request('git.zippedRange', {
        path: props.worktree,
        hashes: commits.map((commit) => commit.hash).reverse(),
      })
      .then(
        (zipped) => {
          const { from, to } = zipped as { from: string; to: string };
          range.set({ from: treeRevision(from), to: treeRevision(to) });
        },
        (error: unknown) => {
          failed.set((error as Error).message);
        },
      );
  }
  // Their patch's message: Create Patch…'s, of the commits.
  const message = commits.map((commit) => commit.subject).join('\n');
  return () => {
    const between = range.get();
    if (between) return <CommitFiles {...rest} range={between} message={message} />;
    return <p class="playground-project__empty">{failed.get() ?? ''}</p>;
  };
}

/** The selected commit's changed files, or the selected ones', then their details. */
export function CommitPane(props: {
  services: MenuServices;
  log: Log;
  host: Host;
  worktree: string;
  open: (tab: Tab, chain?: readonly string[]) => void;
}) {
  const { log } = props;
  // The selected commits' hashes while the Log has them: none once they're gone, read again (after
  // Undo Commit, say), and the same as more are loaded, so their files aren't made again.
  const shown = computed(() => {
    const { model } = log;
    const hashes =
      model.selection.size > 1
        ? model.selectedNodes.map((commit) => commit.hash)
        : [model.selected];
    const there = new Set(log.commits.get().map((commit) => commit.hash));
    return hashes.filter((hash) => hash !== undefined && there.has(hash)).join(' ');
  });
  return () => {
    const hashes = shown.get().split(' ');
    const commits = hashes.flatMap((one) => log.commit(one) ?? []);
    const [commit] = commits;
    if (!commit) return <p class="playground-project__empty">No commits selected</p>;
    if (commits.length > 1) {
      return [
        <SeveralCommitsFiles
          services={props.services}
          host={props.host}
          worktree={props.worktree}
          commits={commits}
          label={`Changes in ${String(commits.length)} commits`}
          empty="No changes"
          open={props.open}
          affected={() => log.affected()}
        />,
        <CommitDetails commits={commits} />,
      ];
    }
    const { hash } = commit;
    return [
      <CommitFiles
        services={props.services}
        host={props.host}
        worktree={props.worktree}
        range={rangeOf(commit)}
        parents={mergeParents(commit, (parent) => log.commit(parent))}
        label={`${commit.subject} changes`}
        open={props.open}
        selected={log.file.peek()?.hash === hash ? log.file.peek()?.path : undefined}
        affected={() => log.affected()}
        message={messageOf(commit)}
      />,
      <CommitDetails commits={[commit]} />,
    ];
  };
}

/**
 * IntelliJ's presentation settings, View Options (`Vcs.Log.PresentationSettings`): the Log's, or a
 * file's history's.
 */
export function ViewOptions(props: {
  services: MenuServices;
  menu: string;
  context: () => object;
}): Node {
  return (
    <button
      type="button"
      class="cerebro-toolbar-button"
      aria-label="View Options"
      data-menu={props.menu}
      ref={tooltip({ text: () => 'View Options' })}
      on:click={(event) => {
        const anchor = event.currentTarget as HTMLElement;
        openMenu(
          props.services,
          props.menu,
          { anchor, placement: 'below' },
          { owner: anchor, context: props.context() },
        );
      }}
    >
      {icon('groupBy')}
    </button>
  );
}

/** How wide the commit's pane and the branches are to start with, in pixels (claims). */
export const PANE_WIDTH = 400;
const BRANCHES_WIDTH = 200;

/** The Log shown, for its commands. */
const shown = signal<{ log: Log; branches: Branches } | undefined>(undefined);

/** Where the toolbar's commands come from. */
const FROM_LOG = { source: 'log' };

/** What the commit menu acts on, for a commit of `log`; `refresh` reads it again after a change. */
export function commitContext(
  log: Log,
  commit: LogCommit,
  refresh: () => Promise<void>,
): LogCommitContext {
  const head = log.commits
    .peek()
    .find((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')));
  const paths = untracked(() => log.affected());
  return {
    commit,
    // Right-clicked, a commit's selected first (`ui-tree`): it's always among them.
    commits: log.model.selectedNodes,
    worktree: log.worktree,
    host: log.host,
    ...(head ? { head: head.hash } : {}),
    ...(onlyAffected.peek() && paths ? { affected: paths } : {}),
    refresh,
    select: (hash) => log.select(hash),
  };
}

/** What the branches pane's toolbar acts on. */
function branchesContext(log: Log, branches: Branches): BranchesContext {
  const current = branches.branches.peek().find((branch) => branch.current);
  return {
    source: 'log',
    selection: branches.selection(),
    refresh: () => refresh(log, branches),
    ...(current ? { current: branchName(current.ref) } : {}),
  };
}

/**
 * What the branches pane's actions act on: their toolbar's context, or, from the keys, the pane's
 * selection while it has the keyboard.
 */
export function paneContext(context: unknown): BranchesContext | undefined {
  if (
    (context as Partial<BranchesContext> | undefined)?.source === 'log' &&
    'selection' in (context as object)
  )
    return context as BranchesContext;
  const at = shown.get();
  if (!at || !document.activeElement?.closest('.playground-branches')) return undefined;
  const pane = branchesContext(at.log, at.branches);
  // The search field hides the selection from the actions, as IntelliJ's (BranchesTreeSearchField).
  return document.activeElement.closest('.playground-branches__search')
    ? { ...pane, selection: undefined }
    : pane;
}

export type OneSelected = Exclude<NonNullable<BranchesSelection>, { kind: 'several' }>;

/** The one selected in the branches pane, HEAD or a branch, for the actions that take one alone. */
export function oneSelected(context: unknown): OneSelected | undefined {
  const selection = paneContext(context)?.selection;
  return selection?.kind === 'several' ? undefined : selection;
}

/** The Log's selected commit, as its commit menu has it: what its toolbar's Cherry-Pick picks. */
export function selectedCommit(): LogCommitContext | undefined {
  const at = shown.get();
  if (!at) return undefined;
  const hash = at.log.model.selected;
  const commit = hash === undefined ? undefined : at.log.commit(hash);
  return commit && commitContext(at.log, commit, () => refresh(at.log, at.branches));
}

/**
 * What a commit's action acts on: the commit right-clicked (the menu's context), or with the keys,
 * the one selected while the commits have the keyboard.
 */
export function commitAt(context: unknown): LogCommitContext | undefined {
  if ((context as Partial<LogCommitContext> | undefined)?.commit)
    return context as LogCommitContext;
  return document.activeElement?.closest('.playground-log__list') == null
    ? undefined
    : selectedCommit();
}

/** From the Log's toolbar, or a shortcut while it has the keyboard. */
const here = (context: unknown) =>
  (context as { source?: string } | undefined)?.source === 'log' ||
  document.activeElement?.closest('.playground-log') != null;

/** Reads the Log and its branches again; done once the Log's first page is read. */
function refresh(log: Log, branches: Branches): Promise<void> {
  log.forgetAuthors();
  void branches.reload();
  return log.reload();
}

/**
 * A commit to show in the Log, and a file to select among its changes: IntelliJ's
 * `jumpToRevisionAsync`, from a click on an annotation. The Log takes it when it shows.
 */
const wanted = signal<{ hash: string; path: string } | undefined>(undefined);

/** What the Log's commit menu acts on: the commit right-clicked, and its worktree's Log. */
export interface LogCommitContext {
  commit: LogCommit;
  /**
   * Every commit selected, in the Log's order, `commit` among them: an action for one is off with
   * several (`oneCommit`).
   */
  commits: readonly LogCommit[];
  worktree: string;
  host: Host;
  /** The commit HEAD is at, among those loaded; undefined if it isn't. */
  head?: string;
  /** Reads the Log again, as Refresh: after an action changed what it shows (a tag made). */
  refresh: () => Promise<void>;
  /** Selects a commit in the Log, as IntelliJ focuses one an action made; whether it's there. */
  select: (hash: string) => Promise<boolean>;
  /**
   * The Paths filter's paths while Show Only Affected Changes is on (IntelliJ's
   * `VcsLogUtil.getAffectedPaths`): Compare with Local keeps to them.
   */
  affected?: readonly string[];
}

/**
 * Whether an action for one commit has it: off with several selected, as IntelliJ's
 * `VcsLogSingleCommitAction` and `GitSingleCommitEditingAction` are.
 */
export function oneCommit(at: LogCommitContext | undefined): at is LogCommitContext {
  return at?.commits.length === 1;
}

/** Shows a commit in the Log (the Git tool window shown by the caller), its file selected. */
export function showInLog(hash: string, path: string): void {
  gitTab.set(undefined);
  wanted.set({ hash, path });
}

/**
 * IntelliJ's Go To Hash/Branch/Tag (`GoToHashOrRefAction`, `GoToHashOrRefPopup`): a hash, or a
 * branch's or tag's name, typed, the branches and tags that hold it suggested; the commit selected,
 * the filters cleared if they hide it (as a commit shown from an annotation); "x not found" if git
 * knows of none. IntelliJ's is a popup; here a dialog (Claude's, open to change), its label without
 * the ellipsis as IntelliJ's.
 */
async function goToRef(log: Log, branches: Branches): Promise<void> {
  const tags = (await log.host
    .request('git.tags', { path: log.worktree })
    .catch((error: unknown) => {
      console.error('Reading the tags failed', error);
      return [];
    })) as string[];
  const names = [...branches.branches.peek().map((b) => branchName(b.ref)), ...tags];
  const typed = signal('');
  const reference = await openDialog<string>({
    title: 'Go To Hash/Branch/Tag',
    width: 420,
    ok: {
      label: 'OK',
      enabled: () => typed.get().trim() !== '',
      accept: () => typed.peek().trim(),
    },
    content: () => (
      <label class="cerebro-dialog-field">
        <span class="cerebro-dialog-field__label">Enter hash or branch/tag name:</span>
        {branchField(typed, () => names, { label: 'Hash or name', placeholder: () => '' })}
      </label>
    ),
  }).result;
  if (reference === undefined) return;
  await navigate(log, reference);
}

/** Selects the commit `revision` names in the Log; says so if it isn't there, by `name`. */
async function navigate(log: Log, revision: string, name = revision): Promise<void> {
  const hash = (await log.host.request('git.resolveRevision', {
    path: log.worktree,
    revision,
  })) as string | null;
  if (hash === null || !(await log.select(hash))) {
    notifications.notify({ title: `${name} not found`, type: 'warning' });
  }
}

/** HEAD before and after an update or a merge: the host's. */
export interface HashRange {
  start: string;
  end: string;
}

/** What the Log is asked to show (View Commits' range, Show History's file), taken as it shows. */
const wantedView = signal<((log: Log) => Promise<void>) | undefined>(undefined);

/** Shows the Git tool window: given by `setupLog`. */
let showLog: () => void;

/**
 * View Commits, after an update, a pull or a merge: the Git tool window shown, its Log's commits
 * those between (IntelliJ's `GitUpdateInfoAsLog`).
 */
export function viewCommits(range: HashRange): void {
  wantedView.set((log) => log.showRange(range));
  showLog();
}

/** A file's history, in a tab of the Git tool window, as IntelliJ's (`FileHistoryUi`). */
export interface FileHistory {
  /** Its tab's. */
  id: string;
  worktree: string;
  /** The file, from the repository's top. */
  path: string;
  /** The commit it's the history up to, as History Up to Here's; HEAD, if none. */
  revision?: string;
  /** A commit to select once it's read, as Show in File History's; taken as it's selected. */
  readonly wanted: Signal<string | undefined>;
}

/** The file histories open, in their tabs' order: every worktree's. */
export const histories = signal<readonly FileHistory[]>([]);

/** The Git tool window's tab shown: a file history's id, or the Log's (undefined). */
export const gitTab = signal<string | undefined>(undefined);

let historiesMade = 0;

/**
 * A history's tab's title, as IntelliJ's (`FileHistoryTabsManager`, its group "History"): the
 * file's name, and the revision's short hash where it's up to one.
 */
export function historyTitle(history: FileHistory): string {
  const name = history.path.slice(history.path.lastIndexOf('/') + 1);
  const at = history.revision === undefined ? '' : ` (${history.revision.slice(0, 8)})`;
  return `History: ${name}${at}`;
}

/** Closes a history's tab: the Log shows, if it was shown. */
export function closeHistory(id: string): void {
  histories.set(histories.peek().filter((history) => history.id !== id));
  if (gitTab.peek() === id) gitTab.set(undefined);
}

/** The one file of the paths, if it's all they are: a folder's ends in "/". */
const fileAlone = (paths: readonly string[]): string | undefined =>
  paths.length === 1 && !paths[0]?.endsWith('/') ? paths[0] : undefined;

/**
 * Git → Current File → Show History: the Git tool window shown, and in it the commits of HEAD (or
 * `revision`) that change the file (its path from the repository's top), as IntelliJ's file history;
 * with `select`, that commit selected once they're read (Show in File History's). A file's are in
 * a tab of their own, the one already open for it and the revision if there is one
 * (`VcsLogSingleFileHistoryProvider`); a folder's (ending in "/"), or several paths', in the Log, as
 * IntelliJ shows them in its Log (`VcsLogDirectoryHistoryProvider`).
 */
export function showHistory(
  paths: string | readonly string[],
  revision?: string,
  select?: string,
): void {
  const all = typeof paths === 'string' ? [paths] : paths;
  const path = fileAlone(all);
  if (path === undefined) {
    gitTab.set(undefined);
    wantedView.set(async (log) => {
      await log.showHistory(all, revision);
      if (select !== undefined) await log.select(select);
    });
    showLog();
    return;
  }
  const worktree = (active() as { id: string }).id;
  const open = histories
    .peek()
    .find((h) => h.worktree === worktree && h.path === path && h.revision === revision);
  const history = open ?? {
    id: `history-${String(++historiesMade)}`,
    worktree,
    path,
    ...(revision === undefined ? {} : { revision }),
    wanted: signal<string | undefined>(undefined),
  };
  if (!open) histories.set([...histories.peek(), history]);
  if (select !== undefined) history.wanted.set(select);
  gitTab.set(history.id);
  showLog();
}

/** The Log's commands and shortcuts; `show` shows the Git tool window. */
export function setupLog(services: MenuServices, show: () => void): void {
  const { commands, keymap, menus } = services;
  showLog = show;
  // The Log's, or a file history's from its toolbar (IntelliJ's is the same action there).
  const refreshed = (c: unknown) =>
    (c as { history?: { log: Log; branches: Branches } } | undefined)?.history ??
    (here(c) ? shown.get() : undefined);
  commands.register({
    id: 'log.refresh',
    label: '&Refresh',
    icon: 'refresh',
    enabled: (c) => refreshed(c) !== undefined,
    run: (c) => {
      const { log, branches } = refreshed(c) as { log: Log; branches: Branches };
      void refresh(log, branches);
    },
  });
  keymap?.bindDefault(REFRESH_KEY[keymap.platform], 'log.refresh');
  // Graph Options, as IntelliJ's (VcsLogGraphOptionsChooserGroup): how the graph is sorted, or its
  // first parents alone (one of them at a time, First Parent off back to by date), and No Merges.
  const showing = () => shown.peek()?.log as Log;
  for (const [id, label, graph] of [
    ['log.graph.byDate', 'By Commit Date', 'date'],
    ['log.graph.topological', 'Topologically', 'topological'],
    ['log.graph.firstParent', 'First Parent', 'firstParent'],
  ] as const) {
    commands.register({
      id,
      label,
      enabled: (c) => here(c) && shown.get() !== undefined,
      checked: () => shown.get()?.log.graphOptions.get() === graph,
      run: () => {
        const log = showing();
        const on = log.graphOptions.peek() === graph;
        void log.layOut(graph === 'firstParent' && on ? 'date' : graph);
      },
    });
  }
  commands.register({
    id: 'log.graph.noMerges',
    label: 'No Merges',
    enabled: (c) => here(c) && shown.get() !== undefined,
    checked: () => shown.get()?.log.noMerges.get() === true,
    run: () => {
      const log = showing();
      void log.filterMerges(!log.noMerges.peek());
    },
  });
  menus.contribute({ menu: GRAPH_MENU, item: { heading: 'Sort' }, group: 'a' });
  for (const id of ['log.graph.byDate', 'log.graph.topological']) {
    menus.contribute({ menu: GRAPH_MENU, item: { command: id }, group: 'a' });
  }
  menus.contribute({ menu: GRAPH_MENU, item: { heading: 'Options' }, group: 'b' });
  for (const id of ['log.graph.firstParent', 'log.graph.noMerges']) {
    menus.contribute({ menu: GRAPH_MENU, item: { command: id }, group: 'b' });
  }
  // Its Branch Actions (`Vcs.Log.BranchActionsGroup`): Collapse and Expand Linear Branches, where
  // IntelliJ's graph can collapse them, while the Log has commits.
  for (const [id, label, on] of [
    ['log.graph.collapse', 'Collapse Linear Branches', true],
    ['log.graph.expand', 'Expand Linear Branches', false],
  ] as const) {
    commands.register({
      id,
      label,
      enabled: (c) => {
        const log = shown.get()?.log;
        return here(c) && log !== undefined && log.collapsible() && log.commits.get().length > 0;
      },
      run: () => void showing().collapse(on),
    });
  }
  menus.contribute({ menu: GRAPH_MENU, item: { heading: 'Branch Actions' }, group: 'c' });
  for (const id of ['log.graph.collapse', 'log.graph.expand']) {
    menus.contribute({ menu: GRAPH_MENU, item: { command: id }, group: 'c' });
  }
  // View Options, as IntelliJ's: its Show heading, with Long Edges (`Vcs.Log.ShowLongEdges`, off
  // while the Log is empty).
  commands.register({
    id: 'log.view.longEdges',
    label: 'Long Edges',
    enabled: (c) => here(c) && (shown.get()?.log.commits.get().length ?? 0) > 0,
    checked: () => shown.get()?.log.longEdges.get() === true,
    run: () => {
      const log = showing();
      log.showLongEdges(!log.longEdges.peek());
    },
  });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Show' }, group: 'a' });
  menus.contribute({ menu: VIEW_MENU, item: { command: 'log.view.longEdges' }, group: 'a' });
  // The rest, by WebStorm's words (its documentation, "Log tab").
  for (const [menu, group, options] of [
    [
      VIEW_MENU,
      'a',
      [
        ['compactRefs', 'Compact References View'],
        ['tagNames', 'Tag Names'],
        ['commitTime', 'Commit Timestamp'],
        ['refsLeft', 'References on the Left'],
      ],
    ],
    [
      `${VIEW_MENU}/columns`,
      'b',
      [
        ['author', 'Author'],
        ['date', 'Date'],
        ['hash', 'Hash'],
      ],
    ],
    [
      `${VIEW_MENU}/highlight`,
      'c',
      [
        ['myCommits', 'My Commits'],
        ['mergeCommits', 'Merge Commits'],
        ['currentBranch', 'Current Branch'],
        ['notPicked', 'Not Cherry-Picked Commits'],
      ],
    ],
  ] as const) {
    for (const [option, label] of options) {
      commands.register({
        id: `log.view.${option}`,
        label,
        // From a file's history too, whose rows are the Log's.
        enabled: (c) => here(c) || (c as { source?: string } | undefined)?.source === 'history',
        checked: () => logView(option),
        run: () => {
          setLogView(option, !logView(option));
        },
      });
      menus.contribute({ menu, item: { command: `log.view.${option}` }, group });
    }
  }
  for (const [submenu, label, group] of [
    [`${VIEW_MENU}/columns`, 'Columns', 'b'],
    [`${VIEW_MENU}/highlight`, 'Highlight', 'c'],
  ] as const) {
    menus.contribute({ menu: VIEW_MENU, item: { submenu, label }, group });
  }
  commands.register({
    id: 'log.focusTextFilter',
    label: 'Focus Text Filter',
    enabled: (c) => here(c) && shown.get() !== undefined,
    run: () => {
      // The text filter, or from it back to the commits, as IntelliJ's.
      const field = document.querySelector<HTMLElement>('.playground-log__search-field');
      const list = document.querySelector<HTMLElement>('.playground-log__list .cerebro-tree');
      (document.activeElement === field ? list : field)?.focus();
    },
  });
  // IntelliJ's, Ctrl+L in its default keymap: Cmd+L on macOS, which takes it with Ctrl as Cmd.
  keymap?.bindDefault('Mod+L', 'log.focusTextFilter');
  // Find's key, in the branches pane: from the tree to its search field, or back, as IntelliJ's
  // (BranchesDashboardTreeComponent). Before Go To Hash/Branch/Tag, which takes it in the rest of
  // the Log.
  commands.register({
    id: 'log.branches.focusSearch',
    label: 'Focus Branches Search',
    enabled: () => paneContext(undefined) !== undefined,
    run: () => {
      const pane = (document.activeElement as Element).closest('.playground-branches') as Element;
      const field = pane.querySelector('.playground-branches__search-field') as HTMLElement;
      const tree = pane.querySelector<HTMLElement>('.cerebro-tree');
      // With no tree, its error shown instead, the field keeps it.
      (document.activeElement === field ? tree : field)?.focus();
    },
  });
  keymap?.bindDefault('Mod+F', 'log.branches.focusSearch');
  commands.register({
    id: 'log.goToRef',
    label: 'Go To Hash/Branch/Tag',
    icon: 'search',
    enabled: (c) => here(c) && shown.get() !== undefined,
    run: () => {
      const { log, branches } = shown.peek() as NonNullable<ReturnType<typeof shown.peek>>;
      void goToRef(log, branches);
    },
  });
  // IntelliJ's takes Find's shortcut: Ctrl+F, Cmd+F on macOS.
  keymap?.bindDefault('Mod+F', 'log.goToRef');
  // The branches pane's toolbar's (IntelliJ's BranchesDashboardActions): the Log at the commit
  // HEAD or the branch selected is at, and the pane's groups opened or closed.
  commands.register<BranchesContext | undefined>({
    id: 'log.branches.navigate',
    label: 'Navigate Log to Selected Branch Head',
    icon: 'locate',
    enabled: (c) => oneSelected(c) !== undefined,
    run: (c) => {
      const { log } = shown.peek() as NonNullable<ReturnType<typeof shown.peek>>;
      const selection = oneSelected(c) as OneSelected;
      if (selection.kind === 'head') void navigate(log, 'HEAD');
      else void navigate(log, selection.ref, branchName(selection.ref));
    },
  });
  // Select In's key (Alt+F1, Option+F1 on macOS), while the pane has the keyboard, as IntelliJ's
  // (`use-shortcut-of="SelectIn"`): bound before Select In, which takes it elsewhere.
  keymap?.bindDefault('Alt+F1', 'log.branches.navigate');
  // Show My Branches, as IntelliJ's (ShowMyBranchesAction, a toggle, its icon Find's).
  commands.register({
    id: 'log.branches.showMy',
    label: 'Show My Branches',
    icon: 'search',
    enabled: () => shown.get() !== undefined,
    checked: () => shown.get()?.branches.onlyMy.get() === true,
    run: () => {
      const { branches } = shown.peek() as NonNullable<ReturnType<typeof shown.peek>>;
      void branches.showOnlyMy(!branches.onlyMy.peek());
    },
  });
  // A branch marked a favorite, or not, as IntelliJ's ToggleFavoriteAction: the pane sorts it again.
  commands.register<BranchesContext | undefined>({
    id: 'log.branches.toggleFavorite',
    label: 'Toggle Favorite',
    icon: 'favorite',
    enabled: (c) => c?.selection?.kind === 'branch' && shown.get() !== undefined,
    run: (c) => {
      const { branches } = shown.peek() as NonNullable<ReturnType<typeof shown.peek>>;
      const { ref } = (c as BranchesContext).selection as { ref: string };
      setFavorite(branches.repository, ref, !isFavorite(branches.repository, ref));
      void branches.model.refresh();
    },
  });
  // The pane hidden, as IntelliJ's (`Git.Log.Hide.Branches`): a stripe shows it again.
  commands.register({
    id: 'log.branches.hide',
    label: 'Hide Git Branches',
    icon: 'arrowCollapse',
    enabled: () => shown.get() !== undefined && branchesShown.get(),
    run: () => {
      showBranches(false);
    },
  });
  // The pane's settings, in its gear's menu as IntelliJ's (`Git.Log.Branches.Settings`): what a
  // single click does, one or neither; then how the branches are grouped.
  const SETTINGS_MENU = 'log/branchesSettings';
  menus.contribute({ menu: SETTINGS_MENU, item: { heading: 'On Single Click' }, group: 'a' });
  for (const [mode, label] of [
    ['filter', 'Update Branch Filter'],
    ['navigate', 'Navigate Log to Branch Head'],
  ] as const) {
    const id = `log.branches.onSelection.${mode}`;
    commands.register({
      id,
      label,
      checked: () => paneSettings.onSelection.get() === mode,
      run: () => {
        paneSettings.onSelection.set(paneSettings.onSelection.peek() === mode ? undefined : mode);
        savePaneSettings();
      },
    });
    menus.contribute({ menu: SETTINGS_MENU, item: { command: id }, group: 'a' });
  }
  commands.register({
    id: 'log.branches.groupByDirectory',
    label: 'Group by Directory',
    checked: () => paneSettings.byDirectory.get(),
    run: () => {
      paneSettings.byDirectory.set(!paneSettings.byDirectory.peek());
      savePaneSettings();
      void shown.peek()?.branches.model.refresh();
    },
  });
  menus.contribute({
    menu: SETTINGS_MENU,
    item: { command: 'log.branches.groupByDirectory' },
    group: 'b',
  });
  // A commit's files' Show Diff, as IntelliJ's changes browser's (its first action), on the file
  // selected in the list it came from or that has the keyboard.
  commands.register({
    id: 'log.files.showDiff',
    label: 'Show Diff',
    icon: 'diff',
    enabled: (context) => toCompare(context).length > 0,
    run: (context) => {
      const files = filesOf(context) as FileTarget;
      files.showDiff();
    },
  });
  keymap?.bindDefault('Mod+D', 'log.files.showDiff');
  // Every file's diff in one tab, whichever is selected; not from a dialog, which it would open
  // behind.
  commands.register({
    id: 'log.files.showAllDiffs',
    label: 'Show All Diffs',
    icon: 'allDiffs',
    enabled: (context) => listOf(context)?.any() === true,
    run: (context) => {
      const files = listOf(context) as FilesTarget;
      files.open(allDiffsTab(files.range()));
    },
  });
  // The file in the working tree against the commit's version of it, or the one before: IntelliJ's
  // Compare with Local and Compare Before with Local (Vcs.ShowDiffWithLocal and its .Before). Not
  // for a version the commit hasn't: it deleted the file, or added it. A rename's version before is
  // at its old path: the host finds the rename to the working tree, as IntelliJ compares the old
  // path's version with the file renamed.
  const having = (context: unknown, before: boolean) =>
    toCompare(context).filter((change) => change.status !== (before ? 'added' : 'deleted'));
  for (const [id, label, before] of [
    ['log.files.compareWithLocal', 'Compare with Local', false],
    ['log.files.compareBeforeWithLocal', 'Compare Before with Local', true],
  ] as const) {
    commands.register({
      id,
      label,
      enabled: (context) => having(context, before).length > 0 && ofCommit(context),
      run: (context) => {
        const files = filesOf(context) as FileTarget;
        const paths = having(context, before).map((change) => change.path);
        const { from, to } = files.range() as Required<Pick<Range, 'from' | 'to'>>;
        const tab = diffTab(paths[0] as string, { from: before ? from : to });
        // Through them all, with several.
        if (paths.length > 1) files.open(tab, paths);
        else files.open(tab);
      },
    });
  }
  // The files themselves, as IntelliJ's Edit Source (Vcs.EditSource), on F4 as the Commit window's
  // Jump to Source: each in turn, the last shown, a hundred at most; not one the commit deleted (or,
  // the sides swapped, one only the other side has).
  const there = (context: unknown) => {
    const files = filesOf(context);
    const gone = files?.range().swapped ? 'added' : 'deleted';
    return (files?.chosen() ?? []).filter((change) => change.status !== gone);
  };
  commands.register({
    id: 'log.files.editSource',
    label: 'Edit Source',
    enabled: (context) => there(context).length > 0,
    run: (context) => {
      const files = filesOf(context) as FileTarget;
      for (const { path } of there(context).slice(0, OPENED_AT_MOST)) {
        files.open(fileTab(files.worktree, path));
      }
    },
  });
  keymap?.bindDefault('F4', 'log.files.editSource');
  // The file made as the commit left it, or deleted if the commit deleted it, as IntelliJ's Get in
  // the Log (Vcs.GetVersion, named there by GetVersionFromRepositoryActionProvider).
  commands.register({
    id: 'log.files.get',
    label: 'Get from Revision',
    enabled: chosenAtCommit,
    run: (context) => (filesOf(context) as FileTarget).get(),
  });
  // Create Patch… of the files selected, as IntelliJ's (ChangesView.CreatePatchFromChanges in
  // Vcs.RepositoryChangesBrowserMenu): what the commit changed in them.
  commands.register({
    id: 'log.files.createPatch',
    label: 'Create Patch…',
    enabled: chosenAtCommit,
    run: (context) => (filesOf(context) as FileTarget).createPatch(),
  });
  // The files as the commit left them, read-only, a tab each, as IntelliJ's Open Repository
  // Version (Vcs.OpenRepositoryVersion): those chosen, a folder's too, but not ones the commit
  // deleted; on while there's one.
  // Asked only where files are chosen at a commit.
  commands.register({
    id: 'log.files.openRepositoryVersion',
    label: 'Open Repository Version',
    enabled: (context) => chosenAtCommit(context) && ofCommit(context) && there(context).length > 0,
    run: (context) => {
      const files = filesOf(context) as FileTarget;
      for (const { path } of there(context)) {
        files.open(revisionTab(path, files.range().to as string));
      }
    },
  });
  // IntelliJ's (Vcs.Log.ChangesBrowser.Popup): its changes browser's Show Diff, then
  // Vcs.RepositoryChangesBrowserMenu with what Cerebro has of it.
  for (const [command, group] of [
    ['log.files.showDiff', 'a'],
    ['log.files.showAllDiffs', 'a'],
    ['log.files.compareWithLocal', 'b'],
    ['log.files.compareBeforeWithLocal', 'b'],
    ['log.files.editSource', 'b'],
    ['log.files.openRepositoryVersion', 'b'],
    ['log.files.revert', 'c'],
    ['log.files.cherryPick', 'c'],
    ['log.files.createPatch', 'c'],
    ['log.files.get', 'c'],
    ['log.files.showHistory', 'c'],
  ] as const) {
    menus.contribute({ menu: FILES_MENU, item: { command }, group });
  }
  // Next in IntelliJ's (Vcs.RepositoryChangesBrowserToolbar's Vcs.RevertSelectedChanges): what the
  // commit changed in the file undone in it, uncommitted. Cerebro has no changelists, so there's no
  // Select Target Changelist dialog, as IntelliJ's without them.
  // Its menu's Cherry-Pick Selected Changes (Vcs.ApplySelectedChanges) is the same, not reversed.
  for (const [id, label, reverse] of [
    ['log.files.revert', 'Revert Selected Changes', true],
    ['log.files.cherryPick', 'Cherry-Pick Selected Changes', false],
  ] as const) {
    commands.register({
      id,
      label,
      ...(reverse ? { icon: 'rollback' } : {}),
      enabled: (context) => listOf(context) !== undefined && chosenAtCommit(context),
      run: (context) => (listOf(context) as FilesTarget).apply(reverse),
    });
  }
  // Then (Vcs.ShowHistoryForRevision): the
  // file's commits up to this one, in the Log as Git → Current File → Show History shows them.
  commands.register({
    id: 'log.files.showHistory',
    label: 'History Up to Here',
    icon: 'history',
    // One file's: off with several.
    enabled: (context) => atCommit(context) && filesOf(context)?.chosen().length === 1,
    run: (context) => {
      const files = filesOf(context) as FileTarget;
      showHistory((files.selected() as Change).path, files.range().to);
    },
  });
  // At the toolbar's end, as IntelliJ's changes browser's (TreeActionsToolbarPanel.createTreeActions).
  for (const [id, label, open] of [
    ['log.files.expandAll', 'Expand All', true],
    ['log.files.collapseAll', 'Collapse All', false],
  ] as const) {
    commands.register({
      id,
      label,
      icon: open ? 'expandAll' : 'collapseAll',
      enabled: (context) => listOf(context) !== undefined,
      run: (context) => {
        const { tree } = listOf(context) as FilesTarget;
        if (open) void tree.expandAll();
        else tree.collapseAll();
      },
    });
  }
  // A commit's files, as IntelliJ's changes trees (ChangesView.GroupBy): by directory or not. Its
  // key, as theirs, acts in a commit's files only.
  commands.register({
    id: 'log.files.groupByDirectory',
    label: 'Directory',
    enabled: (context) => listOf(context) !== undefined,
    checked: () => filesByDirectory.get(),
    run: () => {
      filesByDirectory.set(!filesByDirectory.peek());
      saveFilesSettings();
    },
  });
  // Before Group By, as IntelliJ's (Vcs.Log.ShowOnlyAffectedChanges): only the files the Log's
  // Paths filter holds, or all; kept for every commit.
  commands.register({
    id: 'log.files.showOnlyAffected',
    label: 'Show Only Affected Changes',
    icon: 'folder',
    // Off, and so out of Find Action, without a Paths filter (IntelliJ hides it then).
    enabled: (context) => listOf(context)?.affected() !== undefined,
    checked: () => onlyAffected.get(),
    run: () => {
      onlyAffected.set(!onlyAffected.peek());
      saveFilesSettings();
    },
  });
  // Last in a file's menu, as IntelliJ's (Vcs.Log.ChangesBrowser.Popup's
  // Vcs.Log.ShowChangesFromParents, off to start with): a merge's changes against each parent too,
  // under "Changes to …"; kept for every commit.
  commands.register({
    id: 'log.files.showChangesToParents',
    label: 'Show Changes to Parents',
    checked: () => toParents.get(),
    run: () => {
      toParents.set(!toParents.peek());
      saveFilesSettings();
    },
  });
  menus.contribute({
    menu: FILES_MENU,
    item: { command: 'log.files.showChangesToParents' },
    group: 'z',
  });
  keymap?.bindDefault('Mod+P', 'log.files.groupByDirectory');
  menus.contribute({ menu: FILES_GROUP_BY, item: { heading: 'Group By' }, group: 'a' });
  menus.contribute({
    menu: FILES_GROUP_BY,
    item: { command: 'log.files.groupByDirectory' },
    group: 'a',
  });
  // Show Tags, as IntelliJ's (git.branches.show.tags): on to start with; the tags read again.
  commands.register({
    id: 'log.branches.showTags',
    label: 'Show Tags',
    checked: () => paneSettings.showTags.get(),
    run: () => {
      paneSettings.showTags.set(!paneSettings.showTags.peek());
      savePaneSettings();
      void shown.peek()?.branches.reload();
    },
  });
  menus.contribute({
    menu: SETTINGS_MENU,
    item: { command: 'log.branches.showTags' },
    group: 'b',
  });
  for (const [id, label, open] of [
    ['log.branches.expandAll', 'Expand All', true],
    ['log.branches.collapseAll', 'Collapse All', false],
  ] as const) {
    commands.register({
      id,
      label,
      icon: open ? 'expandAll' : 'collapseAll',
      enabled: () => shown.get() !== undefined,
      run: () => {
        const { model } = (shown.peek() as NonNullable<ReturnType<typeof shown.peek>>).branches;
        if (open) void model.expandAll();
        else model.collapseAll();
      },
    });
  }
  // A commit's menu, first in IntelliJ's (Vcs.Log.ContextMenu): the full hash, as its own copies;
  // every commit's selected, the oldest first, with spaces between (`CopyRevisionNumberAction`,
  // to give them to git).
  // Off without one (History for Selection's Local Changes).
  commands.register<LogCommitContext | undefined>({
    id: 'log.copyRevision',
    label: 'Copy Revision Number',
    enabled: (c) => c !== undefined,
    run: (c) =>
      copyText(
        (c as LogCommitContext).commits
          .map((commit) => commit.hash)
          .reverse()
          .join(' '),
      ),
  });
  menus.contribute({ menu: 'log/commit', item: { command: 'log.copyRevision' }, group: 'a' });
  // Next, as IntelliJ's (ChangesView.CreatePatchFromChanges): all the commit changed, against its
  // first parent, as IntelliJ takes a commit's changes. Of several, their changes zipped (the
  // host's `zippedRange`), as IntelliJ's Log gives them (`VcsLogCreatePatchActionProvider`, read
  // from its source), under each one's subject, in the Log's order, a line each (its
  // `PRESET_COMMIT_MESSAGE`: the Commit column's values).
  commands.register<LogCommitContext>({
    id: 'log.createPatch',
    label: 'Create Patch…',
    run: async ({ host, worktree, commit, commits }) => {
      const changesOf = async (one: LogCommit) =>
        (await host.request('git.changes', { path: worktree, ...rangeOf(one) })) as Change[];
      if (commits.length > 1) {
        const all = await Promise.all(commits.map(changesOf));
        await createPatch({
          host,
          worktree,
          hashes: commits.map((one) => one.hash).reverse(),
          changed: [...new Set(all.flat().flatMap(patchPaths))],
          message: commits.map((one) => one.subject).join('\n'),
        });
        return;
      }
      await createPatch({
        host,
        worktree,
        ...rangeOf(commit),
        changed: (await changesOf(commit)).flatMap(patchPaths),
        message: messageOf(commit),
      });
    },
  });
  menus.contribute({ menu: 'log/commit', item: { command: 'log.createPatch' }, group: 'a' });
  // Last in IntelliJ's commit menu, after Git's; Right and Left while the commits have the keyboard.
  for (const [id, parent] of [
    ['log.goToChild', false],
    ['log.goToParent', true],
  ] as const) {
    const target = (context: unknown) => {
      const at = shown.peek();
      const commit = commitAt(context)?.commit;
      return at && commit && { log: at.log, commit };
    };
    commands.register({
      id,
      label: parent ? 'Go to Parent Commit' : 'Go to Child Commit',
      enabled: (context) => {
        const at = target(context);
        return at !== undefined && at.log.adjacent(at.commit, parent).length > 0;
      },
      run: (context) => {
        const at = target(context);
        return at && goToAdjacent(services, at.log, at.commit, parent);
      },
    });
    menus.contribute({ menu: 'log/commit', item: { command: id }, group: 'z' });
  }
  keymap?.bindDefault('ArrowRight', 'log.goToParent');
  keymap?.bindDefault('ArrowLeft', 'log.goToChild');
}

const ADJACENT = 'log/adjacent';

/** What the Go to Parent or Child popup's items act on: the commits to choose from, and their Log. */
interface AdjacentContext {
  log: Log;
  rows: readonly string[];
  /** Each one's item, as IntelliJ's names it. */
  texts: readonly string[];
}

/** A commit as IntelliJ's popup names it: hash, subject (to 40 characters), author, date and time. */
function adjacentText(commit: LogCommit): string {
  const date = new Date(commit.time);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${commit.hash.slice(0, 8)} "${shortenText(commit.subject)}" by ${commit.author} on ${date.toLocaleDateString()} at ${time}`;
}

/** Selects a commit, loading pages until it's there, and gives the commits the keyboard. */
async function goTo(log: Log, hash: string): Promise<void> {
  if (!(await log.find(hash))) return;
  log.model.select(hash);
  document.querySelector<HTMLElement>('.playground-log__list .cerebro-tree')?.focus();
}

/**
 * The popup's items registered so far, one command for each place in it: they stay, as a menu runs
 * its item's command once it's closed.
 */
let adjacentItems = 0;

/**
 * IntelliJ's Go to Parent Commit and Go to Child Commit (`GoToParentOrChildAction`): the one
 * selected, the commits given the keyboard; of several, a numbered popup at the selected row
 * ("Select Parent to Navigate") to choose from.
 */
async function goToAdjacent(
  services: MenuServices,
  log: Log,
  commit: LogCommit,
  parent: boolean,
): Promise<void> {
  const rows = log.adjacent(commit, parent);
  if (rows.length === 1) {
    await goTo(log, rows[0] as string);
    return;
  }
  const { commands, menus } = services;
  for (; adjacentItems < rows.length; adjacentItems++) {
    const i = adjacentItems;
    commands.register<AdjacentContext>({
      id: `log.adjacent.${String(i)}`,
      label: 'Go to Commit',
      // Only from the popup: not among Find Action's.
      enabled: (context?: AdjacentContext) => context?.rows[i] !== undefined,
      text: (context) => numbered(i, context.texts[i] as string),
      run: (context) => goTo(context.log, context.rows[i] as string),
    });
  }
  const texts = rows.map((hash) => {
    const loaded = log.commit(hash);
    return literal(loaded ? adjacentText(loaded) : hash.slice(0, 8));
  });
  const contributions: Disposable[] = [
    menus.contribute({
      menu: ADJACENT,
      item: { heading: parent ? 'Select Parent to Navigate' : 'Select Child to Navigate' },
    }),
    ...rows.map((_, i) =>
      menus.contribute({
        menu: ADJACENT,
        item: { command: `log.adjacent.${String(i)}` },
        order: i,
      }),
    ),
  ];
  const row = document
    .querySelector('.playground-log__list .cerebro-tree-row--selected')
    ?.getBoundingClientRect();
  openMenu(
    services,
    ADJACENT,
    { x: row?.left ?? 0, y: row?.bottom ?? 0 },
    {
      context: { log, rows, texts } satisfies AdjacentContext,
      focusFirst: true,
      onClose: () => {
        for (const c of contributions) c.dispose();
      },
    },
  );
}

type BranchChoice = PickerItem & { branch: BranchFilter | undefined };

/** The Branch filter's popup: All, HEAD, then the local and remote branches. */
function pickBranch(button: HTMLElement, log: Log, branches: Branches, platform: Platform) {
  const chosen = (branch: BranchFilter | undefined) =>
    (branch === undefined ? !log.branches.peek() : log.branches.peek()?.includes(branch))
      ? { icon: () => icon('check') }
      : {};
  const handle = openFilterPicker<BranchChoice>(
    {
      label: 'Branch',
      placeholder: 'Search',
      position: { below: button },
      owner: button,
      items: (query) =>
        fuzzyFilter(
          [
            { label: 'All', branch: undefined, ...chosen(undefined) },
            { label: 'HEAD (Current Branch)', branch: 'HEAD', ...chosen('HEAD') },
            ...branches.branches.get().map((b) => ({
              label: branchName(b.ref),
              group: b.ref.startsWith('refs/heads/') ? 'Local' : 'Remote',
              branch: b.ref,
              ...chosen(b.ref),
            })),
          ],
          query,
        ),
    },
    platform,
    () => void log.filter(undefined),
  );
  void handle.result.then((choice) => {
    if (choice) void log.filter(choice.branch === undefined ? undefined : [choice.branch]);
  });
  return handle;
}

/** IntelliJ's Refresh key, in its macOS keymap and the others: the Log's, a comparison's. */
export const REFRESH_KEY: Record<Platform, string> = { mac: 'Meta+R', other: 'Ctrl+F5' };

/** A command's first shortcut, as menus show it. */
export const shortcutOf = (services: MenuServices, command: string) => () => {
  const keymap = services.keymap;
  const key = keymap?.shortcutsFor(command)[0];
  return key === undefined || !keymap ? undefined : formatSequence(key, keymap.platform);
};

/** Where whether the Log shows its branches is kept: one for every repository. */
const BRANCHES_SHOWN = 'cerebro.log.showBranches';

/** Whether the Log shows its branches pane, as kept; shown to start with, as IntelliJ's. */
export function readBranchesShown(): boolean {
  try {
    return localStorage.getItem(BRANCHES_SHOWN) !== 'false';
  } catch {
    return true;
  }
}

/** IntelliJ's `Show.Git.Branches`, a property of the Log's tab. */
const branchesShown = signal(readBranchesShown());

function showBranches(show: boolean): void {
  branchesShown.set(show);
  try {
    localStorage.setItem(BRANCHES_SHOWN, String(show));
  } catch {
    // Not kept: it applies until the page is reloaded.
  }
}

/**
 * The text filter's history, as IntelliJ's SearchTextField keeps it: five, trimmed, the same text
 * in another case moved first.
 */
export const logTextHistory = new SearchHistory('cerebro.log.textHistory', {
  limit: 5,
  loose: true,
});

/**
 * The text filter, as IntelliJ's: the text typed applies on Enter, or as the field loses the focus
 * changed; emptied, or cleared with its button, it's off. Regex and Match Case sit in it. Its
 * history (SearchTextField's): what Enter applied, in a popup on Alt+Down or a click on the
 * magnifier, a choice put in the field to apply; Alt+Up goes round it in the field.
 */
function TextFilterField(props: { services: MenuServices; log: Log; name: string }): Node {
  const { log } = props;
  const typed = signal(log.text.peek() ?? '');
  // As IntelliJ's isSameFilterAs: blank is the same as none.
  const same = () => {
    const applied = log.text.peek() ?? '';
    return typed.peek().trim() === '' ? applied === '' : typed.peek() === applied;
  };
  const apply = () => {
    void log.search(typed.peek());
  };
  let field: HTMLInputElement | undefined;
  let search: HTMLElement | undefined;
  const put = (text: string) => {
    (field as HTMLInputElement).value = text;
    typed.set(text);
  };
  const showHistory = () => {
    logTextHistory.remember(typed.peek());
    void showSearchHistory({
      label: 'Search History',
      texts: logTextHistory.texts(),
      below: search as HTMLElement,
    }).then((text) => {
      if (text === undefined) return;
      put(text);
      logTextHistory.remember(text);
    });
  };
  // Where Alt+Up is in the history, as IntelliJ's myCurrentHistoryIndex.
  let at = 0;
  const previous = () => {
    if (!logTextHistory.texts().includes(typed.peek())) logTextHistory.remember(typed.peek());
    const history = logTextHistory.texts();
    if (history.length < 2) return;
    at = (at - 1 + history.length) % history.length;
    put(history[at] as string);
  };
  // The filter changed from elsewhere (cleared, to show a commit it left out): the field follows.
  // Never at first, when they agree: by then the field is there.
  const following = effect(() => {
    const text = log.text.get() ?? '';
    if (!same()) {
      typed.set(text);
      (field as HTMLInputElement).value = text;
    }
    return undefined;
  });
  onCleanup(() => {
    following.dispose();
  });
  const option = (label: string, text: string, name: 'regex' | 'matchCase') => (
    <Toggle
      label={label}
      text={text}
      on={() => log[name].get()}
      toggle={() => {
        void log.setOption(name, !log[name].peek());
      }}
    />
  );
  return (
    <div
      class="playground-log__search"
      ref={(element: HTMLElement) => {
        search = element;
      }}
    >
      <span
        class="playground-log__search-history"
        on:mousedown={(event) => {
          // The field keeps the focus, as IntelliJ's, until the popup takes it.
          event.preventDefault();
          // Only once there's a history, as IntelliJ's.
          if (logTextHistory.texts().length > 0) showHistory();
        }}
      >
        {icon('searchHistory')}
      </span>
      <input
        class="playground-log__search-field"
        type="text"
        spellcheck={false}
        placeholder="Text or hash"
        aria-label={`${props.name} log text or hash filter`}
        value={typed.peek()}
        ref={(input: HTMLInputElement) => {
          field = input;
          tooltip({
            text: () => 'Filter by Commit Message or Hashes',
            shortcut: shortcutOf(props.services, 'log.focusTextFilter'),
          })(input);
        }}
        on:input={(event) => {
          typed.set((event.currentTarget as HTMLInputElement).value);
        }}
        on:keydown={(event) => {
          if (event.key === 'Enter') {
            logTextHistory.remember(typed.peek());
            apply();
          } else if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            if (event.key === 'ArrowDown') showHistory();
            else previous();
          }
        }}
        on:blur={() => {
          if (!same()) apply();
        }}
      />
      {() =>
        typed.get() === '' ? null : (
          <button
            type="button"
            class="playground-log__search-clear"
            aria-label="Clear"
            on:mousedown={(event) => {
              event.preventDefault();
            }}
            on:click={() => {
              (field as HTMLInputElement).value = '';
              typed.set('');
              void log.search(undefined);
            }}
          >
            {icon('clear')}
          </button>
        )
      }
      {option('Regex', '.*', 'regex')}
      {option('Match Case', 'Cc', 'matchCase')}
    </div>
  );
}

/** A filter's text, as IntelliJ's: its name alone while it's off, else its name and value. */
/** The Branch filter's: a branch's name, or a range's ends shortened (Claude's, open to change). */
/** A branch's name; a commit's hash, or a range's, short. */
const branchText = (branch: BranchFilter) =>
  branch
    .split('..')
    .map((part) => (/^[0-9a-f]{40}$/.test(part) ? part.slice(0, 8) : branchName(part)))
    .join('..');

/** The Branch filter's text: a branch's name whole; several, between bars and cut short, as users are. */
const branchesText = (branches: readonly BranchFilter[]) => {
  const names = branches.map(branchText);
  return names.length === 1 ? (names[0] as string) : displayable(names);
};

const filterText = <T,>(name: string, value: T | undefined, text: (value: T) => string) =>
  value === undefined ? name : `${name}: ${text(value)}`;

/** What clears a filter, while it's on. */
const clearing = (value: unknown, clear: () => void) => (value === undefined ? undefined : clear);

/** The Branch filter: the Log's, and a file history's (IntelliJ's `BranchFilterPopupComponent`). */
export function BranchDropdown(props: {
  services: MenuServices;
  log: Log;
  branches: Branches;
}): Node {
  const { services, log, branches } = props;
  const platform = services.keymap?.platform ?? 'other';
  // A branch deleted, here or elsewhere, leaves the filter, as git fails on one it hasn't.
  const leaving = effect(() => {
    const there = new Set(branches.branches.get().map((branch) => branch.ref));
    if (there.size === 0) return undefined;
    untracked(() => {
      const filter = log.branches.peek();
      const left = filter?.filter((ref) => !/^refs\/(heads|remotes)\//.test(ref) || there.has(ref));
      if (left?.length !== filter?.length) void log.filter(left);
    });
    return undefined;
  });
  onCleanup(() => {
    leaving.dispose();
  });
  return (
    <ToolbarDropdown
      services={services}
      label="Branch"
      text={() => filterText('Branch', log.branches.get(), branchesText)}
      tooltip={() =>
        (log.branches.get() ?? [])
          .map((branch) => (branch.includes('..') ? branch : branchName(branch)))
          .join('\n')
      }
      popup={(button) => pickBranch(button, log, branches, platform)}
      clear={() => clearing(log.branches.get(), () => void log.filter(undefined))}
    />
  );
}

/**
 * Above the commits, as IntelliJ's: the text filter; the Branch, User, Date and Paths filters, each with
 * an X that clears it while it's on; then Refresh; those that don't fit are hidden behind a ».
 */
function LogToolbar(props: {
  services: MenuServices;
  log: Log;
  branches: Branches;
  name: string;
  worktree: string;
}): Node {
  const { services, log, branches } = props;
  const platform = services.keymap?.platform ?? 'other';
  return (
    <div class="playground-log__toolbar" role="toolbar" aria-label="Log">
      <TextFilterField services={services} log={log} name={props.name} />
      <ToolbarRow
        label="Filters and actions"
        items={() => [
          <BranchDropdown services={services} log={log} branches={branches} />,
          <ToolbarDropdown
            services={services}
            label="User"
            text={() => filterText('User', log.users.get(), usersText)}
            tooltip={() => {
              const users = log.users.get();
              return users ? usersTooltip(users) : '';
            }}
            popup={(button) => {
              void log.readAuthors();
              return pickUser(button, {
                worktree: props.worktree,
                platform,
                authors: () => log.authors.get(),
                current: () => log.users.peek(),
                choose: (users) => void log.filterUsers(users),
              });
            }}
            clear={() => clearing(log.users.get(), () => void log.filterUsers(undefined))}
          />,
          <ToolbarDropdown
            services={services}
            label="Date"
            text={() => filterText('Date', log.period.get(), periodText)}
            tooltip={() => ''}
            popup={(button) =>
              pickDate(button, {
                platform,
                current: () => log.period.peek(),
                choose: (period) => void log.filterPeriod(period),
              })
            }
            clear={() => clearing(log.period.get(), () => void log.filterPeriod(undefined))}
          />,
          <ToolbarDropdown
            services={services}
            label="Paths"
            text={() => filterText('Paths', log.paths.get(), pathsText)}
            tooltip={() => {
              const paths = log.paths.get();
              return paths ? pathsTooltip(paths) : '';
            }}
            popup={(button) =>
              pickPaths(button, {
                worktree: props.worktree,
                platform,
                list: async (folder) =>
                  (await log.host.request('fs.list', {
                    path: folder ?? props.worktree,
                  })) as FileNode[],
                current: () => log.paths.peek(),
                choose: (paths) => void log.filterPaths(paths),
              })
            }
            clear={() => clearing(log.paths.get(), () => void log.filterPaths(undefined))}
          />,
          // After the filters, as IntelliJ's (VcsLogClassicFilterUi's graph component).
          <button
            type="button"
            class="cerebro-toolbar-button"
            aria-label="Graph Options"
            data-menu={GRAPH_MENU}
            ref={tooltip({ text: () => 'Graph Options' })}
            on:click={(event) => {
              const anchor = event.currentTarget as HTMLElement;
              openMenu(
                services,
                GRAPH_MENU,
                { anchor, placement: 'below' },
                { owner: anchor, context: FROM_LOG },
              );
            }}
          >
            {/* Badged while anything but by date is chosen, as IntelliJ's. */}
            {() => icon('graphOptions', log.graphOptions.get() !== 'date' || log.noMerges.get())}
          </button>,
          <ToolbarButton
            commands={services.commands}
            command="log.refresh"
            icon={icon('refresh')}
            shortcut={shortcutOf(services, 'log.refresh')}
            context={() => FROM_LOG}
          />,
          // IntelliJ's Vcs.Log.Toolbar, between Refresh and the presentation settings.
          <ToolbarButton
            commands={services.commands}
            command="log.cherryPick"
            icon={icon('cherryPick')}
            context={() => FROM_LOG}
          />,
          <ViewOptions services={services} menu={VIEW_MENU} context={() => FROM_LOG} />,
          // After the presentation settings in IntelliJ's (`Vcs.Log.ToolbarGroup`).
          <ToolbarButton
            commands={services.commands}
            command="log.goToRef"
            icon={icon('search')}
            shortcut={shortcutOf(services, 'log.goToRef')}
            context={() => FROM_LOG}
          />,
        ]}
      />
    </div>
  );
}

/**
 * The branches pane's toolbar, down its side as IntelliJ's (`Git.Log.Branches`): what of its
 * actions are here, in its order.
 */
function BranchesToolbar(props: { services: MenuServices; log: Log; branches: Branches }): Node {
  const { services } = props;
  const context = () => branchesContext(props.log, props.branches);
  const button = (command: string, name: string) => (
    <ToolbarButton
      commands={services.commands}
      command={command}
      icon={icon(name)}
      shortcut={shortcutOf(services, command)}
      context={context}
    />
  );
  return (
    <div
      class="playground-log__branches-toolbar"
      role="toolbar"
      aria-label="Branches"
      aria-orientation="vertical"
    >
      {/* What doesn't fit, behind a » at the bottom, as IntelliJ's vertical toolbars. */}
      <ToolbarRow
        label="Branches Actions"
        orientation="vertical"
        items={() => (
          <>
            {button('log.branches.hide', 'arrowCollapse')}
            <span class="playground-log__branches-separator" />
            {button('log.branches.newBranch', 'add')}
            {button('log.branches.update', 'update')}
            {button('log.branches.delete', 'delete')}
            {button('log.branches.compare', 'diff')}
            {button('log.branches.showMy', 'search')}
            {button('vcs.fetch', 'fetch')}
            {button('log.branches.toggleFavorite', 'favorite')}
            {button('log.branches.navigate', 'locate')}
            <span class="playground-log__branches-separator" />
            <button
              type="button"
              class="cerebro-toolbar-button"
              aria-label="Branches Pane Settings"
              data-menu="log/branchesSettings"
              ref={tooltip({ text: () => 'Branches Pane Settings', placement: 'right' })}
              on:click={(event) => {
                const anchor = event.currentTarget as HTMLElement;
                openMenu(
                  services,
                  'log/branchesSettings',
                  { anchor, placement: 'right' },
                  { owner: anchor, context: anchor },
                );
              }}
            >
              {icon('settings')}
            </button>
            {button('log.branches.expandAll', 'expandAll')}
            {button('log.branches.collapseAll', 'collapseAll')}
          </>
        )}
      />
    </div>
  );
}

/** The Git tool window's Log, of the active environment's repository. */
export function GitLogView(props: {
  services: MenuServices;
  open: (tab: Tab, chain?: readonly string[]) => void;
}): Node {
  // Read through these, the Log is made again only when they change: the worktrees' list, which
  // they read, is read again after every checkout.
  const hostOf = computed(() => {
    const env = active();
    return env && hostFor(env.id);
  });
  const repository = computed(() => gitRepository.get());
  return (
    <div class="playground-log">
      {() => {
        const env = active();
        if (!env) return <p class="playground-project__empty">No environment open</p>;
        const host = hostOf.get();
        if (!host)
          return <p class="playground-project__empty">The log shows in the desktop app.</p>;
        if (!repository.get()) {
          return <p class="playground-project__empty">Not a git repository</p>;
        }
        const log = new Log(host, env.id);
        const branches = new Branches(host, env.id);
        const reload = () => {
          void refresh(log, branches);
        };
        const first = refresh(log, branches);
        shown.set({ log, branches });
        // Taken once the first page is read; its file selected once its changes are.
        const taking = effect(() => {
          const want = wanted.get();
          if (!want) return undefined;
          wanted.set(undefined);
          // The file first: the commit's changes, once it's selected, select it as they're read.
          log.file.set(want);
          void first.then(async () => {
            if (await log.select(want.hash)) return;
            log.file.set(undefined);
            notifications.notify({
              title: `Commit ${want.hash.slice(0, 8)} isn’t in the log`,
              type: 'warning',
            });
          });
          return undefined;
        });
        // A single click on a branch, as the pane's settings say (IntelliJ's
        // BranchesDashboardTreeController): the Branch filter set to it (All for a directory), or
        // the Log taken to its head.
        const keys = () => [...branches.model.selection].join('\n');
        let clicked = untracked(keys);
        const selecting = effect(() => {
          const now = keys();
          if (now === clicked) return undefined;
          clicked = now;
          untracked(() => {
            const mode = paneSettings.onSelection.peek();
            const refs = branches.refs();
            const [ref, another] = refs;
            if (mode === 'filter') void log.filter(refs);
            else if (mode === 'navigate' && ref !== undefined && another === undefined) {
              void navigate(log, ref, branchName(ref));
            }
          });
          return undefined;
        });
        // As IntelliJ's Log follows the repository: read again when the refs change, whatever
        // changed them (Cerebro, a terminal, an agent), as the repository's state is read.
        let refs: string | undefined;
        const following = effect(() => {
          const now = stateOf(env.id).refs;
          if (now === undefined || now === refs) return undefined;
          const seen = refs !== undefined;
          refs = now;
          if (seen) reload();
          return undefined;
        });
        const viewing = effect(() => {
          const view = wantedView.get();
          if (!view) return undefined;
          wantedView.set(undefined);
          void first.then(() => view(log));
          return undefined;
        });
        window.addEventListener('focus', reload);
        onCleanup(() => {
          taking.dispose();
          following.dispose();
          selecting.dispose();
          viewing.dispose();
          window.removeEventListener('focus', reload);
          shown.set(undefined);
        });
        // Only whether there are any: the tree itself follows the commits.
        const empty = computed(() => log.loaded.get() && log.commits.get().length === 0);
        const list = () => {
          const error = log.error.get();
          if (error !== undefined) return <p class="playground-project__empty">{error}</p>;
          if (empty.get()) return <p class="playground-project__empty">No commits</p>;
          return (
            <TreeView
              model={log.model}
              label={`${env.name} log`}
              row={(commit) => <CommitRow commit={commit} log={log} />}
              onContextMenu={(event, commit) => {
                openContextMenu(
                  props.services,
                  'log/commit',
                  event,
                  commitContext(log, commit, () => refresh(log, branches)),
                );
              }}
            />
          );
        };
        // What takes the keyboard as the window is activated, as IntelliJ's commits table.
        const commits = (
          <div class="playground-log__list" data-focus-first>
            {list}
          </div>
        ) as HTMLElement;
        const pane = (
          <div class="playground-log__pane">
            <CommitPane
              services={props.services}
              log={log}
              host={host}
              worktree={env.id}
              open={props.open}
            />
          </div>
        ) as HTMLElement;
        pane.style.width = `${String(PANE_WIDTH)}px`;
        const sizing = sizeColumns(commits, () => log.commits.get());
        onCleanup(() => {
          sizing.dispose();
        });
        const side = (
          <div class="playground-log__branches">
            <BranchesToolbar services={props.services} log={log} branches={branches} />
            <BranchesPane
              branches={branches}
              filter={(refs) => {
                void log.filter(refs);
              }}
            />
          </div>
        ) as HTMLElement;
        side.style.width = `${String(BRANCHES_WIDTH)}px`;
        const splitter = (
          <Splitter
            line="vertical"
            start={() => side.offsetWidth}
            onDrag={(width, delta) => {
              side.style.width = `${String(Math.max(0, width + delta))}px`;
            }}
          />
        );
        // Hidden, a stripe in its toolbar's place shows it again, as IntelliJ's ExpandStripeButton.
        const stripe = (
          <button
            type="button"
            class="playground-log__branches-stripe"
            title="Branches"
            on:click={() => {
              showBranches(true);
            }}
          >
            {icon('arrowExpand')}
            <span class="playground-log__branches-stripe-text">Branches</span>
          </button>
        );
        return [
          () => {
            if (branchesShown.get()) return [side, splitter];
            // What had the keyboard goes with the pane: the commits take it.
            if (side.contains(document.activeElement)) {
              commits.querySelector<HTMLElement>('[tabindex]')?.focus();
            }
            return stripe;
          },
          <div class="playground-log__commits">
            <LogToolbar
              services={props.services}
              log={log}
              branches={branches}
              name={env.name}
              worktree={env.id}
            />
            {commits}
          </div>,
          <Splitter
            line="vertical"
            start={() => pane.offsetWidth}
            onDrag={(width, delta) => {
              pane.style.width = `${String(Math.max(0, width - delta))}px`;
            }}
          />,
          pane,
        ];
      }}
    </div>
  );
}
