// Code folding, as IntelliJ's: a chevron in the gutter by each part that folds, and its keys
// (Collapse, Expand, Collapse All, Expand All). A folded part shows as a box, `{...}` for a block;
// a click on it unfolds it. Where it folds is what's given says (the file's language server, in the
// app), and the language's grammar says where that has nothing on a line. As a file first opens, the
// kinds of parts that are to fold by default do, none unless asked for: WebStorm, as Ido uses it,
// leaves a file's imports open, and a fold on the server's first answer moves the text under the
// eye.
//
// A folded part's lines show while the pointer rests on its box, as IntelliJ's
// (`FoldingPopupManager` and `DocumentFragmentTooltipRenderer`, read from its source): after 300
// ms, its whole lines from the editor, highlighted, under its first line, as many as fit below;
// gone as the pointer leaves, at a key, or as the editor scrolls. Without a gutter: a claim.
//
// The chevrons are IntelliJ's own (`platform/icons/src/expui/gutter`, Apache 2.0, © JetBrains s.r.o.
// and contributors): their shapes, in its colours through the theme's tokens.

import {
  codeFolding,
  foldable,
  foldAll,
  foldedRanges,
  foldEffect,
  foldGutter,
  foldService,
  language,
  unfoldAll,
  unfoldCode,
  unfoldEffect,
} from '@codemirror/language';
import {
  EditorState,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from '@codemirror/state';
import { EditorView, keymap, showTooltip, type Rect, type Tooltip } from '@codemirror/view';
import type { Place } from './usages.js';
import { actionKeys } from './actions.js';
import { asking } from './asking.js';
import { placeOf } from './documentation.js';

/** A part of the text that folds; what it shows folded, if it says. */
export interface Fold {
  from: Place;
  to: Place;
  /** `comment`, `imports`, `region`, or none (LSP's). */
  kind?: string;
  collapsedText?: string;
}

/**
 * What can fold as a file first opens: its header (a comment before anything else), its imports,
 * its documentation comments, and its named regions.
 */
export type DefaultFold = 'header' | 'imports' | 'documentation' | 'regions';

/** Asks where a text folds; nothing when there's no answer, and the grammar says then. */
export type AskFolds = (text: string) => Promise<readonly Fold[] | null | undefined>;

/** How long after an edit the folds are asked for again, in ms (as the markers are). */
export const FOLDS_AFTER = 500;

/** How long the pointer rests on a folded part before its lines show, in ms (IntelliJ's). */
export const PEEK_AFTER = 300;

/** IntelliJ's text for what's folded. */
const ELLIPSIS = '...';

/** A part that's folded, and what it shows: kept between editors, and between runs. */
export interface FoldedPart {
  from: Place;
  to: Place;
  text: string;
}

/** The keys of folding's actions, as IntelliJ names them. */
export interface FoldKeys {
  /** Collapse: the part the caret's in. */
  fold: readonly string[];
  /** Expand: the folded part on the caret's line. */
  unfold: readonly string[];
  foldAll: readonly string[];
  unfoldAll: readonly string[];
}

/** A fold as the editor folds it: the text from `from` to `to` hidden, `text` shown. */
interface Folded {
  from: number;
  to: number;
  text: string;
}

/** The pairs a fold of what's between them leaves showing, as IntelliJ's `{...}` and `/**...*\/`. */
const PAIRS = [
  ['/**', '*/'],
  ['/*', '*/'],
  ['{', '}'],
  ['[', ']'],
  ['(', ')'],
] as const;

/** A place's offset, kept within the text; null past its last line. */
function offsetOf({ doc }: EditorState, at: Place): number | null {
  return at.line < doc.lines ? Math.min(doc.line(at.line + 1).from + at.column, doc.length) : null;
}

/**
 * A fold as it's shown: its own text in its place, if it has one (a region's name); what's between
 * a pair it's in (a block's braces, a comment's marks), as TypeScript's server folds from the space
 * before a brace (measured); or else the lines after its first.
 */
function foldedOf(state: EditorState, fold: Fold): Folded | null {
  const { doc } = state;
  const from = offsetOf(state, fold.from);
  const to = offsetOf(state, fold.to);
  if (from === null || to === null || to <= from) return null;
  if (fold.collapsedText) return { from, to, text: fold.collapsedText };
  const text = doc.sliceString(from, to);
  const start = from + (text.length - text.trimStart().length);
  const inner = doc.sliceString(start, to);
  for (const [open, close] of PAIRS) {
    if (
      inner.length > open.length + close.length &&
      inner.startsWith(open) &&
      inner.endsWith(close)
    ) {
      return { from: start + open.length, to: to - close.length, text: ELLIPSIS };
    }
  }
  return { from: doc.lineAt(from).to, to, text: ELLIPSIS };
}

/** Which of the kinds that can fold by default a fold is; none for the rest (a function's body). */
function defaultFoldOf({ doc }: EditorState, { from, kind }: Fold): DefaultFold | undefined {
  if (kind === 'imports') return 'imports';
  if (kind === 'region') return 'regions';
  if (kind !== 'comment') return undefined;
  const line = doc.line(from.line + 1);
  const start = line.from + from.column;
  if (doc.sliceString(0, start).trim() === '') return 'header';
  return doc.sliceString(start, line.to).trimStart().startsWith('/**')
    ? 'documentation'
    : undefined;
}

/** The folds of `kinds`, to fold: not those the caret or the selection is in. */
function foldedByDefault(
  state: EditorState,
  folds: readonly Fold[],
  kinds: readonly DefaultFold[],
): StateEffect<unknown>[] {
  return folds.flatMap((fold) => {
    const folded = foldedOf(state, fold);
    if (!folded) return [];
    const kind = defaultFoldOf(state, fold);
    if (!kind || !kinds.includes(kind)) return [];
    const { from, to } = state.selection.main;
    return to > folded.from && from < folded.to ? [] : [foldEffect.of(folded)];
  });
}

const setFolds = StateEffect.define<readonly Fold[] | null>();

/** The folds given, moved along with edits until the next answer; null with none given. */
const foldsField = StateField.define<readonly Folded[] | null>({
  create: () => null,
  update(folds, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setFolds)) continue;
      return effect.value?.flatMap((f) => foldedOf(tr.state, f) ?? []) ?? null;
    }
    if (!folds || !tr.docChanged) return folds;
    return folds.flatMap((f) => {
      const from = tr.changes.mapPos(f.from, 1);
      const to = tr.changes.mapPos(f.to, -1);
      return from < to ? [{ ...f, from, to }] : [];
    });
  },
});

