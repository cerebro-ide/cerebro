import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { editorConfigOf, globMatches } from '../src/editorconfig.js';

describe('an .editorconfig’s globs', () => {
  it.each([
    // At any depth without a slash; from the folder with one.
    ['*.ts', 'a.ts', true],
    ['*.ts', 'src/deep/a.ts', true],
    ['*.ts', 'a.tsx', false],
    ['*', '.gitignore', true],
    ['src/*.ts', 'src/a.ts', true],
    ['src/*.ts', 'lib/src/a.ts', false],
    ['src/*.ts', 'src/deep/a.ts', false],
    ['/a.ts', 'a.ts', true],
    ['/a.ts', 'src/a.ts', false],
    ['src/**', 'src/deep/a.ts', true],
    ['src/**.ts', 'src/deep/a.ts', true],
    ['src/', 'src/a.ts', false],
    ['a?.ts', 'ab.ts', true],
    ['src?a.ts', 'src/a.ts', false],
    // Characters: a slash in brackets anchors nothing.
    ['[ab*].ts', 'src/b.ts', true],
    ['[ab*].ts', '*.ts', true],
    ['[ab*].ts', 'c.ts', false],
    ['[!ab].ts', 'c.ts', true],
    ['[!ab].ts', 'a.ts', false],
    ['[^a].ts', '^.ts', true],
    ['[a/].ts', 'src/a.ts', true],
    ['[z-a].ts', 'z.ts', false],
    ['[a.ts', '[a.ts', true],
    // Choices, one in another, and numbers.
    ['*.{js,ts}', 'a.ts', true],
    ['*.{js,ts}', 'a.css', false],
    ['{package.json,*.{yml,yaml}}', 'a.yaml', true],
    ['a{,b}.ts', 'a.ts', true],
    ['{src,lib}/a.ts', 'lib/a.ts', true],
    ['{a}.ts', '{a}.ts', true],
    ['{a}.ts', 'a.ts', false],
    ['{a.ts', '{a.ts', true],
    ['a}.ts', 'a}.ts', true],
    ['{a\\,b,c}', 'a,b', true],
    ['f{1..12}.ts', 'f12.ts', true],
    ['f{1..12}.ts', 'f13.ts', false],
    ['f{-2..2}.ts', 'f-1.ts', true],
    ['{f{1..2},g}.ts', 'g.ts', true],
    // The special ones as they are.
    ['\\*.ts', '*.ts', true],
    ['\\*.ts', 'a.ts', false],
    ['a\\', 'a\\', true],
    ['a+(b).ts', 'a+(b).ts', true],
  ])('%s on %s: %s', (glob, path, matches) => {
    expect(globMatches(glob, path)).toBe(matches);
  });
});

describe('what the .editorconfig files say of a file', () => {
  let root: string;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'cerebro-editorconfig-')));
    await mkdir(join(root, 'src/deep'), { recursive: true });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const write = (path: string, lines: string[], end = '\n') =>
    writeFile(join(root, path), lines.join(end));

  it('takes the closer file’s over the farther’s, and the later section’s over the earlier’s', async () => {
    await write('.editorconfig', [
      '\uFEFF; The project’s',
      'indent_size = 7',
      'ROOT = True',
      '',
      '[*]',
      '# Everything',
      'Indent_Style = Tab',
      'indent_size=tab',
      'tab_width = 8',
      'end_of_line = CRLF',
      'trim_trailing_whitespace = true',
      'insert_final_newline = true',
      'not a pair',
      '[*.md]',
      'trim_trailing_whitespace = false',
    ]);
    await write('src/.editorconfig', ['[*.ts]', 'indent_style = space', 'indent_size = 2'], '\r\n');
    const common = { endOfLine: 'crlf', insertFinalNewline: true, tabWidth: 8 };
    expect(await editorConfigOf(join(root, 'src/deep/a.ts'))).toEqual({
      ...common,
      file: join(root, 'src/.editorconfig'),
      indentStyle: 'space',
      indentSize: 2,
      trimTrailingWhitespace: true,
    });
    expect(await editorConfigOf(join(root, 'src/a.md'))).toEqual({
      ...common,
      file: join(root, '.editorconfig'),
      indentStyle: 'tab',
      indentSize: 'tab',
      trimTrailingWhitespace: false,
    });
  });

  it('looks no further up than the root, and leaves out what’s unset or no value', async () => {
    await write('.editorconfig', ['root = true', '[*]', 'indent_size = 3', 'tab_width = 5']);
    await write('src/.editorconfig', ['[*]', 'indent_size = unset', 'indent_style = both']);
    const said = { file: join(root, 'src/.editorconfig'), tabWidth: 5 };
    expect(await editorConfigOf(join(root, 'src/a.ts'))).toEqual(said);
    await write('src/deep/.editorconfig', ['root = true', '[*.md]', 'indent_size = 0']);
    expect(await editorConfigOf(join(root, 'src/deep/a.ts'))).toBeNull();
    expect(await editorConfigOf(join(root, 'src/deep/a.md'))).toEqual({
      file: join(root, 'src/deep/.editorconfig'),
    });
  });

  it('says nothing without one, all the way up', async () => {
    // Its own folder's name in no file above the temporary one, as far as this computer has any.
    expect(await editorConfigOf(join(root, 'src/a.ts'))).toBeNull();
  });
});
