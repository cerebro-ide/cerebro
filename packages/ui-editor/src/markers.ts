// IntelliJ's gutter markers, after the line numbers: on a member or a type, what it implements or
// overrides (an arrow up) and what implements or overrides it (an arrow down), from what's given (a
// language server, in the app). A click on one goes there. And what can be run (a package.json's
// script), by a triangle, as WebStorm's: a click runs it.
//
// The icons are IntelliJ's own (`platform/icons/src/expui/gutter`, Apache 2.0, © JetBrains s.r.o.
// and contributors): their shapes, in its colours through the theme's tokens.

import { RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import { gutter, GutterMarker, type EditorView } from '@codemirror/view';
import { asking } from './asking.js';

/** What a gutter marker says: up, to what a member implements or overrides; down, to what does. */
export type MarkerKind = 'implements' | 'overrides' | 'implemented' | 'overridden';

/** A gutter marker on a line, zero-based. */
export interface Mark {
  line: number;
  kind: MarkerKind | 'run';
  name: string;
  /** The types where it goes, named in its tooltip. */
  owners?: readonly string[];
  /** What the last run of what's run found: a test's. */
  result?: { passed: boolean; message?: string };
}

/** Asks for a file's marks, given its text as the editor has it; nothing when there's no answer. */
export type AskMarks = (text: string) => Promise<readonly Mark[] | null | undefined>;

/** How long after an edit the marks are asked for again, in ms (a claim: typing isn't held up). */
export const MARKS_AFTER = 500;

/** What each says, after IntelliJ's tooltips ("Implements method in Shape"; the words a claim). */
const LABELS: Record<Mark['kind'], (name: string) => string> = {
  run: (name) => `Run '${name}'`,
  implements: (name) => `Implements ${name}`,
  overrides: (name) => `Overrides ${name}`,
  implemented: (name) => `${name} is implemented`,
  overridden: (name) => `${name} is overridden`,
};

/** A marker's tooltip: what it says, and the types where it goes when they're known. */
function labelOf(mark: Mark): string {
  const label = LABELS[mark.kind](mark.name);
  if (mark.result) {
    const { passed, message } = mark.result;
    return `${label}, ${passed ? 'passed' : 'failed'} last time${message ? `: ${message}` : ''}`;
  }
  return mark.owners?.length ? `${label} in ${mark.owners.join(', ')}` : label;
}

const SVG = 'http://www.w3.org/2000/svg';
const DISC =
  'M5.5 11.5C7.98528 11.5 10 9.48528 10 7C10 4.51472 7.98528 2.5 5.5 2.5C3.01472 2.5 1 4.51472 1 7C1 9.48528 3.01472 11.5 5.5 11.5Z';
const I = 'M5 5H4V4H7V5H6V9H7V10H4V9H5V5Z';
const O =
  'M5.4918 10C3.72951 10 2.5 8.64917 2.5 7.01657V7C2.5 5.3674 3.7459 4 5.5082 4C7.27049 4 8.5 5.35083 8.5 6.98343V7C8.5 8.6326 7.2541 10 5.4918 10ZM5.5082 9.05525C6.64754 9.05525 7.44262 8.14365 7.44262 7.01657V7C7.44262 5.87293 6.63115 4.94475 5.4918 4.94475C4.35246 4.94475 3.55738 5.85635 3.55738 6.98343V7C3.55738 8.12707 4.36885 9.05525 5.5082 9.05525Z';
const UP = {
  ring: 'M10 7C10 9.48528 7.98528 11.5 5.5 11.5C3.01472 11.5 1 9.48528 1 7C1 4.51472 3.01472 2.5 5.5 2.5C6.61537 2.5 7.63597 2.90579 8.4222 3.5778L8.43934 3.56066C8.05008 3.1714 7.91948 2.62142 8.04756 2.12432C7.28593 1.72554 6.41931 1.5 5.5 1.5C2.46243 1.5 0 3.96243 0 7C0 10.0376 2.46243 12.5 5.5 12.5C7.91689 12.5 9.96967 10.9411 10.7077 8.7739C10.2828 8.50906 10 8.03755 10 7.5V7Z',
  arrow:
    'M11.5 8C11.2239 8 11 7.77614 11 7.5L11 1.70711L9.85355 2.85355C9.65829 3.04882 9.34171 3.04882 9.14645 2.85355C8.95118 2.65829 8.95118 2.34171 9.14645 2.14645L11.1464 0.146447C11.3417 -0.0488155 11.6583 -0.0488155 11.8536 0.146447L13.8536 2.14645C14.0488 2.34171 14.0488 2.65829 13.8536 2.85355C13.6583 3.04882 13.3417 3.04882 13.1464 2.85355L12 1.70711L12 7.5C12 7.77614 11.7761 8 11.5 8Z',
};
const DOWN = {
  ring: 'M5.5 1.5C7.91689 1.5 9.96967 3.05893 10.7077 5.22611C10.2828 5.49095 10 5.96245 10 6.5V7C10 4.51472 7.98528 2.5 5.5 2.5C3.01472 2.5 1 4.51472 1 7C1 9.48528 3.01472 11.5 5.5 11.5C6.61537 11.5 7.63597 11.0942 8.4222 10.4222L8.43934 10.4393C8.05008 10.8286 7.91949 11.3786 8.04756 11.8757C7.28593 12.2745 6.41931 12.5 5.5 12.5C2.46243 12.5 0 10.0376 0 7C0 3.96243 2.46243 1.5 5.5 1.5Z',
  arrow:
    'M11.5 6C11.7761 6 12 6.22386 12 6.5V12.2929L13.1464 11.1464C13.3417 10.9512 13.6583 10.9512 13.8536 11.1464C14.0488 11.3417 14.0488 11.6583 13.8536 11.8536L11.8536 13.8536C11.6583 14.0488 11.3417 14.0488 11.1464 13.8536L9.14645 11.8536C8.95118 11.6583 8.95118 11.3417 9.14645 11.1464C9.34171 10.9512 9.65829 10.9512 9.85355 11.1464L11 12.2929V6.5C11 6.22386 11.2239 6 11.5 6Z',
};

const RUN = 'M4 2.5L11 7L4 11.5Z';
/** What runs, moved aside, and what its last run found: a check or a cross, of Cerebro's own. */
const RAN = 'M6 1.5L13 6L6 10.5Z';
const PASSED = 'M0.6 10L1.5 9.1L3.1 10.7L6.4 7.4L7.3 8.3L3.1 12.5Z';
const FAILED =
  'M1 8.3L1.9 7.4L3.8 9.3L5.7 7.4L6.6 8.3L4.7 10.2L6.6 12.1L5.7 13L3.8 11.1L1.9 13L1 12.1L2.9 10.2Z';

/** A marker's icon: a disc with I or O in it, ringed, and its arrow; a triangle for what runs. */
function iconOf({ kind, result }: Mark): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 14 14');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  const up = kind === 'implements' || kind === 'overrides';
  const { ring, arrow } = up ? UP : DOWN;
  const letter = kind === 'implements' || kind === 'implemented' ? I : O;
  const parts = [
    [DISC, 'disc'],
    [letter, 'mark'],
    [arrow, 'arrow'],
    [ring, 'mark'],
  ] as const;
  const run = result
    ? ([
        [RAN, result.passed ? 'run' : 'failed'],
        [result.passed ? PASSED : FAILED, result.passed ? 'run' : 'failed'],
      ] as const)
    : ([[RUN, 'run']] as const);
  for (const [d, part] of kind === 'run' ? run : parts) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('class', `cerebro-marker__${part}`);
    svg.append(path);
  }
  return svg;
}

