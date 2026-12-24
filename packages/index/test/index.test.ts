import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BlobIndex,
  definitions,
  BATCH,
  indexWorktree,
  languageOf,
  styleCounts,
  styleNames,
  styleUsages,
  symbols,
  usages,
  type Git,
} from '../src/index.js';

let index: BlobIndex;

beforeAll(async () => {
  index = await BlobIndex.create();
});

const git: Git = (cwd, args) =>
  Promise.resolve(execFileSync('git', [...args], { cwd, encoding: 'utf8', stdio: 'pipe' }));

describe('languageOf', () => {
  it('knows TypeScript and JavaScript files, by extension', () => {
    expect(languageOf('a.ts')).toBe('typescript');
    expect(languageOf('a.MTS')).toBe('typescript');
    expect(languageOf('a.tsx')).toBe('tsx');
    expect(languageOf('a.jsx')).toBe('javascript');
    expect(languageOf('a.py')).toBe('python');
    expect(languageOf('a.sh')).toBe('bash');
    expect(languageOf('a.bash')).toBe('bash');
    expect(languageOf('a.scss')).toBe('css');
    expect(languageOf('a.html')).toBe('html');
    expect(languageOf('a.md')).toBeUndefined();
  });
});

describe('BlobIndex', () => {
  it('finds definitions of each kind, with their positions', () => {
    const blob = index.parse(
      [
        'export class Shape {',
        '  size = 1;',
        '  area(): number { return this.size; }',
        '}',
        'interface Options { a: string }',
        'type Id = string;',
        'enum Mode { On, Off }',
        'export const LIMIT = 3;',
        'function draw(shape: Shape) { return shape.area(); }',
      ].join('\n'),
      'typescript',
    );
    expect(
      blob.definitions.map((d) => `${d.kind} ${d.name} ${String(d.line)}:${String(d.column)}`),
    ).toEqual(
      expect.arrayContaining([
        'class Shape 0:13',
        'field size 1:2',
        'method area 2:2',
        'interface Options 4:10',
        'type Id 5:5',
        'enum Mode 6:5',
        'constant LIMIT 7:13',
        'function draw 8:9',
      ]),
    );
    // Every place a name appears, definitions included.
    expect(blob.identifiers.get('Shape')).toEqual([0, 13, 8, 21]);
    expect(blob.identifiers.get('area')).toEqual([2, 2, 8, 43]);
  });

  it('has a style sheet’s and a page’s selectors for definitions', () => {
    const selector = { name: '.a', kind: 'selector', line: 0 };
    expect(index.parse('.a { }', 'css')).toEqual({
      definitions: [{ ...selector, column: 0 }],
      identifiers: new Map(),
    });
    expect(index.parse('<style>.a { }</style>\n\n<p class="a b"><p class="a">', 'html')).toEqual({
      definitions: [{ ...selector, column: 7 }],
      identifiers: new Map([
        ['.a', [2, 10, 2, 25]],
        ['.b', [2, 12]],
      ]),
    });
    // With the code's own names.
    const { identifiers } = index.parse('const a = <p\n  className="a" />;', 'tsx');
    expect([identifiers.get('a'), identifiers.get('.a')]).toEqual([
      [0, 6],
      [1, 13],
    ]);
  });

  it('gives the classes or ids style sheets have, by name, each file once', () => {
    index.add('one', () => '.b { } .a, #c { } .a { }', 'css');
    index.add('two', () => '.a { }', 'css');
    index.add('code', () => 'class A {}', 'typescript');
    const files = new Map([
      ['1.css', 'one'],
      ['2.css', 'two'],
      ['a.ts', 'code'],
      ['new.css', 'not parsed'],
    ]);
    expect([...styleNames(index, files, '.')]).toEqual([
      ['.a', ['1.css', '2.css']],
      ['.b', ['1.css']],
    ]);
    expect([...styleNames(index, files, '#')]).toEqual([['#c', ['1.css']]]);
  });

  it('parses TSX and JavaScript', () => {
    expect(
      index
        .parse('export function App() { return <div />; }', 'tsx')
        .definitions.map((d) => d.name),
    ).toEqual(['App']);
    expect(
      index.parse('class Old { run() {} }', 'javascript').definitions.map((d) => d.name),
    ).toEqual(expect.arrayContaining(['Old', 'run']));
  });

  it('parses Python: classes, functions, module constants, and names', () => {
    const blob = index.parse(
      [
        'LIMIT = 3',
        'class Shape:',
        '    def area(self):',
        '        return LIMIT',
        'Shape().area()',
      ].join('\n'),
      'python',
    );
    expect(blob.definitions.map((d) => `${d.kind} ${d.name} ${String(d.line)}`)).toEqual(
      expect.arrayContaining(['constant LIMIT 0', 'class Shape 1', 'function area 2']),
    );
    expect(blob.identifiers.get('LIMIT')).toEqual([0, 0, 3, 15]);
  });

  it('parses Bash: functions as definitions, and where they’re called', () => {
    const blob = index.parse(
      ['build() {', '  echo "$TARGET"', '}', 'TARGET=out', 'build'].join('\n'),
      'bash',
    );
    expect(blob.definitions).toEqual([{ name: 'build', kind: 'function', line: 0, column: 0 }]);
    expect(blob.identifiers.get('build')).toEqual([0, 0, 4, 0]);
    expect(blob.identifiers.get('TARGET')).toEqual([1, 9, 3, 0]);
  });

  it('parses each blob once', () => {
    let reads = 0;
    const source = () => {
      reads++;
      return 'function once() {}';
    };
    expect(index.add('blob-once', source, 'typescript')).toBe(true);
    expect(index.add('blob-once', source, 'typescript')).toBe(false);
    expect(reads).toBe(1);
  });
});

