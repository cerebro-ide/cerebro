// Reformat Code and Optimize Imports on the Project view's selection, apart from the app.

import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { documentFor, documentRead } from '../src/documents.js';
import { setupEditorActions } from '../src/editor-actions.js';
import { useProjects, workspace } from '../src/environments.js';
import { EDITOR_ACTIONS } from '../src/keymaps.js';
import { notifications } from '../src/notifications.js';
import { setupOptimizeImports } from '../src/optimize-imports.js';
import { ProjectTree, type FileNode } from '../src/project.js';
import { sharedStep } from '../src/shared-edits.js';
import { formatSelected, setupTidyFiles, tidyingFiles, tidySelected } from '../src/tidy-files.js';
import { closeAll, dialog, dialogText, FakeHost, press, project } from './fakes.js';

const FORMAT = EDITOR_ACTIONS.format;
const IMPORTS = 'code.optimizeImports';

/** A new worktree for each test, as documents stay. */
let count = 0;
let wt = '';
const disk = new Map<string, string>();
const file = (path: string): FileNode => ({
  path: `${wt}/${path}`,
  name: path.slice(path.lastIndexOf('/') + 1),
  kind: 'file',
});
const host = new FakeHost();
const answers = {
  'fs.list': ({ path }: { path: string }) =>
    path === wt
      ? [{ path: `${wt}/src`, name: 'src', kind: 'directory' }, file('top.ts'), file('out.ts')]
      : path === `${wt}/src`
        ? [file('src/a.ts')]
        : [],
  'scratches.folder': () => '/data/scratches',
  'fs.read': ({ path }: { path: string }) => {
    const text = disk.get(path);
    if (text === undefined) throw new Error('not text');
    return { text };
  },
  'fs.write': ({ path, text }: { path: string; text: string }) => {
    disk.set(path, text);
    return null;
  },
  'editorconfig.of': () => null,
  // What git ignores isn't among them: out.ts.
  'git.files': () => ['src/a.ts', 'src/deep/b.ts', 'src/logo.png', 'srcs/c.ts', 'top.ts'],
  'git.changes': () => [
    { path: 'src/deep/b.ts', status: 'modified' },
    { path: 'src/gone.ts', status: 'deleted' },
    { path: 'top.ts', status: 'modified' },
  ],
  'lsp.format': ({ text }: { text: string }) =>
    text.startsWith('let')
      ? [{ from: { line: 0, column: 0 }, to: { line: 0, column: 3 }, text: 'const' }]
      : [],
  'git.committed': () => 'x;\n',
  'lsp.organizeImports': () => [],
};

const commands = new CommandRegistry();
const menus = new MenuRegistry();
beforeAll(() => {
  setupEditorActions(commands, menus, { format: tidySelected('format') });
  setupOptimizeImports(commands, () => Promise.resolve([]), tidySelected('imports'));
  setupTidyFiles({ commands, menus });
});

let dispose: () => void;
beforeEach(async () => {
  wt = `/r${String(++count)}`;
  Object.assign(host.answers, answers);
  for (const path of ['src/a.ts', 'src/deep/b.ts', 'srcs/c.ts', 'top.ts', 'out.ts'])
    disk.set(`${wt}/${path}`, 'let x = 1;\n');
  useProjects([{ ...project(wt, host), git: count !== 2 }]);
  workspace.openOrActivate({ id: wt, name: wt.slice(1), branch: 'main' });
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
  await expect.poll(() => row('top.ts')).not.toBeNull();
});
afterEach(async () => {
  await closeAll();
  dispose();
  document.body.replaceChildren();
  host.asked.length = 0;
  notifications.clear();
  vi.restoreAllMocks();
});

const row = (path: string) =>
  document.querySelector<HTMLElement>(`[data-key="${path === '' ? wt : `${wt}/${path}`}"]`);
const select = (path: string, options = {}) => userEvent.click(row(path) as HTMLElement, options);
const checks = async () =>
  [...(await dialog()).querySelectorAll('.playground-form__check')].map((label) => ({
    label: label.textContent,
    checked: (label.querySelector('input') as HTMLInputElement).checked,
  }));
