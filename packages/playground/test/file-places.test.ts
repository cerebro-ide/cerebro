import { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, describe, expect, it } from 'vitest';
import { FilePlaces, PLACES_KEPT } from '../src/file-places.js';

const KEY = 'cerebro.test.places';
/** What's waiting to be written is, as when the page goes away. */
const leave = () => window.dispatchEvent(new Event('pagehide'));

afterEach(() => {
  leave();
  localStorage.removeItem(KEY);
});

describe('where files were left', () => {
  const folds = [{ from: { line: 0, column: 14 }, to: { line: 2, column: 0 }, text: '...' }];

  it('is kept between runs, a part at a time', () => {
    const doc = new EditorDocument('function f() {\n  return 1;\n}\n');
    const places = new FilePlaces(KEY);
    expect(places.placeOf('a.ts', doc)).toBeUndefined();
    places.moved('a.ts', doc, { caret: { line: 2, column: 1 } });
    places.moved('a.ts', doc, { top: 1 });
    places.moved('a.ts', doc, { folds });
    leave();
    const place = { caret: { line: 2, column: 1 }, top: 1, folds };
    expect(new FilePlaces(KEY).placeOf('a.ts', doc)).toEqual(place);
    // Changed since: its folds may be anywhere.
    expect(new FilePlaces(KEY).placeOf('a.ts', new EditorDocument('other'))).toEqual({
      ...place,
      folds: [],
    });
  });

  it('keeps the files moved in last', () => {
    const doc = new EditorDocument('');
    const places = new FilePlaces(KEY);
    for (let i = 0; i < PLACES_KEPT; i++) places.moved(`${String(i)}.ts`, doc, { top: i });
    places.moved('0.ts', doc, { top: 0 });
    places.moved('new.ts', doc, { top: 0 });
    leave();
    const after = new FilePlaces(KEY);
    expect(after.placeOf('0.ts', doc)).toBeDefined();
    expect(after.placeOf('1.ts', doc)).toBeUndefined();
    expect(after.placeOf('new.ts', doc)).toBeDefined();
  });

  it('goes with a file moved', () => {
    const doc = new EditorDocument('');
    const places = new FilePlaces(KEY);
    places.moved('from.ts', doc, { top: 3 });
    places.moved('other.ts', doc, { top: 4 });
    places.renamed((path) => (path === 'from.ts' ? 'to.ts' : undefined));
    leave();
    const after = new FilePlaces(KEY);
    expect(after.placeOf('from.ts', doc)).toBeUndefined();
    expect(after.placeOf('to.ts', doc)?.top).toBe(3);
    expect(after.placeOf('other.ts', doc)?.top).toBe(4);
  });

  it('starts with none when what was kept can’t be read', () => {
    localStorage.setItem(KEY, '{');
    expect(new FilePlaces(KEY).placeOf('a.ts', new EditorDocument(''))).toBeUndefined();
  });
});