describe('a worktree', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-index-')));
  const repo = join(root, 'repo');
  const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

  beforeAll(() => {
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src', 'shape.ts'), 'export class Shape { area() { return 1; } }\n');
    writeFileSync(
      join(repo, 'src', 'draw.ts'),
      "import { Shape } from './shape';\nnew Shape().area();\n",
    );
    writeFileSync(join(repo, 'src', 'gone.ts'), 'export const Gone = 1;\n');
    writeFileSync(join(repo, 'README.md'), '# not source\n');
    run(repo, 'add', '.');
    run(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
    run(repo, 'worktree', 'add', '-q', '-b', 'other', join(root, 'other'));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('indexes its source files, and another worktree reuses identical contents', async () => {
    const first = await indexWorktree(index, repo, git);
    expect([...first.files.keys()].sort()).toEqual(['src/draw.ts', 'src/gone.ts', 'src/shape.ts']);
    expect(first.parsed).toBe(3);
    const second = await indexWorktree(index, join(root, 'other'), git);
    expect(second.parsed).toBe(0);
    expect(second.files).toEqual(first.files);
  });

  it('reports progress by batches, and at the end', async () => {
    const reports: [number, number][] = [];
    await indexWorktree(index, repo, git, (done, total) => reports.push([done, total]));
    expect(reports).toEqual([[3, 3]]);
  });

  it('reports each batch of a larger worktree', async () => {
    const big = join(root, 'big');
    execFileSync('git', ['init', '-q', '-b', 'main', big]);
    const count = BATCH * 2 + 50;
    for (let i = 0; i < count; i++) {
      writeFileSync(join(big, `f${String(i)}.ts`), `export const v${String(i)} = ${String(i)};\n`);
    }
    const reports: [number, number][] = [];
    await indexWorktree(index, big, git, (done, total) => reports.push([done, total]));
    expect(reports).toEqual([
      [BATCH, count],
      [BATCH * 2, count],
      [count, count],
    ]);
    // Known already: nothing to count.
    reports.length = 0;
    await indexWorktree(index, big, git, (done, total) => reports.push([done, total]));
    expect(reports).toEqual([[count, count]]);
  });

  it('follows the working tree: changed, new and deleted files', async () => {
    writeFileSync(
      join(repo, 'src', 'shape.ts'),
      'export class Shape { perimeter() { return 4; } }\n',
    );
    writeFileSync(join(repo, 'src', 'new.ts'), 'export function fresh() {}\n');
    unlinkSync(join(repo, 'src', 'gone.ts'));
    const after = await indexWorktree(index, repo, git);
    expect([...after.files.keys()].sort()).toEqual(['src/draw.ts', 'src/new.ts', 'src/shape.ts']);
    expect(after.parsed).toBe(2);
    expect(definitions(index, after.files, 'perimeter')).toHaveLength(1);
    expect(definitions(index, after.files, 'area')).toEqual([]);
    expect(definitions(index, after.files, 'fresh')[0]).toMatchObject({ path: 'src/new.ts' });
  });

  it('stores a parse under its content’s hash alone, though a file changes as it’s indexed', async () => {
    const at = join(root, 'race');
    execFileSync('git', ['init', '-q', '-b', 'main', at]);
    writeFileSync(join(at, 'a.ts'), 'export function committed() {}\n');
    run(at, 'add', '.');
    run(at, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first');
    run(at, 'worktree', 'add', '-q', '--detach', join(root, 'race-other'));
    const shared = await BlobIndex.create();
    // An agent rewrites a.ts after git has listed it, before it's read.
    const racing: Git = async (cwd, args) => {
      const output = await git(cwd, args);
      if (args.includes('--others') && cwd === at) {
        writeFileSync(join(at, 'a.ts'), '\n\n\n\nexport function agentsVersion() {}\n');
      }
      return output;
    };
    await indexWorktree(shared, at, racing);
    const other = await indexWorktree(shared, join(root, 'race-other'), git);
    expect(definitions(shared, other.files, 'committed')).toHaveLength(1);
    expect(definitions(shared, other.files, 'agentsVersion')).toEqual([]);
    // The next pass finds the new content.
    const again = await indexWorktree(shared, at, git);
    expect(definitions(shared, again.files, 'agentsVersion')).toHaveLength(1);
  });

  it('leaves out a file deleted as it’s indexed', async () => {
    const at = join(root, 'deleting');
    execFileSync('git', ['init', '-q', '-b', 'main', at]);
    writeFileSync(join(at, 'kept.ts'), 'export const kept = 1;\n');
    writeFileSync(join(at, 'gone.ts'), 'export const gone = 1;\n');
    const deleting: Git = async (cwd, args) => {
      const output = await git(cwd, args);
      if (args[0] === 'hash-object') rmSync(join(at, 'gone.ts'), { force: true });
      return output;
    };
    const { files } = await indexWorktree(index, at, deleting);
    expect(definitions(index, files, 'kept')).toHaveLength(1);
    expect(definitions(index, files, 'gone')).toEqual([]);
  });

  it('answers symbols, definitions and usages by name', async () => {
    const { files } = await indexWorktree(index, join(root, 'other'), git);
    expect(symbols(index, files, 'ap').map((s) => s.name)).toEqual(['Shape']);
    expect(symbols(index, files, 'SHAPE')[0]).toMatchObject({
      name: 'Shape',
      kind: 'class',
      path: 'src/shape.ts',
      line: 0,
      column: 13,
    });
    expect(symbols(index, files, '  ')).toEqual([]);
    expect(definitions(index, files, 'Shape').map((d) => d.path)).toEqual(['src/shape.ts']);
    expect(usages(index, files, 'Shape')).toEqual([
      { path: 'src/draw.ts', line: 0, column: 9 },
      { path: 'src/draw.ts', line: 1, column: 4 },
      { path: 'src/shape.ts', line: 0, column: 13 },
    ]);
    expect(usages(index, files, 'nothing')).toEqual([]);
  });

  it('answers where a sheet’s classes are named: in markup, or as a CSS module’s of its own', () => {
    index.add('page', () => '<p class="a a">', 'html');
    index.add('near', () => `import s from './x.module.css';\ns.a; s.b; <p class="a" />;`, 'tsx');
    index.add('up', () => `import s from '../x.module.css';\ns.a;`, 'javascript');
    index.add('alias', () => `import s from '@/ui/x.module.css';\ns.a;`, 'tsx');
    index.add('plain', () => `import s from './x.css';\ns.a; <p class="a" />;`, 'tsx');
    const files = new Map([
      ['p.html', 'page'],
      ['ui/near.tsx', 'near'],
      ['ui/in/up.js', 'up'],
      ['alias.tsx', 'alias'],
      // Another folder's `./x.module.css`.
      ['other/near.tsx', 'near'],
      ['ui/plain.tsx', 'plain'],
      ['new.tsx', 'not parsed'],
      ['ui/x.module.css', 'css'],
    ]);
    const at = (sheet: string) =>
      styleUsages(index, files, sheet, '.a').map(
        ({ path, line, column }) => `${path} ${String(line)}:${String(column)}`,
      );
    expect(at('ui/x.module.css')).toEqual(['alias.tsx 1:2', 'ui/in/up.js 1:2', 'ui/near.tsx 1:2']);
    // Another's: in markup too, in order.
    expect(at('ui/x.css')).toEqual([
      'other/near.tsx 1:20',
      'p.html 0:10',
      'p.html 0:12',
      'ui/near.tsx 1:20',
      'ui/plain.tsx 1:2',
      'ui/plain.tsx 1:15',
    ]);
    const names = new Set(['.a', '.b', '.c']);
    expect([...styleCounts(index, files, 'ui/x.module.css', names)]).toEqual([
      ['.a', 3],
      ['.b', 1],
      ['.c', 0],
    ]);
    expect(styleCounts(index, files, 'ui/x.css', names).get('.a')).toBe(6);
  });
});

describe('a folder outside git', () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-index-plain-')));
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'src', 'plain.ts'), 'export function plain() {}\n');
  writeFileSync(join(folder, 'notes.md'), '# notes\n');

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('is indexed from the files it’s given, its source files only', async () => {
    const listed: string[] = [];
    const outside = (path: string) => {
      listed.push(path);
      return Promise.resolve(['notes.md', 'src/plain.ts']);
    };
    const { files } = await indexWorktree(index, folder, git, undefined, outside);
    expect(listed).toEqual([folder]);
    expect([...files.keys()]).toEqual(['src/plain.ts']);
    expect(definitions(index, files, 'plain')[0]).toMatchObject({ path: 'src/plain.ts' });
  });

  it('fails without a way to list its files, and on git’s other failures', async () => {
    await expect(indexWorktree(index, folder, git)).rejects.toThrow(/not a git repository/);
    const broken: Git = () => Promise.reject(new Error('fatal: bad object'));
    const outside = () => Promise.resolve([]);
    await expect(indexWorktree(index, folder, broken, undefined, outside)).rejects.toThrow(
      'bad object',
    );
    const odd: Git = () => Promise.reject(new Error('not a git repository'.toUpperCase()));
    expect((await indexWorktree(index, folder, odd, undefined, outside)).files.size).toBe(0);
    await expect(
      indexWorktree(
        index,
        folder,
        // Something thrown that isn't an Error isn't taken for git's failure.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        () => Promise.reject('not a git repository'),
        undefined,
        outside,
      ),
    ).rejects.toBe('not a git repository');
  });
});

