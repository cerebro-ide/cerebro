import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  hasCode,
  lineCoverageOf,
  testReportOf,
  TestReports,
  type CoverageReport,
  type TestReport,
} from '../src/index.js';

const tests = (...assertionResults: object[]) =>
  JSON.stringify({ testResults: [{ name: '/r/a.test.ts', message: '', assertionResults }] });

/** Vitest's, of a function whose first `if` was never taken and whose other isn't called. */
const at = (line?: number) => ({ start: line === undefined ? {} : { line, column: 0 } });
const COVERAGE = JSON.stringify({
  '/r/sum.ts': {
    path: '/r/sum.ts',
    statementMap: { 0: at(5), 1: at(2), 2: at(3), 3: at(8), 4: at(8), 5: at(9) },
    s: { 0: 1, 1: 1, 2: 0, 3: 1, 4: 0, 5: 0 },
    branchMap: {
      0: { loc: at(2), locations: [at(2), at()] },
      1: { loc: at(5), locations: [at(5), at(5)] },
    },
    b: { 0: [0, 1], 1: [2, 1] },
  },
});

describe('the lines a run ran', () => {
  it('are those covered, those with a branch not taken, and those missed', () => {
    expect(lineCoverageOf(COVERAGE)).toEqual([
      { path: '/r/sum.ts', covered: [4, 7], partial: [1], missed: [2, 8] },
    ]);
  });
});

describe('a line with code', () => {
  it('is none that’s blank, closes others, or is a comment’s', () => {
    const none = ['', '  ', '  });', '}', '// a', '/* a', '/** a */', ' * a', ' */', '*'];
    const code = ['a();', '} else {', '/* a */ b();', '*next() {', 'return 1; // a'];
    const lines = [...none, ...code];
    expect(lines.filter((_, line) => hasCode(lines.join('\n'))(line))).toEqual(code);
    expect(hasCode('a')(1)).toBe(false);
  });
});

describe('a test run’s report', () => {
  it('says of each test whether it passed, how long it took, and what it failed with', () => {
    const in_ = (...ancestorTitles: string[]) => ({ ancestorTitles });
    const trace = `\u001b[31mno\u001b[39m
    at /r/a.test.ts:2:133
    at file:///r/node_modules/vitest/dist/run.js:1632:35
    at new Promise (<anonymous>)
    at processTicksAndRejections (node:internal/process/task_queues:104:5)`;
    const text = tests(
      { ...in_('g'), title: 'adds', fullName: 'g adds', status: 'passed', failureMessages: [] },
      {
        ...in_('g'),
        title: 'fails',
        fullName: 'g fails',
        status: 'failed',
        duration: 5.9,
        failureMessages: [trace, 'and no'],
      },
      { ...in_(), title: 'bare', fullName: 'bare', status: 'failed', failureMessages: null },
      // Vitest's word, and Jest's.
      { ...in_(), title: 'left', fullName: 'left', status: 'skipped' },
      { ...in_(), title: 'out', fullName: 'out', status: 'pending', duration: null },
    );
    expect(testReportOf('/t/1.json', text)).toEqual({
      report: '/t/1.json',
      files: [
        {
          path: '/r/a.test.ts',
          tests: [
            { name: 'g adds', groups: ['g'], title: 'adds', passed: true },
            {
              name: 'g fails',
              groups: ['g'],
              title: 'fails',
              passed: false,
              duration: 5.9,
              failure: 'no\n    at /r/a.test.ts:2:133\n\nand no',
            },
            { name: 'bare', groups: [], title: 'bare', passed: false },
            { name: 'left', groups: [], title: 'left' },
            { name: 'out', groups: [], title: 'out' },
          ],
        },
      ],
    });
    expect(testReportOf('/t/1.json', '{}').files).toEqual([]);
  });

  it('says why a file’s tests couldn’t run', () => {
    const broken = { name: '/r/b.test.ts', message: 'Cannot find module', assertionResults: [] };
    expect(testReportOf('/t/1.json', JSON.stringify({ testResults: [broken] })).files).toEqual([
      { path: '/r/b.test.ts', tests: [], failure: 'Cannot find module' },
    ]);
  });
});

