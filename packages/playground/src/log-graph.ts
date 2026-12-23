// The Log's graph, laid out as IntelliJ's, read from its source (platform/vcs-log/graph):
//
// - The whole graph is known at once, every commit's parents in the Log's order (the host's
//   `git.graph`), as IntelliJ's permanent graph is; the Log's pages bring the rest of each commit.
// - Each commit has a layout index (`GraphLayoutBuilder`): the heads (commits without children,
//   and those a ref points at) are sorted by their best ref (`GitRefManager`'s branch layout
//   comparator: origin/main or master, remote branches, main or master, local branches, tags,
//   HEAD), then walked depth first, first parents first; a walk's line takes one index, and each
//   line it leaves for a commit's other parent the next.
// - A row's elements (its commit, and the edges passing it) are sorted by those indexes
//   (`GraphElementComparatorByLayoutIndex`), and their order is their column: there are no lanes,
//   so a line that ends frees its column and those beside it move in.
// - An edge of 30 rows or more is cut down to the row after its top and the row before its bottom,
//   each with an arrow (`PrintElementGeneratorImpl`); with Show Long Edges, only one of 1000 rows or
//   more is, keeping 250 rows at each end, and one of 30 or more has arrows beside its ends.
// - A commit's colour (`GraphColorGetterByHead`, `GraphColorManagerImpl`): on its head's own line,
//   the hash of the head's best ref's name (no ref: black); on another, its layout index. An edge
//   takes its end's with the greater index. Colours from `DefaultColorGenerator`.
// - Collapse Linear Branches (`CollapsedActionManager`'s `COLLAPSE_ALL`, with
//   `LinearFragmentGenerator` and `FragmentGenerator`): from each commit shown, top down, the
//   longest run of short fragments below it (each closed under 10 commits, its middle without a
//   branch's head) is hidden behind a dotted edge from its top to its bottom. A click on a line folds
//   the run it's in, and on a dotted one opens it. The layout is still
//   the whole graph's, as IntelliJ's visible graph keeps its permanent graph's.

/** A commit in the graph: its parents in the graph (those of the Log's), and the refs at it. */
export interface GraphCommit {
  hash: string;
  parents: readonly string[];
  /** As git names them in full (`refs/heads/main`, `HEAD`, `tag: refs/tags/v1`). */
  refs: readonly string[];
}

export type Direction = 'up' | 'down';

/** What a row draws, at its position (its column) in the row. */
export type PrintElement =
  | { kind: 'node'; position: number; color: number }
  /** A line from the row's middle to `to` in the row above or below. */
  | {
      kind: 'edge';
      position: number;
      to: number;
      direction: Direction;
      arrow: boolean;
      /** With an arrow, the commit at the edge's other end that way. */
      leads?: string;
      color: number;
      /** Hidden commits' place, from Collapse Linear Branches. */
      dotted: boolean;
      /** The commits it joins, where a click on it folds the run it's in, or opens a dotted one. */
      line?: Fold;
    }
  /** A short line from the row's middle with an arrow at its end: an edge cut short. */
  | {
      kind: 'terminal';
      position: number;
      direction: Direction;
      /** The commit at the edge's other end that way, unless it isn't in the graph. */
      leads?: string;
      color: number;
    };

/** A row of the graph. */
export interface GraphRow {
  elements: PrintElement[];
  /** Its commit's position. */
  position: number;
  /** How many columns it spans: its text starts after them, as IntelliJ's. */
  width: number;
}

/** IntelliJ's sizes, in rows (`PrintElementGeneratorImpl`). */
const LONG_EDGE_SIZE = 30;
const LONG_EDGE_PART_SIZE = 1;
const VERY_LONG_EDGE_SIZE = 1000;
const VERY_LONG_EDGE_PART_SIZE = 250;

/** Rows between the edges kept for finding those in a row (`EdgesInRowGenerator`'s blocks). */
const BLOCK = 64;

/** An edge between two rows (`up` < `down`), or to a parent not in the graph (`down` -1). */
export interface GraphEdge {
  up: number;
  down: number;
  /** Standing for commits hidden by Collapse Linear Branches. */
  dotted?: boolean;
}

/** A row's commit, or an edge passing it (an index into the edges). */
export type Element = { node: number } | { edge: number };

