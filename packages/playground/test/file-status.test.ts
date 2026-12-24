import { effect } from '@cerebro-ide/reactive';
import { afterEach, describe, expect, it } from 'vitest';
import { fileStatusClass, folderStatusClass, setFileStatuses } from '../src/file-status.js';
import { globalSettings } from '../src/settings.js';

afterEach(() => {
  setFileStatuses('/r', []);
  setFileStatuses('/r-two', []);
  globalSettings.layers.global.set('vcs.changedFolders', false);
});

describe('the colours of files’ names', () => {
  it('are by what git says of each worktree’s files, as it changes', () => {
    const seen: (string | undefined)[] = [];
    const watching = effect(() => {
      seen.push(fileStatusClass('/r/src/a.ts'));
      return undefined;
    });
    setFileStatuses('/r', [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'new.ts', status: 'untracked' },
    ]);
    setFileStatuses('/r-two', [{ path: 'src/a.ts', status: 'conflict' }]);
    expect(fileStatusClass('/r/new.ts')).toBe('playground-change--untracked');
    expect(fileStatusClass('/r-two/src/a.ts')).toBe('playground-change--conflict');
    expect(fileStatusClass('/r/src/b.ts')).toBeUndefined();
    setFileStatuses('/r', []);
    expect([...new Set(seen)]).toEqual([undefined, 'playground-change--modified']);
    expect(seen.at(-1)).toBeUndefined();
    watching.dispose();
  });

  it('are an ignored file’s, in an ignored folder too, by the worktree it’s in', () => {
    setFileStatuses('/r', [{ path: 'a.ts', status: 'modified' }], ['x.log', 'out/', 'trees/']);
    setFileStatuses('/r/trees/one', [], ['y.log']);
    const colour = (path: string) => fileStatusClass(`/r/${path}`);
    const ignored = 'playground-change--ignored';
    expect(['x.log', 'out/deep/b.js', 'trees/one/y.log'].map(colour)).toEqual(
      Array.from({ length: 3 }, () => ignored),
    );
    expect(['src/x.log', 'outer.ts', 'trees/one/c.ts'].map(colour)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(fileStatusClass('/elsewhere/x.log')).toBeUndefined();
    setFileStatuses('/r/trees/one', []);
  });

  it('are a changed file’s folders’ too, up to the worktree’s, where asked for', () => {
    setFileStatuses('/r', [
      { path: 'src/deep/a.ts', status: 'untracked' },
      { path: 'src/deep/b.ts', status: 'modified' },
      { path: 'src/c.ts', status: 'modified' },
    ]);
    expect(folderStatusClass('/r/src')).toBeUndefined();
    globalSettings.layers.global.set('vcs.changedFolders', true);
    const changed = 'playground-change--modified';
    expect(['/r', '/r/src', '/r/src/deep'].map(folderStatusClass)).toEqual([
      changed,
      changed,
      changed,
    ]);
    expect(folderStatusClass('/r/docs')).toBeUndefined();
  });
});
