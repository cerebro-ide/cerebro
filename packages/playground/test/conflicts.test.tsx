import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { keepEncoding } from '../src/chosen-encodings.js';
import {
  describe as described,
  leftText,
  paneTitles,
  resolveConflicts,
  resolving,
  setupConflicts,
  unprocessedText,
  type Conflicts,
} from '../src/conflicts.js';
import { useProjects, workspace } from '../src/environments.js';
import { readState } from '../src/repository-state.js';
import { globalSettings } from '../src/settings.js';
import { closeAll, dialog, dialogText, FakeHost, popupItems, press, project } from './fakes.js';

describe('the Conflicts dialog’s words', () => {
  const files = [{ path: 'a.ts', yours: 'modified', theirs: 'modified' }] as Conflicts['files'];

  it('says what’s being merged, as IntelliJ’s', () => {
    expect(described({ operation: 'merge', files, yours: 'main', theirs: 'origin/main' })).toBe(
      'Merging branch origin/main into branch main',
    );
    expect(described({ operation: 'merge', files, theirs: 'feature' })).toBe(
      'Merging branch feature',
    );
    expect(
      described({
        operation: 'rebase',
        files,
        yours: 'feature',
        theirs: 'main',
        onto: 'abc1234',
        commit: { hash: 'def5678', author: 'Ido', message: 'Mine' },
      }),
    ).toBe(
      'Rebasing branch feature onto branch main, revision abc1234. Current commit def5678 made by Ido:\nMine',
    );
    expect(described({ operation: 'rebase', files, theirs: 'main' })).toBe(
      'Rebasing onto branch main',
    );
    expect(described({ operation: 'rebase', files, onto: 'abc1234' })).toBe(
      'Rebasing onto abc1234',
    );
    expect(described({ operation: 'rebase', files })).toBe('Rebasing onto ');
    expect(described({ files })).toBe('The following file has conflicts:');
    expect(described({ files: [...files, ...files] })).toBe('The following files have conflicts:');
  });

  it('titles the merge window’s sides, as IntelliJ’s', () => {
    expect(paneTitles({ operation: 'merge', files, yours: 'main', theirs: 'origin/main' })).toEqual(
      ['Changes from main', 'Changes from origin/main'],
    );
    expect(paneTitles({ operation: 'merge', files })).toEqual([
      'Changes from HEAD',
      'Changes from ',
    ]);
    expect(
      paneTitles({
        operation: 'rebase',
        files,
        yours: 'feature',
        theirs: 'main',
        commit: { hash: 'def5678', author: 'Ido', message: 'Mine' },
      }),
    ).toEqual(['Rebasing def5678 from feature', 'Already rebased commits and commits from main']);
    expect(paneTitles({ operation: 'rebase', files })).toEqual([
      'Rebasing  from HEAD',
      'Already rebased commits',
    ]);
    expect(paneTitles({ files })).toEqual(['Local Changes', 'Changes put back']);
  });

  it('counts what’s left, and asks about it, as IntelliJ’s', () => {
    expect(leftText({ changes: 0, conflicts: 1 })).toBe('No changes, 1 conflict');
    expect(leftText({ changes: 2, conflicts: 0 })).toBe('2 changes, No conflicts');
    expect(unprocessedText({ changes: 0, conflicts: 1 })).toBe(
      'There is one conflict left unprocessed.',
    );
    expect(unprocessedText({ changes: 0, conflicts: 2 })).toBe(
      'There are 2 conflicts left unprocessed.',
    );
    expect(unprocessedText({ changes: 1, conflicts: 2 })).toBe(
      'There is one change and 2 conflicts left unprocessed.',
    );
    expect(unprocessedText({ changes: 3, conflicts: 0 })).toBe(
      'There are 3 changes left unprocessed.',
    );
  });
});

