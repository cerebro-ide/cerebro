import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { CodeEditor, DiffEditor, EditorDocument, type Problem } from '@cerebro-ide/ui-editor';
import { openMenu, visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupAnnotateFile } from '../src/annotate-file.js';
import { setupInteractiveRebase } from '../src/interactive-rebase.js';
import { setupCommitEditing } from '../src/commit-editing.js';
import {
  AgentChangesView,
  type Change,
  CHECKS_SHOWN_AFTER,
  commitTarget,
  deletable,
  ChangesView,
  fileTab,
  readOptions,
  REFRESH_MS,
  watchChanges,
  refreshChanges,
  setCommitMessage,
  setupChanges,
  showTurn,
  toShelve,
  type Turn,
} from '../src/changes.js';
import { commitWith, textOf } from '../../ui-editor/src/commit-lines.js';
import { Changelists } from '../src/changelists.js';
import { choose } from '../src/committing.js';
import type { RunPackage } from '../src/commit-checks.js';
import type { FileFound } from '../src/test-results.js';
import { allDiffsTab, diffPath, diffRange, diffTab } from '../src/tab-ids.js';
import { DiffWithWorkingTree, setupDiffWithWorkingTree } from '../src/diff-with-working-tree.js';
import { formatBriefDate, formatCommitDate } from '../src/dates.js';
import { fileStatusClass } from '../src/file-status.js';
import { documentFor, unsavedFiles } from '../src/documents.js';
import {
  active,
  projectOf,
  useProjects,
  workspace,
  type ProjectState,
} from '../src/environments.js';
import { agentSessions, type Session } from '../src/agents.js';
import type { Occurrences } from '../src/find-window.js';
import { sessionTab } from '../src/sessions.js';
import { carets } from '../src/navigation.js';
import { projectTarget, projectTargets, type FileNode } from '../src/project.js';
import { readState } from '../src/repository-state.js';
import { notifications } from '../src/notifications.js';
import { globalSettings, settingsFor } from '../src/settings.js';
import {
  answer,
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  menuItem,
  menuItems,
  popupItems,
  press,
  project,
  savedBefore,
  unsavedEdit,
  fileIcons,
} from './fakes.js';
import { repositoryOf, setFavorite } from '../src/branch-favorites.js';

/** The worktree as git sees it, and what the host was asked to do to it. */

// The Project view's selection, for a folder's Compare with Branch or Tag.
vi.mock('../src/project.js', { spy: true });

const git = {
  changes: [] as Change[],
  turns: [] as Turn[],
  ignored: [] as string[],
  /** The files a turn can't be rolled back in. */
  blocked: [] as string[],
  /** What each session changed, as one. */
  sessionFiles: {} as Record<string, (Change & { content: string })[]>,
  /** Each turn's files, by its range. */
  turnFiles: {} as Record<string, Change[]>,
  lastMessage: 'The last commit',
  state: { conflicts: false } as Record<string, unknown>,
  failing: undefined as string | undefined,
  /** What the reflog says was checked out last. */
  checkouts: [] as string[],
  /** Held until it resolves: a commit under way. */
  hold: undefined as Promise<void> | undefined,
  /** The files on disk, by path. */
  disk: {} as Record<string, string>,
  /** Files' texts at the last commit, by their path in the worktree. */
  committed: {} as Record<string, string>,
  /** And as they are now. */
  texts: {} as Record<string, string>,
  /** Files' problems, by path; and their answers held until it resolves. */
  problems: {} as Record<string, Problem[]>,
  analyzing: undefined as Promise<void> | undefined,
  /** The next read of the changes held until it resolves. */
  holdChanges: undefined as Promise<void> | undefined,
};
const fails = (method: string) => {
  if (git.failing === method) throw new Error(`${method} failed`);
};
const host = new FakeHost({
  'git.editCheck': () => ({ head: 'abc1234def5678' }),
  'git.changes': async ({ from, to }: { from?: string; to?: string }) => {
    fails('git.changes');
    if (from !== undefined) return git.turnFiles[`${from}..${String(to)}`] ?? [];
    // As they were when asked, answered once released.
    const changes = git.changes;
    const hold = git.holdChanges;
    git.holdChanges = undefined;
    await hold;
    return changes;
  },
  'agent.turns': () => git.turns,
  'agent.rollBack': () => {
    fails('agent.rollBack');
    return git.blocked;
  },
  'agent.changes': ({ session }: { session: string }) => {
    fails('agent.changes');
    return git.sessionFiles[session] ?? [];
  },
  'git.branches': () => [
    { ref: 'refs/heads/main', current: true },
    { ref: 'refs/heads/feature-10', current: false },
    { ref: 'refs/heads/feature-9', current: false },
    { ref: 'refs/remotes/origin/HEAD', current: false },
    { ref: 'refs/remotes/origin/main', current: false },
  ],
  // A file's names through its renames: only its own, here.
  'git.fileNames': ({ path }: { path: string }) => [path],
  'git.log': ({ filter }: { filter: { paths: string[] } }) => {
    fails('git.log');
    const commit = (hash: string, subject: string, body: string) => ({
      hash,
      parents: [],
      author: 'Ada',
      email: 'ada@x.org',
      time: 0,
      subject,
      body,
      refs: [],
    });
    return filter.paths[0] === 'src/main/app.ts'
      ? [commit('b'.repeat(40), 'Second', 'Why it changed'), commit('a'.repeat(40), 'First', '')]
      : [];
  },
  'git.tags': () => {
    fails('git.tags');
    return ['v1.0'];
  },
  'git.recentCheckouts': () => {
    fails('git.recentCheckouts');
    return git.checkouts;
  },
  'git.state': () => git.state,
  'git.ignored': () => git.ignored,
  'lsp.problems': async ({ path }: { path: string }) => {
    await git.analyzing;
    return git.problems[path] ?? null;
  },
  'git.diff': ({ file }: { file: string }) => ({
    original: git.committed[file] ?? '',
    text: git.texts[file] ?? '',
  }),
  'git.commit': async () => {
    fails('git.commit');
    await git.hold;
    return null;
  },
  'git.lastMessage': () => {
    fails('git.lastMessage');
    return git.lastMessage;
  },
  'git.rollback': () => {
    fails('git.rollback');
    return null;
  },
  'git.add': () => {
    fails('git.add');
    return null;
  },
  // No patch file there yet.
  // A .gitignore is there once written.
  'fs.exists': ({ path }: { path: string }) =>
    !/(gone\.ts|\.patch)$/.test(path) && !(path.endsWith('.gitignore') && !(path in git.disk)),
  'fs.create': ({ path }: { path: string }) => {
    git.disk[path] = '';
    return null;
  },
  'git.excludeFile': ({ path }: { path: string }) => {
    fails('git.excludeFile');
    return `${path}/.git/info/exclude`;
  },
  'git.createPatch': ({ file }: { file?: string }) => {
    fails('git.createPatch');
    return file === undefined ? { text: 'the patch' } : null;
  },
  'fs.read': ({ path }: { path: string }) => {
    if (path.endsWith('.png')) throw new Error('binary');
    return { text: git.disk[path] ?? '' };
  },
  'fs.write': ({ path, text }: { path: string; text: string }) => {
    git.disk[path] = text;
    return null;
  },
  // What git tracks: anything but a file named so.
  'git.tracked': ({ files }: { files: string[] }) =>
    files.filter((file) => !file.includes('untracked')),
  'git.outgoing': () => {
    fails('git.outgoing');
    return {
      branch: 'main',
      remote: 'origin',
      target: 'main',
      isNew: false,
      commits: [],
      remotes: ['origin'],
      upstream: { remote: 'origin', target: 'main' },
    };
  },
});

const CHANGES: Change[] = [
  { path: 'src/main/app.ts', status: 'modified' },
  { path: 'src/main/new.ts', status: 'added' },
  { path: 'README.md', status: 'deleted' },
  { path: 'docs/guide.md', status: 'renamed', from: 'guide.md' },
  { path: 'notes.txt', status: 'untracked' },
];

const commands = new CommandRegistry();
const menus = new MenuRegistry();
const keymap = new Keymap('other');
const services: MenuServices = { commands, menus, keymap };
const opened: Tab[] = [];
/** The files each diff opened goes through. */
const chains: (readonly string[] | undefined)[] = [];
const placed: { path: string; line: number; column: number }[] = [];
/** The paths Show History asked the Log for. */
const histories: (readonly string[])[] = [];
/** The line each diff opened starts at, if one. */
const lines: (number | undefined)[] = [];
let shown = 0;
/** How often the Changes tool window was shown. */
let revealed = 0;
/** What a commit's checks found, reviewed. */
const reviewed: Occurrences[] = [];
/** Runs a package's tests before a commit. */
const runTests = vi.fn<RunPackage>();
const showTests = vi.fn();
let activeTab: string | undefined;
let dispose: (() => void) | undefined;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  useProjects([
    project('/r', host),
    project('/s', undefined),
    { ...project('/n', host), git: false },
  ]);
  setupChanges(services, {
    open: (tab, chain, line) => {
      opened.push(tab);
      chains.push(chain);
      lines.push(line);
    },
    activeTab: () => activeTab,
    show: () => {
      shown++;
    },
    openAt: (at) => void placed.push(at),
    showHistory: (paths) => void histories.push(paths),
    showOccurrences: (found) => void reviewed.push(found),
    tests: { run: runTests, show: showTests },
  });
  setupDiffWithWorkingTree(services, () => {
    revealed++;
  });
  setupCommitEditing(services);
  setupInteractiveRebase(services, () => undefined);
});

/** Each test's own worktree, in the project: the window keeps each one's changes, as left. */
let wt = '/r';
let tests = 0;
beforeEach(() => {
  wt = `/r/t${String(++tests)}`;
  workspace.openOrActivate({ id: wt, name: 'r', branch: 'main' });
});

afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  opened.length = 0;
  chains.length = 0;
  lines.length = 0;
  placed.length = 0;
  host.asked.length = 0;
  git.failing = undefined;
  git.checkouts = [];
  activeTab = undefined;
  workspace.close(wt);
  vi.restoreAllMocks();
});

function mount(view: (props: { services: MenuServices; open: (tab: Tab) => void }) => Node) {
  const box = document.createElement('div');
  box.style.height = '600px';
  box.style.display = 'flex';
  box.style.flexDirection = 'column';
  document.body.append(box);
  const handle = render(() => view({ services, open: (tab) => void opened.push(tab) }), box);
  dispose = () => {
    handle.dispose();
  };
}

const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((r) =>
    (r.querySelector('.cerebro-tree-row__content')?.textContent ?? '').trim(),
  );
/** A row by its key: compared, as a selector can't name a group's (it starts with a NUL). */
const row = (key: string) =>
  [...document.querySelectorAll('.cerebro-tree-row')].find(
    (r) => r.getAttribute('data-key') === key,
  ) as HTMLElement;
const include = (key: string) =>
  row(key).querySelector('.playground-changes__include') as HTMLInputElement;
const empty = () => document.querySelector('.playground-project__empty')?.textContent;
const FROM_VIEW = { source: 'changes' };
const FROM_AGENT = { source: 'agent' };
const GROUP = '\u0000changes';
const UNVERSIONED = '\u0000unversioned';
const IGNORED = '\u0000ignored';

/** The Commit window over `changes`, its rows drawn. */
async function changesView(changes: Change[] = CHANGES): Promise<void> {
  git.changes = changes;
  mount(ChangesView);
  await expect.poll(() => rows().length + (empty() === undefined ? 0 : 1)).toBeGreaterThan(0);
}

describe('a diff tab', () => {
  it('names the file, and the commits it compares if two', () => {
    expect(diffTab('src/a.ts')).toEqual({ id: 'diff:src/a.ts', title: 'a.ts' });
    const tab = diffTab('src/a.ts', { from: 'abc', to: 'def' });
    expect(tab.id).toBe('diff@abc..def:src/a.ts');
    expect([diffPath(tab.id), diffRange(tab.id)]).toEqual(['src/a.ts', { from: 'abc', to: 'def' }]);
    const ref = { from: 'refs/tags/v1', swapped: true as const };
    expect(diffTab('a.ts', ref).id).toBe('diff@..refs/tags/v1:a.ts');
    expect(diffRange('diff@..refs/tags/v1:a.ts')).toEqual(ref);
    expect(diffPath('diff@..refs/tags/v1:a.ts')).toBe('a.ts');
    expect([diffPath('src/a.ts'), diffRange('diff:a.ts')]).toEqual([undefined, undefined]);
    expect(fileTab('/r', 'src/a.ts')).toEqual({ id: '/r/src/a.ts', title: 'a.ts' });
  });
});

describe('the view options', () => {
  it('are kept, by directory and without ignored files by default', () => {
    expect(readOptions()).toEqual({ byDirectory: true, showIgnored: false });
    localStorage.setItem('cerebro.changes.view', '{"byDirectory":false,"showIgnored":true}');
    expect(readOptions()).toEqual({ byDirectory: false, showIgnored: true });
    localStorage.setItem('cerebro.changes.view', '{unreadable');
    expect(readOptions()).toEqual({ byDirectory: true, showIgnored: false });
    localStorage.clear();
  });
});

