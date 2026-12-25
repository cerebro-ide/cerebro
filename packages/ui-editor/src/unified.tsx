// A file's diff in one editor, as IntelliJ's unified viewer (UnifiedDiffViewer): the current text,
// with each change's removed lines above its added ones, in IntelliJ's colours (removed as deleted,
// added as inserted, their changed text in the full colour), and two columns of line numbers, the
// left's and the right's. As IntelliJ builds it (UnifiedFragmentBuilder): unchanged lines are the
// right's, the master side. Collapse Unchanged Fragments and Previous and Next Difference as the
// side-by-side viewer's. With `onEdit`, the right's lines are edited, as IntelliJ's: the removed
// ones aren't, nor the line breaks around them, and it's compared again after each edit.

import { isolateHistory } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  RangeSet,
  StateEffect,
  Text,
  Annotation,
  Transaction,
  type Extension,
  type Range,
} from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, type ViewUpdate } from '@codemirror/view';
import { onCleanup } from '@cerebro-ide/jsx';
import { effect, signal, untracked } from '@cerebro-ide/reactive';
import { compare, type Change, type LineRange } from './compare.js';
import type { TextAnnotation } from './annotations.js';
import {
  annotations,
  aroundText,
  caretMoved,
  CONTEXT,
  diffs,
  FIND_KEYS,
  Fold,
  foldedLines,
  gutterMenu,
  unfoldedAt,
  LAYOUT,
  MARKS,
  marks,
  setMarks,
  showsScopes,
  type DiffEditorProps,
  type Side,
} from './diff.js';
import { gutterObstacle, highlight, selection, textSize, theme } from './editor.js';
import { diffTheme } from './diff-theme.js';
import { appearance } from './appearance.js';
import { nameFolds, namesAt } from './fold-names.js';
import { changesTo } from './document.js';
import { kept } from './kept.js';
import { shownFile } from './format.js';
import { languageFor } from './languages.js';
import { pairing } from './pairs.js';
import { todoMarks } from './todos.js';
import { lineCoverage, type FileAmong, type LineCoverage } from './line-coverage.js';
import { typoMarks, type Misspelled } from './typos.js';
import { textHistory, TextHistory } from './history.js';
import { editorActions } from './actions.js';
import { linesSelected } from './changed-lines.js';
import { commitChecks, linesOfChange, showChecks, type CommitProps } from './commit-checks.js';
import { commitChanges, commitWith, type CommitLines } from './commit-lines.js';
import { readsFile } from './diff-reading.js';
import { findAndReplace } from './find.js';
import { fullWidth } from './width.js';
import {
  cardLines,
  diffNotes,
  draftIn,
  movedNotes,
  refocusDraft,
  reopenDraft,
} from './diff-notes.js';
import { showNotes, type FileLines } from './notes.js';
import { askingAgain } from './asking.js';
import { problemActions, problemHighlights, type AskProblems, type Problem } from './problems.js';
import type { AskScopes, FileScope } from './scopes.js';
import { placeIn, type Place } from './usages.js';

/** The two texts as one: IntelliJ's unified diff. */
export interface Unified {
  text: string;
  /** Each line's line on the left and on the right, zero-based: none where it isn't on that side. */
  lines: readonly { a: number | undefined; b: number | undefined }[];
  /** Each change's lines: removed from `start` to `middle`, added from `middle` to `end`. */
  blocks: readonly { start: number; middle: number; end: number; change: Change }[];
}

/**
 * `a` and `b` as one text, with `changes` between them, as IntelliJ's `UnifiedFragmentBuilder`:
 * unchanged lines from the right, each change's left lines, then its right ones. Where unchanged
 * runs differ in length (blank lines ignored), the left's lines are numbered while it has them.
 */
