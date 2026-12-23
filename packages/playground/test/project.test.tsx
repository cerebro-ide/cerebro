import '../src/playground.css';
import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { RELOAD_EVERY } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { fileProblems } from '../src/problems.js';
import {
  alwaysSelectOpened,
  kept,
  OPEN_DELAY,
  openDirectoriesOnClick,
  openFilesOnClick,
  previewTab,
  ProjectTree,
  setupProjectOptions,
  projectFile,
  projectNode,
  selectInTree,
  type FileNode,
} from '../src/project.js';
import { FakeHost, project, fileIcons } from './fakes.js';

/** The host's folders, as it lists them. */
const folders: Record<string, FileNode[]> = {
  '/r': [
    { path: '/r/src', name: 'src', kind: 'directory' },
    { path: '/r/dist', name: 'dist', kind: 'directory', ignored: true },
    { path: '/r/README.md', name: 'README.md', kind: 'file' },
  ],
  '/r/src': [{ path: '/r/src/main.ts', name: 'main.ts', kind: 'file' }],
};
const host = new FakeHost({
  'fs.list': ({ path }: { path: string }) => folders[path] ?? [],
  'scratches.folder': () => '/data/scratches',
});
const SAMPLES = ['src/main.ts', 'README.md', 'src/lib/x.ts', 'docs/', 'src/a.ts'];

const opened: Tab[] = [];
/** Whether each tab opened took the focus. */
const focused: boolean[] = [];
const previewed: Tab[] = [];
const menus: MouseEvent[] = [];
let dispose: (() => void) | undefined;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  useProjects([project('/r', host), project('/s', undefined)]);
});

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  opened.length = 0;
  focused.length = 0;
  previewed.length = 0;
  previewTab.set(false);
  openFilesOnClick.set(false);
  openDirectoriesOnClick.set(false);
  menus.length = 0;
  host.asked.length = 0;
  vi.restoreAllMocks();
});

function mount(): void {
  const handle = render(
    () => (
      <ProjectTree
        samples={SAMPLES}
        open={(tab, focus = true) => {
          opened.push(tab);
          focused.push(focus);
        }}
        preview={(tab) => void previewed.push(tab)}
        menu={(event) => void menus.push(event)}
      />
    ),
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
}

const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((row) => row.textContent);
const row = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;
const selected = (key: string) =>
  document.querySelector(`[data-key="${key}"]`)?.getAttribute('aria-selected');
const lists = () => host.params('fs.list').length;

describe('the Project tool window', () => {
  it('says there’s no environment open', () => {
    mount();
    expect(document.querySelector('.playground-project')?.textContent).toBe('No environment open');
  });

  it('shows the worktree’s files from the host, under its folder, folders first, what git ignores dimmed', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    // The worktree's folder at the top, opened: its name in bold, then its path.
    await expect.poll(rows).toEqual(['r/r', 'src', 'dist', 'README.md', 'Scratches and Consoles']);
    expect(fileIcons()).toEqual(['folder', 'folder', 'folder', 'markdown']);
    expect(host.params('fs.list')).toEqual([{ path: '/r' }]);
    const root = row('/r').querySelector('.playground-project__root') as Element;
    expect([root.textContent, getComputedStyle(root).fontWeight]).toEqual(['r', '600']);
    expect(row('/r').querySelector('.playground-project__location')?.textContent).toBe('/r');
    expect(row('/r/dist').querySelector('.playground-change--ignored')?.textContent).toBe('dist');
    await userEvent.dblClick(row('/r/src'));
    await expect
      .poll(rows)
      .toEqual(['r/r', 'src', 'main.ts', 'dist', 'README.md', 'Scratches and Consoles']);
    await userEvent.dblClick(row('/r/src/main.ts'));
    expect(opened).toEqual([{ id: '/r/src/main.ts', title: 'main.ts' }]);
  });

  it('gives its selected file to the actions while it has the focus', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    expect(projectFile()).toBeUndefined();
    await userEvent.click(row('/r/README.md'));
    expect(projectFile()).toBe('/r/README.md');
    // A folder isn't a file.
    await userEvent.click(row('/r/src'));
    expect(projectFile()).toBeNull();
    // Elsewhere: none of its.
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    expect(projectFile()).toBeUndefined();
  });

  it('opens its menu on a row, selected, the focus left with it', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    await userEvent.click(row('/r/src'), { button: 'right' });
    expect(menus).toHaveLength(1);
    expect(selected('/r/src')).toBe('true');
    expect(projectNode()?.path).toBe('/r/src');
  });

  it('marks a file with errors, and the folders it’s in, with the error’s wave', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    // As the test before left it: src open.
    await expect
      .poll(rows)
      .toEqual(['r/r', 'src', 'main.ts', 'dist', 'README.md', 'Scratches and Consoles']);
    const marked = () =>
      [...document.querySelectorAll('.playground-problem-file')].map((m) => m.textContent);
    expect(marked()).toEqual([]);
    const error = { from: { line: 0, column: 0 }, to: { line: 0, column: 1 }, message: 'x' };
    fileProblems.set('/r/src/main.ts', [{ ...error, severity: 'warning' }]);
    expect(marked()).toEqual([]);
    fileProblems.set('/r/src/main.ts', [{ ...error, severity: 'error' }]);
    expect(marked()).toEqual(['r', 'src', 'main.ts']);
    const style = getComputedStyle(document.querySelector('.playground-problem-file') as Element);
    expect([style.textDecorationLine, style.textDecorationStyle]).toEqual(['underline', 'wavy']);
    fileProblems.clear();
    expect(marked()).toEqual([]);
  });

  it('reads the folders again as the window gets the focus, and now and then while it has it', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).not.toEqual([]);
    const before = lists();
    window.dispatchEvent(new Event('focus'));
    await expect.poll(lists).toBeGreaterThan(before);
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await expect.poll(() => Promise.resolve(lists())).toBe(lists());
    const now = lists();
    vi.advanceTimersByTime(RELOAD_EVERY);
    expect(lists()).toBe(now);
    focused.mockReturnValue(true);
    vi.advanceTimersByTime(RELOAD_EVERY);
    await expect.poll(lists).toBeGreaterThan(now);
    // Not once it's gone.
    dispose?.();
    dispose = undefined;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const after = lists();
    window.dispatchEvent(new Event('focus'));
    vi.advanceTimersByTime(RELOAD_EVERY);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(lists()).toBe(after);
  });

  it('shows the samples as a tree in a browser, each environment’s its own', async () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    mount();
    // Under the environment's folder, with no path to show.
    await expect.poll(rows).toEqual(['s', 'docs', 'src', 'README.md']);
    await userEvent.dblClick(row('src'));
    await expect.poll(rows).toEqual(['s', 'docs', 'src', 'lib', 'a.ts', 'main.ts', 'README.md']);
    await userEvent.dblClick(row('docs'));
    await expect.poll(rows).toEqual(['s', 'docs', 'src', 'lib', 'a.ts', 'main.ts', 'README.md']);
    // Its folders as they were left, src open.
    workspace.activate('/r');
    await expect
      .poll(rows)
      .toEqual(['r/r', 'src', 'main.ts', 'dist', 'README.md', 'Scratches and Consoles']);
    workspace.activate('/s');
    await expect.poll(rows).toEqual(['s', 'docs', 'src', 'lib', 'a.ts', 'main.ts', 'README.md']);
    // Closed, it hides them all.
    await userEvent.dblClick(row('/s'));
    await expect.poll(rows).toEqual(['s']);
    await userEvent.dblClick(row('/s'));
  });
});