/** What a folded part shows: the text it's folded with (`withFolded`), a given fold's, or dots. */
function shownFor(state: EditorState, range: { from: number; to: number; text?: string }): string {
  return (
    range.text ??
    state.field(foldsField)?.find((f) => f.from === range.from && f.to === range.to)?.text ??
    ELLIPSIS
  );
}

/** The biggest fold given that starts on a line and goes past it. */
const given = foldService.of((state, lineStart, lineEnd) => {
  let found: Folded | null = null;
  for (const f of state.field(foldsField) ?? []) {
    if (f.from < lineStart || f.from > lineEnd || f.to <= lineEnd) continue;
    if (!found || f.to > found.to) found = f;
  }
  return found && { from: found.from, to: found.to };
});

/**
 * Collapse, as IntelliJ's: the innermost part around the caret that folds, from the caret's line
 * up (CodeMirror's own looks at the caret's line only).
 */
function foldAround(view: EditorView): boolean {
  const { state } = view;
  const head = state.selection.main.head;
  const caretLine = state.doc.lineAt(head);
  for (let n = caretLine.number; n >= 1; n--) {
    const line = state.doc.line(n);
    const range = foldable(state, line.from, line.to);
    if (range && range.to >= head) {
      view.dispatch({ effects: foldEffect.of(range) });
      return true;
    }
  }
  return false;
}

/** What's folded, in order. */
export function foldedParts(state: EditorState): FoldedPart[] {
  const parts: FoldedPart[] = [];
  foldedRanges(state).between(0, state.doc.length, (from, to) => {
    parts.push({
      from: placeOf(state, from),
      to: placeOf(state, to),
      text: shownFor(state, { from, to }),
    });
  });
  return parts;
}

/** `state` with these parts folded, those past its text left out. */
export function withFolded(state: EditorState, parts: readonly FoldedPart[]): EditorState {
  const effects = parts.flatMap(({ from, to, text }) => {
    const start = offsetOf(state, from);
    const end = offsetOf(state, to);
    if (start === null || end === null || end <= start) return [];
    // With its text, for its box: where it folds hasn't been answered yet.
    const folded: Folded = { from: start, to: end, text };
    return [foldEffect.of(folded)];
  });
  return state.update({ effects }).state;
}

const SVG = 'http://www.w3.org/2000/svg';
/** IntelliJ's `fold.svg` (open: folds when clicked) and `unfold.svg` (folded). */
const OPEN = 'M8 2.75L4.5 6.25L1 2.75';
const CLOSED = 'M3 8L6.5 4.5L3 1';

function chevron(open: boolean): HTMLElement {
  const element = document.createElement('span');
  element.className = `cerebro-fold cerebro-fold--${open ? 'open' : 'closed'}`;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 9 9');
  svg.setAttribute('width', '9');
  svg.setAttribute('height', '9');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', open ? OPEN : CLOSED);
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);
  element.append(svg);
  return element;
}

/**
 * Folding, with its chevrons; where it folds asked of `ask`, if given, when the editor opens and
 * once an edit has settled. A folded part's lines, shown as the pointer rests on it, are drawn
 * with `look` (the editor's theme and highlighting). `byDefault`: the kinds to fold on the first
 * answer, unless the text was edited before it.
 */
