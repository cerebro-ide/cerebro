// A checkbox by each of a file's changes, as in WebStorm's diffs from its Commit window: whether the
// change goes into the commit, partly where only some of its lines do; those left out are dimmed.
// Include Lines into Commit and Exclude Lines from Commit do the same for the lines selected.

import { RangeSet, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, type DecorationSet } from '@codemirror/view';
import type { CommitChange, Committing } from './commit-lines.js';
import { changeHas, type CommitLines } from './commit-lines.js';
import type { LineRange } from './compare.js';

/** What of a file goes into the commit, read reactively, and how it's changed. */
export interface CommitProps {
  committing: () => Committing;
  onCommitting: (committing: Committing) => void;
}

/** A change's checkbox: IntelliJ's name for it. */
export function commitCheck(goes: boolean | undefined): HTMLInputElement {
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'cerebro-commitCheck';
  check.ariaLabel = 'Include into commit';
  check.title = 'Include into commit';
  check.checked = goes === true;
  check.indeterminate = goes === undefined;
  // The keyboard stays in the editor.
  check.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  return check;
}

class Check extends GutterMarker {
  constructor(readonly goes: boolean | undefined) {
    super();
  }
  override eq(other: Check) {
    return other.goes === this.goes;
  }
  override toDOM() {
    return commitCheck(this.goes);
  }
}
const CHECKS = { in: new Check(true), out: new Check(false), partly: new Check(undefined) };
const LEFT_OUT = Decoration.line({ class: 'cm-diff-leftOut' });

/** A change as an editor shows it: on its line `at`, from 0, of the file's `lines`. */
export interface ShownChange {
  at: number;
  lines: CommitLines;
}

/** A diff's change by the lines it has as they are, or without any, by those it's in place of. */
export const linesOfChange = ({ start1, end1, start2, end2 }: LineRange): CommitLines =>
  start2 < end2
    ? { side: 'b', first: start2, last: end2 - 1 }
    : { side: 'a', first: start1, last: end1 - 1 };

/** Whether lines go into the commit: undefined where only some do. */
function going(changes: readonly CommitChange[], on: CommitLines): boolean | undefined {
  const each = changes
    .filter((change) => changeHas(change, on))
    .flatMap(({ goes, lines, start2 }) =>
      goes === undefined
        ? lines.filter((_, i) => on.first <= start2 + i && start2 + i <= on.last)
        : [goes],
    );
  return each.every((goes) => goes === each[0]) ? each[0] : undefined;
}

interface Checks {
  checks: RangeSet<Check>;
  out: DecorationSet;
}
const setChecks = StateEffect.define<Checks>();
const shown = StateField.define<Checks>({
  create: () => ({ checks: RangeSet.empty as RangeSet<Check>, out: Decoration.none }),
  update: (value, tr) =>
    tr.effects.reduce<Checks>(
      (v, e) => (e.is(setChecks) ? e.value : v),
      tr.docChanged
        ? { checks: value.checks.map(tr.changes), out: value.out.map(tr.changes) }
        : value,
    ),
  provide: (field) => EditorView.decorations.from(field, (v) => v.out),
});

/**
 * Shows each of `shows`' checkboxes, of the file's `changes`; `lineOf` is where a line of the file
 * as it is, from 0, is in the editor.
 */
export function showChecks(
  view: EditorView,
  shows: readonly ShownChange[],
  changes: readonly CommitChange[],
  lineOf: (line: number) => number,
): void {
  const { doc } = view.state;
  const start = (line: number) => doc.line(Math.min(line, doc.lines - 1) + 1).from;
  const checks = shows.map(({ at, lines }): Range<Check> => {
    const goes = going(changes, lines);
    return CHECKS[goes === undefined ? 'partly' : goes ? 'in' : 'out'].range(start(at));
  });
  const out = changes
    .filter(({ goes }) => goes === undefined)
    .flatMap(({ lines, start2 }) =>
      lines.flatMap((goes, i) => (goes ? [] : [LEFT_OUT.range(start(lineOf(start2 + i)))])),
    );
  view.dispatch({
    effects: setChecks.of({ checks: RangeSet.of(checks, true), out: Decoration.set(out, true) }),
  });
}

/** The checkboxes' gutter; `flip` is given the line, from 0, of the one clicked, and what it's to be. */
export function commitChecks(flip: (line: number, goes: boolean) => void): Extension {
  return [
    shown,
    gutter({
      class: 'cerebro-commitChecks',
      markers: (view) => view.state.field(shown).checks,
      initialSpacer: () => CHECKS.in,
      domEventHandlers: {
        click(view, line, event) {
          if (!(event.target instanceof HTMLInputElement)) return false;
          const { checks } = view.state.field(shown);
          checks.between(line.from, line.from, (_from, _to, check) => {
            // One partly in goes in whole, as a folder's checkbox.
            flip(view.state.doc.lineAt(line.from).number - 1, check.goes !== true);
          });
          // As it's shown again, not as the click left it.
          return true;
        },
      },
    }),
  ];
}
