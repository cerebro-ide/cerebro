// Move Statement for the languages whose statements are simply one after another where they are: a
// style sheet's rules and declarations, Python's statements. The whole ones the caret's line or the
// selection's lines touch swap with the one next to them in the same block, and stay in it: a
// function, a rule nested in another. IntelliJ's own movers for these weren't read (a claim that
// theirs do the same within a block; Python's also moves a statement out of its `if`, or into one).

import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { LineMover, type Lines } from './line-mover.js';

/** What holds statements in these languages' trees. */
const CONTAINERS = new Set(['StyleSheet', 'Block', 'Script', 'Body']);
/** The name of a statement, not of a brace, a colon or a semicolon between them. */
const NAMED = /^\w/;

const isUnit = (node: SyntaxNode) =>
  NAMED.test(node.name) && node.parent !== null && CONTAINERS.has(node.parent.name);

class SiblingMover extends LineMover {
  /** Moved within its block, it's indented as it was. */
  protected override readonly indentTarget = false;

  /** The lines a statement takes: Python's may end past its last line. */
  private linesOf(unit: SyntaxNode): Lines {
    const text = this.doc.sliceString(unit.from, unit.to).trimEnd();
    return { start: this.lineOf(unit.from), end: this.lineOf(unit.from + text.length) + 1 };
  }

  move(up: boolean): TransactionSpec | undefined {
    const chosen = this.selected();
    const text = this.doc.sliceString(this.lineStart(chosen.start), this.lineStart(chosen.end));
    // Blank lines move as lines.
    if (text.trim() === '') return this.selectedLines(up);
    const from = this.lineStart(chosen.start) + text.search(/\S/);
    const to = this.lineStart(chosen.start) + text.trimEnd().length;
    // The innermost block with statements that hold all of what's chosen.
    let unit: SyntaxNode = this.tree.resolveInner(from, 1);
    while (unit.parent && !(isUnit(unit) && unit.parent.to >= to)) unit = unit.parent;
    const container = unit.parent;
    if (!container) return this.selectedLines(up);
    /** The block's statements' lines, those that share one together. */
    const runs: Lines[] = [];
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (!isUnit(child)) continue;
      const lines = this.linesOf(child);
      const last = runs.at(-1);
      if (last && lines.start < last.end) last.end = Math.max(last.end, lines.end);
      else runs.push(lines);
    }
    const touched = runs.filter((run) => run.start < chosen.end && run.end > chosen.start);
    const [first, last] = [touched[0], touched.at(-1)] as [Lines, Lines];
    const other = runs[up ? runs.indexOf(first) - 1 : runs.indexOf(last) + 1];
    const moved = { start: first.start, end: last.end };
    if (!other || !this.inside(container, moved) || !this.inside(container, other))
      return undefined;
    return this.swap(moved, other);
  }

  /** Whether lines hold nothing of the block's own first line, or of its `}`. */
  private inside(container: SyntaxNode, lines: Lines): boolean {
    if (!container.parent) return true;
    const closed = container.lastChild?.name === '}';
    return (
      lines.start > this.lineOf(container.from) &&
      (!closed || lines.end <= this.lineOf(container.to))
    );
  }
}

/** The change Move Statement Up (or Down) makes in a style sheet or in Python. */
export const moveSiblingStatement = (state: EditorState, up: boolean) =>
  new SiblingMover(state).move(up);