describe('the Commit window', () => {
  it('says why it shows nothing: no environment, a browser, or no git', () => {
    for (const [view, browser] of [
      [ChangesView, 'Changes show in the desktop app.'],
      [AgentChangesView, 'Agent changes show in the desktop app.'],
    ] as const) {
      workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
      mount(view);
      expect(empty()).toBe(browser);
      // Nothing to act on.
      for (const id of ['changes.refresh', 'changes.rollback', 'changes.amend']) {
        expect(commands.isEnabled(id, FROM_VIEW)).toBe(false);
      }
      expect(commands.get('changes.amend')?.checked?.(FROM_VIEW)).toBe(false);
      workspace.openOrActivate({ id: '/n', name: 'n', branch: 'main' });
      expect(empty()).toBe('Not a git repository');
      expect(commands.isEnabled('changes.refresh', FROM_VIEW)).toBe(false);
      for (const id of [wt, '/s', '/n']) workspace.close(id);
      expect(empty()).toBe('No environment open');
      dispose?.();
      workspace.openOrActivate({ id: wt, name: 'r', branch: 'main' });
    }
    expect(toShelve(undefined)).toBeUndefined();
  });

  it('lists the changes by directory, a folder of one folder as one row, then the untracked', async () => {
    await changesView();
    await expect
      .poll(rows)
      .toEqual([
        'Changes4 files',
        'docs1 file',
        'guide.md ← guide.md',
        'src/main2 files',
        'app.ts',
        'new.ts',
        'README.md',
        'Unversioned Files1 file',
        'notes.txt',
      ]);
    expect(
      row('\u0000changes:src/main/app.ts').querySelector('.playground-change--modified'),
    ).not.toBeNull();
    // Once, as it first shows.
    expect(host.params('git.changes')).toEqual([{ path: wt }]);
  });

  it('counts a folder’s files in its folders too', async () => {
    await changesView([
      { path: 'lib/x.ts', status: 'modified' },
      { path: 'lib/sub/y.ts', status: 'modified' },
    ]);
    await expect.poll(rows).toEqual(['Changes2 files', 'lib2 files', 'sub1 file', 'y.ts', 'x.ts']);
    expect(fileIcons()).toEqual(['folder', 'folder', 'typeScript', 'typeScript']);
  });

  it('lists the files in conflict first, as Merge Conflicts, with Resolve, and not to commit', async () => {
    const resolved: unknown[] = [];
    const registered = commands.register({
      id: 'vcs.resolveConflicts',
      label: 'Resolve Conflicts',
      run: (context) => void resolved.push(context),
    });
    await changesView([
      { path: 'a.ts', status: 'conflict' },
      { path: 'b.ts', status: 'modified' },
    ]);
    await expect
      .poll(rows)
      .toEqual(['Merge Conflicts1 fileResolve', 'a.ts', 'Changes1 file', 'b.ts']);
    expect(
      row('\u0000conflicts:a.ts').querySelector('.playground-change--conflict'),
    ).not.toBeNull();
    expect(row('\u0000conflicts:a.ts').querySelector('.playground-changes__include')).toBeNull();
    await userEvent.click(row('\u0000conflicts').querySelector('.playground-link') as HTMLElement);
    expect(resolved).toHaveLength(1);
    registered.dispose();
  });

  it('says there are no changes', async () => {
    await changesView([]);
    await expect.poll(empty).toBe('No changes');
  });

  it('reads them again every few seconds and as the window gets the focus, redrawn only if changed', async () => {
    await changesView([CHANGES[0] as Change]);
    await expect.poll(rows).toHaveLength(3);
    const reads = () => host.params('git.changes').length;
    /** The time gone by for a read, once the one before is over. */
    const tick = () =>
      expect
        .poll(() => {
          const before = reads();
          vi.advanceTimersByTime(REFRESH_MS);
          return reads() - before;
        })
        .toBe(1);
    const first = row(GROUP);
    await tick();
    expect(row(GROUP)).toBe(first);
    git.changes = [CHANGES[0] as Change, CHANGES[2] as Change];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(rows).toContain('README.md');
    // Failing, it says so in the console, and tries again.
    git.failing = 'git.changes';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await tick();
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the changes failed');
    // Refresh says so in a dialog.
    commands.execute('changes.refresh', FROM_VIEW);
    expect(await dialogText()).toBe('git.changes failed');
    await press('Close');
    git.failing = undefined;
    // Not once it's gone.
    dispose?.();
    dispose = undefined;
    const now = reads();
    vi.advanceTimersByTime(REFRESH_MS);
    window.dispatchEvent(new Event('focus'));
    expect(reads()).toBe(now);
  });

  it('waits for a slow read before the next, rather than drop it for one as slow', async () => {
    await changesView([CHANGES[0] as Change]);
    await expect.poll(rows).toHaveLength(3);
    let release!: () => void;
    git.holdChanges = new Promise((resolve) => (release = resolve));
    git.changes = [CHANGES[2] as Change];
    window.dispatchEvent(new Event('focus'));
    const reads = host.params('git.changes').length;
    vi.advanceTimersByTime(3 * REFRESH_MS);
    expect(host.params('git.changes')).toHaveLength(reads);
    release();
    await expect.poll(rows).toEqual(['Changes1 file', 'README.md']);
  });

  it('are read whether or not a window lists them, for the active worktree’s names’ colours', async () => {
    git.changes = [{ path: 'a.ts', status: 'modified' }];
    const watching = watchChanges();
    await expect.poll(() => fileStatusClass(`${wt}/a.ts`)).toBe('playground-change--modified');
    // Listed too: read once each time.
    await changesView([{ path: 'b.ts', status: 'added' }]);
    await expect.poll(() => fileStatusClass(`${wt}/b.ts`)).toBe('playground-change--added');
    expect(fileStatusClass(`${wt}/a.ts`)).toBeUndefined();
    dispose?.();
    dispose = undefined;
    git.changes = [];
    await expect
      .poll(() => {
        vi.advanceTimersByTime(REFRESH_MS);
        return fileStatusClass(`${wt}/b.ts`);
      })
      .toBeUndefined();
    watching.dispose();
  });

  it('are read once more after a read, however often the focus comes meanwhile', async () => {
    const reads = () => host.asked.filter(({ method }) => method === 'git.changes').length;
    let release!: () => void;
    git.holdChanges = new Promise((resolve) => (release = resolve));
    const watching = watchChanges();
    await expect.poll(reads).toBe(1);
    for (let i = 0; i < 50; i++) window.dispatchEvent(new Event('focus'));
    git.changes = [{ path: 'late.ts', status: 'modified' }];
    release();
    await expect.poll(() => fileStatusClass(`${wt}/late.ts`)).toBe('playground-change--modified');
    expect(reads()).toBe(2);
    // None once it's no longer asked for.
    git.holdChanges = new Promise((resolve) => (release = resolve));
    window.dispatchEvent(new Event('focus'));
    await expect.poll(reads).toBe(3);
    window.dispatchEvent(new Event('focus'));
    watching.dispose();
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads()).toBe(3);
  });

  it('takes the latest read when reads overlap, not an earlier one answered after', async () => {
    await changesView([CHANGES[0] as Change]);
    await expect.poll(rows).toHaveLength(3);
    let release!: () => void;
    git.holdChanges = new Promise((resolve) => (release = resolve));
    git.changes = [CHANGES[0] as Change, CHANGES[2] as Change];
    commands.execute('changes.refresh', FROM_VIEW);
    await expect.poll(() => git.holdChanges).toBeUndefined();
    git.changes = [CHANGES[2] as Change];
    commands.execute('changes.refresh', FROM_VIEW);
    await expect.poll(rows).toEqual(['Changes1 file', 'README.md']);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(rows()).toEqual(['Changes1 file', 'README.md']);
  });

  it('lists files by name with their folder after, when not by directory, and ignored ones when asked', async () => {
    git.ignored = ['dist/', 'debug.log'];
    await changesView(CHANGES.slice(0, 2));
    await expect.poll(rows).toHaveLength(4);
    commands.execute('changes.groupByDirectory', FROM_VIEW);
    expect(commands.get('changes.groupByDirectory')?.checked?.(FROM_VIEW)).toBe(false);
    await expect.poll(rows).toEqual(['Changes2 files', 'app.tssrc/main', 'new.tssrc/main']);
    commands.execute('changes.showIgnored', FROM_VIEW);
    // Its group starts closed: there may be many.
    await expect
      .poll(rows)
      .toEqual(['Changes2 files', 'app.tssrc/main', 'new.tssrc/main', 'Ignored Files2 files']);
    expect(JSON.parse(localStorage.getItem('cerebro.changes.view') as string)).toEqual({
      byDirectory: false,
      showIgnored: true,
    });
    // Every worktree's lists are read again, this one's among them.
    expect(host.params('git.ignored')).toContainEqual({ path: wt });
    await userEvent.dblClick(row(IGNORED));
    await expect.poll(rows).toContain('dist');
    // Nothing of them goes into a commit, nor opens.
    expect(row(`${IGNORED}:dist/`).querySelector('input')).toBeNull();
    await userEvent.dblClick(row(`${IGNORED}:dist/`));
    // Delete takes them, a folder whole.
    expect(deletable(FROM_VIEW)).toEqual([{ path: `${wt}/dist`, name: 'dist', kind: 'directory' }]);
    await userEvent.click(row(`${IGNORED}:debug.log`));
    expect(commands.isEnabled('changes.showDiff', FROM_VIEW)).toBe(false);
    expect(opened).toEqual([]);
    // Each worktree's lists read again: one that fails says so in the console.
    git.failing = 'git.changes';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    commands.execute('changes.groupByDirectory', FROM_VIEW);
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the changes failed');
    git.failing = undefined;
    commands.execute('changes.groupByDirectory', FROM_VIEW);
    // Kept even when storage won't take them.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    commands.execute('changes.showIgnored', FROM_VIEW);
    commands.execute('changes.groupByDirectory', FROM_VIEW);
    await expect.poll(rows).toEqual(['Changes2 files', 'src/main2 files', 'app.ts', 'new.ts']);
    git.ignored = [];
  });

  it('opens a file, not one deleted; Show Diff opens its diff', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.dblClick(row(`${GROUP}:src/main/app.ts`));
    await userEvent.dblClick(row(`${GROUP}:README.md`));
    expect(opened).toEqual([{ id: `${wt}/src/main/app.ts`, title: 'app.ts' }]);
    expect(commands.isEnabled('changes.showDiff', FROM_VIEW)).toBe(true);
    commands.execute('changes.showDiff', FROM_VIEW);
    expect(opened.at(-1)).toEqual({ id: 'diff:README.md', title: 'README.md' });
    // Through its group's files, in the tree's order, as IntelliJ's changelist.
    expect(chains.at(-1)).toEqual([
      'docs/guide.md',
      'src/main/app.ts',
      'src/main/new.ts',
      'README.md',
    ]);
    // F4: a deleted file has nothing to go to.
    expect(commands.isEnabled('changes.jumpToSource', FROM_VIEW)).toBe(false);
    await userEvent.click(row(`${GROUP}:src/main/new.ts`));
    commands.execute('changes.jumpToSource', FROM_VIEW);
    expect(opened.at(-1)).toEqual({ id: `${wt}/src/main/new.ts`, title: 'new.ts' });
    // An unversioned file's: the unversioned files.
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    commands.execute('changes.showDiff', FROM_VIEW);
    expect(chains.at(-1)).toEqual(['notes.txt']);
    // Every file's, whichever is selected.
    commands.execute('changes.showAllDiffs', FROM_VIEW);
    expect(opened.at(-1)).toEqual(allDiffsTab());
    // Only with the window's keyboard, or from it.
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('changes.showDiff')).toBe(false);
    expect(commands.isEnabled('changes.showAllDiffs')).toBe(false);
  });

  it('opens the menu of a row, and the View Options', async () => {
    menus.contribute({ menu: 'changes/item', item: { command: 'changes.refresh' } });
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(GROUP), { button: 'right' });
    expect(await menuItems()).toEqual(
      expect.arrayContaining(['Show Diff', 'Rollback…', 'Refresh']),
    );
    await closeAll();
    await userEvent.click(document.querySelector('[aria-label="View Options"]') as Element);
    expect(await menuItems()).toEqual(expect.arrayContaining(['Directory', 'Ignored Files']));
  });

  it('shows the toolbar’s shortcuts, from the keymap, if it has one', async () => {
    await changesView();
    const tooltip = async (label: string) => {
      const button = [...document.querySelectorAll('.playground-changes__toolbar button')].find(
        (b) => b.getAttribute('aria-label')?.startsWith(label),
      ) as Element;
      await userEvent.hover(button);
      await expect.poll(() => document.querySelector('.cerebro-tooltip')).not.toBeNull();
      const text = document.querySelector('.cerebro-tooltip')?.textContent;
      await userEvent.unhover(button);
      await expect.poll(() => document.querySelector('.cerebro-tooltip')).toBeNull();
      return text;
    };
    expect(await tooltip('Rollback')).toBe('Rollback…Ctrl+Alt+Z');
    expect(await tooltip('Select Opened File')).toBe('Select Opened File');
    expect(await tooltip('View Options')).toBe('View Options');
    // Without a keymap, none.
    dispose?.();
    const handle = render(
      () => <ChangesView services={{ commands, menus }} open={() => undefined} />,
      document.body,
    );
    dispose = () => {
      handle.dispose();
    };
    expect(await tooltip('Rollback')).toBe('Rollback…');
  });
});

describe('Jump to Source from a diff', () => {
  function diff(path: string): HTMLElement {
    activeTab = `diff:${path}`;
    const container = render(
      () => <DiffEditor path={path} original={'one\ntwo\n'} text={'one\nthree\n'} />,
      document.body,
    );
    dispose = () => {
      container.dispose();
    };
    return document.querySelector('.cerebro-editor-diff') as HTMLElement;
  }

  it('opens the file where the diff’s caret is', async () => {
    const element = diff('src/a.ts');
    const content = element.shadowRoot?.querySelectorAll('.cm-content')[1] as HTMLElement;
    await userEvent.click(content);
    expect(commands.isEnabled('changes.jumpToSource')).toBe(true);
    commands.execute('changes.jumpToSource');
    await expect.poll(() => placed).toHaveLength(1);
    expect(placed[0]?.path).toBe(`${wt}/src/a.ts`);
  });

  it('opens nothing for a file deleted, or with no diff focused', async () => {
    const element = diff('src/gone.ts');
    await userEvent.click(element.shadowRoot?.querySelector('.cm-content') as HTMLElement);
    commands.execute('changes.jumpToSource');
    await expect.poll(() => host.params('fs.exists')).toHaveLength(1);
    expect(placed).toEqual([]);
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('changes.jumpToSource')).toBe(false);
    activeTab = undefined;
    expect(commands.isEnabled('changes.jumpToSource')).toBe(false);
  });
});

describe('Git → Current File → Show Diff', () => {
  it('shows the editor’s file against its last commit, as IntelliJ’s Compare with the Same Repository Version', () => {
    const visible = () => commands.get('git.file.showDiff')?.visible?.(undefined);
    expect(visible()).toBe(false);
    activeTab = '/elsewhere/a.ts';
    expect(visible()).toBe(false);
    activeTab = `${wt}/src/main/app.ts`;
    expect(visible()).toBe(true);
    // The Commit window hasn't read the changes: nothing says git hasn't committed it.
    expect(commands.isEnabled('git.file.showDiff')).toBe(true);
    commands.execute('git.file.showDiff');
    expect(opened.at(-1)?.id).toBe('diff:src/main/app.ts');
    // No caret known: the diff starts at its first change.
    expect(lines.at(-1)).toBeUndefined();
    expect(menus.entries('main/git/file')).toContainEqual({ command: 'git.file.showDiff' });
  });

  it('opens at the editor’s caret line, as IntelliJ’s SCROLL_TO_LINE', () => {
    activeTab = `${wt}/src/main/app.ts`;
    carets.set(activeTab, { line: 12, column: 3 });
    commands.execute('git.file.showDiff');
    carets.delete(activeTab);
    expect(lines.at(-1)).toBe(12);
  });

  it('is off for a file git hasn’t committed: untracked or added; Annotate hidden for it', async () => {
    setupAnnotateFile(services, { activeTab: () => activeTab, open: () => undefined });
    await changesView();
    for (const [path, on] of [
      ['src/main/app.ts', true],
      ['notes.txt', false],
      ['src/main/new.ts', false],
      ['unchanged.ts', true],
    ] as const) {
      activeTab = `${wt}/${path}`;
      expect(commands.isEnabled('git.file.showDiff')).toBe(on);
      // As IntelliJ's AnnotateToggleAction.
      expect(commands.get('vcs.annotate')?.visible?.(undefined)).toBe(on);
    }
  });
});

describe('Git → Current File → Compare with Revision…', () => {
  it('shows the file as it is against one of its commits, chosen in File Revisions', async () => {
    const id = 'git.file.compareWithRevision';
    expect(commands.get(id)?.visible?.(undefined)).toBe(false);
    activeTab = `${wt}/src/main/app.ts`;
    expect(commands.isEnabled(id)).toBe(true);
    commands.execute(id);
    expect(await popupItems()).toEqual(['b'.repeat(40), 'a'.repeat(40)]);
    expect(document.querySelector('.playground-popup__title')?.textContent).toBe('File Revisions');
    // Its commits through its renames, as IntelliJ's file history; the diff finds an old name by
    // git's rename detection (the host's `git.diff`).
    expect(host.params('git.log').at(-1)).toEqual({
      worktree: wt,
      skip: 0,
      max: 1000,
      filter: { paths: ['src/main/app.ts'], follow: true },
    });
    // The highlighted one's message below.
    const message = () => document.querySelector('.playground-revisions__text')?.textContent;
    await expect.poll(message).toBe('Second\n\nWhy it changed');
    // Searched by its author too.
    await userEvent.keyboard('Ada');
    await expect.poll(popupItems).toHaveLength(2);
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(message).toBe('First');
    await userEvent.keyboard('{Enter}');
    expect(opened.at(-1)).toEqual(diffTab('src/main/app.ts', { from: 'a'.repeat(40) }));
    // None to list (no commit has it yet): no message, and Escape opens nothing.
    activeTab = `${wt}/unchanged.ts`;
    commands.execute(id);
    expect(await popupItems()).toEqual([]);
    expect(document.querySelector('.playground-revisions__message')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(opened).toHaveLength(1);
    // IntelliJ's order (`Git.FileActions`), Annotate aside.
    const items = menus
      .entries('main/git/file')
      .flatMap((e) => ('command' in e && e.command.startsWith('git.file.') ? [e.command] : []));
    expect(items).toEqual([
      'git.file.showDiff',
      'git.file.compareWithRevision',
      'git.file.compareWithBranch',
      'git.file.showHistory',
      'git.file.showHistoryForSelection',
    ]);
  });

  it('is off when Show Diff is: for a file git hasn’t committed', async () => {
    await changesView();
    activeTab = `${wt}/notes.txt`;
    await expect.poll(() => commands.isEnabled('git.file.compareWithRevision')).toBe(false);
  });

  it('says on the console when the revisions can’t be read', async () => {
    activeTab = `${wt}/src/main/app.ts`;
    git.failing = 'git.log';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    commands.execute('git.file.compareWithRevision');
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the file’s revisions failed');
    logged.mockRestore();
  });
});

describe('Git → Current File from a tab’s menu', () => {
  it('acts on the tab’s file, not the active one’s, as IntelliJ’s tab menu', async () => {
    // The worktree's changes read: notes.txt isn't committed.
    await changesView();
    activeTab = `${wt}/notes.txt`;
    const menu = { group: 'g', tab: `${wt}/src/main/app.ts`, tabMenu: true as const };
    await expect.poll(() => commands.isEnabled('git.file.showDiff')).toBe(false);
    expect(commands.isEnabled('git.file.showDiff', menu)).toBe(true);
    expect(commands.isEnabled('git.file.compareWithRevision', menu)).toBe(true);
    expect(commands.isEnabled('git.file.showHistory', menu)).toBe(true);
    // By a key, whose context names the active tab: the active editor's, as before.
    expect(commands.isEnabled('git.file.showDiff', { group: 'g', tab: menu.tab })).toBe(false);
    commands.execute('git.file.showDiff', menu);
    expect(opened.at(-1)).toEqual(diffTab('src/main/app.ts'));
    commands.execute('git.file.showHistory', menu);
    expect(histories.at(-1)).toEqual(['src/main/app.ts']);
    // A tab of no file of the worktree: none.
    expect(commands.get('git.file.showDiff')?.visible?.({ ...menu, tab: '/elsewhere/a.ts' })).toBe(
      false,
    );
  });
});

describe('Git → Current File → Show History for Selection', () => {
  const id = 'git.file.showHistoryForSelection';
  const editor = async (path = `${wt}/src/main/app.ts`) => {
    activeTab = `${wt}/src/main/app.ts`;
    const box = document.createElement('div');
    document.body.append(box);
    const handle = render(
      () => <CodeEditor path={path} document={new EditorDocument('a\nb\nc\n')} />,
      box,
    );
    dispose = () => {
      handle.dispose();
    };
    const root = (box.querySelector('.cerebro-editor-code') as HTMLElement)
      .shadowRoot as ShadowRoot;
    await userEvent.click(root.querySelector('.cm-line') as HTMLElement);
  };

  it('shows the history of the editor’s selected lines, as IntelliJ’s', async () => {
    expect(commands.get(id)?.visible?.(undefined)).toBe(false);
    await editor();
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    expect(commands.isEnabled(id)).toBe(true);
    // Not from a tab's menu, which has no editor.
    expect(
      commands.get(id)?.visible?.({ group: 'g', tab: `${wt}/src/main/app.ts`, tabMenu: true }),
    ).toBe(false);
    void commands.get(id)?.run(undefined);
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'History for Selection',
    );
    await expect
      .poll(() => host.params('git.log').at(-1))
      .toMatchObject({
        worktree: wt,
        filter: { paths: ['src/main/app.ts'], follow: true },
      });
  });

  it('isn’t there with the keyboard in another file’s editor, as the Find window’s preview', async () => {
    await editor(`${wt}/other.ts`);
    expect(commands.get(id)?.visible?.(undefined)).toBe(false);
  });

  it('shows nothing where the file can’t be read', async () => {
    await editor();
    const request = host.request.bind(host);
    vi.spyOn(host, 'request').mockImplementation((method, params) =>
      method === 'fs.read' ? Promise.reject(new Error('unreadable')) : request(method, params),
    );
    await commands.get(id)?.run(undefined);
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
  });
});

