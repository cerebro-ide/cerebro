import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '@cerebro-ide/jsx';
import { CodeEditor, EditorDocument } from '@cerebro-ide/ui-editor';
import { keepEncoding } from '../src/chosen-encodings.js';
import { documentFor, saveFiles } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { setupHistory } from '../src/history.js';
import { projectTarget } from '../src/project.js';
import {
  answer,
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  menuItem,
  menuItems,
  press,
  project,
} from './fakes.js';

vi.mock('../src/project.js', { spy: true });

/** A file of several lines, as it is; its middle two are the ones asked about. */
const NOW = 'top\nnew\nA2\nB\nend\n';
/** The file's versions, the latest first, and their texts. */
const REVISIONS = [
  { commit: 'c2', time: Date.UTC(2026, 9, 2, 10), label: 'Replace in Files', put: false },
  { commit: 'c1', time: Date.UTC(2026, 9, 1, 9), label: 'Before the refactor', put: true },
  { commit: 'c0', time: Date.UTC(2026, 9, 1, 8), label: 'Created', put: false },
];
const TEXTS: Record<string, string | null> = { c2: 'two\n', c1: 'one\n', c0: null };
let revisions = REVISIONS;
/** The worktree's last changes. */
let recent: unknown[] = [];
/** Whether the folder's files were put back. */
let putBack = false;
let failing: string | undefined;
let recorded: () => Promise<void> = () => Promise.resolve();
/** Records held back, by `hold`, until released. */
const held: (() => void)[] = [];
const hold = () => {
  recorded = () => new Promise((resolve) => held.push(resolve));
};
const release = () => {
  for (const resolve of held.splice(0)) resolve();
};
const host = new FakeHost({
  'history.record': () => recorded(),
  'history.file': () => {
    if (failing === 'history.file') throw new Error('not a repository');
    return revisions;
  },
  'history.recent': () => recent,
  'history.search': async ({ query }: { query: string }) => {
    if (query === 'slow') await new Promise<void>((resolve) => held.push(resolve));
    if (query === 'broken') throw new Error('no grep');
    return query === 'one' ? ['c1'] : [];
  },
  'history.text': ({ commit }: { commit: string }) => {
    if (commit === 'broken') throw new Error('gone');
    return { text: TEXTS[commit] };
  },
  'git.applyChanges': () => {
    if (failing === 'git.applyChanges') throw new Error('patch does not apply');
    return null;
  },
  'history.revert': () => {
    if (failing === 'history.revert') throw new Error('locked');
    return null;
  },
  // A folder's files changed since a version: none since the latest.
  'history.folderChanges': ({ commit }: { commit: string }) =>
    commit === 'c2' || putBack
      ? []
      : [
          { path: 'lib/y.ts', from: 'src/y.ts', status: 'renamed' },
          { path: 'src/a.ts', status: 'modified' },
        ],
  'history.revertFolder': () => {
    if (failing === 'history.revertFolder') throw new Error('locked');
    putBack = true;
    return null;
  },
  'editorconfig.of': () => null,
  'fs.write': () => {
    if (failing === 'fs.write') throw new Error('disk full');
    return null;
  },
  'history.label': () => {
    if (failing === 'history.label') throw new Error('full');
    return null;
  },
  'fs.read': ({ path }: { path: string }) => {
    if (path.endsWith('gone.ts')) throw new Error('ENOENT');
    if (path.endsWith('lines.ts')) return { text: NOW };
    return { text: 'three\n' };
  },
});

const commands = new CommandRegistry();
const menus = new MenuRegistry();
let activeTab: string | undefined = '/r/src/a.ts';

beforeAll(() => {
  // Only the interval: the dialogs' and editors' own timers run as they do.
  vi.useFakeTimers({ toFake: ['setInterval'] });
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  setupHistory({ commands, menus }, { activeTab: () => activeTab });
});

