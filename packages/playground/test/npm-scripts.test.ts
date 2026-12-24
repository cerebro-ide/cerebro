import { CommandRegistry } from '@cerebro-ide/commands';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { scriptMarks, scriptsIn, setupNpmScripts } from '../src/npm-scripts.js';
import { setupLastRun } from '../src/last-run.js';
import { shellsFor } from '../src/terminals.js';
import { closeAll, FakeHost, popupItems, project } from './fakes.js';

const PACKAGE = `{
  "name": "it",
  "config": { "scripts": { "no": "no" } },
  "files": ["scripts", { "scripts": "no" }],
  "scripts": {
    "build": "tsc -b",
    "test:unit": "vitest \\"a\\"",
    "$(rm)": "no",
    "-x": "no",
    "nested": { "no": "no" }
  }
}
`;

describe('a package.json’s scripts', () => {
  it('are its own, but those whose name isn’t plain, with their lines', () => {
    expect(scriptsIn(PACKAGE)).toEqual([
      { name: 'build', command: 'tsc -b', line: 5 },
      { name: 'test:unit', command: 'vitest "a"', line: 6 },
    ]);
  });

  it('are read as it’s edited, when it isn’t JSON', () => {
    expect(scriptsIn('{ "scripts": {\n"a": "b\\q",\n"c": \n"d": "e"')).toEqual([
      { name: 'a', command: 'b\\q', line: 1 },
      { name: 'd', command: 'e', line: 3 },
    ]);
    expect(scriptsIn('')).toEqual([]);
  });

  it('are marked in a package.json alone', () => {
    expect(scriptMarks('/r/package.json', PACKAGE)).toEqual([
      { line: 5, kind: 'run', name: 'build' },
      { line: 6, kind: 'run', name: 'test:unit' },
    ]);
    expect(scriptMarks('/r/my-package.json', PACKAGE)).toBeUndefined();
  });
});

describe('Run npm Script…', () => {
  const commands = new CommandRegistry();
  const show = vi.fn();
  const files: Record<string, string> = {
    '/r/packages/app/package.json': '{ "scripts": { "start": "node ." } }',
    '/r/package.json': PACKAGE,
  };
  const folders: Record<string, string[]> = { '/r': ['yarn.lock'], '/r/packages/app': [] };
  const host = new FakeHost({
    'git.files': () => ['gone/package.json', 'packages/app/package.json', 'package.json', 'a.ts'],
    'fs.read': ({ path }: { path: string }) => {
      const text = files[path];
      if (text === undefined) throw new Error('ENOENT');
      return { text };
    },
    'fs.list': ({ path }: { path: string }) => (folders[path] ?? []).map((name) => ({ name })),
  });
  let runScript: ReturnType<typeof setupNpmScripts>['runScript'];

  beforeAll(() => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    ({ runScript } = setupNpmScripts({ commands }, show));
    setupLastRun({ commands });
  });
  afterEach(async () => {
    await closeAll();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    show.mockClear();
  });
  const ran = () => vi.spyOn(shellsFor('/r'), 'run').mockImplementation(() => undefined);

  it('runs none again before one has run, in no worktree or in one', () => {
    expect(commands.isEnabled('run.again')).toBe(false);
    expect(commands.get('run.again')?.text?.(undefined)).toBe('Run Again');
    workspace.close('/r');
    expect(commands.isEnabled('run.again')).toBe(false);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  });

  it('lists the packages’ scripts, the project’s own first, and runs the one chosen', async () => {
    const run = ran();
    // In the desktop app, which has terminals.
    expect(commands.isEnabled('npm.runScript')).toBe(false);
    vi.stubGlobal('cerebro', {});
    commands.execute('npm.runScript');
    expect(await popupItems()).toEqual(['build', 'test:unit', 'start']);
    await userEvent.keyboard('sta{Enter}');
    await expect.poll(() => show.mock.calls).toHaveLength(1);
    // The lockfile's manager, though it's above the package's folder.
    expect(run.mock.calls).toEqual([['start', '/r/packages/app', 'yarn run start']]);
    // None chosen: nothing runs.
    commands.execute('npm.runScript');
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs with npm where there’s no lockfile, outside the worktree too', async () => {
    const run = ran();
    folders['/r'] = [];
    await runScript('/r', '/r/packages/app/package.json', 'start');
    await runScript('/r', '/elsewhere/package.json', 'go');
    expect(run.mock.calls).toEqual([
      ['start', '/r/packages/app', 'npm run start'],
      ['go', '/elsewhere', 'npm run go'],
    ]);
    expect(show).toHaveBeenCalledTimes(2);
    // The last again.
    commands.execute('run.again');
    await expect.poll(() => run.mock.calls).toHaveLength(3);
    expect(run.mock.calls[2]).toEqual(run.mock.calls[1]);
  });
});
