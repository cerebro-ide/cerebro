import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { Tab } from '@cerebro-ide/layout';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { keepEncoding } from '../src/chosen-encodings.js';
import { formatCommitDate } from '../src/dates.js';
import { setupLog, type LogCommit } from '../src/git-log.js';
import {
  changedRevisions,
  setupSelectionHistory,
  showSelectionHistory,
} from '../src/selection-history.js';
import { closeAll, dialog, FakeHost, menuItem, menuItems } from './fakes.js';

const commit = (hash: string, subject: string, body = ''): LogCommit => ({
  hash: hash.repeat(40),
  parents: [],
  author: `Author ${hash}`,
  email: 'a@x.org',
  time: 1000,
  subject,
  body,
  refs: [],
});
/** The latest first: c3 (HEAD) has the lines as c2 had them, lower down; c1 hadn't them. */
const COMMITS = [commit('3', 'Third'), commit('2', 'Second', 'Why'), commit('1', 'First')];
const TEXTS: Record<string, string | null> = {
  [COMMITS[0]?.hash as string]: 'x\nA\nB\nz\n',
  [COMMITS[1]?.hash as string]: 'p\nx\nA\nB\nz\n',
  [COMMITS[2]?.hash as string]: 'x\nz\n',
};
let commits = COMMITS;
let failing: string | undefined;
/** The file's names through its renames, the latest first; and the one each commit has it as. */
let names = ['src/a.ts'];
let nameAt: Record<string, string> = {};
const host = new FakeHost({
  'git.log': ({ skip }: { skip: number }) => {
    if (failing === 'git.log') throw new Error('not a repository');
    return skip === 0 ? commits : [];
  },
  'git.fileNames': () => names,
  'git.fileAt': ({ hash, file }: { hash: string; file: string }) => {
    if (failing === 'git.fileAt') throw new Error('bad object');
    if (file !== (nameAt[hash] ?? 'src/a.ts')) return null;
    const text = TEXTS[hash];
    return text === null || text === undefined ? null : { text };
  },
});
const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
const opened: Tab[] = [];
const shownInLog: string[] = [];
setupLog(services, () => {});
setupSelectionHistory(services, {
  open: (tab) => opened.push(tab),
  showInLog: (hash, path) => shownInLog.push(`${hash.slice(0, 1)} ${path}`),
});
// The hosting group's, as GitHub's when the repository is on it (tested in open-on-github's).
services.commands.register({ id: 'github.openInBrowser', label: 'Open on GitHub', run: () => {} });
/** The lines a line lower than in c3, and changed. */
const open = (text = 'y\nx\nA2\nB\nz\n', first = 2, last = 3) =>
  void showSelectionHistory(services, {
    host,
    worktree: '/r',
    path: 'src/a.ts',
    text,
    first,
    last,
  });

afterEach(async () => {
  await closeAll();
  host.asked.length = 0;
  commits = COMMITS;
  failing = undefined;
  names = ['src/a.ts'];
  nameAt = {};
  opened.length = 0;
  shownInLog.length = 0;
});

const rows = () =>
  [...document.querySelectorAll('.playground-selection-history__row[aria-selected]')].map((row) =>
    [...row.children].map((cell) => cell.textContent),
  );
const selected = () =>
  document.querySelector('.playground-selection-history__row--selected')?.children[0]?.textContent;
const status = () => document.querySelector('.playground-selection-history__status')?.textContent;
const note = () =>
  document.querySelector('.playground-selection-history__diff .playground-code__note')?.textContent;
const roots = () =>
  [...document.querySelectorAll('.playground-selection-history__diff *')]
    .map((e) => e.shadowRoot)
    .filter((root) => root !== null);
