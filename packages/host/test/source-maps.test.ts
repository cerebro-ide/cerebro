import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mappedPlaces, sourceMaps } from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-source-maps-')));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  return join(root, path);
};
/** A map of a line whose start is `a.ts`'s, and from column 10 its second line's third column. */
const map = (more: object = {}) =>
  JSON.stringify({
    version: 3,
    names: [],
    sources: ['../src/a.ts'],
    mappings: 'AAAA,UACE',
    ...more,
  });

describe('source maps', () => {
  it('are found where git ignores them, not in packages', async () => {
    write('.gitignore', 'dist/\n');
    write('dist/app.js.map', map());
    write('dist/app.js', '');
    write('node_modules/x/x.js.map', map());
    write('packages/one/node_modules/y/y.js.map', map());
    expect(await sourceMaps(root)).toEqual(['dist/app.js.map']);
  });

  it('say where a built file’s places come from', async () => {
    const at = (line: number, column: number) => ({ line, column });
    const source = join(root, 'src/a.ts').replaceAll('\\', '/');
    const plain = write('dist/app.js.map', map());
    expect(await mappedPlaces(plain, [at(0, 0), at(0, 12), at(4, 0)])).toEqual([
      { source, line: 0, column: 0 },
      { source, line: 1, column: 2 },
      // A line of what the build added.
      null,
    ]);
    const first = async (more: object) =>
      (await mappedPlaces(write('dist/b.js.map', map(more)), [at(0, 0)]))[0]?.source;
    expect(await first({ sourceRoot: '../src/', sources: ['a.ts'] })).toBe(source);
    expect(await first({ sources: ['webpack://app/./src/a.ts'] })).toBe('webpack://app/./src/a.ts');
    expect(await first({ sourceRoot: '/srv/app', sources: ['a.ts'] })).toBe('/srv/app/a.ts');
    expect(await first({ sources: [null] })).toBeUndefined();
    expect(await first({ mappings: '' })).toBeUndefined();
    expect(await mappedPlaces(write('dist/c.js.map', 'no'), [at(0, 0)])).toEqual([null]);
  });
});
