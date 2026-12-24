import { CommandRegistry } from '@cerebro-ide/commands';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { scriptMarks, scriptsIn, setupNpmInstall, setupNpmScripts } from '../src/npm-scripts.js';
import { notifications } from '../src/notifications.js';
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

describe('installing packages', () => {
  const commands = new CommandRegistry();
  const show = vi.fn();
  const texts: Record<string, string> = {};
  const there = new Set<string>();
  const host = new FakeHost({
    'fs.read': ({ path }: { path: string }) => {
      const text = texts[path];
      if (text === undefined) throw new Error('ENOENT');
      return { text };
    },
    'fs.list': () => [{ name: 'pnpm-lock.yaml' }],
    'fs.exists': ({ path }: { path: string }) => {
      if (path.startsWith('/w/gone')) throw new Error('The host has gone');
      return there.has(path);
    },
  });
  const needs = '{ "devDependencies": { "vitest": "5.0.5" } }';
  const open = (id: string) => workspace.openOrActivate({ id, name: id.slice(3), branch: 'main' });
  const offers = () =>
    notifications.all
      .toArray()
      .filter(({ kind }) => kind === 'packages')
      .map(({ content }) => content);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is offered once in a worktree that has none, and run in its Terminal', async () => {
    const ids = ['/w/new', '/w/none', '/w/empty', '/w/broken', '/w/has', '/w/pnp', '/w/gone'];
    useProjects(ids.map((id) => project(id, host)));
    for (const id of ids) texts[`${id}/package.json`] = needs;
    delete texts['/w/none/package.json'];
    texts['/w/empty/package.json'] = '{ "dependencies": {}, "scripts": { "a": "b" } }';
    texts['/w/broken/package.json'] = '{ "dependencies": ';
    there.add('/w/has/node_modules').add('/w/pnp/.pnp.cjs');
    const run = vi.spyOn(shellsFor('/w/new'), 'run').mockImplementation(() => undefined);
    open('/w/new');
    const offering = setupNpmInstall({ commands }, show);
    // In a browser, which has no terminals, there's nothing to install it with.
    expect(commands.isEnabled('npm.install')).toBe(false);
    expect(host.asked).toEqual([]);
    vi.stubGlobal('cerebro', {});
    for (const id of ids) open(id);
    open('/w/new');
    await expect.poll(offers).toEqual(['new has a package.json, and no node_modules.']);
    // All of them were looked at.
    expect(host.params('fs.read')).toHaveLength(ids.length);
    const [offered] = notifications.all.toArray().filter(({ kind }) => kind === 'packages');
    const [install] = offered?.actions ?? [];
    expect(install?.label).toBe("Run 'pnpm install'");
    install?.run();
    expect(offers()).toEqual([]);
    await expect.poll(() => show.mock.calls).toHaveLength(1);
    expect(run.mock.calls).toEqual([['pnpm install', '/w/new', 'pnpm install']]);
    // By hand, whatever's there.
    commands.execute('npm.install');
    await expect.poll(() => run.mock.calls).toHaveLength(2);
    offering.dispose();
  });

  it('isn’t offered where a folder above has them, as Node finds them there', async () => {
    texts['/w/repo/.claude/worktrees/one/package.json'] = needs;
    there.add('/w/repo/node_modules');
    vi.stubGlobal('cerebro', {});
    useProjects([project('/w/repo/.claude/worktrees/one', host)]);
    open('/w/repo/.claude/worktrees/one');
    const offering = setupNpmInstall({ commands: new CommandRegistry() }, show);
    await expect
      .poll(() => host.params('fs.exists'))
      .toContainEqual({ path: '/w/repo/node_modules' });
    // What would offer it has been asked for, and told, by then.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(offers()).toEqual([]);
    offering.dispose();
  });
});