afterEach(async () => {
  release();
  await closeAll();
  host.asked.length = 0;
  revisions = REVISIONS;
  failing = undefined;
  putBack = false;
  recorded = () => Promise.resolve();
  activeTab = '/r/src/a.ts';
  vi.mocked(projectTarget).mockReturnValue(undefined);
  useProjects([project('/r', host)]);
  vi.restoreAllMocks();
});

const when = (time: number) =>
  new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'medium' });
const versions = () =>
  [...document.querySelectorAll('.playground-history__revision')].map((v) => v.textContent);
const selected = () =>
  document.querySelector('.playground-history__revision--selected')?.getAttribute('data-commit');
const revision = (commit: string) =>
  document.querySelector(`[data-commit="${commit}"]`) as HTMLElement;
/** The diff's editors' texts, left then right. */
const diff = () =>
  [...document.querySelectorAll('.playground-history__diff *')]
    .map((e) => e.shadowRoot)
    .filter((root) => root !== null)
    .flatMap((root) => [...root.querySelectorAll('.cm-content')].map((c) => c.textContent));

describe('Local History', () => {
  it('is in the File menu, and the editor’s and its tabs’, with Show History and Put Label', () => {
    for (const menu of ['main/file', 'editor/content', 'editor/tab']) {
      expect(menus.entries(menu)).toContainEqual(
        expect.objectContaining({ submenu: 'localHistory', label: 'Local &History' }),
      );
    }
    expect(menus.entries('localHistory').map((e) => 'command' in e && e.command)).toEqual([
      'history.show',
      'history.showForSelection',
      'history.putLabel',
    ]);
  });

  it('shows a file’s history: its tab’s, a diff tab’s, or the active editor’s, in the worktree', () => {
    expect(commands.isEnabled('history.show')).toBe(true);
    expect(commands.isEnabled('history.show', { group: 'g', tab: 'diff:src/b.ts' })).toBe(true);
    expect(commands.isEnabled('history.show', { group: 'g', tab: '/elsewhere/b.ts' })).toBe(false);
    activeTab = undefined;
    expect(commands.isEnabled('history.show')).toBe(false);
    // Not without a host, or git.
    useProjects([project('/r', undefined)]);
    expect(commands.isEnabled('history.show', { group: 'g', tab: '/r/a.ts' })).toBe(false);
    expect(commands.isEnabled('history.putLabel')).toBe(false);
    useProjects([{ ...project('/r', host), git: false }]);
    expect(commands.isEnabled('history.show', { group: 'g', tab: '/r/a.ts' })).toBe(false);
    expect(commands.isEnabled('history.putLabel')).toBe(false);
  });

  it('lists the versions, the latest first and selected, each compared with the file now', async () => {
    hold();
    commands.execute('history.show');
    // What changed outside Cerebro is recorded first, so it's listed.
    await expect.poll(() => host.params('history.record')).toEqual([{ path: '/r' }]);
    expect(host.params('history.file')).toEqual([]);
    release();
    await dialog();
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toContain(
      'Local History: a.ts',
    );
    expect(host.params('history.file')).toEqual([{ path: '/r', file: 'src/a.ts' }]);
    expect(versions()).toEqual(REVISIONS.map((r) => `${when(r.time)}${r.label}`));
    expect(document.querySelector('.playground-history__label--put')?.textContent).toBe(
      'Before the refactor',
    );
    expect(selected()).toBe('c2');
    await expect.poll(diff).toEqual(['two', 'three']);
    await userEvent.click(revision('c1'));
    expect(selected()).toBe('c1');
    await expect.poll(diff).toEqual(['one', 'three']);
    // A version where the file wasn't is empty; each version is read once. In the encoding chosen.
    keepEncoding('/r/src/a.ts', 'windows-1255');
    await userEvent.click(revision('c0'));
    await expect.poll(diff).toEqual(['', 'three']);
    keepEncoding('/r/src/a.ts', 'utf-8');
    await userEvent.click(revision('c1'));
    await expect.poll(diff).toEqual(['one', 'three']);
    expect(host.params('history.text')).toEqual(
      ['c2', 'c1', 'c0'].map((commit) => ({
        path: '/r',
        file: 'src/a.ts',
        commit,
        ...(commit === 'c0' ? { chosen: 'windows-1255' } : {}),
      })),
    );
    await press('Close');
    expect(host.params('history.revert')).toEqual([]);
  });

  it('lists the versions with a text searched for, the first of them selected', async () => {
    commands.execute('history.show');
    await dialog();
    const field = document.querySelector('.playground-history__search') as HTMLElement;
    const search = async (text: string) => {
      await userEvent.clear(field);
      if (text !== '') await userEvent.type(field, text);
    };
    const all = versions();
    // An answer that comes after more is typed isn't shown.
    await search('slow');
    await expect.poll(() => held).toHaveLength(1);
    await search('one');
    await expect.poll(versions).toEqual([all[1]]);
    release();
    expect(selected()).toBe('c1');
    await expect.poll(diff).toEqual(['one', 'three']);
    expect(host.params('history.search').at(-1)).toEqual({
      path: '/r',
      file: 'src/a.ts',
      query: 'one',
    });
    expect(versions()).toEqual([all[1]]);
    // Emptied: all of them again, the one selected as it was.
    await search('');
    await expect.poll(versions).toEqual(all);
    expect(selected()).toBe('c1');
    await search('nowhere');
    await expect.poll(dialogText).toContain('No versions with it');
    expect(selected()).toBeUndefined();
    await search('broken');
    await expect.poll(dialogText).toContain('Couldn’t search: no grep');
    await search('');
    await expect.poll(selected).toBe('c2');
    await press('Close');
    // A folder's; the worktree's top as git names it.
    vi.mocked(projectTarget).mockReturnValue({ path: '/r', name: 'r', kind: 'directory' });
    commands.execute('history.show');
    await dialog();
    await userEvent.type(
      document.querySelector('.playground-history__search') as HTMLElement,
      'one',
    );
    await expect
      .poll(() => host.params('history.search').at(-1))
      .toEqual({ path: '/r', file: '.', query: 'one' });
  });

  it('reads a version from before a rename under the file’s name then', async () => {
    revisions = [{ ...REVISIONS[1], name: 'old/a.ts' } as (typeof REVISIONS)[0]];
    commands.execute('history.show');
    await dialog();
    await expect.poll(diff).toEqual(['one', 'three']);
    expect(host.params('history.text')).toEqual([{ path: '/r', file: 'old/a.ts', commit: 'c1' }]);
  });

  it('shows a Project view folder’s versions, its files changed since each, and reverts them all', async () => {
    vi.mocked(projectTarget).mockReturnValue({ path: '/r/src', name: 'src', kind: 'directory' });
    expect(commands.isEnabled('history.show')).toBe(true);
    commands.execute('history.show');
    await dialog();
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toContain(
      'Local History: src',
    );
    expect(host.params('history.file')).toEqual([{ path: '/r', file: 'src' }]);
    const files = () =>
      [...document.querySelectorAll('.playground-history__change')].map((f) => f.textContent);
    expect(await dialogText()).toContain('No changes since');
    await userEvent.click(revision('c1'));
    await expect.poll(files).toEqual(['src/y.ts → lib/y.ts', 'src/a.ts']);
    expect(host.params('history.folderChanges')).toEqual([
      { path: '/r', folder: 'src', commit: 'c2' },
      { path: '/r', folder: 'src', commit: 'c1' },
    ]);
    // The first is compared: a renamed file read under its name then.
    await expect.poll(diff).toEqual(['one', 'three']);
    expect(host.params('history.text').at(-1)).toEqual({
      path: '/r',
      file: 'src/y.ts',
      commit: 'c1',
    });
    expect(host.params('fs.read').at(-1)).toEqual({ path: '/r/lib/y.ts' });
    await userEvent.click(
      document.querySelector('.playground-history__change[data-path="src/a.ts"]') as HTMLElement,
    );
    await expect.poll(() => host.params('fs.read').at(-1)).toEqual({ path: '/r/src/a.ts' });
    await press('Revert');
    await expect
      .poll(() => host.params('history.revertFolder'))
      .toEqual([{ path: '/r', folder: 'src', commit: 'c1' }]);
  });

  it('reverts one of a folder’s files alone, from its menu, and lists what’s left', async () => {
    vi.mocked(projectTarget).mockReturnValue({ path: '/r/src', name: 'src', kind: 'directory' });
    expect(commands.isEnabled('history.revertSelection')).toBe(false);
    commands.execute('history.show');
    await dialog();
    // A version has none: it's Revert's.
    await userEvent.click(revision('c1'), { button: 'right' });
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    await userEvent.click(revision('c1'));
    const file = () => document.querySelector('.playground-history__change[data-path="src/a.ts"]');
    const choose = async () => {
      await expect.poll(file).not.toBeNull();
      await userEvent.click(file() as HTMLElement, { button: 'right' });
      expect(await menuItems()).toEqual(['Revert Selection']);
      expect(file()?.getAttribute('aria-selected')).toBe('true');
      await userEvent.click(menuItem('Revert Selection'));
    };
    failing = 'history.revertFolder';
    await choose();
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
    expect(document.body.textContent).toContain('Couldn’t Revert');
    await userEvent.keyboard('{Escape}');
    failing = undefined;
    await choose();
    await expect.poll(dialogText).toContain('No changes since');
    expect(host.params('history.revertFolder').at(-1)).toEqual({
      path: '/r',
      folder: 'src/a.ts',
      commit: 'c1',
    });
  });

  it('shows the worktree’s top as a folder, and not a group’s node or a folder elsewhere', async () => {
    vi.mocked(projectTarget).mockReturnValue({ path: '/r', name: 'r', kind: 'directory' });
    commands.execute('history.show');
    await dialog();
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toContain(
      'Local History: r',
    );
    // As git names the top.
    expect(host.params('history.file')).toEqual([{ path: '/r', file: '.' }]);
    await press('Close');
    vi.mocked(projectTarget).mockReturnValue({ path: '/r/g', name: 'g', kind: 'group' });
    expect(commands.isEnabled('history.show')).toBe(false);
    vi.mocked(projectTarget).mockReturnValue({ path: '/else/src', name: 'src', kind: 'directory' });
    expect(commands.isEnabled('history.show')).toBe(false);
    vi.mocked(projectTarget).mockReturnValue(null);
    expect(commands.isEnabled('history.show')).toBe(false);
  });

  it('lists the worktree’s recent changes, each file as it was before and after; puts one back', async () => {
    const modified = (path: string) => ({ path, status: 'modified' });
    recent = [
      {
        commit: 'c2',
        before: 'c1',
        time: REVISIONS[0]?.time,
        label: 'External change',
        changes: [modified('src/a.ts'), modified('b.ts'), modified('c.ts')],
      },
      {
        commit: 'c1',
        before: 'c0',
        time: REVISIONS[1]?.time,
        label: '',
        changes: [{ path: 'lib/y.ts', from: 'x.ts', status: 'renamed' }],
      },
      {
        commit: 'c0',
        before: 'c1',
        time: REVISIONS[2]?.time,
        label: 'Delete',
        changes: [{ path: 'z.ts', status: 'deleted' }],
      },
    ];
    commands.execute('history.recentChanges');
    const all = (selector: string) => [
      ...document.querySelectorAll<HTMLElement>(`.cerebro-dialog ${selector}`),
    ];
    const texts = (selector: string) => all(selector).map((e) => e.textContent);
    await expect
      .poll(() => texts('.playground-history__label'))
      .toEqual(['a.ts, b.ts and 1 more · External change', 'y.ts', 'z.ts · Delete']);
    // Changes made outside Cerebro are recorded first.
    expect(host.asked.map((a) => a.method).slice(0, 2)).toEqual([
      'history.record',
      'history.recent',
    ]);
    await expect.poll(() => texts('.playground-history__change')).toHaveLength(3);
    const asked = (commit: string, file: string) => ({ path: '/r', file, commit });
    await expect
      .poll(() => host.params('history.text'))
      .toEqual([asked('c1', 'src/a.ts'), asked('c2', 'src/a.ts')]);
    await userEvent.click(all('.playground-history__revision')[1] as HTMLElement);
    await expect.poll(() => texts('.playground-history__change')).toEqual(['x.ts → lib/y.ts']);
    await expect
      .poll(() => host.params('history.text').slice(2))
      .toEqual([asked('c0', 'x.ts'), asked('c1', 'lib/y.ts')]);
    await userEvent.click(all('.playground-history__change')[0] as HTMLElement, {
      button: 'right',
    });
    await menuItems();
    await userEvent.click(menuItem('Revert Selection'));
    await expect
      .poll(() => host.params('history.revertFolder'))
      .toEqual([{ path: '/r', folder: 'lib/y.ts', commit: 'c0' }]);
    // Gone after it: empty.
    await userEvent.click(all('.playground-history__revision')[2] as HTMLElement);
    await expect.poll(() => host.params('history.text').at(-1)).toEqual(asked('c0', 'z.ts'));
    await closeAll();
    recent = [];
    commands.execute('history.recentChanges');
    await expect.poll(() => texts('.playground-history__none')).toEqual(['No local history yet']);
  });

  it('undoes a recent change alone, or a file’s part of it, and lists what that changed', async () => {
    const time = REVISIONS[0]?.time;
    const moved = { path: 'lib/y.ts', from: 'x.ts', status: 'renamed' };
    const wrong = {
      commit: 'c1',
      before: 'c0',
      time,
      label: '',
      changes: [{ path: 'src/a.ts', status: 'modified' }, moved],
    };
    const later = { ...wrong, commit: 'c2', before: 'c1', label: 'Later', changes: [moved] };
    recent = [later, wrong];
    commands.execute('history.recentChanges');
    await dialog();
    await expect.poll(() => revision('c1')).not.toBeNull();
    const undo = async (on: Element, items: string[]) => {
      await userEvent.click(on, { button: 'right' });
      expect(await menuItems()).toEqual(items);
      await userEvent.click(menuItem('Undo This Change Only'));
    };
    // What undid it is a change too.
    const undone = { ...later, commit: 'c3', before: 'c2', label: 'Rollback' };
    recent = [undone, later, wrong];
    await undo(revision('c1'), ['Undo This Change Only']);
    const range = { path: '/r', from: 'c0', to: 'c1', reverse: true };
    await expect
      .poll(() => host.params('git.applyChanges'))
      .toEqual([{ ...range, files: ['src/a.ts', 'x.ts', 'lib/y.ts'] }]);
    await expect
      .poll(() => document.querySelector('.playground-history__label')?.textContent)
      .toContain('Rollback');
    expect(revision('c1').getAttribute('aria-selected')).toBe('true');
    // One file's part; it isn't there to undo any more.
    failing = 'git.applyChanges';
    const file = () => document.querySelector('.playground-history__change[data-path="lib/y.ts"]');
    await expect.poll(file).not.toBeNull();
    await undo(file() as Element, ['Revert Selection', 'Undo This Change Only']);
    await expect
      .poll(() => host.params('git.applyChanges').at(-1))
      .toEqual({ ...range, files: ['x.ts', 'lib/y.ts'] });
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
    expect(document.body.textContent).toContain('patch does not apply');
    failing = undefined;
    await closeAll();
    recent = [];
  });

  it('says there’s no history yet, and compares a deleted file, or a version unread, as empty', async () => {
    revisions = [];
    commands.execute('history.show', { group: 'g', tab: '/r/gone.ts' });
    expect(await dialogText()).toBe('No local history yet');
    const revert = [...(await dialog()).querySelectorAll('button')].find(
      (b) => b.textContent === 'Revert',
    ) as HTMLButtonElement;
    expect(revert.disabled).toBe(true);
    await press('Close');
    revisions = [{ commit: 'broken', time: 0, label: 'x', put: false }];
    commands.execute('history.show', { group: 'g', tab: '/r/gone.ts' });
    await dialog();
    await expect.poll(diff).toEqual(['', '']);
  });

  it('reverts the file to the version selected, and reads the files again', async () => {
    commands.execute('history.show', { group: 'g', tab: 'diff:src/b.ts' });
    await dialog();
    await userEvent.click(revision('c1'));
    await press('Revert');
    await expect
      .poll(() => host.params('history.revert'))
      .toEqual([{ path: '/r', file: 'src/b.ts', commit: 'c1' }]);
  });

  it('says why it couldn’t read the history, or revert', async () => {
    failing = 'history.file';
    commands.execute('history.show');
    expect(await dialogText()).toBe('not a repository');
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toContain(
      'Couldn’t Read the History',
    );
    await press('Close');
    failing = 'history.revert';
    commands.execute('history.show');
    await dialog();
    await press('Revert');
    expect(await dialogText()).toBe('locked');
  });

  it('puts a label on the files, by a name typed', async () => {
    commands.execute('history.putLabel');
    const field = await answer('');
    await expect.poll(() => document.activeElement).toBe(field);
    const ok = [...(await dialog()).querySelectorAll('button')].find(
      (b) => b.textContent === 'OK',
    ) as HTMLButtonElement;
    await userEvent.type(field, '   ');
    expect(ok.disabled).toBe(true);
    await userEvent.type(field, ' Before release ');
    await press('OK');
    await expect
      .poll(() => host.params('history.label'))
      .toEqual([{ path: '/r', label: 'Before release' }]);
    commands.execute('history.putLabel');
    await answer('x');
    await press('Cancel');
    failing = 'history.label';
    commands.execute('history.putLabel');
    await answer('x');
    await press('OK');
    expect(await dialogText()).toBe('full');
    expect(host.params('history.label')).toHaveLength(2);
  });

  it('records changes made outside Cerebro when the window gets the focus, and now and then', async () => {
    hold();
    window.dispatchEvent(new Event('focus'));
    // Not again while it's under way.
    window.dispatchEvent(new Event('focus'));
    expect(host.params('history.record')).toEqual([{ path: '/r' }]);
    await expect.poll(() => held.length).toBe(1);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.advanceTimersByTime(30_000);
    expect(host.params('history.record')).toHaveLength(1);
    focused.mockReturnValue(true);
    recorded = () => Promise.reject(new Error('busy'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.advanceTimersByTime(30_000);
    expect(host.params('history.record')).toHaveLength(2);
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Recording the Local History failed');
    // Not without a host.
    useProjects([project('/r', undefined)]);
    window.dispatchEvent(new Event('focus'));
    expect(host.params('history.record')).toHaveLength(2);
  });

  describe('for a selection', () => {
    const FILE = '/r/src/lines.ts';
    const at = (commit: string, label: string, name?: string) => ({
      commit,
      time: Date.UTC(2026, 9, 1),
      label,
      put: false,
      ...(name === undefined ? {} : { name }),
    });
    const labels = () =>
      [...document.querySelectorAll('.playground-history__label')].map((v) => v.textContent);
    const note = () => document.querySelector('.playground-history__none')?.textContent;
    const error = async (title: string) => {
      await expect
        .poll(() => document.querySelector('.cerebro-dialog__title')?.textContent)
        .toContain(title);
      return dialogText();
    };
    let doc: EditorDocument;
    let dispose = () => {};

    beforeEach(async () => {
      activeTab = FILE;
      revisions = [
        at('s4', 'Line above'),
        at('s3', 'Turn 2'),
        at('s2', 'Elsewhere'),
        at('s1', 'Turn 1', 'src/old.ts'),
        at('s0', 'Created', 'src/old.ts'),
        at('s-', 'Before it', 'src/old.ts'),
      ];
      Object.assign(TEXTS, {
        s4: NOW,
        s3: 'top\nA2\nB\nend\n',
        s2: 'top\nA\nB\nend, now\n',
        s1: 'top\nA\nB\nend\n',
        s0: 'top\nend\n',
        's-': 'top\n',
      });
      doc = (await documentFor(FILE)) as EditorDocument;
      const container = document.createElement('div');
      document.body.append(container);
      const handle = render(() => <CodeEditor path={FILE} document={doc} />, container);
      dispose = () => {
        handle.dispose();
        container.remove();
      };
      const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
        .shadowRoot as ShadowRoot;
      await userEvent.click(root.querySelectorAll('.cm-line')[2] as HTMLElement);
      await userEvent.keyboard('{Home}{Shift>}{ArrowDown}{/Shift}');
    });
    afterEach(async () => {
      dispose();
      // As on disk again, for the test after.
      doc.changedOnDisk(NOW);
      failing = undefined;
      await saveFiles([FILE]);
    });

    it('is offered in the file’s own editor alone', () => {
      const shown = (c?: unknown) => commands.get('history.showForSelection')?.visible?.(c);
      expect(shown()).toBe(true);
      // Not from the tab's menu, nor with another file's tab active: the editor isn't its.
      expect(shown({ group: 'g', tab: FILE, tabMenu: true })).toBe(false);
      activeTab = '/r/src/a.ts';
      expect(shown()).toBe(false);
      activeTab = undefined;
      expect(shown()).toBe(false);
    });

    it('lists the versions that changed the lines, followed back, through a rename too', async () => {
      commands.execute('history.showForSelection');
      await dialog();
      // Not the line put above them, nor the change below them.
      await expect.poll(labels).toEqual(['Turn 2', 'Turn 1']);
      expect(selected()).toBe('s3');
      await expect
        .poll(() => document.querySelector('.playground-history__diff')?.textContent)
        .toBe('Contents are identical');
      const revert = [...document.querySelectorAll<HTMLButtonElement>('.cerebro-dialog button')];
      expect(revert.find((button) => button.textContent === 'Revert')?.disabled).toBe(true);
      await userEvent.click(revision('s1'));
      await expect.poll(diff).toEqual(['AB', 'A2B']);
      expect(note()).toBeUndefined();
      // Not read further back than where the lines weren't.
      expect(host.params('history.text').map((p) => (p as { commit: string }).commit)).toEqual([
        's4',
        's3',
        's2',
        's1',
        's0',
      ]);
      expect(host.params('history.text')).toContainEqual({
        path: '/r',
        file: 'src/old.ts',
        commit: 's1',
      });
    });

    it('puts back those lines alone, saved as a Revert', async () => {
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(labels).toHaveLength(2);
      await userEvent.click(revision('s1'));
      await press('Revert');
      await expect
        .poll(() => host.params('fs.write'))
        .toEqual([
          expect.objectContaining({
            path: FILE,
            text: 'top\nnew\nA\nB\nend\n',
            label: 'Revert',
          }),
        ]);
    });

    it('doesn’t revert in a file changed meanwhile, and says why, or why it couldn’t save', async () => {
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(labels).toHaveLength(2);
      await userEvent.click(revision('s1'));
      doc.changedOnDisk(`more\n${NOW}`);
      await press('Revert');
      expect(await error('Couldn’t Revert')).toBe(
        'The file has changed since its history was opened.',
      );
      expect(host.params('fs.write')).toEqual([]);
      await press('Close');
      failing = 'fs.write';
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(labels).toHaveLength(2);
      await userEvent.click(revision('s1'));
      await press('Revert');
      expect(await error('Couldn’t Revert')).toContain('disk full');
    });

    it('says when there’s none, and when the versions, or one of them, can’t be read', async () => {
      revisions = [];
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(note).toBe('No local history yet');
      expect(diff()).toEqual([]);
      await press('Close');
      revisions = [at('s3', 'Turn 2'), at('broken', 'Turn 1')];
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(note).toBe('Couldn’t read a version: gone');
      await press('Close');
      // One where the file wasn't, before.
      revisions = [at('s3', 'Turn 2'), at('c0', 'Deleted')];
      commands.execute('history.showForSelection');
      await dialog();
      await expect.poll(labels).toEqual(['Turn 2']);
      await press('Close');
      failing = 'history.file';
      commands.execute('history.showForSelection');
      expect(await error('Couldn’t Read the History')).toBe('not a repository');
    });
  });
});
