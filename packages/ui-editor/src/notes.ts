// Review notes on lines, after GitHub's and Orca's (docs/design-review-notes.md): a card under a
// note's lines, folding to its icon in a gutter after the line numbers, where a "+" shows on the
// line under the pointer. The "+", or the Add Review Note action, opens a field under the line, or
// under the selected lines. The notes move with their lines as the text's edited, and say where
// they've moved to, so whoever keeps them can.

import {
  Facet,
  RangeSet,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Range,
  type Text,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';

/** The lines a note's on, zero-based, the last included, and their text. */
export interface NotePlace {
  line: number;
  last: number;
  quote: string;
  /** Lines of the file as it was before the change a diff shows, its older side. */
  older?: true | undefined;
}

/** A note, as an editor shows it. */
export interface LineNote extends Omit<NotePlace, 'quote'> {
  id: string;
  text: string;
  /** Shown as its icon alone. */
  folded?: boolean | undefined;
  /** Sent to an agent already; and whether its lines have changed since. */
  sent?: 'same' | 'changed' | undefined;
}

/** What's done with the notes, for whoever keeps them. */
export interface NoteEvents {
  add(at: NotePlace, text: string): void;
  change(id: string, text: string): void;
  fold(id: string, folded: boolean): void;
  /** Deleted; or, one sent, resolved. */
  remove(id: string): void;
  /** One sent, to be sent again. */
  resend(id: string): void;
  /** Where the notes are once an edit has moved them or changed their lines; none, once removed. */
  moved(places: ReadonlyMap<string, NotePlace | undefined>): void;
}

/** A stretch of whole lines: from the first's start to the last's end. */
export interface Span {
  from: number;
  to: number;
}

/** What's typed in the field, kept as it's drawn again: a new note's, or note `id`'s. */
export interface Typed {
  id?: string;
  text: string;
}

export type Draft = Span & { typed: Typed };

/** What an editor shows of them. */
export interface Shown {
  notes: readonly (Span & { note: LineNote })[];
  draft: Draft | undefined;
  /** The line under the pointer, by its start. */
  over: number | undefined;
}

/**
 * The file's lines, where an editor doesn't show them one to one, or shows the file as it was (a
 * diff's): all numbers from 0.
 */
export interface FileLines {
  /** The file's line shown at the editor's `line`; none past them. */
  of(line: number): FileLine | undefined;
  /** Where the file's line is shown; negative if it isn't. */
  at(line: FileLine): number;
}

export type FileLine = Pick<NotePlace, 'line' | 'older'>;

const fileLines = Facet.define<FileLines, FileLines>({
  combine: ([lines]) => lines ?? { of: (line) => ({ line }), at: ({ line }) => line },
});

const setNotes = StateEffect.define<readonly LineNote[]>();
export const setDraft = StateEffect.define<Draft | undefined>();
const setOver = StateEffect.define<number | undefined>();

const linesAt = (doc: Text, from: number, to: number): Span => ({
  from: doc.lineAt(from).from,
  to: doc.lineAt(to).to,
});

/**
 * Lines after an edit: with what was typed in them, or in place of them; none once they're deleted
 * with a line break, so not when a line's emptied to be typed again.
 */
export function mapped(span: Span, changes: ChangeDesc, doc: Text): Span | undefined {
  let [before, after, gone] = [1, -1, false];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    // Deleted across an end: what's in its place is the lines' now.
    if (fromA <= span.from && toA > span.from) before = -1;
    if (fromA < span.to && toA >= span.to) after = 1;
    if (fromA <= span.from && toA >= span.to && toA - fromA > span.to - span.from) {
      gone = fromB === toB;
    }
  }, true);
  if (gone) return undefined;
  const from = changes.mapPos(span.from, before);
  return linesAt(doc, from, Math.max(from, changes.mapPos(span.to, after)));
}

