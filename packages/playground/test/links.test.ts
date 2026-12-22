import { afterAll, describe, expect, it, vi } from 'vitest';
import { useProjects } from '../src/environments.js';
import { linkedFile, terminalLink } from '../src/links.js';
import { FakeHost, project } from './fakes.js';

const there = new FakeHost({ 'fs.exists': ({ path }: { path: string }) => path === '/r/a.ts' });
const gone = new FakeHost({
  'fs.exists': () => {
    throw new Error('gone');
  },
});
useProjects([project('/r', there), project('/s', gone), project('/t', undefined)]);
afterAll(() => {
  delete window.cerebro;
});

describe('the file a link names', () => {
  it('is from the folder or the root, with its line', () => {
    for (const [address, path, line, column] of [
      ['src/a.ts', '/r/w/src/a.ts', 0, 0],
      ['./src/a.ts:12', '/r/w/src/a.ts', 11, 0],
      ['../a.ts:12:5', '/r/a.ts', 11, 4],
      ['src\\a.ts(12,5)', '/r/w/src/a.ts', 11, 4],
      ['src/a.ts#L7-L9', '/r/w/src/a.ts', 6, 0],
      ['/q/my%20a.ts:3', '/q/my a.ts', 2, 0],
      ['file:///q/a.ts:3:1', '/q/a.ts', 2, 0],
      ['file:///C:/q/a.ts:3:1', 'C:/q/a.ts', 2, 0],
      ['C:\\q\\a.ts:3', 'C:/q/a.ts', 2, 0],
    ] as const) {
      expect(linkedFile('/r/w', address)).toEqual({ path, line, column });
    }
    for (const address of ['mailto:a@b.c', '#part', '100%.ts', '/100%.ts']) {
      expect(linkedFile('/r/w', address)).toBeUndefined();
    }
  });
});

describe('a link in a terminal', () => {
  it('opens a page in the browser, and a file that’s there in an open project', async () => {
    const browse = vi.fn();
    window.cerebro = { shell: { browse } } as unknown as NonNullable<Window['cerebro']>;
    const open = vi.fn();
    (await terminalLink('/r', 'https://x.y', open))?.();
    expect(browse.mock.calls).toEqual([['https://x.y']]);
    expect(open).not.toHaveBeenCalled();
    (await terminalLink('/r', 'a.ts:2', open))?.();
    expect(open.mock.calls).toEqual([[{ path: '/r/a.ts', line: 1, column: 0 }]]);
    // Not there; in no project; no file's; its host gone, or none.
    for (const address of ['b.ts', '/q/a.ts', 'mailto:a@b.c', '/s/a.ts', '/t/a.ts']) {
      expect(await terminalLink('/r', address, open)).toBeUndefined();
    }
  });
});