/**
 * IntelliJ's `GraphElementComparatorByLayoutIndex`: an edge against a commit by the greater layout
 * index of its ends, then by row; two edges each against a commit at the other's end. `li` gives a
 * row's layout index.
 */
export function compareElements(
  a: Element,
  b: Element,
  edges: readonly GraphEdge[],
  li: (row: number) => number,
): number {
  const toNode = (id: number, node: number) => {
    const { up, down } = edges[id] as GraphEdge;
    if (down === -1) return li(up) - li(node);
    const max = Math.max(li(up), li(down));
    return max !== li(node) ? max - li(node) : up - node;
  };
  // A row has one commit, so the other is an edge.
  if ('node' in a) return -toNode((b as { edge: number }).edge, a.node);
  if ('node' in b) return toNode(a.edge, b.node);
  const e1 = edges[a.edge] as GraphEdge;
  const e2 = edges[b.edge] as GraphEdge;
  if (e1.down === -1) return -toNode(b.edge, e1.up);
  if (e2.down === -1) return toNode(a.edge, e2.up);
  if (e1.up === e2.up) {
    return e1.down < e2.down ? -toNode(b.edge, e1.down) : toNode(a.edge, e2.down);
  }
  return e1.up < e2.up ? toNode(a.edge, e2.up) : -toNode(b.edge, e1.up);
}

/** The kinds of refs, in the order of IntelliJ's branch layout comparator. */
const ORIGIN_MAIN = 0;
const REMOTE = 1;
const MAIN = 2;
const LOCAL = 3;
const TAG = 4;
const HEAD = 6;
const OTHER = 7;

/** A ref as git names it in full: its kind and short name, as IntelliJ's `VcsRef`. */
function parseRefs(refs: readonly string[]): { kind: number; name: string }[] {
  const parsed: { kind: number; name: string }[] = [];
  for (const ref of refs) {
    for (const part of ref.startsWith('HEAD -> ') ? ['HEAD', ref.slice(8)] : [ref]) {
      if (part === 'HEAD') parsed.push({ kind: HEAD, name: 'HEAD' });
      else if (part.startsWith('tag: refs/tags/')) {
        parsed.push({ kind: TAG, name: part.slice('tag: refs/tags/'.length) });
      } else if (part.startsWith('refs/heads/')) {
        const name = part.slice('refs/heads/'.length);
        parsed.push({ kind: name === 'main' || name === 'master' ? MAIN : LOCAL, name });
      } else if (part.startsWith('refs/remotes/')) {
        const name = part.slice('refs/remotes/'.length);
        const main = name === 'origin/main' || name === 'origin/master';
        parsed.push({ kind: main ? ORIGIN_MAIN : REMOTE, name });
      } else parsed.push({ kind: OTHER, name: part });
    }
  }
  return parsed;
}

/**
 * IntelliJ's branch layout comparator: by kind, then by name. Its names' comparator
 * (`GitReference.REFS_NAMES_COMPARATOR`) isn't read: comparing by locale is a claim.
 */
function compareRefs(a: { kind: number; name: string }, b: { kind: number; name: string }): number {
  return a.kind - b.kind || a.name.localeCompare(b.name);
}

/** Java's `String.hashCode`, which IntelliJ colours a head's line by. */
export function javaHash(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return hash;
}

/** How many colours there are: theme tokens, `--cerebro-log-graph-0` to `-7`. */
export const COLORS = 8;

/**
 * A colour id's token: IntelliJ's `DefaultColorGenerator` computes a colour from any id, where
 * the theme has its first eight, ids 1 to 8 (tokens 0 to 7); other ids go round them. The ids past
 * eight, and 0 (a head with no ref, which IntelliJ draws black), are Claude's choice, open to change.
 */
export function colorToken(id: number): number {
  return (((id - 1) % COLORS) + COLORS) % COLORS;
}

/** IntelliJ's `SHORT_FRAGMENT_MAX_SIZE`: a fragment closes before it has this many commits. */
const SHORT_FRAGMENT = 10;

/** A run of commits hidden behind a dotted edge: the commits above it and below it, by hash. */
export type Fold = readonly [up: string, down: string];

