// The lines changed since the last commit, as WebStorm marks them in the gutter ("Add files to Git and
// track changes", its documentation): a bar beside lines added or modified, a triangle where lines are
// gone, and, if asked, lines whose white space alone changed in a colour of their own; on the error
// stripe too. A click on one shows the lines as they were, under a toolbar: Previous and Next Change,
// Rollback Lines, Show Diff, Copy. Next and Previous Change go to them from the caret, showing the
// same; Rollback Lines puts back those the selection is on.

import { isolateHistory } from '@codemirror/commands';
import {
  EditorState,
  StateEffect,
  StateField,
  Text,
  type ChangeSpec,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  showTooltip,
  type Command,
  type Tooltip,
} from '@codemirror/view';
import { untracked } from '@cerebro-ide/reactive';
import { asking } from './asking.js';
import { commitCheck, linesOfChange, type CommitProps } from './commit-checks.js';
import {
  commitChanges,
  commitWith,
  textOf,
  type CommitLines,
  type Committing,
} from './commit-lines.js';
import { compare, linesOf, type Kind, type LineRange } from './compare.js';
import { diffTheme } from './diff-theme.js';
import { historyName } from './history.js';
import { languageFor } from './languages.js';
import { popupButton } from './step-button.js';
import { errorStripe, stripeMarks, type StripeMark } from './stripe.js';

/** The file as last committed, and how the lines changed since are marked. */
export interface Committed {
  text: string;
  /** Whether they're marked on the error stripe too. */
  stripe: boolean;
  /** Whether lines whose white space alone changed have a colour of their own. */
  whitespace: boolean;
}

/** How long after an edit the lines are compared again, in ms: typing isn't held up. */
export const CHANGES_AFTER = 150;

type MarkKind = Kind | 'whitespace';

/** Lines changed: those they were (`start1` to `end1`), and those they are (`start2` to `end2`). */
export interface ChangedLines extends LineRange {
  kind: MarkKind;
}

/** A change's mark, by its lines' places in the text; where lines are gone, the line after's start. */
interface Mark {
  from: number;
  to: number;
  kind: MarkKind;
  /** Lines gone from the text's end: marked under its last line. */
  below: boolean;
  /** Left out of a commit others of the file's go into. */
  out: boolean;
}

interface Changed {
  committed: Committed | undefined;
  committing: Committing;
  base: Text;
  marks: readonly Mark[];
  stripe: readonly StripeMark[];
}

const NONE: Changed = {
  committed: undefined,
  committing: true,
  base: Text.empty,
  marks: [],
  stripe: [],
};

/** The lines changed from `base` to `now`; those whose white space alone did as such, if asked. */
export function changedLines(base: Text, now: Text, whitespace = false): ChangedLines[] {
  return compare(base, now, 'none', 'lines').map(({ start1, end1, start2, end2, kind }) => {
    const bare = (doc: Text, from: number, to: number) =>
      linesOf(doc, from, to).replace(/\s+/g, '');
    const spaced =
      whitespace && kind === 'modified' && bare(base, start1, end1) === bare(now, start2, end2);
    return { start1, end1, start2, end2, kind: spaced ? 'whitespace' : kind };
  });
}

/** The line a change is marked on, from 0: its first, or the one after the lines gone. */
const lineOf = (change: ChangedLines, doc: Text) => Math.min(change.start2, doc.lines - 1);
/** The line after a change's last. */
const endOf = (change: ChangedLines, doc: Text) => Math.max(change.end2, lineOf(change, doc) + 1);

function changedIn(base: Text, now: Text, committed: Committed, committing: Committing): Changed {
  // The same changes, each with whether it goes in.
  const goes = typeof committing === 'object' ? commitChanges(base, now, committing) : [];
  const changes = changedLines(base, now, committed.whitespace);
  const whole = changes.map((change): Mark => {
    const from = now.line(lineOf(change, now) + 1).from;
    const gone = change.start2 === change.end2;
    return {
      from,
      to: gone ? from : now.line(change.end2).to,
      kind: change.kind,
      below: change.start2 === now.lines,
      out: false,
    };
  });
  const marks = whole.flatMap((mark, i): Mark[] => {
    const change = goes[i];
    if (change?.goes !== undefined || !change) return [{ ...mark, out: change?.goes === false }];
    // Partly in: each line's own.
    return change.lines.map((isIn, line) => {
      const { from, to } = now.line(change.start2 + line + 1);
      return { ...mark, from, to, out: !isIn };
    });
  });
  const stripe = committed.stripe
    ? whole.map(({ from, to, kind }) => ({
        from,
        to,
        className: `cerebro-changeMark cerebro-change--${kind}`,
        // Under everything else's.
        rank: -1,
      }))
    : [];
  return { committed, committing, base, marks, stripe };
}

