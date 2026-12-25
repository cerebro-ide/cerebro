import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import type { Problem } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import {
  fileProblems,
  ProblemsTabs,
  ProblemsView,
  projectChecks,
  setupProblems,
  showProblemsTab,
} from '../src/problems.js';
import { setupProjectErrors } from '../src/project-errors.js';
import { setupTidyFiles, tidyingFiles } from '../src/tidy-files.js';
import { closeAll, FakeHost, project } from './fakes.js';

const problem = (line: number, severity: Problem['severity'], message: string): Problem => ({
  from: { line, column: 2 },
  to: { line, column: 3 },
  severity,
  message,
  source: 'ts',
});

describe('Project Errors', () => {
  const commands = new CommandRegistry();
  const menus = new MenuRegistry();
  const opened: unknown[] = [];
  const file = signal<string | undefined>(undefined);
  let files: string[] = [];
  let problems: Record<string, Problem[] | null> = {};
  let dispose: (() => void) | undefined;
  /** Answers each question for problems once it's let go. */
  let hold: Promise<void> | undefined;
  const host = new FakeHost({
    'git.files': () => files,
    'fs.read': ({ path }: { path: string }) => {
      if (path.endsWith('.png') || path.endsWith('gone.ts')) throw new Error('not text');
      return { text: 'one\ntwo\n' };
    },
    'lsp.problems': async ({ path }: { path: string }) => {
      await hold;
      if (path.endsWith('fails.ts')) throw new Error('gone');
      return problems[path] ?? null;
    },
    'lint.problems': () => null,
  });

  const mount = () => {
    const box = document.createElement('div');
    box.style.cssText = 'position: fixed; inset: 0; display: flex; flex-direction: column;';
    document.body.append(box);
    const handle = render(
      () => (
        <>
          <ProblemsTabs file={() => file.get()} />
          <ProblemsView
            services={{ commands, menus, keymap: new Keymap('other') }}
            file={() => file.get()}
            openAt={(at) => void opened.push(at)}
            vertical={() => false}
            problems={() => Promise.resolve([])}
          />
        </>
      ),
      box,
    );
    dispose = () => {
      handle.dispose();
    };
    return box;
  };
  const tabs = () =>
    [...document.querySelectorAll('.cerebro-tool-tab__title')].map((t) => t.textContent);
  const tab = (name: string) =>
    [...document.querySelectorAll<HTMLElement>('.cerebro-tool-tab')].find((t) =>
      t.textContent.startsWith(name),
    ) as HTMLElement;
  const said = (box: HTMLElement) =>
    box.querySelector('.playground-project__empty')?.firstChild?.textContent;
  const rows = () => [...document.querySelectorAll('.cerebro-tree-row')].map((r) => r.textContent);
  const check = () => Promise.resolve(commands.get('problems.checkProject')?.run(undefined));

  beforeAll(() => {
    setupProblems({ commands, menus }, { openAt: (at) => void opened.push(at) });
    setupTidyFiles({ commands, menus });
    setupProjectErrors({ commands, menus }, () => {
      showProblemsTab('project');
    });
    expect(commands.isEnabled('problems.checkProject')).toBe(false);
  });
  afterEach(async () => {
    await closeAll();
    dispose?.();
    document.body.replaceChildren();
    fileProblems.clear();
    projectChecks.clear();
    showProblemsTab('file');
    file.set(undefined);
    opened.length = 0;
    hold = undefined;
  });

  it('has none without a project', () => {
    showProblemsTab('project');
    expect(said(mount())).toBe('No errors found by the IDE');
    expect(tabs()).toEqual(['File', 'Project Errors']);
  });

  it('says there are none known, and checks every file when asked to', async () => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    const box = mount();
    await userEvent.click(tab('Project Errors'));
    expect(said(box)).toBe('No errors found by the IDE');
    files = ['a.ts', 'logo.png', 'notes.txt', 'fails.ts'];
    problems = { '/r/a.ts': [] };
    let go: () => void = () => undefined;
    hold = new Promise((resolve) => {
      go = resolve;
    });
    await userEvent.click(box.querySelector('.playground-link') as HTMLElement);
    await expect.poll(() => said(box)).toBe('Analyzing…');
    expect(tidyingFiles.get()?.name).toBe('Checking the project');
    // Not twice at once.
    expect(commands.isEnabled('problems.checkProject')).toBe(false);
    go();
    await expect.poll(() => said(box)).toBe('No errors in 1 file');
    // Each closed again in its server.
    expect(host.params('lsp.problems')).toContainEqual({
      worktree: '/r',
      path: '/r/a.ts',
      text: 'one\ntwo\n',
      once: true,
    });
    // Without errors, nothing's kept of them.
    expect([...fileProblems]).toEqual([]);
  });

  it('lists the files with errors, their errors alone under each, and goes to one', async () => {
    const box = mount();
    files = ['src/b.ts', 'a10.ts', 'a9.ts', 'odd.ts'];
    problems = {
      '/r/src/b.ts': [problem(4, 'error', 'bad'), problem(1, 'warning', 'odd')],
      '/r/a10.ts': [problem(1, 'error', 'no')],
      '/r/a9.ts': [problem(0, 'error', 'never')],
      '/r/odd.ts': [problem(0, 'warning', 'odd')],
    };
    // Known before: one that's gone since, one that's right now, one its server says nothing of.
    fileProblems.set('/r/gone.ts', [problem(0, 'error', 'old')]);
    fileProblems.set('/r/fails.ts', [problem(3, 'error', 'kept')]);
    fileProblems.set('/r/fixed.ts', [problem(0, 'error', 'old')]);
    problems['/r/fixed.ts'] = [];
    // Another project's.
    fileProblems.set('/other/x.ts', [problem(0, 'error', 'theirs')]);
    await check();
    await expect
      .poll(rows)
      .toEqual([
        'a9.ts/r1 problem',
        'never:1',
        'a10.ts/r1 problem',
        'no:2',
        'fails.ts/r1 problem',
        'kept:4',
        'b.ts/r/src1 problem',
        'bad:5',
      ]);
    expect(fileProblems.has('/r/gone.ts')).toBe(false);
    expect(fileProblems.get('/r/fixed.ts')).toEqual([]);
    // Its warnings are the File tab's.
    file.set('/r/src/b.ts');
    expect(tabs()).toEqual(['File 2', 'Project Errors 4']);
    const row = (text: string) =>
      [...box.querySelectorAll<HTMLElement>('.cerebro-tree-row')].find((r) =>
        r.textContent.startsWith(text),
      ) as HTMLElement;
    await userEvent.dblClick(row('bad'));
    expect(opened).toEqual([{ path: '/r/src/b.ts', line: 4, column: 2 }]);
    // One fixed goes, one folded stays so.
    await userEvent.click(row('a10.ts'));
    await userEvent.keyboard('{ArrowLeft}');
    expect(rows()).not.toContain('no:2');
    fileProblems.set('/r/a9.ts', []);
    await expect
      .poll(rows)
      .toEqual([
        'a10.ts/r1 problem',
        'fails.ts/r1 problem',
        'kept:4',
        'b.ts/r/src1 problem',
        'bad:5',
      ]);
    await userEvent.click(tab('File'));
    await expect.poll(rows).toEqual(['b.ts/r/src2 problems', 'bad:5', 'odd:2']);
  });

  it('says how many were looked at, stopped before the end', async () => {
    const box = mount();
    files = Array.from({ length: 20 }, (_, i) => `f${String(i)}.ts`);
    problems = Object.fromEntries(files.map((name) => [`/r/${name}`, []]));
    let go: () => void = () => undefined;
    hold = new Promise((resolve) => {
      go = resolve;
    });
    const done = check();
    await expect.poll(() => said(box)).toBe('Analyzing…');
    commands.execute('project.stopTidying');
    go();
    await done;
    expect(said(box)).toBe('No errors in the first 8 files');
  });

  it('isn’t begun while another pass over files is under way', async () => {
    let list: (files: string[]) => void = () => undefined;
    host.answers['git.files'] = () =>
      new Promise((resolve) => {
        list = resolve;
      });
    const before = host.params('lsp.problems').length;
    const asked = check();
    tidyingFiles.set({ name: 'Another', done: 0, total: 1 });
    await expect.poll(() => host.params('git.files').length).toBeGreaterThan(0);
    list(['a.ts']);
    await asked;
    tidyingFiles.set(undefined);
    expect(host.params('lsp.problems')).toHaveLength(before);
    expect(projectChecks.has('/r')).toBe(false);
  });
});
