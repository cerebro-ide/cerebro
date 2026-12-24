import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileNode } from '../src/project.js';
import {
  arrange,
  Choice,
  fileDetails,
  foldersOnTop,
  formatSize,
  needsDetails,
  nestFiles,
  showIgnored,
  sortBy,
} from '../src/project-view.js';

const file = (name: string, modified?: number): FileNode => ({
  path: `/${name}`,
  name,
  kind: 'file',
  ...(modified === undefined ? {} : { modified }),
});
const folder = (name: string): FileNode => ({ path: `/${name}`, name, kind: 'directory' });
const names = (entries: FileNode[]) => arrange(entries).map((entry) => entry.name);
const some = [folder('m'), folder('B'), file('z.md', 3), file('a.ts', 1), file('c.md', 2)];

afterEach(() => {
  sortBy.set('name');
  foldersOnTop.set(true);
  nestFiles.set(true);
  showIgnored.set(true);
  fileDetails.set(false);
  vi.restoreAllMocks();
});

describe('a folder’s entries in the Project view', () => {
  it('are sorted by name, type or time, the folders always by name', () => {
    expect(names(some)).toEqual(['B', 'm', 'a.ts', 'c.md', 'z.md']);
    sortBy.set('type');
    expect(names(some)).toEqual(['B', 'm', 'c.md', 'z.md', 'a.ts']);
    sortBy.set('newest');
    expect(names(some)).toEqual(['B', 'm', 'z.md', 'c.md', 'a.ts']);
    sortBy.set('oldest');
    expect(names(some)).toEqual(['B', 'm', 'a.ts', 'c.md', 'z.md']);
    // One whose time isn't known comes as the oldest.
    expect(names([file('new', 5), file('b'), file('a')])).toEqual(['a', 'b', 'new']);
  });

  it('have the folders among the files by name, where they aren’t always on top', () => {
    foldersOnTop.set(false);
    expect(names(some)).toEqual(['a.ts', 'B', 'c.md', 'm', 'z.md']);
    sortBy.set('newest');
    expect(names(some)).toEqual(['B', 'm', 'z.md', 'c.md', 'a.ts']);
  });

  it('leave out what git ignores when asked', () => {
    const entries = [{ ...folder('dist'), ignored: true }, file('a.ts')];
    expect(names(entries)).toEqual(['dist', 'a.ts']);
    showIgnored.set(false);
    expect(names(entries)).toEqual(['a.ts']);
  });

  it('nest files under others, unless turned off', () => {
    const entries = [file('a.js'), file('a.ts'), file('b.js')];
    expect(arrange(entries)).toEqual([{ ...file('a.ts'), nested: [file('a.js')] }, file('b.js')]);
    nestFiles.set(false);
    expect(names(entries)).toEqual(['a.js', 'a.ts', 'b.js']);
  });

  it('are arranged at once in a folder of many: 10,000 took seconds', () => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      file(`f${String((i * 7919) % 10_000)}.ts`),
    );
    const start = performance.now();
    expect(arrange(many)).toHaveLength(10_000);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('need their times and sizes only where shown or sorted by', () => {
    expect(needsDetails()).toBe(false);
    fileDetails.set(true);
    expect(needsDetails()).toBe(true);
    fileDetails.set(false);
    sortBy.set('oldest');
    expect(needsDetails()).toBe(true);
  });
});

describe('a choice', () => {
  it('is kept, and starts as it should where storage is blocked', () => {
    new Choice('tried').set(true);
    expect(localStorage.getItem('cerebro.project.tried')).toBe('true');
    expect(new Choice('tried').get()).toBe(true);
    localStorage.removeItem('cerebro.project.tried');
    for (const method of ['getItem', 'setItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked');
      });
    }
    const blocked = new Choice('tried', true);
    expect(blocked.peek()).toBe(true);
    blocked.set(false);
    expect(blocked.peek()).toBe(false);
  });
});

it('writes sizes short', () => {
  expect([0, 999, 1234, 2_500_000, 5e12].map(formatSize)).toEqual([
    '0 B',
    '999 B',
    '1.2 KB',
    '2.5 MB',
    '5000.0 GB',
  ]);
});
