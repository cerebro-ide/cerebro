// Which lines a test run ran, as WebStorm shows them after Run with Coverage (from memory, a claim):
// a bar beside the line numbers, green where a line ran, yellow where one of its branches wasn't
// taken, red where it didn't run. Only a line that's still as it ran has one: one edited since, by
// whomever, says nothing until the next run.

import { RangeSet, StateField, Text, type EditorState, type Extension } from '@codemirror/state';
import { gutter, GutterMarker } from '@codemirror/view';
import { compare } from './compare.js';

/** The lines with code of a file, from 0, and its text, as they ran. */
export interface LineCoverage {
  text: string;
  covered: readonly number[];
  /** Run, with a branch not taken. */
  partial: readonly number[];
  missed: readonly number[];
}

const TITLES = {
  covered: 'Covered by the tests',
  partial: 'Covered, but for a branch not taken',
  missed: 'Not covered by the tests',
} as const;
const KINDS = ['covered', 'partial', 'missed'] as const;

class CoverageMarker extends GutterMarker {
  constructor(readonly kind: (typeof KINDS)[number]) {
    super();
  }

  override toDOM(): Node {
    const bar = document.createElement('span');
    bar.className = `cerebro-coverage__line cerebro-coverage__line--${this.kind}`;
    bar.title = TITLES[this.kind];
    return bar;
  }
}

const MARKERS = {
  covered: new CoverageMarker('covered'),
  partial: new CoverageMarker('partial'),
  missed: new CoverageMarker('missed'),
};

type Marks = RangeSet<GutterMarker>;

/** The marks of the lines that are still as they ran, wherever they are by now. */
function marksOf(state: EditorState, coverage: LineCoverage): Marks {
  const ran = Text.of(coverage.text.split(/\r\n?|\n/));
  const kinds = new Map(KINDS.flatMap((kind) => coverage[kind].map((line) => [line, kind])));
  const changes = compare(ran, state.doc, 'none', 'lines');
  const marks = [];
  let next = 0;
  /** How much further down a line is than it was. */
  let moved = 0;
  for (let line = 0; line < ran.lines; line++) {
    for (let at = changes[next]; at && at.end1 <= line; at = changes[++next]) {
      moved = at.end2 - at.end1;
    }
    const kind = kinds.get(line);
    const changed = changes[next];
    if (!kind || (changed && changed.start1 <= line)) continue;
    marks.push(MARKERS[kind].range(state.doc.line(line + moved + 1).from));
  }
  return RangeSet.of(marks);
}

/** The gutter of a file's coverage. */
export function lineCoverage(coverage: LineCoverage): Extension {
  const marks = StateField.define<Marks>({
    create: (state) => marksOf(state, coverage),
    update(value, tr) {
      if (!tr.docChanged) return value;
      const kept = [];
      let last = -1;
      const at = value.iter();
      while (at.value) {
        const line = tr.state.doc.lineAt(tr.changes.mapPos(at.from, 1));
        if (line.from !== last && line.text === tr.startState.doc.lineAt(at.from).text) {
          last = line.from;
          kept.push(at.value.range(line.from));
        }
        at.next();
      }
      return RangeSet.of(kept);
    },
  });
  return [
    marks,
    gutter({
      class: 'cerebro-coverage',
      markers: (view) => view.state.field(marks),
      // As wide where no line in view has one.
      initialSpacer: () => MARKERS.covered,
    }),
  ];
}
