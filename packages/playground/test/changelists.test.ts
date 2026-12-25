import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Changelists } from '../src/changelists.js';

const KEY = 'cerebro.changelists:/r';
beforeEach(() => {
  localStorage.clear();
});
const names = (lists: Changelists) => lists.all.map((list) => list.name);

describe('a worktree’s changelists', () => {
  it('are one to start with, nothing kept until there’s more', () => {
    const lists = new Changelists('/r');
    lists.place(['a.ts']);
    expect([names(lists), lists.of('a.ts'), localStorage.getItem(KEY)]).toEqual([
      ['Changes'],
      0,
      null,
    ]);
    lists.rename(0, 'Mine');
    expect(names(new Changelists('/r'))).toEqual(['Mine']);
  });

  it('keep each file where it was put while it’s changed', () => {
    const lists = new Changelists('/r');
    lists.place(['a.ts', 'b.ts']);
    const id = lists.add('Agent');
    lists.add('Third');
    lists.move(['b.ts'], id);
    expect(lists.activate(id, 'Mine')).toBe('Agent');
    lists.place(['a.ts', 'b.ts', 'c.ts']);
    const again = new Changelists('/r');
    expect(names(again)).toEqual(['Agent', 'Changes', 'Third']);
    expect(['a.ts', 'b.ts', 'c.ts'].map((path) => again.of(path))).toEqual([0, id, id]);
    // No longer changed, then changed again: as any new one.
    again.place(['b.ts', 'c.ts']);
    again.place(['a.ts', 'b.ts', 'c.ts']);
    expect(again.of('a.ts')).toBe(id);
    expect(again.activate(0, ' ')).toBe('Mine');
    expect(again.activate(id, '')).toBe('Agent');
    expect(again.activate(0, 'Its')).toBe('');
    expect(again.activate(id, '')).toBe('Its');
    again.activate(0, '');
    again.remove(id);
    expect([names(again), again.of('b.ts')]).toEqual([['Changes', 'Third'], 0]);
  });

  it('start again where what was kept can’t be read, and go on where it can’t be kept', () => {
    localStorage.setItem(KEY, '{unreadable');
    const lists = new Changelists('/r');
    expect(names(lists)).toEqual(['Changes']);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    lists.add('Agent');
    expect(names(lists)).toEqual(['Changes', 'Agent']);
    vi.restoreAllMocks();
  });
});