const setCommitted = StateEffect.define<Committed | undefined>();
const setCommitting = StateEffect.define<Committing>();
const compareAgain = StateEffect.define();

/** The changes' marks, moved along with edits until they're compared again. */
const changed = StateField.define<Changed>({
  create: () => NONE,
  update(value, tr) {
    const { doc } = tr.state;
    const { committing } = value;
    for (const effect of tr.effects) {
      if (effect.is(setCommitted)) {
        const committed = effect.value;
        return committed
          ? changedIn(textOf(committed.text), doc, committed, committing)
          : { ...NONE, committing };
      }
      const again = effect.is(setCommitting) ? { ...value, committing: effect.value } : value;
      if (again !== value || effect.is(compareAgain)) {
        const { base, committed } = again;
        return committed ? changedIn(base, doc, committed, again.committing) : again;
      }
    }
    if (!tr.docChanged || value.marks.length === 0) return value;
    const move = <T extends { from: number; to: number }>(mark: T): T => {
      const from = tr.changes.mapPos(mark.from, 1);
      return { ...mark, from, to: Math.max(from, tr.changes.mapPos(mark.to, -1)) };
    };
    return { ...value, marks: value.marks.map(move), stripe: value.stripe.map(move) };
  },
});

/** Shows the lines of `view` changed since `committed`; none without. */
export function showCommitted(view: EditorView, committed: Committed | undefined): void {
  view.dispatch({ effects: setCommitted.of(committed) });
}

/** Shows which of the lines changed are left out of the commit. */
export function showCommitting(view: EditorView, committing: Committing): void {
  view.dispatch({ effects: setCommitting.of(committing) });
}

/** The changes, compared now: the marks may wait for typing to pause. */
function changesOf(state: EditorState): ChangedLines[] {
  const { committed, base } = state.field(changed);
  return committed ? changedLines(base, state.doc, committed.whitespace) : [];
}

class ChangeMarker extends GutterMarker {
  constructor(override elementClass: string) {
    super();
  }
}
const markersOf = (more = '') => {
  const markerOf = (name: string) =>
    new ChangeMarker(`cerebro-change cerebro-change--${name}${more}`);
  return {
    inserted: markerOf('inserted'),
    modified: markerOf('modified'),
    whitespace: markerOf('whitespace'),
    deleted: markerOf('deleted'),
    below: markerOf('deleted cerebro-change--below'),
  };
};
const MARKERS = markersOf();
const OUT = markersOf(' cerebro-change--out');

const show = StateEffect.define<Tooltip | null>();
/** The popup: gone once the text or the caret changes. */
const shown = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(show)) return effect.value;
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

/** The edit that puts a change's lines back as they were. */
function undoing(change: ChangedLines, base: Text, now: Text): ChangeSpec {
  const { start1, end1, start2, end2 } = change;
  if (start1 === end1) {
    // Lines added, gone with a line break beside them: some line is as it was, before or after.
    return end2 < now.lines
      ? { from: now.line(start2 + 1).from, to: now.line(end2 + 1).from }
      : { from: now.line(start2).to, to: now.length };
  }
  const was = linesOf(base, start1, end1);
  if (start2 < end2) return { from: now.line(start2 + 1).from, to: now.line(end2).to, insert: was };
  return start2 < now.lines
    ? { from: now.line(start2 + 1).from, insert: `${was}\n` }
    : { from: now.length, insert: `\n${was}` };
}

/** Puts changes back as they were, as one edit, which Undo names. */
function rollBack(view: EditorView, changes: readonly ChangedLines[]): void {
  const { state } = view;
  const { base } = state.field(changed);
  view.dispatch({
    changes: changes.map((change) => undoing(change, base, state.doc)),
    effects: compareAgain.of(null),
    annotations: [isolateHistory.of('full'), historyName.of('Rollback Lines')],
  });
}

/** Lines selected, from 0, the last included; `caret` where nothing is. */
interface Selected {
  first: number;
  last: number;
  caret: boolean;
}

/**
 * The part of a change on the lines selected, where each line is one that was added, or has the one
 * it was: all of it from a caret, and where the lines were as many as others.
 */
function selectedOf(change: ChangedLines, on: readonly Selected[]): ChangedLines[] {
  const { start1, end1, start2, end2 } = change;
  const added = start1 === end1;
  if (on.some(({ caret }) => caret) || (!added && end1 - start1 !== end2 - start2)) return [change];
  const parts: ChangedLines[] = [];
  for (let line = start2; line < end2; line++) {
    if (!on.some(({ first, last }) => first <= line && line <= last)) continue;
    const before = parts.at(-1);
    if (before?.end2 === line) {
      before.end2++;
      if (!added) before.end1++;
      continue;
    }
    const was = added ? start1 : start1 + line - start2;
    parts.push({
      ...change,
      start1: was,
      end1: added ? was : was + 1,
      start2: line,
      end2: line + 1,
    });
  }
  return parts;
}