/** What's folded in the graph. */
export interface Folding {
  /** Collapse Linear Branches. */
  all: boolean;
  /** Of those it folds, the ones opened since, by the commit above them. */
  opened: readonly string[];
  /** Those folded one by one, the latest last. */
  folds: readonly Fold[];
}

export const UNFOLDED: Folding = { all: false, opened: [], folds: [] };

/** The rows hidden, and the dotted edges standing for them, each [its top, its bottom]. */
interface Hidden {
  hidden: ReadonlySet<number>;
  dotted: readonly (readonly [number, number])[];
}

type Rows = readonly (readonly number[])[];

/**
 * The graph's linear fragments, as IntelliJ's `LinearFragmentGenerator` and `FragmentGenerator`
 * find them. `parents` and `children` are each row's in the graph; `pinned`, the rows a branch's
 * head is at, which no fragment hides (`PermanentGraphInfo.getBranchNodeIds`).
 */
export class LinearBranches {
  constructor(
    private readonly parents: Rows,
    private readonly children: Rows,
    private readonly pinned: ReadonlySet<number>,
  ) {}

  /**
   * `getDownFragment`: from a row, the first row below every path from it meets, within the
   * fragment's size, with none of a branch's heads, or ends, in its middle.
   */
  private below(start: number): number | undefined {
    return this.meeting(start, this.parents, this.children, (a, b) => a - b);
  }

  /** `getUpFragment`: the same, above it. */
  private above(start: number): number | undefined {
    return this.meeting(start, this.children, this.parents, (a, b) => b - a);
  }

  private meeting(
    start: number,
    next: Rows,
    back: Rows,
    order: (a: number, b: number) => number,
  ): number | undefined {
    const black = new Set([start]);
    const gray = new Set(next[start]);
    while (black.size < SHORT_FRAGMENT) {
      // IntelliJ's walks a hash set; in the rows' order here is a claim.
      const found = [...gray]
        .sort(order)
        .find((row) => (back[row] as number[]).every((p) => black.has(p)));
      if (found === undefined) return undefined;
      if (gray.size === 1) return found;
      const after = next[found] as number[];
      if (after.length === 0 || this.pinned.has(found)) return undefined;
      black.add(found);
      gray.delete(found);
      for (const row of after) gray.add(row);
    }
    return undefined;
  }

  /** Short fragments joined down from a fragment's bottom, until a branch's head. */
  private down(from: number): number {
    let down = from;
    let next: number | undefined;
    while (!this.pinned.has(down) && (next = this.below(down)) !== undefined) down = next;
    return down;
  }

  /** `FragmentGenerator.getMiddleNodes`, strict: the rows on a path from the top to the bottom. */
  between(up: number, down: number): number[] {
    const walk = (start: number, rows: Rows, stop: (row: number) => boolean) => {
      const seen = new Set<number>();
      const stack = [start];
      while (stack.length > 0) {
        const row = stack.pop() as number;
        if (seen.has(row) || stop(row)) continue;
        seen.add(row);
        stack.push(...(rows[row] as number[]));
      }
      return seen;
    };
    const below = walk(up, this.parents, (row) => row > down);
    return [...walk(down, this.children, (row) => row < up)].filter(
      (row) => below.has(row) && row !== up && row !== down,
    );
  }

  /** The short fragment an edge is in: IntelliJ's `getRelativeFragment` (a claim, from memory). */
  private near(up: number, down: number): [number, number] | undefined {
    let top = up;
    for (let i = 0; i < SHORT_FRAGMENT; i++) {
      const below = this.below(top);
      if (below !== undefined && below >= down) return [top, below];
      // Not from here: from the commit above, along the one line there is.
      const above = this.children[top] as number[];
      if (above.length !== 1) return undefined;
      top = above[0] as number;
    }
    return undefined;
  }

  /** Whether an edge is in a run of commits to fold, without following the run to its ends. */
  foldable(up: number, down: number): boolean {
    const found = this.near(up, down);
    if (!found) return false;
    const [top, bottom] = found;
    return (
      (this.parents[top] as number[]).length !== 1 ||
      (!this.pinned.has(bottom) && this.below(bottom) !== undefined) ||
      (!this.pinned.has(top) && this.above(top) !== undefined)
    );
  }