export function folding(
  ask?: AskFolds,
  look: Extension = [],
  byDefault: readonly DefaultFold[] = [],
): Extension {
  let kinds = byDefault;
  const asker = ask
    ? [
        asking(ask, FOLDS_AFTER, (view, found) => {
          const first = found ? foldedByDefault(view.state, found, kinds) : [];
          if (found) kinds = [];
          view.dispatch({ effects: [setFolds.of(found ?? null), ...first] });
        }),
        EditorView.updateListener.of((update) => {
          // Not by its file being read again, which isn't for undo.
          const edited = update.transactions.some(
            (tr) => tr.docChanged && tr.annotation(Transaction.addToHistory) !== false,
          );
          if (edited) kinds = [];
        }),
      ]
    : [];
  return [
    foldsField,
    given,
    asker,
    peeking,
    peekClosing,
    codeFolding({
      // A given fold's own text (a region's name), or IntelliJ's dots.
      preparePlaceholder: shownFor,
      placeholderDOM: (view, onclick, prepared: string) => {
        const element = document.createElement('span');
        element.className = 'cerebro-folded';
        element.textContent = prepared;
        element.setAttribute('aria-label', 'Folded code');
        element.onclick = onclick;
        let timer: ReturnType<typeof setTimeout> | undefined;
        element.addEventListener('mouseenter', () => {
          timer = setTimeout(() => {
            // The fold it's the box of, if it's still folded (not unfolded meanwhile).
            const at = view.posAtDOM(element);
            const touching: { from: number; to: number }[] = [];
            foldedRanges(view.state).between(at, at, (from, to) => {
              touching.push({ from, to });
            });
            const fold = touching.find((range) => range.from === at);
            if (fold) view.dispatch({ effects: peek.of(peekAt(view, fold.from, fold.to, look)) });
          }, PEEK_AFTER);
        });
        element.addEventListener('mouseleave', () => {
          clearTimeout(timer);
          if (view.state.field(peeking)) view.dispatch({ effects: peek.of(null) });
        });
        return element;
      },
    }),
    foldGutter({
      markerDOM: chevron,
      // Drawn again once they're answered: CodeMirror's draws again for edits and folding only.
      foldingChanged: (update) =>
        update.transactions.some((tr) => tr.effects.some((e) => e.is(setFolds))),
    }),
  ];
}

const peek = StateEffect.define<Tooltip | null>();

/** The lines of the folded part the pointer rests on; gone with an edit, a move, or a fold. */
const peeking = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(peek)) return effect.value;
      if (effect.is(foldEffect) || effect.is(unfoldEffect)) return null;
    }
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

/**
 * The tooltip of a folded part's lines: from its first line's to its last's, in a read-only editor
 * drawn with `look` and the editor's language, as many as fit between its first line and the
 * window's bottom.
 */
function peekAt(view: EditorView, from: number, to: number, look: Extension): Tooltip {
  const { doc } = view.state;
  const first = doc.lineAt(from);
  // Drawn: the pointer's on its box.
  const below = (view.coordsAtPos(first.from) as Rect).bottom;
  const fit = Math.max(1, Math.floor((window.innerHeight - below) / view.defaultLineHeight));
  const last = doc.line(Math.min(doc.lineAt(to).number, first.number + fit - 1));
  const lang = view.state.facet(language);
  return {
    pos: first.from,
    create: () => {
      const dom = document.createElement('div');
      dom.className = 'cerebro-foldPeek';
      const preview = new EditorView({
        parent: dom,
        root: view.root as ShadowRoot | Document,
        state: EditorState.create({
          doc: doc.sliceString(first.from, last.to),
          extensions: [
            look,
            lang ? lang.extension : [],
            EditorState.readOnly.of(true),
            EditorView.editable.of(false),
          ],
        }),
      });
      return {
        dom,
        destroy: () => {
          preview.destroy();
        },
      };
    },
  };
}

/** Hides the lines shown at a key, or as the editor scrolls. */
const peekClosing = EditorView.domEventHandlers({
  keydown: (_event, view) => {
    if (view.state.field(peeking)) view.dispatch({ effects: peek.of(null) });
  },
  scroll: (_event, view) => {
    if (view.state.field(peeking)) view.dispatch({ effects: peek.of(null) });
  },
});

/** Folding's actions on `keys`. */
export function foldKeys(keys: FoldKeys): Extension {
  const actions = [
    actionKeys('fold', keys.fold, foldAround, { preventDefault: true }),
    actionKeys('unfold', keys.unfold, unfoldCode, { preventDefault: true }),
    actionKeys('foldAll', keys.foldAll, foldAll, { preventDefault: true }),
    actionKeys('unfoldAll', keys.unfoldAll, unfoldAll, { preventDefault: true }),
  ];
  return [actions.map((each) => each.action), keymap.of(actions.flatMap((each) => each.bindings))];
}
