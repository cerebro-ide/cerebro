// A file's text while it's open, as IntelliJ's documents: it outlives the editors that show it, so
// switching tabs keeps the edits, the selection and the undo history. It knows the text last read
// from or saved to disk, and so whether it's modified. Lines are joined as the file joined them,
// with the first line separator it has, as IntelliJ detects it: CodeMirror reads any, and writes
// `\n` unless told otherwise; one with none (a new file, a line alone) takes the one it's given, as
// IntelliJ's takes Code Style's (`FileDocumentManagerImpl.getLineSeparator`), and keeps it while
// it's open (its `LINE_SEPARATOR_KEY`). A byte order mark isn't shown, and is saved as it was read, as
// IntelliJ keeps one. Both can be changed, as IntelliJ's status bar changes them: the file is then
// modified until it's saved.

import { historyField } from '@codemirror/commands';
import { ChangeSet, Text, type StateEffect } from '@codemirror/state';
import { computed, signal, type Computed, type Signal } from '@cerebro-ide/reactive';
import type { FoldedPart } from './folding.js';
import { historyNames } from './history.js';
import { notesField } from './notes.js';
import { characterChanges } from './sequences.js';
import type { Place } from './usages.js';

/**
 * The fields an editor's state is kept with between editors: the undo history, and a review note
 * being typed, with the rest.
 */
export const KEPT = { history: historyField, historyNames, notes: notesField };

/** Where an editor is in a file: its caret, its top line, and what's folded. */
export interface EditorPlace {
  caret: Place;
  /** The line at the top, zero-based. */
  top: number;
  folds: readonly FoldedPart[];
}

export class EditorDocument {
  /** The text in the editor. */
  readonly text: Signal<Text>;
  /** The text on disk, as last read or saved. */
  readonly disk: Signal<Text>;
  /** Whether the text differs from what's on disk. */
  readonly modified: Computed<boolean>;
  /** How the file is written: its line separator, byte order mark and encoding. Read reactively. */
  readonly format: Signal<FileFormat>;
  /** How the file on disk is written, as last read or saved. */
  private readonly diskFormat: Signal<FileFormat>;
  /** The last editor's state (selection, history), for the next one; undefined before any. */
  state: unknown;
  /** What was folded in the last editor, for the next one. */
  folds: readonly FoldedPart[] = [];
  /** Where the document's first editor opens: as it was left in an earlier run. */
  start: EditorPlace | undefined;
  /** Where the last editor was scrolled (`EditorView.scrollSnapshot`), for the next one. */
  scroll: StateEffect<unknown> | undefined;
  /**
   * The last change made through `edit`: an editor showing the text it was made to takes it as an
   * edit, by its name for undo (Replace without one).
   */
  lastEdit: { before: Text; changes: ChangeSet; name?: string } | undefined;

  /**
   * `separator`: the line separator for content that has none, `\n` unless given; `encoding`: what
   * the file's in.
   */
  constructor(content: string, separator: LineSeparator = '\n', encoding = UTF8) {
    const format = formatOf(content, separator, encoding);
    this.format = signal(format);
    this.diskFormat = signal(format);
    const text = textOf(content);
    this.text = signal(text);
    this.disk = signal(text);
    this.modified = computed(
      () =>
        !this.text.get().eq(this.disk.get()) ||
        !sameFormat(this.format.get(), this.diskFormat.get()),
    );
  }

  /** How the file joins its lines. Read reactively. */
  get lineSeparator(): LineSeparator {
    return this.format.get().lineSeparator;
  }

  /** Whether the file starts with a byte order mark. Read reactively. */
  get bom(): boolean {
    return this.format.get().bom;
  }

  /** The text as the file holds it, with its line separator and byte order mark. */
  content(): string {
    const { lineSeparator, bom } = this.format.peek();
    return (bom ? BOM : '') + this.text.peek().sliceString(0, undefined, lineSeparator);
  }

  /** The file's content on disk, as last read or saved: what a save expects to write over. */
  diskContent(): string {
    const { lineSeparator, bom } = this.diskFormat.peek();
    return (bom ? BOM : '') + this.disk.peek().sliceString(0, undefined, lineSeparator);
  }

