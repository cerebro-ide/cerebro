// Review notes, per worktree (docs/design-review-notes.md): what's said about lines of its files,
// kept between runs, following their lines; and the prompt that sends them to an agent.

import {
  followLines,
  type DiffNotesProps,
  type LineNote,
  type NoteEvents,
  type NotePlace,
} from '@cerebro-ide/ui-editor';
import { computed, untracked } from '@cerebro-ide/reactive';
import { KeptLists, type Moved } from './kept-lists.js';

export interface ReviewNote extends NotePlace {
  id: string;
  /** Its file. */
  path: string;
  text: string;
  folded?: boolean;
  /**
   * Its lines aren't in the file; `line` is where they were, and `quote` what they said. With
   * `older`, they were a change's removed ones, or as it was before it: they aren't looked for.
   */
  gone?: true;
  /** The session it was sent to, and what its lines said then. */
  sent?: { session: string; quote: string };
}

const lists = new KeptLists<ReviewNote>('cerebro.reviewNotes');

/** A worktree's notes, in the order added. */
export function notesOf(worktree: string): readonly ReviewNote[] {
  return lists.of(worktree);
}

/** Files moved: their notes go with them. */
export function moveNotedFiles(worktree: string, moved: Moved): void {
  lists.move(worktree, moved);
}

export function addReviewNote(worktree: string, path: string, at: NotePlace, text: string): void {
  lists.keep(worktree, [...notesOf(worktree), { id: crypto.randomUUID(), path, ...at, text }]);
}

/** Changes the notes `ids`, those there are. */
function change(
  worktree: string,
  ids: ReadonlySet<string>,
  changed: (note: ReviewNote) => ReviewNote,
): void {
  lists.keep(
    worktree,
    notesOf(worktree).map((note) => (ids.has(note.id) ? changed(note) : note)),
  );
}

export function rewordNote(worktree: string, id: string, text: string): void {
  change(worktree, new Set([id]), (note) => ({ ...note, text }));
}

export function foldNote(worktree: string, id: string, folded: boolean): void {
  change(worktree, new Set([id]), (note) => ({ ...note, folded }));
}

/** Deletes notes; or resolves those sent: they're gone either way. */
export function removeNotes(worktree: string, ids: ReadonlySet<string>): void {
  lists.keep(
    worktree,
    notesOf(worktree).filter((note) => !ids.has(note.id)),
  );
}

/** The notes were sent to a session. */
export function notesSent(worktree: string, ids: ReadonlySet<string>, session: string): void {
  change(worktree, ids, (note) => ({ ...note, sent: { session, quote: note.quote } }));
}

/** Notes sent, to be sent again. */
export function resendNotes(worktree: string, ids: ReadonlySet<string>): void {
  change(worktree, ids, (note) => {
    const again = { ...note };
    delete again.sent;
    return again;
  });
}

const placed = (note: ReviewNote, at: NotePlace | undefined): ReviewNote => {
  if (!at) return { ...note, gone: true };
  const there = { ...note, ...at };
  delete there.gone;
  return there;
};

/** An edit moved the notes, or changed their lines; those without a place lost them. */
export function moveNotes(
  worktree: string,
  places: ReadonlyMap<string, NotePlace | undefined>,
): void {
  change(worktree, new Set(places.keys()), (note) => placed(note, places.get(note.id)));
}

/** Whether what a note sent was on has changed since: a place to look, not a claim it's done. */
export function changedSince(note: ReviewNote): boolean {
  return note.sent !== undefined && (note.gone === true || note.quote !== note.sent.quote);
}

/** A file's notes, as its editor shows them. */
export function notesIn(worktree: string, path: string): LineNote[] {
  return notesOf(worktree)
    .filter((note) => note.path === path && !note.gone)
    .map((note) => shownAt(note, note));
}

/** A note, as an editor shows it on lines. */
const shownAt = (note: ReviewNote, { line, last, older }: Omit<NotePlace, 'quote'>): LineNote => ({
  id: note.id,
  line,
  last,
  ...(older ? { older } : {}),
  text: note.text,
  folded: note.folded,
  sent: note.sent && (changedSince(note) ? 'changed' : 'same'),
});

