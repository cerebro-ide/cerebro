import '../src/playground.css';
import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { RELOAD_EVERY } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { setFileStatuses } from '../src/file-status.js';
import { fileProblems } from '../src/problems.js';
import { globalSettings } from '../src/settings.js';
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
import { nestFiles } from '../src/project-view.js';
import { FakeHost, project, fileIcons } from './fakes.js';

/** The host's folders, as it lists them. */
const folders: Record<string, FileNode[]> = {
  '/r': [
    { path: '/r/dist', name: 'dist', kind: 'directory', ignored: true },
    { path: '/r/src', name: 'src', kind: 'directory' },
    { path: '/r/README.md', name: 'README.md', kind: 'file' },
  ],
  '/r/src': [{ path: '/r/src/main.ts', name: 'main.ts', kind: 'file' }],
};
const host = new FakeHost({
  'fs.list': ({ path }: { path: string }) => folders[path] ?? [],
  'scratches.folder': () => '/data/scratches',
});
const SAMPLES = ['src/main.ts', 'README.md', 'src/lib/x.ts', 'src/lib/x.js', 'docs/', 'src/a.ts'];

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
    await expect.poll(rows).toEqual(['r/r', 'dist', 'src', 'README.md', 'Scratches and Consoles']);
    expect(fileIcons()).toEqual(['folder', 'folder', 'folder', 'markdown']);
    expect(host.params('fs.list')).toEqual([{ path: '/r', compact: true }]);
    const root = row('/r').querySelector('.playground-project__root') as Element;
    expect([root.textContent, getComputedStyle(root).fontWeight]).toEqual(['r', '600']);
    expect(row('/r').querySelector('.playground-project__location')?.textContent).toBe('/r');
    expect(row('/r/dist').querySelector('.playground-change--ignored')?.textContent).toBe('dist');
    await userEvent.dblClick(row('/r/src'));
    await expect
      .poll(rows)
      .toEqual(['r/r', 'dist', 'src', 'main.ts', 'README.md', 'Scratches and Consoles']);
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

  it('has a changed file’s name in the colour of its change, and its folders’ where asked for', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('main.ts');
    const modified = () =>
      [...document.querySelectorAll('.playground-change--modified')].map((m) => m.textContent);
    setFileStatuses('/r', [
      { path: 'src/main.ts', status: 'modified' },
      { path: 'dist/out.js', status: 'modified' },
    ]);
    expect(modified()).toEqual(['main.ts']);
    globalSettings.layers.global.set('vcs.changedFolders', true);
    // One git ignores is in that colour all the same.
    expect(modified()).toEqual(['r', 'src', 'main.ts']);
    globalSettings.layers.global.set('vcs.changedFolders', false);
    setFileStatuses('/r', []);
    expect(modified()).toEqual([]);
  });

  it('marks a file with errors, and the folders it’s in, with the error’s wave', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    // As the test before left it: src open.
    await expect
      .poll(rows)
      .toEqual(['r/r', 'dist', 'src', 'main.ts', 'README.md', 'Scratches and Consoles']);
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
      .toEqual(['r/r', 'dist', 'src', 'main.ts', 'README.md', 'Scratches and Consoles']);
    workspace.activate('/s');
    await expect.poll(rows).toEqual(['s', 'docs', 'src', 'lib', 'a.ts', 'main.ts', 'README.md']);
    // Closed, it hides them all.
    await userEvent.dblClick(row('/s'));
    await expect.poll(rows).toEqual(['s']);
    await userEvent.dblClick(row('/s'));
    // One nested under another, in the folder closed.
    expect(await selectInTree('src/lib/x.js', SAMPLES)).toBe(true);
    await expect.poll(rows).toContain('x.js');
    expect(row('src/lib/x.js').getAttribute('aria-level')).toBe('5');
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

describe('External Files', () => {
  it('lists the files open from outside the worktree, while there are any, and selects one', async () => {
    const env = workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('Scratches and Consoles');
    expect(rows()).not.toContain('External Files');
    const closeAll = () => {
      const { id, tabs } = env.editor.activeGroup;
      for (const tab of [...tabs]) env.editor.close(id, tab.id);
    };
    // Not one of the worktree's, a scratch file, nor a tab of anything but a file.
    for (const id of ['/r/README.md', '/data/scratches/scratch.ts', 'untitled-1', '/etc/hosts']) {
      env.editor.open({ id, title: id });
    }
    await expect.poll(() => rows().slice(-2)).toEqual(['External Files', 'Scratches and Consoles']);
    await userEvent.dblClick(row('external-files'));
    await expect.poll(rows).toContain('hosts/etc');
    env.editor.open({ id: 'C:/notes.txt', title: 'notes.txt' });
    expect(await selectInTree('C:/notes.txt', SAMPLES)).toBe(true);
    await expect.poll(() => selected('C:/notes.txt')).toBe('true');
    expect(rows()).toContain('notes.txtC:');
    await userEvent.dblClick(row('/etc/hosts'));
    expect(opened).toEqual([{ id: '/etc/hosts', title: 'hosts' }]);
    host.answers['scratches.folder'] = () => null;
    closeAll();
    await expect.poll(rows).not.toContain('External Files');
    env.editor.open({ id: '/etc/hosts', title: 'hosts' });
    await expect.poll(rows).toContain('External Files');
    closeAll();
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

const commands = new CommandRegistry();
const registry = new MenuRegistry();
setupProjectOptions({ commands, menus: registry });

describe('the Options menu’s Appearance choices', () => {
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((one) => one.textContent === label) as Element;

  it('come after Behavior’s, with Sort By’s in a menu of their own', () => {
    expect(registry.entries('project/options').slice(5)).toEqual([
      { heading: 'Appearance' },
      { command: 'project.compactFolders' },
      { command: 'project.ignoredFiles' },
      { command: 'project.scratches' },
      { command: 'project.fileDetails' },
      { command: 'project.fileNesting' },
      { submenu: 'project/sortBy', label: 'Sort By' },
    ]);
    const sorts = registry.entries('project/sortBy') as { command: string }[];
    expect(
      sorts.map(({ command }) => [commands.get(command)?.label, commands.isChecked(command)]),
    ).toEqual([
      ['Name', true],
      ['Type', false],
      ['Modification Time (Newest First)', false],
      ['Modification Time (Oldest First)', false],
      ['Folders Always on Top', true],
    ]);
  });

  it('nest files, one with others opening as any, its arrow showing them; the rules changed', async () => {
    const files = folders['/r/src'] as FileNode[];
    folders['/r/src'] = ['main.js', 'main.ts'].map((name) => ({
      path: `/r/src/${name}`,
      name,
      kind: 'file',
    }));
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    window.dispatchEvent(new Event('focus'));
    await expect.poll(rows).toContain('src');
    // Selected from outside: through the one it's under.
    expect(await selectInTree('/r/src/main.js', SAMPLES)).toBe(true);
    await expect.poll(rows).toEqual(expect.arrayContaining(['main.ts', 'main.js']));
    expect(row('/r/src/main.js').getAttribute('aria-level')).toBe('4');
    expect(await selectInTree('/r/src/none.js', SAMPLES)).toBe(false);
    // A nested file's errors show on the one it's under too.
    const at = { line: 0, column: 0 };
    fileProblems.set('/r/src/main.js', [{ from: at, to: at, message: 'x', severity: 'error' }]);
    await expect
      .poll(() => row('/r/src/main.ts').querySelector('.playground-problem-file'))
      .not.toBeNull();
    fileProblems.delete('/r/src/main.js');
    await userEvent.dblClick(row('/r/src/main.ts'));
    expect(opened).toEqual([{ id: '/r/src/main.ts', title: 'main.ts' }]);
    await userEvent.click(
      row('/r/src/main.ts').querySelector('.cerebro-tree-row__arrow') as Element,
    );
    await expect.poll(rows).not.toContain('main.js');
    // Cancelled: as it was. Off: side by side.
    void commands.execute('project.fileNesting');
    await expect.poll(() => button('Cancel')).toBeDefined();
    await userEvent.click(button('Cancel'));
    expect(rows()).not.toContain('main.js');
    void commands.execute('project.fileNesting');
    await expect.poll(() => button('OK')).toBeDefined();
    await userEvent.click(document.querySelector('input[type="checkbox"]') as Element);
    await userEvent.click(button('OK'));
    await expect
      .poll(() => document.querySelector('[data-key="/r/src/main.js"]')?.getAttribute('aria-level'))
      .toBe('3');
    nestFiles.set(true);
    folders['/r/src'] = files;
    commands.execute('project.sortBy.name');
    await expect.poll(rows).not.toContain('main.js');
  });

  it('show a folder with nothing but another in it as one row with it', async () => {
    const top = folders['/r'] as FileNode[];
    const inner = { path: '/r/a/b', name: 'b', kind: 'directory' as const };
    folders['/r'] = [...top, { ...inner, above: 'a' }];
    folders['/r/a/b'] = [{ path: '/r/a/b/c.ts', name: 'c.ts', kind: 'file' }];
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    // By its name as shown, among the others.
    commands.execute('project.ignoredFiles');
    await expect.poll(rows).toContain('a/b');
    expect(rows().indexOf('a/b')).toBeLessThan(rows().indexOf('src'));
    // A file in it is found through it.
    expect(await selectInTree('/r/a/b/c.ts', SAMPLES)).toBe(true);
    await expect.poll(() => selected('/r/a/b/c.ts')).toBe('true');
    commands.execute('project.ignoredFiles');
    // Turned off, each is a row of its own.
    folders['/r'] = [...top, { path: '/r/a', name: 'a', kind: 'directory' }];
    folders['/r/a'] = [inner];
    host.asked.length = 0;
    commands.execute('project.compactFolders');
    await expect.poll(rows).toContain('a');
    expect(host.params('fs.list')).toContainEqual({ path: '/r' });
    commands.execute('project.compactFolders');
    folders['/r'] = top;
    delete folders['/r/a'];
    delete folders['/r/a/b'];
  });

  it('show each file’s time and size, asked of the host only then; hide scratches', async () => {
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    mount();
    await expect.poll(rows).toContain('README.md');
    expect(host.params('fs.list')).not.toContainEqual({ path: '/r', details: true, compact: true });
    const top = folders['/r'] as FileNode[];
    folders['/r'] = top.map((one) =>
      one.name === 'README.md' ? { ...one, size: 1200, modified: 0 } : one,
    );
    commands.execute('project.fileDetails');
    await expect.poll(() => row('/r/README.md').textContent).toMatch(/^README\.md.*70.*, 1\.2 KB$/);
    expect(host.params('fs.list')).toContainEqual({ path: '/r', details: true, compact: true });
    commands.execute('project.fileDetails');
    await expect.poll(rows).toContain('README.md');
    folders['/r'] = top;
    commands.execute('project.scratches');
    await expect.poll(rows).not.toContain('Scratches and Consoles');
    commands.execute('project.scratches');
    await expect.poll(rows).toContain('Scratches and Consoles');
  });
});

describe('the Options menu’s Behavior choices', () => {
  const ids = [
    'project.previewTab',
    'project.openFilesWithSingleClick',
    'project.openDirectoriesWithSingleClick',
    'project.alwaysSelectOpened',
  ];

  it('are IntelliJ’s, in its order and words, off to start with, kept if storage allows', () => {
    expect(registry.entries('project/options').slice(0, 5)).toEqual([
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
    await userEvent.click(row('scratches-and-consoles'));
    await userEvent.keyboard('{ArrowUp}');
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
    await userEvent.click(row('scratches-and-consoles'));
    await userEvent.keyboard('{ArrowUp}');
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
