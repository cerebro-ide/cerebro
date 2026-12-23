import { describe, expect, it } from 'vitest';
import {
  LinearBranches,
  UNFOLDED,
  colorToken,
  compareElements,
  GraphLayout,
  javaHash,
  type PrintElement,
} from '../src/log-graph.js';

const c = (hash: string, parents: string[] = [], refs: string[] = []) => ({ hash, parents, refs });

/** A row's elements, shortened: `n0` a node at 0, `d0>1` a line down from 0 to 1, `T0v` a cut one. */
const shape = (elements: PrintElement[]) =>
  elements.map((e) =>
    e.kind === 'node'
      ? `n${String(e.position)}`
      : e.kind === 'terminal'
        ? `T${String(e.position)}${e.direction === 'down' ? 'v' : '^'}`
        : `${e.direction === 'down' ? 'd' : 'u'}${String(e.position)}>${String(e.to)}${e.arrow ? '!' : ''}${e.dotted ? '.' : ''}`,
  );

describe('the Log’s graph, as IntelliJ’s', () => {
  it('hashes a ref’s name as Java does, and goes round the theme’s eight colours', () => {
    // "main".hashCode() in Java.
    expect(javaHash('main')).toBe(3343801);
    // Past an int, wrapped as Java's: this one is Integer.MIN_VALUE.
    expect(javaHash('polygenelubricants')).toBe(-2147483648);
    // Ids 1 to 8 are the theme's eight, DefaultColorGenerator's first.
    expect([1, 2, 8, 9, 0, -1].map(colorToken)).toEqual([0, 1, 7, 0, 7, 6]);
  });

  it('runs a line of commits down one column, in its head’s ref’s colour', () => {
    const layout = new GraphLayout([
      c('c', ['b'], ['HEAD -> refs/heads/main']),
      c('b', ['a']),
      c('a'),
    ]);
    const main = javaHash('main');
    expect(shape(layout.row(0).elements)).toEqual(['d0>0', 'n0']);
    expect(shape(layout.row(1).elements)).toEqual(['u0>0', 'd0>0', 'n0']);
    expect(shape(layout.row(2).elements)).toEqual(['u0>0', 'n0']);
    expect(layout.row(1).elements.every((e) => e.color === main)).toBe(true);
    expect(layout.row(1)).toMatchObject({ position: 0, width: 1 });
    expect(layout.rowOf('b')).toBe(1);
    expect(layout.rowOf('z')).toBeUndefined();
  });

  it('keeps the main line in the first column and a merged branch’s beside it, in a colour of its own', () => {
    // M merges side's B into main; C is main's before it; both from A. By date: M, C, B, A.
    const layout = new GraphLayout([
      c('m', ['c', 'b'], ['HEAD -> refs/heads/main']),
      c('c', ['a']),
      c('b', ['a'], ['refs/heads/side']),
      c('a'),
    ]);
    expect(shape(layout.row(0).elements)).toEqual(['d0>0', 'd0>1', 'n0']);
    // C on main's line; the edge from M to B passes it on the right, up to M.
    expect(shape(layout.row(1).elements)).toEqual(['u0>0', 'd0>0', 'd1>1', 'u1>0', 'n0']);
    // B, under M's second line; main's line passes it on the left.
    expect(shape(layout.row(2).elements)).toEqual(['d0>0', 'u0>0', 'u1>1', 'd1>0', 'n1']);
    expect(shape(layout.row(3).elements)).toEqual(['u0>0', 'u0>1', 'n0']);
    // Main's in main's colour; side's line, walked second, in its layout index (2), as IntelliJ
    // colours a line that isn't its head's own.
    const main = javaHash('main');
    const node = (row: number) => layout.row(row).elements.find((e) => e.kind === 'node');
    expect([0, 1, 2, 3].map((row) => node(row)?.color)).toEqual([main, main, 2, main]);
    expect(layout.row(0).elements.map((e) => e.color)).toEqual([main, 2, main]);
  });

  it('puts the line of the head with the most important ref first: origin/main before a branch', () => {
    // X (a feature branch) is newer than Y (origin/main); both from Z.
    const layout = new GraphLayout([
      c('x', ['z'], ['refs/heads/feature']),
      c('y', ['z'], ['refs/remotes/origin/main']),
      c('z'),
    ]);
    // X's line runs to the second column, as Y's takes the first.
    expect(shape(layout.row(0).elements)).toEqual(['d0>1', 'n0']);
    expect(shape(layout.row(1).elements)).toEqual(['d0>0', 'd1>0', 'u1>0', 'n0']);
    expect(layout.row(1).position).toBe(0);
  });

  it('cuts an edge of 30 rows or more down to its ends, with arrows, as IntelliJ’s', () => {
    // T's first parent is 40 rows below; a line of 39 commits runs between.
    const between = Array.from({ length: 39 }, (_, i) =>
      c(`c${String(i + 1)}`, [i === 38 ? 'base' : `c${String(i + 2)}`]),
    );
    const commits = [c('t', ['base'], ['refs/heads/main']), ...between, c('base')];
    const layout = new GraphLayout(commits);
    // Main's line, so the first column, the 39 commits beside it. Shown the row after its top,
    // cut there with an arrow down; again the row before its bottom, with an arrow up.
    expect(shape(layout.row(1).elements)).toEqual(['T0v', 'u0>0', 'd1>0', 'n1']);
    expect(shape(layout.row(39).elements)).toEqual(['d0>0', 'T0^', 'u1>0', 'd1>0', 'n1']);
    // In between, the commits move into the column it frees.
    expect(shape(layout.row(2).elements)).toEqual(['u0>1', 'd0>0', 'n0']);
    // Not in between: the row is as wide as its own line.
    expect(layout.row(20).width).toBe(1);
    // Long Edges: drawn whole, with arrows beside its ends.
    const whole = new GraphLayout(commits, true);
    expect(whole.row(20).width).toBe(2);
    expect(shape(whole.row(1).elements).some((e) => e.endsWith('!'))).toBe(true);
    expect(shape(whole.row(39).elements).some((e) => e.endsWith('!'))).toBe(true);
    expect(shape(whole.row(20).elements).some((e) => e.endsWith('!'))).toBe(false);
  });

  it('ends a line to a parent not in the graph with an arrow in the row below', () => {
    const layout = new GraphLayout([c('a', ['b', 'gone']), c('b')]);
    expect(shape(layout.row(0).elements)).toEqual(['d0>0', 'd0>1', 'n0']);
    expect(shape(layout.row(1).elements)).toEqual(['u0>0', 'T1v', 'u1>0', 'n0']);
  });

  it('orders the columns by layout index: heads walked by their refs’ kinds, first parents first', () => {
    // Heads by IntelliJ's branch layout comparator: y (a remote branch), m (a local branch), z (a
    // tag), g (HEAD), w (another ref); main, at base, has children. Walked: y and base take 1;
    // m and p 2, q 3 (m's second parent); z 4; g 5; w 6.
    const layout = new GraphLayout([
      c('w', ['base'], ['refs/stash']),
      c('z', ['base'], ['tag: refs/tags/v2']),
      c('m', ['p', 'q'], ['refs/heads/feature']),
      c('y', ['base'], ['refs/remotes/origin/feature2']),
      c('g', ['gone', 'base'], ['HEAD']),
      c('p', ['base']),
      c('q', ['base']),
      c('base', [], ['refs/heads/main']),
    ]);
    const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((row) => shape(layout.row(row).elements).join(' '));
    expect(rows).toEqual([
      'd0>1 n0',
      'd0>1 d1>2 u1>0 n0',
      'd0>1 d0>2 d1>3 u1>0 d2>4 u2>1 n0',
      // y, index 1, before every line passing it: m's two (2, 3), z's (4), w's (6).
      'd0>0 d1>1 u1>0 d2>2 u2>0 d3>3 u3>1 d4>5 u4>2 n0',
      'd0>0 u0>0 d1>1 u1>1 d2>2 u2>2 d3>3 u3>3 d4>5 d4>4 d5>6 u5>4 n4',
      // p (2) after y's line (1), before q's (3); g's parent not in the graph cut with an arrow.
      'd0>0 u0>0 u1>1 d1>1 d2>2 u2>2 d3>3 u3>3 d4>4 u4>4 T5v u5>4 d6>5 u6>5 n1',
      'd0>0 u0>0 d1>0 u1>1 u2>2 d2>0 d3>0 u3>3 d4>0 u4>4 d5>0 u5>6 n2',
      'u0>5 u0>3 u0>0 u0>4 u0>1 u0>2 n0',
    ]);
  });

  it('compares a row’s elements as IntelliJ’s comparator, each way round', () => {
    // Rows 0 to 6, their layout indexes; edges: 0 (0 to 5), 1 (0 to 6), 2 (1 to 4), 3 (2 to a
    // parent not in the graph), 4 (3 to another).
    const li = [1, 2, 3, 2, 1, 1, 3];
    const edges = [
      { up: 0, down: 5 },
      { up: 0, down: 6 },
      { up: 1, down: 4 },
      { up: 2, down: -1 },
      { up: 3, down: -1 },
    ];
    const cmp = (a: { node: number } | { edge: number }, b: { node: number } | { edge: number }) =>
      Math.sign(compareElements(a, b, edges, (row) => li[row] as number));
    // An edge against a commit: by its ends' greater index (3 against 2), or by row when equal.
    expect([cmp({ edge: 1 }, { node: 3 }), cmp({ node: 3 }, { edge: 1 })]).toEqual([1, -1]);
    expect([cmp({ edge: 0 }, { node: 4 }), cmp({ node: 4 }, { edge: 0 })]).toEqual([-1, 1]);
    // A cut edge against a commit, by its own commit's index.
    expect([cmp({ edge: 3 }, { node: 1 }), cmp({ node: 1 }, { edge: 3 })]).toEqual([1, -1]);
    // Two edges from one commit: the nearer end's commit against the other.
    expect([cmp({ edge: 0 }, { edge: 1 }), cmp({ edge: 1 }, { edge: 0 })]).toEqual([-1, 1]);
    // From different commits: the lower top's against the other's top.
    expect([cmp({ edge: 1 }, { edge: 2 }), cmp({ edge: 2 }, { edge: 1 })]).toEqual([1, -1]);
    // Cut edges, against each other and another, by their commits' indexes.
    expect([cmp({ edge: 3 }, { edge: 4 }), cmp({ edge: 4 }, { edge: 3 })]).toEqual([1, -1]);
    expect([cmp({ edge: 3 }, { edge: 2 }), cmp({ edge: 2 }, { edge: 3 })]).toEqual([1, -1]);
  });

  it('takes a head’s best ref, puts heads without refs last, and leaves out a parent listed above', () => {
    const layout = new GraphLayout([
      // No ref: after those with one, whatever its row.
      c('loose', ['base']),
      // Three refs: alpha's taken, as IntelliJ's best ref, and the line coloured by it.
      c('x', ['base'], ['refs/heads/zeta', 'refs/heads/alpha', 'refs/heads/beta']),
      c('loose2', ['base']),
      // Its parent is listed above it: no edge to it, as git's orders never do this.
      c('base', ['x']),
    ]);
    const node = (row: number) => layout.row(row).elements.find((e) => e.kind === 'node');
    expect(node(1)?.color).toBe(javaHash('alpha'));
    expect(layout.row(1).position).toBe(0);
    expect(shape(layout.row(3).elements)).not.toContain('d0>0');
    // The heads without refs: walked after x, in their rows' order (indexes 2 and 3), so to its
    // right: x's line first, loose's second, loose2 third.
    expect(shape(layout.row(1).elements)).toEqual(['d0>0', 'd1>1', 'u1>0', 'n0']);
    expect(shape(layout.row(2).elements)).toEqual(['d0>0', 'u0>0', 'd1>0', 'u1>1', 'd2>0', 'n2']);
  });

  it('draws an edge of 1000 rows or more whole for 250 rows at each end, with Long Edges', () => {
    const between = Array.from({ length: 1099 }, (_, i) =>
      c(`c${String(i + 1)}`, [i === 1098 ? 'base' : `c${String(i + 2)}`]),
    );
    const layout = new GraphLayout(
      [c('t', ['base'], ['refs/heads/main']), ...between, c('base')],
      true,
    );
    expect(layout.row(5).width).toBe(2);
    expect(shape(layout.row(1).elements)).toContain('d0>0!');
    expect(shape(layout.row(250).elements)).toContain('T0v');
    expect(layout.row(600).width).toBe(1);
    expect(shape(layout.row(850).elements)).toContain('T0^');
  });

  it('finds the edges passing a row far from the last block’s start', () => {
    // A side line from row 0 to row 200, past several of the blocks it keeps.
    const main = Array.from({ length: 200 }, (_, i) =>
      c(`m${String(i)}`, [i === 199 ? 'base' : `m${String(i + 1)}`]),
    );
    const layout = new GraphLayout(
      [c('top', ['m0', 'base'], ['refs/heads/main']), ...main, c('base')],
      true,
    );
    for (const row of [1, 63, 64, 65, 130, 199]) expect(layout.row(row).width).toBe(2);
  });
});