  /** `getLongFragment`: the run a foldable edge is in, joined down and up until a branch's head. */
  around(up: number, down: number): [number, number] {
    let [top, bottom] = this.near(up, down) as [number, number];
    bottom = this.down(bottom);
    let next: number | undefined;
    while (!this.pinned.has(top) && (next = this.above(top)) !== undefined) top = next;
    return [top, bottom];
  }

  /**
   * Collapse Linear Branches' runs (IntelliJ's `COLLAPSE_ALL`): from each commit left shown, top
   * down. Joined down alone: up finds nothing more from there (none in 200,000 random graphs of 3
   * to 9 commits: a claim, not a proof).
   */
  private *all(): Generator<[number, number]> {
    const hidden = new Set<number>();
    for (let up = 0; up < this.parents.length; up++) {
      if (hidden.has(up)) continue;
      const short = this.below(up);
      if (short === undefined) continue;
      const down = this.down(short);
      // A commit and its one parent: nothing between them.
      if (down === short && (this.parents[up] as number[]).length === 1) continue;
      for (const row of this.between(up, down)) hidden.add(row);
      yield [up, down];
    }
  }

  /** Whether what's between is still a run: nothing leaves it since, a new branch or its head. */
  private closed(up: number, middle: readonly number[]): boolean {
    const own = new Set(middle);
    return middle.every(
      (row) =>
        !this.pinned.has(row) &&
        (this.children[row] as number[]).every((child) => child === up || own.has(child)),
    );
  }

  /**
   * What's hidden with some runs folded, the first given first, and with `all`, all but those
   * opened, by their tops. One that overlaps those before it is left out.
   */
  hide(
    folds: readonly (readonly [number, number])[],
    all: boolean,
    opened: ReadonlySet<number>,
  ): Hidden {
    const hidden = new Set<number>();
    const ends = new Set<number>();
    const dotted: (readonly [number, number])[] = [];
    const fold = (up: number, down: number) => {
      const middle = this.between(up, down);
      if (hidden.has(up) || hidden.has(down)) return;
      if (middle.some((row) => hidden.has(row) || ends.has(row))) return;
      if (!this.closed(up, middle)) return;
      for (const row of middle) hidden.add(row);
      ends.add(up).add(down);
      dotted.push([up, down]);
    };
    for (const [up, down] of folds) fold(up, down);
    if (all) for (const [up, down] of this.all()) if (!opened.has(up)) fold(up, down);
    return { hidden, dotted };
  }
}

export class GraphLayout {
  private readonly rows: number;
  private readonly index = new Map<string, number>();
  private readonly edges: GraphEdge[] = [];
  /** Each row's edges to its children, then to its parents, as ids in `edges`. */
  private readonly adjacent: number[][];
  /** Each row's parents' edges' ids, in the order of its parents. */
  private readonly downEdges: number[][];
  /** The whole graph's layout indexes, by its rows; a row shown is `whole[row]` there. */
  private readonly layoutIndex: Int32Array;
  private readonly whole: number[] = [];
  /** The whole graph's commits. */
  private readonly hashes: readonly string[];
  /** The heads, by their rows in the whole graph. */
  private readonly heads: number[] = [];
  private readonly headIndexes: number[] = [];
  private readonly bestRefs = new Map<number, { kind: number; name: string }>();
  /** The edges passing each block's first row. */
  private readonly blocks: number[][] = [];
  private readonly sorted = new Map<number, Element[]>();
  private readonly printed = new Map<number, GraphRow>();
  private readonly longEdgeSize: number;
  private readonly visiblePartSize: number;
  private readonly edgeWithArrowSize: number;
  /** The commits shown, in their order: all, unless some are folded. */
  readonly shown: readonly string[];
  private readonly branches: LinearBranches;
  private readonly lines = new Map<number, { line?: Fold }>();

