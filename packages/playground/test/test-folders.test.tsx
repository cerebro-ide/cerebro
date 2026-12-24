// A folder's tests, and a file's, run from the Project view.

import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { setupLastRun } from '../src/last-run.js';
import { notifications } from '../src/notifications.js';
import { ProjectTree } from '../src/project.js';
import { shellsFor, type Shells } from '../src/terminals.js';
import { lastRuns, resultOf, setupTestResults } from '../src/test-results.js';
import { coverageOf, setupTestCoverage } from '../src/test-coverage.js';
import { setupTestRuns } from '../src/test-runs.js';
import { FakeHost, project } from './fakes.js';

const directory = (path: string) => ({ path, name: path.split('/').at(-1), kind: 'directory' });
const file = (path: string) => ({ ...directory(path), kind: 'file' });
const TEST = "it('fails', () => {});\nit('adds', () => {});\n";
const SCRATCHES = '/data/scratches';
let runner = 'vitest';
let settings: string | undefined;
const host = new FakeHost({
  'fs.list': ({ path }: { path: string }) =>
    path === '/r'
      ? [
          directory('/r/src'),
          directory('/r/[id]'),
          directory('/r/test'),
          file('/r/a.test.ts'),
          file('/r/a.ts'),
          file('/r/package.json'),
          ...(settings ? [file(settings)] : []),
        ]
      : path === SCRATCHES
        ? [file(`${SCRATCHES}/s.test.ts`)]
        : [],
  'fs.read': ({ path }: { path: string }) => {
    if (runner === 'gone') throw new Error('ENOENT');
    return {
      text: path.endsWith('.json') ? `{ "devDependencies": { "${runner}": "1.0.0" } }` : TEST,
    };
  },
  'scratches.folder': () => SCRATCHES,
  'tests.report': ({ coverage, reporter }: { coverage: boolean; reporter?: string }) => ({
    report: '/t/1.json',
    ...(reporter ? { reporter: '/t/1.cjs' } : {}),
    ...(coverage ? { coverage: '/t/1' } : {}),
  }),
});
const commands = new CommandRegistry();
const RUN = 'test.runSelected';
let tell: (method: string, params: unknown) => void;
let dispose: () => void;
const run = vi.fn<Shells['run']>();
const row = (path: string) => document.querySelector(`[data-key="${path}"]`) as HTMLElement;
const ran = async () => {
  await expect.poll(() => run.mock.calls).toHaveLength(1);
  return run.mock.calls[0]?.slice(0, 3);
};
const REPORT =
  '--reporter=default --reporter=json "--reporter=/t/1.cjs" "--outputFile.json=/t/1.json"';

