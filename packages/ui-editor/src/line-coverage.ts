// Which lines a test run ran, as WebStorm shows them after Run with Coverage (from memory, a claim):
// a bar beside the line numbers, green where a line ran, yellow where one of its branches wasn't
// taken, red where it didn't run. Only a line that's still as it ran has one: one edited since, by
// whomever, says nothing until the next run.

import { RangeSet, StateField, Text, type Extension, type Transaction } from '@codemirror/state';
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

/** A file's text among an editor's lines, where that isn't all there is in it (a unified diff). */
export interface FileAmong {
  text: () => Text;
  /** The editor's line of one of the file's, both from 0; below 0 where it isn't there. */
  at: (line: number) => number;
  /** Whether a transaction laid them out anew. */
  again: (tr: Transaction) => boolean;
}

/** The marks of the lines that are still as they ran, wherever they are by now. */
function marksOf(doc: Text, coverage: LineCoverage, file?: FileAmong): Marks {
  const ran = Text.of(coverage.text.split(/\r\n?|\n/));
  const kinds = new Map(KINDS.flatMap((kind) => coverage[kind].map((line) => [line, kind])));
  const changes = compare(ran, file ? file.text() : doc, 'none', 'lines');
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
    const at = file ? file.at(line + moved) : line + moved;
    if (at >= 0) marks.push(MARKERS[kind].range(doc.line(at + 1).from));
  }
  return RangeSet.of(marks);
}

/** The gutter of a file's coverage; `file`, where its lines are among others. */
export function lineCoverage(coverage: LineCoverage, file?: FileAmong): Extension {
  const marks = StateField.define<Marks>({
    create: ({ doc }) => marksOf(doc, coverage, file),
    update(value, tr) {
      if (file?.again(tr)) return marksOf(tr.state.doc, coverage, file);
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
