import { afterAll, describe, expect, it, vi } from 'vitest';
import { useProjects } from '../src/environments.js';
import { linkedFile, namedFile, terminalLink } from '../src/links.js';
import { FakeHost, project } from './fakes.js';

const there = new FakeHost({
  'fs.kind': ({ path }: { path: string }) =>
    path === '/r/a.ts' ? 'file' : path === '/r/packages/one' ? 'folder' : null,
  'git.files': () => ['a.ts', 'packages/one/test/x.test.ts', 'one/y.ts', 'two/y.ts'],
});
const gone = new FakeHost({
  'fs.kind': () => {
    throw new Error('gone');
  },
  'git.files': () => {
    throw new Error('gone');
  },
});
/** How many times the files were read. */
let reads = 0;
const named = new FakeHost({
  'git.files': () => {
    reads++;
    return ['a.ts', 'src/a.ts', 'src/one.ts', 'test/deep/two.ts'];
  },
});
useProjects([
  project('/r', there),
  project('/n', named),
  project('/s', gone),
  project('/t', undefined),
]);
afterAll(() => {
  delete window.cerebro;
});

describe('the file a link names', () => {
  it('is from the folder or the root, with its line', () => {
    for (const [address, path, line, column] of [
      ['src/a.ts', '/r/w/src/a.ts', 0, 0],
      ['./src/a.ts:12', '/r/w/src/a.ts', 11, 0],
      ['src/', '/r/w/src', 0, 0],
      ['/q/src/', '/q/src', 0, 0],
      ['/', '/', 0, 0],
      ['../a.ts:12:5', '/r/a.ts', 11, 4],
      ['src\\a.ts(12,5)', '/r/w/src/a.ts', 11, 4],
      ['src/a.ts#L7-L9', '/r/w/src/a.ts', 6, 0],
      ['/q/my%20a.ts:3', '/q/my a.ts', 2, 0],
      ['file:///q/a.ts:3:1', '/q/a.ts', 2, 0],
      ['file://computer/q/a.ts', '/q/a.ts', 0, 0],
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

describe('the file a text names', () => {
  it('is at its path, or the one file with that end', async () => {
    const found = await Promise.all(
      ['a.ts', 'src/a.ts:3', 'one.ts:12:5', 'deep/two.ts', '/n/src/one.ts'].map((text) =>
        namedFile('/n', text),
      ),
    );
    expect(found).toEqual([
      { path: '/n/a.ts', line: 0, column: 0 },
      { path: '/n/src/a.ts', line: 2, column: 0 },
      { path: '/n/src/one.ts', line: 11, column: 4 },
      { path: '/n/test/deep/two.ts', line: 0, column: 0 },
      { path: '/n/src/one.ts', line: 0, column: 0 },
    ]);
    // Asked together, the files are read once; and again when asked later.
    expect(reads).toBe(1);
    // From a folder inside: `a.ts` there is two files' name, and in neither place.
    expect(await namedFile('/n/test', 'a.ts')).toBeUndefined();
    expect(reads).toBe(2);
    // No such file; not a name; an address; not there, from a folder inside; in no project; its host gone, or none.
    for (const [folder, text] of [
      ['/n', 'wo.ts'],
      ['/n', 'npm run a.ts'],
      ['/n', 'const'],
      ['/n', 'https://x.y'],
      ['/n/test', '../one.ts'],
      ['/n', '/q/one.ts'],
      ['/s', 'a.ts'],
      ['/t', 'a.ts'],
    ] as const) {
      expect(await namedFile(folder, text)).toBeUndefined();
    }
  });
});

describe('a link in a terminal', () => {
  it('opens a page in the browser, and a file or a folder that’s there in an open project', async () => {
    const browse = vi.fn();
    window.cerebro = { shell: { browse } } as unknown as NonNullable<Window['cerebro']>;
    const open = vi.fn();
    const openFolder = vi.fn();
    (await terminalLink('/r', 'https://x.y', open, openFolder))?.();
    expect(browse.mock.calls).toEqual([['https://x.y']]);
    expect(open).not.toHaveBeenCalled();
    (await terminalLink('/r', 'a.ts:2', open, openFolder))?.();
    expect(open.mock.calls).toEqual([[{ path: '/r/a.ts', line: 1, column: 0 }]]);
    // From its package, as Vitest prints it.
    (await terminalLink('/r', 'test/x.test.ts:12:5', open, openFolder))?.();
    expect(open.mock.lastCall).toEqual([
      { path: '/r/packages/one/test/x.test.ts', line: 11, column: 4 },
    ]);
    expect(openFolder).not.toHaveBeenCalled();
    (await terminalLink('/r', 'packages/one/', open, openFolder))?.();
    expect(openFolder.mock.calls).toEqual([['/r/packages/one']]);
    expect(await terminalLink('/r', 'packages/one', open)).toBeUndefined();
    // Not there; two files'; in no project; no file's; its host gone, or none.
    for (const address of [
      'b.ts',
      'packages/two',
      'y.ts',
      '/q/a.ts',
      'mailto:a@b.c',
      '/s/a.ts',
      '/t/a.ts',
    ]) {
      expect(await terminalLink('/r', address, open, openFolder)).toBeUndefined();
    }
  });
});