beforeAll(async () => {
  vi.stubGlobal('cerebro', {});
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  vi.spyOn(shellsFor('/r'), 'run').mockImplementation(run);
  setupTestRuns(
    { commands, menus: new MenuRegistry() },
    {
      activeFile: () => undefined,
      caretLine: () => 0,
      show: () => undefined,
      begun: () => undefined,
    },
  );
  setupLastRun({ commands });
  let covered: typeof tell;
  setupTestCoverage(commands, (listener) => (covered = listener));
  setupTestResults(
    (listener) =>
      (tell = (method, params) => {
        listener(method, params);
        covered(method, params);
      }),
    () => undefined,
  );
  const handle = render(
    () => (
      <ProjectTree
        samples={[]}
        open={() => undefined}
        preview={() => undefined}
        menu={() => undefined}
      />
    ),
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
  await vi.waitUntil(() => row('/r/src'));
});
afterEach(() => {
  run.mockClear();
});
afterAll(() => {
  dispose();
  vi.unstubAllGlobals();
});

describe('tests run from the Project view', () => {
  it('are a folder’s, with what each file’s found, and those that failed run again', async () => {
    await userEvent.click(row('/r/src'));
    expect(commands.get(RUN)?.text?.(undefined)).toBe('Run Tests');
    commands.execute(RUN);
    expect(await ran()).toEqual(['Tests in src', '/r', `npx vitest run src/ ${REPORT}`]);
    const failing = (path: string) => ({
      path,
      tests: [
        { name: 'fails', groups: [], title: 'fails', passed: false },
        { name: 'adds', groups: [], title: 'adds', passed: true },
      ],
    });
    tell('tests.reported', {
      report: '/t/1.json',
      files: [failing('/r/src/a.test.ts'), failing('/r/src/deep/b.test.ts')],
    });
    const fails = { pattern: 'fails', group: false };
    expect(resultOf('/r/src/deep/b.test.ts', fails)).toEqual({ passed: false });
    run.mockClear();
    const names = ['fails'];
    await lastRuns.get('/r')?.only([
      { path: '/r/src/a.test.ts', names },
      { path: '/r/src/deep/b.test.ts', names },
    ]);
    expect(await ran()).toEqual([
      '2 test files',
      '/r',
      `npx vitest run src/a.test.ts:1 src/deep/b.test.ts:1 ${REPORT}`,
    ]);
    run.mockClear();
    runner = 'jest';
    await lastRuns.get('/r')?.again();
    expect((await ran())?.[2]).toBe(`npx jest src/ --json "--outputFile=/t/1.json"`);
    run.mockClear();
    runner = 'vitest';
    commands.execute('run.again');
    await ran();
  });

  it('are the whole worktree’s from its folder, and a test file’s', async () => {
    await userEvent.click(row('/r'));
    commands.execute(RUN);
    expect(await ran()).toEqual(['Tests in r', '/r', `npx vitest run ${REPORT}`]);
    run.mockClear();
    await userEvent.click(row('/r/a.test.ts'));
    expect(commands.get(RUN)?.text?.(undefined)).toBe("Run 'a.test.ts'");
    commands.execute(RUN);
    expect(await ran()).toEqual(['a.test.ts', '/r', `npx vitest run a.test.ts ${REPORT}`]);
  });

  it('are run with coverage, each file’s and folder’s share shown until it’s hidden', async () => {
    const COVER = 'test.coverSelected';
    const COVERAGE =
      '--coverage.enabled --coverage.reporter=json --coverage.reportOnFailure "--coverage.reportsDirectory=/t/1"';
    const HIDE = 'tests.hideCoverage';
    const share = (path: string) =>
      row(path).querySelector('.playground-project__location:last-child')?.textContent;
    expect(commands.isEnabled(HIDE)).toBe(false);
    await userEvent.click(row('/r/a.test.ts'));
    expect(commands.get(COVER)?.text?.(undefined)).toBe("Run 'a.test.ts' with Coverage");
    commands.execute(COVER);
    expect((await ran())?.[2]).toBe(`npx vitest run a.test.ts ${REPORT} ${COVERAGE}`);
    const lines = { text: '', covered: [0], partial: [1], missed: [2] };
    const files = [
      { path: '/r/a.ts', ...lines },
      { path: 'C:\\r\\b.ts', ...lines, missed: [] },
      { path: '/r/src/b.ts', ...lines, covered: [0, 3, 4], missed: [] },
      { path: '/r/src/types.ts', text: '', covered: [], partial: [], missed: [] },
    ];
    const heard: unknown[] = [];
    const diff = new BroadcastChannel('cerebro.coverage');
    diff.onmessage = ({ data }: MessageEvent<unknown>) => heard.push(data);
    // Another window's says nothing here.
    tell('tests.covered', { report: '/t/9.json', files });
    expect(commands.isEnabled(HIDE)).toBe(false);
    tell('tests.covered', { report: '/t/1.json', files });
    await expect.poll(() => share('/r/a.ts')).toBe('66% lines covered');
    expect(share('/r/src')).toBe('100% lines covered');
    expect(share('/r')).toBe('85% lines covered');
    expect(share('/r/package.json')).toBeUndefined();
    expect(coverageOf('/r', '/r/a.ts')).toEqual(lines);
    // A diff's window asks for a file's.
    const changed = { kind: 'changed', worktree: '/r' };
    await expect.poll(() => heard).toEqual([changed]);
    const told = { kind: 'told', path: '/r/a.ts', lines };
    diff.postMessage(told);
    for (const path of ['/r/none.ts', '/r/a.ts']) {
      diff.postMessage({ kind: 'ask', worktree: '/r', path });
    }
    diff.postMessage({ kind: 'ask', worktree: '/other', path: '/r/a.ts' });
    await expect.poll(() => heard).toEqual([changed, told]);
    commands.execute(HIDE);
    await expect.poll(() => share('/r/a.ts')).toBeUndefined();
    expect(coverageOf('/r', '/r/a.ts')).toBeUndefined();
    await expect.poll(() => heard).toEqual([changed, told, changed]);
    diff.close();
    // Again as it was, or without; a folder's, by Jest.
    tell('tests.reported', { report: '/t/1.json', files: [] });
    for (const [again, given] of [
      [undefined, `${REPORT} ${COVERAGE}`],
      [false, REPORT],
    ] as const) {
      run.mockClear();
      await lastRuns.get('/r')?.again(again);
      expect((await ran())?.[2]).toBe(`npx vitest run a.test.ts ${given}`);
    }
    run.mockClear();
    await userEvent.click(row('/r/src'));
    expect(commands.get(COVER)?.text?.(undefined)).toBe('Run Tests with Coverage');
    runner = 'jest';
    commands.execute(COVER);
    expect((await ran())?.[2]).toBe(
      'npx jest src/ --json "--outputFile=/t/1.json" --coverage --coverageReporters=json "--coverageDirectory=/t/1"',
    );
    // Node's, by a pattern of its files' names.
    run.mockClear();
    runner = 'tsx --test';
    commands.execute(RUN);
    expect((await ran())?.[2]).toMatch(
      /^node --test --test-reporter=.* "src\/\*\*\/\*\.\{test,spec\}\.\{js,mjs,cjs,ts,mts,cts\}"$/,
    );
    // Mocha's, by their names, or all in a folder of tests; those its settings name, where it has some.
    runner = 'mocha';
    for (const [path, has, given] of [
      ['/r/src', undefined, '"src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}" '],
      ['/r/test', undefined, 'test/ --recursive '],
      ['/r/test', '/r/.mocharc.yml', ''],
    ] as const) {
      run.mockClear();
      settings = has;
      await userEvent.click(row(path));
      commands.execute(RUN);
      expect((await ran())?.[2]).toBe(`npx mocha ${given}--require "/t/1.cjs"`);
    }
    settings = undefined;
    // Playwright and Mocha measure none.
    run.mockClear();
    for (const [name, said] of [
      ['@playwright/test', 'Playwright'],
      ['mocha', 'Mocha'],
    ] as const) {
      runner = name;
      commands.execute(COVER);
      await expect.poll(() => notifications.all.get(0)?.title).toBe(`No Coverage from ${said}`);
    }
    expect(run).not.toHaveBeenCalled();
    runner = 'vitest';
  });

  it('are none of another file’s, of several, or where nothing runs them', async () => {
    await userEvent.click(row('/r/a.ts'));
    expect(commands.get(RUN)?.visible?.(undefined)).toBe(false);
    expect(commands.isEnabled(RUN)).toBe(false);
    await userEvent.click(row('/r/src'));
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(commands.isEnabled(RUN)).toBe(false);
    // Nor a scratch's, which is in no package.
    await userEvent.dblClick(row('scratches-and-consoles'));
    await userEvent.dblClick(await vi.waitUntil(() => row(SCRATCHES)));
    await userEvent.click(await vi.waitUntil(() => row(`${SCRATCHES}/s.test.ts`)));
    expect(commands.isEnabled(RUN)).toBe(false);
    // A name a shell may read otherwise, and no runner.
    await userEvent.click(row('/r/[id]'));
    commands.execute(RUN);
    const said = () => notifications.all.get(0)?.content;
    await expect
      .poll(said)
      .toBe(
        'None of Vitest, Playwright, Jest, Mocha and Node’s own runner was found for this folder.',
      );
    await userEvent.click(row('/r/src'));
    for (const none of ['ava', 'gone']) {
      const before = notifications.all.length;
      runner = none;
      commands.execute(RUN);
      await expect.poll(() => notifications.all.length).toBe(before + 1);
    }
    expect(run).not.toHaveBeenCalled();
  });
});
