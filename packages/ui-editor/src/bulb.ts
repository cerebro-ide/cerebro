// IntelliJ's bulb, next to the caret's line when something can be done there (a fix, from what's
// given: a language server, in the app): yellow, or red with an exclamation mark at an error. A
// click lists them, as Alt+Enter. Drawn in the markers' gutter, after the line numbers.

import {
  RangeSet,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import {
  gutter,
  GutterMarker,
  ViewPlugin,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import { problemsAt } from './problems.js';
import { typosOf, type Typo } from './typos.js';
import { placeAt, type Place } from './usages.js';

/** Asks whether anything can be done at a place. */
export type AskContextActions = (at: Place) => Promise<boolean>;

/** How long the caret stays at a problem before its fixes are asked for, in ms (a claim). */
export const BULB_AFTER = 200;

const SVG = 'http://www.w3.org/2000/svg';
/** The glass, its base, and the exclamation mark (a claim: drawn after IntelliJ's, not its own). */
const GLASS = 'M7 1a4.5 4.5 0 0 0-2.5 8.24V10.5h5V9.24A4.5 4.5 0 0 0 7 1z';
const BASE = 'M5 11.5h4v.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z';
const MARK = 'M6.4 3h1.2v3.2H6.4zM6.4 7h1.2v1.2H6.4z';

class Bulb extends GutterMarker {
  constructor(
    readonly error: boolean,
    readonly show: (view: EditorView) => void,
  ) {
    super();
  }

  override toDOM(view: EditorView): Node {
    const button = document.createElement('span');
    button.className = `cerebro-bulb${this.error ? ' cerebro-bulb--error' : ''}`;
    // The action's name (IntelliJ's).
    button.title = 'Show Context Actions';
    button.setAttribute('aria-label', button.title);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 14 14');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('aria-hidden', 'true');
    const parts = { glass: GLASS, base: BASE, ...(this.error && { mark: MARK }) };
    for (const [part, d] of Object.entries(parts)) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', `cerebro-bulb__${part}`);
      svg.append(path);
    }
    button.append(svg);
    button.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      // The list takes the focus: the gutter's press would give it to the text.
      event.preventDefault();
      this.show(view);
    });
    return button;
  }
}

/** The problems and typos the caret is at, and its line's start: a problem may be several lines long. */
interface Here {
  problems: readonly (Typo | ReturnType<typeof problemsAt>[number])[];
  line: number;
}
const NOWHERE: Here = { problems: [], line: 0 };
const hereIn = (state: EditorState): Here => {
  const { head } = state.selection.main;
  const typos = typosOf(state).filter(({ from, to }) => from <= head && head <= to);
  return { problems: [...problemsAt(state), ...typos], line: state.doc.lineAt(head).from };
};

/** Whether the caret is at the same problems: an edit, or another answer, makes them others. */
const same = (a: Here, b: Here) =>
  a.line === b.line &&
  a.problems.length === b.problems.length &&
  a.problems.every((p, i) => p === b.problems[i]);

/** What's shown: the bulb, and where the caret is with it; neither. */
interface Shown {
  here: Here;
  markers: RangeSet<GutterMarker>;
}
const NONE: Shown = { here: NOWHERE, markers: RangeSet.of<GutterMarker>([]) };

const setBulb = StateEffect.define<Shown>();

/** The bulb, while the caret is at the problems it was found for. */
const bulbField = StateField.define<Shown>({
  create: () => NONE,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setBulb)) return effect.value;
    return value === NONE || same(value.here, hereIn(tr.state)) ? value : NONE;
  },
});

/** The bulb's marker, for the markers' gutter. */
export const bulbMarkers = (view: EditorView): RangeSet<GutterMarker> =>
  view.state.field(bulbField).markers;

/** A gutter of the bulb's own, where there are no markers' to draw it in: a diff's. */
export const bulbGutter: Extension = gutter({ class: 'cerebro-bulbs', markers: bulbMarkers });

/**
 * The bulb where `ask` says something can be done, asked once the caret stays at a problem: the
 * servers' actions are fixes for the problems there (measured). `show` lists them.
 */
export function contextActionsBulb(
  ask: AskContextActions,
  show: (view: EditorView) => void,
  after = BULB_AFTER,
): Extension {
  const asker = ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = NOWHERE;
    return {
      update(update: ViewUpdate) {
        const here = hereIn(update.state);
        if (same(here, last)) return;
        last = here;
        clearTimeout(timer);
        if (here.problems.length === 0) return;
        timer = setTimeout(() => {
          const { state } = view;
          const { head } = state.selection.main;
          void ask(placeAt(state, head)).then((any) => {
            // Moved off them or edited since: a later question answers.
            if (!any || last !== here) return;
            const bulb = new Bulb(
              problemsAt(state).some((p) => p.severity === 'error'),
              show,
            );
            const markers = RangeSet.of([bulb.range(here.line)]);
            view.dispatch({ effects: setBulb.of({ here, markers }) });
          });
        }, after);
      },
      destroy() {
        clearTimeout(timer);
        last = NOWHERE;
      },
    };
  });
  return [bulbField, asker];
}