describe('Collapse Linear Branches, as IntelliJ’s', () => {
  /** Each row's children, from their parents. */
  const childrenOf = (parents: number[][]) => {
    const children = parents.map((): number[] => []);
    parents.forEach((rows, i) => {
      for (const row of rows) children[row]?.push(i);
    });
    return children;
  };
  const collapse = (parents: number[][], pinned: number[]) => {
    const { hidden, dotted } = new LinearBranches(
      parents,
      childrenOf(parents),
      new Set(pinned),
    ).hide([], true, new Set());
    return { hidden: [...hidden].sort((a, b) => a - b), dotted };
  };

  it('hides a line of commits between its head and its end', () => {
    expect(collapse([[1], [2], [3], []], [0])).toEqual({ hidden: [1, 2], dotted: [[0, 3]] });
  });

  it('keeps a branch’s head: a line is hidden up to it, and from it no further', () => {
    expect(collapse([[1], [2], [3], []], [0, 2])).toEqual({ hidden: [1], dotted: [[0, 2]] });
  });

  it('hides a merge’s two sides, both short, down to where they meet', () => {
    // M (0) merges C (1) and B (2), both from A (3).
    expect(collapse([[1, 2], [3], [3], []], [0])).toEqual({ hidden: [1, 2], dotted: [[0, 3]] });
  });

  it('keeps a merge whose side is too long for a fragment, and hides the side’s line alone', () => {
    // M (0) merges 1 to 9, a line from A (10): ten commits and more between M and A.
    const parents = [[10, 1], [2], [3], [4], [5], [6], [7], [8], [9], [10], []];
    expect(collapse(parents, [0])).toEqual({
      hidden: [2, 3, 4, 5, 6, 7, 8],
      dotted: [[1, 9]],
    });
  });

  it('keeps a merge whose side has a branch’s head, or a commit without parents', () => {
    expect(collapse([[1, 2], [3], [3], []], [0, 1])).toEqual({ hidden: [], dotted: [] });
    expect(collapse([[1, 2], [3], [], []], [0])).toEqual({ hidden: [], dotted: [] });
  });

  it('shows the commits left, joined by dotted edges, laid out as the whole graph', () => {
    // b's tag doesn't keep it: tags aren't branches' heads, as IntelliJ's.
    const commits = [
      c('d', ['c'], ['HEAD -> refs/heads/main']),
      c('c', ['b']),
      c('b', ['a'], ['tag: refs/tags/v1']),
      c('a'),
    ];
    const layout = new GraphLayout(commits, false, { ...UNFOLDED, all: true });
    expect(layout.shown).toEqual(['d', 'a']);
    expect(layout.rowOf('a')).toBe(1);
    expect(layout.rowOf('b')).toBeUndefined();
    expect(shape(layout.row(0).elements)).toEqual(['d0>0.', 'n0']);
    expect(shape(layout.row(1).elements)).toEqual(['u0>0.', 'n0']);
    // On main's line still: its colour.
    expect(layout.row(1).elements.every((e) => e.color === javaHash('main'))).toBe(true);
    // Not collapsed: all of them.
    expect(new GraphLayout(commits).shown).toEqual(['d', 'c', 'b', 'a']);
  });

  /** What a click on each of a row's lines would do: the commits each joins. */
  const lines = (layout: GraphLayout, row: number) =>
    layout
      .row(row)
      .elements.flatMap((e) => (e.kind === 'edge' && e.line ? [e.line.join('-')] : []));

  it('folds the run a line is in, up and down to a branch’s head, and says which lines are in one', () => {
    // side's head is in the middle: two runs, h to s and s to z.
    const commits = [
      c('h', ['a'], ['HEAD -> refs/heads/main']),
      c('a', ['b']),
      c('b', ['s']),
      c('s', ['x'], ['refs/heads/side']),
      c('x', ['z']),
      c('z'),
    ];
    const layout = new GraphLayout(commits);
    expect(lines(layout, 1)).toEqual(['h-a', 'a-b']);
    for (const line of [
      ['h', 'a'],
      ['a', 'b'],
      ['b', 's'],
    ] as const) {
      expect(layout.around(line)).toEqual(['h', 's']);
    }
    expect(layout.around(['x', 'z'])).toEqual(['s', 'z']);
    const folded = new GraphLayout(commits, false, { ...UNFOLDED, folds: [['h', 's']] });
    expect(folded.shown).toEqual(['h', 's', 'x', 'z']);
    // Dotted, it's opened by a click.
    expect(shape(folded.row(0).elements)).toEqual(['d0>0.', 'n0']);
    expect(lines(folded, 0)).toEqual(['h-s']);
  });

  it('folds a merge’s side from a line of it, and from one in it a longer run', () => {
    const merge = [
      c('m', ['c', 'b'], ['HEAD -> refs/heads/main']),
      c('c', ['a']),
      c('b', ['a']),
      c('a', ['z']),
      c('z'),
    ];
    const layout = new GraphLayout(merge);
    expect(layout.around(['b', 'a'])).toEqual(['m', 'z']);
    // From below it, up past both sides.
    expect(layout.around(['a', 'z'])).toEqual(['m', 'z']);
    // The lines in it, those of both sides, for the pointer on one.
    const within = layout.run(['b', 'a']);
    expect(within(['m', 'c']) && within(['c', 'a']) && within(['a', 'z'])).toBe(true);
    expect(within(['z', 'y']) || within(['x', 'm'])).toBe(false);
    // The merge alone, its one run: nothing joins it further.
    const alone = new GraphLayout(merge.slice(0, 3).concat(c('a')));
    expect(lines(alone, 2)).toContain('b-a');
    expect(alone.around(['c', 'a'])).toEqual(['m', 'a']);
  });

  it('has no line to fold where nothing’s between: two commits, or two branches’ heads', () => {
    expect(lines(new GraphLayout([c('a', ['b']), c('b')]), 0)).toEqual([]);
    const heads = [c('a', ['b'], ['refs/heads/a']), c('b', ['c'], ['refs/heads/b']), c('c')];
    expect(lines(new GraphLayout(heads), 1)).toEqual([]);
    // Two branches from one commit: neither's line is in a run, from where they part.
    const apart = [
      c('p', ['r'], ['refs/heads/p']),
      c('q', ['r'], ['refs/heads/q']),
      c('r', ['gone']),
    ];
    expect(lines(new GraphLayout(apart), 0)).toEqual([]);
    // Too long a side for a fragment: no run from its start.
    const side = Array.from({ length: 12 }, (_, i) =>
      c(`s${String(i)}`, [i === 11 ? 'z' : `s${String(i + 1)}`]),
    );
    const long = new GraphLayout([c('m', ['s0', 'z'], ['refs/heads/m']), ...side, c('z')]);
    expect(lines(long, 0)).toEqual([]);
    expect(long.around(['s4', 's5'])).toEqual(['s0', 's11']);
  });

  it('opens one of all the runs folded, and folds one across another', () => {
    const commits = [
      c('h', ['a'], ['HEAD -> refs/heads/main']),
      c('a', ['s']),
      c('s', ['x'], ['refs/heads/side']),
      c('x', ['y']),
      c('y', ['z']),
      c('z'),
    ];
    const shown = (folding: object) =>
      new GraphLayout(commits, false, { ...UNFOLDED, ...folding }).shown.join('');
    expect(shown({ all: true })).toBe('hsz');
    expect(shown({ all: true, opened: ['h', 'gone'] })).toBe('hasz');
    // The latest wins over those it overlaps, or is among; one of commits gone isn't there.
    expect(
      shown({
        folds: [
          ['x', 'z'],
          ['s', 'y'],
        ],
      }),
    ).toBe('hasyz');
    expect(
      shown({
        folds: [
          ['s', 'z'],
          ['x', 'z'],
        ],
      }),
    ).toBe('hasxz');
    expect(shown({ all: true, folds: [['s', 'z']] })).toBe('hsz');
    expect(
      shown({
        folds: [
          ['x', 'gone'],
          ['gone', 'x'],
        ],
      }),
    ).toBe('hasxyz');
    // Not over a branch's head, nor a commit another branch starts at since.
    expect(shown({ folds: [['h', 'x']] })).toBe('hasxyz');
    const branched = [c('n', ['x'], ['refs/heads/new']), ...commits];
    expect(
      new GraphLayout(branched, false, { ...UNFOLDED, folds: [['s', 'z']] }).shown,
    ).toHaveLength(7);
  });
});