/** The file's lines at `span`: those as it is, if there are, else as it was. */
export function placeOf(state: EditorState, { from, to }: Span): NotePlace | undefined {
  const { doc } = state;
  const lines = state.facet(fileLines);
  const all: (FileLine & { text: string })[] = [];
  const last = doc.lineAt(to).number;
  for (let n = doc.lineAt(from).number; n <= last; n++) {
    const line = lines.of(n - 1);
    if (line) all.push({ ...line, text: doc.line(n).text });
  }
  const older = all.every((line) => line.older);
  const on = older ? all : all.filter((line) => !line.older);
  const [first] = on;
  if (!first) return undefined;
  return {
    line: first.line,
    last: (on.at(-1) as FileLine).line,
    quote: on.map(({ text }) => text).join('\n'),
    ...(older ? { older } : {}),
  };
}

/** Where a place's lines are shown; none unless its first and last are. */
export function spanOf(
  state: EditorState,
  { line, last, older }: Omit<NotePlace, 'quote'>,
): Span | undefined {
  const { doc } = state;
  const lines = state.facet(fileLines);
  const [first, end] = [lines.at({ line, older }), lines.at({ line: last, older })];
  if (first < 0 || end < 0 || end >= doc.lines) return undefined;
  return { from: doc.line(first + 1).from, to: doc.line(end + 1).to };
}

const shown = StateField.define<Shown>({
  create: () => ({ notes: [], draft: undefined, over: undefined }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged) {
      const { doc } = tr.state;
      const draft = value.draft && mapped(value.draft, tr.changes, doc);
      next = {
        notes: value.notes.flatMap((each) => {
          const span = mapped(each, tr.changes, doc);
          return span ? [{ ...span, note: each.note }] : [];
        }),
        // Its lines gone, what's typed isn't: on the line they were at.
        draft: value.draft && {
          ...(draft ??
            linesAt(doc, tr.changes.mapPos(value.draft.from), tr.changes.mapPos(value.draft.from))),
          typed: value.draft.typed,
        },
        over: undefined,
      };
    }
    for (const effect of tr.effects) {
      if (effect.is(setNotes)) {
        next = {
          ...next,
          notes: effect.value.flatMap((note) => {
            const span = spanOf(tr.state, note);
            return span ? [{ ...span, note }] : [];
          }),
        };
      } else if (effect.is(setDraft)) next = { ...next, draft: effect.value };
      else if (effect.is(setOver)) next = { ...next, over: effect.value };
    }
    return next;
  },
  // Between a document's editors, the field with what's typed in it: the notes are given again.
  toJSON: ({ draft }) => draft ?? null,
  fromJSON: (draft: Draft | null) => ({ notes: [], draft: draft ?? undefined, over: undefined }),
});

/** The field an editor's state is kept with between editors (`KEPT`). */
export const notesField = shown;

/** "line 21", "lines 14–15". */
const whichLines = ({ line, last }: NotePlace) =>
  line === last ? `line ${String(line + 1)}` : `lines ${String(line + 1)}–${String(last + 1)}`;

function button(name: string, className: string, run: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = name;
  element.addEventListener('click', run);
  return element;
}

/**
 * A card's box and its first row: what it is, and its lines; `row`, what's put between the lines,
 * holds the box's margins, which CodeMirror's heights leave out (measured: the lines after a card
 * 12px off their numbers, and a press on one going to the next).
 */
function card(title: string, where: string, className: string) {
  const row = document.createElement('div');
  row.className = 'cerebro-noteRow';
  const box = document.createElement('div');
  box.className = className;
  row.append(box);
  // The text's menu isn't the card's.
  box.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  const head = document.createElement('div');
  head.className = 'cerebro-note__head';
  const name = document.createElement('b');
  name.textContent = title;
  const lines = document.createElement('span');
  lines.className = 'cerebro-note__lines';
  lines.textContent = where;
  head.append(name, lines);
  box.append(head);
  return { row, box, head };
}

class Card extends WidgetType {
  constructor(
    readonly note: LineNote,
    readonly where: string,
    readonly events: NoteEvents,
  ) {
    super();
  }