export function unify(a: Text, b: Text, changes: readonly Change[]): Unified {
  const text: string[] = [];
  const lines: Unified['lines'][number][] = [];
  const blocks: Block[] = [];
  let [lineA, lineB] = [0, 0];
  const add = (doc: Text, line: number, numbers: Unified['lines'][number]) => {
    text.push(doc.line(line + 1).text);
    lines.push(numbers);
  };
  const equal = (toA: number, toB: number) => {
    for (let i = 0; lineB + i < toB; i++) {
      add(b, lineB + i, { a: lineA + i < toA ? lineA + i : undefined, b: lineB + i });
    }
  };
  for (const change of changes) {
    equal(change.start1, change.start2);
    const start = text.length;
    for (let n = change.start1; n < change.end1; n++) add(a, n, { a: n, b: undefined });
    const middle = text.length;
    for (let n = change.start2; n < change.end2; n++) add(b, n, { a: undefined, b: n });
    blocks.push({ start, middle, end: text.length, change });
    [lineA, lineB] = [change.end1, change.end2];
  }
  equal(a.lines, b.lines);
  return { text: text.join('\n'), lines, blocks };
}

type Block = Unified['blocks'][number];

/** A line's number in one of the two columns. */
class LineNumber extends GutterMarker {
  constructor(readonly n: number) {
    super();
  }
  override eq(other: LineNumber) {
    return other.n === this.n;
  }
  override toDOM() {
    return document.createTextNode(String(this.n));
  }
}

/** The texts were compared again: the numbers are redrawn. */
const renumber = StateEffect.define();
const renumbers = (tr: Transaction) => tr.effects.some((e) => e.is(renumber));
const renumbered = (update: ViewUpdate) => update.transactions.some(renumbers);

/** The unified text made again after an edit: not the user's, and not refused. */
const rebuilt = Annotation.define<boolean>();

/**
 * The sides' annotations among the unified text's lines: a line on the right has the right's, if
 * it's annotated, else the left's.
 */
export function annotatedLines(
  { lines }: Pick<Unified, 'lines'>,
  sides: Partial<Record<Side, TextAnnotation | undefined>>,
): TextAnnotation {
  const places = lines.map((numbers) => {
    const side = (['b', 'a'] as const).find((s) => sides[s] && numbers[s] !== undefined);
    return side && { of: sides[side] as TextAnnotation, line: numbers[side] as number };
  });
  // Asked of an annotated line alone: a place's.
  const at = (n: number) => places[n] as NonNullable<(typeof places)[number]>;
  const { a, b } = sides;
  /** A side's with nothing better to come. */
  const known = (side: TextAnnotation | undefined) => {
    if (!side) return undefined;
    const settled = { ...side };
    delete settled.later;
    return settled;
  };
  return {
    lines: places.map((place) => place?.of.lines[place.line] ?? null),
    tooltip: (n) => at(n).of.tooltip(at(n).line),
    menu: (n, event) => {
      at(n).of.menu(at(n).line, event);
    },
    click: (n) => {
      at(n).of.click(at(n).line);
    },
    hover: async (n) => at(n).of.hover?.(at(n).line),
    ...(a?.later || b?.later
      ? {
          later: Promise.all([a?.later, b?.later]).then(([laterA, laterB]) =>
            annotatedLines({ lines }, { a: laterA ?? known(a), b: laterB ?? known(b) }),
          ),
        }
      : {}),
  };
}

/** A text as CodeMirror splits it into lines. */
const textOf = (doc: string) => Text.of(doc.split(/\r\n?|\n/));