describe('the Git submenu’s Commit File…', () => {
  const id = 'git.file.commit';
  const ticked = () =>
    CHANGES.filter((c) => c.status !== 'untracked')
      .map((c) => c.path)
      .filter((path) => include(`${GROUP}:${path}`).checked);

  it('puts the editor’s file alone into the commit, and shows the Commit window', async () => {
    await changesView();
    activeTab = `${wt}/src/main/app.ts`;
    // An untracked file was put in: taken out.
    await userEvent.click(include(`${UNVERSIONED}:notes.txt`));
    const before = shown;
    expect(commands.isEnabled(id)).toBe(true);
    expect(commands.get(id)?.text?.(undefined)).toBe('Comm&it File');
    await commands.get(id)?.run(undefined);
    await expect.poll(ticked).toEqual(['src/main/app.ts']);
    expect(include(`${UNVERSIONED}:notes.txt`).checked).toBe(false);
    expect(shown).toBe(before + 1);
  });

  it('puts a Project view folder’s changes in, or all of them for the root', async () => {
    await changesView();
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/src`, name: 'src', kind: 'directory' });
    expect(commands.get(id)?.text?.(undefined)).toBe('Comm&it Directory');
    expect(commands.isEnabled(id)).toBe(true);
    await commands.get(id)?.run(undefined);
    await expect.poll(ticked).toEqual(['src/main/app.ts', 'src/main/new.ts']);
    vi.mocked(projectTarget).mockReturnValue({ path: wt, name: 'r', kind: 'directory' });
    await commands.get(id)?.run(undefined);
    await expect
      .poll(ticked)
      .toEqual(['src/main/app.ts', 'src/main/new.ts', 'README.md', 'docs/guide.md']);
    vi.mocked(projectTarget).mockReset();
  });

  it('is off for an unchanged file, on for an untracked one, as IntelliJ’s', async () => {
    await changesView();
    activeTab = `${wt}/unchanged.ts`;
    await expect.poll(() => commands.isEnabled(id)).toBe(false);
    activeTab = `${wt}/notes.txt`;
    expect(commands.isEnabled(id)).toBe(true);
    // In the Git submenu.
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    activeTab = undefined;
    expect(commands.isEnabled(id)).toBe(false);
  });

  it('says why when the changes can’t be read', async () => {
    activeTab = `${wt}/src/main/app.ts`;
    // The Commit window hasn't read the changes: on.
    expect(commands.isEnabled(id)).toBe(true);
    git.failing = 'git.changes';
    void commands.get(id)?.run(undefined);
    expect(await dialogText()).toContain('git.changes failed');
  });
});

describe('the Log’s Fixup… and Squash Into…, through the Commit window', () => {
  const ticked = () =>
    CHANGES.filter((c) => c.status !== 'untracked')
      .map((c) => c.path)
      .filter((path) => include(`${GROUP}:${path}`).checked);
  const message = () => document.querySelector<HTMLTextAreaElement>('.playground-commit__message');
  const fixed = {
    hash: 'abc1234def5678',
    parents: ['0123456789abcd'],
    author: 'Ada',
    email: 'ada@x.org',
    time: 0,
    subject: 'Fix the thing',
    body: 'Why.\n',
    refs: [],
  };
  const at = () => ({
    commit: fixed,
    commits: [fixed],
    worktree: wt,
    host,
    head: 'abc1234def5678',
    refresh: () => Promise.resolve(),
    select: () => Promise.resolve(true),
  });

  it('put every change in, with git’s autosquash message, as IntelliJ’s', async () => {
    await changesView();
    await userEvent.click(include(`${GROUP}:README.md`));
    const before = shown;
    await commands.get('log.fixup')?.run(at());
    await expect
      .poll(ticked)
      .toEqual(CHANGES.filter((c) => c.status !== 'untracked').map((c) => c.path));
    expect(message()?.value).toBe('fixup! Fix the thing');
    expect(shown).toBe(before + 1);
    await expect.poll(() => document.activeElement).toBe(message());
    message()?.blur();
    await commands.get('log.squashInto')?.run(at());
    await expect.poll(() => message()?.value).toBe('squash! Fix the thing');
    // Its field focused a frame later: waited for, or it'd take the focus in the next test.
    await expect.poll(() => document.activeElement).toBe(message());
    expect(host.params('git.editCheck')).toMatchObject([
      { path: wt, hash: 'abc1234def5678', editing: 'fixup' },
      { path: wt, hash: 'abc1234def5678', editing: 'squash' },
    ]);
  });

  it('offer Commit and Rebase… for the message they began: the commits after, in place', async () => {
    await changesView();
    const button = () =>
      [...document.querySelectorAll<HTMLButtonElement>('.playground-commit__buttons button')].find(
        (b) => b.textContent === 'Commit and Rebase…',
      );
    expect(button()).toBeUndefined();
    await commands.get('log.fixup')?.run(at());
    await expect.poll(button).toBeDefined();
    // Another message isn't for that commit.
    await userEvent.clear(message() as HTMLElement);
    expect(button()).toBeUndefined();
    await userEvent.type(message() as HTMLElement, 'fixup! Fix the thing');
    // Not committed: nothing rebased.
    git.failing = 'git.commit';
    await userEvent.click(button() as HTMLElement);
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Commit failed with error');
    expect(host.params('git.rebaseCommits')).toEqual([]);
    git.failing = undefined;
    const todo = (hash: string, subject: string) => ({ hash, subject, message: subject });
    host.answers['git.rebaseCommits'] = () => [
      todo('abc1234def5678', 'Fix the thing'),
      todo('bbbb2222', 'Another'),
      todo('cccc3333', 'fixup! Fix the thing'),
    ];
    host.answers['git.commits'] = () => [];
    await userEvent.click(button() as HTMLElement);
    await expect
      .poll(() =>
        [...document.querySelectorAll('.playground-rebase__subject')].map((s) => s.textContent),
      )
      .toEqual(['Fix the thing', 'fixup! Fix the thing', 'Another']);
    expect(host.params('git.rebaseCommits')).toEqual([{ path: wt, hash: 'abc1234def5678' }]);
    await press('Cancel');
    // Committed: the next message is its own.
    expect(button()).toBeUndefined();
  });

  it('are off with nothing to commit, and say so if it’s gone by then', async () => {
    // Not read yet: on.
    expect(commands.isEnabled('log.fixup', at())).toBe(true);
    git.changes = CHANGES.filter((c) => c.status === 'untracked');
    await changesView(git.changes);
    await expect.poll(() => commands.isEnabled('log.fixup', at())).toBe(false);
    const before = shown;
    void commands.get('log.fixup')?.run(at());
    const box = await dialog();
    expect(box.querySelector('.cerebro-dialog__title')?.textContent).toBe('Nothing to Commit');
    expect(await dialogText()).toBe('No changes detected');
    expect(shown).toBe(before);
  });
});

describe('the Git submenu’s Add', () => {
  const id = 'git.file.add';
  const added = () => host.params('git.add');
  const untracked: Change[] = [
    ...CHANGES,
    { path: 'src/main/loose.ts', status: 'untracked' },
    { path: 'src/other.ts', status: 'untracked' },
    { path: 'srcs.ts', status: 'untracked' },
  ];

  it('adds the editor’s untracked file to git, as IntelliJ’s Git.Add', async () => {
    git.changes = untracked;
    activeTab = `${wt}/notes.txt`;
    // The Commit window hasn't read the changes: on, and read as it runs.
    expect(commands.isEnabled(id)).toBe(true);
    await commands.get(id)?.run(undefined);
    expect(added()).toEqual([{ path: wt, files: ['notes.txt'] }]);
  });

  it('adds the untracked files under a Project view folder, or the whole worktree’s', async () => {
    git.changes = untracked;
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/src`, name: 'src', kind: 'directory' });
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    expect(commands.isEnabled(id)).toBe(true);
    await commands.get(id)?.run(undefined);
    // Not srcs.ts, nor the tracked changes.
    expect(added()).toEqual([{ path: wt, files: ['src/main/loose.ts', 'src/other.ts'] }]);
    host.asked.length = 0;
    vi.mocked(projectTarget).mockReturnValue({ path: wt, name: 'r', kind: 'directory' });
    await commands.get(id)?.run(undefined);
    expect(added()).toEqual([
      { path: wt, files: ['notes.txt', 'src/main/loose.ts', 'src/other.ts', 'srcs.ts'] },
    ]);
    vi.mocked(projectTarget).mockReset();
  });

  it('is off for a file the Commit window knows isn’t untracked; adds nothing where none is', async () => {
    await changesView(untracked);
    activeTab = `${wt}/src/main/app.ts`;
    await expect.poll(() => commands.isEnabled(id)).toBe(false);
    activeTab = `${wt}/notes.txt`;
    expect(commands.isEnabled(id)).toBe(true);
    activeTab = `${wt}/src/main/app.ts`;
    await commands.get(id)?.run(undefined);
    expect(added()).toEqual([]);
  });

  it('says why when adding fails', async () => {
    git.changes = untracked;
    activeTab = `${wt}/notes.txt`;
    git.failing = 'git.add';
    void commands.get(id)?.run(undefined);
    expect(await dialogText()).toContain('git.add failed');
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Failed to Add Files',
    );
  });
});

describe('the Git submenu’s Add to .gitignore', () => {
  const untracked: Change[] = [...CHANGES, { path: 'src/main/loose.ts', status: 'untracked' }];
  const tabs = () => opened.map((tab) => tab.id);

  it('adds the file to the worktree’s .gitignore, on a line of its own, and opens it', async () => {
    await changesView(untracked);
    const reads = host.params('git.changes').length;
    git.disk[`${wt}/.gitignore`] = 'dist';
    activeTab = `${wt}/notes.txt`;
    expect(commands.get('git.file.ignore')?.visible?.(undefined)).toBe(true);
    await commands.get('git.file.ignore')?.run(undefined);
    expect(git.disk[`${wt}/.gitignore`]).toBe('dist\n/notes.txt\n');
    expect(tabs()).toContain(`${wt}/.gitignore`);
    // Read again: the file is ignored now.
    expect(host.params('git.changes').length).toBeGreaterThan(reads);
  });

  it('adds a Project view folder, with its slash, after asking to create the .gitignore', async () => {
    git.changes = untracked;
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/src`, name: 'src', kind: 'directory' });
    void commands.get('git.file.ignore')?.run(undefined);
    expect(await dialogText()).toBe(`Create .gitignore file in ${wt}?`);
    // Cancelled: nothing written.
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(git.disk[`${wt}/.gitignore`]).toBeUndefined();
    void commands.get('git.file.ignore')?.run(undefined);
    await dialogText();
    await press('Create');
    await expect.poll(() => git.disk[`${wt}/.gitignore`]).toBe('/src/\n');
    // Not for the worktree itself.
    vi.mocked(projectTarget).mockReturnValue({ path: wt, name: 'r', kind: 'directory' });
    expect(commands.get('git.file.ignore')?.visible?.(undefined)).toBe(false);
    vi.mocked(projectTarget).mockReset();
  });

  it('lists each .gitignore in the file’s folder and above it, as IntelliJ’s, or adds one', async () => {
    git.changes = untracked;
    activeTab = `${wt}/src/main/loose.ts`;
    const entries = () => visibleEntries(services, 'editor/git/ignore');
    const labels = () => entries().map((entry) => ('label' in entry ? entry.label : ''));
    // None: the worktree's, to be made. Nothing but the exclude file before that's known.
    expect(labels()).toEqual(['.git/info/exclude']);
    await expect.poll(labels).toEqual(['Add to .gitignore', '.git/info/exclude']);
    git.disk[`${wt}/.gitignore`] = '';
    git.disk[`${wt}/src/main/.gitignore`] = 'dist\n';
    // Not above it.
    git.disk[`${wt}/docs/.gitignore`] = '';
    await expect.poll(labels).toEqual(['src/main/.gitignore', '.gitignore', '.git/info/exclude']);
    // The path is from the ignore file's folder.
    openMenu(services, 'editor/git/ignore', { x: 10, y: 10 });
    await userEvent.click(menuItem('src/main/.gitignore'));
    await expect.poll(() => git.disk[`${wt}/src/main/.gitignore`]).toBe('dist\n/loose.ts\n');
    expect(git.disk[`${wt}/.gitignore`]).toBe('');
    await expect.poll(tabs).toContain(`${wt}/src/main/.gitignore`);
    // A folder's own isn't one for it: its parent's are.
    vi.mocked(projectTarget).mockReturnValue({
      path: `${wt}/src/main`,
      name: 'main',
      kind: 'directory',
    });
    await expect.poll(labels).toEqual(['.gitignore', '.git/info/exclude']);
    vi.mocked(projectTarget).mockReset();
    // Not for a tracked file: no item, and nothing looked for.
    activeTab = undefined;
    expect(entries()).toEqual([]);
  });

  it('logs why the .gitignore files couldn’t be looked for', async () => {
    git.changes = untracked;
    activeTab = `${wt}/notes.txt`;
    const error = new Error('gone');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(host, 'request').mockRejectedValue(error);
    visibleEntries(services, 'editor/git/ignore');
    await expect
      .poll(() => logged.mock.calls)
      .toContainEqual(['Looking for .gitignore files failed', error]);
  });

  it('adds it to the repository’s .git/info/exclude instead', async () => {
    git.changes = untracked;
    activeTab = `${wt}/src/main/loose.ts`;
    await commands.get('git.file.exclude')?.run(undefined);
    expect(git.disk[`${wt}/.git/info/exclude`]).toBe('/src/main/loose.ts\n');
    expect(tabs()).toContain(`${wt}/.git/info/exclude`);
  });

  it('isn’t there for a file the Commit window has as tracked', async () => {
    await changesView(untracked);
    activeTab = `${wt}/src/main/app.ts`;
    await expect.poll(() => commands.get('git.file.ignore')?.visible?.(undefined)).toBe(false);
    expect(commands.get('git.file.exclude')?.visible?.(undefined)).toBe(false);
    activeTab = undefined;
    expect(commands.get('git.file.ignore')?.visible?.(undefined)).toBe(false);
  });

  it('says why when the ignore file can’t be found or read', async () => {
    git.changes = untracked;
    activeTab = `${wt}/notes.txt`;
    git.failing = 'git.excludeFile';
    void commands.get('git.file.exclude')?.run(undefined);
    expect(await dialogText()).toContain('git.excludeFile failed');
    await closeAll();
    git.failing = undefined;
    vi.spyOn(host, 'request').mockImplementation((method) =>
      method === 'fs.read' ? Promise.reject(new Error('unreadable')) : Promise.resolve(true),
    );
    void commands.get('git.file.ignore')?.run(undefined);
    expect(await dialogText()).toContain('unreadable');
  });
});

describe('the Git submenu’s Show Current Revision', () => {
  const id = 'git.file.showCurrentRevision';
  const words = [
    'app.ts',
    '',
    `Current version is ${'b'.repeat(40)}.`,
    'Modified by Ada',
    formatCommitDate(0),
    'Second\n\nWhy it changed',
  ];
  const centred = () => document.querySelector('.playground-centred-popup');
  /** A popup's lines, as IntelliJ's `<br/>`s part them. */
  const lines = (element: Element) => {
    const all = [''];
    for (const node of element.firstElementChild?.childNodes ?? []) {
      if (node.nodeName === 'BR') all.push('');
      else all.push(`${all.pop() as string}${node.textContent ?? ''}`);
    }
    return all;
  };

  it('shows the file’s last commit at the caret of its editor, in IntelliJ’s words', async () => {
    activeTab = `${wt}/src/main/app.ts`;
    const box = document.createElement('div');
    document.body.append(box);
    const handle = render(() => <CodeEditor path="src/main/app.ts" text={'a\nb\n'} />, box);
    dispose = () => {
      handle.dispose();
    };
    const root = (box.querySelector('.cerebro-editor-code') as HTMLElement)
      .shadowRoot as ShadowRoot;
    await userEvent.click(root.querySelector('.cm-content') as HTMLElement);
    expect(commands.isEnabled(id)).toBe(true);
    await commands.get(id)?.run(undefined);
    const hint = () => root.querySelector('.cerebro-hint');
    await expect.poll(hint).not.toBeNull();
    expect(lines(hint() as Element)).toEqual(words);
    expect(centred()).toBeNull();
    // The latest commit, asked of git for the file.
    expect(host.params('git.log').at(-1)).toEqual({
      worktree: wt,
      skip: 0,
      max: 1,
      filter: { paths: ['src/main/app.ts'] },
    });
  });

  it('shows it centred from the Project view or a tab’s menu, until Escape or a click elsewhere', async () => {
    vi.mocked(projectTarget).mockReturnValue({
      path: `${wt}/src/main/app.ts`,
      name: 'app.ts',
      kind: 'file',
    });
    await commands.get(id)?.run(undefined);
    expect(lines(centred() as Element)).toEqual(words);
    // A click in it keeps it, one elsewhere closes it.
    await userEvent.click(centred() as HTMLElement);
    expect(centred()).not.toBeNull();
    await userEvent.click(document.body, { position: { x: 5, y: 5 } });
    expect(centred()).toBeNull();
    vi.mocked(projectTarget).mockReset();
    // A tab's, not the active one.
    activeTab = `${wt}/notes.txt`;
    const menu = { group: 'g', tab: `${wt}/src/main/app.ts`, tabMenu: true as const };
    await commands.get(id)?.run(menu);
    expect(centred()).not.toBeNull();
    await userEvent.keyboard('a');
    expect(centred()).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(centred()).toBeNull();
  });

  it('is off when Show Diff is; shows nothing with no commit, and says on the console when git fails', async () => {
    await changesView();
    activeTab = `${wt}/notes.txt`;
    await expect.poll(() => commands.isEnabled(id)).toBe(false);
    // Shown all the same, as IntelliJ's.
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    activeTab = `${wt}/unchanged.ts`;
    await commands.get(id)?.run(undefined);
    expect(centred()).toBeNull();
    git.failing = 'git.log';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await commands.get(id)?.run(undefined);
    expect(logged.mock.calls[0]?.[0]).toBe('Reading the file’s current revision failed');
    expect(centred()).toBeNull();
  });
});

describe('the Git submenu’s Rollback…', () => {
  const rolledBack = () => host.params('git.rollback');
  const confirm = async () => {
    const text = await dialogText();
    await press('Rollback');
    await expect.poll(rolledBack).toHaveLength(1);
    return text;
  };

  it('rolls back the editor’s file, after asking, as IntelliJ’s RollbackAction', async () => {
    git.changes = CHANGES;
    activeTab = `${wt}/src/main/app.ts`;
    // The Commit window hasn't read the changes: on, and read as it runs.
    expect(commands.isEnabled('git.file.rollback')).toBe(true);
    commands.execute('git.file.rollback');
    expect(await confirm()).toContain('This file will be rolled back:');
    expect(rolledBack()).toEqual([{ path: wt, files: ['src/main/app.ts'], deleteAdded: false }]);
  });

  it('rolls back the changes under a Project view folder, from where it was renamed too', async () => {
    git.changes = CHANGES;
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/src`, name: 'src', kind: 'directory' });
    expect(commands.get('git.file.rollback')?.visible?.(undefined)).toBe(true);
    commands.execute('git.file.rollback');
    expect(await confirm()).toContain('These 2 files will be rolled back:');
    expect(rolledBack()).toEqual([
      { path: wt, files: ['src/main/app.ts', 'src/main/new.ts'], deleteAdded: false },
    ]);
    host.asked.length = 0;
    // A renamed file's old place: guide.md was moved to docs/.
    vi.mocked(projectTarget).mockReturnValue({
      path: `${wt}/guide.md`,
      name: 'guide.md',
      kind: 'file',
    });
    commands.execute('git.file.rollback');
    await confirm();
    expect(rolledBack()).toEqual([{ path: wt, files: ['docs/guide.md'], deleteAdded: false }]);
    vi.mocked(projectTarget).mockReset();
  });

  it('rolls back all the changes where the file has none, as IntelliJ’s', async () => {
    git.changes = CHANGES;
    activeTab = `${wt}/unchanged.ts`;
    commands.execute('git.file.rollback');
    // Not the untracked one.
    expect(await confirm()).toContain('These 4 files will be rolled back:');
    expect(rolledBack()).toEqual([
      {
        path: wt,
        files: ['src/main/app.ts', 'src/main/new.ts', 'README.md', 'docs/guide.md'],
        deleteAdded: false,
      },
    ]);
  });

  it('is off once the Commit window knows of no change; with none read, does nothing', async () => {
    await changesView([{ path: 'notes.txt', status: 'untracked' }]);
    activeTab = `${wt}/notes.txt`;
    await expect.poll(() => commands.isEnabled('git.file.rollback')).toBe(false);
    // In the Git submenu, after Show History.
    expect(commands.get('git.file.rollback')?.visible?.(undefined)).toBe(true);
    // Not known yet (another worktree's), and none there.
    workspace.openOrActivate({ id: `${wt}-other`, name: 'o', branch: 'main' });
    activeTab = `${wt}-other/a.ts`;
    git.changes = [];
    await commands.get('git.file.rollback')?.run(undefined);
    expect(document.querySelector('.cerebro-dialog')).toBeNull();
    workspace.close(`${wt}-other`);
  });

  it('says why when the changes can’t be read', async () => {
    activeTab = `${wt}/src/main/app.ts`;
    git.failing = 'git.changes';
    commands.execute('git.file.rollback');
    expect(await dialogText()).toContain('git.changes failed');
    expect(rolledBack()).toEqual([]);
  });
});