describe('symbols ranking', () => {
  it('puts exact names first, then prefixes, then shorter names, at most the limit', () => {
    const files = new Map([
      ['b.ts', 'rank-b'],
      ['a.ts', 'rank-a'],
    ]);
    index.add(
      'rank-a',
      () => 'class Mode {}\nclass ModeSwitch {}\nclass DarkMode {}',
      'typescript',
    );
    index.add('rank-b', () => 'class Mode {}', 'typescript');
    expect(symbols(index, files, 'mode').map((s) => `${s.name}@${s.path}`)).toEqual([
      'Mode@a.ts',
      'Mode@b.ts',
      'ModeSwitch@a.ts',
      'DarkMode@a.ts',
    ]);
    expect(symbols(index, files, 'mode', { limit: 1 })).toHaveLength(1);
    // Only some kinds: past the limit's cut, not after it.
    expect(
      symbols(index, files, 'mode', { limit: 1, kinds: ['class'] }).map((s) => s.name),
    ).toEqual(['Mode']);
    expect(symbols(index, files, 'mode', { kinds: ['function'] })).toEqual([]);
    // Nor of some files.
    expect(symbols(index, files, 'mode', { limit: 1, without: ['a.ts'] })).toMatchObject([
      { name: 'Mode', path: 'b.ts' },
    ]);
    // The same name twice in one file: by line.
    index.add(
      'rank-c',
      () => 'function twice(): void;\nfunction twice(x?: number) {}',
      'typescript',
    );
    expect(symbols(index, new Map([['c.ts', 'rank-c']]), 'twice').map((s) => s.line)).toEqual([
      0, 1,
    ]);
    // A blob missing from the index has nothing.
    expect(symbols(index, new Map([['x.ts', 'unknown']]), 'mode')).toEqual([]);
  });
});