  constructor(commits: readonly GraphCommit[], showLongEdges = false, folding: Folding = UNFOLDED) {
    this.longEdgeSize = showLongEdges ? VERY_LONG_EDGE_SIZE : LONG_EDGE_SIZE;
    this.visiblePartSize = showLongEdges ? VERY_LONG_EDGE_PART_SIZE : LONG_EDGE_PART_SIZE;
    this.edgeWithArrowSize = showLongEdges ? LONG_EDGE_SIZE : Number.MAX_SAFE_INTEGER;

    this.hashes = commits.map((commit) => commit.hash);
    // The whole graph: each commit's parents by row (-1, one not in the graph), and children.
    const rowOf = new Map<string, number>();
    commits.forEach((commit, i) => rowOf.set(commit.hash, i));
    const parents = commits.map((commit, i) =>
      // A parent listed before its child would be drawn upwards: git's orders don't (measured in
      // git's documentation of --date-order and --topo-order), so it's left out.
      commit.parents.map((p) => rowOf.get(p) ?? -1).filter((down) => down === -1 || down > i),
    );
    const inGraph = parents.map((rows) => rows.filter((down) => down !== -1));
    const children = commits.map((): number[] => []);
    inGraph.forEach((rows, i) => {
      for (const down of rows) (children[down] as number[]).push(i);
    });

    const refs = commits.map((commit) => parseRefs(commit.refs));
    const candidates: number[] = [];
    const pinned = new Set<number>();
    commits.forEach((_, i) => {
      const own = refs[i] as { kind: number; name: string }[];
      if (own.length > 0)
        this.bestRefs.set(
          i,
          own.reduce((a, b) => (compareRefs(b, a) < 0 ? b : a)),
        );
      if (own.length > 0 || (children[i] as number[]).length === 0) candidates.push(i);
      // A branch's head, HEAD's included, as IntelliJ's `VcsRefType.isBranch`: not a tag's.
      if (own.some((ref) => ref.kind !== TAG && ref.kind !== OTHER)) pinned.add(i);
    });
    // IntelliJ's HeadCommitsComparator: those with a ref by it, then those without by row.
    candidates.sort((a, b) => {
      const ra = this.bestRefs.get(a);
      const rb = this.bestRefs.get(b);
      if (!ra || !rb) return ra ? -1 : rb ? 1 : a - b;
      return compareRefs(ra, rb);
    });
    this.layoutIndex = new Int32Array(commits.length);
    let current = 1;
    for (const head of candidates) {
      if (this.layoutIndex[head] !== 0) continue;
      this.heads.push(head);
      this.headIndexes.push(current);
      const stack = [head];
      while (stack.length > 0) {
        const node = stack.at(-1) as number;
        const first = this.layoutIndex[node] === 0;
        if (first) this.layoutIndex[node] = current;
        const next = (inGraph[node] as number[]).find((down) => this.layoutIndex[down] === 0);
        if (next === undefined) {
          if (first) current++;
          stack.pop();
        } else stack.push(next);
      }
    }

    // The rows shown, and their edges.
    this.branches = new LinearBranches(inGraph, children, pinned);
    const rows = folding.folds.toReversed().flatMap(([a, b]): [number, number][] => {
      const [up, down] = [rowOf.get(a), rowOf.get(b)];
      return up === undefined || down === undefined ? [] : [[up, down]];
    });
    const opened = new Set(folding.opened.map((hash) => rowOf.get(hash) ?? -1));
    const { hidden, dotted } = this.branches.hide(rows, folding.all, opened);
    const shownRow = new Map<number, number>();
    commits.forEach((commit, i) => {
      if (hidden.has(i)) return;
      shownRow.set(i, this.whole.push(i) - 1);
      this.index.set(commit.hash, shownRow.get(i) as number);
    });
    this.shown = this.whole.map((i) => (commits[i] as GraphCommit).hash);
    this.rows = this.whole.length;
    this.adjacent = this.whole.map((): number[] => []);
    this.downEdges = this.whole.map((): number[] => []);
    const dottedFrom = new Map<number, number[]>();
    for (const [up, down] of dotted) dottedFrom.set(up, [...(dottedFrom.get(up) ?? []), down]);
    this.whole.forEach((i, row) => {
      const add = (down: number, isDotted: boolean) => {
        const id =
          this.edges.push(isDotted ? { up: row, down, dotted: true } : { up: row, down }) - 1;
        (this.downEdges[row] as number[]).push(id);
        if (down !== -1) (this.adjacent[down] as number[]).push(id);
      };
      for (const down of parents[i] as number[]) {
        if (down === -1) add(-1, false);
        else if (!hidden.has(down)) add(shownRow.get(down) as number, false);
      }
      for (const down of dottedFrom.get(i) ?? []) add(shownRow.get(down) as number, true);
    });
    this.whole.forEach((_, row) =>
      (this.adjacent[row] as number[]).push(...(this.downEdges[row] as number[])),
    );

    // The edges passing each block's first row: up < row < down.
    const passing = new Set<number>();
    for (let row = 0; row < this.rows; row++) {
      if (row > 0) {
        for (const id of this.downEdges[row - 1] as number[]) {
          if ((this.edges[id] as GraphEdge).down !== -1) passing.add(id);
        }
        for (const id of this.adjacent[row] as number[]) {
          if ((this.edges[id] as GraphEdge).down === row) passing.delete(id);
        }
      }
      if (row % BLOCK === 0) this.blocks.push([...passing]);
    }
  }