const check = async (label: string) => {
  const found = [...(await dialog()).querySelectorAll('.playground-form__check')].find(
    (one) => one.textContent === label,
  );
  await userEvent.click(found?.querySelector('input') as HTMLElement);
};
const said = () => {
  const last = notifications.all.get(0);
  return last && [last.title, last.content, last.type];
};
/** The files asked about, in the worktree. */
const asked = (method = 'lsp.format') =>
  (host.params(method) as { path: string }[]).map(({ path }) => path.slice(wt.length + 1)).sort();
const formatted = () =>
  [...disk].flatMap(([path, text]) =>
    path.startsWith(`${wt}/`) && text.startsWith('const') ? [path.slice(wt.length + 1)] : [],
  );

describe('Reformat Code on the Project view’s selection', () => {
  it('asks, then formats a folder’s files and saves them, undone as one; the rest aren’t kept', async () => {
    expect(commands.isEnabled(FORMAT)).toBe(false);
    disk.set(`${wt}/src/a.ts`, 'fine;\n');
    disk.set(`${wt}/src/more.ts`, 'let y;\n');
    host.answers['git.files'] = () => [...answers['git.files'](), 'src/more.ts'];
    await select('src');
    expect(commands.isEnabled(FORMAT)).toBe(true);
    commands.execute(FORMAT);
    expect(await dialogText()).toContain('Directory ‘src’'.replace(/[‘’]/g, "'"));
    expect(await checks()).toEqual([
      { label: 'Include subdirectories', checked: true },
      { label: 'Only changes since the last commit', checked: false },
      { label: 'Optimize imports', checked: false },
    ]);
    await press('Run');
    // An image can't be read as text: passed over.
    await expect.poll(said).toEqual(['Reformat Code', '2 files changed, of 4.', 'information']);
    expect(asked()).toEqual(['src/a.ts', 'src/deep/b.ts', 'src/more.ts']);
    expect(formatted()).toEqual(['src/deep/b.ts', 'src/more.ts']);
    expect(asked('lsp.organizeImports')).toEqual([]);
    expect(tidyingFiles.get()).toBeUndefined();
    // One that stays as it is has no document read again from then on.
    expect(documentRead(`${wt}/src/a.ts`)).toBeUndefined();
    expect(sharedStep(`${wt}/src/deep/b.ts`, 'undo', 'Reformat Code')).toBeDefined();
  });

  it('takes a folder without git whole, or its own files alone', async () => {
    await select('src');
    commands.execute(FORMAT);
    expect((await checks()).map(({ label }) => label)).toEqual([
      'Include subdirectories',
      'Optimize imports',
    ]);
    await check('Include subdirectories');
    await check('Optimize imports');
    await press('Run');
    await expect.poll(said).toEqual(['Reformat Code', '1 file changed, of 2.', 'information']);
    expect(asked('lsp.organizeImports')).toEqual(['src/a.ts']);
  });

  it('takes only the changed ones, when asked', async () => {
    await select('src');
    await select('out.ts', { modifiers: ['ControlOrMeta'] });
    await select('top.ts', { modifiers: ['ControlOrMeta'] });
    commands.execute(FORMAT);
    expect(await dialogText()).toContain('3 selected files and directories');
    await check('Only changes since the last commit');
    await press('Run');
    await expect.poll(said).toEqual(['Reformat Code', '2 files changed, of 2.', 'information']);
    expect(formatted()).toEqual(['src/deep/b.ts', 'top.ts']);
    // And the lines changed in them.
    expect(host.params('lsp.format')).toMatchObject([
      { from: { line: 0 }, to: { line: 0 } },
      { from: { line: 0 }, to: { line: 0 } },
    ]);
  });

  it('formats a file selected alone, though git ignores it; nothing once cancelled', async () => {
    await select('out.ts');
    commands.execute(FORMAT);
    expect(await dialogText()).toContain("File 'out.ts'");
    expect((await checks()).map(({ label }) => label)).not.toContain('Include subdirectories');
    await press('Cancel');
    expect(asked()).toEqual([]);
    commands.execute(FORMAT);
    await press('Run');
    await expect.poll(said).toEqual(['Reformat Code', '1 file changed, of 1.', 'information']);
    expect(formatted()).toEqual(['out.ts']);
    expect(host.params('git.files')).toEqual([]);
  });

  it('is stopped from the status bar: what’s done stays done, and nothing more is', async () => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    host.answers['lsp.format'] = async (file: { path: string; text: string }) => {
      if (!file.path.endsWith('top.ts')) await held;
      return answers['lsp.format'](file);
    };
    await select('');
    commands.execute(FORMAT);
    expect(commands.isEnabled('project.stopTidying')).toBe(false);
    await press('Run');
    // The image and top.ts.
    await expect
      .poll(() => tidyingFiles.get())
      .toEqual({ name: 'Reformat Code', done: 2, total: 5 });
    // One at a time.
    expect(commands.isEnabled(FORMAT)).toBe(false);
    commands.execute('project.stopTidying');
    answer();
    await expect.poll(said).toEqual(['Reformat Code stopped', expect.any(String), 'information']);
    expect(formatted()).toEqual(['top.ts']);
  });

  it('says what failed, and why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    host.answers['lsp.format'] = () => {
      throw new Error('server gone');
    };
    await select('top.ts');
    commands.execute(FORMAT);
    await press('Run');
    await expect
      .poll(said)
      .toEqual([
        'Reformat Code',
        `No files changed, of 1. 1 file failed; ${wt}/top.ts: server gone`,
        'warning',
      ]);
    host.answers['git.files'] = () => {
      throw new Error('no git');
    };
    await select('src');
    commands.execute(FORMAT);
    await press('Run');
    await expect.poll(said).toEqual(['Cannot Reformat Code', 'no git', 'error']);
  });
});