  override eq(other: Card): boolean {
    return (
      other.note.id === this.note.id &&
      other.note.text === this.note.text &&
      other.note.sent === this.note.sent &&
      other.where === this.where
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const { id, text, sent } = this.note;
    const { row, box, head } = card(
      sent ? 'Sent' : 'Note',
      sent === 'changed' ? `${this.where} · changed since` : this.where,
      `cerebro-note${sent ? ' cerebro-note--sent' : ''}`,
    );
    head.append(
      sent
        ? button('Send Again', 'cerebro-note__action', () => {
            this.events.resend(id);
          })
        : button('Edit', 'cerebro-note__action', () => {
            const at = view.state.field(shown).notes.find(({ note }) => note.id === id) as Span;
            begin(view, { from: at.from, to: at.to, typed: { id, text } });
          }),
      button(sent ? 'Resolve' : 'Delete', 'cerebro-note__action', () => {
        this.events.remove(id);
        view.focus();
      }),
    );
    const body = document.createElement('div');
    body.className = 'cerebro-note__text';
    body.textContent = text;
    box.append(body);
    return row;
  }
}

/** Closes the field; the keyboard goes back to the text. */
function close(view: EditorView): void {
  view.dispatch({ effects: setDraft.of(undefined) });
  view.focus();
}

class Field extends WidgetType {
  constructor(
    readonly typed: Typed,
    readonly where: string,
    readonly events: NoteEvents,
  ) {
    super();
  }

  override eq(other: Field): boolean {
    return other.typed === this.typed && other.where === this.where;
  }

  /** Its lines' numbers changed: the field stays, with its caret. */
  override updateDOM(dom: HTMLElement, _view: EditorView, from: this): boolean {
    if (from.typed !== this.typed) return false;
    (dom.querySelector('.cerebro-note__lines') as HTMLElement).textContent = this.where;
    return true;
  }

  override toDOM(view: EditorView): HTMLElement {
    const { typed, events } = this;
    const adding = typed.id === undefined;
    const { row, box } = card(
      adding ? 'New note' : 'Note',
      this.where,
      'cerebro-note cerebro-note--field',
    );
    const field = document.createElement('textarea');
    field.className = 'cerebro-note__field';
    field.setAttribute('aria-label', 'Review note');
    field.rows = 2;
    field.value = typed.text;
    const accept = () => {
      const text = typed.text.trim();
      if (text === '') return;
      // Drawn, so there.
      const draft = view.state.field(shown).draft as Draft;
      const at = placeOf(view.state, draft) as NotePlace;
      close(view);
      if (typed.id === undefined) events.add(at, text);
      else events.change(typed.id, text);
    };
    const ok = button(
      adding ? 'Add Note' : 'Save',
      'cerebro-note__button cerebro-note__button--default',
      accept,
    );
    const cancel = button('Cancel', 'cerebro-note__button', () => {
      close(view);
    });
    const allow = () => {
      ok.disabled = typed.text.trim() === '';
    };
    allow();
    field.addEventListener('input', () => {
      typed.text = field.value;
      allow();
      // It grows with its text.
      view.requestMeasure();
    });
    box.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') close(view);
      else if (event.key === 'Enter' && event.target === field && !event.shiftKey) accept();
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    const buttons = document.createElement('div');
    buttons.className = 'cerebro-note__buttons';
    const hint = document.createElement('span');
    hint.className = 'cerebro-note__lines';
    hint.textContent = `Enter ${adding ? 'adds' : 'saves'}, Shift+Enter breaks the line`;
    buttons.append(ok, cancel, hint);
    box.append(field, buttons);
    return row;
  }
}

/**
 * Gives the field the keyboard, scrolled to down or up alone: the browser's own way of showing what
 * it focuses moves the text sideways too (seen in the app).
 */
function focusField(view: EditorView): void {
  // Drawn: the editor was just scrolled to it.
  const field = view.dom.querySelector('.cerebro-note__field') as HTMLElement;
  field.focus({ preventScroll: true });
  const card = (field.parentElement as HTMLElement).getBoundingClientRect();
  const { top, bottom } = view.scrollDOM.getBoundingClientRect();
  view.scrollDOM.scrollTop += Math.max(0, card.bottom - bottom) + Math.min(0, card.top - top);
}

/** Opens the field; one with something typed in it stays instead, shown. */
function begin(view: EditorView, draft: Draft): void {
  const open = view.state.field(shown).draft;
  const typing = open !== undefined && open.typed.text.trim() !== '';
  const kept = typing ? open : draft;
  view.dispatch({
    // The caret there unfolds what it may be folded away in.
    ...(typing ? { selection: { anchor: open.to } } : {}),
    effects: [setDraft.of(kept), EditorView.scrollIntoView(kept.to)],
  });
  focusField(view);
}

/** The selection's lines: not the one it ends at the start of. */
function selectedLines({ doc, selection: { main } }: EditorState): Span {
  const last = doc.lineAt(main.to);
  return linesAt(doc, main.from, !main.empty && main.to === last.from ? main.to - 1 : main.to);
}

/** Add Review Note: a field for one on the caret's line, or the selection's. */
export function addNote(view: EditorView): boolean {
  begin(view, { ...selectedLines(view.state), typed: { text: '' } });
  return true;
}

/** IntelliJ's balloon icon's shape (a claim: drawn after it, not its own drawing). */
const SHAPE = 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z';

/** The line's "+", or its notes' icon, which folds and unfolds them. */
class Mark extends GutterMarker {
  constructor(readonly notes: readonly LineNote[]) {
    super();
  }