describe('what’s cut', () => {
  it('shows greyed until Escape in the view lets it go, as IntelliJ’s', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    const cut = () =>
      [...document.querySelectorAll('.playground-project--cut')].map((name) => name.textContent);
    const readme = folders['/r']?.[2] as FileNode;
    kept.set({ nodes: [readme], worktree: '/r', cut: true });
    expect(cut()).toEqual(['README.md']);
    const name = row('/r/README.md').querySelector('.playground-project--cut') as Element;
    expect(getComputedStyle(name).color).toBe('rgb(160, 160, 160)');
    await userEvent.click(row('/r/README.md'));
    // Not with a modifier; then Escape alone, which goes no further.
    await userEvent.keyboard('{Shift>}{Escape}{/Shift}');
    expect(kept.get()).toBeDefined();
    const after = vi.fn();
    document.body.addEventListener('keydown', after);
    await userEvent.keyboard('{Escape}');
    expect([kept.get(), cut(), after.mock.calls.length]).toEqual([undefined, [], 0]);
    // What's copied stays, and Escape is someone else's.
    kept.set({ nodes: [readme], worktree: '/r', cut: false });
    expect(cut()).toEqual([]);
    await userEvent.keyboard('{Escape}');
    expect([kept.get()?.cut, after.mock.calls.length]).toEqual([false, 1]);
    document.body.removeEventListener('keydown', after);
    kept.set(undefined);
  });
});

describe('Scratches and Consoles', () => {
  it('lists the scratch files, under Scratches once there’s one, as IntelliJ’s', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('Scratches and Consoles');
    // Asked for only once it's opened; with no scratch file, nothing under it.
    expect(host.params('scratches.folder')).toEqual([]);
    await userEvent.dblClick(row('scratches-and-consoles'));
    await expect.poll(() => host.params('scratches.folder')).toHaveLength(1);
    expect(rows().at(-1)).toBe('Scratches and Consoles');
    // A group is nothing for the actions to act on.
    expect(projectNode()).toBeNull();
    folders['/data/scratches'] = [
      { path: '/data/scratches/scratch.ts', name: 'scratch.ts', kind: 'file' },
    ];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => rows().slice(-2)).toEqual(['Scratches and Consoles', 'Scratches']);
    await userEvent.dblClick(row('/data/scratches'));
    await expect.poll(() => rows().at(-1)).toBe('scratch.ts');
    await userEvent.dblClick(row('/data/scratches/scratch.ts'));
    expect(opened).toEqual([{ id: '/data/scratches/scratch.ts', title: 'scratch.ts' }]);
    await userEvent.click(row('/data/scratches/scratch.ts'));
    expect(projectFile()).toBe('/data/scratches/scratch.ts');
    // Without a folder for them, none.
    host.answers['scratches.folder'] = () => null;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => rows().at(-1)).toBe('Scratches and Consoles');
    await userEvent.dblClick(row('scratches-and-consoles'));
    host.answers['scratches.folder'] = () => '/data/scratches';
  });
});