/** The diff's sides' texts, left then right. */
const diff = () =>
  roots().flatMap((root) =>
    [...root.querySelectorAll('.cm-content')].map((c) =>
      [...c.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n'),
    ),
  );
/** Each side's line numbers. */
const numbers = () =>
  roots().flatMap((root) =>
    [...root.querySelectorAll('.cm-lineNumbers')].map((gutter) =>
      [...gutter.querySelectorAll('.cm-gutterElement')]
        // Not the spacer, which only sizes the gutter.
        .filter((e) => (e as HTMLElement).style.visibility !== 'hidden')
        .map((e) => e.textContent),
    ),
  );
const message = () => document.querySelector('.playground-selection-history__text')?.textContent;

describe('the versions shown with Changes only', () => {
  it('are those whose lines differ from the one before, and the first to have them', () => {
    const lines = (text: string) => ({ lines: [text], start: 0 });
    expect(changedRevisions(['now', 'a', 'b'], [lines('x'), lines('x'), lines('y')])).toEqual([
      'a',
      'b',
    ]);
    // Not read yet: not known.
    expect(changedRevisions(['now', 'a', 'b'], [lines('x'), lines('y')])).toEqual(['now']);
    // Gone: the first without them isn't shown, nor any before it.
    expect(changedRevisions(['now', 'a', 'b'], [lines('x'), null, null])).toEqual(['now']);
    expect(changedRevisions(['now'], [lines('x')])).toEqual([]);
  });
});

describe('History for Selection', () => {
  it('follows the lines back, showing the commits that changed them, as IntelliJ’s', async () => {
    open();
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'History for Selection',
    );
    await expect.poll(status).toBe('');
    // c3 had them as c2 did; c1 hadn't them.
    expect(rows()).toEqual([
      ['Local Changes', '', '', ''],
      ['22222222', formatCommitDate(1000), 'Author 2', 'Second'],
    ]);
    expect(selected()).toBe('Local Changes');
    // The file as it is against c3, each numbered as in its version.
    await expect.poll(diff).toEqual(['A\nB', 'A2\nB']);
    expect(numbers()).toEqual([
      ['2', '3'],
      ['3', '4'],
    ]);
    expect(message()).toBe('');
    // c2 against c1, which hadn't them.
    await userEvent.click(
      document.querySelectorAll('.playground-selection-history__row[aria-selected]')[1] as Element,
    );
    await expect.poll(diff).toEqual(['', 'A\nB']);
    expect(message()).toBe('Second\n\nWhy');
    expect(host.params('git.log')).toEqual([
      { worktree: '/r', skip: 0, max: 500, filter: { paths: ['src/a.ts'], follow: true } },
    ]);
    expect(host.params('git.fileNames')).toEqual([
      { worktree: '/r', revision: 'HEAD', path: 'src/a.ts' },
    ]);
    // c1 isn't read: the lines were gone already.
    expect(host.params('git.fileAt')).toHaveLength(3);
  });

  it('follows the file through its renames, as IntelliJ’s file history: each commit under its name', async () => {
    // c3 renamed old/a.ts to src/a.ts: c2 has it under its old name.
    names = ['src/a.ts', 'old/a.ts'];
    nameAt = { [COMMITS[1]?.hash as string]: 'old/a.ts' };
    keepEncoding('/r/src/a.ts', 'windows-1255');
    open();
    await expect.poll(status).toBe('');
    keepEncoding('/r/src/a.ts', 'utf-8');
    expect(rows()).toEqual([
      ['Local Changes', '', '', ''],
      ['22222222', formatCommitDate(1000), 'Author 2', 'Second'],
    ]);
    // c2 not under its new name, so under its old; c1 under its old at once.
    expect(
      host.params('git.fileAt').map((p) => {
        const { hash, file } = p as { hash: string; file: string };
        return `${hash.slice(0, 1)} ${file}`;
      }),
    ).toEqual(['3 src/a.ts', '2 src/a.ts', '2 old/a.ts', '1 old/a.ts']);
    // In the encoding chosen for the file, whatever its name was.
    expect(host.params('git.fileAt')).toContainEqual(
      expect.objectContaining({ file: 'old/a.ts', chosen: 'windows-1255' }),
    );
  });

  it('shows every commit without Changes only, kept for the next time; keys move the selection', async () => {
    open();
    await expect.poll(status).toBe('');
    await userEvent.click(
      document.querySelector('.playground-selection-history__bar input') as Element,
    );
    expect(rows().map((row) => row[0])).toEqual([
      'Local Changes',
      '33333333',
      '22222222',
      '11111111',
    ]);
    (document.querySelector('.playground-selection-history__revisions') as HTMLElement).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(selected()).toBe('33333333');
    expect(message()).toBe('Third');
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{x}');
    expect(selected()).toBe('Local Changes');
    // The last commit has none before it: shown against nothing.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(selected()).toBe('11111111');
    await closeAll();
    open();
    await expect.poll(status).toBe('');
    expect(rows()).toHaveLength(4);
    await userEvent.click(
      document.querySelector('.playground-selection-history__bar input') as Element,
    );
    expect(rows()).toHaveLength(2);
  });

  it('says what it’s loading, and why it can’t', async () => {
    failing = 'git.log';
    open();
    await expect.poll(note).toBe('Cannot load revision contents: not a repository');
    // Nothing to move through.
    (document.querySelector('.playground-selection-history__revisions') as HTMLElement).focus();
    await userEvent.keyboard('{ArrowDown}');
    await closeAll();
    failing = 'git.fileAt';
    open();
    await expect.poll(note).toBe('Cannot load revision contents: bad object');
    expect(status()).toBe('');
  });

  it('shows the revision it’s reading, and how far it’s got', async () => {
    const releases: (() => void)[] = [];
    const held = new Promise<void>((resolve) => releases.push(resolve));
    const release = () => {
      for (const resolve of releases) resolve();
    };
    const answer = host.answers['git.fileAt'] as (p: { hash: string }) => unknown;
    host.answers['git.fileAt'] = async (p: { hash: string }) => {
      await held;
      return answer(p);
    };
    try {
      open();
      await expect.poll(status).toBe('Loading revision 33333333… (1/4)');
      // No commit known to have changed the lines yet.
      expect(note()).toBe('Loading affected revisions…');
      // Without Changes only, every commit: the one being read isn't shown yet.
      await userEvent.click(
        document.querySelector('.playground-selection-history__bar input') as Element,
      );
      await userEvent.click(
        document.querySelectorAll(
          '.playground-selection-history__row[aria-selected]',
        )[1] as Element,
      );
      expect(note()).toBe('Loading…');
      await userEvent.click(
        document.querySelector('.playground-selection-history__bar input') as Element,
      );
      release();
      await expect.poll(status).toBe('');
    } finally {
      host.answers['git.fileAt'] = answer;
    }
  });

  it('reads the commits a page at a time', async () => {
    commits = Array.from({ length: 500 }, () => commit('4', 'Many'));
    open('only\n', 0, 0);
    await expect.poll(status).toBe('');
    expect(host.params('git.log').map((p) => (p as { skip: number }).skip)).toEqual([0, 500]);
  });
});