  override eq(other: Mark): boolean {
    return (
      other.notes.length === this.notes.length &&
      other.notes.every(({ id, folded }, i) => {
        const mine = this.notes[i] as LineNote;
        return mine.id === id && mine.folded === folded;
      })
    );
  }

  override toDOM(): Node {
    const element = document.createElement('span');
    if (this.notes.length === 0) {
      element.className = 'cerebro-noteAdd';
      element.title = 'Add Review Note';
      element.textContent = '+';
    } else {
      element.className = 'cerebro-noteIcon';
      element.title = this.notes.some(({ folded }) => folded) ? 'Show Note' : 'Hide Note';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '1 1.5 14 13');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', SHAPE);
      svg.append(path);
      element.append(svg);
    }
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', element.title);
    return element;
  }
}

const NOTED = Decoration.line({ class: 'cerebro-noted' });

/** The cards, the field, and the noted lines' colour. */
function decorate(state: EditorState, events: NoteEvents): DecorationSet {
  const { notes, draft } = state.field(shown);
  const { doc } = state;
  const lines = new Set<number>();
  const cards: Range<Decoration>[] = [];
  const add = (span: Span, widget: (where: string) => WidgetType) => {
    const place = placeOf(state, span);
    // None for the moment a unified diff is edited, until it's compared again.
    if (!place) return;
    for (let at = span.from; at <= span.to; at = doc.lineAt(at).to + 1) lines.add(at);
    const card = Decoration.widget({ widget: widget(whichLines(place)), block: true, side: 1 });
    cards.push(card.range(span.to));
  };
  for (const each of notes) {
    if (each.note.folded || each.note.id === draft?.typed.id) continue;
    add(each, (where) => new Card(each.note, where, events));
  }
  if (draft) {
    add(draft, (where) => new Field(draft.typed, where, events));
  }
  return Decoration.set([...[...lines].map((at) => NOTED.range(at)), ...cards], true);
}

/** Each noted line's icon, on its last line, and the "+" on the line under the pointer. */
function marksOf(state: EditorState): RangeSet<GutterMarker> {
  const { notes, over } = state.field(shown);
  const byLine = new Map<number, LineNote[]>(over === undefined ? [] : [[over, []]]);
  for (const { to, note } of notes) {
    const at = state.doc.lineAt(to).from;
    byLine.set(at, [...(byLine.get(at) ?? []), note]);
  }
  return RangeSet.of(
    [...byLine].map(([at, on]) => new Mark(on).range(at)),
    true,
  );
}

/** Shows `notes` in `view`, in place of those it shows. */
export function showNotes(view: EditorView, notes: readonly LineNote[]): void {
  view.dispatch({ effects: setNotes.of(notes) });
}

