import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BadQuery, byPlace, rgArguments, searchText, todoFiles, toMatch } from '../src/index.js';

/** A folder, a git repository, with files to search. */
function folder(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-search-')));
  execFileSync('git', ['init', '-q', dir]);
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, '.github'));
  mkdirSync(join(dir, 'build'));
  writeFileSync(join(dir, 'src', 'a.ts'), 'const shape = new Shape();\nlet Shapes = [];\n');
  writeFileSync(join(dir, 'src', 'b.ts'), '// ünïcode shape\n');
  writeFileSync(join(dir, '.github', 'ci.yml'), 'shape: 1\n');
  writeFileSync(join(dir, 'build', 'out.js'), 'shape\n');
  writeFileSync(join(dir, '.gitignore'), 'build/\n');
  return dir;
}

const slashes = (path: string) => path.replaceAll('\\', '/');

describe('searchText', () => {
  it('finds a text ignoring case, in hidden files too, not in ignored ones, sorted', async () => {
    const dir = folder();
    const { matches, limited } = await searchText(dir, { query: 'shape' });
    expect(limited).toBe(false);
    expect(matches.map((m) => [m.path, m.line, m.ranges])).toEqual([
      [`${slashes(dir)}/.github/ci.yml`, 0, [[0, 5]]],
      [
        `${slashes(dir)}/src/a.ts`,
        0,
        [
          [6, 11],
          [18, 23],
        ],
      ],
      [`${slashes(dir)}/src/a.ts`, 1, [[4, 9]]],
      // After characters of two bytes: offsets in UTF-16, not bytes.
      [`${slashes(dir)}/src/b.ts`, 0, [[11, 16]]],
    ]);
    expect(matches[3]?.text).toBe('// ünïcode shape');
  });

  it('finds a text in a line that isn’t UTF-8, read as the editor reads it', async () => {
    const dir = folder();
    writeFileSync(join(dir, 'latin.txt'), Buffer.from('é shape è (shape)\r\n', 'latin1'));
    const search = { query: '(shape)', regex: true, masks: ['latin.txt'], replace: 'a $1' };
    expect((await searchText(dir, search)).matches).toEqual([
      {
        path: `${slashes(dir)}/latin.txt`,
        line: 0,
        text: 'é shape è (shape)',
        ranges: [
          [2, 7],
          [11, 16],
        ],
        replacements: ['a shape', 'a shape'],
      },
    ]);
    // What it's replaced with may have the line's own bytes in it: `(?-u)` matches any.
    const captured = { ...search, query: '(?-u)shape (.) ', replace: '$1' };
    expect((await searchText(dir, captured)).matches[0]?.replacements).toEqual(['è']);
  });

  // Only Linux's file systems take such a name.
  it.runIf(process.platform === 'linux')('leaves out a file whose name isn’t UTF-8', async () => {
    const dir = folder();
    const name = Buffer.concat([Buffer.from(`${dir}/`), Buffer.from('é.named', 'latin1')]);
    writeFileSync(name, 'shape\n');
    writeFileSync(join(dir, 'e.named'), 'shape\n');
    const { matches } = await searchText(dir, { query: 'shape', masks: ['*.named'] });
    expect(matches.map(({ path }) => path)).toEqual([`${slashes(dir)}/e.named`]);
  });

  it('matches case, whole words, and regular expressions when asked', async () => {
    const dir = folder();
    const lines = async (query: string, options: object) =>
      (await searchText(dir, { query, ...options })).matches.map(
        (m) => `${m.path.slice(slashes(dir).length)}:${String(m.line)}`,
      );
    expect(await lines('Shape', { matchCase: true })).toEqual(['/src/a.ts:0', '/src/a.ts:1']);
    expect(await lines('Shape', { matchCase: true, words: true })).toEqual(['/src/a.ts:0']);
    expect(await lines('Shapes?\\b', { regex: true, matchCase: true })).toEqual([
      '/src/a.ts:0',
      '/src/a.ts:1',
    ]);
    // Not a regular expression unless asked.
    expect(await lines('Shapes?', {})).toEqual([]);
    expect(await lines('nowhere', {})).toEqual([]);
  });

  it('stops at its limit', async () => {
    const dir = folder();
    const { matches, limited } = await searchText(dir, { query: 'shape', limit: 2 });
    expect(matches).toHaveLength(2);
    expect(limited).toBe(true);
  });

  it('refuses a pattern ripgrep can’t read, and fails without ripgrep', async () => {
    const dir = folder();
    await expect(searchText(dir, { query: '(', regex: true })).rejects.toBeInstanceOf(BadQuery);
    await expect(searchText(dir, { query: 'x' }, join(dir, 'no-rg'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  // A script on Windows can't be run by its #! line.
  it.skipIf(process.platform === 'win32')(
    'says why when ripgrep fails without saying',
    async () => {
      const dir = folder();
      // Exits with 2, printing nothing.
      const script = join(dir, 'fail.sh');
      writeFileSync(script, '#!/bin/sh\nexit 2\n', { mode: 0o755 });
      await expect(searchText(dir, { query: 'x' }, script)).rejects.toThrow('The search failed');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'stops ripgrep when aborted, answering with what it found so far',
    async () => {
      const dir = folder();
      // Never finishes on its own; exec, so killing it kills the sleep, as it would ripgrep.
      const script = join(dir, 'slow.sh');
      writeFileSync(script, '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
      const abortedAfter = async (ms: number) => {
        const controller = new AbortController();
        const searching = searchText(dir, { query: 'x' }, script, controller.signal);
        if (ms > 0) await new Promise((done) => setTimeout(done, ms));
        controller.abort();
        const started = performance.now();
        expect(await searching).toEqual({ matches: [], limited: true });
        expect(performance.now() - started).toBeLessThan(5000);
      };
      // While ripgrep runs, and before it started.
      await abortedAfter(200);
      await abortedAfter(0);
    },
  );
});

describe('ripgrep', () => {
  it('is asked for what was set', () => {
    expect(rgArguments({ query: 'a' })).toEqual(
      expect.arrayContaining(['--fixed-strings', '--ignore-case', '--', 'a']),
    );
    const all = rgArguments({ query: '-a', matchCase: true, words: true, regex: true });
    expect(all).toEqual(expect.arrayContaining(['--case-sensitive', '--word-regexp']));
    expect(all).not.toContain('--fixed-strings');
    expect(all.at(-1)).toBe('-a');
  });

  it('keeps only the files the masks match, and leaves out those a ! mask names', async () => {
    const dir = folder();
    const files = async (masks: string[]) => [
      ...new Set(
        (await searchText(dir, { query: 'shape', masks })).matches.map((m) =>
          m.path.slice(slashes(dir).length),
        ),
      ),
    ];
    // A mask without a slash matches a name in any folder.
    expect(await files(['*.ts'])).toEqual(['/src/a.ts', '/src/b.ts']);
    expect(await files(['*.ts', '!b.ts'])).toEqual(['/src/a.ts']);
    expect(await files(['!*.ts'])).toEqual(['/.github/ci.yml']);
    expect(rgArguments({ query: 'a', masks: ['*.ts'] })).toContain('--glob=*.ts');
  });

  it('gives what each match would be replaced with, with groups only in a regular expression', async () => {
    const dir = folder();
    writeFileSync(join(dir, 'src', 'long.ts'), `${'x'.repeat(2000)} shape shape\n`);
    const replaced = async (query: string, replace: string, regex = false) =>
      (
        await searchText(dir, { query, replace, regex, matchCase: true, masks: ['*.ts'] })
      ).matches.map((m) => [m.path.slice(slashes(dir).length), m.line, m.replacements]);
    expect(await replaced('Shape', '$1$0')).toEqual([
      ['/src/a.ts', 0, ['$1$0']],
      ['/src/a.ts', 1, ['$1$0']],
    ]);
    expect(await replaced('(Sha)(pe)', '$2$1', true)).toEqual([
      ['/src/a.ts', 0, ['peSha']],
      ['/src/a.ts', 1, ['peSha']],
    ]);
    expect(await replaced('Shape', '')).toEqual([
      ['/src/a.ts', 0, ['']],
      ['/src/a.ts', 1, ['']],
    ]);
    // A long line, given whole: both its matches, past where a search cuts it.
    const long = await searchText(dir, { query: 'shape', replace: 'x', masks: ['long.ts'] });
    expect(long.matches[0]?.ranges).toEqual([
      [2001, 2006],
      [2007, 2012],
    ]);
    expect(long.matches[0]?.replacements).toEqual(['x', 'x']);
    // Without replace, none.
    expect((await searchText(dir, { query: 'Shape' })).matches[0]).not.toHaveProperty(
      'replacements',
    );
  });

  it('refuses a folder that isn’t there', async () => {
    const dir = folder();
    await expect(searchText(join(dir, 'none'), { query: 'a' })).rejects.toThrow(BadQuery);
    await expect(searchText(join(dir, '.gitignore'), { query: 'a' })).rejects.toThrow(
      'No such folder',
    );
  });

  it('orders lines by path, then line', () => {
    const at = (path: string, line: number) => ({ path, line, text: '', ranges: [] });
    expect([at('/b', 0), at('/a', 2), at('/a', 1)].sort(byPlace)).toEqual([
      at('/a', 1),
      at('/a', 2),
      at('/b', 0),
    ]);
  });

  it('skips a file whose path isn’t UTF-8, and drops matches past a cut line', () => {
    const data = { path: { text: 'a' }, lines: { text: 'a' }, line_number: 1, submatches: [] };
    expect(toMatch('/f', { ...data, path: { bytes: '6Q==' } })).toBeUndefined();
    expect(
      toMatch('/f/', {
        ...data,
        lines: { text: 'abc\r\n' },
        submatches: [
          { start: 1, end: 9 },
          { start: 9, end: 10 },
        ],
      }),
    ).toEqual({ path: '/f/a', line: 0, text: 'abc', ranges: [[1, 3]] });
  });
});

describe('todoFiles', () => {
  it('are the files with any of the words, with their texts, by path', async () => {
    const dir = folder();
    const texts = {
      'src/c.ts': '// todo: c\n// TODO again\n',
      'src/d.ts': '// FIXME d\n',
      'src/e.ts': 'const todos = 1;\n',
      'build/f.js': '// TODO ignored\n',
      // Its words in the first bytes, as ripgrep reads it, and binary for the reader.
      'src/g.bin': '// TODO binary\n\0',
    };
    for (const [path, text] of Object.entries(texts)) writeFileSync(join(dir, path), text);
    const found = await todoFiles(dir, ['TODO', 'FIXME']);
    expect(found).toEqual({
      files: ['src/c.ts', 'src/d.ts'].map((path) => ({
        path: `${slashes(dir)}/${path}`,
        text: texts[path as keyof typeof texts],
      })),
      limited: false,
    });
    // As they're written, no regular expression; none found of none.
    expect((await todoFiles(dir, ['to.o'])).files).toEqual([]);
    expect(await todoFiles(dir, [])).toEqual({ files: [], limited: false });
  });
});