/** A file's notes for an editor or a diff of it, and what's done with them there. */
export function fileNotes(
  worktree: string,
  path: string,
): { notes: () => readonly LineNote[]; noteEvents: NoteEvents } {
  return {
    notes: () => notesIn(worktree, path),
    noteEvents: {
      add: (at, text) => {
        addReviewNote(worktree, path, at, text);
      },
      change: (id, text) => {
        rewordNote(worktree, id, text);
      },
      fold: (id, folded) => {
        foldNote(worktree, id, folded);
      },
      remove: (id) => {
        removeNotes(worktree, new Set([id]));
      },
      resend: (id) => {
        resendNotes(worktree, new Set([id]));
      },
      moved: (places) => {
        moveNotes(worktree, places);
      },
    },
  };
}

/** What a diff of a file shows: its texts, and the file's now. */
export interface DiffTexts {
  original: string;
  /** Its right side, as it's edited there. */
  text: () => string;
  /** The file as it is, read reactively, when `text` is as it was at a commit; none if it's gone. */
  now?: () => string | undefined;
}

/**
 * A file's notes for a diff of it. A note is on the file as it is: one left on a line of `text`, or
 * of `original`, is put where that line is now; if it isn't there, it's kept as said of a line gone.
 * Each is shown on the side that says what it's on.
 */
export function notesInDiff(
  worktree: string,
  path: string,
  { original, text, now }: DiffTexts,
): Required<Pick<DiffNotesProps, 'notes' | 'noteEvents'>> {
  const { notes, noteEvents } = fileNotes(worktree, path);
  /** The file as it is, and the lines of `text` in it. */
  const current = computed(() => {
    const file = now?.();
    return file === undefined
      ? undefined
      : { toFile: followLines(text(), file), toText: followLines(file, text()) };
  });
  const originalLines = linesIn(original);
  /** Where a note is on the right, if it's there; `gone`, one whose lines aren't in the file. */
  const onRight = (note: ReviewNote): NotePlace | undefined => {
    if (note.gone) return note.older ? undefined : exactly(note, linesIn(text()));
    const at = current.get()?.toText(note);
    return at && [note.quote, note.sent?.quote].includes(at.quote) ? at : undefined;
  };
  return {
    notes: () => {
      const gone = notesOf(worktree).filter((note) => note.path === path);
      const right = now
        ? gone.flatMap((note) => {
            const at = onRight(note);
            return at ? [shownAt(note, at)] : [];
          })
        : notes();
      const there = new Set(right.map(({ id }) => id));
      const left = gone.flatMap((note) => {
        const at = note.gone && !there.has(note.id) ? exactly(note, originalLines) : undefined;
        return at ? [shownAt(note, { ...at, older: true })] : [];
      });
      return [...right, ...left];
    },
    noteEvents: {
      ...noteEvents,
      add: (at, said) => {
        // The same lines, there still.
        const same = (place: NotePlace | undefined) =>
          place?.quote === at.quote ? place : undefined;
        const { older, ...was } = at;
        const right = older ? same(followLines(original, text())(at)) : was;
        const there = right && (now ? same(untracked(() => current.get()?.toFile(right))) : right);
        if (there) addReviewNote(worktree, path, there, said);
        else {
          const lost = right ? { ...right, gone: true as const } : { ...at, gone: true as const };
          lists.keep(worktree, [
            ...notesOf(worktree),
            { id: crypto.randomUUID(), path, ...lost, text: said },
          ]);
        }
      },
    },
  };
}

const linesIn = (text: string) => text.split(/\r\n?|\n/);

/**
 * Where a note is in a file changed with no editor to follow it (by an agent, say): still there;
 * else where its lines are now, the nearest; else the same lines, whatever they say, if there are as
 * many. One whose lines were gone is back only where they alone are: undone, or moved.
 */
export function placeNow(note: ReviewNote, lines: readonly string[]): NotePlace | undefined {
  const { isAt, at, found } = lookFor(note.quote, lines);
  if (!note.gone && isAt(note.line)) return at(note.line);
  if (note.gone) return found.length === 1 ? at(found[0] as number) : undefined;
  const near = (line: number) => Math.abs(line - note.line);
  const [nearest] = found.sort((a, b) => near(a) - near(b));
  if (nearest !== undefined) return at(nearest);
  return note.last < lines.length ? at(note.line) : undefined;
}