/**
 * The notes' cards and gutter; `events` is told what's done with them. With `lines`,
 * whoever makes the editor's text says where an edit moves the notes.
 */
export function reviewNotes(events: NoteEvents, lines?: FileLines): Extension {
  const pointer = ViewPlugin.define((view) => {
    const over = (at: number | undefined) => {
      if (view.state.field(shown).over !== at) view.dispatch({ effects: setOver.of(at) });
    };
    const move = (event: MouseEvent) => {
      const height = event.clientY - view.documentTop;
      // Below the last line, none.
      over(height > view.contentHeight ? undefined : view.lineBlockAtHeight(height).from);
    };
    const leave = () => {
      over(undefined);
    };
    view.dom.addEventListener('mousemove', move);
    view.dom.addEventListener('mouseleave', leave);
    return {
      destroy() {
        view.dom.removeEventListener('mousemove', move);
        view.dom.removeEventListener('mouseleave', leave);
      },
    };
  });
  // The cards are as wide as what shows of the text, and stay there as it's scrolled sideways.
  const width = ViewPlugin.define((view) => {
    const measure = {
      key: 'cerebro-notes',
      read: () => {
        // There: the notes' is one of them.
        const gutters = (view.dom.querySelector('.cm-gutters') as Element).getBoundingClientRect()
          .width;
        return { gutters, room: view.scrollDOM.clientWidth - gutters };
      },
      write: ({ gutters, room }: { gutters: number; room: number }) => {
        view.dom.style.setProperty('--cerebro-note-left', `${String(gutters)}px`);
        view.dom.style.setProperty('--cerebro-note-room', `${String(room)}px`);
      },
    };
    view.requestMeasure(measure);
    return {
      update(update) {
        if (update.geometryChanged) view.requestMeasure(measure);
      },
    };
  });
  return [
    shown,
    width,
    EditorView.decorations.compute([shown], (state) => decorate(state, events)),
    pointer,
    gutter({
      class: 'cerebro-notes',
      markers: (view) => marksOf(view.state),
      // Its width kept with nothing in it.
      initialSpacer: () => new Mark([]),
      domEventHandlers: {
        mousedown(view, line, event) {
          const pressed = event.target as Element;
          if ((event as MouseEvent).button !== 0) return false;
          const { doc } = view.state;
          if (pressed.closest('.cerebro-noteAdd')) {
            const selected = selectedLines(view.state);
            const on =
              !view.state.selection.main.empty &&
              selected.from <= line.from &&
              line.from <= selected.to;
            begin(view, {
              ...(on ? selected : linesAt(doc, line.from, line.from)),
              typed: { text: '' },
            });
          } else if (pressed.closest('.cerebro-noteIcon')) {
            const on = view.state
              .field(shown)
              .notes.filter(({ to }) => doc.lineAt(to).from === line.from)
              .map(({ note }) => note);
            const folded = !on.some((note) => note.folded);
            for (const { id } of on) events.fold(id, folded);
          } else return false;
          event.preventDefault();
          return true;
        },
      },
    }),
    lines ? fileLines.of(lines) : EditorView.updateListener.of(tellMoved(events)),
  ];
}

/** Tells where an edit has moved the notes to. */
const tellMoved = (events: NoteEvents) => (update: ViewUpdate) => {
  if (!update.docChanged) return;
  const places = (state: EditorState) =>
    new Map(state.field(shown).notes.map((each) => [each.note.id, placeOf(state, each)]));
  const moved = movedOf(places(update.startState), places(update.state));
  if (moved.size > 0) events.moved(moved);
};

/** Those of the notes whose place, or lines, are others than before. */
export function movedOf(
  before: ReadonlyMap<string, NotePlace | undefined>,
  after: ReadonlyMap<string, NotePlace | undefined>,
): Map<string, NotePlace | undefined> {
  const moved = new Map<string, NotePlace | undefined>();
  for (const [id, was] of before) {
    const now = after.get(id);
    if (now?.line !== was?.line || now?.last !== was?.last || now?.quote !== was?.quote) {
      moved.set(id, now);
    }
  }
  return moved;
}
