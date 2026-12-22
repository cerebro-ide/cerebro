// A file's review notes in its diff (notes.ts), on both its sides: what the diff's editors, made
// again as the file's text changes elsewhere, need to go on where the last were; and following lines
// from one text to another.

import { ChangeSet, Text, type EditorState, type Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { editorActions } from './actions.js';
import { changesTo } from './document.js';
import {
  addNote,
  mapped,
  movedOf,
  notesField,
  placeOf,
  reviewNotes,
  setDraft,
  spanOf,
  type FileLines,
  type LineNote,
  type NoteEvents,
  type NotePlace,
  type Span,
  type Typed,
} from './notes.js';

/** A diff's texts: the file as it was, and as it is. */
export interface Sides {
  a: Text;
  b: Text;
}

/** What's typed in a note's field, on lines of the `text` of its side. */
interface Kept {
  text: Text;
  at: NotePlace;
  typed: Typed;
  /** What's selected in the field, if it had the keyboard. */
  selected: [number, number] | undefined;
}

/** Keeps the notes being typed in a diff for the one made after it: a new, empty one to start. */
export interface NoteDraft {
  kept?: readonly Kept[];
}

export interface DiffNotesProps {
  /** The review notes, on each side's lines; what's done with them goes to `noteEvents`. */
  notes?: () => readonly LineNote[];
  noteEvents?: NoteEvents;
  noteDraft?: NoteDraft;
}

/** The notes, and Add Review Note, in a diff's editor. */
export const diffNotes = (events: NoteEvents, lines?: FileLines): Extension => [
  reviewNotes(events, lines),
  editorActions.of({ addNote }),
];

type Lines = Pick<NotePlace, 'line' | 'last'>;

/** Lines of `was` once it's `now`, or where they were if they're gone. */
function follow(was: Text, now: Text) {
  const changes = ChangeSet.of(changesTo(was, now.toString()), was.length);
  const span = ({ line, last }: Lines): Span => ({
    from: was.line(line + 1).from,
    to: was.line(last + 1).to,
  });
  const place = ({ from, to }: Span): NotePlace => ({
    line: now.lineAt(from).number - 1,
    last: now.lineAt(to).number - 1,
    quote: now.sliceString(from, to),
  });
  return {
    place: (at: Lines): NotePlace | undefined => {
      const there = mapped(span(at), changes, now);
      return there && place(there);
    },
    near: (at: Lines): NotePlace => place(now.lineAt(changes.mapPos(span(at).from))),
  };
}

/** Where `notes`, on lines of `was`, are once it's `now`: those moved, or whose lines changed. */
export function movedNotes(
  was: Text,
  now: Text,
  notes: readonly LineNote[],
): Map<string, NotePlace | undefined> {
  const { place } = follow(was, now);
  const same = follow(was, was).place;
  const there = notes.filter(({ last, older }) => !older && last < was.lines);
  return movedOf(
    new Map(there.map((note) => [note.id, same(note)])),
    new Map(there.map((note) => [note.id, place(note)])),
  );
}

/** Where lines of the text `was` are in `now`, and what they say there; none if they're gone. */
export function followLines(was: string, now: string): (at: Lines) => NotePlace | undefined {
  const [from, to] = [was, now].map((text) => Text.of(text.split(/\r\n?|\n/))) as [Text, Text];
  const { place } = follow(from, to);
  return (at) => (at.last < from.lines ? place(at) : undefined);
}

const fieldOf = (dom: HTMLElement) =>
  dom.querySelector<HTMLTextAreaElement>('.cerebro-note__field');

/** The note being typed in an editor, `dom`, as its `state` has it, of a diff of `sides`. */
export function draftIn(state: EditorState, dom: HTMLElement, sides: Sides): Kept | undefined {
  const draft = state.field(notesField, false)?.draft;
  const at = draft && placeOf(state, draft);
  if (!at) return undefined;
  const field = fieldOf(dom);
  const focused = field?.matches(':focus') === true;
  return {
    text: at.older ? sides.a : sides.b,
    at,
    typed: draft.typed,
    selected: focused ? [field.selectionStart, field.selectionEnd] : undefined,
  };
}

/** Opens the field again with what was typed, on its lines as they are in `sides`. */
export function reopenDraft(view: EditorView, { text, at, typed }: Kept, sides: Sides): void {
  const { older } = at;
  const { place, near } = follow(text, older ? sides.a : sides.b);
  // All the file's lines are shown.
  const span = spanOf(view.state, { ...(place(at) ?? near(at)), older }) as Span;
  view.dispatch({ effects: setDraft.of({ ...span, typed }) });
}

/** Gives a field opened again the keyboard, if it had it. */
export function refocusDraft(view: EditorView, { selected }: Kept): void {
  const field = fieldOf(view.dom);
  if (!selected || !field) return;
  field.focus({ preventScroll: true });
  field.setSelectionRange(...selected);
}

/** The editor's lines, from 0, that a card or the field is under: folds leave them. */
export function cardLines(view: EditorView): number[] {
  const shown = view.state.field(notesField, false);
  if (!shown) return [];
  const spans: Span[] = shown.notes.filter(({ note }) => !note.folded);
  if (shown.draft) spans.push(shown.draft);
  return spans.map(({ to }) => view.state.doc.lineAt(to).number - 1);
}
