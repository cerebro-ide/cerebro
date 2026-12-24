import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Problem } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { Change } from '../src/changes.js';
import { useProjects, workspace } from '../src/environments.js';
import type { Occurrences } from '../src/find-window.js';
import { setupInspectCode } from '../src/inspect-code.js';
import { notifications } from '../src/notifications.js';
import { ProjectTree } from '../src/project.js';
import { setupTidyFiles, tidyingFiles } from '../src/tidy-files.js';
import { FakeHost, project } from './fakes.js';

const problem = (line: number, severity: Problem['severity'], message: string): Problem => ({
  from: { line, column: 0 },
  to: { line, column: 3 },
  severity,
  message,
});

describe('Inspect Code', () => {
  const commands = new CommandRegistry();
  const show = vi.fn<(found: Occurrences) => void>();
  let changes: Change[] = [];
  let problems: Record<string, Problem[] | null> = {};
  const host = new FakeHost({
    'git.changes': () => changes,
    'fs.read': ({ path }: { path: string }) => {
      if (path.endsWith('.png')) throw new Error('not text');
      return { text: 'one\ntwo\n' };
    },
    'lsp.problems': ({ path }: { path: string }) => {
      if (path.endsWith('fails.ts')) throw new Error('gone');
      return problems[path] ?? null;
    },
  });
  const run = () => Promise.resolve(commands.get('code.inspectUncommitted')?.run(undefined));
  const said = () => {
    const { title, content } = notifications.all.get(0) as { title?: string; content: string };
    return [title, content];
  };
  const enabled = () => commands.isEnabled('code.inspectUncommitted');

  beforeAll(() => {
    const menus = new MenuRegistry();
    setupInspectCode({ commands, menus }, show);
    setupTidyFiles({ commands, menus });
    expect(enabled()).toBe(false);
    useProjects([project('/r', host), { ...project('/n', host), git: false }]);
    workspace.openOrActivate({ id: '/n', name: 'n', branch: '' });
    expect(enabled()).toBe(false);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    expect(enabled()).toBe(true);
  });
  afterEach(() => {
    show.mockClear();
    problems = {};
  });

  it('shows the errors and warnings of every file changed, a line each, and does so again', async () => {
    changes = [
      { path: 'b.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
      { path: 'a.ts', status: 'untracked' },
      { path: 'logo.png', status: 'added' },
      { path: 'fails.ts', status: 'modified' },
      { path: 'nested/', status: 'untracked' },
    ];
    problems = {
      '/r/b.ts': [
        problem(1, 'warning', 'odd'),
        problem(1, 'error', 'no'),
        problem(0, 'hint', 'unused'),
      ],
      '/r/a.ts': [problem(0, 'error', 'bad')],
    };
    await run();
    const found = show.mock.calls[0]?.[0] as Occurrences;
    expect(found).toMatchObject({
      worktree: '/r',
      tab: 'Problems in Uncommitted Files',
      title: '2 errors and 1 warning in 4 uncommitted files; 2 files can’t be inspected',
      matches: [
        { path: '/r/b.ts', line: 1, text: 'two', note: 'odd; no' },
        { path: '/r/a.ts', line: 0, text: 'one', note: 'bad' },
      ],
    });
    expect(tidyingFiles.peek()).toBeUndefined();
    changes = changes.slice(0, 1);
    problems = { '/r/b.ts': [problem(1, 'warning', 'odd')] };
    expect(await found.again?.()).toMatchObject({ title: '1 warning in 1 uncommitted file' });
    problems = { '/r/b.ts': [problem(1, 'error', 'no')] };
    expect(await found.again?.()).toMatchObject({ title: '1 error in 1 uncommitted file' });
  });

  it('does the same for what’s selected in the Project view, but the worktree itself', async () => {
    const src = { path: '/r/src', name: 'src', kind: 'directory' };
    const file = { path: '/r/a.ts', name: 'a.ts', kind: 'file' };
    const empty = { path: '/r/none', name: 'none', kind: 'directory' };
    Object.assign(host.answers, {
      'fs.list': ({ path }: { path: string }) => (path === '/r' ? [src, empty, file] : []),
      'scratches.folder': () => '/data/scratches',
      'git.files': () => ['a.ts', 'src/b.ts', 'src/deep/c.ts'],
    });
    const tree = render(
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
    const select = async (path: string, options = {}) => {
      const row = () => document.querySelector(`[data-key="${path}"]`);
      await userEvent.click(await vi.waitUntil(row), options);
    };
    const canInspect = () => commands.isEnabled('code.inspectSelected');
    const inspectSelected = async () => {
      await commands.get('code.inspectSelected')?.run(undefined);
      return show.mock.lastCall?.[0];
    };
    try {
      expect(canInspect()).toBe(false);
      const all = ['/r/a.ts', '/r/src/b.ts', '/r/src/deep/c.ts'];
      problems = Object.fromEntries(all.map((path) => [path, [problem(0, 'error', 'bad')]]));
      await select(src.path);
      expect(canInspect()).toBe(true);
      expect(await inspectSelected()).toMatchObject({
        tab: "Problems in 'src'",
        title: '2 errors in 2 files',
        matches: [{ path: '/r/src/b.ts' }, { path: '/r/src/deep/c.ts' }],
      });
      await select(file.path, { modifiers: ['ControlOrMeta'] });
      expect(await inspectSelected()).toMatchObject({
        tab: 'Problems in Selected Files',
        title: '3 errors in 3 files',
      });
      show.mockClear();
      await select(empty.path);
      expect(await inspectSelected()).toBeUndefined();
      expect(said()).toEqual(['', 'No files']);
      await select('/r');
      expect(canInspect()).toBe(false);
    } finally {
      tree.dispose();
    }
  });

  it('says when there are no problems, or no such files', async () => {
    changes = [{ path: 'b.ts', status: 'modified' }];
    problems = { '/r/b.ts': [] };
    await run();
    expect(said()).toEqual(['No Problems Found', 'In 1 uncommitted file.']);
    changes = [];
    await run();
    expect(said()).toEqual(['', 'No uncommitted files']);
    expect(show).not.toHaveBeenCalled();
  });

  it('asks about a few files at once, says how far it is, and can be stopped', async () => {
    changes = Array.from({ length: 20 }, (_, i) => ({
      path: `${String(i)}.ts`,
      status: 'modified',
    }));
    const answers: (() => void)[] = [];
    const before = host.answers['lsp.problems'];
    host.answers['lsp.problems'] = () =>
      new Promise((resolve) => {
        answers.push(() => {
          resolve([]);
        });
      });
    try {
      const running = run();
      await expect.poll(() => answers).toHaveLength(8);
      expect(tidyingFiles.peek()).toEqual({ name: 'Inspecting files', done: 0, total: 20 });
      expect(enabled()).toBe(false);
      // One at a time: asked for again meanwhile, it's the one under way.
      await run();
      expect(answers).toHaveLength(8);
      answers[0]?.();
      await expect.poll(() => answers).toHaveLength(9);
      expect(tidyingFiles.peek()?.done).toBe(1);
      expect(commands.get('project.stopTidying')?.text?.(undefined)).toBe('Stop Inspecting files');
      commands.execute('project.stopTidying');
      for (const answer of answers) answer();
      await running;
      expect(said()).toEqual([
        'Inspection Stopped',
        'No problems in the first 9 uncommitted files.',
      ]);
      expect(commands.get('project.stopTidying')?.text?.(undefined)).toBe(
        'Stop Reformatting Files',
      );
    } finally {
      host.answers['lsp.problems'] = before as NonNullable<typeof before>;
    }
  });
});