describe('Git → Current File → Show History', () => {
  it('shows the file’s history in the Log; off when Show Diff is', async () => {
    const id = 'git.file.showHistory';
    expect(commands.get(id)?.visible?.(undefined)).toBe(false);
    activeTab = `${wt}/src/main/app.ts`;
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    commands.execute(id);
    expect(histories.at(-1)).toEqual(['src/main/app.ts']);
    // A file git hasn't committed has no history, as IntelliJ's.
    await changesView();
    activeTab = `${wt}/notes.txt`;
    await expect.poll(() => commands.isEnabled(id)).toBe(false);
  });

  it('shows a Project view folder’s, or every selected row’s that git has', async () => {
    const id = 'git.file.showHistory';
    await changesView();
    const select = (...nodes: FileNode[]) => {
      vi.mocked(projectTarget).mockReturnValue(nodes[0]);
      vi.mocked(projectTargets).mockReturnValue(nodes);
    };
    const node = (path: string, kind: 'file' | 'directory' = 'file'): FileNode => ({
      path,
      name: path.split('/').at(-1) as string,
      kind,
    });
    const src = node(`${wt}/src`, 'directory');
    select(src);
    expect(commands.get(id)?.visible?.(undefined)).toBe(true);
    commands.execute(id);
    expect(histories.at(-1)).toEqual(['src/']);
    // The worktree's own.
    select(node(wt, 'directory'));
    commands.execute(id);
    expect(histories.at(-1)).toEqual(['/']);
    // notes.txt isn't committed; the scratch isn't the worktree's.
    select(src, node(`${wt}/README.md`), node(`${wt}/notes.txt`), node('/s/x.ts'));
    commands.execute(id);
    expect(histories.at(-1)).toEqual(['src/', 'README.md']);
    select(node(`${wt}/notes.txt`), node('/s/x.ts'));
    expect(commands.isEnabled(id)).toBe(false);
    vi.mocked(projectTarget).mockReset();
    vi.mocked(projectTargets).mockReset();
  });
});

describe('Git → Current File → Compare with Branch or Tag…', () => {
  const groups = () =>
    [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent);

  it('shows the file as it is against a branch or tag chosen, as IntelliJ’s', async () => {
    const visible = () => commands.get('git.file.compareWithBranch')?.visible?.(undefined);
    expect(visible()).toBe(false);
    // Any file, git's or not: the diff says if it isn't in the branch.
    activeTab = `${wt}/notes.txt`;
    expect(visible()).toBe(true);
    commands.execute('git.file.compareWithBranch');
    // The current branch left out, and origin/HEAD; in IntelliJ's order.
    expect(await popupItems()).toEqual(['feature-9', 'feature-10', 'origin/main', 'v1.0']);
    expect(groups()).toEqual(['Local', 'Remote', 'Tags']);
    expect(document.querySelector('.playground-popup__title')?.textContent).toBe(
      'Select Branch to Compare',
    );
    await userEvent.keyboard('v1{Enter}');
    expect(opened.at(-1)).toEqual(diffTab('notes.txt', { from: 'refs/tags/v1.0' }));
    expect(opened.at(-1)?.id).toBe('diff@refs/tags/v1.0..:notes.txt');
    expect(diffRange('diff@refs/tags/v1.0..:notes.txt')).toEqual({ from: 'refs/tags/v1.0' });
    expect(diffPath('diff@refs/tags/v1.0..:notes.txt')).toBe('notes.txt');
    // Escape: nothing opened.
    commands.execute('git.file.compareWithBranch');
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(opened).toHaveLength(1);
    expect(menus.entries('main/git/file')).toContainEqual({
      command: 'git.file.compareWithBranch',
    });
  });

  it('lists the recent branches first, but the current one, and favorites first, as IntelliJ’s', async () => {
    activeTab = `${wt}/notes.txt`;
    // The latest first; the current branch and a detached HEAD's passed over.
    git.checkouts = ['main', 'feature-10', 'HEAD'];
    setFavorite(repositoryOf(wt), 'refs/tags/v1.0', true);
    commands.execute('git.file.compareWithBranch');
    expect(await popupItems()).toEqual(['feature-10', 'feature-9', 'origin/main', 'v1.0']);
    expect(groups()).toEqual(['Recent', 'Local', 'Remote', 'Tags']);
    await closeAll();
    // Favorites first, with their star (origin/main is one, as IntelliJ's main is).
    git.checkouts = [];
    setFavorite(repositoryOf(wt), 'refs/heads/feature-10', true);
    commands.execute('git.file.compareWithBranch');
    expect(await popupItems()).toEqual(['feature-10', 'feature-9', 'origin/main', 'v1.0']);
    const starred = [...document.querySelectorAll('.cerebro-popup-item')]
      .filter((item) => item.querySelector('.cerebro-popup-item__icon svg'))
      .map((item) => item.querySelector('.cerebro-popup-item__label')?.textContent);
    expect(starred).toEqual(['feature-10', 'origin/main', 'v1.0']);
    await closeAll();
    setFavorite(repositoryOf(wt), 'refs/heads/feature-10', false);
    setFavorite(repositoryOf(wt), 'refs/tags/v1.0', false);
    // Where the recent can't be read (no commit yet), none is recent.
    git.failing = 'git.recentCheckouts';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    commands.execute('git.file.compareWithBranch');
    expect(await popupItems()).toEqual(['feature-9', 'feature-10', 'origin/main', 'v1.0']);
    expect(logged.mock.calls[0]?.[0]).toBe('Reading the recent branches failed');
  });

  it('compares a folder of the Project view, or the worktree’s own, in the Changes tool window', async () => {
    const visible = () => commands.get('git.file.compareWithBranch')?.visible?.(undefined);
    // This test's worktree, on main: the current branch the title names.
    const worktrees = (projectOf('/r') as ProjectState).worktrees;
    worktrees.set([...worktrees.peek(), { id: wt, name: 't', branch: 'main' }]);
    const box = document.createElement('div');
    document.body.append(box);
    const handle = render(
      () => <DiffWithWorkingTree services={services} open={(tab) => opened.push(tab)} />,
      box,
    );
    dispose = () => {
      handle.dispose();
    };
    const differing: Change[] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'b.ts', status: 'modified' },
    ];
    git.turnFiles['refs/heads/feature-9..undefined'] = differing;
    git.turnFiles['refs/tags/v1.0..undefined'] = differing;
    const explanation = () =>
      document.querySelector('.playground-compare__explanation')?.textContent;
    const shownRows = () =>
      [...box.querySelectorAll('.cerebro-tree-row')].map((r) => r.getAttribute('data-key'));
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/src`, name: 'src', kind: 'directory' });
    expect(visible()).toBe(true);
    // Not Show Diff's, which IntelliJ's has for a file alone.
    expect(commands.get('git.file.showDiff')?.visible?.(undefined)).toBe(false);
    await unsavedEdit(host, `${wt}/src/main/app.ts`);
    commands.execute('git.file.compareWithBranch');
    await popupItems();
    await userEvent.keyboard('feature-9{Enter}');
    await expect
      .poll(explanation)
      .toBe('Difference Between feature-9 and main (Local) Versions in src');
    // The folder's files alone; what git compares saved first.
    await expect.poll(shownRows).toContain('src/a.ts');
    expect(shownRows()).not.toContain('b.ts');
    expect(unsavedFiles()).toEqual([]);
    expect(revealed).toBeGreaterThan(0);
    expect(opened).toEqual([]);
    // The worktree's own: all of them.
    vi.mocked(projectTarget).mockReturnValue({ path: wt, name: 'r', kind: 'directory' });
    commands.execute('git.file.compareWithBranch');
    await popupItems();
    await userEvent.keyboard('v1{Enter}');
    await expect.poll(explanation).toBe('Difference Between v1.0 and main (Local) Versions in r');
    await expect.poll(shownRows).toContain('b.ts');
    // Escape: nothing shown.
    commands.execute('git.file.compareWithBranch');
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(explanation()).toBe('Difference Between v1.0 and main (Local) Versions in r');
    // A file selected there is a file's, a group nothing.
    vi.mocked(projectTarget).mockReturnValue({ path: `${wt}/a.ts`, name: 'a.ts', kind: 'file' });
    expect(visible()).toBe(true);
    vi.mocked(projectTarget).mockReturnValue(null);
    expect(visible()).toBe(false);
    vi.mocked(projectTarget).mockReset();
    worktrees.set(worktrees.peek().filter((w) => w.id !== wt));
  });

  it('says on the console when the branches can’t be read', async () => {
    activeTab = `${wt}/notes.txt`;
    git.failing = 'git.tags';
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    commands.execute('git.file.compareWithBranch');
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the branches failed');
    logged.mockRestore();
    expect(document.querySelector('.cerebro-popup')).toBeNull();
  });
});

describe('Rollback', () => {
  it('rolls back the selection’s tracked files, after asking, deleting added ones if told', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:src/main/`));
    expect(commands.isEnabled('changes.rollback', FROM_VIEW)).toBe(true);
    commands.execute('changes.rollback', FROM_VIEW);
    expect(await dialogText()).toContain('These 2 files will be rolled back:');
    expect(await dialogText()).toContain('src/main/app.ts');
    await userEvent.click((await dialog()).querySelector('input[type="checkbox"]') as Element);
    await press('Rollback');
    await expect
      .poll(() => host.params('git.rollback'))
      .toEqual([{ path: wt, files: ['src/main/app.ts', 'src/main/new.ts'], deleteAdded: true }]);
  });

  it('saves the documents first, as IntelliJ’s `RollbackDialogAction`: what’s rolled back is on disk', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await unsavedEdit(host, `${wt}/src/main/app.ts`);
    await userEvent.click(row(`${GROUP}:src/main/`));
    commands.execute('changes.rollback', FROM_VIEW);
    await press('Rollback');
    await expect.poll(() => host.params('git.rollback')).toHaveLength(1);
    expect(savedBefore(host, `${wt}/src/main/app.ts`, 'git.rollback')).toBe(true);
  });

  it('asks about one file, rolls back nothing if cancelled, and says why it couldn’t', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:README.md`));
    commands.execute('changes.rollback', FROM_VIEW);
    expect(await dialogText()).toBe('This file will be rolled back:README.md');
    await press('Cancel');
    git.failing = 'git.rollback';
    commands.execute('changes.rollback', FROM_VIEW);
    await press('Rollback');
    expect(await dialogText()).toBe('git.rollback failed');
    expect(host.params('git.rollback')).toHaveLength(1);
    // Nothing to roll back in an untracked file, or the untracked group.
    await press('Close');
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    expect(commands.isEnabled('changes.rollback', FROM_VIEW)).toBe(false);
    await userEvent.click(row(UNVERSIONED));
    expect(commands.isEnabled('changes.rollback', FROM_VIEW)).toBe(false);
    // The whole group of changes, every tracked file.
    await userEvent.click(row(GROUP));
    expect(commands.isEnabled('changes.rollback', FROM_VIEW)).toBe(true);
  });
});

describe('Create Patch… and Copy as Patch to Clipboard', () => {
  it('make a patch of the selection, saved first, under the commit message, as IntelliJ’s', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    setCommitMessage(wt, 'Fix it\n');
    await unsavedEdit(host, `${wt}/src/main/app.ts`);
    await userEvent.click(row(GROUP));
    expect(commands.isEnabled('changes.createPatch', FROM_VIEW)).toBe(true);
    commands.execute('changes.createPatch', FROM_VIEW);
    await expect.poll(async () => (await dialog()).textContent).toContain('Patch File Settings');
    await press('OK');
    await expect.poll(dialogText).toContain(`Successfully created patch ${wt}/Fix_it.patch`);
    await press('Close');
    const tracked = [
      'src/main/app.ts',
      'src/main/new.ts',
      'README.md',
      'guide.md',
      'docs/guide.md',
    ];
    expect(host.params('git.createPatch')).toEqual([
      {
        path: wt,
        files: tracked,
        untracked: [],
        base: wt,
        reverse: false,
        message: 'Fix it',
        file: `${wt}/Fix_it.patch`,
      },
    ]);
    expect(savedBefore(host, `${wt}/src/main/app.ts`, 'git.createPatch')).toBe(true);
    setCommitMessage(wt, '');
  });

  it('copies an untracked file’s as a new one, without asking; says why it couldn’t', async () => {
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    setCommitMessage(wt, 'Add notes');
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    commands.execute('changes.copyPatch', FROM_VIEW);
    await expect.poll(() => copied.mock.calls).toEqual([['the patch']]);
    expect(host.params('git.createPatch').at(-1)).toEqual({
      path: wt,
      files: ['notes.txt'],
      untracked: ['notes.txt'],
      base: wt,
      reverse: false,
      message: 'Add notes',
    });
    expect(notifications.all.get(0)?.title).toBe('Patch copied to clipboard');
    git.failing = 'git.createPatch';
    commands.execute('changes.copyPatch', FROM_VIEW);
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Patch Creation Failed');
    expect(notifications.all.get(0)?.content).toBe('git.createPatch failed');
    // No message being written: no header.
    git.failing = undefined;
    setCommitMessage(wt, '');
    commands.execute('changes.copyPatch', FROM_VIEW);
    await expect.poll(() => copied.mock.calls).toHaveLength(2);
    expect(host.params('git.createPatch').at(-1)).not.toHaveProperty('message');
    // From the agent's changes: not theirs.
    expect(commands.isEnabled('changes.copyPatch', { source: 'agent' })).toBe(false);
  });
});

describe('Rollback, the environment closed meanwhile', () => {
  it('rolls back nothing', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:README.md`));
    commands.execute('changes.rollback', FROM_VIEW);
    await dialog();
    workspace.close(wt);
    await press('Rollback');
    expect(host.params('git.rollback')).toEqual([]);
  });
});

