// Where each file was left: its caret, the line at its top, and what's folded in it, kept between
// runs as IntelliJ keeps them (a claim: its workspace file has them for each open file). Within a
// run the file's document has them (`EditorDocument`).

import type { EditorDocument, EditorPlace, FoldedPart } from '@cerebro-ide/ui-editor';
import type { Position } from '@cerebro-ide/layout';
import type { Moved } from './kept-lists.js';
import { savingLater } from './persist.js';

/** How many files' places are kept, those moved in last. */
export const PLACES_KEPT = 200;

/** A file's place, and its text's length then: what's folded is folded again in the same text. */
interface FilePlace {
  caret: Position;
  top: number;
  folds: readonly FoldedPart[];
  length: number;
}

export class FilePlaces {
  /** The files' places, the last moved in last. */
  private readonly places: Map<string, FilePlace>;
  private readonly save: (value: () => string) => void;

  /** `key`: where in the browser's storage they're kept. */
  constructor(key: string) {
    this.places = new Map(read(key));
    this.save = savingLater(key);
  }

  /** Where `path` was left, for its document `doc`; undefined when it isn't kept. */
  placeOf(path: string, doc: EditorDocument): EditorPlace | undefined {
    const place = this.places.get(path);
    if (!place) return undefined;
    const { caret, top, folds, length } = place;
    // Changed since: what was folded may be anywhere.
    return { caret, top, folds: length === doc.text.peek().length ? folds : [] };
  }

  /** The caret moved in `path`, it scrolled, or its folds changed. */
  moved(path: string, doc: EditorDocument, now: Partial<EditorPlace>): void {
    const before = this.places.get(path) ?? { caret: { line: 0, column: 0 }, top: 0, folds: [] };
    this.places.delete(path);
    this.places.set(path, { ...before, ...now, length: doc.text.peek().length });
    for (const oldest of this.places.keys()) {
      if (this.places.size <= PLACES_KEPT) break;
      this.places.delete(oldest);
    }
    this.keep();
  }

  /** Files moved: each one's place goes with it. */
  renamed(moved: Moved): void {
    for (const [path, place] of [...this.places]) {
      const to = moved(path);
      if (to === undefined) continue;
      this.places.delete(path);
      this.places.set(to, place);
    }
    this.keep();
  }

  private keep(): void {
    this.save(() => JSON.stringify([...this.places]));
  }
}

/** The places an earlier run kept: none when they're unreadable. */
function read(key: string): [string, FilePlace][] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]') as [string, FilePlace][];
  } catch {
    return [];
  }
}