/** The files in conflict, as the host lists them: those resolved are taken out. */
const state = {
  files: [] as Conflicts['files'],
  revisions: {} as unknown,
  fail: undefined as Error | undefined,
};
const resolve = (paths: readonly string[]) => {
  state.files = state.files.filter((f) => !paths.includes(f.path));
};
const host = new FakeHost({
  'git.state': () => ({ conflicts: false }),
  'git.conflicts': () => ({
    operation: 'merge',
    yours: 'main',
    theirs: 'origin/main',
    files: state.files,
  }),
  'git.acceptSide': (p: { files: string[] }) => {
    if (state.fail) throw state.fail;
    resolve(p.files);
    return null;
  },
  'git.resolve': (p: { file: string }) => {
    resolve([p.file]);
    return null;
  },
  'git.mergeRevisions': () => state.revisions,
});
const commands = new CommandRegistry();
const menus = new MenuRegistry();
const services: MenuServices = { commands, menus, keymap: new Keymap('other') };

beforeAll(() => {
  useProjects([project('/r', host), project('/s', undefined)]);
  setupConflicts(services);
});

/** The files in conflict, to start with. */
const files: Conflicts['files'] = [
  { path: 'a.ts', yours: 'modified', theirs: 'modified' },
  { path: 'src/b.ts', yours: 'deleted', theirs: 'modified' },
  { path: 'src/c.ts', yours: 'modified', theirs: 'deleted' },
];

beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  state.files = [...files];
  // Changes a line apart: two, neither in conflict.
  state.revisions = { binary: false, base: 'a\nb\nc\n', yours: 'A\nb\nc\n', theirs: 'a\nb\nC\n' };
  state.fail = undefined;
  localStorage.removeItem('cerebro.conflicts.groupByDirectory');
});

afterEach(async () => {
  await closeAll();
  host.asked.length = 0;
  vi.restoreAllMocks();
});

const rows = async () =>
  [...(await dialog()).querySelectorAll('.playground-conflicts__row')].map((row) =>
    [...row.querySelectorAll('td')].map((cell) => cell.textContent),
  );
const row = async (name: string) =>
  [...(await dialog()).querySelectorAll<HTMLElement>('.playground-conflicts__row')].find((r) =>
    r.textContent.includes(name),
  ) as HTMLElement;
const selectedRows = () =>
  [...document.querySelectorAll('.playground-conflicts__row[aria-selected="true"]')].map(
    (r) => r.querySelector('td')?.textContent,
  );
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
    (b) => b.textContent === label,
  ) as HTMLButtonElement;
/** Clicks a button of the dialog given, by its label. */
const pressIn = async (dialog: Element, label: string) => {
  await userEvent.click(
    [...dialog.querySelectorAll<HTMLElement>('.cerebro-dialog__button')].find(
      (b) => b.textContent === label,
    ) as HTMLElement,
  );
};
/** The merge window, over the Conflicts dialog. */
const mergeWindow = async () => {
  await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
  await expect.poll(() => document.querySelector('.cerebro-editor-merge')).not.toBeNull();
  return document.querySelectorAll('.cerebro-dialog')[1] as HTMLElement;
};