describe('a file edited, not saved yet', () => {
  const edit = async (path: string) => {
    const doc = (await documentFor(path)) as EditorDocument;
    doc.edit([{ from: 0, to: 0, insert: 'x' }]);
    return doc;
  };

  it('shows as modified at its first edit, as IntelliJ’s, if git tracks it', async () => {
    await changesView([]);
    expect(empty()).toBe('No changes');
    const reads = () => host.params('git.changes').length;
    const before = reads();
    await edit(`${wt}/src/a.ts`);
    await expect.poll(rows).toEqual(['Changes1 file', 'src1 file', 'a.ts']);
    expect(
      row('\u0000changes:src/a.ts').querySelector('.playground-change--modified'),
    ).not.toBeNull();
    expect(host.params('git.tracked')).toEqual([{ path: wt, files: ['src/a.ts'] }]);
    // Typing on doesn't read the lists again: it's listed.
    await edit(`${wt}/src/a.ts`);
    expect(reads()).toBe(before + 1);
    // One git doesn't track is asked about once, until it's saved; one elsewhere, not at all.
    await edit(`${wt}/untracked.ts`);
    await expect.poll(reads).toBe(before + 2);
    await edit(`${wt}/untracked.ts`);
    await edit('/elsewhere/b.ts');
    expect(reads()).toBe(before + 2);
    expect(rows()).toEqual(['Changes1 file', 'src1 file', 'a.ts']);
    // Listed by git as well (once saved, say): once.
    git.changes = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'c.ts', status: 'modified' },
    ];
    await refreshChanges(wt);
    expect(rows()).toEqual(['Changes2 files', 'src1 file', 'a.ts', 'c.ts']);
    // A file listed already isn't asked about.
    await edit(`${wt}/c.ts`);
    expect(reads()).toBe(before + 3);
    // A read that fails is logged.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.failing = 'git.changes';
    await edit(`${wt}/d.ts`);
    await expect
      .poll(() => logged.mock.calls[0])
      .toEqual(['Reading the changes failed', new Error('git.changes failed')]);
  });

  it('is saved as it’s committed, so the commit has the edit', async () => {
    await changesView([]);
    git.disk[`${wt}/b.ts`] = 'b';
    const doc = await edit(`${wt}/b.ts`);
    await expect.poll(rows).toEqual(['Changes1 file', 'b.ts']);
    const message = document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
    await userEvent.type(message, 'Edit b');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect.poll(() => host.params('git.commit')).toHaveLength(1);
    expect(git.disk[`${wt}/b.ts`]).toBe('xb');
    expect(doc.modified.peek()).toBe(false);
    expect(unsavedFiles()).not.toContain(`${wt}/b.ts`);
  });
});