/** A diff of one file in one editor: read-only, or editable on the right's lines. */
export function UnifiedDiffEditor(props: Omit<DiffEditorProps, 'syncScroll' | 'align'>): Node {
  const container = document.createElement('div');
  container.className = 'cerebro-editor-diff';
  const shadow = container.attachShadow({ mode: 'open' });
  const layout = new CSSStyleSheet();
  layout.replaceSync(LAYOUT);
  shadow.adoptedStyleSheets = [layout];
  const frame = document.createElement('div');
  frame.className = 'cm-diff';
  shadow.append(frame);

  const a = textOf(props.original);
  let b = textOf(props.text);
  let unified: Unified = { text: '', lines: [], blocks: [] };
  const blocks = signal<Unified['blocks']>([]);
  const caret = signal(0);
  /** The lines of context folds leave, as last read. */
  let context = untracked(() => props.context?.() ?? CONTEXT);
  /** Each run of unchanged lines' fold level (`foldedLines`): before change `i`, and after all. */
  let levels: number[] = [];
  let expanders: (() => void)[] = [];

  const column = (side: 'a' | 'b') =>
    gutter({
      class: `cm-lineNumbers cm-diff-numbers-${side}`,
      lineMarker: (view, line) => {
        const n = unified.lines[view.state.doc.lineAt(line.from).number - 1]?.[side];
        return n === undefined ? null : new LineNumber(n + 1);
      },
      lineMarkerChange: renumbered,
      initialSpacer: () => new LineNumber((side === 'a' ? a : b).lines),
    });
  const numbers = [column('a'), column('b')];
  /** The lines the notes are on: the right's, and the removed ones. */
  const noteLines: FileLines = {
    of: (n) => {
      const { a, b } = unified.lines[n] ?? {};
      if (b !== undefined) return { line: b };
      return a === undefined ? undefined : { line: a, older: true };
    },
    at: ({ line, older }) =>
      older
        ? // One not removed is an unchanged one; one that's not shown (a blank ignored), the one before.
          Math.max(
            0,
            unified.lines.findLastIndex(({ a }) => a !== undefined && a <= line),
          )
        : unified.lines.findIndex(({ b }) => b === line),
  };
  const { fileSide = 'b' } = props;
  /** The text of the file as it is, and where a place in it is among both sides' lines. */
  const fileText = () => (fileSide === 'a' ? a : b).toString();
  const place = ({ line, column }: Place): Place => {
    const at = noteLines.at({ line, older: fileSide === 'a' || undefined });
    // Past its last line, where a range to its end may go: past the last here too.
    return { line: at < 0 ? unified.lines.length : at, column };
  };
  /** The other way: a place's in the file as it is, if its line is there. */
  const inFile = ({ line, column }: Place): Place | undefined => {
    const own = unified.lines[line]?.[fileSide];
    return own === undefined ? undefined : { line: own, column };
  };
  const askProblems =
    (ask: AskProblems): AskProblems =>
    async (_, soFar) => {
      const placed = (found: readonly Problem[]) =>
        found.map((p) => ({ ...p, from: place(p.from), to: place(p.to) }));
      const found = await ask(fileText(), (found, waiting) => {
        soFar(placed(found), waiting);
      });
      return found && placed(found);
    };
  const settings = new Compartment();
  const around = aroundText(props, (n) => {
    const { a, b } = unified.lines[n - 1] as Unified['lines'][number];
    return [a, b].map((line) => (line === undefined ? '' : String(line + 1)));
  });
  const todos = kept((pattern: RegExp | undefined) => todoMarks(language !== undefined, pattern));
  const typos = kept((wrong: Misspelled | undefined) =>
    wrong ? typoMarks(wrong, (line) => unified.lines[line]?.[fileSide] !== undefined) : [],
  );
  const among: FileAmong = {
    text: () => (fileSide === 'a' ? a : b),
    at: (line) => unified.lines.findIndex((numbers) => numbers[fileSide] === line),
    again: renumbers,
  };
  const covered = kept((lines: LineCoverage | undefined) =>
    lines ? lineCoverage(lines, among) : [],
  );
  const configure = (): Extension => [
    EditorState.tabSize.of(props.tabSize?.() ?? 4),
    todos(props.todos?.()),
    typos(props.typos?.()),
    props.pairs ? pairing(props.pairs()) : [],
    textSize(props.fontSize?.()),
    appearance(props, numbers),
    covered(props.coverage?.()),
    around(),
  ];
  /** Both sides' annotations, those that are annotated, asked of each side's text. */
  const annotated = annotations(() => {
    const asks = { a: props.annotate?.('a'), b: props.annotate?.('b') };
    if (!asks.a && !asks.b) return undefined;
    return async () => {
      const asked = unified;
      const [ofA, ofB] = await Promise.all([asks.a?.(a.toString()), asks.b?.(b.toString())]);
      return annotatedLines(asked, { a: ofA, b: ofB });
    };
  });
  /** What's edited on the right, for undo: the editor's own would lose its place as it's compared again. */
  const history = new TextHistory(b, rewritten);
  const language = languageFor(props.path);
  /** Puts lines into the commit, or takes them out. */
  const include = (commit: CommitProps, lines: readonly CommitLines[], goes: boolean) => {
    const committing = untracked(() => commit.committing());
    commit.onCommitting(commitWith(a, b, committing, lines, goes));
  };
  const committing = (commit: CommitProps): Extension => {
    const selected = (goes: boolean) => (shown: EditorView) => {
      const on = linesSelected(shown.state).flatMap(({ first, last }) =>
        unified.lines.slice(first, last + 1).flatMap(({ a, b }): CommitLines[] => {
          // An unchanged one is on both: only what's beside it would go.
          if (a !== undefined && b !== undefined) return [];
          const [side, line] =
            b === undefined ? (['a', a as number] as const) : (['b', b] as const);
          return [{ side, first: line, last: line }];
        }),
      );
      include(commit, on, goes);
      return true;
    };
    return [
      editorActions.of({ includeLines: selected(true), excludeLines: selected(false) }),
      commitChecks((line, goes) => {
        const on = blocks.peek().filter(({ start }) => start === line);
        include(
          commit,
          on.map(({ change }) => linesOfChange(change)),
          goes,
        );
      }),
    ];
  };
  const view = new EditorView({
    root: shadow,
    parent: frame,
    extensions: [
      // Before the line numbers, as a code editor's.
      annotated.extension,
      // First of what's always there: the line numbers, which `gutterObstacle` marks.
      settings.of(configure()),
      props.noteEvents ? diffNotes(props.noteEvents, noteLines) : [],
      props.commit ? committing(props.commit) : [],
      gutterObstacle,
      fullWidth,
      selection,
      EditorView.editorAttributes.of({ class: 'cm-diff-unified' }),
      props.onEdit ? editing() : EditorState.readOnly.of(true),
      EditorView.updateListener.of((update) => {
        const { state } = update;
        if (update.selectionSet) caret.set(state.doc.lineAt(state.selection.main.head).number - 1);
        if (caretMoved(update)) queueMicrotask(reveal);
      }),
      marks,
      props.problems ? [problemHighlights(askProblems(props.problems)), problemActions] : [],
      props.reading
        ? readsFile(props.reading, props.onEdit && write, { inFile, shown: place })
        : [],
      // Not Replace: Replace All would change the removed lines too.
      findAndReplace(false, FIND_KEYS),
      theme,
      diffTheme,
      syntaxHighlighting(highlight),
      shownFile.of(props.path),
      ...(language ? [language] : []),
    ],
  });

  gutterMenu(view, (event) => {
    const block = view.lineBlockAtHeight(event.clientY - view.documentTop);
    const numbers = unified.lines[view.state.doc.lineAt(block.from).number - 1];
    props.onGutterMenu?.(numbers?.b === undefined ? 'a' : 'b', event);
  });

  /** Where the caret was on the right after an edit, put back there once compared again. */
  let caretAt: { line: number; column: number } | undefined;
  /** A note being typed, likewise: as it was before the edit. */
  let draft = props.noteDraft?.kept?.[0];
  /** Each change's removed lines, which aren't edited: from the first's start to the last's end. */
  function removed(doc: Text): { from: number; to: number }[] {
    return unified.blocks
      .filter(({ start, middle }) => middle > start)
      .map(({ start, middle }) => ({ from: doc.line(start + 1).from, to: doc.line(middle).to }));
  }
  /** The right's text is another now, `state` what's shown of the one before. */
  function become(text: Text, state: EditorState): void {
    const was = b;
    b = text;
    draft ??= draftIn(state, view.dom, { a, b: was });
    // Before the edit's told: the notes are then where they are in its text.
    const moved = movedNotes(
      was,
      b,
      untracked(() => props.notes?.() ?? []),
    );
    if (moved.size > 0) props.noteEvents?.moved(moved);
    props.onEdit?.(b.toString());
    queueMicrotask(rediff);
  }
  /** The right's text from elsewhere than typing, the caret at an offset in it. */
  function rewritten(text: Text, caret: number): void {
    caretAt = placeIn(text, caret);
    become(text, view.state);
  }
  /** Where the caret is in the right's text; from a removed line, in the right's next. */
  function caretIn(state: EditorState): number {
    const { line, column } = placeIn(state.doc, state.selection.main.head);
    const above = unified.lines.slice(0, line).filter(({ b }) => b !== undefined).length;
    const own = b.line(Math.min(above + 1, b.lines));
    return Math.min(own.from + column, own.to);
  }
  /** The right's text made another, as an edit undo takes back. */
  function write(shown: EditorView, content: string): void {
    const changes = ChangeSet.of(changesTo(b, content), b.length);
    const caret = caretIn(shown.state);
    const after = changes.mapPos(caret);
    history.edited(
      changes,
      [caret, after],
      shown.state.update({ annotations: isolateHistory.of('full') }),
    );
    rewritten(changes.apply(b), after);
  }
  /** The right's lines edited, as IntelliJ's unified viewer edits its master side. */
  function editing(): Extension {
    return [
      textHistory.of(history),
      // Refused if it touches a removed line, or a line break beside one.
      EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged || tr.annotation(rebuilt)) return tr;
        const zones = removed(tr.startState.doc);
        const touched: boolean[] = [];
        tr.changes.iterChangedRanges((from, to) => {
          touched.push(zones.some((zone) => from <= zone.to && to >= zone.from));
        });
        return touched.includes(true) ? [] : tr;
      }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || update.transactions.some((t) => t.annotation(rebuilt))) return;
        // The right's text: every line but the removed ones, which the edit didn't touch.
        const zones = removed(update.startState.doc).map(({ from, to }) => ({
          from: update.changes.mapPos(from, 1),
          to: update.changes.mapPos(to, -1),
        }));
        const right: string[] = [];
        const { doc, selection } = update.state;
        const head = doc.lineAt(selection.main.head);
        // The caret's line on the right, for when it's shown again; a removed one's is the next.
        let caretLine = 0;
        for (let n = 1; n <= doc.lines; n++) {
          const line = doc.line(n);
          if (!zones.some(({ from, to }) => from <= line.from && line.from <= to)) {
            if (n < head.number) caretLine++;
            right.push(line.text);
          }
        }
        const text = Text.of(right);
        const own = text.line(Math.min(caretLine + 1, text.lines));
        const after = Math.min(own.from + selection.main.head - head.from, own.to);
        caretAt = placeIn(text, after);
        history.edited(
          ChangeSet.of(changesTo(b, text.toString()), b.length),
          [caretIn(update.startState), after],
          update.transactions[0] as Transaction,
        );
        become(text, update.startState);
      }),
    ];
  }

  /** The changes' lines, as the folds take them. */
  const ranges = (): LineRange[] =>
    blocks.peek().map(({ start, end }) => ({ start1: start, end1: end, start2: start, end2: end }));

  /** Marks each change's lines and text, and folds what's to be folded. */
  function mark() {
    const doc = view.state.doc;
    const decorations: Range<Decoration>[] = [];
    const gutterMarks: Range<GutterMarker>[] = [];
    for (const { start, middle, end, change } of blocks.peek()) {
      const words = change.parts !== undefined;
      for (let n = start; n < end; n++) {
        const kind = n < middle ? 'deleted' : 'inserted';
        const from = doc.line(n + 1).from;
        const lines = `cm-diff-line cm-diff-${kind}${words ? ' cm-diff-words' : ''}`;
        decorations.push(Decoration.line({ class: lines }).range(from));
        gutterMarks.push(MARKS[kind].range(from));
      }
      for (const part of change.parts ?? []) {
        // Removed text in the removed lines, added text in the added ones.
        const marked = [
          [start, part.fromA, part.toA, 'deleted'],
          [middle, part.fromB, part.toB, 'inserted'],
        ] as const;
        for (const [line, from, to, kind] of marked) {
          if (from === to) continue;
          const offset = doc.line(line + 1).from;
          const word = Decoration.mark({ class: `cm-diff-word-${kind}` });
          decorations.push(word.range(offset + from, offset + to));
        }
      }
    }
    const all = ranges();
    for (let i = 0; i <= all.length; i++) {
      const folded = foldedLines(all, i, 'a', doc.lines, levels[i] as number, context);
      if (!folded) continue;
      const widget = new Fold(
        folded.to - folded.from,
        expanders[i] as () => void,
        namesAt(view.state, folded.to),
      );
      const range = { from: doc.line(folded.from + 1).from, to: doc.line(folded.to).to };
      decorations.push(Decoration.replace({ widget, block: true }).range(range.from, range.to));
    }
    view.dispatch({
      effects: setMarks.of({
        decorations: Decoration.set(decorations, true),
        gutter: RangeSet.of(gutterMarks, true),
      }),
    });
  }

  /** Compares the texts again, as the policies say, and shows them as one. */
  function rediff() {
    const changes = compare(a, b, props.ignore?.() ?? 'none', props.highlight?.() ?? 'words');
    unified = unify(a, b, changes);
    // Only what's changed, so the caret stays where it was; not undone.
    view.dispatch({
      changes: changesTo(view.state.doc, unified.text),
      effects: renumber.of(null),
      annotations: [rebuilt.of(true), Transaction.addToHistory.of(false)],
    });
    if (caretAt) {
      const { line, column } = caretAt;
      const n = unified.lines.findIndex((numbers) => numbers.b === line);
      view.dispatch({
        selection: EditorSelection.cursor(view.state.doc.line(n + 1).from + column),
      });
      caretAt = undefined;
    }
    showNotes(
      view,
      untracked(() => props.notes?.() ?? []),
    );
    if (draft) reopenDraft(view, draft, { a, b });
    draft = undefined;
    blocks.set(unified.blocks);
    levels = changes.map(() => 0).concat(0);
    fold(props.collapse?.() ?? false);
  }
  /** All the unchanged lines folded, or none. */
  function fold(collapse: boolean) {
    levels = levels.map(() => (collapse ? 0 : 3));
    for (const line of cardLines(view)) {
      levels = unfoldedAt(levels, ranges(), 'a', view.state.doc.lines, line, context);
    }
    expanders = levels.map((_, i) => () => {
      // Shows more of them, or all: the next level that folds any.
      const lines = view.state.doc.lines;
      let level = (levels[i] as number) + 1;
      while (level < 3 && !foldedLines(ranges(), i, 'a', lines, level, context)) level++;
      levels[i] = level;
      mark();
    });
    mark();
  }

  /** The fold the caret was moved into opened, as side by side, and the caret shown. */
  function reveal() {
    const { doc } = view.state;
    const line = caret.peek();
    const shown = unfoldedAt(levels, ranges(), 'a', doc.lines, line, context);
    if (shown.every((level, i) => level === levels[i])) return;
    levels = shown;
    mark();
    const { head } = view.state.selection.main;
    view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) });
  }

  /** The caret to a change, scrolled to the middle. */
  const show = (block: Block, still = false) => {
    const at = view.state.doc.line(block.start + 1).from;
    view.dispatch({
      selection: EditorSelection.cursor(at),
      effects: still ? [] : EditorView.scrollIntoView(at, { y: 'center' }),
    });
  };
  const goTo = (block: Block | undefined) => {
    if (!block) return;
    show(block);
    view.focus();
  };
  const nextOf = () => blocks.get().find((block) => block.start > caret.get());
  const previousOf = () => blocks.get().findLast((block) => block.end <= caret.get());

  // Jump to Source: a line of the file's side, or for one it doesn't have, where it would be there.
  diffs.set(container, () => {
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    const n = line.number - 1;
    const side = props.fileSide ?? 'b';
    const own = unified.lines[n]?.[side];
    if (own !== undefined) return { line: own, column: head - line.from };
    const before = unified.lines.slice(0, n).findLast((numbers) => numbers[side] !== undefined);
    const last = (side === 'a' ? a : b).lines - 1;
    return { line: Math.min((before?.[side] ?? -1) + 1, last), column: 0 };
  });

  const typing = draft;
  rediff();
  // The caret at the first change, as IntelliJ opens a diff (or the last, if asked), scrolled to
  // the middle.
  const { scrollTo } = props;
  if (typeof scrollTo === 'object') {
    // The right's line asked for, where it is among both sides' lines: past the end, the last.
    const n = unified.lines.findIndex((numbers) => numbers.b === scrollTo.line);
    const line = n < 0 ? view.state.doc.lines - 1 : n;
    levels = unfoldedAt(levels, ranges(), 'a', view.state.doc.lines, line, context);
    mark();
    const at = view.state.doc.line(line + 1).from;
    view.dispatch({
      selection: EditorSelection.cursor(at),
      effects: EditorView.scrollIntoView(at, { y: 'center' }),
    });
  } else {
    const first = scrollTo === 'lastChange' ? blocks.peek().at(-1) : blocks.peek()[0];
    if (first) show(first, props.still);
  }

  const watch = effect(() => {
    view.dispatch({ effects: settings.reconfigure(configure()) });
    return undefined;
  });
  const annotating = annotated.watch(view);
  const { commit } = props;
  const checking =
    commit &&
    effect(() => {
      const shows = blocks
        .get()
        .map(({ start, change }) => ({ at: start, lines: linesOfChange(change) }));
      showChecks(view, shows, commitChanges(a, b, commit.committing()), (line) =>
        unified.lines.findIndex((numbers) => numbers.b === line),
      );
      return undefined;
    });
  let folding: string | undefined;
  const collapsing = effect(() => {
    const collapse = props.collapse?.() ?? false;
    const lines = props.context?.() ?? CONTEXT;
    const now = `${String(collapse)} ${String(lines)}`;
    context = lines;
    if (folding !== undefined && now !== folding) fold(collapse);
    folding = now;
    return undefined;
  });
  let policies: string | undefined;
  const comparing = effect(() => {
    const now = `${props.ignore?.() ?? 'none'} ${props.highlight?.() ?? 'words'}`;
    if (policies !== undefined && now !== policies) rediff();
    policies = now;
    return undefined;
  });
  /** The file's symbols, where they are among both sides' lines. */
  const { scopes } = props;
  const askScopes = async (ask: AskScopes) => {
    const placed = (some: readonly FileScope[]): FileScope[] =>
      some.map(({ name, from, to, at, children }) => ({
        name,
        from: place(from),
        to: place(to),
        at: place(at),
        children: placed(children),
      }));
    const asked = unified;
    const found = await ask(fileText());
    // Compared again since: asked again too.
    return found && unified === asked ? placed(found) : null;
  };
  const naming =
    scopes &&
    nameFolds(
      view,
      () => showsScopes(props),
      () => askScopes(scopes),
      mark,
    );
  const elsewhere = askingAgain(view, props.elsewhere);
  props.control?.({
    previous: () => {
      goTo(previousOf());
    },
    next: () => {
      goTo(nextOf());
    },
    hasPrevious: () => previousOf() !== undefined,
    hasNext: () => nextOf() !== undefined,
    focus: () => {
      view.focus();
    },
  });
  const shownNotes = effect(() => {
    const notes = props.notes?.();
    if (notes) showNotes(view, notes);
    return undefined;
  });
  // After the current task: the diff isn't in the document yet.
  if (typing) {
    queueMicrotask(() => {
      refocusDraft(view, typing);
    });
  }
  onCleanup(() => {
    if (props.noteDraft) {
      const now = draftIn(view.state, view.dom, { a, b });
      props.noteDraft.kept = now ? [now] : [];
    }
    shownNotes.dispose();
    annotating.dispose();
    checking?.dispose();
    watch.dispose();
    collapsing.dispose();
    comparing.dispose();
    naming?.dispose();
    elsewhere.dispose();
    view.destroy();
  });
  return container;
}
