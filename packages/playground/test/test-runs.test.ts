import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useProjects, workspace } from '../src/environments.js';
import { setupLastRun } from '../src/last-run.js';
import { shellsFor } from '../src/terminals.js';
import {
  lastRuns,
  resultOf,
  runningTests,
  runsOf,
  setupTestResults,
  type FileFound,
} from '../src/test-results.js';
import { setupTestRuns, testsIn, type Test, type TestRuns } from '../src/test-runs.js';
import { notifications } from '../src/notifications.js';
import { FakeHost, project } from './fakes.js';

describe('a test file’s tests', () => {
  const named = (text: string) => testsIn('a.test.ts', text).map(({ name, line }) => [name, line]);

  it('are the tests and the groups, with a pattern of plain characters for each', () => {
    const text = `describe('a (group)', () => {
  it("doesn't", () => {});
  test(\`has \${n} of %i $name\`, () => {});
  suite('in\\'s', () => { it('x', { timeout: 1 }, () => {}); });
});
it('other', () => {});
`;
    const found = testsIn('a.test.ts', text);
    expect(found.map(({ from, to }) => [from, to])).toEqual([
      [0, 4],
      [1, 1],
      [2, 2],
      [3, 3],
      [3, 3],
      [5, 5],
    ]);
    expect(found.map(({ name, line, pattern }) => ({ name, line, pattern }))).toEqual([
      { name: 'a (group)', line: 0, pattern: 'a..group.' },
      { name: "doesn't", line: 1, pattern: 'a..group..*doesn.t' },
      { name: 'has ${n} of %i $name', line: 2, pattern: 'a..group..*has..*.of..*..*' },
      { name: "in\\'s", line: 3, pattern: 'a..group..*in.s' },
      { name: 'x', line: 3, pattern: 'a..group..*in.s.*x' },
      { name: 'other', line: 5, pattern: 'other' },
    ]);
  });

  it('are on the line the runner knows each by', () => {
    // As measured with Vitest: the last name's, what each and runIf returned called, and the name's
    // own after a table.
    expect(named('it(\n"long", () => {});')).toEqual([['long', 0]]);
    expect(named('test.describe\n  .only("g", () => {});')).toEqual([['g', 1]]);
    expect(named('it.each([\n1,\n])("n %i", () => {});')).toEqual([['n %i', 2]]);
    expect(named('it.runIf(true)(\n"r", () => {});')).toEqual([['r', 0]]);
    expect(named('it.each`\na\n${1}\n`(\n"n $a", () => {});')).toEqual([['n $a', 4]]);
  });

  it('are none of the other calls', () => {
    const text = `test.step('a step', () => {});
test.skip(slow, 'why');
it.todo('later');
run('it', () => {});
it('half
`;
    expect(named(text)).toEqual([]);
    expect(testsIn('test_a.py', "it('x', 1)")).toEqual([]);
  });
});

