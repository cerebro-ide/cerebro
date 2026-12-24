import { CommandRegistry } from '@cerebro-ide/commands';
import type { Disposable } from '@cerebro-ide/reactive';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { active, useProjects, workspace } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { setupNpmInstall } from '../src/npm-install.js';
import { setupServerChanges } from '../src/server-changes.js';
import { shellsFor } from '../src/terminals.js';
import { FakeHost, project } from './fakes.js';

describe('npm packages that aren’t installed', () => {
  const lacking: Record<string, 'none' | string[] | null> = {};
  const host = new FakeHost({
    'npm.lacking': ({ path }: { path: string }) => {
      if (!(path in lacking)) throw new Error('The host has gone');
      return lacking[path];
    },
    'fs.list': () => [{ name: 'pnpm-lock.yaml' }],
  });
  const show = vi.fn();
  let commands: CommandRegistry;
  let offering: Disposable;
  let changed: (worktree: string) => void;
  const open = (id: string) => workspace.openOrActivate({ id, name: id.slice(3), branch: 'main' });
  const shown = () => notifications.all.toArray().filter(({ kind }) => kind === 'packages');
  const said = () => shown().map(({ content }) => content);
  const asked = () => host.params('npm.lacking').length;

  beforeEach(() => {
    commands = new CommandRegistry();
    host.asked.length = 0;
    useProjects(['/w/new', '/w/has', '/w/gone'].map((id) => project(id, host)));
    lacking['/w/new'] = 'none';
    lacking['/w/has'] = null;
    vi.stubGlobal('cerebro', {});
    setupServerChanges((listener) => {
      changed = (worktree) => {
        listener('lsp.changed', { worktree });
      };
    });
  });
  afterEach(() => {
    offering.dispose();
    notifications.clear();
    for (const { id } of [...workspace.open]) workspace.close(id);
    show.mockClear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('aren’t told of in a browser, which has no terminals', () => {
    vi.unstubAllGlobals();
    open('/w/new');
    offering = setupNpmInstall({ commands }, show);
    expect(commands.isEnabled('npm.install')).toBe(false);
    expect(asked()).toBe(0);
  });

  it('are offered, and installed in the worktree’s Terminal', async () => {
    const run = vi.spyOn(shellsFor('/w/new'), 'run').mockImplementation(() => undefined);
    offering = setupNpmInstall({ commands }, show);
    for (const id of ['/w/has', '/w/gone', '/w/new']) open(id);
    await expect.poll(said).toEqual(['new has a package.json, and no node_modules.']);
    const [install] = shown()[0]?.actions ?? [];
    expect(install?.label).toBe("Run 'pnpm install'");
    install?.run();
    expect(said()).toEqual([]);
    await expect.poll(() => show.mock.calls).toHaveLength(1);
    expect(run.mock.calls).toEqual([['pnpm install', '/w/new', 'pnpm install']]);
    // By hand, whatever's there.
    commands.execute('npm.install');
    await expect.poll(() => run.mock.calls).toHaveLength(2);
  });

  it('are told of once, until what’s there changes', async () => {
    offering = setupNpmInstall({ commands }, show);
    lacking['/w/has'] = ['vitest'];
    open('/w/has');
    const out = (names: string) =>
      `What’s installed in has isn’t what its package-lock.json says: ${names}.`;
    await expect.poll(said).toEqual([out('vitest')]);
    const [first] = shown();
    open('/w/gone');
    open('/w/has');
    await expect.poll(asked).toBe(3);
    // The fake host answers in microtasks: the answer's been taken once a timer runs.
    await new Promise((resolve) => setTimeout(resolve));
    expect(shown()).toEqual([first]);
    // A checkout, whose lockfile asks for others.
    lacking['/w/has'] = ['a', 'b', 'c', 'd', 'e'];
    (active() as { branch: string }).branch = 'feat/other';
    await expect.poll(said).toEqual([out('a, b, c and 2 more')]);
    expect(shown()).not.toContain(first);
    // Installed, by hand or by an agent.
    lacking['/w/has'] = null;
    changed('/w/has');
    await expect.poll(said).toEqual([]);
  });
});