/** The lines the selections are on. */
export const linesSelected = ({ doc, selection }: EditorState): Selected[] =>
  selection.ranges.map(({ from, to, empty }) => {
    const last = doc.lineAt(to);
    return {
      first: doc.lineAt(from).number - 1,
      // One that ends as a line starts has none of it.
      last: last.number - (!empty && to === last.from ? 2 : 1),
      caret: empty,
    };
  });

/** Puts lines into the commit, or takes them out; false where none of them is changed. */
function include(
  { state }: EditorView,
  commit: CommitProps,
  lines: readonly CommitLines[],
  goes: boolean,
): boolean {
  const { committed, base } = state.field(changed);
  if (!committed) return false;
  const committing = untracked(() => commit.committing());
  commit.onCommitting(commitWith(base, state.doc, committing, lines, goes));
  return true;
}

/** Include Lines into Commit and Exclude Lines from Commit, of the lines selected. */
export const includingLines =
  (goes: boolean, commit: CommitProps): Command =>
  (view) =>
    include(
      view,
      commit,
      linesSelected(view.state).map(({ first, last }) => ({ side: 'b', first, last })),
      goes,
    );

/**
 * Rollback Lines: the changes the selections are on, or the lines of them that are selected. False
 * where there's none.
 */
export const rollBackLines: Command = (view) => {
  const { doc } = view.state;
  const on = linesSelected(view.state);
  const changes = changesOf(view.state).flatMap((change) => {
    const here = on.filter(
      ({ first, last }) => lineOf(change, doc) <= last && endOf(change, doc) > first,
    );
    return here.length > 0 ? selectedOf(change, here) : [];
  });
  if (changes.length === 0) return false;
  rollBack(view, changes);
  return true;
};

/** What the popup needs of the editor it's in. */
export interface ChangedLinesOptions {
  /** The file's path, for its language. */
  path: string;
  /** How the lines as they were are drawn: the editor's theme and highlighting. */
  look: Extension;
  /** Whether the text can be edited, so its lines rolled back. */
  editable: boolean;
  /** Shows the file's diff at a line, from 0. None: no Show Diff. */
  onShowDiff?: ((line: number) => void) | undefined;
  /** What of the file goes into the next commit. None: it isn't chosen here. */
  commit?: CommitProps | undefined;
}

const UP = 'M8 13V3M4 7l4-4 4 4';
const DOWN = 'M8 3v10M4 9l4 4 4-4';
const ROLLBACK = 'M6 2.5 3 5.5l3 3M3 5.5h6a4 4 0 0 1 0 8H5';
const DIFF = 'M11 2.5l2.5 2.5L11 7.5M13.5 5h-11M5 8.5 2.5 11 5 13.5M2.5 11h11';
const COPY = 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3';

/** The popup of the change at `index` among `changes`: its toolbar, and the lines as they were. */
function popup(
  view: EditorView,
  changes: readonly ChangedLines[],
  index: number,
  options: ChangedLinesOptions,
) {
  const change = changes[index] as ChangedLines;
  const { doc } = view.state;
  const { base } = view.state.field(changed);
  const dom = document.createElement('div');
  dom.className = 'cerebro-changed';
  const toolbar = document.createElement('div');
  toolbar.className = 'cerebro-changed__toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.ariaLabel = 'Change';
  const go = (label: string, icon: string, to: number) => {
    const button = popupButton(label, icon, () => {
      goTo(view, changes, to, options);
    });
    button.disabled = changes[to] === undefined;
    return button;
  };
  const { onShowDiff } = options;
  toolbar.append(go('Previous Change', UP, index - 1), go('Next Change', DOWN, index + 1));
  if (options.editable) {
    toolbar.append(
      popupButton('Rollback Lines', ROLLBACK, () => {
        rollBack(view, [change]);
      }),
    );
  }
  if (onShowDiff) {
    toolbar.append(
      popupButton('Show Diff', DIFF, () => {
        view.dispatch({ effects: show.of(null) });
        onShowDiff(lineOf(change, doc));
      }),
    );
  }
  const { commit } = options;
  if (commit) {
    /** Whether the change goes in, as it is now. */
    const goes = () =>
      commitChanges(
        base,
        doc,
        untracked(() => commit.committing()),
      )[index]?.goes;
    const check = commitCheck(goes());
    check.addEventListener('change', () => {
      // One partly in goes in whole, as a folder's checkbox.
      include(view, commit, [linesOfChange(change)], check.checked);
    });
    toolbar.append(check);
  }
  dom.append(toolbar);
  if (change.kind === 'inserted') return { dom };
  const was = linesOf(base, change.start1, change.end1);
  toolbar.append(popupButton('Copy', COPY, () => void navigator.clipboard.writeText(was)));
  // What went from them, marked, where other lines are there now.
  const old = Text.of(was.split('\n'));
  const gone =
    change.kind === 'deleted'
      ? []
      : compare(old, Text.of(linesOf(doc, change.start2, change.end2).split('\n'))).flatMap(
          ({ start1, parts = [] }) =>
            parts
              .filter((part) => part.toA > part.fromA)
              .map((part) => {
                const { from } = old.line(start1 + 1);
                return WENT.range(from + part.fromA, from + part.toA);
              }),
        );
  const code = document.createElement('div');
  code.className = 'cerebro-changed__code';
  dom.append(code);
  const language = languageFor(options.path);
  const lines = new EditorView({
    parent: code,
    root: view.root as ShadowRoot | Document,
    state: EditorState.create({
      doc: old,
      extensions: [
        options.look,
        diffTheme,
        ...(language ? [language] : []),
        EditorView.decorations.of(Decoration.set(gone)),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
      ],
    }),
  });
  return {
    dom,
    destroy: () => {
      lines.destroy();
    },
  };
}
const WENT = Decoration.mark({ class: 'cm-diff-word-modified' });

