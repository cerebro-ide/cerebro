import { effect } from '@cerebro-ide/reactive';
import type { Committing } from '@cerebro-ide/ui-editor';
import { beforeEach, describe, expect, it } from 'vitest';
import { changelistsOf } from '../src/changelists.js';
import { choose, commitOf, committingOf, forgetChosen } from '../src/committing.js';

/** Each test's own worktree: what's chosen is known by it for as long as the page is. */
let wt = '';
let tests = 0;
beforeEach(() => {
  localStorage.clear();
  wt = `/w${String(++tests)}`;
});
const key = () => `cerebro.committing:${wt}`;
const LINES: Committing = { base: 'x', parts: [{ start1: 0, end1: 0, lines: [['a', false]] }] };

describe('what of a file goes into the next commit', () => {
  it('is all of the active changelist’s, and none of another’s or an untracked one', () => {
    const lists = changelistsOf(wt);
    lists.place(['a.ts', 'b.ts']);
    lists.move(['b.ts'], lists.add('Agent’s'));
    expect(committingOf(wt, 'a.ts')).toBe(true);
    expect(committingOf(wt, 'b.ts')).toBe(false);
    expect(committingOf(wt, 'new.ts', true)).toBe(false);
    expect(localStorage.getItem(key())).toBeNull();
  });

  it('is what was chosen, kept while it’s other than its list’s', () => {
    choose(wt, [{ path: 'a.ts' }, { path: 'new.ts', untracked: true }], true);
    expect(JSON.parse(localStorage.getItem(key()) as string)).toEqual([
      { path: 'new.ts', committing: true },
    ]);
    const commit = commitOf(wt, 'a.ts');
    commit.onCommitting(LINES);
    expect(commit.committing()).toEqual(LINES);
    expect(committingOf(wt, 'new.ts', true)).toBe(true);
    commit.onCommitting(true);
    choose(wt, [{ path: 'new.ts', untracked: true }], false);
    expect(localStorage.getItem(key())).toBe('[]');
  });

  it('is forgotten for the files no longer changed, or for all', () => {
    // Nothing to forget: nothing written.
    forgetChosen(wt);
    expect(localStorage.getItem(key())).toBeNull();
    choose(wt, [{ path: 'a.ts' }, { path: 'b.ts' }], false);
    forgetChosen(wt, ['a.ts', 'b.ts', 'c.ts']);
    expect([committingOf(wt, 'a.ts'), committingOf(wt, 'b.ts')]).toEqual([false, false]);
    forgetChosen(wt, ['b.ts']);
    expect([committingOf(wt, 'a.ts'), committingOf(wt, 'b.ts')]).toEqual([true, false]);
    forgetChosen(wt);
    expect(committingOf(wt, 'b.ts')).toBe(true);
  });

  it('follows what’s chosen in another window', () => {
    const seen: Committing[] = [];
    const stop = effect(() => {
      seen.push(committingOf(wt, 'a.ts'));
    });
    localStorage.setItem(key(), JSON.stringify([{ path: 'a.ts', committing: LINES }]));
    window.dispatchEvent(new StorageEvent('storage', { key: key() }));
    expect(seen).toEqual([true, LINES]);
    stop.dispose();
  });
});
