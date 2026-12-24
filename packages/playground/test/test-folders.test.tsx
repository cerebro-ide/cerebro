// A folder's tests, and a file's, run from the Project view.

import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { setupLastRun } from '../src/last-run.js';
import { notifications } from '../src/notifications.js';
import { ProjectTree } from '../src/project.js';
import { shellsFor } from '../src/terminals.js';
import { lastRuns, resultOf, setupTestResults } from '../src/test-results.js';
import { setupTestRuns } from '../src/test-runs.js';
import { FakeHost, project } from './fakes.js';

const directory = (path: string) => ({ path, name: path.split('/').at(-1), kind: 'directory' });
const file = (path: string) => ({ ...directory(path), kind: 'file' });
const TEST = "it('fails', () => {});\nit('adds', () => {});\n";
const SCRATCHES = '/data/scratches';
let runner = 'vitest';
const host = new FakeHost({
  'fs.list': ({ path }: { path: string }) =>
    path === '/r'
      ? [
          directory('/r/src'),
          directory('/r/[id]'),
          file('/r/a.test.ts'),
          file('/r/a.ts'),
          file('/r/package.json'),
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
  'tests.report': () => '/t/1.json',
});
const commands = new CommandRegistry();
const RUN = 'test.runSelected';
let tell: (method: string, params: unknown) => void;
let dispose: () => void;
const run = vi.fn<(title: string, folder: string, command: string) => void>();
const row = (path: string) => document.querySelector(`[data-key="${path}"]`) as HTMLElement;
const ran = async () => {
  await expect.poll(() => run.mock.calls).toHaveLength(1);
  return run.mock.calls[0];
};
const REPORT = '--reporter=default --reporter=json "--outputFile.json=/t/1.json"';

beforeAll(async () => {
  vi.stubGlobal('cerebro', {});
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  vi.spyOn(shellsFor('/r'), 'run').mockImplementation(run);
  setupTestRuns(
    { commands, menus: new MenuRegistry() },
    { activeFile: () => undefined, caretLine: () => 0, show: () => undefined },
  );
  setupLastRun({ commands });
  setupTestResults(
    (listener) => (tell = listener),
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
    await expect.poll(said).toBe('Neither Vitest, Playwright nor Jest was found for this folder.');
    await userEvent.click(row('/r/src'));
    for (const none of ['mocha', 'gone']) {
      const before = notifications.all.length;
      runner = none;
      commands.execute(RUN);
      await expect.poll(() => notifications.all.length).toBe(before + 1);
    }
    expect(run).not.toHaveBeenCalled();
  });
});