/** The popup of a change, over its first line. */
function showing(
  state: EditorState,
  changes: readonly ChangedLines[],
  index: number,
  options: ChangedLinesOptions,
) {
  const line = lineOf(changes[index] as ChangedLines, state.doc);
  return show.of({
    pos: state.doc.line(line + 1).from,
    above: true,
    create: (view) => popup(view, changes, index, options),
  });
}

/** Puts the caret at a change's first line, in the middle of the editor, its popup shown. */
function goTo(
  view: EditorView,
  changes: readonly ChangedLines[],
  index: number,
  options: ChangedLinesOptions,
): void {
  const { state } = view;
  const { from } = state.doc.line(lineOf(changes[index] as ChangedLines, state.doc) + 1);
  view.dispatch({
    selection: { anchor: from },
    effects: [
      EditorView.scrollIntoView(from, { y: 'center' }),
      showing(state, changes, index, options),
    ],
  });
  view.focus();
}

/** Next Change and Previous Change, from the caret's line; false with none that way. */
export const goingToChange =
  (forward: boolean, options: ChangedLinesOptions): Command =>
  (view) => {
    const { doc, selection } = view.state;
    const at = doc.lineAt(selection.main.head).number - 1;
    const changes = changesOf(view.state);
    const index = forward
      ? changes.findIndex((change) => lineOf(change, doc) > at)
      : changes.findLastIndex((change) => endOf(change, doc) <= at);
    if (index < 0) return false;
    goTo(view, changes, index, options);
    return true;
  };

/** The marks in the gutter, beside the text, and on the error stripe; a click shows a change. */
export function changeMarkers(options: ChangedLinesOptions): Extension {
  return [
    changed,
    shown,
    diffTheme,
    asking(
      () => Promise.resolve(null),
      CHANGES_AFTER,
      (view) => {
        view.dispatch({ effects: compareAgain.of(null) });
      },
    ),
    stripeMarks.of((state) => state.field(changed).stripe),
    errorStripe,
    gutter({
      class: 'cerebro-changes',
      lineMarker: (view, line) => {
        const mark = view.state
          .field(changed)
          .marks.find(({ from, to }) => from <= line.to && to >= line.from);
        return mark ? (mark.out ? OUT : MARKERS)[mark.below ? 'below' : mark.kind] : null;
      },
      lineMarkerChange: (update) =>
        update.startState.field(changed) !== update.state.field(changed),
      domEventHandlers: {
        mousedown(view, line, event) {
          if ((event as MouseEvent).button !== 0) return false;
          const { doc } = view.state;
          const first = doc.lineAt(line.from).number - 1;
          const last = doc.lineAt(line.to).number - 1;
          const changes = changesOf(view.state);
          const index = changes.findIndex(
            (change) => lineOf(change, doc) <= last && endOf(change, doc) > first,
          );
          if (index < 0) return false;
          event.preventDefault();
          view.focus();
          view.dispatch({ effects: showing(view.state, changes, index, options) });
          return true;
        },
      },
    }),
    keymap.of([
      {
        key: 'Escape',
        run: (view) => {
          if (!view.state.field(shown)) return false;
          view.dispatch({ effects: show.of(null) });
          return true;
        },
      },
    ]),
  ];
}