  /** The text was saved, as `format` says: it's what's on disk now. */
  saved(text: Text = this.text.peek(), format: FileFormat = this.format.peek()): void {
    this.disk.set(text);
    this.diskFormat.set(format);
  }

  /**
   * Changes the text from outside an editor (Replace in Files), at offsets into the text as it is.
   * An editor showing it takes the change as an edit, which undo takes back, as `name`.
   */
  edit(changes: readonly { from: number; to: number; insert: string }[], name?: string): void {
    const before = this.text.peek();
    const set = ChangeSet.of(changes, before.length);
    this.lastEdit = { before, changes: set, ...(name === undefined ? {} : { name }) };
    this.text.set(set.apply(before));
  }

  /** Whether the file's content on disk is other than the text last read from or saved to it. */
  changedFrom(content: string): boolean {
    return !textOf(content).eq(this.disk.peek());
  }

  /**
   * A conflict between the edits and the file changed on disk, resolved, as IntelliJ's File Cache
   * Conflict: the text becomes `content` (the disk's, the edits', or a merge of both), as an edit undo
   * takes back, and the disk's is `disk`, so the next save writes the text over it.
   */
  resolve(content: string, disk: string): void {
    this.replace(content);
    this.disk.set(textOf(disk));
  }

  /**
   * The text becomes `content` from outside an editor (a formatter's, as it's saved), as an edit
   * undo takes back as `name`: only the parts that differ are replaced, so a caret outside them
   * stays.
   */
  replace(content: string, name?: string): void {
    const changes = changesTo(this.text.peek(), content);
    if (changes.length > 0) this.edit(changes, name);
  }

  /**
   * The file changed on disk: its text and format replace the document's unless that's modified,
   * in which case the edits are kept. Returns whether they were replaced.
   */
  changedOnDisk(content: string, encoding = UTF8): boolean {
    if (this.modified.peek()) return false;
    const text = textOf(content);
    const format = formatOf(content, this.format.peek().lineSeparator, encoding);
    if (text.eq(this.disk.peek()) && sameFormat(format, this.diskFormat.peek())) return false;
    this.disk.set(text);
    this.diskFormat.set(format);
    this.format.set(format);
    if (!text.eq(this.text.peek())) this.text.set(text);
    return true;
  }
}

const BOM = '\uFEFF';

/** What a file's in unless it's said. */
const UTF8 = 'utf-8';

/** A line separator: Unix's and macOS's, Windows', or classic Mac OS's. */
export type LineSeparator = '\n' | '\r\n' | '\r';

/** How a file is written, beyond its text. */
export interface FileFormat {
  lineSeparator: LineSeparator;
  bom: boolean;
  /** Its encoding, as the web's Encoding Standard names it: `utf-8`, `windows-1252`. */
  encoding: string;
}

/** A file's format, from its content: its first line separator (`separator` with none), and its BOM. */
function formatOf(content: string, separator: LineSeparator, encoding: string): FileFormat {
  return {
    encoding,
    lineSeparator: (/\r\n|\r|\n/.exec(content)?.[0] ?? separator) as LineSeparator,
    bom: content.startsWith(BOM),
  };
}

const sameFormat = (a: FileFormat, b: FileFormat) =>
  a.lineSeparator === b.lineSeparator && a.bom === b.bom && a.encoding === b.encoding;

/** The changes that make `text` into `content`: only the parts that differ. */
export function changesTo(
  text: Text,
  content: string,
): { from: number; to: number; insert: string }[] {
  const after = textOf(content).toString();
  return characterChanges(text.toString(), after).map((c) => ({
    from: c.fromA,
    to: c.toA,
    insert: after.slice(c.fromB, c.toB),
  }));
}

/** A file's content as CodeMirror's text, its lines split on either separator, without a BOM. */
function textOf(content: string): Text {
  return Text.of((content.startsWith(BOM) ? content.slice(1) : content).split(/\r\n?|\n/));
}