/** A line's markers, as one gutter element. */
class LineMarks extends GutterMarker {
  constructor(readonly marks: readonly Mark[]) {
    super();
  }

  override eq(other: LineMarks): boolean {
    return (
      other.marks.length === this.marks.length &&
      other.marks.every((m, i) => {
        const mine = this.marks[i] as Mark;
        return m.kind === mine.kind && labelOf(m) === labelOf(mine);
      })
    );
  }

  override toDOM(): Node {
    const element = document.createElement('span');
    element.className = 'cerebro-markers__line';
    this.marks.forEach((mark, i) => {
      const button = document.createElement('span');
      const up = mark.kind === 'implements' || mark.kind === 'overrides';
      const family = mark.kind === 'implements' || mark.kind === 'implemented' ? 'i' : 'o';
      button.className =
        mark.kind === 'run'
          ? 'cerebro-marker'
          : `cerebro-marker cerebro-marker--${family} cerebro-marker--${up ? 'up' : 'down'}`;
      button.dataset['marker'] = String(i);
      button.title = labelOf(mark);
      button.setAttribute('aria-label', button.title);
      button.append(iconOf(mark));
      element.append(button);
    });
    return element;
  }
}

const setMarks = StateEffect.define<readonly Mark[]>();

/** The marks shown, by line, moved along with edits until the next answer. */
const marksField = StateField.define<RangeSet<LineMarks>>({
  create: () => RangeSet.empty,
  update(marks, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setMarks)) continue;
      const byLine = new Map<number, Mark[]>();
      for (const mark of effect.value) {
        if (mark.line >= tr.state.doc.lines) continue;
        byLine.set(mark.line, [...(byLine.get(mark.line) ?? []), mark]);
      }
      return RangeSet.of(
        [...byLine].map(([line, on]) => new LineMarks(on).range(tr.state.doc.line(line + 1).from)),
        true,
      );
    }
    return marks.map(tr.changes);
  },
});

/**
 * The gutter markers asked of `ask` when the editor opens and once an edit has settled, and `open`
 * called with the one clicked. `beside` are others for the same gutter (the bulb).
 */
export function gutterMarkers(
  ask: AskMarks,
  open: (mark: Mark) => void,
  beside: readonly ((view: EditorView) => RangeSet<GutterMarker>)[] = [],
  after = MARKS_AFTER,
): Extension {
  const asker = asking(ask, after, (view, found) => {
    view.dispatch({ effects: setMarks.of(found ?? []) });
  });
  return [
    marksField,
    asker,
    gutter({
      class: 'cerebro-markers',
      markers: (view) => [view.state.field(marksField), ...beside.map((markers) => markers(view))],
      // Its width kept with no element on a line in view (its markers, the caret's line's): as
      // they're scrolled or folded away, the text doesn't move.
      initialSpacer: () => new LineMarks([]),
      domEventHandlers: {
        mousedown(view, line, event) {
          const target = (event.target as Element).closest<HTMLElement>('[data-marker]');
          if (!target) return false;
          let marks: readonly Mark[] = [];
          view.state.field(marksField).between(line.from, line.from, (_from, _to, value) => {
            marks = value.marks;
          });
          // The line's element is drawn from these marks, so its index is one of theirs.
          event.preventDefault();
          open(marks[Number(target.dataset['marker'])] as Mark);
          return true;
        },
      },
    }),
  ];
}