describe('Optimize Imports on the Project view’s selection', () => {
  it('organizes the imports alone, in a file typed into and not saved too', async () => {
    const doc = (await documentFor(`${wt}/top.ts`)) as EditorDocument;
    doc.edit([{ from: 0, to: 0, insert: 'import b;\n' }]);
    host.answers['lsp.organizeImports'] = () => [
      { from: { line: 0, column: 0 }, to: { line: 1, column: 0 }, text: '' },
    ];
    await select('top.ts');
    expect(commands.isEnabled(IMPORTS)).toBe(true);
    commands.execute(IMPORTS);
    expect((await checks()).map(({ label }) => label)).toEqual([
      'Only files changed since the last commit',
    ]);
    await press('Run');
    await expect.poll(said).toEqual(['Optimize Imports', '1 file changed, of 1.', 'information']);
    expect(doc.text.peek().toString()).toBe('let x = 1;\n');
    expect(asked()).toEqual([]);
  });
});

describe('A plugin’s formatter on the Project view’s selection', () => {
  it('formats each file, passing over those that aren’t for it, and says which it couldn’t', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const format = formatSelected(({ path }) => {
      if (path.endsWith('a.ts')) return Promise.resolve({ refused: 'not mine', skip: true });
      if (path.endsWith('b.ts')) return Promise.resolve({ refused: 'broken' });
      return Promise.resolve({ text: 'const y;\n' });
    }, 'Pretty');
    await select('src');
    await select('top.ts', { modifiers: ['ControlOrMeta'] });
    expect(format.enabled(undefined)).toBe(true);
    format.run(undefined);
    expect((await checks()).map(({ label }) => label)).toEqual([
      'Include subdirectories',
      'Only files changed since the last commit',
    ]);
    await press('Run');
    await expect
      .poll(said)
      .toEqual([
        'Pretty',
        `1 file changed, of 4. 1 file failed; ${wt}/src/deep/b.ts: broken`,
        'warning',
      ]);
    expect(formatted()).toEqual(['top.ts']);
  });
});