describe('a revision’s menu, as IntelliJ’s', () => {
  const row = (n: number) =>
    document.querySelectorAll('.playground-selection-history__row[aria-selected]')[n] as Element;
  const enabled = () =>
    [...document.querySelectorAll('.cerebro-menu-item')].map(
      (item) => item.getAttribute('aria-disabled') !== 'true',
    );

  it('has what Cerebro has of IntelliJ’s, in its order, off on Local Changes', async () => {
    // c0, before c1, isn't read: the lines were gone already.
    commits = [...COMMITS, commit('0', 'Zero')];
    open();
    await expect.poll(status).toBe('');
    await userEvent.click(row(1), { button: 'right' });
    // The row right-clicked is selected first.
    expect(selected()).toBe('22222222');
    expect(await menuItems()).toEqual([
      'Compare',
      'Compare with Local',
      'Copy Revision Number',
      'Show in Git Log',
      'View in browser',
    ]);
    expect(enabled()).toEqual([true, true, true, true, true]);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(row(0), { button: 'right' });
    expect(selected()).toBe('Local Changes');
    expect(await menuItems()).toEqual([
      'Compare',
      'Compare with Local',
      'Copy Revision Number',
      'Show in Git Log',
      'View in browser',
    ]);
    expect(enabled()).toEqual([false, false, false, false, true]);
    expect(document.querySelector('.cerebro-dialog')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    // A commit not read, the lines gone before it: under the file's name as it is.
    await userEvent.click(
      document.querySelector('.playground-selection-history__bar input') as Element,
    );
    await userEvent.click(row(4), { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Compare'));
    expect(opened.at(-1)?.id).toContain('src/a.ts');
    expect(opened.at(-1)?.id).toContain('0'.repeat(40));
    await userEvent.click(
      document.querySelector('.playground-selection-history__bar input') as Element,
    );
  });

  it('acts on the commit, under the file’s name in it', async () => {
    // c3 renamed old/a.ts to src/a.ts: c2 has it under its old name.
    names = ['src/a.ts', 'old/a.ts'];
    nameAt = { [COMMITS[1]?.hash as string]: 'old/a.ts' };
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    open();
    await expect.poll(status).toBe('');
    const choose = async (label: string) => {
      await userEvent.click(row(1), { button: 'right' });
      await menuItems();
      await userEvent.click(menuItem(label));
    };
    // Its change to the file, as Show Diff.
    await choose('Compare');
    expect(opened.at(-1)?.id).toContain('old/a.ts');
    expect(opened.at(-1)?.id).toContain(COMMITS[1]?.hash);
    await choose('Compare with Local');
    expect(opened).toHaveLength(2);
    expect(opened.at(-1)?.id).not.toBe(opened[0]?.id);
    await choose('Copy Revision Number');
    expect(write).toHaveBeenCalledWith(COMMITS[1]?.hash);
    write.mockRestore();
    // The dialog closes, the commit shown in the Log.
    await choose('Show in Git Log');
    expect(shownInLog).toEqual(['2 old/a.ts']);
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
  });
});
