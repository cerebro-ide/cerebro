import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { Tab } from '@cerebro-ide/layout';
import { describe, expect, it } from 'vitest';
import { diffPath, diffRange } from '../src/changes.js';
import { comparisonOf, setupCompareFiles } from '../src/compare-files.js';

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

  it('is offered for what’s selected or edited alone', () => {
    const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
    setupCompareFiles(services, { activeTab: () => undefined, open: () => undefined });
    for (const id of ['files.compare', 'files.compareWith', 'files.compareWithEditor']) {
      expect(services.commands.get(id)?.visible?.(undefined)).toBe(false);
    }
    expect(services.commands.isEnabled('files.compare')).toBe(false);
    expect(services.commands.isEnabled('files.compareWithClipboard')).toBe(false);
  });
});