/** Where lines saying `quote` are among `lines`; a blank one isn't looked for. */
function lookFor(quote: string, lines: readonly string[]) {
  const texts = quote.split('\n');
  const isAt = (line: number) => texts.every((text, i) => lines[line + i] === text);
  const at = (line: number): NotePlace => ({
    line,
    last: line + texts.length - 1,
    quote: lines.slice(line, line + texts.length).join('\n'),
  });
  return {
    isAt,
    at,
    found: quote.trim() === '' ? [] : lines.flatMap((_, i) => (isAt(i) ? [i] : [])),
  };
}

/** Where a note's lines are in a text they may be from: where they were, or where they alone are. */
function exactly(note: ReviewNote, lines: readonly string[]): NotePlace | undefined {
  const { isAt, at, found } = lookFor(note.quote, lines);
  if (isAt(note.line)) return at(note.line);
  return found.length === 1 ? at(found[0] as number) : undefined;
}

/** Puts a file's notes where their lines are in `text`: those an editor followed are there. */
export function settleNotes(worktree: string, path: string, text: string): void {
  const lines = linesIn(text);
  const places = new Map<string, NotePlace | undefined>();
  for (const note of notesOf(worktree)) {
    if (note.path !== path || note.older) continue;
    const now = placeNow(note, lines);
    const same = now
      ? !note.gone && now.line === note.line && now.last === note.last && now.quote === note.quote
      : note.gone;
    if (!same) places.set(note.id, now);
  }
  if (places.size > 0) moveNotes(worktree, places);
}

/** Notes by file, in the files' order by path, and each file's by line. */
export function byFile(notes: readonly ReviewNote[]): Map<string, ReviewNote[]> {
  const files = new Map<string, ReviewNote[]>();
  for (const note of [...notes].sort((a, b) =>
    a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1,
  )) {
    files.set(note.path, [...(files.get(note.path) ?? []), note]);
  }
  return files;
}

/** "line 21", "lines 14–15", "line 21, removed" (a change's), "lines removed" (since). */
export function linesOf({ gone, older, line, last }: ReviewNote): string {
  if (gone && !older) return 'lines removed';
  const lines =
    line === last ? `line ${String(line + 1)}` : `lines ${String(line + 1)}–${String(last + 1)}`;
  return older ? `${lines}, removed` : lines;
}

/** How many of a note's lines the prompt quotes: the agent can read the rest (a claim). */
const QUOTED = 20;

/** "a.ts", "a.ts and b.ts", "a.ts and 2 more files". */
function filesOf(notes: readonly ReviewNote[]): string {
  const names = [...byFile(notes).keys()].map((path) => path.slice(path.lastIndexOf('/') + 1));
  const [first, second] = names as [string, string?];
  if (second === undefined) return first;
  return `${first} and ${names.length === 2 ? second : `${String(names.length - 1)} more files`}`;
}

/**
 * The prompt that sends notes: each with its place and its lines, then what's said about it all. It
 * starts with the files, as a session's named after the start of its first prompt.
 */
export function reviewPrompt(
  worktree: string,
  notes: readonly ReviewNote[],
  overall: string,
): string {
  const each = [...byFile(notes).values()].flat().map((note, i) => {
    const lines = note.quote.split('\n');
    const more = lines.length - QUOTED;
    return [
      `${String(i + 1)}. ${note.path.slice(worktree.length + 1)}, ${
        note.gone && !note.older ? 'lines removed since' : linesOf(note).replace('–', '-')
      }:`,
      ...lines.slice(0, QUOTED).map((line) => `> ${line}`),
      ...(more > 0 ? [`> … (${String(more)} more)`] : []),
      note.text,
    ].join('\n');
  });
  // Something about it all alone: as it is.
  if (notes.length === 0) return overall;
  return [
    `Review notes on ${filesOf(notes)}: please address them.`,
    ...each,
    ...(overall === '' ? [] : [overall]),
  ].join('\n\n');
}