  /** A commit's row, if it's in the graph. */
  rowOf(hash: string): number | undefined {
    return this.index.get(hash);
  }

  /** The run of commits an edge that can be folded is in: what folding it hides. */
  around([up, down]: Fold): Fold {
    const row = (hash: string) => this.whole[this.index.get(hash) as number] as number;
    const [top, bottom] = this.branches.around(row(up), row(down));
    return [this.hashes[top] as string, this.hashes[bottom] as string];
  }

  /** Whether an edge is in the same run as one that can be folded, by the commits it joins. */
  run(line: Fold): (edge: Fold) => boolean {
    const [top, bottom] = this.around(line);
    const row = (hash: string) => this.whole[this.index.get(hash) as number] as number;
    const middle = new Set(
      this.branches.between(row(top), row(bottom)).map((i) => this.hashes[i] as string),
    );
    return ([up, down]) => (up === top || middle.has(up)) && (down === bottom || middle.has(down));
  }

  /** What a click on an edge folds or opens, as an element says it; nothing for some. */
  private line(id: number): { line?: Fold } {
    let found = this.lines.get(id);
    if (!found) {
      const { up, down, dotted } = this.edges[id] as GraphEdge;
      const whole = (row: number) => this.whole[row] as number;
      const does =
        down !== -1 && (dotted === true || this.branches.foldable(whole(up), whole(down)));
      found = does ? { line: [this.shown[up] as string, this.shown[down] as string] } : {};
      this.lines.set(id, found);
    }
    return found;
  }

  /** What a row draws. */
  row(row: number): GraphRow {
    let printed = this.printed.get(row);
    if (!printed) {
      printed = this.print(row);
      this.printed.set(row, printed);
    }
    return printed;
  }

  private li(row: number): number {
    return this.layoutIndex[this.whole[row] as number] as number;
  }