describe('the Conflicts dialog', () => {
  it('lists the files and what each side did, under what’s being merged', async () => {
    const done = resolveConflicts('/r');
    expect(await dialogText()).toContain('Merging branch origin/main into branch main');
    const heads = [...(await dialog()).querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Name', 'Yours (main)', 'Theirs (origin/main)']);
    expect(await rows()).toEqual([
      ['a.ts', 'Modified', 'Modified'],
      ['b.tssrc', 'Deleted', 'Modified'],
      ['c.tssrc', 'Modified', 'Deleted'],
    ]);
    expect(selectedRows()).toEqual(['a.ts']);
    // Each row its own height, the list's room left below them; each cell's text on one line.
    const first = await row('a.ts');
    expect(first.getBoundingClientRect().height).toBeLessThan(30);
    const cells = [...first.querySelectorAll('td')].map((td) => td.getBoundingClientRect());
    expect(new Set(cells.map((cell) => cell.top)).size).toBe(1);
    expect(resolving.get()).toBe(true);
    await press('Close');
    expect(await done).toBe(false);
    expect(resolving.get()).toBe(false);
  });

  it('says what it’s told to over the list instead', async () => {
    void resolveConflicts('/r', 'Merge conflicts detected. Resolve them before continuing update.');
    expect(await dialogText()).toContain(
      'Merge conflicts detected. Resolve them before continuing update.',
    );
  });

  it('accepts a side for the files selected, and closes once none is left', async () => {
    const done = resolveConflicts('/r');
    await userEvent.click(await row('a.ts'));
    await userEvent.click(await row('c.ts'), { modifiers: ['Control'] } as never);
    await expect.poll(selectedRows).toEqual(['a.ts', 'c.tssrc']);
    await userEvent.click(button('Accept Theirs'));
    await expect.poll(rows).toEqual([['b.tssrc', 'Deleted', 'Modified']]);
    expect(host.params('git.acceptSide')).toEqual([
      { path: '/r', files: ['a.ts', 'src/c.ts'], side: 'theirs' },
    ]);
    // What's still there is selected.
    expect(selectedRows()).toEqual(['b.tssrc']);
    await userEvent.click(button('Accept Yours'));
    expect(await done).toBe(true);
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });

  it('selects with Shift, Control again, and the arrow keys', async () => {
    void resolveConflicts('/r');
    await userEvent.click(await row('a.ts'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(await row('c.ts'));
    await userEvent.keyboard('{/Shift}');
    expect(selectedRows()).toEqual(['a.ts', 'b.tssrc', 'c.tssrc']);
    await userEvent.keyboard('{Control>}');
    await userEvent.click(await row('b.ts'));
    await userEvent.keyboard('{/Control}');
    expect(selectedRows()).toEqual(['a.ts', 'c.tssrc']);
    await userEvent.keyboard('{ArrowUp}');
    expect(selectedRows()).toEqual(['b.tssrc']);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(selectedRows()).toEqual(['a.ts']);
    await userEvent.keyboard('{ArrowDown}');
    expect(selectedRows()).toEqual(['b.tssrc']);
    await userEvent.keyboard('x');
    expect(selectedRows()).toEqual(['b.tssrc']);
    // Nothing selected, nothing to act on.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(await row('b.ts'));
    await userEvent.keyboard('{/Control}');
    expect(button('Merge…').disabled).toBe(true);
    await userEvent.keyboard('{ArrowDown}');
    expect(selectedRows()).toEqual(['a.ts']);
  });

  it('groups the files by directory once told to, as IntelliJ’s, the choice kept', async () => {
    let done = resolveConflicts('/r');
    const group = async () =>
      (await dialog()).querySelector('.playground-conflicts__group input') as HTMLInputElement;
    expect((await group()).checked).toBe(false);
    expect((await group()).parentElement?.textContent).toBe('Group by directory');
    await userEvent.click(await group());
    // Folders first, every one open; a file's name alone under its folder, indented.
    expect(await rows()).toEqual([
      ['src2 files', '', ''],
      ['b.ts', 'Deleted', 'Modified'],
      ['c.ts', 'Modified', 'Deleted'],
      ['a.ts', 'Modified', 'Modified'],
    ]);
    const name = async (text: string) =>
      (await row(text)).querySelector('.playground-conflicts__name') as HTMLElement;
    expect((await name('b.ts')).style.getPropertyValue('--depth')).toBe('1');
    const start = async (text: string) =>
      ((await name(text)).firstElementChild as Element).getBoundingClientRect().left;
    expect(await start('b.ts')).toBe((await start('src')) + 16);
    // The file selected before stays so.
    expect(selectedRows()).toEqual(['a.ts']);
    // A folder selected is its files; its double click merges nothing, and collapses it.
    await userEvent.dblClick(await row('src'));
    expect(document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
    expect(selectedRows()).toEqual(['src2 files']);
    expect((await rows()).map(([name]) => name)).toEqual(['src2 files', 'a.ts']);
    await userEvent.keyboard('{ArrowDown}{ArrowUp}');
    expect(selectedRows()).toEqual(['src2 files']);
    await userEvent.click(button('Accept Yours'));
    await expect
      .poll(() => host.params('git.acceptSide'))
      .toEqual([{ path: '/r', files: ['src/b.ts', 'src/c.ts'], side: 'yours' }]);
    await press('Close');
    await done;
    // Kept: grouped when it shows again, until told otherwise; the files selected stay so.
    state.files = [...files];
    done = resolveConflicts('/r');
    expect((await group()).checked).toBe(true);
    await userEvent.click(await row('c.ts'));
    await userEvent.click(await group());
    expect(await rows()).toEqual([
      ['a.ts', 'Modified', 'Modified'],
      ['b.tssrc', 'Deleted', 'Modified'],
      ['c.tssrc', 'Modified', 'Deleted'],
    ]);
    expect(selectedRows()).toEqual(['c.tssrc']);
    await press('Close');
    await done;
    expect(localStorage.getItem('cerebro.conflicts.groupByDirectory')).toBe('false');
  });

  it('collapses a folder by its arrow, Left and Right, as a tree’s', async () => {
    localStorage.setItem('cerebro.conflicts.groupByDirectory', 'true');
    const done = resolveConflicts('/r');
    const names = async () => (await rows()).map(([name]) => name);
    const arrow = async (text: string) =>
      (await row(text)).querySelector('.cerebro-tree-row__arrow') as HTMLElement;
    expect(await names()).toEqual(['src2 files', 'b.ts', 'c.ts', 'a.ts']);
    expect((await arrow('src')).classList.contains('cerebro-tree-row__arrow--open')).toBe(true);
    // Its arrow selects it, as a tree's.
    await userEvent.click(await row('c.ts'));
    await userEvent.click(await arrow('src'));
    expect(await names()).toEqual(['src2 files', 'a.ts']);
    expect(selectedRows()).toEqual(['src2 files']);
    expect((await arrow('src')).classList.contains('cerebro-tree-row__arrow--open')).toBe(false);
    // Right expands it, then goes to its first row; Left goes to its folder, then collapses it.
    await userEvent.keyboard('{ArrowRight}');
    expect(await names()).toEqual(['src2 files', 'b.ts', 'c.ts', 'a.ts']);
    expect(selectedRows()).toEqual(['src2 files']);
    await userEvent.keyboard('{ArrowRight}');
    expect(selectedRows()).toEqual(['b.ts']);
    // A file has nothing to its right.
    await userEvent.keyboard('{ArrowRight}');
    expect(selectedRows()).toEqual(['b.ts']);
    await userEvent.keyboard('{ArrowLeft}');
    expect(selectedRows()).toEqual(['src2 files']);
    await userEvent.keyboard('{ArrowLeft}');
    expect(await names()).toEqual(['src2 files', 'a.ts']);
    // At the top, Left has nowhere to go.
    await userEvent.keyboard('{ArrowLeft}');
    expect(selectedRows()).toEqual(['src2 files']);
    // Nothing selected, Right and Left do nothing.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(await row('src'));
    await userEvent.keyboard('{/Control}');
    await userEvent.keyboard('{ArrowRight}{ArrowLeft}');
    expect([selectedRows(), await names()]).toEqual([[], ['src2 files', 'a.ts']]);
    await userEvent.click(await row('src'));
    // Grouped again, every folder is open.
    const group = (await dialog()).querySelector(
      '.playground-conflicts__group input',
    ) as HTMLInputElement;
    await userEvent.click(group);
    await userEvent.click(group);
    expect(await names()).toEqual(['src2 files', 'b.ts', 'c.ts', 'a.ts']);
    await press('Close');
    await done;
  });

  it('lists the files where nothing can be kept, as they come', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    void resolveConflicts('/r');
    const group = (await dialog()).querySelector(
      '.playground-conflicts__group input',
    ) as HTMLInputElement;
    expect(group.checked).toBe(false);
    await userEvent.click(group);
    expect((await rows())[0]).toEqual(['src2 files', '', '']);
  });

  it('shows the selection without the keyboard too, in the selected colour', async () => {
    void resolveConflicts('/r');
    const probe = document.createElement('div');
    probe.style.background = 'var(--cerebro-selected)';
    document.body.append(probe);
    const selected = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const first = await row('a.ts');
    // The keyboard elsewhere in the dialog.
    button('Accept Yours').focus();
    expect(getComputedStyle(first).backgroundColor).toBe(selected);
  });

  it('says why a side couldn’t be accepted', async () => {
    state.fail = new Error('index locked');
    void resolveConflicts('/r');
    await dialog();
    await userEvent.click(button('Accept Yours'));
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
    expect(document.querySelectorAll('.cerebro-dialog')[1]?.textContent).toContain(
      'Cannot Resolve Conflict',
    );
    expect(document.querySelectorAll('.cerebro-dialog')[1]?.textContent).toContain('index locked');
  });

  it('merges a file in IntelliJ’s merge window, its result applied', async () => {
    // Read, and written, in the encoding chosen for it.
    keepEncoding('/r/a.ts', 'windows-1255');
    void resolveConflicts('/r');
    await userEvent.dblClick(await row('a.ts'));
    const window = await mergeWindow();
    expect(window.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Merge Revisions for /r/a.ts',
    );
    expect(
      [...window.querySelectorAll('.playground-merge__titles span')].map((t) => t.textContent),
    ).toEqual(['Changes from main', 'Result', 'Changes from origin/main']);
    expect(window.querySelector('.playground-merge__left')?.textContent).toBe(
      '2 changes, No conflicts',
    );
    // With changes left, Apply asks first; Continue Merge goes back to it.
    await pressIn(window, 'Apply');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(3);
    const question = document.querySelectorAll('.cerebro-dialog')[2] as HTMLElement;
    expect(question.textContent).toContain(
      'There are 2 changes left unprocessed.Save changes and mark the conflict resolved anyway?',
    );
    await pressIn(question, 'Continue Merge');
    // Both taken, it's all processed, and Apply applies.
    const all = [...window.querySelectorAll<HTMLElement>('.playground-merge__toolbar button')];
    expect(all.map((b) => b.textContent)).toEqual([
      'Left',
      'All',
      'Right',
      'Resolve Simple Conflicts',
    ]);
    expect((all[3] as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(all[1] as HTMLElement);
    expect(window.querySelector('.playground-merge__left')?.textContent).toBe(
      'All changes have been processed',
    );
    // Nothing left for it.
    expect((all[3] as HTMLButtonElement).disabled).toBe(true);
    await pressIn(window, 'Apply');
    await expect
      .poll(() => host.params('git.resolve'))
      .toEqual([{ path: '/r', file: 'a.ts', text: 'A\nb\nC\n', chosen: 'windows-1255' }]);
    expect(host.params('git.mergeRevisions')).toEqual([
      { path: '/r', file: 'a.ts', chosen: 'windows-1255' },
    ]);
    keepEncoding('/r/a.ts', 'utf-8');
    await expect.poll(rows).toHaveLength(2);
  });

  it('shows what’s wrong with the result as it’s merged, the server given the file’s own text back once cancelled', async () => {
    const problem = {
      from: { line: 0, column: 0 },
      to: { line: 0, column: 1 },
      severity: 'error',
      message: "Cannot find name 'A'.",
    };
    let unread = true;
    Object.assign(host.answers, {
      'lsp.problems': ({ text }: { text: string }) => {
        if (text.startsWith('A')) return [problem];
        throw new Error('No server.');
      },
      'lsp.contextActions': () => [
        { title: "Change to 'B'", edits: [{ from: problem.from, to: problem.to, text: 'B' }] },
      ],
      'fs.read': () => {
        if (unread) throw new Error('Deleted.');
        return { text: '<<<<<<< ours\n' };
      },
    });
    const asked = () => host.params('lsp.problems').map((p) => (p as { text: string }).text);
    const inMerge = (window: Element, selector: string) =>
      window.querySelector('.cerebro-editor-merge')?.shadowRoot?.querySelector(selector);
    try {
      void resolveConflicts('/r');
      for (const texts of [[], ['<<<<<<< ours\n']]) {
        host.asked.length = 0;
        await userEvent.dblClick(await row('a.ts'));
        const window = await mergeWindow();
        await expect.poll(asked).toEqual(['a\nb\nc\n']);
        expect(inMerge(window, '.cerebro-problem')).toBeNull();
        await userEvent.click(
          [...window.querySelectorAll('.playground-merge__toolbar button')][1] as Element,
        );
        await expect.poll(() => inMerge(window, '.cerebro-problem--error')?.textContent).toBe('A');
        // Its fix, made in the result.
        await userEvent.click(inMerge(window, '.cerebro-problem--error') as Element);
        await userEvent.keyboard('{Home}{Alt>}{Enter}{/Alt}');
        await expect.poll(popupItems).toEqual(["Change to 'B'"]);
        await userEvent.keyboard('{Enter}');
        await expect.poll(() => asked().at(-1)).toBe('B\nb\nC\n');
        await pressIn(window, 'Cancel');
        await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(3);
        await pressIn(
          document.querySelectorAll('.cerebro-dialog')[2] as Element,
          'Discard Changes and Cancel Merge',
        );
        await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
        await expect.poll(() => host.params('fs.read')).toHaveLength(1);
        // A file that can't be read (deleted on one side) has no text to give back.
        await expect.poll(asked).toEqual(['a\nb\nc\n', 'A\nb\nC\n', 'B\nb\nC\n', ...texts]);
        unread = false;
      }
      expect(host.params('lsp.problems')[0]).toMatchObject({ worktree: '/r', path: '/r/a.ts' });
    } finally {
      delete host.answers['lsp.problems'];
      delete host.answers['lsp.contextActions'];
      delete host.answers['fs.read'];
    }
  });

  it('takes the non-conflicting changes as it opens once told to, as IntelliJ’s', async () => {
    globalSettings.layers.global.set('diff.merge.autoApplyNonConflicting', true);
    try {
      void resolveConflicts('/r');
      await userEvent.dblClick(await row('a.ts'));
      const window = await mergeWindow();
      expect(window.querySelector('.playground-merge__left')?.textContent).toBe(
        'All changes have been processed',
      );
      // Undone as any change taken.
      const [, result] = [...window.querySelectorAll('*')].flatMap((e) =>
        e.shadowRoot ? [...e.shadowRoot.querySelectorAll<HTMLElement>('.cm-content')] : [],
      );
      await userEvent.click(result as HTMLElement);
      await userEvent.keyboard('{Control>}z{/Control}');
      expect(window.querySelector('.playground-merge__left')?.textContent).toBe(
        '2 changes, No conflicts',
      );
      await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
      await pressIn(window, 'Apply');
      await expect
        .poll(() => host.params('git.resolve'))
        .toEqual([{ path: '/r', file: 'a.ts', text: 'A\nb\nC\n' }]);
    } finally {
      globalSettings.layers.global.reset('diff.merge.autoApplyNonConflicting');
    }
  });

  it('resolves the simple conflicts with Resolve Simple Conflicts, as IntelliJ’s', async () => {
    state.revisions = {
      binary: false,
      base: 'a b\nc\nd\n',
      yours: 'x b\nc\nd\n',
      theirs: 'a y\nc\nD\n',
    };
    void resolveConflicts('/r');
    await userEvent.dblClick(await row('a.ts'));
    const window = await mergeWindow();
    await expect
      .poll(() => window.querySelector('.playground-merge__left')?.textContent)
      .toBe('1 change, 1 conflict');
    await userEvent.click(window.querySelector('.playground-merge__resolve') as HTMLElement);
    expect(window.querySelector('.playground-merge__left')?.textContent).toBe(
      'All changes have been processed',
    );
    await pressIn(window, 'Apply');
    await expect
      .poll(() => host.params('git.resolve'))
      .toEqual([{ path: '/r', file: 'a.ts', text: 'x y\nc\nD\n' }]);
  });

  it('closes the merge window with Escape, from its editors too, as a dialog', async () => {
    void resolveConflicts('/r');
    await userEvent.dblClick(await row('a.ts'));
    const window = await mergeWindow();
    const content = () =>
      [...window.querySelectorAll('*')].flatMap((e) =>
        e.shadowRoot ? [...e.shadowRoot.querySelectorAll<HTMLElement>('.cm-content')] : [],
      );
    await expect.poll(() => content().length).toBeGreaterThan(0);
    await userEvent.click(content()[1] as HTMLElement);
    expect(document.activeElement?.shadowRoot?.activeElement?.className).toBe('cm-content');
    await userEvent.keyboard('{Escape}');
    // Back to the Conflicts dialog under it.
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
  });

  it('asks before its changes are lost, cancelled or a side taken, as IntelliJ’s', async () => {
    void resolveConflicts('/r');
    await userEvent.dblClick(await row('a.ts'));
    const window = await mergeWindow();
    const question = async () => {
      await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(3);
      return document.querySelectorAll('.cerebro-dialog')[2] as HTMLElement;
    };
    await userEvent.click(
      [
        ...window.querySelectorAll<HTMLElement>('.playground-merge__toolbar button'),
      ][1] as HTMLElement,
    );
    // Accept Left, the result changed: asked, and Continue Merge goes back to it.
    await pressIn(window, 'Accept Left');
    let asked = await question();
    expect(asked.querySelector('.cerebro-dialog__title')?.textContent).toBe('Accept Left');
    expect(asked.querySelector('.playground-merge__question')?.textContent).toBe(
      'There are unsaved changes in the result file. Discard changes and accept left anyway?',
    );
    await pressIn(asked, 'Continue Merge');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
    expect(host.params('git.acceptSide')).toEqual([]);
    // Cancel: asked too; discarded, the merge window closes, nothing resolved.
    await pressIn(window, 'Cancel');
    asked = await question();
    expect(asked.querySelector('.cerebro-dialog__title')?.textContent).toBe('Cancel Merge');
    await pressIn(asked, 'Discard Changes and Cancel Merge');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
    expect(host.params('git.resolve')).toEqual([]);
  });

  it('applies with changes left once told to, and takes a side with Accept Left or Right', async () => {
    void resolveConflicts('/r');
    await dialog();
    await userEvent.click(button('Merge…'));
    let window = await mergeWindow();
    await userEvent.click(
      [
        ...window.querySelectorAll<HTMLElement>('.playground-merge__toolbar button'),
      ][0] as HTMLElement,
    );
    await pressIn(window, 'Apply');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(3);
    await pressIn(document.querySelectorAll('.cerebro-dialog')[2] as HTMLElement, 'Apply Changes');
    await expect
      .poll(() => host.params('git.resolve'))
      .toEqual([{ path: '/r', file: 'a.ts', text: 'A\nb\nc\n' }]);
    await expect.poll(rows).toHaveLength(2);
    // Accept Left: yours, as Accept Yours. Here yours deleted it, and theirs too: no text.
    state.revisions = { binary: false, base: 'a\n' };
    await userEvent.click(await row('b.ts'));
    await userEvent.click(button('Merge…'));
    window = await mergeWindow();
    await pressIn(window, 'Accept Left');
    await expect
      .poll(() => host.params('git.acceptSide'))
      .toEqual([{ path: '/r', files: ['src/b.ts'], side: 'yours' }]);
    await userEvent.click(button('Merge…'));
    window = await mergeWindow();
    await pressIn(window, 'Accept Right');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
  });

  it('stops merging the files selected at the first cancelled', async () => {
    void resolveConflicts('/r');
    await userEvent.click(await row('a.ts'));
    await userEvent.click(await row('c.ts'), { modifiers: ['Shift'] } as never);
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(await row('c.ts'));
    await userEvent.keyboard('{/Shift}');
    await userEvent.click(button('Merge…'));
    const window = await mergeWindow();
    await pressIn(window, 'Cancel');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
    expect(host.params('git.mergeRevisions')).toHaveLength(1);
    expect(await rows()).toHaveLength(3);
  });

  it('merges a binary file by a side accepted, its images compared', async () => {
    const png = btoa('\x89PNG');
    state.files = [
      { path: 'a.png', yours: 'modified', theirs: 'modified' },
      { path: 'b.dat', yours: 'modified', theirs: 'modified' },
    ];
    state.revisions = { binary: true, yours: png, theirs: btoa('\x89PNGs') };
    const done = resolveConflicts('/r');
    await dialog();
    const opened = async () => {
      await userEvent.click(button('Merge…'));
      await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(2);
      return document.querySelectorAll('.cerebro-dialog')[1] as HTMLElement;
    };
    let window = await opened();
    expect(window.textContent).toContain('Merge Revisions for /r/a.png');
    const compared = window.querySelector('.cerebro-image-diff') as HTMLElement;
    expect(compared.textContent).toContain('Changes from main');
    expect(compared.textContent).toContain('Changes from origin/main');
    expect(compared.textContent).toContain('Files contents are different');
    // Cancelled, nothing is resolved.
    await pressIn(window, 'Cancel');
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
    expect(await rows()).toHaveLength(2);
    window = await opened();
    await pressIn(window, 'Accept Right');
    await expect
      .poll(() => host.params('git.acceptSide'))
      .toEqual([{ path: '/r', files: ['a.png'], side: 'theirs' }]);
    await expect.poll(() => document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
    // Not an image: each side's name and size, or that it's deleted.
    state.revisions = { binary: true, yours: png, theirs: null };
    window = await opened();
    expect(window.querySelector('.cerebro-image-diff')).toBeNull();
    expect(
      [...window.querySelectorAll('.playground-merge__sides > span')].map((s) => s.textContent),
    ).toEqual([
      'Left:',
      'Changes from main',
      '4 B',
      'Right:',
      'Changes from origin/main',
      'Deleted',
    ]);
    await pressIn(window, 'Accept Left');
    expect(await done).toBe(true);
    expect(host.params('git.acceptSide')[1]).toEqual({
      path: '/r',
      files: ['b.dat'],
      side: 'yours',
    });
  });

  it('shows nothing when no file is in conflict, nor without a host, nor while one shows', async () => {
    state.files = [];
    expect(await resolveConflicts('/r')).toBe(true);
    expect(await resolveConflicts('/s')).toBe(false);
    state.files = [{ path: 'a.ts', yours: 'modified', theirs: 'modified' }];
    void resolveConflicts('/r');
    await dialog();
    expect(await resolveConflicts('/r')).toBe(false);
    expect(document.querySelectorAll('.cerebro-dialog')).toHaveLength(1);
  });
});

describe('Resolve Conflicts…', () => {
  it('shows in the Git menu while files are in conflict, the dialog for the active worktree', async () => {
    expect(JSON.stringify(menus.entries('main/git'))).toContain('vcs.resolveConflicts');
    const visible = () => commands.get('vcs.resolveConflicts')?.visible?.(undefined);
    await readState('/r');
    expect(visible()).toBe(false);
    host.answers['git.state'] = () => ({ operation: 'merge', conflicts: true });
    await readState('/r');
    expect(visible()).toBe(true);
    const done = commands.get('vcs.resolveConflicts')?.run(undefined) as Promise<void>;
    await dialog();
    expect(commands.isEnabled('vcs.resolveConflicts')).toBe(false);
    host.answers['git.state'] = () => ({ operation: 'merge', conflicts: false });
    await press('Close');
    await done;
    // Read again after: none left, it's gone.
    expect(visible()).toBe(false);
    host.answers['git.state'] = () => ({ conflicts: false });
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    expect(visible()).toBe(false);
  });

  it('says why it couldn’t list them, and logs what fails after', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = new FakeHost({});
    useProjects([project('/r', host), project('/t', failing)]);
    workspace.openOrActivate({ id: '/t', name: 't', branch: 'main' });
    const done = commands.get('vcs.resolveConflicts')?.run(undefined) as Promise<void>;
    expect(await dialogText()).toContain('No answer for git.conflicts');
    await done;
    expect(error.mock.calls[0]?.[0]).toBe('Reading the changes failed');
    useProjects([project('/r', host), project('/s', undefined)]);
  });
});