describe('reports awaited', () => {
  const told: TestReport[] = [];
  /** What was told of runs that go on. */
  const soFar: TestReport[] = [];
  const covered: CoverageReport[] = [];
  const made = () =>
    new TestReports(
      (report) => (report.soFar ? soFar : told).push(report),
      (coverage) => covered.push(coverage),
    );
  afterEach(() => {
    told.length = 0;
    soFar.length = 0;
    covered.length = 0;
  });

  it('are told of once each is written whole, and removed; and none once closed', async () => {
    const reports = made();
    const { report: first } = await reports.next(undefined);
    const { report: second } = await reports.next(undefined);
    expect(second).not.toBe(first);
    const text = tests({ ancestorTitles: [], title: 'a', fullName: 'a', status: 'passed' });
    // Half of it, as a look between two writes finds it.
    writeFileSync(second, text.slice(0, 20));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(told).toEqual([]);
    writeFileSync(second, text);
    await expect.poll(() => told.map(({ report }) => report)).toEqual([second]);
    await expect.poll(() => existsSync(second)).toBe(false);
    writeFileSync(first, text);
    await expect.poll(() => told).toHaveLength(2);
    // Its folder goes with it.
    reports.close();
    expect(existsSync(dirname(first))).toBe(false);
  });

  it('are followed by the lines run, where they’re asked for, once written whole', async () => {
    const reports = made();
    const text = tests({ ancestorTitles: [], title: 'a', fullName: 'a', status: 'passed' });
    const [asked, never] = [
      await reports.next({ coverage: true }),
      await reports.next({ coverage: true }),
    ];
    const folder = asked.coverage as string;
    writeFileSync(asked.report, text);
    await expect.poll(() => told).toHaveLength(1);
    // As Vitest does, after its report.
    mkdirSync(folder);
    const file = join(folder, 'coverage-final.json');
    // Of a file that's there, and of one that isn't.
    const ran = join(dirname(folder), 'sum.ts');
    const ofNine = 'text\n'.repeat(9);
    writeFileSync(ran, ofNine);
    const sum = (JSON.parse(COVERAGE) as Record<string, object>)['/r/sum.ts'];
    const written = JSON.stringify({ a: sum, b: { ...sum, path: ran } });
    writeFileSync(file, written.slice(0, 40));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(covered).toEqual([]);
    writeFileSync(file, written);
    await expect
      .poll(() => covered)
      .toEqual([
        {
          report: asked.report,
          files: [{ ...lineCoverageOf(COVERAGE)[0], path: ran, text: ofNine }],
        },
      ]);
    expect(existsSync(folder)).toBe(false);
    // Closed as it's looked for: not told of.
    writeFileSync(never.report, text);
    await expect.poll(() => told).toHaveLength(2);
    reports.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(covered).toHaveLength(1);
  });

  it('are Vitest’s so far by the reporter it’s given, a test still to run said to be', async () => {
    const reports = made();
    const { report, reporter = '' } = await reports.next({ reporter: 'vitest' });
    type Reporter = new () => Record<
      'onTestModuleCollected' | 'onTestCaseResult' | 'onTestModuleEnd' | 'onTestRunEnd',
      (file?: unknown) => void
    >;
    const run = new (createRequire(import.meta.url)(reporter) as Reporter)();
    const results = [{ state: 'pending' }, { state: 'pending' }] as {
      state: string;
      errors?: object[];
    }[];
    const errors: object[] = [];
    const root = { type: 'module' };
    const test = (at: number, name: string, parent: object) => ({
      name,
      parent,
      result: () => results[at],
      diagnostic: () => (results[at]?.state === 'pending' ? undefined : { duration: 5 }),
    });
    const all = [
      test(0, 'adds', {
        type: 'suite',
        name: 'deep',
        parent: { type: 'suite', name: 'g', parent: root },
      }),
      test(1, 'bare', root),
    ];
    const file = {
      moduleId: '/r/a.test.ts',
      errors: () => errors,
      children: { allTests: () => all.values() },
    };
    const adds = { name: 'g deep adds', groups: ['g', 'deep'], title: 'adds' };
    const bare = { name: 'bare', groups: [], title: 'bare' };
    run.onTestModuleCollected(file);
    const a = (...tests: object[]) => ({
      report,
      soFar: true,
      files: [{ path: '/r/a.test.ts', tests }],
    });
    await expect
      .poll(() => soFar)
      .toEqual([a({ ...adds, waiting: true }, { ...bare, waiting: true })]);
    results[0] = { state: 'failed', errors: [{ stack: '', message: 'no' }, { stack: 'and no' }] };
    run.onTestCaseResult();
    const failed = { ...adds, passed: false, duration: 5, failure: 'no\n\nand no' };
    await expect.poll(() => soFar.at(-1)).toEqual(a(failed, { ...bare, waiting: true }));
    // Half of it, as a look between two writes finds it.
    const part = report.replace('.json', '.part.json');
    writeFileSync(part, '{"testRes');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(soFar).toHaveLength(2);
    results[1] = { state: 'skipped' };
    run.onTestModuleEnd(file);
    // One that couldn't be loaded.
    run.onTestModuleEnd({
      moduleId: '/r/b.test.ts',
      errors: () => [{ message: 'No such module' }],
      children: { allTests: () => [] },
    });
    await expect
      .poll(() => soFar.at(-1)?.files)
      .toEqual([
        ...a(failed, bare).files,
        { path: '/r/b.test.ts', tests: [], failure: 'No such module' },
      ]);
    // Ended before it wrote the rest: Vitest's own has it all.
    run.onTestCaseResult();
    run.onTestRunEnd();
    expect(told).toEqual([]);
    writeFileSync(report, '{}');
    await expect.poll(() => told).toEqual([{ report, files: [] }]);
    for (const each of [report, part, reporter]) expect(existsSync(each)).toBe(false);
    expect(soFar).toHaveLength(3);
    reports.close();
  });

  it('are Playwright’s by the reporter it’s given, which goes with its report', async () => {
    const reports = made();
    const { report, reporter = '' } = await reports.next({ reporter: 'playwright' });
    type Reporter = new () => {
      onBegin: (config: unknown, suite: unknown) => void;
      onTestEnd: (test: unknown) => void;
      onError: (error: unknown) => void;
      onEnd: () => void;
    };
    const run = new (createRequire(import.meta.url)(reporter) as Reporter)();
    const test = (path: string[], outcome: string, ...results: unknown[]) => ({
      location: { file: '/r/a.spec.ts' },
      titlePath: () => ['', ...path],
      outcome: () => outcome,
      results,
    });
    const threw = (text: string) => ({ duration: 2, errors: [{ message: 'no', stack: text }] });
    const passed = { duration: 3, errors: [] };
    const begun = [
      test(['', 'a.spec.ts', 'first'], 'expected', passed),
      test(['', 'a.spec.ts', 'then'], 'skipped'),
    ];
    run.onBegin({}, { allTests: () => begun });
    run.onTestEnd(begun[0]);
    const plain = (title: string) => ({ name: title, groups: [], title });
    await expect
      .poll(() => soFar.at(-1)?.files)
      .toEqual([
        {
          path: '/r/a.spec.ts',
          tests: [
            { ...plain('first'), passed: true, duration: 3 },
            { ...plain('then'), waiting: true },
          ],
        },
      ]);
    run.onBegin(
      {},
      {
        allTests: () => [
          test(['chromium', 'a.spec.ts', 'g', 'adds'], 'expected', passed),
          test(
            ['firefox', 'a.spec.ts', 'g', 'adds'],
            'unexpected',
            threw('one'),
            threw('\u001b[31mtwo'),
          ),
          test(['firefox', 'a.spec.ts', 'odd'], 'flaky', threw('one'), passed),
          test(['firefox', 'a.spec.ts', 'known'], 'expected', threw('one')),
          test(['firefox', 'a.spec.ts', 'timed out'], 'unexpected'),
          test(['firefox', 'a.spec.ts', 'later'], 'skipped', passed),
        ],
      },
    );
    run.onError({ message: 'None found' });
    run.onError({ value: 'of a file with tests', location: { file: '/r/a.spec.ts' } });
    run.onError({ message: 'No such module', location: { file: '/r/b.spec.ts' } });
    run.onEnd();
    await expect.poll(() => told).toHaveLength(1);
    const named = (title: string, project: string, groups: string[] = []) => ({
      name: [...groups, title].join(' '),
      groups,
      title: `${title} [${project}]`,
    });
    expect(told[0]).toEqual({
      report,
      files: [
        {
          path: '/r/a.spec.ts',
          tests: [
            { ...named('adds', 'chromium', ['g']), passed: true, duration: 3 },
            { ...named('adds', 'firefox', ['g']), passed: false, duration: 4, failure: 'two' },
            { ...named('odd', 'firefox'), passed: true, duration: 5 },
            { ...named('known', 'firefox'), passed: true, duration: 2 },
            { ...named('timed out', 'firefox'), passed: false, duration: 0 },
            named('later', 'firefox'),
          ],
        },
        { path: '/r/b.spec.ts', tests: [], failure: 'No such module' },
      ],
    });
    expect(existsSync(reporter)).toBe(false);
    // One project isn't named; one whose files couldn't load has no tests.
    const one = { file: '/r/a', path: ['', '', 'a', 'x'], outcome: 'skipped', results: [] };
    const files = (written: object) => testReportOf('r', JSON.stringify(written)).files;
    expect(files({ tests: [one], errors: [] })[0]?.tests[0]?.title).toBe('x');
    expect(files({ tests: [], errors: [] })).toEqual([]);
    reports.close();
  });

  it('are Node’s by the reporter it’s given, with the lines run', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-node-')));
    const at = (name: string) => join(folder, name);
    const SOURCE = `export function sign(n) {
  // Of a number.
  if (n > 0) return 'plus';
  return n < 0
    ? 'minus'
    : 'zero';
}
export function never() {
  return 1;
}
`;
    writeFileSync(at('sign.mjs'), SOURCE);
    writeFileSync(
      at('a.test.mjs'),
      `import { before, describe, it, test } from 'node:test';
import { sign } from './sign.mjs';
describe('sign', () => {
  it('of a plus', () => sign(1));
  describe('others', () => {
    it('fails', () => { throw new Error(sign(0)); });
    it('throws a value', () => { throw { odd: 1 }; });
    it.skip('later', () => {});
    it('to do', { todo: true }, () => { throw 1; });
  });
});
test('parent', (t) => t.test('sub', () => {}));
describe('broken', () => {
  before(() => { throw new Error('not up'); });
  it('never', () => {});
});
`,
    );
    writeFileSync(at('none.test.mjs'), `import './gone.mjs';`);
    writeFileSync(at('exits.test.mjs'), 'process.exit(3);');
    writeFileSync(at('empty.test.mjs'), '');
    const reports = made();
    const { report, reporter = '' } = await reports.next({ reporter: 'node', coverage: true });
    const args = ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout'];
    const files = ['a', 'none', 'exits', 'empty'].map((name) => `${name}.test.mjs`);
    // Within Vitest, which Node's runner takes for one of its own.
    const env = { ...process.env };
    delete env['NODE_TEST_CONTEXT'];
    delete env['NODE_V8_COVERAGE'];
    await new Promise((resolve) => {
      execFile(
        process.execPath,
        [...args, '--experimental-test-coverage', ...files],
        { cwd: folder, env },
        resolve,
      );
    });
    await expect.poll(() => covered).toHaveLength(1);
    expect(told.map((each) => each.report)).toEqual([report]);
    const found = new Map(told[0]?.files.map((file) => [file.path, file]));
    expect([...found.keys()].sort()).toEqual(files.map(at).sort());
    const inA = found.get(at('a.test.mjs'))?.tests ?? [];
    expect(
      inA.map(({ name, groups, title, passed, failure }) => [
        name,
        groups,
        title,
        passed,
        failure?.split('\n')[0],
      ]),
    ).toEqual([
      ['sign of a plus', ['sign'], 'of a plus', true, undefined],
      ['sign others fails', ['sign', 'others'], 'fails', false, 'Error: zero'],
      ['sign others throws a value', ['sign', 'others'], 'throws a value', false, '{ odd: 1 }'],
      ['sign others later', ['sign', 'others'], 'later', undefined, undefined],
      ['sign others to do', ['sign', 'others'], 'to do', undefined, undefined],
      ['parent', [], 'parent', true, undefined],
      ['parent sub', ['parent'], 'sub', true, undefined],
      ['broken', [], 'broken', false, 'Error: not up'],
      ['broken never', ['broken'], 'never', false, expect.any(String)],
    ]);
    expect(inA[0]?.duration).toEqual(expect.any(Number));
    expect(found.get(at('none.test.mjs'))?.failure).toMatch(/^Error.*Cannot find module/);
    expect(found.get(at('exits.test.mjs'))?.failure).toBe('test failed');
    expect(found.get(at('empty.test.mjs'))).toEqual({ path: at('empty.test.mjs'), tests: [] });
    const lines = covered[0]?.files.find(({ path }) => path === at('sign.mjs'));
    expect(lines).toMatchObject({ covered: [0, 2, 3, 5, 7], partial: [4], missed: [8] });
    reports.close();
    rmSync(folder, { recursive: true });
  });

  it('are Node’s so far too, each test at the top as it ends', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-node-')));
    writeFileSync(
      join(folder, 'a.test.mjs'),
      `import { test } from 'node:test';
test('first', () => {});
test('then', () => new Promise((resolve) => setTimeout(resolve, 2000)));
`,
    );
    const reports = made();
    const { reporter = '' } = await reports.next({ reporter: 'node' });
    const env = { ...process.env };
    delete env['NODE_TEST_CONTEXT'];
    execFile(
      process.execPath,
      ['--test', `--test-reporter=${reporter}`, '--test-reporter-destination=stdout'],
      { cwd: folder, env },
      () => undefined,
    );
    const titles = (reports: TestReport[]) =>
      reports.at(-1)?.files.flatMap(({ tests }) => tests.map(({ title }) => title));
    await expect.poll(() => titles(told), { timeout: 20_000 }).toEqual(['first', 'then']);
    expect(titles(soFar)).toEqual(['first']);
    reports.close();
    rmSync(folder, { recursive: true });
  });

  describe('of Mocha', () => {
    /**
     * What of Mocha its reporter is on, as measured with 11.8.2 and 12.0.3: it isn't among this
     * project's packages. A file of tests is a list of them, each what came of it.
     */
    const MOCHA = `const { EventEmitter } = require('node:events');
module.exports = class Mocha {
  constructor(options) {
    this.options = options;
    this.isWorker = Boolean(options.isWorker);
    this.files = options.files;
    this.suite = Object.assign(new EventEmitter(), { tests: [] });
    this.suite.eachTest = (told) => this.suite.tests.forEach(told);
    this._reporter = class { constructor() { console.log('own reporter'); } };
  }
  async loadFilesAsync() {
    for (const file of this.files) {
      this.suite.emit('pre-require', {}, file);
      for (const [path, ...came] of require(file)) {
        const titlePath = () => path;
        this.suite.tests.push({ file, titlePath, fullTitle: () => path.join(' '), duration: 3, came });
      }
    }
  }
  run(done) {
    const { grep, invert } = this.options;
    const runner = Object.assign(new EventEmitter(), { suite: this.suite, _grep: /.*/, _invert: false });
    new this._reporter(runner, this.options);
    if (grep) Object.assign(runner, { _grep: grep, _invert: invert });
    runner.emit('start');
    for (const test of this.suite.tests) {
      const [event, ...given] = test.came;
      if (event && runner._grep.test(test.fullTitle())) runner.emit(event, test, ...given);
    }
    runner.emit('fail', { titlePath: () => ['a root hook'] }, new Error('of no file'));
    setTimeout(() => {
      runner.emit('end');
      done();
    }, this.options.wait ?? 0);
  }
};
`;
    const files: Record<string, string> = {
      'node_modules/mocha/lib/mocha.js': MOCHA,
      'test/a.js': `module.exports = [
  [['g', 'adds'], 'pass'],
  [['g', 'fails'], 'fail', new Error('not two')],
  [['g', 'throws'], 'fail', 'a text'],
  [['g', 'says'], 'fail', { message: 'only this' }],
  [['g', 'later'], 'pending'],
  [['never']],
];`,
      'test/b.js': "module.exports = [[['other'], 'pass']];",
      'setup.js': 'module.exports = [];',
      'broken.js': "throw new Error('No such module');",
    };
    let folder: string;
    beforeEach(() => {
      folder = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-mocha-')));
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), text);
      }
    });
    afterEach(() => {
      rmSync(folder, { recursive: true });
    });
    /** Runs Mocha on `given` files with the reporter, asked for `only` some; gives what it printed. */
    const run = async (reporter: string, given: string[], options = '') => {
      const paths = JSON.stringify(given.map((name) => join(folder, name)));
      const main = join(folder, 'main.js');
      writeFileSync(
        main,
        `const Mocha = require('./node_modules/mocha/lib/mocha.js');
require(${JSON.stringify(reporter)});
const mocha = new Mocha({ files: ${paths}, ${options} });
mocha.loadFilesAsync().then(() => mocha.run(() => console.log('ran', mocha.files.length)), () => process.exit(1));
`,
      );
      return new Promise<string>((resolve) => {
        execFile(process.execPath, [main], (_, printed) => {
          resolve(printed);
        });
      });
    };
    const asked = (reports: TestReports, ...only: string[]) =>
      reports.next({ reporter: 'mocha', only: only.map((name) => join(folder, name)) });
    const found = (reports: TestReport[]) =>
      reports
        .at(-1)
        ?.files.map(({ path, tests, failure }) => [
          path.slice(folder.length + 1).replaceAll('\\', '/'),
          failure?.split('\n')[0],
          tests.map(({ name, passed, waiting, failure }) => [
            name,
            waiting ? 'waiting' : passed,
            failure?.split('\n')[0],
          ]),
        ]);

    it('are by the file it loads, beside its own reporter, so far and once it ends', async () => {
      const reports = made();
      const { reporter = '' } = await asked(reports, 'test/');
      const all = ['test/a.js', 'test/b.js', 'setup.js', 'broken.js'];
      const first = JSON.stringify(join(folder, 'setup.js'));
      const printed = await run(reporter, all, `file: [${first}], wait: 1000`);
      // What its settings load first stays, beside those asked for.
      expect(printed).toBe('own reporter\nran 3\n');
      await expect.poll(() => told).toHaveLength(1);
      const came = (never: unknown) => [
        [
          'test/a.js',
          undefined,
          [
            ['g adds', true, undefined],
            ['g fails', false, 'Error: not two'],
            ['g throws', false, 'a text'],
            ['g says', false, 'only this'],
            ['g later', undefined, undefined],
            ['never', never, undefined],
          ],
        ],
        ['test/b.js', undefined, [['other', true, undefined]]],
      ];
      expect(found(soFar)).toEqual(came('waiting'));
      expect(found(told)).toEqual(came(undefined));
      expect(told[0]?.files[0]?.tests[0]).toMatchObject({ groups: ['g'], duration: 3 });
      expect(existsSync(reporter)).toBe(false);
      reports.close();
    });

    it('are of the names asked for, each file once, and all where none is asked for', async () => {
      const reports = made();
      const { reporter = '' } = await asked(reports, 'test/a.js');
      const twice = ['test/a.js', 'test/a.js', 'test/b.js'];
      expect(await run(reporter, twice, 'grep: /^g adds$/')).toContain('ran 1');
      await expect.poll(() => told).toHaveLength(1);
      expect(found(told)).toEqual([['test/a.js', undefined, [['g adds', true, undefined]]]]);
      const elsewhere = await reports.next({ reporter: 'mocha' });
      expect(await run(elsewhere.reporter ?? '', ['test/b.js'])).toContain('ran 1');
      await expect.poll(() => told).toHaveLength(2);
      reports.close();
    });

    it('say why a file couldn’t be loaded, and nothing from a process of its own', async () => {
      const reports = made();
      const worker = await asked(reports, 'test/a.js');
      expect(await run(worker.reporter ?? '', ['test/b.js'], 'isWorker: true')).toContain('ran 1');
      await expect.poll(() => told).toHaveLength(1);
      expect(found(told)).toEqual([]);
      const { reporter = '' } = await asked(reports, 'broken.js');
      await run(reporter, ['broken.js']);
      await expect.poll(() => told).toHaveLength(2);
      expect(found(told)).toEqual([['broken.js', 'Error: No such module', []]]);
      reports.close();
    });
  });

  it('close with none asked for', () => {
    const none = made();
    expect(() => {
      none.close();
    }).not.toThrow();
  });
});
