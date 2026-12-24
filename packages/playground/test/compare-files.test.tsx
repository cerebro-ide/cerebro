import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { Tab } from '@cerebro-ide/layout';
import { describe, expect, it, vi } from 'vitest';
import { diffPath, diffRange, diffTab, isBlankDiff } from '../src/tab-ids.js';
import { comparisonOf, setupCompareFiles } from '../src/compare-files.js';
import { tabPath } from '../src/changes.js';
import { foldersRange, otherFile, sidesSwapped } from '../src/diff-viewer.js';

describe('two files’ diff', () => {
  it('is of the one in the worktree, the first on the left; none where neither is in it', () => {
    // Whatever's in the other's path: an id's own marks too.
    const tab = comparisonOf('/r', '/r/x/one..two:3.ts', '/r/two.ts') as Tab;
    expect(tab.title).toBe('one..two:3.ts vs two.ts');
    expect(diffPath(tab.id)).toBe('two.ts');
    expect(diffRange(tab.id)).toEqual({ from: 'file:/r/x/one..two:3.ts' });
    const scratch = comparisonOf('/r', '/r/two.ts', 'C:/s/x.ts') as Tab;
    expect(scratch.title).toBe('two.ts vs x.ts');
    expect(diffPath(scratch.id)).toBe('two.ts');
    expect(diffRange(scratch.id)).toEqual({ from: 'file:C:/s/x.ts', swapped: true });
    expect(comparisonOf('/r', '/s/x.ts', '/s/y.ts')).toBeUndefined();
  });

  it('is swapped, and swapped back, the one in the worktree still the file', () => {
    const swap = (tab: Tab) => {
      const other = sidesSwapped('/r', diffPath(tab.id) as string, diffRange(tab.id));
      return other && diffTab(other.path, other.range);
    };
    for (const [left, right] of [
      ['/r/a.ts', '/r/b.ts'],
      ['/s/x.ts', '/r/b.ts'],
    ] as const) {
      const tab = comparisonOf('/r', left, right) as Tab;
      expect(swap(tab)).toEqual(comparisonOf('/r', right, left));
      expect(swap(swap(tab) as Tab)).toEqual(tab);
    }
    // Not a diff against a commit, a branch or a folder.
    expect(swap(diffTab('a.ts'))).toBeUndefined();
    expect(swap(diffTab('a.ts', { from: 'refs/heads/b' }))).toBeUndefined();
    expect(swap(diffTab('c/f.ts', foldersRange('/r/a', 'c')))).toBeUndefined();
  });

  it('is of one name in two folders, where they’re compared', () => {
    const range = foldersRange('/r/a.b', 'x:y/c');
    const tab = diffTab('x:y/c/in/f.ts', range);
    expect(diffPath(tab.id)).toBe('x:y/c/in/f.ts');
    expect(diffRange(tab.id)).toEqual(range);
    expect(otherFile(range, 'x:y/c/in/f.ts')).toBe('/r/a.b/in/f.ts');
    expect(tab.title).toBe('a.b/in/f.ts vs c/in/f.ts');
  });

  it('is of no files, blank, each in a tab of its own', () => {
    const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
    const open = vi.fn<(tab: Tab) => void>();
    setupCompareFiles(services, {
      activeTab: () => undefined,
      open,
      replace: () => undefined,
    });
    services.commands.execute('diff.blank');
    services.commands.execute('diff.blank');
    const [one, two] = open.mock.calls.map(([tab]) => tab) as [Tab, Tab];
    expect(one.title).toBe('Blank Diff');
    expect(one.id).not.toBe(two.id);
    expect([isBlankDiff(one.id), diffPath(one.id), tabPath(one.id)]).toEqual([
      true,
      undefined,
      undefined,
    ]);
  });

  it('is offered for what’s selected or edited alone', () => {
    const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
    let tab: string | undefined;
    setupCompareFiles(services, {
      activeTab: () => tab,
      open: () => undefined,
      replace: () => undefined,
    });
    for (const id of [
      'files.compare',
      'files.compareFolders',
      'files.compareWith',
      'files.compareWithEditor',
    ]) {
      expect(services.commands.get(id)?.visible?.(undefined)).toBe(false);
    }
    expect(services.commands.isEnabled('files.compare')).toBe(false);
    expect(services.commands.isEnabled('files.compareWithClipboard')).toBe(false);
    // No tab; a file's; and a diff, with no worktree open.
    for (tab of [undefined, '/r/a.ts', 'diff:a.ts']) {
      expect(services.commands.isEnabled('diff.swapSides')).toBe(false);
    }
  });
});