describe('what Delete takes in the Commit window', () => {
  const paths = (context?: unknown) =>
    deletable(context)?.map(({ path, kind }) => [path.slice(wt.length + 1), kind]);

  it('is every file selected, a folder’s or a group’s once, but those gone already', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:src/main/`));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row(`${GROUP}:src/main/app.ts`));
    await userEvent.click(row(`${GROUP}:README.md`));
    await userEvent.click(row(UNVERSIONED));
    await userEvent.keyboard('{/Control}');
    expect(paths(FROM_VIEW)).toEqual([
      ['src/main/app.ts', 'file'],
      ['src/main/new.ts', 'file'],
      ['notes.txt', 'file'],
    ]);
  });

  it('is nothing from another window, or with the keyboard elsewhere', async () => {
    await changesView();
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    expect(paths()).toEqual([['notes.txt', 'file']]);
    expect(paths(FROM_AGENT)).toBeUndefined();
    await userEvent.click(document.querySelector('.playground-commit__message') as Element);
    expect(paths()).toBeUndefined();
  });
});

describe('several rows selected', () => {
  it('Jump to Source opens a hundred files at most, as IntelliJ’s', async () => {
    const many = Array.from({ length: 101 }, (_, n): Change => ({
      path: `f${String(n).padStart(3, '0')}.ts`,
      status: 'modified',
    }));
    await changesView(many);
    await userEvent.click(row(GROUP));
    opened.length = 0;
    commands.execute('changes.jumpToSource', FROM_VIEW);
    expect(opened).toHaveLength(100);
    expect(opened.at(-1)).toEqual({ id: `${wt}/f099.ts`, title: 'f099.ts' });
  });

  it('Show Diff goes through their files, from the first; Rollback, Shelve and Space take them all', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:src/main/`));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    await userEvent.click(row(`${GROUP}:README.md`));
    await userEvent.keyboard('{/Control}');
    // F4 opens each, as IntelliJ's: a folder's files, not a deleted one, the last shown.
    opened.length = 0;
    commands.execute('changes.jumpToSource', FROM_VIEW);
    expect(opened).toEqual([
      { id: `${wt}/src/main/app.ts`, title: 'app.ts' },
      { id: `${wt}/src/main/new.ts`, title: 'new.ts' },
      { id: `${wt}/notes.txt`, title: 'notes.txt' },
    ]);
    // As IntelliJ's ChangesListViewDiffableSelectionUtil: the selection, a folder's files with it.
    expect(commands.isEnabled('changes.showDiff', FROM_VIEW)).toBe(true);
    commands.execute('changes.showDiff', FROM_VIEW);
    expect(opened.at(-1)).toEqual({ id: 'diff:src/main/app.ts', title: 'app.ts' });
    expect(chains.at(-1)).toEqual(['src/main/app.ts', 'src/main/new.ts', 'README.md', 'notes.txt']);
    // Shelve starts from them; Space puts them all in, then takes them out.
    expect(toShelve(FROM_VIEW)?.chosen.map((c) => c.path)).toEqual([
      'src/main/app.ts',
      'src/main/new.ts',
      'README.md',
      'notes.txt',
    ]);
    (document.querySelector('.playground-changes .cerebro-tree') as HTMLElement).focus();
    await userEvent.keyboard(' ');
    expect(include(`${UNVERSIONED}:notes.txt`).checked).toBe(true);
    expect(include(`${GROUP}:README.md`).checked).toBe(true);
    await userEvent.keyboard(' ');
    expect(include(`${UNVERSIONED}:notes.txt`).checked).toBe(false);
    expect(include(`${GROUP}:src/main/app.ts`).checked).toBe(false);
    expect(include(`${GROUP}:docs/guide.md`).checked).toBe(true);
    // Rollback: the tracked ones.
    commands.execute('changes.rollback', FROM_VIEW);
    expect(await dialogText()).toContain('These 3 files will be rolled back:');
    await press('Rollback');
    await expect
      .poll(() => host.params('git.rollback'))
      .toEqual([
        {
          path: wt,
          files: ['src/main/app.ts', 'src/main/new.ts', 'README.md'],
          deleteAdded: false,
        },
      ]);
  });

  it('Show Diff takes a folder and its file once, and is off with only ignored files', async () => {
    git.ignored = ['debug.log', 'trace.log'];
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:src/main/`));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row(`${GROUP}:src/main/new.ts`));
    await userEvent.keyboard('{/Shift}');
    commands.execute('changes.showDiff', FROM_VIEW);
    expect(chains.at(-1)).toEqual(['src/main/app.ts', 'src/main/new.ts']);
    commands.execute('changes.showIgnored', FROM_VIEW);
    await expect.poll(rows).toContain('Ignored Files2 files');
    await userEvent.dblClick(row(IGNORED));
    await expect.poll(rows).toContain('debug.log');
    await userEvent.click(row(`${IGNORED}:debug.log`));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row(`${IGNORED}:trace.log`));
    await userEvent.keyboard('{/Shift}');
    expect(commands.isEnabled('changes.showDiff', FROM_VIEW)).toBe(false);
    commands.execute('changes.showIgnored', FROM_VIEW);
    git.ignored = [];
  });
});

describe('what goes into the commit', () => {
  it('is every tracked file, untracked ones once put in, flipped by a checkbox or Space', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    expect([include(GROUP).checked, include(UNVERSIONED).checked]).toEqual([true, false]);
    await userEvent.click(include(`${GROUP}:src/main/app.ts`));
    expect([include(GROUP).checked, include(GROUP).indeterminate]).toEqual([false, true]);
    expect(include(`${GROUP}:src/main/`).indeterminate).toBe(true);
    await userEvent.click(include(GROUP));
    expect(include(`${GROUP}:src/main/app.ts`).checked).toBe(true);
    await userEvent.click(include(GROUP));
    expect(include(`${GROUP}:README.md`).checked).toBe(false);
    await userEvent.click(row(UNVERSIONED));
    await userEvent.keyboard(' ');
    expect(include(`${UNVERSIONED}:notes.txt`).checked).toBe(true);
    await userEvent.keyboard(' ');
    expect(include(`${UNVERSIONED}:notes.txt`).checked).toBe(false);
    // Double clicking the checkbox doesn't open the file.
    await userEvent.dblClick(include(`${GROUP}:src/main/app.ts`));
    expect(opened).toEqual([]);
    // Shelve Changes starts from the selection (the row double clicked), from the window's menu;
    // else from what goes in.
    expect(toShelve(FROM_VIEW)?.chosen.map((c) => c.path)).toEqual(['src/main/app.ts']);
    await userEvent.click(include(GROUP));
    expect(toShelve(undefined)?.chosen).toHaveLength(4);
    // From another window, not the selection.
    expect(toShelve({ source: 'shelf' })?.chosen).toHaveLength(4);
    expect(toShelve(undefined)?.files).toHaveLength(5);
  });

  it('isn’t flipped by Space outside the tree, or with nothing selected', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    const field = document.querySelector('.playground-commit__message') as HTMLElement;
    await userEvent.click(field);
    await userEvent.keyboard(' ');
    expect(include(GROUP).checked).toBe(true);
    // The selected file gone since, as after a commit.
    await userEvent.click(row(`${UNVERSIONED}:notes.txt`));
    git.changes = CHANGES.slice(0, 4);
    commands.execute('changes.refresh', FROM_VIEW);
    await expect.poll(rows).toHaveLength(7);
    await userEvent.keyboard(' ');
    expect(include(GROUP).checked).toBe(true);
  });
});

describe('changelists', () => {
  const SECOND = `${GROUP}1`;
  const run = (id: string) => {
    commands.execute(`changes.${id}`, FROM_VIEW);
  };
  const can = (id: string) =>
    commands.get(`changes.${id}`)?.visible?.(FROM_VIEW) ??
    commands.isEnabled(`changes.${id}`, FROM_VIEW);
  const bold = (key: string) =>
    getComputedStyle(row(key).querySelector('.playground-changes__group') as Element).fontWeight;
  /** Moves the selected files to a list, by its name in the popup. */
  const move = async (to: string) => {
    run('moveToList');
    await expect.poll(popupItems).toContain(to);
    await userEvent.keyboard(`${to}{Enter}`);
  };
  /** The window with README.md in a second list, Agent's. */
  const two = async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(row(`${GROUP}:README.md`));
    await move('New Changelist…');
    await answer('Agent’s');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row(`${SECOND}:README.md`)).toBeDefined();
  };

  it('hold the files moved to them, which go into the commit once put in', async () => {
    await two();
    expect(rows().slice(0, 1)).toEqual(['Changes3 files']);
    expect(row(SECOND).textContent).toContain('Agent’s1 file');
    expect([bold(GROUP), bold(SECOND)]).toEqual(['600', '400']);
    expect([include(GROUP).checked, include(SECOND).checked]).toEqual([true, false]);
    expect(toShelve(undefined)?.chosen.map((c) => c.path)).not.toContain('README.md');
    await userEvent.click(include(SECOND));
    expect(toShelve(undefined)?.chosen.map((c) => c.path)).toContain('README.md');
    await userEvent.click(include(SECOND));
    expect(include(SECOND).checked).toBe(false);
    // Commit File… puts it in, from whichever list.
    activeTab = `${wt}/README.md`;
    await commands.get('git.file.commit')?.run(undefined);
    await expect.poll(() => include(SECOND).checked).toBe(true);
    expect(include(GROUP).checked).toBe(false);
    // Moved to one there is already, with the list it's in not offered.
    await userEvent.click(row(`${SECOND}:README.md`));
    run('moveToList');
    await expect.poll(popupItems).toEqual(['Changes', 'New Changelist…']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row(`${GROUP}:README.md`)).toBeDefined();
    expect(row(SECOND).textContent).toContain('Agent’s');
  });

  it('are made active, new changes then going in, which are what’s committed', async () => {
    await two();
    // Neither for the active one, nor for a file.
    await userEvent.click(row(`${GROUP}:docs/guide.md`));
    expect([can('activateList'), can('editList'), can('moveToList')]).toEqual([false, false, true]);
    await userEvent.click(row(GROUP));
    expect([can('activateList'), can('editList'), can('removeList')]).toEqual([false, true, false]);
    // Nor for several rows.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row(SECOND));
    await userEvent.keyboard('{/Control}');
    expect([can('activateList'), can('editList')]).toEqual([false, false]);
    await userEvent.click(row(SECOND));
    run('activateList');
    await expect.poll(() => rows()[0]).toBe('Agent’s1 file');
    expect([bold(GROUP), bold(SECOND)]).toEqual(['400', '600']);
    expect([include(GROUP).checked, include(SECOND).checked]).toEqual([false, true]);
    git.changes = [...CHANGES, { path: 'later.ts', status: 'modified' }];
    commands.execute('changes.refresh', FROM_VIEW);
    await expect.poll(() => row(`${SECOND}:later.ts`)).toBeDefined();
    // Kept: the window's worktree as another run has it.
    expect(new Changelists(wt).all.map((list) => list.name)).toEqual(['Agent’s', 'Changes']);
  });

  it('have a commit message each, the active one’s in the field', async () => {
    await two();
    const field = () =>
      document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
    const activate = async (key: string) => {
      await userEvent.click(row(key));
      run('activateList');
      await expect.poll(() => bold(key)).toBe('600');
    };
    await userEvent.fill(field(), 'Mine');
    await activate(SECOND);
    // Nothing written for it: its name.
    expect(field().value).toBe('Agent’s');
    expect(localStorage.getItem(`cerebro.commit.message:${wt}`)).toBe('Agent’s');
    await userEvent.fill(field(), 'What it did');
    await activate(GROUP);
    expect(field().value).toBe('Mine');
    // The amended commit's stays, the list's coming back once Amend is off.
    commands.execute('changes.amend', FROM_VIEW);
    await expect.poll(() => field().value).not.toBe('Mine');
    const amended = field().value;
    await activate(SECOND);
    expect(field().value).toBe(amended);
    commands.execute('changes.amend', FROM_VIEW);
    await expect.poll(() => field().value).toBe('What it did');
  });

  it('are named, no two alike, and deleted, their files going to the active one', async () => {
    await two();
    await userEvent.click(row(SECOND));
    run('editList');
    const field = (await dialog()).querySelector('input') as HTMLInputElement;
    expect(field.value).toBe('Agent’s');
    await userEvent.fill(field, 'Changes');
    await expect.poll(dialogText).toContain('There is already a changelist named “Changes”');
    await userEvent.fill(field, 'Claude’s');
    await press('OK');
    await expect.poll(() => row(SECOND).textContent).toContain('Claude’s');
    // Asked first, as it has files.
    await userEvent.click(row(SECOND));
    run('removeList');
    expect(await dialogText()).toBe('Delete “Claude’s”? Its changes move to “Changes”.');
    await press('Cancel');
    await userEvent.click(row(SECOND));
    run('removeList');
    await press('Delete');
    await expect.poll(() => row(SECOND)).toBeUndefined();
    expect(row(`${GROUP}:README.md`)).toBeDefined();
    // Not asked about an empty one.
    run('newList');
    await answer('Empty');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row(SECOND)).toBeDefined();
    await userEvent.click(row(SECOND));
    run('removeList');
    await expect.poll(() => row(SECOND)).toBeUndefined();
  });

  it('take the files and folders dragged to them, onto a row of theirs too', async () => {
    const drag = (from: string, to: string) =>
      userEvent.dragAndDrop(row(from), row(to), { targetPosition: { x: 60, y: 12 } });
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    // Nowhere to go with one list.
    expect(row(`${GROUP}:README.md`).draggable).toBe(false);
    await userEvent.click(row(`${GROUP}:README.md`));
    await move('New Changelist…');
    await answer('Agent’s');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row(`${SECOND}:README.md`)).toBeDefined();
    expect([row(GROUP).draggable, row(`${UNVERSIONED}:notes.txt`).draggable]).toEqual([
      false,
      false,
    ]);
    await drag(`${GROUP}:src/main/`, SECOND);
    await expect.poll(() => row(`${SECOND}:src/main/new.ts`)).toBeDefined();
    await drag(`${SECOND}:README.md`, `${GROUP}:docs/`);
    await expect.poll(() => row(`${GROUP}:README.md`)).toBeDefined();
    // Not to where it is, nor to what isn't a list.
    const were = rows();
    await drag(`${GROUP}:README.md`, GROUP);
    await drag(`${GROUP}:README.md`, `${UNVERSIONED}:notes.txt`);
    await drag(`${GROUP}:README.md`, UNVERSIONED);
    expect(rows()).toEqual(were);
    git.failing = 'git.changes';
    await drag(`${GROUP}:README.md`, SECOND);
    expect(await dialogText()).toContain('git.changes failed');
  });

  it('stay as they are when what’s asked is cancelled', async () => {
    await two();
    const were = rows();
    for (const id of ['newList', 'editList']) {
      await userEvent.click(row(SECOND));
      run(id);
      await dialog();
      await press('Cancel');
    }
    await userEvent.click(row(`${GROUP}:docs/guide.md`));
    run('moveToList');
    await expect.poll(popupItems).toHaveLength(2);
    await userEvent.keyboard('{Escape}');
    run('moveToList');
    await expect.poll(popupItems).toHaveLength(2);
    await userEvent.keyboard('New{Enter}');
    await dialog();
    await press('Cancel');
    expect(rows()).toEqual(were);
    // Only the Commit window's.
    expect(commands.isEnabled('changes.newList', FROM_AGENT)).toBe(false);
    expect(commands.isEnabled('changes.moveToList', FROM_AGENT)).toBe(false);
  });
});

describe('Commit', () => {
  const message = () =>
    document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
  const error = () => document.querySelector('.playground-commit__error')?.textContent;
  const commitButton = () =>
    [...document.querySelectorAll('.playground-commit button')].find(
      (b) => b.textContent === 'Commit',
    ) as HTMLButtonElement;

  const button = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.playground-commit button')].find(
      (b) => b.textContent === label,
    ) as HTMLButtonElement;
  /** What the checks found, or that they run. */
  const found = () =>
    [...document.querySelectorAll('.playground-commit__found')].map((line) => line.textContent);

  it('says what’s missing first', async () => {
    await changesView([CHANGES[4] as Change]);
    await expect.poll(rows).toHaveLength(3);
    await userEvent.click(commitButton());
    expect(error()).toBe('Select files to commit and specify commit message');
    expect(message().classList).toContain('playground-commit__message--invalid');
    await userEvent.type(message(), 'Add notes');
    expect(error()).toBeUndefined();
    await userEvent.click(commitButton());
    expect(error()).toBe('Select files to commit');
    await userEvent.click(include(UNVERSIONED));
    await userEvent.clear(message());
    await userEvent.click(commitButton());
    expect(error()).toBe('Specify commit message');
    expect(host.params('git.commit')).toEqual([]);
  });

  it('commits the files put in, with the message, by the button or Ctrl+Enter', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.click(include(`${GROUP}:README.md`));
    await userEvent.type(message(), 'Change things');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect
      .poll(() => host.params('git.commit'))
      .toEqual([
        {
          path: wt,
          files: ['src/main/app.ts', 'src/main/new.ts', 'docs/guide.md'],
          message: 'Change things',
          amend: false,
          signOff: false,
        },
      ]);
    await expect.poll(() => message().value).toBe('');
    // As IntelliJ's notification.
    expect(notifications.all.get(0)).toMatchObject({
      title: '3 files committed',
      content: 'Change things',
      type: 'information',
      display: 'sticky',
    });
    // Enter alone is a new line.
    await userEvent.type(message(), 'a{Enter}b');
    expect(message().value).toBe('a\nb');
    await userEvent.click(commitButton());
    await expect.poll(() => host.params('git.commit')).toHaveLength(2);
  });

  describe('of some lines of a file', () => {
    const APP = 'src/main/app.ts';
    const GUIDE = 'docs/guide.md';
    const appRow = `${GROUP}:${APP}`;
    /** Leaves a line of a file's own out of the commit, as its diff's checkbox does. */
    const leaveOut = (path: string, line: number) => {
      const [base, now] = [git.committed[path], git.texts[path]] as [string, string];
      const lines = { side: 'b' as const, first: line, last: line };
      const goes = commitWith(textOf(base), textOf(now), true, [lines], false);
      choose(wt, [{ path }], goes);
    };
    beforeEach(() => {
      git.committed = { [APP]: 'one\ntwo\nthree\n', [GUIDE]: 'guide\nto\nall\n' };
      git.texts = { [APP]: 'ONE\ntwo\nTHREE\n', [GUIDE]: 'GUIDE\nto\nALL\n' };
    });
    afterEach(() => {
      git.committed = {};
      git.texts = {};
    });

    it('shows the file as partly in, all of it put in by a click', async () => {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      leaveOut(APP, 0);
      await expect.poll(() => include(appRow).indeterminate).toBe(true);
      expect(include(GROUP).indeterminate).toBe(true);
      await userEvent.click(include(appRow));
      expect([include(appRow).checked, include(appRow).indeterminate]).toEqual([true, false]);
      expect(include(GROUP).checked).toBe(true);
    });

    it('commits them, the rest left out of the next too until put in', async () => {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      leaveOut(APP, 0);
      await userEvent.type(message(), 'Three{Control>}{Enter}{/Control}');
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(host.params('git.commit')[0]).toMatchObject({
        files: [APP, 'src/main/new.ts', 'README.md', GUIDE],
        parts: [{ path: APP, text: 'one\ntwo\nTHREE\n' }],
      });
      await expect.poll(() => message().value).toBe('');
      await expect.poll(() => include(appRow).checked).toBe(false);
      expect(include(appRow).indeterminate).toBe(false);
    });

    it('commits the file whole where what was left out is no longer there', async () => {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      leaveOut(APP, 0);
      git.texts[APP] = 'one\ntwo\nTHREE\n';
      await userEvent.type(message(), 'Three{Control>}{Enter}{/Control}');
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(host.params('git.commit')[0]).not.toHaveProperty('parts');
    });

    it('leaves out a file with nothing left to go in, but a renamed one, and says when that’s all', async () => {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      for (const path of [APP, GUIDE]) leaveOut(path, 0);
      // The lines that were to go in, put back.
      git.texts = { [APP]: 'ONE\ntwo\nthree\n', [GUIDE]: 'GUIDE\nto\nall\n' };
      await userEvent.click(include(`${GROUP}:README.md`));
      await userEvent.click(include(`${GROUP}:src/main/new.ts`));
      await userEvent.type(message(), 'Rename{Control>}{Enter}{/Control}');
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(host.params('git.commit')[0]).toMatchObject({
        files: [GUIDE],
        parts: [{ path: GUIDE, text: 'guide\nto\nall\n' }],
      });
      // Without it, there's nothing.
      await expect.poll(() => message().value).toBe('');
      await userEvent.type(message(), 'Nothing{Control>}{Enter}{/Control}');
      await expect.poll(error).toBe('Select files to commit');
      expect(host.params('git.commit')).toHaveLength(1);
      expect(message().value).toBe('Nothing');
    });
  });

  it('keeps the message typed for the worktree, as IntelliJ’s changelist, till it’s committed', async () => {
    // As kept by an earlier run.
    localStorage.setItem(`cerebro.commit.message:${wt}`, 'Half written');
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    expect(message().value).toBe('Half written');
    await userEvent.type(message(), ' more');
    expect(localStorage.getItem(`cerebro.commit.message:${wt}`)).toBe('Half written more');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect.poll(() => message().value).toBe('');
    expect(localStorage.getItem(`cerebro.commit.message:${wt}`)).toBeNull();
    // Storage that can't be used: still typed, and read as none.
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await userEvent.type(message(), 'x');
    expect(message().value).toBe('x');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    dispose?.();
    document.body.replaceChildren();
    wt = `${wt}-other`;
    workspace.openOrActivate({ id: wt, name: 'r', branch: 'main' });
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    expect(message().value).toBe('');
  });

  it('says what its checks find first, and commits when asked again', async () => {
    const at = (line: number, from: number, to: number) => ({
      from: { line, column: from },
      to: { line, column: to },
    });
    const app = `${wt}/src/main/app.ts`;
    git.disk[app] = '// TODO kept\nlet a = b;\n// TODO new\n// TODO kept\n';
    git.committed['src/main/app.ts'] = '\n// TODO kept\n';
    git.disk[`${wt}/src/main/new.ts`] = '// fixme all new\n';
    git.problems[app] = [
      { ...at(1, 4, 5), severity: 'warning', message: 'unused' },
      { ...at(1, 8, 9), severity: 'error', message: 'no b' },
      { from: { line: 1, column: 4 }, to: { line: 2, column: 1 }, severity: 'error', message: 'x' },
      // For a text since shorter.
      { ...at(9, 0, 1), severity: 'error', message: 'gone' },
    ];
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'm');
    await userEvent.click(commitButton());
    await expect.poll(found).toEqual(['3 errors Review', '3 new TODO items Review']);
    expect(commitButton()).toBeUndefined();
    expect(host.params('git.commit')).toEqual([]);
    // Not asked about the file deleted.
    expect(host.params('lsp.problems')).not.toContainEqual(
      expect.objectContaining({ path: `${wt}/README.md` }),
    );
    for (const review of document.querySelectorAll<HTMLElement>('.playground-commit__found button'))
      review.click();
    expect(reviewed).toMatchObject([
      {
        worktree: wt,
        tab: '3 errors to commit',
        matches: [
          {
            path: app,
            line: 1,
            text: 'let a = b;',
            note: 'no b; x',
            ranges: [
              [8, 9],
              [4, 10],
            ],
          },
          { path: app, line: 9, text: '', ranges: [[0, 1]] },
        ],
      },
      {
        tab: '3 new TODO items to commit',
        matches: [
          { path: app, line: 2, text: '// TODO new', ranges: [[3, 11]] },
          { path: app, line: 3, text: '// TODO kept', ranges: [[3, 12]] },
          { path: `${wt}/src/main/new.ts`, line: 0 },
        ],
      },
    ]);
    // Something else found by now: told too.
    git.problems[app] = [];
    git.disk[app] = '// TODO kept\n// TODO new\n';
    git.disk[`${wt}/src/main/new.ts`] = '';
    await userEvent.click(button('Commit Anyway'));
    await expect.poll(found).toEqual(['1 new TODO item Review']);
    expect(host.params('git.commit')).toEqual([]);
    await userEvent.click(button('Commit Anyway'));
    await expect.poll(() => host.params('git.commit')).toHaveLength(1);
    await expect.poll(found).toEqual([]);
    expect(commitButton()).toBeDefined();
  });

  it('finds the errors of the project’s linter too, where it’s run', async () => {
    const app = `${wt}/src/main/app.ts`;
    git.disk[app] = 'var a;\n';
    git.problems[app] = [];
    const at = { from: { line: 0, column: 0 }, to: { line: 0, column: 6 } };
    const said = { ...at, rule: 'no-var', suggestions: [] };
    host.answers['eslint.lint'] = ({ path }: { path: string }) => ({
      problems:
        path === app
          ? [
              { ...said, severity: 'error', message: 'Unexpected var.' },
              { ...said, severity: 'warning', message: 'Odd.' },
            ]
          : [],
    });
    const { repo } = settingsFor(wt).layers;
    repo.set('eslint.run', 'on');
    try {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      await userEvent.type(message(), 'm');
      await userEvent.click(commitButton());
      await expect.poll(found).toEqual(['1 error Review']);
      reviewed.length = 0;
      await userEvent.click(button('Review'));
      expect(reviewed).toMatchObject([
        { matches: [{ path: app, line: 0, note: 'ESLint: Unexpected var. (no-var)' }] },
      ]);
    } finally {
      repo.reset('eslint.run');
      delete host.answers['eslint.lint'];
    }
  });

  it('runs the package’s tests, where asked to, once the rest has nothing new to say', async () => {
    const app = `${wt}/src/main/app.ts`;
    git.disk[app] = '// TODO new\n';
    const test = (passed?: boolean) => ({
      name: 'a',
      groups: [],
      title: 'a',
      ...(passed === undefined ? {} : { passed }),
    });
    let files: FileFound[] = [
      { path: 'a', tests: [test(false), test(true), test(), test(false)] },
      { path: 'b', tests: [], failure: 'No such module' },
      { path: 'c', tests: [test(true)] },
    ];
    const again = () => Promise.resolve();
    runTests.mockImplementation((worktree) =>
      Promise.resolve({ worktree, report: '/t/1.json', targets: [], again, only: again, files }),
    );
    globalSettings.layers.global.set('commit.runTests', true);
    try {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      await userEvent.type(message(), 'm');
      await userEvent.click(commitButton());
      await expect.poll(found).toEqual(['1 new TODO item Review']);
      expect(runTests).not.toHaveBeenCalled();
      await userEvent.click(button('Commit Anyway'));
      await expect.poll(found).toEqual(['1 new TODO item Review', '3 failed tests Review']);
      expect(runTests.mock.calls[0]?.[0]).toBe(wt);
      expect(runTests.mock.calls[0]?.[1]).toContain(app);
      expect(host.params('git.commit')).toEqual([]);
      reviewed.length = 0;
      document.querySelectorAll<HTMLElement>('.playground-commit__found button')[1]?.click();
      expect(showTests).toHaveBeenCalledOnce();
      expect(reviewed).toEqual([]);
      // A file changed since: run again.
      git.disk[app] = '// TODO new\nlet a;\n';
      files = files.slice(1);
      await userEvent.click(button('Commit Anyway'));
      await expect.poll(found).toEqual(['1 new TODO item Review', '1 failed test Review']);
      expect(runTests).toHaveBeenCalledTimes(2);
      // The same: committed, and they aren't.
      await userEvent.click(button('Commit Anyway'));
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(runTests).toHaveBeenCalledTimes(2);
      // Stopped: whoever did says whether to commit.
      runTests.mockResolvedValue('stopped');
      await userEvent.type(message(), 's');
      await userEvent.click(commitButton());
      await expect.poll(found).toEqual(['1 new TODO item Review']);
      await userEvent.click(button('Commit Anyway'));
      await expect.poll(found).toEqual(['1 new TODO item Review', 'Tests stopped Review']);
      await userEvent.click(button('Commit Anyway'));
      await expect.poll(() => host.params('git.commit')).toHaveLength(2);
      expect(runTests).toHaveBeenCalledTimes(3);
      // Nothing to run them with, and no other check.
      runTests.mockResolvedValue(undefined);
      for (const id of ['checkTodo', 'analyzeCode']) {
        globalSettings.layers.global.set(`commit.${id}`, false);
      }
      await userEvent.type(message(), 'n');
      await userEvent.click(commitButton());
      await expect.poll(() => host.params('git.commit')).toHaveLength(3);
      expect(runTests).toHaveBeenCalledTimes(4);
    } finally {
      runTests.mockReset();
      for (const id of ['checkTodo', 'analyzeCode', 'runTests']) {
        globalSettings.layers.global.reset(`commit.${id}`);
      }
    }
  });

  it('turns its checks and the sign-off on and off in the commit options', async () => {
    git.disk[`${wt}/src/main/new.ts`] = '// TODO new\n';
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'm');
    await userEvent.click(commitButton());
    await expect.poll(found).toEqual(['1 new TODO item Review']);
    const options = () => document.querySelector('[aria-label="Show Commit Options"]') as Element;
    try {
      await userEvent.click(options());
      expect(await menuItems()).toEqual([
        'Author…',
        'Sign-off Commit',
        'Reformat Code',
        'Optimize Imports',
        'Analyze Code',
        'Check TODO',
        'Run Tests',
      ]);
      const flip = async (item: string) => {
        await userEvent.click(menuItem(item));
        // What was found is of other checks.
        expect(found()).toEqual([]);
      };
      await flip('Analyze Code');
      await userEvent.hover(options());
      await expect
        .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
        .toBe('Show Commit Options');
      host.asked.length = 0;
      await userEvent.click(commitButton());
      await expect.poll(found).toEqual(['1 new TODO item Review']);
      expect(host.params('lsp.problems')).toEqual([]);
      for (const item of ['Check TODO', 'Analyze Code', 'Sign-off Commit']) {
        await userEvent.click(options());
        await flip(item);
      }
      await userEvent.click(commitButton());
      await expect.poll(() => host.params('git.commit')).toMatchObject([{ signOff: true }]);
      expect(host.params('lsp.problems')).not.toEqual([]);
      // Neither: nothing is read for them.
      await userEvent.click(options());
      await flip('Analyze Code');
      host.asked.length = 0;
      await userEvent.type(message(), 'n');
      await userEvent.click(commitButton());
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(host.params('fs.read')).toEqual([]);
    } finally {
      for (const id of ['checkTodo', 'analyzeCode', 'signOff']) {
        globalSettings.layers.global.reset(`commit.${id}`);
      }
    }
  });

  describe('by someone else, as its options’ Author', () => {
    const field = () => document.querySelector<HTMLInputElement>('[aria-label="Author"]');
    const suggested = () =>
      [...document.querySelectorAll('.playground-git-branch__suggestion')].map(
        (s) => s.textContent,
      );
    const shown = () => found().filter((line) => line.startsWith('Author'));
    const ada = { name: 'Ada', email: 'ada@x' };
    const me = { name: 'Me', email: 'me@x' };
    const ask = async () => {
      await userEvent.click(
        document.querySelector('[aria-label="Show Commit Options"]') as Element,
      );
      await userEvent.click(menuItem('Author…'));
      await expect.poll(field).not.toBeNull();
    };
    const start = async () => {
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      await ask();
    };
    afterEach(() => {
      delete host.answers['git.authors'];
    });

    it('is one of the authors, for one commit', async () => {
      host.answers['git.authors'] = () => ({ authors: [me, ada], me });
      await start();
      await expect.poll(() => field()?.placeholder).toBe('Me <me@x>');
      await userEvent.keyboard('AD');
      expect(suggested()).toEqual(['Ada <ada@x>']);
      await userEvent.click(
        document.querySelector('.playground-git-branch__suggestion') as Element,
      );
      await userEvent.keyboard('{Enter}');
      await expect.poll(shown).toEqual(['Author: Ada <ada@x> Reset']);
      await userEvent.type(message(), 'm');
      await userEvent.click(commitButton());
      await expect.poll(() => host.params('git.commit')).toMatchObject([{ author: 'Ada <ada@x>' }]);
      await expect.poll(shown).toEqual([]);
    });

    it('is the user again once reset, or chosen; as it was once cancelled', async () => {
      host.answers['git.authors'] = () => ({ authors: [me, ada], me });
      await start();
      await userEvent.keyboard('Bo <bo@x>{Enter}');
      await expect.poll(shown).toEqual(['Author: Bo <bo@x> Reset']);
      await ask();
      expect(field()?.value).toBe('Bo <bo@x>');
      await userEvent.keyboard('x{Escape}');
      await expect.poll(field).toBeNull();
      expect(shown()).toEqual(['Author: Bo <bo@x> Reset']);
      await ask();
      await expect.poll(() => field()?.placeholder).toBe('Me <me@x>');
      await userEvent.keyboard('Me <me@x>{Enter}');
      await expect.poll(shown).toEqual([]);
      await ask();
      await userEvent.keyboard('Bo{Enter}');
      await expect.poll(shown).toEqual(['Author: Bo Reset']);
      await userEvent.click(button('Reset'));
      expect(shown()).toEqual([]);
    });

    it('is typed whole where the authors can’t be read, or none is set', async () => {
      const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      host.answers['git.authors'] = () => {
        throw new Error('no');
      };
      await start();
      await expect.poll(() => failed.mock.calls.length).toBe(1);
      failed.mockRestore();
      expect(field()?.placeholder).toBe('Name <email>');
      await userEvent.keyboard('{Escape}');
      await expect.poll(field).toBeNull();
      host.answers['git.authors'] = () => ({ authors: [ada] });
      await ask();
      await userEvent.keyboard('a');
      await expect.poll(suggested).toEqual(['Ada <ada@x>']);
      await userEvent.keyboard('{Escape}');
    });
  });

  describe('changing the files first, as its options ask', () => {
    /** Each test's worktree is its own. */
    const app = () => `${wt}/src/main/app.ts`;
    const edit = { from: { line: 0, column: 0 }, to: { line: 0, column: 3 }, text: 'const' };
    afterEach(() => {
      for (const id of ['reformatCode', 'optimizeImports'])
        globalSettings.layers.global.reset(`commit.${id}`);
      delete host.answers['editorconfig.of'];
      delete host.answers['lsp.format'];
      delete host.answers['lsp.organizeImports'];
    });
    const start = async () => {
      git.disk[app()] = 'let a = 1;\n';
      await changesView();
      await expect.poll(rows).toHaveLength(9);
      await userEvent.type(message(), 'm');
      await userEvent.click(commitButton());
    };

    it('formats them and organizes their imports, saved before they’re checked and committed', async () => {
      for (const id of ['reformatCode', 'optimizeImports'])
        globalSettings.layers.global.set(`commit.${id}`, true);
      host.answers['lsp.organizeImports'] = () => [];
      host.answers['editorconfig.of'] = () => null;
      host.answers['lsp.format'] = ({ path }: { path: string }) => (path === app() ? [edit] : null);
      await start();
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      expect(git.disk[app()]).toBe('const a = 1;\n');
      expect(host.params('lsp.problems')).toContainEqual(
        expect.objectContaining({ path: app(), text: 'const a = 1;\n' }),
      );
      // Not the one deleted.
      expect(host.params('lsp.format')).not.toContainEqual(
        expect.objectContaining({ path: `${wt}/README.md` }),
      );
    });

    it('leaves them as they are once skipped, whatever’s answered later', async () => {
      globalSettings.layers.global.set('commit.reformatCode', true);
      host.answers['editorconfig.of'] = () => null;
      let finish!: () => void;
      const held = new Promise<void>((resolve) => (finish = resolve));
      host.answers['lsp.format'] = () => held.then(() => [edit]);
      await start();
      await expect
        .poll(found, { timeout: CHECKS_SHOWN_AFTER + 1000 })
        .toEqual(['Checking the files… Skip']);
      await userEvent.click(button('Skip'));
      await expect.poll(() => host.params('git.commit')).toHaveLength(1);
      finish();
      await new Promise((resolve) => setTimeout(resolve, 50));
      const doc = (await documentFor(app())) as EditorDocument;
      expect(doc.text.peek().toString()).toBe('let a = 1;\n');
      expect(git.disk[app()]).toBe('let a = 1;\n');
    });
  });

  it('has nothing to check in a file that isn’t text', async () => {
    await changesView([{ path: 'logo.png', status: 'modified' }]);
    await expect.poll(rows).toHaveLength(2);
    await userEvent.type(message(), 'm');
    await userEvent.click(commitButton());
    await expect.poll(() => host.params('git.commit')).toHaveLength(1);
    expect(host.params('lsp.problems')).toEqual([]);
  });

  it('goes on without its checks once they’re skipped, as they take long', async () => {
    let finish!: () => void;
    git.analyzing = new Promise((resolve) => (finish = resolve));
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'm');
    await userEvent.click(commitButton());
    await expect
      .poll(found, { timeout: CHECKS_SHOWN_AFTER + 1000 })
      .toEqual(['Checking the files… Skip']);
    expect(host.params('git.commit')).toEqual([]);
    await userEvent.click(button('Skip'));
    await expect.poll(() => host.params('git.commit')).toHaveLength(1);
    await expect.poll(found).toEqual([]);
    finish();
    git.analyzing = undefined;
  });

  it('offers the messages committed with, the one chosen in the message’s place', async () => {
    const kept = 'cerebro.commit.messages:/r';
    localStorage.removeItem(kept);
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    const history = () =>
      document.querySelector('[aria-label="Show Commit Message History"]') as Element;
    await userEvent.hover(history());
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Show Commit Message History');
    for (const typed of ['One', 'Two{Enter}{Enter}And why', 'One']) {
      await userEvent.type(message(), typed);
      await userEvent.click(commitButton());
      await expect.poll(() => message().value).toBe('');
      await expect.poll(() => commitButton().disabled).toBe(false);
    }
    await userEvent.click(history());
    await expect.poll(popupItems).toEqual(['One', 'Two']);
    // None chosen: as it was.
    await userEvent.keyboard('{Escape}');
    expect(message().value).toBe('');
    await userEvent.type(message(), 'Half');
    await userEvent.keyboard('{Control>}m{/Control}');
    await expect.poll(popupItems).toHaveLength(2);
    await userEvent.keyboard('Two{Enter}');
    await expect.poll(() => message().value).toBe('Two\n\nAnd why');
    expect(document.activeElement).toBe(message());
    // Typed, as for the draft and undo.
    expect(localStorage.getItem(`cerebro.commit.message:${wt}`)).toBe('Two\n\nAnd why');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(message().value).toBe('Half');
    localStorage.removeItem(kept);
  });

  it('commits once at a time, and says why it couldn’t', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'm');
    git.failing = 'git.commit';
    commitButton().click();
    commitButton().click();
    await expect
      .poll(() => notifications.all.get(0))
      .toMatchObject({
        title: 'Commit failed with error',
        content: 'git.commit failed',
        type: 'error',
      });
    expect(host.params('git.commit')).toHaveLength(1);
    expect(message().value).toBe('m');
  });

  it('commits once while a commit is under way', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'm');
    let finish!: () => void;
    git.hold = new Promise((resolve) => (finish = resolve));
    await userEvent.keyboard('{Control>}{Enter}{Enter}{/Control}');
    expect(commitButton().disabled).toBe(true);
    finish();
    git.hold = undefined;
    await expect.poll(() => commitButton().disabled).toBe(false);
    expect(host.params('git.commit')).toHaveLength(1);
  });

  it('says one file was committed, as IntelliJ’s', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    for (const key of [GROUP, UNVERSIONED]) {
      if (include(key).checked) await userEvent.click(include(key));
    }
    await userEvent.click(include(`${GROUP}:src/main/app.ts`));
    await userEvent.type(message(), 'One');
    await userEvent.click(commitButton());
    await expect.poll(() => notifications.all.get(0)?.title).toBe('1 file committed');
  });

  it('commits, then opens the Push dialog, with Commit and Push…, as IntelliJ’s', async () => {
    const pushButton = () =>
      [...document.querySelectorAll('.playground-commit button')].find((b) =>
        b.textContent.endsWith('Commit and Push…'),
      ) as HTMLButtonElement;
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    expect(pushButton().textContent).toBe('Commit and Push…');
    await userEvent.click(document.querySelector('.playground-commit__amend input') as Element);
    await expect.poll(() => pushButton().textContent).toBe('Amend Commit and Push…');
    await userEvent.click(document.querySelector('.playground-commit__amend input') as Element);
    // No message: no commit, no push.
    await userEvent.click(pushButton());
    expect(error()).toBe('Specify commit message');
    await userEvent.type(message(), 'Push it');
    await userEvent.click(pushButton());
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Push Commits to r',
    );
    expect(host.params('git.commit')).toHaveLength(1);
    expect(host.params('git.outgoing')).toEqual([{ path: wt }]);
    await press('Cancel');
    // What to push couldn't be read.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.failing = 'git.outgoing';
    await userEvent.type(message(), 'Again');
    await userEvent.click(pushButton());
    await vi.waitFor(() => {
      expect(logged).toHaveBeenCalledWith('Reading what to push failed', expect.any(Error));
    });
  });

  it('is Ctrl+K’s: the window shown, its message focused', async () => {
    await changesView();
    commands.execute('changes.commit');
    expect(shown).toBeGreaterThan(0);
    await expect.poll(() => document.activeElement).toBe(message());
    // The window not shown yet: nothing to focus.
    dispose?.();
    dispose = undefined;
    commands.execute('changes.commit');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    // Not without git.
    workspace.openOrActivate({ id: '/n', name: 'n', branch: 'main' });
    expect(commands.isEnabled('changes.commit')).toBe(false);
    workspace.close('/n');
  });
});

describe('a merge’s message', () => {
  const message = () =>
    document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
  /** The state read, then the changes: as the window reads them every few seconds. */
  const merge = async (state: Record<string, unknown>) => {
    git.state = state;
    await readState(wt);
    await refreshChanges(wt);
  };
  const MERGING = { operation: 'merge', conflicts: false, message: "Merge branch 'f'\n" };

  afterEach(() => {
    git.state = { conflicts: false };
  });

  it('stays when another changelist is made active: it’s for whatever’s committed', async () => {
    await changesView();
    commands.execute('changes.newList', FROM_VIEW);
    await answer('Agent’s');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row(`${GROUP}1`)).toBeDefined();
    await merge(MERGING);
    await userEvent.click(row(`${GROUP}1`));
    commands.execute('changes.activateList', FROM_VIEW);
    await expect.poll(() => rows()[0]).toBe('Agent’s');
    expect(message().value).toBe("Merge branch 'f'\n");
  });

  it('is given once, to an empty message, as IntelliJ’s, and taken out unedited when it’s over', async () => {
    await changesView();
    await merge(MERGING);
    expect(message().value).toBe("Merge branch 'f'\n");
    // Over, unedited: taken out.
    await merge({ conflicts: false });
    expect(message().value).toBe('');
    // Cleared, it stays so.
    await merge(MERGING);
    await userEvent.clear(message());
    await merge(MERGING);
    expect(message().value).toBe('');
    // Edited, it stays when the merge is over.
    await userEvent.type(message(), 'Mine');
    await merge({ conflicts: false });
    expect(message().value).toBe('Mine');
    // A message being written isn't replaced.
    await merge(MERGING);
    expect(message().value).toBe('Mine');
  });

  it('is replaced, unedited, by the next merge’s, when no read came between them', async () => {
    // On Windows in CI, Update Project's merge was committed and the next merge started before
    // the window read its changes again: the first merge's message stayed.
    await changesView();
    await merge(MERGING);
    await merge({ ...MERGING, message: "Merge branch 'g'\n" });
    expect(message().value).toBe("Merge branch 'g'\n");
  });
});

describe('a message put in from elsewhere', () => {
  it('shows in the Commit window: Undo Commit’s, to commit again', async () => {
    await changesView();
    setCommitMessage(wt, 'Fix it\n\nWhy');
    const box = document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
    await expect.poll(() => box.value).toBe('Fix it\n\nWhy');
    setCommitMessage(wt, '');
  });
});

describe('Amend', () => {
  const message = () =>
    document.querySelector('.playground-commit__message') as HTMLTextAreaElement;
  const amend = () => document.querySelector('.playground-commit__amend input') as HTMLInputElement;

  it('puts the last commit’s message in, and back what was there when turned off', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'mine');
    await userEvent.click(amend());
    await expect.poll(() => message().value).toBe('The last commit');
    expect(commands.get('changes.amend')?.checked?.(FROM_VIEW)).toBe(true);
    await userEvent.click(amend());
    expect(message().value).toBe('mine');
    // Edited since: kept.
    await userEvent.click(amend());
    await expect.poll(() => message().value).toBe('The last commit');
    await userEvent.type(message(), '!');
    commands.execute('changes.amend', FROM_VIEW);
    expect(message().value).toBe('The last commit!');
    // Amending needs no files.
    await userEvent.click(amend());
    for (const key of [GROUP, UNVERSIONED]) {
      if (include(key).checked) await userEvent.click(include(key));
    }
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    await expect
      .poll(() => host.params('git.commit').at(-1))
      .toMatchObject({
        files: [],
        amend: true,
      });
    await expect.poll(() => notifications.all.get(0)?.title).toBe('No files committed');
  });

  it('keeps the message when the last one is empty or the same, or Amend is turned off meanwhile', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    git.lastMessage = '';
    await userEvent.type(message(), 'mine');
    await userEvent.click(amend());
    await expect.poll(() => host.params('git.lastMessage')).toHaveLength(1);
    expect(message().value).toBe('mine');
    await userEvent.click(amend());
    git.lastMessage = ' mi ne ';
    await userEvent.click(amend());
    await expect.poll(() => host.params('git.lastMessage')).toHaveLength(2);
    expect(message().value).toBe('mine');
    await userEvent.click(amend());
    git.lastMessage = 'The last commit';
    commands.execute('changes.amend', FROM_VIEW);
    commands.execute('changes.amend', FROM_VIEW);
    await expect.poll(() => host.params('git.lastMessage')).toHaveLength(3);
    expect(message().value).toBe('mine');
  });

  it('says why it couldn’t read the last commit', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    git.failing = 'git.lastMessage';
    commands.execute('changes.amend', FROM_VIEW);
    expect(await dialogText()).toBe('git.lastMessage failed');
    await press('Close');
    commands.execute('changes.amend', FROM_VIEW);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await userEvent.click(amend());
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the last commit failed');
  });

  it('commits by Cmd+Enter on macOS too', async () => {
    const mac = new Keymap('mac');
    git.changes = CHANGES;
    const box = document.createElement('div');
    document.body.append(box);
    const handle = render(
      () => <ChangesView services={{ commands, menus, keymap: mac }} open={() => undefined} />,
      box,
    );
    dispose = () => {
      handle.dispose();
    };
    await expect.poll(rows).toHaveLength(9);
    await userEvent.type(message(), 'From a Mac');
    await userEvent.keyboard('{Meta>}{Enter}{/Meta}');
    await expect
      .poll(() => host.params('git.commit').at(-1))
      .toMatchObject({
        message: 'From a Mac',
      });
  });
});

describe('Select In’s Commit target', () => {
  it('takes a file the Commit window lists, and selects it there once shown', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.dblClick(row(`${GROUP}:src/main/`));
    await userEvent.dblClick(row(GROUP));
    let shown = 0;
    const target = commitTarget(() => {
      shown += 1;
    });
    expect([target.id, target.label]).toEqual(['commit', 'Commit']);
    expect(target.can(`${wt}/src/main/new.ts`)).toBe(true);
    expect(target.can(`${wt}/notes.txt`)).toBe(true);
    // Not changed, or not in the worktree: not.
    expect(target.can(`${wt}/elsewhere.ts`)).toBe(false);
    expect(target.can('/elsewhere/src/main/new.ts')).toBe(false);
    await target.show(`${wt}/src/main/new.ts`);
    expect(shown).toBe(1);
    await expect
      .poll(() =>
        (row(`${GROUP}:src/main/new.ts`) as HTMLElement | undefined)?.getAttribute('aria-selected'),
      )
      .toBe('true');
  });

  it('takes nothing with no worktree open', () => {
    expect(commitTarget(() => undefined).can(`${wt}/notes.txt`)).toBe(false);
  });
});

describe('Select Opened File, Expand All and Collapse All', () => {
  it('select the active tab’s file, opening what holds it', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    await userEvent.dblClick(row(`${GROUP}:src/main/`));
    await userEvent.dblClick(row(GROUP));
    await expect.poll(rows).toEqual(['Changes4 files', 'Unversioned Files1 file', 'notes.txt']);
    expect(commands.isEnabled('changes.selectOpened', FROM_VIEW)).toBe(false);
    activeTab = `${wt}/src/main/new.ts`;
    commands.execute('changes.selectOpened', FROM_VIEW);
    await expect
      .poll(() =>
        (row(`${GROUP}:src/main/new.ts`) as HTMLElement | undefined)?.getAttribute('aria-selected'),
      )
      .toBe('true');
    activeTab = 'diff:notes.txt';
    commands.execute('changes.selectOpened', FROM_VIEW);
    await expect
      .poll(() => row(`${UNVERSIONED}:notes.txt`).getAttribute('aria-selected'))
      .toBe('true');
    // A comparison of branches: no file to select.
    activeTab = 'compare:main..feature';
    expect(commands.isEnabled('changes.selectOpened', FROM_VIEW)).toBe(false);
    // Not a changed file: nothing selected anew.
    activeTab = 'elsewhere.ts';
    commands.execute('changes.selectOpened', FROM_VIEW);
    expect(row(`${UNVERSIONED}:notes.txt`).getAttribute('aria-selected')).toBe('true');
  });

  it('expand or collapse every row', async () => {
    await changesView();
    await expect.poll(rows).toHaveLength(9);
    commands.execute('changes.collapseAll', FROM_VIEW);
    await expect.poll(rows).toEqual(['Changes4 files', 'Unversioned Files1 file']);
    commands.execute('changes.expandAll', FROM_VIEW);
    await expect.poll(rows).toHaveLength(9);
    expect(commands.isEnabled('changes.expandAll')).toBe(false);
  });
});

describe('the Agent Changes window', () => {
  const TURNS: Turn[] = [
    {
      id: 't2',
      start: 'b',
      end: 'c',
      prompt: 'Fix the tests\nand more',
      session: 's',
      time: Date.UTC(2026, 9, 3, 9),
    },
    { id: 't1', start: 'a', end: 'b', prompt: '', session: 's', time: Date.UTC(2026, 9, 3, 8) },
  ];
  it('says there are no turns yet', async () => {
    git.turns = [];
    mount(AgentChangesView);
    await expect.poll(empty).toBe('No turns yet');
  });

  it('shows the diffs of several files selected through the first one’s turn: a window shows one range', async () => {
    git.turns = TURNS;
    git.turnFiles = {
      'b..c': [
        { path: 'a.ts', status: 'modified' },
        { path: 'b.ts', status: 'modified' },
      ],
      'a..b': [{ path: 'c.ts', status: 'added' }],
    };
    mount(AgentChangesView);
    // Under their session, open: the last active one.
    await expect.poll(rows).toHaveLength(3);
    await userEvent.dblClick(row('turn:t2'));
    await userEvent.dblClick(row('turn:t1'));
    await expect.poll(rows).toHaveLength(6);
    await userEvent.click(row('turn:t2:a.ts'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('turn:t1:c.ts'));
    await userEvent.keyboard('{/Shift}');
    commands.execute('changes.showDiff', FROM_AGENT);
    expect(opened.at(-1)).toEqual(diffTab('a.ts', { from: 'b', to: 'c' }));
    // Not c.ts, the earlier turn's: its diff isn't of b..c.
    expect(chains.at(-1)).toEqual(['a.ts', 'b.ts']);
    // All of a turn's in one tab, from its row or a file of it.
    const all = allDiffsTab({ from: 'b', to: 'c' });
    commands.execute('changes.showAllDiffs', FROM_AGENT);
    expect(opened.at(-1)).toEqual(all);
    await userEvent.click(row('turn:t1'));
    commands.execute('changes.showAllDiffs', FROM_AGENT);
    expect(opened.at(-1)).toEqual(allDiffsTab({ from: 'a', to: 'b' }));
  });

  it('keeps the keyboard, and what’s selected, as the agent adds a turn', async () => {
    git.turns = TURNS.slice(1);
    git.turnFiles = { 'a..b': [{ path: 'c.ts', status: 'modified' }] };
    mount(AgentChangesView);
    await expect.poll(rows).toHaveLength(2);
    await userEvent.dblClick(row('turn:t1'));
    await expect.poll(rows).toHaveLength(3);
    await userEvent.click(row('turn:t1:c.ts'));
    const tree = document.activeElement;
    git.turns = TURNS;
    commands.execute('changes.refresh', FROM_AGENT);
    await expect.poll(rows).toHaveLength(4);
    // The same tree, not one made again: Show Diff's key works still.
    expect(document.activeElement).toBe(tree);
    expect(tree?.isConnected).toBe(true);
    expect(commands.isEnabled('changes.showDiff')).toBe(true);
  });

  it('selects a turn asked for, its files open; its session alone while it isn’t kept', async () => {
    git.turns = TURNS;
    git.turnFiles = { 'a..b': [{ path: 'c.ts', status: 'modified' }] };
    mount(AgentChangesView);
    await expect.poll(rows).toHaveLength(3);
    const selected = () =>
      document.querySelector('.cerebro-tree-row[aria-selected="true"]')?.getAttribute('data-key');
    await showTurn(wt, { start: 'a', session: 's' });
    await expect.poll(selected).toBe('turn:t1');
    await expect.poll(rows).toHaveLength(4);
    await showTurn(wt, { start: 'now', session: 's' });
    await expect.poll(selected).toBe('session:s');
    // The window reads its lists again meanwhile: found once they're read.
    git.turns = [
      { id: 't3', start: 'c', end: 'd', prompt: 'More', session: 's', time: 0 },
      ...TURNS,
    ];
    git.turnFiles = {};
    let release: () => void = () => undefined;
    git.holdChanges = new Promise((resolve) => (release = resolve));
    const found = showTurn(wt, { start: 'c', session: 's' });
    await expect.poll(() => git.holdChanges).toBeUndefined();
    let releaseLater: () => void = () => undefined;
    git.holdChanges = new Promise((resolve) => (releaseLater = resolve));
    commands.execute('changes.refresh', FROM_AGENT);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseLater();
    await found;
    await expect.poll(selected).toBe('turn:t3');
    await showTurn(wt, { start: 'now', session: 's' });
    // Of a session with no turns kept: as it was.
    await showTurn(wt, { start: 'now', session: 'other' });
    expect(selected()).toBe('session:s');
  });

  it('lists each turn, the latest first, with the files it changed, read once', async () => {
    git.turns = TURNS;
    git.turnFiles = {
      'b..c': [
        { path: 'src/a.ts', status: 'modified' },
        { path: 'gone.ts', status: 'deleted' },
      ],
    };
    mount(AgentChangesView);
    await expect.poll(rows).toEqual([
      'New session2 turns',
      // With its day: a session's turns go over several.
      `Fix the tests${formatBriefDate(TURNS[0]?.time as number)}`,
      `Turn${formatBriefDate(TURNS[1]?.time as number)}`,
    ]);
    expect(row('turn:t2').querySelector('[title]')?.getAttribute('title')).toBe(
      'Fix the tests\nand more',
    );
    expect(row('turn:t2').querySelector<HTMLElement>('.playground-turn__time')?.title).toBe(
      formatCommitDate(TURNS[0]?.time as number),
    );
    await userEvent.dblClick(row('turn:t2'));
    await expect.poll(rows).toHaveLength(6);
    // Folders first.
    expect(rows().slice(2, 5)).toEqual(['src1 file', 'a.ts', 'gone.ts']);
    await userEvent.dblClick(row('turn:t2:src/a.ts'));
    await userEvent.dblClick(row('turn:t2:gone.ts'));
    expect(opened).toEqual([{ id: `${wt}/src/a.ts`, title: 'a.ts' }]);
    commands.execute('changes.showDiff', FROM_AGENT);
    expect(opened.at(-1)).toEqual({ id: 'diff@b..c:gone.ts', title: 'gone.ts' });
    // Through its turn's files.
    expect(chains.at(-1)).toEqual(['src/a.ts', 'gone.ts']);
    // With the turn's row selected too, through the files selected: a turn stands for none.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('turn:t2'));
    await userEvent.keyboard('{/Control}');
    commands.execute('changes.showDiff', FROM_AGENT);
    expect(opened.at(-1)).toEqual({ id: 'diff@b..c:gone.ts', title: 'gone.ts' });
    expect(chains.at(-1)).toEqual(['gone.ts']);
    await userEvent.click(row('turn:t2:gone.ts'));
    expect(commands.isEnabled('changes.rollback', FROM_AGENT)).toBe(false);
    commands.execute('changes.collapseAll', FROM_AGENT);
    commands.execute('changes.expandAll', FROM_AGENT);
    // The earlier turn changed nothing; the later's files were read once.
    await expect.poll(rows).toHaveLength(6);
    expect(
      host.params('git.changes').filter((p) => (p as { from?: string }).from !== undefined),
    ).toHaveLength(2);
    // Read again, a turn's files are as they were: not asked for again.
    git.changes = [CHANGES[0] as Change];
    commands.execute('changes.refresh', FROM_AGENT);
    await expect.poll(() => host.params('agent.turns').length).toBeGreaterThan(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      host.params('git.changes').filter((p) => (p as { from?: string }).from !== undefined),
    ).toHaveLength(2);
    await userEvent.click(row('turn:t2'), { button: 'right' });
    expect(await menuItems()).toEqual(expect.arrayContaining(['Show Diff', 'Refresh']));
  });

  it('lists the turns by session, the last active first, the one whose tab shows opening itself', async () => {
    const turn = (id: string, time: number, prompt: string, session?: string): Turn => ({
      ...{ id, start: 'a', end: 'b', prompt, time },
      ...(session === undefined ? {} : { session }),
    });
    git.turns = [
      turn('t5', 5, 'Then this', 'gone'),
      turn('t4', 4, 'Of old'),
      turn('t3', 3, 'And more', 'known'),
      turn('t2', 2, 'Look into it\nplease', 'gone'),
      turn('t1', 1, 'Fix it', 'known'),
    ];
    const known: Session & { project: string } = {
      ...{ id: 'known', name: 'The fix', cwd: wt, time: 1, project: wt },
      state: 'done',
    };
    agentSessions.set('known', known);
    mount(AgentChangesView);
    // One its host no longer knows is named by its first prompt.
    const sessions = () => rows().filter((text) => /turns?$/.test(text));
    await expect
      .poll(sessions)
      .toEqual(['Look into it2 turns', 'The fix2 turns', 'Earlier turns1 turn']);
    const open = () =>
      ['gone', 'known', ''].map((id) => row(`session:${id}`).getAttribute('aria-expanded'));
    expect(open()).toEqual(['true', 'false', 'false']);
    // Its name as it is now.
    agentSessions.set('known', { ...known, name: 'Renamed' });
    await expect.poll(() => sessions()[1]).toBe('Renamed2 turns');
    const area = active()?.editor;
    area?.open(sessionTab('known'));
    await expect.poll(open).toEqual(['true', 'true', 'false']);
    await expect.poll(() => row('turn:t3')).toBeTruthy();
    // Closed, it stays so until its tab shows again.
    await userEvent.click(row('session:known'));
    await userEvent.keyboard('{ArrowLeft}');
    commands.execute('changes.refresh', FROM_AGENT);
    expect(open()).toEqual(['true', 'false', 'false']);
    // Those of no session have no changes as one.
    await userEvent.dblClick(row('session:'));
    await expect.poll(() => rows().at(-1)).toMatch(/^Of old/);
    // A session's row stands for no files.
    expect(commands.isEnabled('changes.showDiff', FROM_AGENT)).toBe(false);
    expect(commands.isEnabled('changes.showAllDiffs', FROM_AGENT)).toBe(false);
    area?.close(area.activeGroupId, sessionTab('known').id);
    agentSessions.delete('known');
  });

  it('shows all a session changed as one, against the files before it, and marks files reviewed until they change', async () => {
    git.turns = [TURNS[0] as Turn];
    const file = (path: string, content: string) => ({
      ...{ path, content },
      status: 'modified' as const,
    });
    git.sessionFiles = { s: [file('a.ts', '1'), file('src/b.ts', '1'), file('src/c.ts', '1')] };
    mount(AgentChangesView);
    // Open to start with, above the turns.
    await expect
      .poll(rows)
      .toEqual([
        'Fix the tests1 turn',
        'All changes3 files',
        'src2 files',
        'b.ts',
        'c.ts',
        'a.ts',
        `Fix the tests${formatBriefDate(TURNS[0]?.time as number)}`,
      ]);
    // Its diffs are from before the session to the file as it is, through all of its files.
    await userEvent.click(row('all:s:src/b.ts'));
    commands.execute('changes.showDiff', FROM_AGENT);
    const from = 'refs/worktree/cerebro/sessions/s';
    expect(opened.at(-1)).toEqual(diffTab('src/b.ts', { from }));
    expect(diffRange(opened.at(-1)?.id as string)).toEqual({ from });
    expect(chains.at(-1)).toEqual(['src/b.ts', 'src/c.ts', 'a.ts']);
    expect(commands.isEnabled('changes.rollback', FROM_AGENT)).toBe(false);
    // Or all of them in one tab, from a file or the row over them.
    for (const key of ['all:s:src/b.ts', 'all:s']) {
      await userEvent.click(row(key));
      commands.execute('changes.showAllDiffs', FROM_AGENT);
      expect(opened.at(-1)).toEqual(allDiffsTab({ from }));
      opened.pop();
    }

    const check = (key: string) => row(key).querySelector('input') as HTMLInputElement;
    const state = () =>
      ['all:s', 'all:s:src/', 'all:s:src/b.ts', 'all:s:src/c.ts', 'all:s:a.ts'].map((key) =>
        check(key).indeterminate ? 'some' : check(key).checked,
      );
    expect(row('turn:t2').querySelector('input')).toBeNull();
    expect(check('all:s').getAttribute('aria-label')).toBe('Reviewed');
    expect(state()).toEqual([false, false, false, false, false]);
    await userEvent.click(check('all:s:src/b.ts'));
    expect(state()).toEqual(['some', 'some', true, false, false]);
    // Space, on a folder selected with a file of its: the rest too, then none.
    await userEvent.click(row('all:s:src/'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('all:s:src/b.ts'));
    await userEvent.keyboard('{/Control} ');
    expect(state()).toEqual(['some', true, true, true, false]);
    await userEvent.keyboard(' ');
    expect(state()).toEqual([false, false, false, false, false]);
    await userEvent.click(check('all:s'));
    expect(state()).toEqual([true, true, true, true, true]);
    // On a turn, nothing's marked.
    await userEvent.click(row('turn:t2'));
    await userEvent.keyboard(' ');
    expect(state()).toEqual([true, true, true, true, true]);
    // One changed again isn't reviewed any more, the turns the same.
    git.sessionFiles = { s: [file('a.ts', '2'), file('src/b.ts', '1'), file('src/c.ts', '1')] };
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(state).toEqual(['some', true, true, true, false]);
    // The marks are kept with the worktree.
    expect(JSON.parse(localStorage.getItem(`cerebro.reviewed:${wt}`) as string)).toHaveLength(3);
    // Not read: its turns show all the same.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.failing = 'agent.changes';
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(rows).toHaveLength(2);
    expect(logged.mock.calls[0]?.[0]).toBe('Reading a session’s changes failed');
    git.failing = undefined;
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(rows).toHaveLength(7);
    // Put back as it was: nothing to show but the turn.
    git.sessionFiles = {};
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(rows).toHaveLength(2);
    localStorage.removeItem(`cerebro.reviewed:${wt}`);
  });

  it('rolls back a turn, or files of one, saying where later changes are in the way', async () => {
    git.turns = TURNS;
    git.turnFiles = {
      'b..c': [
        { path: 'a.ts', status: 'modified' },
        { path: 'b.ts', status: 'added' },
      ],
      'a..b': [{ path: 'c.ts', status: 'modified' }],
    };
    git.sessionFiles = { s: [{ path: 'a.ts', status: 'modified', content: '1' }] };
    git.blocked = [];
    expect(commands.isEnabled('agent.rollBack', FROM_AGENT)).toBe(false);
    mount(AgentChangesView);
    await expect.poll(rows).toHaveLength(5);
    const enabled = () => commands.isEnabled('agent.rollBack', FROM_AGENT);
    const asked = () => host.params('agent.rollBack');
    expect(enabled()).toBe(false);
    // All the session changed isn't one turn's.
    await userEvent.click(row('all:s:a.ts'));
    expect(enabled()).toBe(false);
    await userEvent.click(row('turn:t2'));
    expect(enabled()).toBe(true);
    expect(commands.isEnabled('agent.rollBack', { source: 'changes' })).toBe(false);
    // Its files aren't read yet: they're asked for.
    commands.execute('agent.rollBack', FROM_AGENT);
    expect(await dialogText()).toBe(
      'What the turn changed will be undone in:a.tsb.tsWhat was changed elsewhere in them since stays.',
    );
    await press('Cancel');
    expect(asked()).toEqual([]);
    const reads = host.params('agent.turns').length;
    commands.execute('agent.rollBack', FROM_AGENT);
    await press('Roll Back');
    await expect.poll(asked).toEqual([{ path: wt, from: 'b', to: 'c', files: ['a.ts', 'b.ts'] }]);
    await expect.poll(() => host.params('agent.turns').length).toBeGreaterThan(reads);
    // A file of one, a later change in the way.
    await userEvent.dblClick(row('turn:t2'));
    await userEvent.dblClick(row('turn:t1'));
    await expect.poll(rows).toHaveLength(8);
    await userEvent.click(row('turn:t2:a.ts'));
    git.blocked = ['a.ts'];
    commands.execute('agent.rollBack', FROM_AGENT);
    await press('Roll Back');
    await expect.poll(dialogText).toBe('Later changes are in the way in:a.ts');
    await press('OK');
    expect(asked().at(-1)).toMatchObject({ files: ['a.ts'] });
    // Not with files of two turns, nor a turn among files.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('turn:t1:c.ts'));
    expect(enabled()).toBe(false);
    await userEvent.click(row('turn:t1:c.ts'));
    expect(enabled()).toBe(true);
    await userEvent.click(row('turn:t2'));
    await userEvent.keyboard('{/Control}');
    expect(enabled()).toBe(false);
    // One that changed nothing, and git failing.
    git.turnFiles = {};
    await userEvent.click(row('turn:t2'));
    commands.execute('agent.rollBack', FROM_AGENT);
    expect(await dialogText()).toBe('This turn changed no files.');
    await press('OK');
    git.failing = 'agent.rollBack';
    await userEvent.click(row('turn:t2:b.ts'));
    commands.execute('agent.rollBack', FROM_AGENT);
    await press('Roll Back');
    await expect.poll(dialogText).toBe('agent.rollBack failed');
    await press('Close');
    git.failing = undefined;
    git.sessionFiles = {};
  });

  it('reads a turn’s files again if they couldn’t be', async () => {
    git.turns = [TURNS[0] as Turn];
    git.turnFiles = {};
    git.failing = 'git.changes';
    // The worktree's own changes fail too, said in the console, and are read again.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mount(AgentChangesView);
    await expect
      .poll(() => logged.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the changes failed');
    git.failing = undefined;
    vi.advanceTimersByTime(REFRESH_MS);
    await expect.poll(rows).toHaveLength(2);
    git.failing = 'git.changes';
    await userEvent.dblClick(row('turn:t2'));
    await expect.poll(() => host.params('git.changes').length).toBeGreaterThan(1);
    git.failing = undefined;
    commands.execute('changes.collapseAll', FROM_AGENT);
    git.turnFiles = { 'b..c': [{ path: 'x.ts', status: 'added' }] };
    commands.execute('changes.expandAll', FROM_AGENT);
    await expect.poll(rows).toEqual(['Fix the tests1 turn', expect.any(String), 'x.ts']);
    // Read again for a while, until it's gone.
    window.dispatchEvent(new Event('focus'));
    dispose?.();
    dispose = undefined;
    const now = host.asked.length;
    vi.advanceTimersByTime(REFRESH_MS);
    window.dispatchEvent(new Event('focus'));
    expect(host.asked.length).toBe(now);
  });
});

describe('the changes read again', () => {
  it('after something changed them, where the window has shown them', async () => {
    await refreshChanges('/elsewhere');
    await changesView();
    const reads = host.params('git.changes').length;
    await refreshChanges(wt);
    expect(host.params('git.changes').length).toBe(reads + 1);
  });
});