describe('selecting a file in the tree', () => {
  it('opens the folders down to it, in the app or the samples', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    expect(await selectInTree('/r/src/main.ts', SAMPLES)).toBe(true);
    await expect.poll(() => selected('/r/src/main.ts')).toBe('true');
    // Not a file of the worktree.
    expect(await selectInTree('/elsewhere/a.ts', SAMPLES)).toBe(false);
    workspace.activate('/s');
    expect(await selectInTree('src/lib/x.ts', SAMPLES)).toBe(true);
    await expect.poll(() => selected('src/lib/x.ts')).toBe('true');
  });

  it('selects nothing with no environment', async () => {
    for (const id of ['/r', '/s']) workspace.close(id);
    expect(await selectInTree('src/main.ts', SAMPLES)).toBe(false);
  });
});

describe('the Options menu’s Behavior choices', () => {
  const commands = new CommandRegistry();
  const registry = new MenuRegistry();
  setupProjectOptions({ commands, menus: registry });
  const ids = [
    'project.previewTab',
    'project.openFilesWithSingleClick',
    'project.openDirectoriesWithSingleClick',
    'project.alwaysSelectOpened',
  ];

  it('are IntelliJ’s, in its order and words, off to start with, kept if storage allows', () => {
    expect(registry.entries('project/options')).toEqual([
      { heading: 'Behavior' },
      ...ids.map((command) => ({ command })),
    ]);
    expect(ids.map((id) => [commands.get(id)?.label, commands.isChecked(id)])).toEqual([
      ['Enable Preview Tab', false],
      ['Open Files with Single Click', false],
      ['Open Directories with Single Click', false],
      ['Always Select Opened File', false],
    ]);
    commands.execute('project.alwaysSelectOpened');
    expect(alwaysSelectOpened.get()).toBe(true);
    expect(localStorage.getItem('cerebro.project.alwaysSelectOpened')).toBe('true');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    commands.execute('project.alwaysSelectOpened');
    expect(alwaysSelectOpened.get()).toBe(false);
    expect(localStorage.getItem('cerebro.project.alwaysSelectOpened')).toBe('true');
  });

  it('open a file on a click, the focus left in the tree; as the selection moves, a moment later', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    // Off: a click only selects.
    await userEvent.click(row('/r/README.md'));
    expect(opened).toEqual([]);
    commands.execute('project.openFilesWithSingleClick');
    await userEvent.click(row('/r/README.md'));
    expect([opened, focused]).toEqual([[{ id: '/r/README.md', title: 'README.md' }], [false]]);
    // Selected already: again, as IntelliJ's. A double click's second click doesn't.
    await userEvent.dblClick(row('/r/README.md'));
    expect(opened).toHaveLength(3);
    expect(focused.at(-1)).toBe(true);
    // A folder isn't opened; Ctrl adds rows and opens nothing.
    await userEvent.click(row('/r/src'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('/r/README.md'));
    await userEvent.keyboard('{/Control}');
    await new Promise((resolve) => setTimeout(resolve, OPEN_DELAY * 2));
    expect(opened).toHaveLength(3);
    // The keys: the file the selection moves to, a moment later.
    await userEvent.click(row('/r/dist'));
    await userEvent.keyboard('{ArrowDown}');
    expect(opened).toHaveLength(3);
    await expect.poll(() => opened.length).toBe(4);
    expect([opened.at(-1)?.id, focused.at(-1)]).toEqual(['/r/README.md', false]);
    // Not while the tree hasn't the focus.
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    void selectInTree('/r/src/main.ts', SAMPLES);
    await expect.poll(() => selected('/r/src/main.ts')).toBe('true');
    await new Promise((resolve) => setTimeout(resolve, OPEN_DELAY * 2));
    expect(opened).toHaveLength(4);
  });

  it('preview a file on a click with Enable Preview Tab, and as the selection moves', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    commands.execute('project.previewTab');
    await userEvent.click(row('/r/dist'));
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(() => previewed).toEqual([{ id: '/r/README.md', title: 'README.md' }]);
    // As WebStorm's: the same with Open Files with Single Click, and a double click opens it.
    commands.execute('project.openFilesWithSingleClick');
    await userEvent.dblClick(row('/r/README.md'));
    expect([previewed.length, opened.length, focused]).toEqual([2, 1, [true]]);
  });

  it('open and close a folder on a click, with Open Directories with Single Click', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    commands.execute('project.openDirectoriesWithSingleClick');
    // Open from the test before (each environment keeps its tree): closed, then open again.
    await expect.poll(rows).toContain('main.ts');
    await userEvent.click(row('/r/src'));
    await expect.poll(rows).not.toContain('main.ts');
    await userEvent.click(row('/r/src'));
    await expect.poll(rows).toContain('main.ts');
  });
});
