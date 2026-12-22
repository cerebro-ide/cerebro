import { describe, expect, it } from 'vitest';
import {
  addReviewNote,
  byFile,
  changedSince,
  foldNote,
  linesOf,
  moveNotes,
  notesIn,
  notesOf,
  notesSent,
  placeNow,
  removeNotes,
  resendNotes,
  reviewPrompt,
  rewordNote,
  settleNotes,
  type ReviewNote,
} from '../src/review-notes.js';

const note = (more: Partial<ReviewNote> = {}): ReviewNote => ({
  id: 'n',
  path: '/r/src/a.ts',
  line: 1,
  last: 1,
  quote: 'two',
  text: 'Why?',
  ...more,
});
const only = (worktree: string) => notesOf(worktree)[0] as ReviewNote;

describe('review notes', () => {
  it('are kept per worktree, reworded, folded and removed', () => {
    addReviewNote('/a', '/a/x', { line: 1, last: 2, quote: 'two\nthree' }, 'Why?');
    addReviewNote('/a', '/a/y', { line: 0, last: 0, quote: 'one' }, 'Other');
    const { id } = only('/a');
    expect(notesIn('/a', '/a/x')).toEqual([
      { id, line: 1, last: 2, text: 'Why?', folded: undefined, sent: undefined },
    ]);
    rewordNote('/a', id, 'Why so?');
    foldNote('/a', id, true);
    expect(notesIn('/a', '/a/x')).toMatchObject([{ text: 'Why so?', folded: true }]);
    expect(JSON.parse(localStorage.getItem('cerebro.reviewNotes:/a') as string)).toEqual(
      notesOf('/a'),
    );
    expect(notesOf('/b')).toEqual([]);
    removeNotes('/a', new Set([id]));
    expect(notesOf('/a').map((each) => each.text)).toEqual(['Other']);
  });

  it('sent, say when their lines have changed since, and can be sent again', () => {
    addReviewNote('/s', '/s/x', { line: 1, last: 1, quote: 'two' }, 'Why?');
    const ids = new Set([only('/s').id]);
    expect(changedSince(only('/s'))).toBe(false);
    notesSent('/s', ids, 'session');
    expect(only('/s').sent).toEqual({ session: 'session', quote: 'two' });
    expect(notesIn('/s', '/s/x')[0]?.sent).toBe('same');
    // Moved, they say the same.
    const [id] = [...ids] as [string];
    moveNotes('/s', new Map([[id, { line: 5, last: 5, quote: 'two' }]]));
    expect(changedSince(only('/s'))).toBe(false);
    moveNotes('/s', new Map([[id, { line: 5, last: 5, quote: '2' }]]));
    expect(notesIn('/s', '/s/x')[0]?.sent).toBe('changed');
    moveNotes('/s', new Map([[id, undefined]]));
    expect(changedSince(only('/s'))).toBe(true);
    // Its lines gone: not in the editor, but still listed.
    expect(notesIn('/s', '/s/x')).toEqual([]);
    expect(linesOf(only('/s'))).toBe('lines removed');
    resendNotes('/s', ids);
    expect(only('/s').sent).toBeUndefined();
  });

  it('are the same in every window, changed in another', () => {
    addReviewNote('/w', '/w/x', { line: 1, last: 1, quote: 'two' }, 'Why?');
    const key = 'cerebro.reviewNotes:/w';
    // As a page is told of what another keeps.
    const tell = (changed: string | null) =>
      window.dispatchEvent(new StorageEvent('storage', { key: changed }));
    localStorage.setItem(key, JSON.stringify([note({ path: '/w/x', text: 'Theirs' })]));
    tell('cerebro.reviewNotes');
    tell(null);
    expect(only('/w').text).toBe('Why?');
    tell(key);
    expect(only('/w').text).toBe('Theirs');
  });

  it('are found where their lines are now, in a file changed with no editor', () => {
    const at = (line: number, quote: string) => ({
      line,
      last: line + quote.split('\n').length - 1,
      quote,
    });
    // Still there; moved, to the nearest; rewritten in place; past the end.
    expect(placeNow(note(), ['one', 'two', 'two'])).toEqual(at(1, 'two'));
    expect(placeNow(note({ line: 4, last: 4 }), ['two', 'a', 'two', 'b', 'c'])).toEqual(
      at(2, 'two'),
    );
    expect(placeNow(note({ last: 2, quote: 'two\nthree' }), ['one', '2', '3'])).toEqual(
      at(1, '2\n3'),
    );
    expect(placeNow(note({ line: 7, last: 7 }), ['one'])).toBeUndefined();
    // A blank line isn't looked for elsewhere.
    expect(placeNow(note({ quote: '' }), ['', 'x'])).toEqual(at(1, 'x'));
    // Gone: back only where they alone are.
    expect(placeNow(note({ gone: true }), ['x', 'two'])).toEqual(at(1, 'two'));
    expect(placeNow(note({ gone: true }), ['two', 'two'])).toBeUndefined();
    expect(placeNow(note({ gone: true }), ['x', 'y'])).toBeUndefined();
  });

  it('are put there when the file changes, only when they moved', () => {
    addReviewNote('/p', '/p/x', { line: 1, last: 1, quote: 'two' }, 'Why?');
    addReviewNote('/p', '/p/y', { line: 1, last: 1, quote: 'two' }, 'Other');
    const before = notesOf('/p');
    settleNotes('/p', '/p/x', 'one\r\ntwo\r\n');
    expect(notesOf('/p')).toBe(before);
    settleNotes('/p', '/p/x', 'zero\none\ntwo');
    expect(notesOf('/p').map((each) => each.line)).toEqual([2, 1]);
    settleNotes('/p', '/p/x', 'zero');
    expect(only('/p').gone).toBe(true);
    const gone = notesOf('/p');
    settleNotes('/p', '/p/x', 'zero\nx');
    expect(notesOf('/p')).toBe(gone);
    settleNotes('/p', '/p/x', 'zero\none\ntwo');
    expect(only('/p').gone).toBeUndefined();
    expect(only('/p').line).toBe(2);
  });

  it('are sent as one prompt, in order, each with its place and its lines', () => {
    const notes = [
      note({ path: '/r/test/b.ts', line: 39, last: 39, quote: 'it()', text: 'Add a case.' }),
      note({ line: 20, last: 20, quote: 'x', text: 'Later', gone: true }),
      note({ line: 13, last: 14, quote: 'a\n  b', text: 'Before\nthe tax.' }),
    ];
    expect([...byFile(notes).keys()]).toEqual(['/r/src/a.ts', '/r/test/b.ts']);
    expect(reviewPrompt('/r', notes, 'Keep it small.')).toBe(
      [
        'Review notes on a.ts and b.ts: please address them.',
        '1. src/a.ts, lines 14-15:\n> a\n>   b\nBefore\nthe tax.',
        '2. src/a.ts, lines removed since:\n> x\nLater',
        '3. test/b.ts, line 40:\n> it()\nAdd a case.',
        'Keep it small.',
      ].join('\n\n'),
    );
    const long = Array.from({ length: 25 }, (_, i) => String(i)).join('\n');
    const prompt = reviewPrompt('/r', [note({ line: 0, last: 24, quote: long })], '');
    expect(prompt).toContain('> 19\n> … (5 more)\nWhy?');
    const three = ['a', 'b', 'c'].map((name) => note({ path: `/r/${name}` }));
    expect(reviewPrompt('/r', three, '')).toContain('Review notes on a and 2 more files:');
    expect(reviewPrompt('/r', [], 'Just this.')).toBe('Just this.');
  });
});