describe('running tests', () => {
  const commands = new CommandRegistry();
  const show = vi.fn();
  const begun = vi.fn();
  let files: Record<string, string> = {};
  let file: string | undefined;
  let caret = 0;
  const host = new FakeHost({
    'fs.read': ({ path }: { path: string }) => {
      if (!(path in files)) throw new Error('ENOENT');
      return { text: files[path] };
    },
    'fs.list': ({ path }: { path: string }) => {
      if (path.endsWith('/gone')) throw new Error('ENOENT');
      return Object.keys(files)
        .filter((name) => name.slice(0, name.lastIndexOf('/')) === path)
        .map((name) => ({ name: name.slice(path.length + 1) }));
    },
  });
  let runs: TestRuns;
  const TEST = "describe('g', () => {\n  it('x y', () => {});\n});\n";
  const declaring = (name: string) => `{ "devDependencies": { "${name}": "1.0.0" } }`;

  beforeAll(() => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    runs = setupTestRuns(
      { commands, menus: new MenuRegistry() },
      { activeFile: () => file, caretLine: () => caret, show, begun },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    show.mockClear();
    file = undefined;
  });
  /** What was run: the tab's title, the folder and the command. */
  const calls = (run: ReturnType<typeof ran>) => run.mock.calls.map((call) => call.slice(0, 3));
  const ran = () => vi.spyOn(shellsFor('/r'), 'run').mockImplementation(() => undefined);

  it('gives Vitest and Playwright a line, and Jest a name', async () => {
    const run = ran();
    const path = '/r/packages/a/test/x.test.ts';
    files = { [path]: TEST, '/r/packages/a/package.json': '{}' };
    // Declared above the package, which it runs in; the lockfile's package manager.
    files['/r/package.json'] = declaring('vitest');
    await runs.runTests('/r', path, 1);
    files['/r/package.json'] = declaring('jest');
    files['/r/pnpm-lock.yaml'] = '';
    await runs.runTests('/r', path, 1);
    await runs.runTests('/r', path);
    // Its settings are above: it runs there.
    files['/r/package.json'] = declaring('@playwright/test');
    files['/r/playwright.config.ts'] = '';
    await runs.runTests('/r', path, 0);
    expect(calls(run)).toEqual([
      ['x.test.ts', '/r/packages/a', 'npx vitest run test/x.test.ts:2'],
      ['x.test.ts', '/r/packages/a', 'pnpm exec jest test/x.test.ts -t "g.*x.y"'],
      ['x.test.ts', '/r/packages/a', 'pnpm exec jest test/x.test.ts'],
      ['x.test.ts', '/r', 'pnpm exec playwright test packages/a/test/x.test.ts:1'],
    ]);
    expect(show).toHaveBeenCalledTimes(4);
  });

  it('marks the tests of a file named as one, or that imports a runner', async () => {
    const marks = async (path: string, text = TEST) =>
      (await runs.testMarks('/r', path, text)).map(({ line, kind, name }) => [line, kind, name]);
    const both = [
      [0, 'run', 'g'],
      [1, 'run', 'x y'],
    ];
    files = { '/r/jest.config.js': '' };
    expect(await marks('/r/x.test.ts')).toEqual(both);
    expect(await marks('/r/x.ts')).toEqual([]);
    expect(await marks('/r/test_x.py')).toEqual([]);
    // Nothing says what runs it, but what it imports.
    files = {};
    expect(await marks('/r/x.test.ts')).toEqual([]);
    expect(await marks('/r/x.ts', `import { it } from 'vitest'; ${TEST}`)).toEqual(both);
    // A path the shell would read as more, a file outside the worktree, a folder gone.
    expect(await marks('/r/a b.test.ts', `import 'x' from "@jest/globals"; ${TEST}`)).toEqual([]);
    expect(await marks('/elsewhere/x.test.ts')).toEqual([]);
    expect(await marks('/r/gone/x.test.ts')).toEqual([]);
    expect(await runs.testMarks('/none', '/none/x.test.ts', TEST)).toEqual([]);
  });

  it('has a report written, and marks what the last run of each test found', async () => {
    const run = ran();
    const path = '/r/s/m.test.ts';
    const text = `describe('g', () => {
  it('adds', () => {});
  it('adds two', () => {});
  it.each([1, 2])('is %i', () => {});
});
it('later', () => {});
`;
    files = { [path]: text, '/r/package.json': declaring('vitest') };
    let count = 0;
    host.answers['tests.report'] = ({ reporter }: { reporter?: string }) => {
      const run = `/t/${String(++count)}`;
      return { report: `${run}.json`, ...(reporter ? { reporter: `${run}.cjs` } : {}) };
    };
    const listeners: ((method: string, params: unknown) => void)[] = [];
    const ended = vi.fn();
    setupTestResults((listener) => listeners.push(listener), ended);
    const reported = (report: string, name: string, tests: object[]) => {
      for (const listener of listeners) {
        listener('lsp.changed', { worktree: '/r' });
        listener('tests.reported', { report, files: [{ path: name, tests }] });
      }
    };
    const marks = async () =>
      (await runs.testMarks('/r', path, text)).map(({ name, result }) => [
        name,
        result && (result.passed || (result.message ?? 'failed')),
      ]);
    await runs.runTests('/r', path);
    expect(run.mock.calls[0]?.[2]).toBe(
      'npx vitest run s/m.test.ts --reporter=default --reporter=json "--reporter=/t/1.cjs" "--outputFile.json=/t/1.json"',
    );
    const before = runsOf(path);
    reported('/t/1.json', path, [
      { name: 'g adds', passed: true },
      { name: 'g adds two', passed: false, failure: 'no\n    at m.test.ts:3:1' },
      { name: 'g is 1', passed: true },
      { name: 'g is 2', passed: false },
      { name: 'later' },
    ]);
    expect(runsOf(path)).toBe(before + 1);
    expect(ended.mock.calls).toEqual([['/r']]);
    expect(await marks()).toEqual([
      ['g', 'no'],
      ['adds', true],
      ['adds two', 'no'],
      ['is %i', 'failed'],
      ['later', undefined],
    ]);
    // Those that failed alone, by their names: what each filled in is of one test.
    await lastRuns.get('/r')?.only([{ path, names: ['g adds two', 'g is 1', 'g is 2'] }]);
    expect(run.mock.calls.at(-1)?.[2]).toMatch(
      /^npx vitest run s\/m\.test\.ts:3 s\/m\.test\.ts:4 --/,
    );
    await lastRuns.get('/r')?.again();
    expect(run.mock.calls.at(-1)?.[2]).toMatch(/^npx vitest run s\/m\.test\.ts --/);
    count = 1;
    // `later` was skipped by itself: it's not waited for.
    // One run again: the others are as they were. By its name, where a link's followed.
    await runs.runTests('/r', path, 2);
    reported('/t/2.json', 'C:\\private\\r\\s\\m.test.ts', [
      { name: 'g adds' },
      { name: 'g adds two', passed: true },
      { name: 'g is 1' },
      { name: 'later' },
    ]);
    // The last run has what was asked for alone, in the file as the editor has it.
    const shown = (files: readonly FileFound[] = []) =>
      files.map((each) => [each.path, each.tests.map(({ name }) => name)]);
    expect(shown(lastRuns.get('/r')?.files)).toEqual([[path, ['g adds two']]]);
    const now = [
      ['g', true],
      ['adds', true],
      ['adds two', true],
      ['is %i', true],
      ['later', undefined],
    ];
    expect(await marks()).toEqual(now);
    // A test found since, not run with the one asked for: its group isn't known to pass, though it's
    // still known to fail.
    const added = async (passed: boolean) => {
      await runs.runTests('/r', path, 1);
      reported(`/t/${String(count)}.json`, path, [
        { name: 'g adds', passed },
        { name: 'g adds two' },
        { name: 'g is 1' },
        { name: 'g is 9' },
      ]);
      return (await marks()).map(([, result]) => result);
    };
    expect(await added(true)).toEqual([undefined, true, true, undefined, undefined]);
    expect(await added(false)).toEqual(['failed', 'failed', true, undefined, undefined]);
    await runs.runTests('/r', path);
    reported(`/t/${String(count)}.json`, path, [
      { name: 'g adds', passed: true },
      { name: 'g adds two', passed: true },
      { name: 'g is 1', passed: true },
      { name: 'later' },
    ]);
    expect(await marks()).toEqual(now);
    // Another window's run, one already told of, and one of other files say nothing here.
    await runs.runTests('/r', path);
    reported('/t/99.json', path, [{ name: 'later', passed: true }]);
    reported('/t/2.json', path, [{ name: 'later', passed: true }]);
    reported(`/t/${String(count)}.json`, '/r/s/other.test.ts', [{ name: 'later', passed: true }]);
    expect(await marks()).toEqual(now);
    // Too many for a line of a shell: the file.
    files[path] = Array.from({ length: 21 }, (_, n) => `it('t${String(n)}', () => {});\n`).join('');
    const every = Array.from({ length: 21 }, (_, n) => `t${String(n)}`);
    await lastRuns.get('/r')?.only([{ path, names: every }]);
    expect(run.mock.calls.at(-1)?.[2]).toMatch(/^npx vitest run s\/m\.test\.ts --/);
    count = 6;
    // Jest's report is the same; Playwright is given what writes it.
    files['/r/package.json'] = declaring('jest');
    await runs.runTests('/r', path);
    files['/r/package.json'] = declaring('@playwright/test');
    await runs.runTests('/r', path);
    expect(run.mock.calls.slice(-2).map(([, , command]) => command)).toEqual([
      'npx jest s/m.test.ts --json "--outputFile=/t/7.json"',
      'npx playwright test s/m.test.ts "--reporter=list,/t/8.cjs"',
    ]);
    // Run in two projects, a test failed if it did in either.
    for (const passes of [
      [true, false, undefined],
      [false, true],
    ]) {
      count = 7;
      await runs.runTests('/r', path);
      reported('/t/8.json', path, [
        ...passes.map((passed) => ({ name: 't0', ...(passed === undefined ? {} : { passed }) })),
        { name: 't1', passed: true },
      ]);
      const [first] = testsIn(path, "it('t0', () => {});");
      expect(resultOf(path, first as Test)).toEqual({ passed: false });
    }
    files['/r/package.json'] = declaring('jest');
    await runs.runTests('/r', path);
    // Jest takes one pattern, of them all.
    reported(`/t/${String(count)}.json`, path, [{ name: 't0', passed: false }]);
    await lastRuns.get('/r')?.only([{ path, names: ['t0', 't1'] }]);
    expect(run.mock.calls.at(-1)?.[2]).toMatch(/^npx jest s\/m\.test\.ts -t "t0\|t1" --json /);
    // One gone since is still asked of its runner, which says so.
    files = { '/r/package.json': declaring('jest') };
    await lastRuns.get('/r')?.only([{ path, names: ['t0'] }]);
    expect(run.mock.calls.at(-1)?.[2]).toMatch(/^npx jest s\/m\.test\.ts --json /);
    // Files whose paths a shell may read otherwise, or outside where it runs: all of it again.
    for (const other of ['/r/s/[id].test.ts', '/elsewhere/x.test.ts']) {
      await lastRuns.get('/r')?.only([{ path: other, names: ['t0'] }]);
      expect(run.mock.calls.at(-1)?.[2]).toMatch(/^npx jest s\/m\.test\.ts -/);
    }
    delete host.answers['tests.report'];
  });

  it('gives Node a name, and its reporter; and tsx, where the project has it', async () => {
    const run = ran();
    const listeners: ((method: string, params: unknown) => void)[] = [];
    setupTestResults(
      (listener) => listeners.push(listener),
      () => undefined,
    );
    const path = '/r/n.test.ts';
    const text = `import { it } from 'node:test';\n${TEST}it('b', () => {});\n`;
    files = { [path]: text, '/r/package.json': declaring('vitest') };
    const last = () => run.mock.calls.at(-1)?.[2];
    // Without a report too; it's what the file imports, whatever else is there.
    await runs.runTests('/r', path);
    expect(last()).toBe('node --test n.test.ts');
    const asked = vi.fn(({ coverage }: { coverage: boolean }) => ({
      report: '/t/n.json',
      reporter: 'file:///t/n.cjs',
      ...(coverage ? { coverage: '/t/n' } : {}),
    }));
    host.answers['tests.report'] = asked;
    const reporter =
      '--test-reporter=spec --test-reporter-destination=stdout "--test-reporter=file:///t/n.cjs" --test-reporter-destination=stdout';
    await runs.runTests('/r', path);
    const tell = (...tests: object[]) => {
      for (const listener of listeners) {
        listener('tests.reported', { report: '/t/n.json', files: [{ path, tests }] });
      }
    };
    tell({ name: 'g x y', passed: true }, { name: 'b', passed: true });
    files['/r/package.json'] = declaring('tsx');
    await runs.runTests('/r', path, 2, true);
    expect(last()).toBe(
      `node --import tsx --test --test-name-pattern "^(g.*x.y)$" ${reporter} --experimental-test-coverage n.test.ts`,
    );
    expect(asked.mock.lastCall).toEqual([{ coverage: true, reporter: 'node' }]);
    // It says nothing of the others: they're as they were.
    tell({ name: 'g x y', passed: false });
    const marks = await runs.testMarks('/r', path, text);
    expect(marks.map(({ name, result }) => [name, result?.passed])).toEqual([
      ['g', false],
      ['x y', false],
      ['b', true],
    ]);
    // A file that imports none, by the package's script; its `require`, too.
    files = { '/r/c.test.js': TEST, '/r/package.json': '{ "scripts": { "test": "node --test" } }' };
    await runs.runTests('/r', '/r/c.test.js');
    expect(last()).toBe(`node --test ${reporter} c.test.js`);
    files = { '/r/c.js': `const { it } = require('node:test');\n${TEST}` };
    expect(await runs.testMarks('/r', '/r/c.js', files['/r/c.js'] as string)).toHaveLength(2);
    delete host.answers['tests.report'];
  });

  it('gives Mocha names, a group’s with its tests, and what listens beside its reporter', async () => {
    const run = ran();
    const last = () => run.mock.calls.at(-1)?.[2];
    const path = '/r/test/m.js';
    files = { [path]: TEST, '/r/package.json': declaring('mocha') };
    await runs.runTests('/r', path);
    expect(last()).toBe('npx mocha test/m.js');
    await runs.runTests('/r', path, 0);
    expect(last()).toBe('npx mocha test/m.js -g "^(g .*)$"');
    const asked = vi.fn(() => ({ report: '/t/m.json', reporter: '/t/m.cjs' }));
    host.answers['tests.report'] = asked;
    files['/r/package.json'] = '{ "devDependencies": { "mocha": "1", "tsx": "1" } }';
    await runs.runTests('/r', path, 1);
    expect(last()).toBe('npx mocha test/m.js -g "^(g.*x.y)$" --require tsx --require "/t/m.cjs"');
    // Its settings name files too: the listener leaves out those not asked for.
    expect(asked.mock.lastCall).toEqual([{ coverage: false, reporter: 'mocha', only: [path] }]);
    // They say how TypeScript is loaded.
    files['/r/.mocharc.yml'] = '';
    await runs.runTests('/r', path);
    expect(last()).toBe('npx mocha test/m.js --require "/t/m.cjs"');
    delete host.answers['tests.report'];
  });

  it('marks a file of any name in a folder of tests, where Mocha runs them', async () => {
    const marks = async (path: string, text = TEST) =>
      (await runs.testMarks('/r', path, text)).length;
    files = { '/r/test/m.js': TEST, '/r/package.json': declaring('mocha') };
    expect(await marks('/r/test/m.js')).toBe(2);
    expect(await marks('/r/lib/m.js')).toBe(0);
    expect(await marks('/r/lib/m.js', `const { it } = require('mocha');\n${TEST}`)).toBe(2);
    files['/r/package.json'] = declaring('jest');
    expect(await marks('/r/test/m.js')).toBe(0);
  });

  it('runs the test at the caret, the innermost, or the file outside them all', async () => {
    const run = ran();
    vi.stubGlobal('cerebro', {});
    expect(commands.isEnabled('test.runAtCaret')).toBe(false);
    file = '/r/c.test.ts';
    files = { [file]: TEST, '/r/package.json': declaring('vitest') };
    for (const [line, at] of [
      [1, ':2'],
      [2, ':1'],
      [3, ''],
    ] as const) {
      run.mockClear();
      caret = line;
      commands.execute('test.runAtCaret');
      await expect.poll(() => run.mock.calls.at(-1)?.[2]).toBe(`npx vitest run c.test.ts${at}`);
    }
    // One that can't be read runs nothing.
    run.mockClear();
    files = {};
    file = '/r/d.test.ts';
    const said = vi.spyOn(notifications, 'notify');
    commands.execute('test.runAtCaret');
    await expect.poll(() => said.mock.calls).toHaveLength(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the last again: a test by its name, wherever it is by then, or the file', async () => {
    const run = ran();
    setupLastRun({ commands });
    const path = '/r/again.test.ts';
    files = { [path]: TEST, '/r/package.json': declaring('vitest') };
    const again = async () => {
      const text = commands.get('run.again')?.text?.(undefined);
      run.mockClear();
      commands.execute('run.again');
      await expect.poll(() => run.mock.calls).toHaveLength(1);
      return [text, run.mock.calls[0]?.[2]];
    };
    await runs.runTests('/r', path, 1);
    expect(await again()).toEqual(["Run 'x y' Again", 'npx vitest run again.test.ts:2']);
    files[path] = `\n\n${TEST}`;
    expect(await again()).toEqual(["Run 'x y' Again", 'npx vitest run again.test.ts:4']);
    files[path] = "it('z', () => {});\n";
    expect(await again()).toEqual(["Run 'x y' Again", 'npx vitest run again.test.ts']);
    expect(await again()).toEqual(["Run 'again.test.ts' Again", 'npx vitest run again.test.ts']);
  });

  it('runs the tests of the package files are in, and gives what they found', async () => {
    const run = ran();
    files = {
      '/r/package.json': declaring('jest'),
      '/r/p/a/package.json': declaring('vitest'),
      '/r/p/a/src/x.ts': '',
      '/r/p/b/y.ts': '',
    };
    const folders = ['/r/p/a/src', '/r/p/a', '/r/p', '/r'];
    const list = host.answers['fs.list'] as (params: { path: string }) => unknown;
    host.answers['fs.list'] = (params: { path: string }) => {
      if (!folders.includes(params.path)) throw new Error('ENOENT');
      return list(params);
    };
    host.answers['tests.report'] = () => ({ report: '/t/p.json' });
    let tell: (method: string, params: unknown) => void = () => undefined;
    setupTestResults((listener) => (tell = listener), vi.fn());
    const found = async (paths: string[]) => {
      run.mockClear();
      const ended = runs.runPackage('/r', paths);
      await expect.poll(() => run.mock.calls).toHaveLength(1);
      tell('tests.reported', { report: '/t/p.json', files: [{ path: '/r/t.ts', tests: [] }] });
      expect(await ended).toMatchObject({ files: [{ path: '/r/t.ts' }] });
      return run.mock.calls[0]?.slice(0, 2);
    };
    try {
      expect(await found(['/r/p/a/src/x.ts'])).toEqual(['Tests in a', '/r/p/a']);
      // Its folder deleted with it.
      expect(await found(['/r/p/a/old/z.ts'])).toEqual(['Tests in a', '/r/p/a']);
      expect(await found(['/r/p/a/src/x.ts', '/r/p/b/y.ts'])).toEqual(['Tests in r', '/r']);
      expect(await found(['/r/x.ts'])).toEqual(['Tests in r', '/r']);
      // Without a report, nothing's known of them.
      delete host.answers['tests.report'];
      expect(await runs.runPackage('/r', ['/r/x.ts'])).toBeUndefined();
      // Nothing to run them, or to read: not said, as a project may have none.
      const said = notifications.all.length;
      files = { '/r/x.ts': '' };
      expect(await runs.runPackage('/r', ['/r/x.ts'])).toBeUndefined();
      folders.length = 0;
      expect(await runs.runPackage('/r', ['/r/x.ts'])).toBeUndefined();
      expect(notifications.all.length).toBe(said);
    } finally {
      host.answers['fs.list'] = list;
      delete host.answers['tests.report'];
    }
  });

  it('is under way until its report is written, or it’s stopped', async () => {
    const stop = vi.fn();
    const run = ran().mockImplementation(() => stop);
    begun.mockClear();
    files = { '/r/package.json': declaring('vitest'), '/r/a.test.ts': TEST, '/r/x.ts': '' };
    let count = 0;
    host.answers['tests.report'] = () => ({ report: `/t/w${String(++count)}.json` });
    let tell: (method: string, params: unknown) => void = () => undefined;
    setupTestResults((listener) => (tell = listener), vi.fn());
    const report = (n: number) => {
      tell('tests.reported', { report: `/t/w${String(n)}.json`, files: [] });
    };
    const now = () => runningTests.get('/r')?.title;
    try {
      await runs.runTests('/r', '/r/a.test.ts');
      expect(now()).toBe('a.test.ts');
      expect(begun.mock.calls).toEqual([['/r']]);
      report(1);
      expect(now()).toBeUndefined();
      const ended = runs.runPackage('/r', ['/r/x.ts']);
      await expect.poll(now).toBe('Tests in r');
      runningTests.get('/r')?.stop();
      expect(stop).toHaveBeenCalledOnce();
      // Another begun meanwhile isn't it.
      await runs.runTests('/r', '/r/a.test.ts');
      run.mock.calls[1]?.[3]?.();
      expect(await ended).toBe('stopped');
      expect(now()).toBe('a.test.ts');
      run.mock.calls[2]?.[3]?.();
      expect(now()).toBeUndefined();
      // What a stopped one writes is kept all the same; Ctrl+C after it says nothing.
      lastRuns.clear();
      report(3);
      expect(lastRuns.get('/r')).toBeDefined();
      run.mock.calls[2]?.[3]?.();
    } finally {
      delete host.answers['tests.report'];
    }
  });

  it('runs the active file by its command, and says when nothing is known to run it', async () => {
    const run = ran();
    vi.stubGlobal('cerebro', {});
    expect(commands.isEnabled('test.runFile')).toBe(false);
    file = '/r/y.ts';
    expect(commands.isEnabled('test.runFile')).toBe(false);
    file = '/r/y.test.ts';
    files = { [file]: TEST, '/r/vite.config.ts': '' };
    commands.execute('test.runFile');
    await expect.poll(() => calls(run)).toEqual([['y.test.ts', '/r', 'npx vitest run y.test.ts']]);
    commands.execute('test.coverFile');
    // Nowhere to write it: they run all the same.
    await expect.poll(() => run.mock.calls).toHaveLength(2);
    run.mock.calls.pop();
    files = { [file]: TEST };
    await runs.runTests('/r', file);
    // Nor for a file that can't be read.
    files = {};
    await runs.runTests('/r', '/r/z.test.ts');
    expect([0, 1].map((n) => notifications.all.get(n)?.title)).toEqual([
      'No Test Runner Found',
      'No Test Runner Found',
    ]);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
