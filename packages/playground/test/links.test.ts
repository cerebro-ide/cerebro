import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { useProjects } from '../src/environments.js';
import { linkedFile, namedFile, terminalLink, tracedPlaces } from '../src/links.js';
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
const mapped = ({ path }: { path: string }) =>
  path.endsWith('built.js.map')
    ? [null]
    : [
        { source: '/b/src/a.ts', line: 11, column: 4 },
        { source: 'webpack://app/./node_modules/x/a.ts', line: 1, column: 1 },
        null,
      ];
const built = new FakeHost({
  'git.files': () => ['src/a.ts', 'dist/lib/built.js'],
  'sourceMaps.files': () => ['dist/assets/index-1a.js.map', 'dist/lib/built.js.map'],
  'sourceMaps.places': mapped,
});
useProjects([
  project('/b', built),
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

describe('a stack trace', () => {
  it('has the project’s files in it, whichever machine it’s from', async () => {
    const trace = [
      'Error: no',
      '    at run (/home/runner/work/n/n/src/one.ts:12:5)',
      '    at http://localhost:5173/src/one.ts?t=17:3:1',
      '    at webpack:///./src/a.ts:4',
      '    at C:\\n\\test\\deep\\two.ts:8:2',
      'one.ts(6,7): error',
      '  File "/srv/deep/two.ts", line 9, in go',
      '    at http://localhost:5173/a.ts:0:0',
      // A package's, Node's own, one of two files, one only a name is the same of, and none.
      '    at /n/node_modules/x/src/one.ts:1:1',
      '    at node:internal/main:1:2',
      '    at /q/other/one.ts:1:1',
      '  File "/", line 1',
      'the end.',
    ].join('\n');
    const parts = await tracedPlaces('/n', trace);
    expect(parts.map(({ text }) => text).join('')).toBe(trace);
    expect(
      parts.flatMap(({ text, at }) => (at ? [[text, at.path, at.line, at.column]] : [])),
    ).toEqual([
      ['/home/runner/work/n/n/src/one.ts:12:5', '/n/src/one.ts', 11, 4],
      ['http://localhost:5173/src/one.ts?t=17:3:1', '/n/src/one.ts', 2, 0],
      ['webpack:///./src/a.ts:4', '/n/src/a.ts', 3, 0],
      ['C:\\n\\test\\deep\\two.ts:8:2', '/n/test/deep/two.ts', 7, 1],
      ['one.ts(6,7)', '/n/src/one.ts', 5, 6],
      ['File "/srv/deep/two.ts", line 9', '/n/test/deep/two.ts', 8, 0],
      ['http://localhost:5173/a.ts:0:0', '/n/a.ts', 0, 0],
    ]);
    // Two files end so, from elsewhere.
    const same = await tracedPlaces('/r', 'at /q/y.ts:1 and y.ts:1');
    expect(same).toEqual([{ text: 'at /q/y.ts:1 and y.ts:1' }]);
  });

  it('are where a built file’s come from, by its source map', async () => {
    const trace = [
      'at https://app.example/assets/index-1a.js:1:200',
      'at x (/ci/app/dist/assets/index-1a.js:1:900)',
      'at y (/ci/app/dist/assets/index-1a.js:1:7)',
      'at /ci/app/dist/lib/built.js:3:1',
      '/ci/app/dist/lib/built.js:4',
      'at /ci/app/dist/other.js:1:1',
      'at /ci/app/src/a.ts:4:1',
    ].join('\n');
    const parts = await tracedPlaces('/b', trace);
    expect(
      parts.flatMap(({ text, at }) => (at ? [[text, at.path, at.line, at.column]] : [])),
    ).toEqual([
      ['https://app.example/assets/index-1a.js:1:200 → src/a.ts:12:5', '/b/src/a.ts', 11, 4],
      // From a package, and from nothing: as it's written. `built.js` is in the project too.
      ['/ci/app/dist/lib/built.js:3:1', '/b/dist/lib/built.js', 2, 0],
      // A line alone isn't enough.
      ['/ci/app/dist/lib/built.js:4', '/b/dist/lib/built.js', 3, 0],
      ['/ci/app/src/a.ts:4:1', '/b/src/a.ts', 3, 0],
    ]);
    // Each map read once, for all its places.
    expect(built.params('sourceMaps.places')).toEqual([
      {
        path: '/b/dist/assets/index-1a.js.map',
        places: [
          { line: 0, column: 199 },
          { line: 0, column: 899 },
          { line: 0, column: 6 },
        ],
      },
      { path: '/b/dist/lib/built.js.map', places: [{ line: 2, column: 0 }] },
    ]);
  });

  it('are as they’re written where a source map can’t be read', async () => {
    built.answers['sourceMaps.places'] = () => {
      throw new Error('ENOENT');
    };
    onTestFinished(() => {
      built.answers['sourceMaps.places'] = mapped;
    });
    const parts = await tracedPlaces('/b', 'at /ci/dist/lib/built.js:3:1');
    expect(parts[1]).toEqual({
      text: '/ci/dist/lib/built.js:3:1',
      at: { path: '/b/dist/lib/built.js', line: 2, column: 0 },
    });
  });
});