  /** A commit's colour id: its head's ref's on the head's own line, else its layout index. */
  private nodeColor(node: number): number {
    const index = this.li(node);
    let lo = 0;
    let hi = this.headIndexes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.headIndexes[mid] as number) <= index) lo = mid;
      else hi = mid - 1;
    }
    const head = this.heads[lo] as number;
    if (this.layoutIndex[head] !== index) return index;
    const ref = this.bestRefs.get(head);
    return ref ? javaHash(ref.name) : 0;
  }

  private edgeColor(id: number): number {
    const { up, down } = this.edges[id] as GraphEdge;
    if (down === -1) return this.nodeColor(up);
    return this.li(up) >= this.li(down) ? this.nodeColor(up) : this.nodeColor(down);
  }

  /** The edges passing a row: up < row < down. */
  private passing(row: number): number[] {
    const block = Math.floor(row / BLOCK);
    const set = new Set(this.blocks[block]);
    for (let r = block * BLOCK + 1; r <= row; r++) {
      for (const id of this.downEdges[r - 1] as number[]) {
        if ((this.edges[id] as GraphEdge).down !== -1) set.add(id);
      }
      for (const id of this.adjacent[r] as number[]) {
        if ((this.edges[id] as GraphEdge).down === r) set.delete(id);
      }
    }
    return [...set];
  }

  private visible(id: number, row: number): boolean {
    const { up, down } = this.edges[id] as GraphEdge;
    return down - up < this.longEdgeSize || Math.min(row - up, down - row) <= this.visiblePartSize;
  }

  /** IntelliJ's `getArrowType`. */
  private arrow(id: number, row: number): Direction | undefined {
    const { up, down } = this.edges[id] as GraphEdge;
    if (down === -1) return up === row - 1 ? 'down' : undefined;
    const size = down - up;
    const upOffset = row - up;
    const downOffset = down - row;
    if (size >= this.longEdgeSize) {
      if (upOffset === this.visiblePartSize) return 'down';
      if (downOffset === this.visiblePartSize) return 'up';
    }
    if (size >= this.edgeWithArrowSize) {
      if (upOffset === 1) return 'down';
      if (downOffset === 1) return 'up';
    }
    return undefined;
  }

  /** The commit an edge leads to, up or down, as an element says it. */
  private leads(id: number, direction: Direction): { leads?: string } {
    const { up, down } = this.edges[id] as GraphEdge;
    const hash = this.shown[direction === 'up' ? up : down];
    return hash === undefined ? {} : { leads: hash };
  }

  /** A row's elements in their order: IntelliJ's `getSortedVisibleElementsInRow`. */
  private elements(row: number): Element[] {
    let found = this.sorted.get(row);
    if (found) return found;
    found = [{ node: row }];
    for (const id of this.passing(row)) if (this.visible(id, row)) found.push({ edge: id });
    // A parent not in the graph: an arrow in the row below.
    if (row > 0) {
      for (const id of this.downEdges[row - 1] as number[]) {
        if ((this.edges[id] as GraphEdge).down === -1) found.push({ edge: id });
      }
    }
    found.sort((a, b) => compareElements(a, b, this.edges, (row) => this.li(row)));
    this.sorted.set(row, found);
    return found;
  }

  /** Where each element of a row is, by its key, for the rows beside it. */
  private positions(row: number): Map<string, number> | undefined {
    if (row < 0 || row >= this.rows) return undefined;
    return new Map(
      this.elements(row).map((e, i) => [
        'edge' in e ? `e${String(e.edge)}` : `n${String(e.node)}`,
        i,
      ]),
    );
  }

  /** IntelliJ's `getPrintElements`. */
  private print(row: number): GraphRow {
    const above = this.positions(row - 1);
    const below = this.positions(row + 1);
    const end = (id: number, direction: Direction): number | undefined => {
      const where = direction === 'up' ? above : below;
      if (!where) return undefined;
      const own = where.get(`e${String(id)}`);
      if (own !== undefined) return own;
      const { up, down } = this.edges[id] as GraphEdge;
      const node = direction === 'up' ? up : down;
      return node === -1 ? undefined : where.get(`n${String(node)}`);
    };
    const elements: PrintElement[] = [];
    const nodes: PrintElement[] = [];
    let position = 0;
    let width = 0;
    this.elements(row).forEach((element, at) => {
      width = Math.max(width, at + 1);
      if ('node' in element) {
        position = at;
        nodes.push({ kind: 'node', position: at, color: this.nodeColor(row) });
        for (const id of this.adjacent[row] as number[]) {
          const arrow = this.arrow(id, row);
          for (const direction of ['down', 'up'] as const) {
            const to = end(id, direction);
            if (to === undefined) continue;
            width = Math.max(width, to + 1);
            elements.push({
              kind: 'edge',
              position: at,
              to,
              direction,
              arrow: arrow === direction,
              color: this.edgeColor(id),
              dotted: (this.edges[id] as GraphEdge).dotted === true,
              ...this.line(id),
            });
          }
        }
        return;
      }
      const id = element.edge;
      const arrow = this.arrow(id, row);
      for (const direction of ['down', 'up'] as const) {
        const to = end(id, direction);
        const color = this.edgeColor(id);
        if (to !== undefined) {
          width = Math.max(width, to + 1);
          elements.push({
            kind: 'edge',
            position: at,
            to,
            direction,
            arrow: arrow === direction,
            ...(arrow === direction ? this.leads(id, direction) : {}),
            color,
            dotted: (this.edges[id] as GraphEdge).dotted === true,
            ...this.line(id),
          });
        } else {
          // Its end isn't in the next row: it's cut here, where its arrow is.
          elements.push({
            kind: 'terminal',
            position: at,
            direction,
            ...this.leads(id, direction),
            color,
          });
        }
      }
    });
    return { elements: [...elements, ...nodes], position, width };
  }
}
