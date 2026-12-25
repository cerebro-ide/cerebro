import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectOf, useProjects, workspace } from '../src/environments.js';
import type { Tab } from '@cerebro-ide/layout';
import { userEvent } from 'vitest/browser';
import { SHOW_DELAY } from '@cerebro-ide/ui-tooltip';
import type { Change } from '../src/changes.js';
import { formatCommitDate } from '../src/dates.js';
import {
  GitLogView,
  matchRanges,
  PAGE,
  oneSelected,
  paneContext,
  rangeOf,
  readBranchesShown,
  refsOf,
  columnWidth,
  fittingLabels,
  labelsRoom,
  markKinds,
  setupLog,
  showHistory,
  showInLog,
  logTextHistory,
  viewCommits,
  Log,
  type LogCommit,
  type Authors,
  type LogCommitContext,
  commitAt,
  readFilesSettings,
  selectedCommit,
  closeHistory,
  gitTab,
  histories,
  historyTitle,
  type FileHistory,
} from '../src/git-log.js';
import { allDiffsTab, diffTab } from '../src/tab-ids.js';
import { EMPTY_TREE } from '../src/git-refs.js';
import { colorToken, javaHash } from '../src/log-graph.js';
import { documentFor } from '../src/documents.js';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { branchTree, readPaneSettings, type Branch } from '../src/log-branches.js';
import { setupApplyChanges } from '../src/apply-changes.js';
import {
  answer,
  closeAll,
  dialog,
  dialogText,
  FakeHost,
  graphOf as graphAnswer,
  menuItem,
  menuItems,
  press,
  project,
} from './fakes.js';
import { isFavorite, setFavorite } from '../src/branch-favorites.js';
import { treeRowHeight } from '@cerebro-ide/ui-tree';
import { icon } from '../src/icons.js';
import { notifications } from '../src/notifications.js';
import { readState } from '../src/repository-state.js';

/** A line of `count` commits, newest first, the first with `refs`. */
function history(count: number, refs: string[] = [], prefix = 'c'): LogCommit[] {
  return Array.from({ length: count }, (_, i) => ({
    hash: `${prefix}${String(i)}`,
    parents: i + 1 < count ? [`${prefix}${String(i + 1)}`] : [],
    author: 'Ada',
    email: 'ada@example.com',
    time: new Date(2026, 0, 2, 10, 15).getTime(),
    subject: `Change ${String(i)}`,
    body: i === 0 ? 'Why it changed.' : '',
    refs: i === 0 ? refs : [],
  }));
}

/** The repository's log, as the host answers it; or why it can't. */
const git = {
  log: [] as LogCommit[],
  failing: undefined as string | undefined,
  /** A page held until it resolves. */
  hold: undefined as Promise<void> | undefined,
  /** Likewise, a page of its commits (`git.commits`). */
  holdPage: undefined as Promise<void> | undefined,
  /** A commit's changes, by its range. */
  changes: {} as Record<string, Change[]>,
  /** The log of a branch the Log is filtered by. */
  byBranch: {} as Record<string, LogCommit[]>,
  /** The branches' commits the current one hasn't; null where it's among them. */
  notPicked: null as string[] | null | Error | Promise<string[]>,
  /** The log a text filter matches, by its text. */
  byText: {} as Record<string, LogCommit[]>,
  /** The log the User filter's authors have, by the authors between commas. */
  byAuthors: {} as Record<string, LogCommit[]>,
  /** The log the Paths filter's paths have, by the paths between commas, in order. */
  /** With the parents a filtered log's graph joins them to, where they aren't their own. */
  byPaths: {} as Record<string, (LogCommit & { joins?: string[] })[]>,
  /** The authors and "me", or why they can't be read. */
  authors: { authors: [], me: undefined } as Authors | Error,
  branches: [] as Branch[],
  branchesFailing: undefined as string | undefined,
  tags: [] as string[] | Error,
  /** Each branch's exclusive commits' authors, and "me", or why they can't be found. */
  exclusive: { branches: {}, me: undefined } as
    | {
        branches: Record<string, { name: string; email: string }[]>;
        me: { name: string; email: string } | undefined;
      }
    | Error,
  /** The refs' fingerprint, in the repository's state. */
  refs: undefined as string | undefined,
  /** The commit each revision names, as `git rev-parse` would. */
  revisions: {} as Record<string, string>,
  /** A file's names through its renames, as `git.fileNames` gives them; its own alone, if none. */
  names: {} as Record<string, string[]>,
};
const host = new FakeHost({
  'git.log': async ({
    skip,
    max,
    branches,
    filter,
  }: {
    skip: number;
    max: number;
    branches?: string[];
    filter?: { text?: { text: string }; authors?: string[]; after?: number; paths?: string[] };
  }) => {
    const log = filter?.paths
      ? (git.byPaths[[...filter.paths].sort().join(', ')] ?? [])
      : filter?.text
        ? (git.byText[filter.text.text] ?? [])
        : filter?.authors
          ? (git.byAuthors[filter.authors.join(', ')] ?? [])
          : filter
            ? git.log.slice(0, 1)
            : branches
              ? (git.byBranch[branches[0] as string] ?? [])
              : git.log;
    const hold = git.hold;
    git.hold = undefined;
    await hold;
    if (git.failing !== undefined) throw new Error(git.failing);
    return log.slice(skip, skip + max);
  },
  'git.commits': async (page: { hashes: string[] }): Promise<unknown> => {
    const hold = git.holdPage;
    git.holdPage = undefined;
    const commits = host.commitsNamed(page);
    await hold;
    if (git.failing !== undefined) throw new Error(git.failing);
    return commits;
  },
  'git.changes': ({ from, to }: { from: string; to: string }) => {
    if (git.failing !== undefined) throw new Error(git.failing);
    return git.changes[`${from}..${to}`] ?? [];
  },
  'git.notPicked': () => {
    if (git.notPicked instanceof Error) throw git.notPicked;
    return git.notPicked;
  },
  'git.authors': () => {
    if (git.authors instanceof Error) throw git.authors;
    return git.authors;
  },
  'git.exclusiveAuthors': () => {
    if (git.exclusive instanceof Error) throw git.exclusive;
    return git.exclusive;
  },
  'git.cherryPick': () => 'picked',
  'git.state': () => ({ conflicts: false, refs: git.refs }),
  'git.status': () => ({ files: [] }),
  'git.shelves': () => [],
  'git.stashes': () => [],
  'git.tags': () => {
    if (git.tags instanceof Error) throw git.tags;
    return git.tags;
  },
  'git.resolveRevision': ({ revision }: { revision: string }) => git.revisions[revision] ?? null,
  'git.fileNames': ({ path }: { path: string }) => git.names[path] ?? [path],
  'fs.list': ({ path }: { path: string }) =>
    path === '/r'
      ? [
          { path: '/r/src', name: 'src', kind: 'directory' },
          { path: '/r/a.txt', name: 'a.txt', kind: 'file' },
          { path: '/r/out', name: 'out', kind: 'directory', ignored: true },
        ]
      : [{ path: '/r/src/main.ts', name: 'main.ts', kind: 'file' }],
  'git.branches': () => {
    if (git.branchesFailing !== undefined) throw new Error(git.branchesFailing);
    return git.branches;
  },
});
const commands = new CommandRegistry();
const services: MenuServices = { commands, menus: new MenuRegistry(), keymap: new Keymap('other') };
/** Group By's Directory, as from a commit's files' menu (a list's, which has rows). */
const groupByDirectory = () =>
  commands.execute('log.files.groupByDirectory', { files: { tree: {} } });
const opened: Tab[] = [];
/** The files each diff opened goes through. */
const chains: (readonly string[] | undefined)[] = [];

let dispose: (() => void) | undefined;

/** How many times View Commits showed the Git tool window. */
let shownLog = 0;

beforeAll(async () => {
  // The page has the focus from the start, as a window being used does: the Log reads itself again
  // when the window gets it, and a test's first click would otherwise give it mid-click, the rows
  // drawn again under the pointer (measured: the clicked row gone before its click, run alone).
  const button = document.body.appendChild(document.createElement('button'));
  button.textContent = 'Focus';
  await userEvent.click(button);
  button.remove();
  expect(document.hasFocus()).toBe(true);
  setupApplyChanges(services);
  setupLog(services, () => {
    shownLog++;
  });
  useProjects([
    project('/r', host),
    project('/s', undefined),
    { ...project('/n', host), git: false },
  ]);
});

beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  host.asked.length = 0;
  opened.length = 0;
  chains.length = 0;
  git.failing = undefined;
  git.branchesFailing = undefined;
  git.branches = [];
  git.tags = [];
  git.exclusive = { branches: {}, me: undefined };
  git.names = {};
  for (const id of ['/r', '/s', '/n']) workspace.close(id);
});

function mount(withServices: MenuServices = services) {
  const box = document.createElement('div');
  // Wide enough for the whole toolbar, past the test page's own width.
  box.style.width = '1400px';
  box.style.height = '600px';
  box.style.display = 'flex';
  box.style.flexDirection = 'column';
  document.body.append(box);
  const handle = render(
    () => (
      <GitLogView
        services={withServices}
        open={(tab, chain) => {
          opened.push(tab);
          chains.push(chain);
        }}
      />
    ),
    box,
  );
  dispose = () => {
    handle.dispose();
  };
  return box;
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('.playground-log__commits .cerebro-tree-row'),
];
const fileRows = () => [
  ...document.querySelectorAll<HTMLElement>('.playground-log__files .cerebro-tree-row'),
];
const files = () => fileRows().map((row) => row.textContent.trim());
const details = () =>
  [...document.querySelectorAll('.playground-log__details p')].map((p) => p.textContent);
const pane = () => document.querySelector('.playground-log__pane') as HTMLElement;
const subjects = () =>
  rows().map((row) => row.querySelector('.playground-log__message')?.textContent);
/** Why the Log shows no commits. */
const note = () =>
  document.querySelector(
    '.playground-log > .playground-project__empty, .playground-log__list > .playground-project__empty',
  )?.textContent;
const tree = () => document.querySelector('.playground-log__commits .cerebro-tree') as HTMLElement;
/** Where each page asked for starts, among all the commits. */
const skips = () =>
  host
    .params('git.commits')
    .map((p) => git.log.findIndex(({ hash }) => hash === (p as { hashes: string[] }).hashes[0]));

describe('a commit’s refs', () => {
  it('are labelled by kind, the checked-out branch first, a remote’s HEAD left out', () => {
    expect(
      refsOf([
        'tag: refs/tags/v1',
        'refs/remotes/origin/main',
        'refs/remotes/origin/HEAD',
        'HEAD -> refs/heads/main',
        'refs/heads/side',
        'refs/stash',
      ]),
    ).toEqual([
      { name: 'main', kind: 'head' },
      { name: 'side', kind: 'local' },
      { name: 'origin/main', kind: 'remote' },
      { name: 'v1', kind: 'tag' },
    ]);
    expect(refsOf(['HEAD'])).toEqual([{ name: 'HEAD', kind: 'head' }]);
  });

  it('have the room the message leaves, and at least half the subject or all but 80 pixels', () => {
    expect(labelsRoom(600, 100)).toBe(520);
    expect(labelsRoom(600, 50)).toBe(550);
    expect(labelsRoom(120, 100)).toBe(60);
    expect(labelsRoom(0, 100)).toBe(0);
  });

  it('show with their names while they fit with room for the rest’s mark, as IntelliJ’s', () => {
    const rest = () => 10;
    // 8 pixels between: 40 + 8 + 40 + 8 + 40 = 136.
    expect(fittingLabels([40, 40, 40], rest, 136)).toBe(3);
    expect(fittingLabels([40, 40, 40], rest, 135)).toBe(2);
    // The second fits, but not with the third's mark after it.
    expect(fittingLabels([40, 40, 40], rest, 105)).toBe(1);
    expect(fittingLabels([40, 40, 40], rest, 106)).toBe(2);
    expect(fittingLabels([40], rest, 30)).toBe(0);
    expect(fittingLabels([], rest, 0)).toBe(0);
  });

  it('that don’t fit are one mark of their kinds, each twice if more than one ref is of it', () => {
    expect(
      markKinds([
        { name: 'a', kind: 'local' },
        { name: 'b', kind: 'remote' },
        { name: 'c', kind: 'local' },
      ]),
    ).toEqual(['local', 'local', 'remote']);
  });
});

describe('a commit’s date', () => {
  it('names today and yesterday, with the time; others are a date and time', () => {
    const now = new Date(2026, 10, 4, 18, 0).getTime();
    const clock = (time: number) =>
      new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const today = new Date(2026, 10, 4, 9, 5).getTime();
    const yesterday = new Date(2026, 10, 3, 23, 59).getTime();
    const before = new Date(2026, 10, 2, 12, 0).getTime();
    expect(formatCommitDate(today, now)).toBe(`Today ${clock(today)}`);
    expect(formatCommitDate(yesterday, now)).toBe(`Yesterday ${clock(yesterday)}`);
    expect(formatCommitDate(before, now)).toBe(
      new Date(before).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }),
    );
    // Across a new year.
    const newYear = new Date(2027, 0, 1, 8, 0).getTime();
    const lastYear = new Date(2026, 11, 31, 8, 0).getTime();
    expect(formatCommitDate(lastYear, newYear)).toBe(`Yesterday ${clock(lastYear)}`);
  });
});

describe('the author’s and date’s columns', () => {
  it('are as wide as the widest of the first 1000 rows, with a * after it, to 300 pixels', () => {
    const measure = (text: string) => text.length * 10;
    expect(columnWidth(['Ada', 'Grace'], measure)).toBe(60);
    expect(columnWidth([], measure)).toBe(0);
    expect(columnWidth(['a'.repeat(40)], measure)).toBe(300);
    expect(columnWidth([...Array<string>(1000).fill('a'), 'longer'], measure)).toBe(20);
    expect(columnWidth(['a'], () => 10.2)).toBe(11);
  });
});

describe('the Log', () => {
  it('sizes its author and date as what they show; the subject has what they leave', async () => {
    git.log = history(3).map((commit, i) =>
      i === 1 ? { ...commit, author: 'Ada Lovelace' } : commit,
    );
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    const list = document.querySelector('.playground-log__commits') as HTMLElement;
    const width = (row: HTMLElement, part: string) =>
      (row.querySelector(`.playground-log__${part}`) as HTMLElement).getBoundingClientRect().width;
    const first = () => rows()[0] as HTMLElement;
    const second = rows()[1] as HTMLElement;
    // Each row's author as wide as the widest, "Ada Lovelace", whole.
    const author = width(first(), 'author');
    expect(author).toBe(width(second, 'author'));
    const name = second.querySelector('.playground-log__author') as HTMLElement;
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    expect(author).toBeLessThan(140);
    // Narrow, the subject has what they leave (before, the author took 140 pixels and the date 130
    // whatever they showed: at 225, the subject had none and the row overflowed, measured).
    list.style.flex = 'none';
    list.style.width = '340px';
    await expect.poll(() => width(first(), 'subject')).toBeGreaterThan(40);
    // Narrower still, the subject keeps 15 pixels and the author and the date give way, in
    // proportion, as IntelliJ's columns (Swing's JTable.doLayout): the row stays inside the list.
    list.style.width = '120px';
    await expect.poll(() => width(first(), 'author')).toBeLessThan(author);
    expect(width(first(), 'subject')).toBe(15);
    expect(first().getBoundingClientRect().right).toBeLessThanOrEqual(
      list.getBoundingClientRect().right,
    );
  });

  it('says why it shows nothing: no environment, a browser, or no git', () => {
    workspace.openOrActivate({ id: '/s', name: 's', branch: 'main' });
    mount();
    expect(note()).toBe('The log shows in the desktop app.');
    workspace.openOrActivate({ id: '/n', name: 'n', branch: 'main' });
    expect(note()).toBe('Not a git repository');
    for (const id of ['/r', '/s', '/n']) workspace.close(id);
    expect(note()).toBe('No environment open');
  });

  it('fits the refs’ labels in the subject, the rest as one mark, again as it’s resized', async () => {
    git.log = history(2, [
      'HEAD -> refs/heads/main',
      'refs/heads/feat/login',
      'refs/heads/feat/search',
      'refs/heads/release/1.0',
      'refs/remotes/origin/main',
    ]);
    const box = mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    // Looked up each time: the tree draws its rows again as it's resized.
    const first = () => rows()[0] as HTMLElement;
    const subject = () => first().querySelector('.playground-log__subject') as HTMLElement;
    const rest = () => first().querySelector('.playground-log__rest') as HTMLElement;
    /** Whether the mark, whole, ends inside the subject. */
    const inside = () => {
      const marks = [...rest().querySelectorAll('.playground-log__mark')];
      const end = Math.max(
        rest().getBoundingClientRect().right,
        ...marks.map((mark) => mark.getBoundingClientRect().right),
      );
      return end <= subject().getBoundingClientRect().right + 0.5;
    };
    const shown = () =>
      [...first().querySelectorAll<HTMLElement>('.playground-log__ref')]
        .filter((label) => !label.hidden)
        .map((label) => label.textContent);
    // Wide: all of them, no mark.
    await expect.poll(shown).toHaveLength(5);
    expect(rest().hidden).toBe(true);
    // Narrow: those that fit, inside the subject, then one mark for the rest, named on the pointer.
    box.style.width = '1090px';
    await expect.poll(() => rest().hidden).toBe(false);
    expect(shown()).toEqual(['main', 'feat/login']);
    expect(rest().title).toBe('feat/search, release/1.0, origin/main');
    expect(inside()).toBe(true);
    expect(rest().querySelector('.playground-log__rest-name')).toBeNull();
    // None fits: the mark of all of them, with the first's name.
    box.style.width = '890px';
    await expect.poll(shown).toEqual([]);
    expect(rest().querySelector('.playground-log__rest-name')?.textContent).toBe('main');
    expect(
      [...rest().querySelectorAll('.playground-log__mark')].map((mark) => mark.className),
    ).toEqual([
      'playground-log__mark playground-log__mark--head',
      'playground-log__mark playground-log__mark--local',
      'playground-log__mark playground-log__mark--local',
      'playground-log__mark playground-log__mark--remote',
    ]);
    expect(inside()).toBe(true);
    // Wide again: all of them.
    box.style.width = '1400px';
    await expect.poll(shown).toHaveLength(5);
    expect(rest().hidden).toBe(true);
  });

  it('marks the author of a commit someone else committed, as IntelliJ’s', async () => {
    git.log = history(2);
    git.log[1] = { ...(git.log[1] as LogCommit), committer: 'GitHub' };
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    expect(
      [...document.querySelectorAll<HTMLElement>('.playground-log__author')].map((author) => [
        author.textContent,
        author.title,
      ]),
    ).toEqual([
      ['Ada', 'ada@example.com'],
      ['Ada*', 'ada@example.com, committed by GitHub'],
    ]);
  });

  it('lists the commits, each with its graph, subject, refs, author and date', async () => {
    git.log = history(3, [
      'HEAD -> refs/heads/main',
      'refs/remotes/origin/main',
      'tag: refs/tags/v1',
    ]);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    expect(host.params('git.graph')).toEqual([{ worktree: '/r' }]);
    const first = rows()[0] as HTMLElement;
    expect(
      [...first.querySelectorAll('.playground-log__ref')].map((ref) => [
        ref.className,
        ref.textContent,
      ]),
    ).toEqual([
      ['playground-log__ref playground-log__ref--head', 'main'],
      ['playground-log__ref playground-log__ref--remote', 'origin/main'],
      ['playground-log__ref playground-log__ref--tag', 'v1'],
    ]);
    const author = first.querySelector('.playground-log__author') as HTMLElement;
    expect([author.textContent, author.title]).toEqual(['Ada', 'ada@example.com']);
    expect(first.querySelector('.playground-log__date')?.textContent).toBe(
      formatCommitDate((git.log[0] as LogCommit).time),
    );
    // The dot in the first column, IntelliJ's 17 pixels wide at this row's height, in the colour of
    // its best ref (origin/main, first in IntelliJ's branch layout order); a line down to its
    // parent, none above.
    const graph = first.querySelector('.playground-log__graph') as SVGSVGElement;
    expect(graph.getAttribute('width')).toBe('17');
    const dot = graph.querySelector('circle') as SVGCircleElement;
    expect([dot.getAttribute('cx'), dot.getAttribute('class')]).toEqual([
      '8',
      `playground-log__dot playground-log__color-${String(colorToken(javaHash('origin/main')))}`,
    ]);
    expect(
      [...graph.querySelectorAll('.playground-log__line')].map((line) => line.getAttribute('d')),
    ).toEqual(['M8 12 L8 24']);
    // In lower rows (Compact Mode), it's as low.
    treeRowHeight.set(20);
    const drawn = () => rows()[0]?.querySelector('.playground-log__graph');
    await expect.poll(() => drawn()?.getAttribute('height')).toBe('20');
    expect(drawn()?.querySelector('.playground-log__line')?.getAttribute('d')).toBe('M8 10 L8 20');
    treeRowHeight.set(24);
  });

  it('says when there are no commits, or why it couldn’t read them', async () => {
    git.log = [];
    mount();
    await expect.poll(note).toBe('No commits');
    dispose?.();
    git.failing = 'fatal: not a git repository';
    mount();
    await expect.poll(note).toBe('fatal: not a git repository');
    // Read again as the window gets the focus, it shows them.
    git.failing = undefined;
    git.log = history(1);
    window.dispatchEvent(new Event('focus'));
    await expect.poll(subjects).toEqual(['Change 0']);
  });

  it('loads the next page as the list scrolls near its end, until there are no more', async () => {
    git.log = history(PAGE + 5);
    mount();
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    expect(skips()).toEqual([0]);
    tree().scrollTop = tree().scrollHeight;
    await expect.poll(skips).toEqual([0, PAGE]);
    await expect.poll(() => subjects().at(-1)).toBe(`Change ${String(PAGE + 4)}`);
    // All loaded: no more is asked for.
    tree().scrollTop = 0;
    tree().scrollTop = tree().scrollHeight;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(skips()).toEqual([0, PAGE]);
  });

  it('reads the list again with the focus back, and keeps it if it’s the same', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    const before = rows()[0];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => host.params('git.graph').length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The graph's the same: its commits aren't read again.
    expect(skips()).toEqual([0]);
    // The same rows, not drawn again.
    expect(rows()[0]).toBe(before);
    git.log = history(3, [], 'd');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    expect(rows()[0]?.getAttribute('data-key')).toBe('d0');
    // Gone with the window: the focus reads nothing.
    dispose?.();
    dispose = undefined;
    window.dispatchEvent(new Event('focus'));
    expect(host.params('git.graph')).toHaveLength(3);
  });

  it('shows a tag made at a commit past the first page, once read again', async () => {
    git.log = history(PAGE + 5);
    const log = new Log(host, '/r');
    await log.reload();
    const last = `c${String(PAGE + 4)}`;
    expect(await log.find(last)).toBe(true);
    git.log = git.log.with(-1, { ...(git.log.at(-1) as LogCommit), refs: ['tag: refs/tags/v1'] });
    await log.reload();
    expect(await log.find(last)).toBe(true);
    expect(log.commit(last)?.refs).toEqual(['tag: refs/tags/v1']);
  });

  it('drops a first page asked for before its linear branches were collapsed', async () => {
    git.log = history(12);
    const log = new Log(host, '/r');
    let release: () => void = () => undefined;
    git.holdPage = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = log.reload();
    await expect.poll(skips).toEqual([0]);
    await log.collapse(true);
    const shown = log.commits.peek();
    release();
    await first;
    expect(log.commits.peek()).toBe(shown);
  });

  it('joins nothing to a commit that’s gone since: its menu was open as the Log was read', async () => {
    git.log = history(2);
    const log = new Log(host, '/r');
    await log.reload();
    const gone = log.commits.peek()[0] as LogCommit;
    git.log = history(2, [], 'd');
    await log.reload();
    expect(log.adjacent(gone, true)).toEqual([]);
  });

  it('drops a page that comes after the list was read again, and says why one couldn’t load', async () => {
    git.log = history(PAGE + 5);
    mount();
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    // The next page is held while the list is read again, changed.
    let release: () => void = () => undefined;
    git.holdPage = new Promise<void>((resolve) => {
      release = resolve;
    });
    tree().scrollTop = tree().scrollHeight;
    await expect.poll(skips).toEqual([0, PAGE]);
    git.log = history(3, [], 'd');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('d0');
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(subjects()).toEqual(['Change 0', 'Change 1', 'Change 2']);
    // A page that fails says why.
    dispose?.();
    git.log = history(PAGE + 5);
    mount();
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    git.failing = 'git log failed';
    tree().scrollTop = tree().scrollHeight;
    await expect.poll(note).toBe('git log failed');
  });
});

describe('the Log, after a checkout', () => {
  it('is the same Log, its selection kept, when the worktrees are read again', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toHaveLength(2);
    await userEvent.click(rows()[1] as HTMLElement);
    const commits = document.querySelector('.playground-log__commits');
    // As after a checkout: the worktrees read again, the same, in a new list.
    const worktrees = projectOf('/r')?.worktrees;
    worktrees?.set([...worktrees.peek()]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector('.playground-log__commits')).toBe(commits);
    expect(rows()[1]?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('the Log, following the repository', () => {
  it('reads itself again when the refs change, whatever changed them, as IntelliJ’s', async () => {
    git.log = history(2);
    git.refs = 'a';
    await readState('/r');
    mount();
    await expect.poll(subjects).toHaveLength(2);
    const reads = host.params('git.graph').length;
    // The same refs: nothing to read.
    await readState('/r');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.params('git.graph')).toHaveLength(reads);
    // A commit made in a terminal, say: the Log and its branches read again.
    git.log = history(3);
    git.refs = 'b';
    const branchReads = host.params('git.branches').length;
    await readState('/r');
    await expect.poll(subjects).toHaveLength(3);
    expect(host.params('git.branches').length).toBe(branchReads + 1);
    git.refs = undefined;
  });
});

describe('a commit’s pane', () => {
  it('compares a commit with its first parent, or a root commit with the empty tree', () => {
    const root = history(1)[0] as LogCommit;
    expect(rangeOf({ ...root, hash: 'm', parents: ['a', 'b'] })).toEqual({ from: 'a', to: 'm' });
    expect(rangeOf(root)).toEqual({ from: EMPTY_TREE, to: 'c0' });
  });

  it('lists a merge’s files as IntelliJ, against all its parents, or says there are none', async () => {
    const [c0, c1, c2] = history(3) as [LogCommit, LogCommit, LogCommit];
    git.log = [{ ...c0, parents: ['c1', 'c2'] }, c1, c2];
    git.changes['c1..c0'] = [{ path: 'resolved.ts', status: 'modified' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toEqual(['resolved.ts']);
    expect(host.params('git.changes')).toEqual([
      { path: '/r', from: 'c1', to: 'c0', merged: ['c2'] },
    ]);
    git.changes['c1..c0'] = [];
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(rows()[1] as HTMLElement);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(() => pane().textContent).toContain('No merged conflicts');
  });

  it('shows a merge’s changes to each parent too, under Show Changes to Parents, as IntelliJ’s', async () => {
    const [c0, c1, c2] = history(3) as [LogCommit, LogCommit, LogCommit];
    git.log = [{ ...c0, parents: ['c1', 'c2', 'c9'] }, c1, c2];
    // The merge's own (against all), and against each parent: the fake keys them by range.
    git.changes['c1..c0'] = [{ path: 'resolved.ts', status: 'modified' }];
    git.changes['c2..c0'] = [
      { path: 'resolved.ts', status: 'modified' },
      { path: 'src/ours.ts', status: 'modified' },
    ];
    git.changes['c9..c0'] = [{ path: 'resolved.ts', status: 'modified' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toEqual(['resolved.ts']);
    // Last in a file's menu, off to start with.
    expect(services.menus.entries('log/files').at(-1)).toEqual({
      command: 'log.files.showChangesToParents',
    });
    expect(commands.isChecked('log.files.showChangesToParents')).toBe(false);
    commands.execute('log.files.showChangesToParents');
    expect(readFilesSettings().toParents).toBe(true);
    // Each parent's, named by its hash and subject (a parent not loaded by its hash alone).
    await expect
      .poll(files)
      .toEqual([
        'resolved.ts',
        'Changes to c1 Change 1',
        'resolved.ts',
        'Changes to c2 Change 2',
        'src1 file',
        'ours.ts',
        'resolved.ts',
        'Changes to c9',
        'resolved.ts',
      ]);
    expect(host.params('git.changes').slice(-3)).toEqual([
      { path: '/r', from: 'c1', to: 'c0' },
      { path: '/r', from: 'c2', to: 'c0' },
      { path: '/r', from: 'c9', to: 'c0' },
    ]);
    // A file under a parent: its diff, and its commands, against that parent; through the files
    // beside it.
    await userEvent.dblClick(fileRows()[5] as HTMLElement);
    expect(opened.at(-1)).toEqual({ id: 'diff@c2..c0:src/ours.ts', title: 'ours.ts' });
    expect(chains.at(-1)).toEqual(['src/ours.ts', 'resolved.ts']);
    await userEvent.click(fileRows()[5] as HTMLElement);
    commands.execute('log.files.compareBeforeWithLocal');
    expect(opened.at(-1)).toEqual({ id: 'diff@c2..:src/ours.ts', title: 'ours.ts' });
    // A parent's row and a file under another: reverted against each, one request a parent.
    host.answers['git.applyChanges'] = () => null;
    await userEvent.click(fileRows()[3] as HTMLElement);
    await userEvent.keyboard('{Control>}');
    await userEvent.click(fileRows()[8] as HTMLElement);
    await userEvent.keyboard('{/Control}');
    commands.execute('log.files.revert');
    await expect.poll(() => host.params('git.applyChanges')).toHaveLength(2);
    expect(host.params('git.applyChanges')).toEqual([
      { path: '/r', from: 'c2', to: 'c0', files: ['src/ours.ts', 'resolved.ts'], reverse: true },
      { path: '/r', from: 'c9', to: 'c0', files: ['resolved.ts'], reverse: true },
    ]);
    delete host.answers['git.applyChanges'];
    // A parent's row opens and closes; it's no file.
    await userEvent.dblClick(fileRows()[3] as HTMLElement);
    expect(opened).toHaveLength(2);
    commands.execute('log.files.showChangesToParents');
    await expect.poll(files).toEqual(['resolved.ts']);
    expect(readFilesSettings().toParents).toBe(false);
  });

  it('shows every file’s diff of a merge with none of its own: against the parent chosen, or the first', async () => {
    const [c0, c1, c2] = history(3) as [LogCommit, LogCommit, LogCommit];
    git.log = [{ ...c0, parents: ['c1', 'c2'] }, c1, c2];
    git.changes['c1..c0'] = [];
    git.changes['c2..c0'] = [{ path: 'ours.ts', status: 'modified' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    const all = () =>
      pane().querySelector<HTMLButtonElement>('[data-command="log.files.showAllDiffs"]');
    await expect.poll(() => pane().textContent).toContain('No merged conflicts');
    // No toolbar over no files.
    expect(all()).toBeNull();
    commands.execute('log.files.showChangesToParents');
    await expect.poll(() => all()?.disabled).toBe(false);
    await userEvent.click(all() as Element);
    expect(opened.at(-1)).toEqual(allDiffsTab({ from: 'c1', to: 'c0' }));
    await userEvent.click(fileRows().at(-1) as HTMLElement);
    await userEvent.click(all() as Element);
    expect(opened.at(-1)).toEqual(allDiffsTab({ from: 'c2', to: 'c0' }));
    commands.execute('log.files.showChangesToParents');
  });

  it('shows under each parent only the files the Paths filter holds, with Show Only Affected Changes', async () => {
    git.log = history(1);
    const [h0, h1, h2] = history(3, [], 'h') as [LogCommit, LogCommit, LogCommit];
    git.byPaths['src/'] = [{ ...h0, parents: ['h1', 'h2'] }, h1, h2];
    git.changes['h1..h0'] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'other.ts', status: 'modified' },
    ];
    git.changes['h2..h0'] = [{ path: 'other.ts', status: 'modified' }];
    groupByDirectory();
    commands.execute('log.files.showChangesToParents');
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    showHistory('src/');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(7);
    const toggle = () =>
      pane().querySelector('[data-command="log.files.showOnlyAffected"]') as HTMLElement;
    await userEvent.click(toggle());
    // A parent none of whose files it holds isn't listed.
    await expect.poll(files).toEqual(['a.tssrc', 'Changes to h1 Change 1', 'a.tssrc']);
    await userEvent.click(toggle());
    commands.execute('log.files.showChangesToParents');
    groupByDirectory();
  });

  it('says a merge has no merged conflicts over its parents’ changes, and why they can’t be read', async () => {
    const [c0, c1, c2] = history(3) as [LogCommit, LogCommit, LogCommit];
    git.log = [{ ...c0, parents: ['c1', 'c2'] }, c1, c2];
    git.changes['c1..c0'] = [];
    git.changes['c2..c0'] = [{ path: 'theirs.ts', status: 'modified' }];
    commands.execute('log.files.showChangesToParents');
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    // A parent with none isn't listed.
    await expect
      .poll(files)
      .toEqual(['No merged conflicts', 'Changes to c2 Change 2', 'theirs.ts']);
    // The note does nothing.
    await userEvent.dblClick(fileRows()[0] as HTMLElement);
    expect(opened).toEqual([]);
    const listed = host.answers['git.changes'] as (params: never) => unknown;
    host.answers['git.changes'] = (params: { from: string; merged?: string[] }) => {
      if (params.from === 'c2') throw new Error('fatal: bad revision');
      return listed(params as never);
    };
    await userEvent.click(rows()[1] as HTMLElement);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(() => pane().textContent).toContain('fatal: bad revision');
    host.answers['git.changes'] = listed;
    commands.execute('log.files.showChangesToParents');
  });

  it('shows several paths’ history in the Log, or every commit of HEAD for the worktree’s own', async () => {
    git.log = history(1);
    git.byPaths['a.ts, src/'] = history(2, [], 'p');
    git.byBranch['HEAD'] = history(3);
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    showHistory(['a.ts', 'src/']);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    // Not followed through renames, as one file's is.
    expect(host.params('git.fileNames')).toEqual([]);
    showHistory(['/']);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
  });

  it('shows a filtered commit’s own changes, its graph joined to the commit shown below it', async () => {
    git.log = history(1);
    const [h0, , h2] = history(3, [], 'h') as [LogCommit, LogCommit, LogCommit];
    // The Paths filter hides h1: h0 is joined to h2, its parent still h1.
    expect(h0.parents).toEqual(['h1']);
    git.byPaths['src/'] = [{ ...h0, joins: ['h2'] }, h2];
    git.changes['h1..h0'] = [{ path: 'src/a.ts', status: 'modified' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    showHistory('src/');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect
      .poll(() => host.params('git.changes').at(-1))
      .toEqual({ path: '/r', from: 'h1', to: 'h0' });
    // h2 on h0's line, which would run on past it, waiting for h1, and Go to Parent Commit there.
    expect(rows()[1]?.querySelector('.playground-log__graph')?.getAttribute('width')).toBe(
      rows()[0]?.querySelector('.playground-log__graph')?.getAttribute('width'),
    );
    commands.execute('log.goToParent');
    await expect
      .poll(
        () =>
          document.querySelector('.playground-log__commits .cerebro-tree-row--selected')
            ?.textContent,
      )
      .toContain('Change 2');
  });

  it('shows no commit once the selected one is gone, the Log read again', async () => {
    const [c0, c1] = history(2) as [LogCommit, LogCommit];
    git.log = [c0, c1];
    git.changes['c1..c0'] = [{ path: 'a.ts', status: 'modified' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toEqual(['a.ts']);
    // Replaced, as by Undo Commit.
    git.log = [c1];
    commands.execute('log.refresh');
    await expect.poll(subjects).toEqual(['Change 1']);
    await expect
      .poll(() => pane().querySelector('.playground-project__empty')?.textContent)
      .toBe('No commits selected');
  });

  it('shows the selected commit’s files and details, and opens a file’s diff or the file', async () => {
    git.log = history(2);
    git.changes['c1..c0'] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
    ];
    git.changes[`${EMPTY_TREE}..c1`] = [{ path: 'first.ts', status: 'added' }];
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    expect(pane().querySelector('.playground-project__empty')?.textContent).toBe(
      'No commits selected',
    );
    await userEvent.click(rows()[0] as HTMLElement);
    // By directory, folders first and open, as IntelliJ's changes trees to start with.
    await expect.poll(files).toEqual(['src1 file', 'a.ts', 'gone.ts']);
    expect(host.params('git.changes')).toEqual([{ path: '/r', from: 'c1', to: 'c0' }]);
    const commit = git.log[0] as LogCommit;
    const when = new Date(commit.time).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    expect(details()).toEqual([
      'Change 0',
      'Why it changed.',
      `c0 Ada <ada@example.com> on ${when}`,
    ]);
    // A double click opens the file's diff, between the two commits.
    const file = (name: string) =>
      fileRows().find((row) => row.textContent.includes(name)) as HTMLElement;
    await userEvent.dblClick(file('a.ts'));
    expect(opened).toEqual([{ id: 'diff@c1..c0:src/a.ts', title: 'a.ts' }]);
    // Through the commit's files, as IntelliJ's.
    expect(chains).toEqual([['src/a.ts', 'gone.ts']]);
    // Edit Source, on F4 while the list has the keyboard, opens the file itself; not one that's
    // deleted.
    expect(services.keymap?.shortcutsFor('log.files.editSource')).toContain('F4');
    commands.execute('log.files.editSource');
    expect(opened.at(-1)).toEqual({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(file('gone.ts'));
    expect(commands.isEnabled('log.files.editSource')).toBe(false);
    expect(opened).toHaveLength(2);
    // The root commit, compared with the empty tree; with no body, no paragraph for it.
    await userEvent.click(rows()[1] as HTMLElement);
    await expect.poll(files).toEqual(['first.ts']);
    expect(details()).toHaveLength(2);
  });

  it('groups its files by directory or not, from Group By over them, kept, as IntelliJ’s', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'src/main/a.ts', status: 'modified' },
      { path: 'src/main/b.ts', status: 'added' },
      { path: 'top.ts', status: 'deleted' },
    ];
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    // A folder holding only one folder is one row.
    await expect.poll(files).toEqual(['src/main2 files', 'a.ts', 'b.ts', 'top.ts']);
    // A folder opens nothing; its context menu is none of a file's.
    await userEvent.dblClick(fileRows()[0] as HTMLElement);
    expect(opened).toEqual([]);
    const button = pane().querySelector('[aria-label="Group By"]') as HTMLElement;
    await userEvent.hover(button);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Group By');
    await userEvent.click(button);
    expect(await menuItems()).toEqual(['Directory']);
    expect(document.querySelector('.cerebro-menu-heading')?.textContent).toBe('Group By');
    await userEvent.click(menuItem('Directory'));
    // Flat: each file's folder after its name, as git lists them.
    await expect.poll(files).toEqual(['a.tssrc/main', 'b.tssrc/main', 'top.ts']);
    expect(readFilesSettings().byDirectory).toBe(false);
    await closeAll();
    // Its key, as IntelliJ's, acts with the keyboard in a commit's files only.
    expect(services.keymap?.commandsFor('Ctrl+P')).toContain('log.files.groupByDirectory');
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('log.files.groupByDirectory')).toBe(false);
    await userEvent.click(fileRows()[2] as HTMLElement);
    expect(commands.execute('log.files.groupByDirectory')).toBe(true);
    await expect.poll(files).toHaveLength(4);
    expect(readFilesSettings().byDirectory).toBe(true);
    localStorage.setItem('cerebro.log.files', '{unreadable');
    expect(readFilesSettings().byDirectory).toBe(true);
    localStorage.removeItem('cerebro.log.files');
  });

  it('shows only the files the Paths filter holds, from its toolbar, kept, as IntelliJ’s Show Only Affected Changes', async () => {
    git.log = history(1);
    git.byPaths['src/'] = history(2, [], 'h');
    git.byPaths['top/'] = history(1, [], 't');
    git.changes['h1..h0'] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'lib/b.ts', from: 'src/b.ts', status: 'renamed' },
      { path: 'top.ts', status: 'modified' },
    ];
    git.changes[`${EMPTY_TREE}..t0`] = [{ path: 'other.ts', status: 'added' }];
    // Flat, each file's folder after its name.
    groupByDirectory();
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    const toggle = () => pane().querySelector('[data-command="log.files.showOnlyAffected"]');
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    // Without a Paths filter, none: off, so out of Find Action too.
    expect(toggle()).toBeNull();
    expect(commands.isEnabled('log.files.showOnlyAffected')).toBe(false);
    showHistory('src/');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    // Before Group By, off to start with.
    const button = toggle() as HTMLButtonElement;
    expect(button.nextElementSibling?.getAttribute('aria-label')).toBe('Group By');
    expect(button.getAttribute('aria-label')).toBe('Show Only Affected Changes');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    // Off: Compare with Local compares every path.
    expect(selectedCommit()?.affected).toBeUndefined();
    // On: the files in the folder, before or after a rename; kept.
    await userEvent.click(button);
    await expect.poll(files).toEqual(['a.tssrc', 'b.tslib ← src/b.ts']);
    // And Compare with Local only the filter's (IntelliJ's `VcsLogUtil.getAffectedPaths`).
    expect(selectedCommit()?.affected).toEqual(['src/']);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(readFilesSettings().onlyAffected).toBe(true);
    // None the commit changed: IntelliJ's words, and its link shows them all.
    showHistory('top/');
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect
      .poll(
        () =>
          pane().querySelector('.playground-log__files .playground-project__empty')?.textContent,
      )
      .toBe('No changes that affect selected paths. Show changes for all paths');
    await userEvent.click(
      pane().querySelector('.playground-log__files .playground-link') as HTMLElement,
    );
    await expect.poll(files).toEqual(['other.ts']);
    expect(readFilesSettings().onlyAffected).toBe(false);
    groupByDirectory();
  });

  it('shows a folder’s history in the Log, not followed, as IntelliJ’s', async () => {
    git.log = history(1);
    git.byPaths['src/'] = history(2, [], 'h');
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    const before = shownLog;
    showHistory('src/');
    expect(shownLog).toBe(before + 1);
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    // As IntelliJ's directory history (`VcsLogDirectoryHistoryProvider`): no names asked for.
    expect(host.params('git.graph').at(-1)).toMatchObject({
      branches: ['HEAD'],
      filter: { paths: ['src/'] },
    });
    expect(host.params('git.graph').at(-1)).not.toHaveProperty('filter.follow');
    expect(host.params('git.fileNames')).toEqual([]);
    expect(histories.peek()).toEqual([]);
  });

  it('shows the selected file’s diff from the toolbar or Ctrl+D, as IntelliJ’s', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'b.ts', status: 'added' },
    ];
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    const button = pane().querySelector('[aria-label^="Show Diff"]') as HTMLButtonElement;
    // Nothing selected, or a folder: off; every file's diff isn't.
    expect(button.disabled).toBe(true);
    const all = pane().querySelector('[aria-label^="Show All Diffs"]') as HTMLButtonElement;
    await userEvent.click(all);
    expect(opened.splice(0)).toEqual([allDiffsTab({ from: EMPTY_TREE, to: 'c0' })]);
    await userEvent.click(fileRows()[0] as HTMLElement);
    expect(button.disabled).toBe(true);
    await userEvent.click(fileRows()[1] as HTMLElement);
    await expect.poll(() => button.disabled).toBe(false);
    await userEvent.click(button);
    expect(opened).toEqual([{ id: `diff@${EMPTY_TREE}..c0:src/a.ts`, title: 'a.ts' }]);
    expect(chains.at(-1)).toEqual(['src/a.ts', 'b.ts']);
    // Every file's in one tab.
    await userEvent.click(all);
    expect(opened.at(-1)).toEqual(allDiffsTab({ from: EMPTY_TREE, to: 'c0' }));
    // With the keyboard in the list, its key's command acts on it.
    await userEvent.click(fileRows()[2] as HTMLElement);
    expect(commands.isEnabled('log.files.showDiff')).toBe(true);
    commands.execute('log.files.showDiff');
    expect(opened.at(-1)).toEqual({ id: `diff@${EMPTY_TREE}..c0:b.ts`, title: 'b.ts' });
    expect(services.keymap?.shortcutsFor('log.files.showDiff')).not.toEqual([]);
    // Elsewhere, none.
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('log.files.showDiff')).toBe(false);
    expect(commands.isEnabled('log.files.showAllDiffs')).toBe(false);
  });

  it('reverts the selected file’s changes from the toolbar, a rename’s both, or says why not', async () => {
    const hash = 'c'.repeat(40);
    git.log = [{ ...(history(1)[0] as LogCommit), hash }];
    git.changes[`${EMPTY_TREE}..${hash}`] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'b.ts', status: 'renamed', from: 'old.ts' },
    ];
    host.answers['git.applyChanges'] = () => null;
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    // After Show Diff, as in IntelliJ's toolbar.
    const button = pane().querySelector(
      '[aria-label="Revert Selected Changes"]',
    ) as HTMLButtonElement;
    expect(button.previousElementSibling?.getAttribute('aria-label')).toMatch(/^Show All Diffs/);
    expect(button.disabled).toBe(true);
    // A folder: its files, as IntelliJ's selected changes.
    await userEvent.click(fileRows()[0] as HTMLElement);
    await expect.poll(() => button.disabled).toBe(false);
    await userEvent.click(button);
    await expect.poll(() => host.params('git.applyChanges')).toHaveLength(1);
    expect(host.params('git.applyChanges')[0]).toEqual({
      path: '/r',
      from: EMPTY_TREE,
      to: hash,
      files: ['src/a.ts'],
      reverse: true,
    });
    // Several: all of them, the folder's file once.
    await userEvent.click(fileRows()[1] as HTMLElement);
    await userEvent.keyboard('{Control>}');
    await userEvent.click(fileRows()[0] as HTMLElement);
    await userEvent.click(fileRows()[2] as HTMLElement);
    await userEvent.keyboard('{/Control}');
    commands.execute('log.files.cherryPick');
    await expect.poll(() => host.params('git.applyChanges')).toHaveLength(2);
    expect(host.params('git.applyChanges')[1]).toMatchObject({
      files: ['src/a.ts', 'old.ts', 'b.ts'],
      reverse: false,
    });
    await userEvent.click(fileRows()[2] as HTMLElement);
    host.answers['git.applyChanges'] = () => {
      throw new Error('error: patch failed: b.ts:1');
    };
    await userEvent.click(button);
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Revert Changes');
    expect(shown.querySelector('p')?.textContent).toBe(
      'Failed to revert changes: error: patch failed: b.ts:1',
    );
    expect(host.params('git.applyChanges')[2]).toMatchObject({ files: ['old.ts', 'b.ts'] });
    await closeAll();
    // Merged where it doesn't apply: the Conflicts dialog, for what's in conflict.
    let conflicted = ['b.ts'];
    host.answers['git.applyChanges'] = () => 'conflicts';
    host.answers['git.conflicts'] = () => ({
      files: conflicted.map((path) => ({ path, yours: 'modified', theirs: 'modified' })),
    });
    host.answers['git.acceptSide'] = () => {
      conflicted = [];
      return null;
    };
    await userEvent.click(button);
    expect((await dialog()).textContent).toContain('Undoing the changes conflicts with the files:');
    await press('Close');
    await expect
      .poll(() => notifications.all.get(0))
      .toMatchObject({
        title: 'Reverted with conflicts',
        content: 'There are pending unresolved conflicts.',
      });
    const said = notifications.all.length;
    commands.execute('log.files.cherryPick');
    expect((await dialog()).textContent).toContain(
      'Applying the changes conflicts with the files:',
    );
    await press('Accept Yours');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(notifications.all.length).toBe(said);
    conflicted = ['b.ts'];
    commands.execute('log.files.cherryPick');
    await dialog();
    await press('Close');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Applied with conflicts');
    delete host.answers['git.applyChanges'];
    delete host.answers['git.conflicts'];
    delete host.answers['git.acceptSide'];
  });

  it('shows a file’s history up to the commit, in a tab of its own, as IntelliJ’s', async () => {
    const hash = 'c'.repeat(40);
    git.log = [{ ...(history(1)[0] as LogCommit), hash }];
    git.changes[`${EMPTY_TREE}..${hash}`] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'b.ts', status: 'added' },
    ];
    git.byPaths['src/a.ts'] = history(2, [], 'h');
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    // After Revert Selected Changes, as in IntelliJ's toolbar.
    const button = pane().querySelector('[aria-label="History Up to Here"]') as HTMLButtonElement;
    expect(button.previousElementSibling?.getAttribute('aria-label')).toBe(
      'Revert Selected Changes',
    );
    // Nothing selected, or a folder: off.
    expect(button.disabled).toBe(true);
    await userEvent.click(fileRows()[0] as HTMLElement);
    expect(button.disabled).toBe(true);
    await userEvent.click(fileRows()[1] as HTMLElement);
    await expect.poll(() => button.disabled).toBe(false);
    const before = shownLog;
    await userEvent.click(button);
    expect(shownLog).toBe(before + 1);
    // Up to the commit, its short hash in the tab's title.
    const opened = histories.peek().at(-1) as FileHistory;
    expect(opened).toMatchObject({ worktree: '/r', path: 'src/a.ts', revision: hash });
    expect(historyTitle(opened)).toBe('History: a.ts (cccccccc)');
    expect(gitTab.peek()).toBe(opened.id);
    closeHistory(opened.id);
  });

  it('creates a patch of a file, as IntelliJ’s Create Patch… on it: a rename’s both paths', async () => {
    git.log = [{ ...history(1)[0], body: 'Why.' } as LogCommit];
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'lib/moved.ts', status: 'renamed', from: 'old.ts' },
      { path: 'top.ts', status: 'modified' },
    ];
    host.answers['fs.exists'] = (params: { path: string }) => params.path === '/r';
    host.answers['git.createPatch'] = () => null;
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(3);
    for (const row of [1, 2]) {
      await userEvent.click(fileRows()[row] as HTMLElement, { button: 'right' });
      await userEvent.click(menuItem('Create Patch…'));
      await dialog();
      await press('OK');
      await press('Close');
    }
    const patch = {
      path: '/r',
      from: EMPTY_TREE,
      to: 'c0',
      base: '/r',
      reverse: false,
      message: 'Change 0\n\nWhy.',
      file: '/r/Change_0__Why_.patch',
    };
    expect(host.params('git.createPatch')).toEqual([
      { ...patch, files: ['old.ts', 'lib/moved.ts'] },
      { ...patch, files: ['top.ts'] },
    ]);
  });

  it('has IntelliJ’s menu on a file, comparing its versions with the working tree', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'a.ts', status: 'modified' },
      { path: 'new.ts', status: 'added' },
      { path: 'gone.ts', status: 'deleted' },
      { path: 'moved.ts', status: 'renamed', from: 'old.ts' },
    ];
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(4);
    const file = (name: string) =>
      fileRows().find((row) => row.textContent.includes(name)) as HTMLElement;
    const menuOn = async (name: string) => {
      await closeAll();
      await userEvent.click(file(name), { button: 'right' });
      return menuItems();
    };
    expect(await menuOn('a.ts')).toEqual([
      'Show Diff',
      'Show All Diffs',
      'Compare with Local',
      'Compare Before with Local',
      'Edit Source',
      'Open Repository Version',
      'Revert Selected Changes',
      'Cherry-Pick Selected Changes',
      'Create Patch…',
      'Get from Revision',
      'History Up to Here',
      'Show Changes to Parents',
    ]);
    expect(document.querySelectorAll('.cerebro-menu-separator')).toHaveLength(3);
    // The file as the commit left it, named as IntelliJ's tab is.
    await userEvent.click(menuItem('Open Repository Version'));
    expect(opened.at(-1)).toEqual({ id: 'rev@c0:a.ts', title: 'a.ts (c0)' });
    await menuOn('a.ts');
    // The commit's version, then the one before it, against the working tree.
    await userEvent.click(menuItem('Compare with Local'));
    expect(opened.at(-1)).toEqual({ id: 'diff@c0..:a.ts', title: 'a.ts' });
    await menuOn('a.ts');
    await userEvent.click(menuItem('Compare Before with Local'));
    expect(opened.at(-1)).toEqual({ id: `diff@${EMPTY_TREE}..:a.ts`, title: 'a.ts' });
    // Not a version the commit hasn't.
    const off = () =>
      [...document.querySelectorAll('.cerebro-menu-item[aria-disabled="true"]')].map(
        (item) => item.querySelector('.cerebro-menu-item__label')?.textContent,
      );
    // The commit's change to the file applied to it, or why it couldn't be, in IntelliJ's words.
    host.answers['git.applyChanges'] = () => {
      throw new Error('error: patch failed: a.ts:1');
    };
    await menuOn('a.ts');
    await userEvent.click(menuItem('Cherry-Pick Selected Changes'));
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Apply Changes');
    expect(shown.querySelector('p')?.textContent).toBe(
      'Failed to apply changes: error: patch failed: a.ts:1',
    );
    expect(host.params('git.applyChanges').at(-1)).toEqual({
      path: '/r',
      from: EMPTY_TREE,
      to: 'c0',
      files: ['a.ts'],
      reverse: false,
    });
    delete host.answers['git.applyChanges'];
    await menuOn('new.ts');
    expect(off()).toEqual(['Compare Before with Local']);
    await menuOn('gone.ts');
    expect(off()).toEqual(['Compare with Local', 'Edit Source', 'Open Repository Version']);
    // A rename's version before, at its old path, against the file as it's named now: the host
    // finds the rename in the working tree.
    await menuOn('moved.ts');
    expect(off()).toEqual([]);
    await userEvent.click(menuItem('Compare Before with Local'));
    expect(opened.at(-1)).toEqual({ id: `diff@${EMPTY_TREE}..:moved.ts`, title: 'moved.ts' });
    // Several: a tab each, as IntelliJ's, but not the one deleted; on with one to open.
    await closeAll();
    await userEvent.click(file('a.ts'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(file('gone.ts'));
    await userEvent.click(file('new.ts'));
    await userEvent.keyboard('{/Control}');
    await userEvent.click(file('new.ts'), { button: 'right' });
    const before = opened.length;
    await userEvent.click(menuItem('Open Repository Version'));
    expect(opened.slice(before)).toEqual([
      { id: 'rev@c0:a.ts', title: 'a.ts (c0)' },
      { id: 'rev@c0:new.ts', title: 'new.ts (c0)' },
    ]);
  });

  it('acts on every file selected, a folder’s with it: its diff, itself, a patch, Get; not its history', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'src/new.ts', status: 'added' },
      { path: 'gone.ts', status: 'deleted' },
      { path: 'last.ts', status: 'modified' },
    ];
    let here: { path: string; status: string }[] = [];
    const committed = host.answers['git.changes'] as (params: never) => unknown;
    host.answers['git.changes'] = (params: { from?: string }) =>
      params.from === undefined ? here : committed(params as never);
    host.answers['git.getVersion'] = () => null;
    host.answers['git.createPatch'] = () => 'patch';
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(5);
    const file = (name: string) =>
      fileRows().find((row) => row.textContent.includes(name)) as HTMLElement;
    const select = async (...names: string[]) => {
      await userEvent.click(file(names[0] as string));
      await userEvent.keyboard('{Control>}');
      for (const name of names.slice(1)) await userEvent.click(file(name));
      await userEvent.keyboard('{/Control}');
    };
    const since = async (command: string) => {
      const at = opened.length;
      commands.execute(command);
      await Promise.resolve();
      return opened.slice(at).map((tab) => tab.id);
    };
    // The folder's two, and the one deleted; last.ts isn't among them.
    await select('gone.ts', 'src');
    expect(await since('log.files.showDiff')).toEqual([`diff@${EMPTY_TREE}..c0:src/a.ts`]);
    expect(chains.at(-1)).toEqual(['src/a.ts', 'src/new.ts', 'gone.ts']);
    // Not a deleted one, which has no file, nor one the commit's version of isn't there.
    expect(await since('log.files.editSource')).toEqual(['/r/src/a.ts', '/r/src/new.ts']);
    expect(await since('log.files.compareWithLocal')).toEqual(['diff@c0..:src/a.ts']);
    expect(chains.at(-1)).toEqual(['src/a.ts', 'src/new.ts']);
    expect(await since('log.files.compareBeforeWithLocal')).toEqual([
      `diff@${EMPTY_TREE}..:src/a.ts`,
    ]);
    expect(chains.at(-1)).toEqual(['src/a.ts', 'gone.ts']);
    // A history is one file's.
    expect(commands.isEnabled('log.files.showHistory')).toBe(false);
    // Got at once, unchanged here.
    commands.execute('log.files.get');
    const got = () => host.params('git.getVersion').map((p) => (p as { file: string }).file);
    await expect.poll(got).toEqual(['src/a.ts', 'src/new.ts', 'gone.ts']);
    // Asked once for all those changed here.
    here = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'gone.ts', status: 'modified' },
      { path: 'last.ts', status: 'modified' },
    ];
    commands.execute('log.files.get');
    expect(await dialogText()).toBe('2 files have been locally modified.');
    await press('Overwrite Modified Files');
    await expect.poll(got).toHaveLength(6);
    // One that can't be got stops the rest, and says why.
    host.answers['git.getVersion'] = () => {
      throw new Error('fatal: bad object');
    };
    here = [];
    commands.execute('log.files.get');
    expect(await dialogText()).toBe('Cannot load revision: fatal: bad object');
    expect(got()).toHaveLength(7);
    await closeAll();
    host.answers['fs.exists'] = (params: { path: string }) => params.path === '/r';
    commands.execute('log.files.createPatch');
    await dialog();
    await press('OK');
    await press('Close');
    expect(host.params('git.createPatch').at(-1)).toMatchObject({
      files: ['src/a.ts', 'src/new.ts', 'gone.ts'],
    });
    delete host.answers['fs.exists'];
    // The deleted alone has nothing to open.
    await userEvent.click(file('gone.ts'));
    expect(commands.isEnabled('log.files.editSource')).toBe(false);
    host.answers['git.changes'] = committed;
    delete host.answers['git.getVersion'];
    delete host.answers['git.createPatch'];
  });

  it('gets a file as the commit left it, asking first over a local change, as IntelliJ’s Get', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'a.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
    ];
    /** The working tree's changes. */
    let here: { path: string; status: string }[] = [];
    const committed = host.answers['git.changes'] as (params: never) => unknown;
    host.answers['git.changes'] = (params: { from?: string }) =>
      params.from === undefined ? here : committed(params as never);
    host.answers['git.getVersion'] = () => null;
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toHaveLength(2);
    const get = async (name: string) => {
      await closeAll();
      await userEvent.click(
        fileRows().find((row) => row.textContent.includes(name)) as HTMLElement,
        {
          button: 'right',
        },
      );
      await userEvent.click(menuItem('Get from Revision'));
    };
    // Unchanged here: got at once. A file the commit deleted too (the host deletes it).
    await get('a.ts');
    await expect
      .poll(() => host.params('git.getVersion'))
      .toEqual([{ path: '/r', hash: 'c0', file: 'a.ts' }]);
    await get('gone.ts');
    await expect.poll(() => host.params('git.getVersion')).toHaveLength(2);
    // Changed here: asked, in IntelliJ's words; cancelled, nothing got.
    here = [{ path: 'a.ts', status: 'modified' }];
    await get('a.ts');
    expect(await dialogText()).toBe('File a.ts has been locally modified.');
    expect((await dialog()).querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Get Revision',
    );
    await press('Cancel');
    expect(host.params('git.getVersion')).toHaveLength(2);
    await get('a.ts');
    await press('Overwrite Modified File');
    await expect.poll(() => host.params('git.getVersion')).toHaveLength(3);
    // An edit not saved yet is a change too, as IntelliJ's: asked first; cancelled, not saved.
    here = [];
    host.answers['fs.read'] = () => ({ text: 'a' });
    const doc = (await documentFor('/r/a.ts')) as EditorDocument;
    doc.edit([{ from: 0, to: 0, insert: 'x' }]);
    await get('a.ts');
    expect(await dialogText()).toBe('File a.ts has been locally modified.');
    await press('Cancel');
    expect(doc.modified.peek()).toBe(true);
    expect(host.params('git.getVersion')).toHaveLength(3);
    doc.edit([{ from: 0, to: 1, insert: '' }]);
    delete host.answers['fs.read'];
    // Where it can't be got, why, in IntelliJ's words.
    host.answers['git.getVersion'] = () => {
      throw new Error('fatal: bad object');
    };
    await get('a.ts');
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe('Get Revision Content');
    expect(shown.querySelector('p')?.textContent).toBe('Cannot load revision: fatal: bad object');
    await closeAll();
    host.answers['git.changes'] = committed;
    delete host.answers['git.getVersion'];
  });

  it('expands and collapses all its folders from its toolbar’s end, as IntelliJ’s', async () => {
    git.log = history(1);
    git.changes[`${EMPTY_TREE}..c0`] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'b.ts', status: 'added' },
    ];
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(files).toEqual(['src1 file', 'a.ts', 'b.ts']);
    const end = pane().querySelector('.playground-log__files-tree-actions') as HTMLElement;
    const [expand, collapse] = [...end.querySelectorAll('button')];
    expect([expand?.ariaLabel, collapse?.ariaLabel]).toEqual(['Expand All', 'Collapse All']);
    await userEvent.click(collapse as HTMLElement);
    await expect.poll(files).toEqual(['src1 file', 'b.ts']);
    await userEvent.click(expand as HTMLElement);
    await expect.poll(files).toEqual(['src1 file', 'a.ts', 'b.ts']);
    // Without a list, from its button or with the keyboard, none.
    (document.activeElement as HTMLElement).blur();
    expect(commands.isEnabled('log.files.expandAll')).toBe(false);
  });

  it('says why a commit’s files couldn’t be read', async () => {
    git.log = history(1);
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    git.failing = 'bad object';
    await userEvent.click(rows()[0] as HTMLElement);
    await expect
      .poll(() => pane().querySelector('.playground-project__empty')?.textContent)
      .toBe('bad object');
  });

  it('is as wide as the splitter is dragged, never less than nothing', async () => {
    git.log = history(1);
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    expect(pane().style.width).toBe('400px');
    const splitter = document.querySelectorAll(
      '.playground-log .cerebro-splitter',
    )[1] as HTMLElement;
    const box = splitter.getBoundingClientRect();
    const drag = (by: number) => {
      const at = (x: number) => ({ clientX: x, clientY: box.top + 10, bubbles: true, button: 0 });
      splitter.dispatchEvent(new PointerEvent('pointerdown', at(box.left)));
      window.dispatchEvent(new PointerEvent('pointermove', at(box.left + by)));
      window.dispatchEvent(new PointerEvent('pointerup', at(box.left + by)));
    };
    drag(-100);
    expect(pane().style.width).toBe('500px');
    drag(10_000);
    expect(pane().style.width).toBe('0px');
  });
});

const branch = (ref: string, current = false): Branch => ({ ref, hash: 'h', current });

describe('showing a commit, as from an annotation', () => {
  const selected = () =>
    document
      .querySelector('.playground-log__commits .cerebro-tree-row[aria-selected="true"]')
      ?.getAttribute('data-key');
  const selectedFile = () =>
    document
      .querySelector('.playground-log__files .cerebro-tree-row[aria-selected="true"]')
      ?.textContent.trim();

  it('selects it, loading pages until it’s there, and its file among its changes', async () => {
    git.log = history(PAGE + 5);
    const hash = `c${String(PAGE + 2)}`;
    git.changes[`c${String(PAGE + 3)}..${hash}`] = [
      { path: 'a.ts', status: 'modified' },
      { path: 'src/b.ts', status: 'modified' },
    ];
    // Asked before the Log shows: taken once it has.
    showInLog(hash, 'src/b.ts');
    mount();
    await expect.poll(selected).toBe(hash);
    expect(skips()).toEqual([0, PAGE]);
    await expect.poll(selectedFile).toBe('b.ts');
    // Another commit chosen: no file selected among its changes.
    const other = rows().find((row) => row.getAttribute('data-key') !== hash) as HTMLElement;
    await userEvent.click(other);
    await expect.poll(selected).toBe(other.getAttribute('data-key'));
    expect(selectedFile()).toBeUndefined();
  });

  it('clears the filters when they leave it out, and says so when it isn’t there at all', async () => {
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const field = document.querySelector('.playground-log__search-field') as HTMLInputElement;
    await userEvent.click(field);
    await userEvent.keyboard('fix{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    showInLog('c2', 'a.ts');
    await expect.poll(selected).toBe('c2');
    expect(field.value).toBe('');
    // Not in the log, filtered or not.
    showInLog('gone', 'a.ts');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Commit gone isn’t in the log');
    expect(selected()).toBe('c2');
  });
});

describe('View Commits, after an update', () => {
  it('shows the Git window, its Log the commits between, the other filters but Paths cleared', async () => {
    const start = `${'a'.repeat(8)}${'1'.repeat(32)}`;
    const end = `${'b'.repeat(8)}${'2'.repeat(32)}`;
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    git.byBranch[`${start}..${end}`] = history(2, [], 'u');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const field = document.querySelector('.playground-log__search-field') as HTMLInputElement;
    await userEvent.click(field);
    await userEvent.keyboard('fix{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    const before = shownLog;
    viewCommits({ start, end });
    expect(shownLog).toBe(before + 1);
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('u0');
    expect(field.value).toBe('');
    // git's range, its ends shortened in the Branch filter.
    expect(host.params('git.graph').at(-1)).toEqual({
      worktree: '/r',
      branches: [`${start}..${end}`],
    });
    expect(
      document.querySelector('.playground-log__toolbar .cerebro-toolbar-dropdown__text')
        ?.textContent,
    ).toBe('Branch: aaaaaaaa..bbbbbbbb');
    // In full in its tooltip.
    await userEvent.hover(
      document.querySelector('.playground-log__toolbar .cerebro-toolbar-dropdown') as HTMLElement,
    );
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe(`${start}..${end}`);
  });
});

describe('Show History, from Git → Current File', () => {
  it('shows a folder’s in the Log, other filters cleared, a commit in it selected', async () => {
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    git.byPaths['src/'] = history(2, [], 'h');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const field = document.querySelector('.playground-log__search-field') as HTMLInputElement;
    await userEvent.click(field);
    await userEvent.keyboard('fix{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    gitTab.set('another');
    showHistory('src/', 'c1', 'h1');
    // The Log's tab shown.
    expect(gitTab.peek()).toBeUndefined();
    await expect.poll(() => selectedCommit()?.commit.hash).toBe('h1');
    expect(field.value).toBe('');
    expect(host.params('git.graph').at(-1)).toEqual({
      worktree: '/r',
      branches: ['c1'],
      filter: { paths: ['src/'] },
    });
  });
});

describe('the branches', () => {
  it('are HEAD, then the local ones and the remote ones, by directory, as IntelliJ orders them', () => {
    const names = (nodes: ReturnType<typeof branchTree>): unknown[] =>
      nodes.map((node) =>
        node.kind === 'head'
          ? 'HEAD'
          : node.kind === 'branch'
            ? node.name
            : { [node.name]: names(node.children) },
      );
    expect(
      names(
        branchTree([
          branch('refs/heads/main'),
          branch('refs/heads/feat/b10'),
          branch('refs/heads/feat/b9'),
          branch('refs/heads/Zed', true),
          branch('refs/heads/alpha'),
          branch('refs/remotes/origin/main'),
          branch('refs/remotes/origin/fix/x'),
          branch('refs/remotes/up/main'),
        ]),
      ),
    ).toEqual([
      'HEAD',
      { Local: ['Zed', { feat: ['b9', 'b10'] }, 'alpha', 'main'] },
      { Remote: [{ origin: [{ fix: ['x'] }, 'main'] }, { up: ['main'] }] },
    ]);
    // No branches yet: HEAD alone.
    expect(names(branchTree([]))).toEqual(['HEAD']);
  });

  it('put favorites after the branch checked out, and directories with one before the others', () => {
    const names = (nodes: ReturnType<typeof branchTree>): unknown[] =>
      nodes.map((node) =>
        node.kind === 'head'
          ? 'HEAD'
          : node.kind === 'branch'
            ? node.name
            : { [node.name]: names(node.children) },
      );
    const favorites = new Set(['refs/heads/zed', 'refs/heads/fix/y']);
    expect(
      names(
        branchTree(
          [
            branch('refs/heads/main', true),
            branch('refs/heads/alpha'),
            branch('refs/heads/zed'),
            branch('refs/heads/feat/x'),
            branch('refs/heads/fix/y'),
          ],
          true,
          (ref) => favorites.has(ref),
        ),
      ),
    ).toEqual(['HEAD', { Local: ['main', 'zed', { fix: ['y'] }, { feat: ['x'] }, 'alpha'] }]);
  });

  const branchRows = () => [
    ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
  ];
  const branchNames = () => branchRows().map((row) => row.textContent.trim());
  const filterText = () =>
    document.querySelector('.playground-log__toolbar .cerebro-toolbar-dropdown__text')?.textContent;
  const popupItems = () =>
    [...document.querySelectorAll('.cerebro-popup-item__label')].map((label) => label.textContent);

  it('keep their rows as they were when read again the same, so a press on one isn’t lost', async () => {
    git.log = history(1);
    git.branches = [branch('refs/heads/main', true), branch('refs/heads/feat/x')];
    mount();
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat']);
    const before = branchRows();
    commands.execute('log.refresh', { source: 'log' });
    await expect.poll(() => host.params('git.branches').length).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(branchRows().every((row, i) => row === before[i])).toBe(true);
    // Changed, the rows follow.
    git.branches = [branch('refs/heads/main', true), branch('refs/heads/feat/y')];
    await userEvent.click(branchRows()[3] as HTMLElement);
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(branchNames).toContain('x');
    commands.execute('log.refresh', { source: 'log' });
    await expect.poll(branchNames).toContain('y');
  });

  it('show in a pane, and filter the Log by the one double-clicked, or chosen in the toolbar', async () => {
    git.log = history(3);
    git.byBranch['refs/heads/feat/x'] = history(2, [], 'f');
    git.byBranch.HEAD = history(1, [], 'h');
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/feat/x'),
      branch('refs/remotes/origin/main'),
    ];
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'Remote', 'origin']);
    expect(filterText()).toBe('Branch');
    // The branch checked out, marked.
    expect(document.querySelector('.playground-branches__name--current')?.textContent).toBe('main');
    await userEvent.click(branchRows()[3] as HTMLElement);
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(branchNames).toContain('x');
    await userEvent.dblClick(
      branchRows().find((row) => row.textContent.trim() === 'x') as HTMLElement,
    );
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    expect(rows()[0]?.getAttribute('data-key')).toBe('f0');
    expect(host.params('git.graph').at(-1)).toEqual({
      worktree: '/r',
      branches: ['refs/heads/feat/x'],
    });
    expect(filterText()).toBe('Branch: feat/x');
    // A branch with none listed (the host's answer, here): none.
    await userEvent.dblClick(
      branchRows().find((row) => row.textContent.trim() === 'origin') as HTMLElement,
    );
    await expect.poll(branchNames).toContain('main');
    await userEvent.dblClick(branchRows().at(-1) as HTMLElement);
    await expect.poll(note).toBe('No commits');
    // HEAD, by Enter.
    await userEvent.click(branchRows()[0] as HTMLElement);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('h0');
    expect(filterText()).toBe('Branch: HEAD');
    // All again, from the toolbar's Branch filter: the one in use is checked.
    const dropdown = document.querySelector(
      '.playground-log__toolbar .cerebro-toolbar-dropdown',
    ) as HTMLElement;
    await userEvent.click(dropdown);
    await expect
      .poll(popupItems)
      .toEqual(['All', 'HEAD (Current Branch)', 'main', 'feat/x', 'origin/main']);
    expect(
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent),
    ).toEqual(['Local', 'Remote']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    expect(filterText()).toBe('Branch');
    expect(host.params('git.graph').at(-1)).toEqual({ worktree: '/r' });
    // Closed without a choice, the filter stays.
    await userEvent.click(dropdown);
    await expect.poll(popupItems).toHaveLength(5);
    await userEvent.keyboard('{Escape}');
    expect(filterText()).toBe('Branch');
  });

  it('drop a list read before the filter changed', async () => {
    git.log = history(3);
    git.byBranch['refs/heads/main'] = history(1, [], 'm');
    git.branches = [branch('refs/heads/main', true)];
    mount();
    await expect.poll(subjects).toHaveLength(3);
    let release: () => void = () => undefined;
    git.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => host.params('git.graph').length).toBe(2);
    await userEvent.dblClick(
      branchRows().find((row) => row.textContent.trim() === 'main') as HTMLElement,
    );
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('m0');
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(rows().map((row) => row.getAttribute('data-key'))).toEqual(['m0']);
  });

  it('drop a graph read before the filter changed', async () => {
    git.byText['x'] = history(1, [], 'x');
    git.byText['y'] = history(1, [], 'y');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    host.answers['git.graph'] = async ({ filter }: { filter: { text: { text: string } } }) => {
      if (filter.text.text === 'x') await held;
      return graphAnswer(git.byText[filter.text.text] as LogCommit[]);
    };
    const pages = host.answers['git.commits'];
    host.answers['git.commits'] = ({ hashes }: { hashes: string[] }) =>
      Object.values(git.byText)
        .flat()
        .filter((commit) => hashes.includes(commit.hash));
    try {
      const log = new Log(host, '/r');
      const first = log.search('x');
      await expect.poll(() => host.params('git.graph').length).toBe(1);
      await log.search('y');
      release();
      await first;
      expect(log.commits.peek().map((commit) => commit.hash)).toEqual(['y0']);
      expect(log.graphRow('y0')).toBeDefined();
      expect(log.graphRow('x0')).toBeUndefined();
    } finally {
      if (pages) host.answers['git.commits'] = pages;
      delete host.answers['git.graph'];
    }
  });

  it('say why they couldn’t be read', async () => {
    git.log = history(1);
    git.branchesFailing = 'no refs';
    mount();
    await expect
      .poll(
        () =>
          document.querySelector('.playground-branches .playground-project__empty')?.textContent,
      )
      .toBe('no refs');
  });

  it('are as wide as their splitter is dragged, never less than nothing', () => {
    git.log = history(1);
    mount();
    const side = document.querySelector('.playground-log__branches') as HTMLElement;
    expect(side.style.width).toBe('200px');
    const splitter = document.querySelector('.playground-log .cerebro-splitter') as HTMLElement;
    const box = splitter.getBoundingClientRect();
    const drag = (by: number) => {
      const at = (x: number) => ({ clientX: x, clientY: box.top + 10, bubbles: true, button: 0 });
      splitter.dispatchEvent(new PointerEvent('pointerdown', at(box.left)));
      window.dispatchEvent(new PointerEvent('pointermove', at(box.left + by)));
      window.dispatchEvent(new PointerEvent('pointerup', at(box.left + by)));
    };
    drag(50);
    expect(side.style.width).toBe('250px');
    drag(-10_000);
    expect(side.style.width).toBe('0px');
  });
});

describe('the branches’ toolbar', () => {
  const branchRows = () => [
    ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
  ];
  const branchNames = () => branchRows().map((row) => row.textContent.trim());
  const named = (name: string) =>
    branchRows().find((row) => row.textContent.trim() === name) as HTMLElement;
  const toolbar = () => document.querySelector('.playground-log__branches-toolbar') as HTMLElement;
  const button = (id: string) =>
    toolbar().querySelector(`[data-command="${id}"]`) as HTMLButtonElement;
  const selected = () =>
    document
      .querySelector('.playground-log__commits .cerebro-tree-row[aria-selected="true"]')
      ?.getAttribute('data-key');

  it('runs down their side, in IntelliJ’s order: what of it is here', () => {
    git.log = history(1);
    mount();
    expect(toolbar().getAttribute('aria-orientation')).toBe('vertical');
    expect(
      [...toolbar().querySelectorAll('[data-command]')].map((b) => b.getAttribute('data-command')),
    ).toEqual([
      'log.branches.hide',
      'log.branches.newBranch',
      'log.branches.update',
      'log.branches.delete',
      'log.branches.compare',
      'log.branches.showMy',
      'vcs.fetch',
      'log.branches.toggleFavorite',
      'log.branches.navigate',
      'log.branches.expandAll',
      'log.branches.collapseAll',
    ]);
  });

  it('hides the branches, which a stripe shows again; kept between runs', async () => {
    git.log = history(1);
    git.branches = [branch('refs/heads/main', true)];
    mount();
    const stripe = () =>
      document.querySelector<HTMLButtonElement>('.playground-log__branches-stripe');
    const hide = button('log.branches.hide');
    expect(hide.getAttribute('aria-label')).toBe('Hide Git Branches');
    // The pane had the keyboard: the commits take it.
    await expect.poll(branchNames).toContain('main');
    // Focused with the keys, the pane selects its first row (its rows may be made again meanwhile).
    (document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement).focus();
    const head = () => named('HEAD (Current Branch)').getAttribute('aria-selected');
    await expect.poll(head).toBe('true');
    await userEvent.click(hide);
    expect(document.querySelector('.playground-log__branches')).toBeNull();
    expect(document.querySelectorAll('.playground-log > .cerebro-splitter')).toHaveLength(1);
    expect(document.activeElement?.closest('.playground-log__list')).not.toBeNull();
    expect(stripe()?.textContent).toBe('Branches');
    expect(readBranchesShown()).toBe(false);
    expect(services.commands.isEnabled('log.branches.hide')).toBe(false);
    await userEvent.click(stripe() as HTMLButtonElement);
    expect(stripe()).toBeNull();
    // The same pane, as it was.
    expect(head()).toBe('true');
    expect(document.querySelectorAll('.playground-log > .cerebro-splitter')).toHaveLength(2);
    expect(readBranchesShown()).toBe(true);
    // Hidden with nothing of it focused, the focus stays where it is.
    const field = document.querySelector<HTMLInputElement>('.playground-log__toolbar input');
    (field as HTMLInputElement).focus();
    services.commands.execute('log.branches.hide');
    expect(document.activeElement).toBe(field);
    (stripe() as HTMLButtonElement).click();
  });

  it('shows the branches when what’s kept can’t be read, and hides them for the run when it can’t be written', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readBranchesShown()).toBe(true);
    read.mockRestore();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    git.log = history(1);
    mount();
    await userEvent.click(button('log.branches.hide'));
    expect(document.querySelector('.playground-log__branches')).toBeNull();
    vi.restoreAllMocks();
    (document.querySelector('.playground-log__branches-stripe') as HTMLButtonElement).click();
  });

  it('has the pane’s settings in its gear: what a single click does, and grouping by directory, kept', async () => {
    git.log = history(3);
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/feat/x'),
      branch('refs/remotes/origin/fix/y'),
    ];
    git.revisions = { HEAD: 'c0', 'refs/heads/main': 'c1' };
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'Remote', 'origin']);
    const gear = toolbar().querySelector('[data-menu="log/branchesSettings"]') as HTMLElement;
    expect(gear.getAttribute('aria-label')).toBe('Branches Pane Settings');
    await userEvent.hover(gear);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent, {
        timeout: SHOW_DELAY + 1000,
      })
      .toBe('Branches Pane Settings');
    const menu = async () => {
      await userEvent.click(gear);
      return [
        ...document.querySelectorAll<HTMLElement>('.cerebro-menu-heading, [role^="menuitem"]'),
      ];
    };
    const shown = (entries: HTMLElement[]) =>
      entries.map((entry) => [entry.textContent, entry.getAttribute('aria-checked')]);
    const choose = async (label: string) => {
      const entries = await menu();
      await userEvent.click(entries.find((entry) => entry.textContent === label) as HTMLElement);
    };
    expect(shown(await menu())).toEqual([
      ['On Single Click', null],
      ['Update Branch Filter', 'false'],
      ['Navigate Log to Branch Head', 'false'],
      ['Group by Directory', 'true'],
      ['Show Tags', 'true'],
    ]);
    await userEvent.keyboard('{Escape}');
    const tree = document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement;
    const branchesAsked = () =>
      (host.params('git.graph').at(-1) as { branches?: string[] }).branches;
    // Nothing set: selecting does nothing.
    tree.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(branchesAsked()).toBeUndefined();
    // Update Branch Filter: the branch selected, HEAD, or All for a directory.
    await choose('Update Branch Filter');
    expect(readPaneSettings().onSelection).toBe('filter');
    tree.focus();
    await userEvent.keyboard('{ArrowUp}');
    await expect.poll(branchesAsked).toBeUndefined();
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(branchesAsked).toEqual(['refs/heads/main']);
    await userEvent.keyboard('{Home}');
    await expect.poll(branchesAsked).toEqual(['HEAD']);
    // Navigate Log to Branch Head, the other: the Log taken to the head, its filter left.
    await choose('Navigate Log to Branch Head');
    expect(shown(await menu()).slice(1, 3)).toEqual([
      ['Update Branch Filter', 'false'],
      ['Navigate Log to Branch Head', 'true'],
    ]);
    await userEvent.keyboard('{Escape}');
    await choose('Update Branch Filter');
    await userEvent.keyboard('{Escape}');
    await choose('Navigate Log to Branch Head');
    tree.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect.poll(selected).toBe('c1');
    // A directory: nowhere to go.
    await userEvent.keyboard('{ArrowUp}');
    expect(selected()).toBe('c1');
    // Chosen again, it's off.
    await choose('Navigate Log to Branch Head');
    expect(readPaneSettings().onSelection).toBeUndefined();
    // Not grouped by directory: a remote's branches still under it.
    await choose('Group by Directory');
    expect(readPaneSettings().byDirectory).toBe(false);
    await userEvent.click(button('log.branches.expandAll'));
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat/x', 'Remote', 'origin', 'fix/y']);
    await choose('Group by Directory');
    await expect.poll(branchNames).toContain('feat');
  });

  it('filters the Log by every branch selected, on Enter or as they’re selected', async () => {
    git.log = history(3);
    const main = 'refs/heads/main';
    const fix = 'refs/heads/fix';
    const upstream = 'refs/remotes/origin/fix';
    git.branches = [branch(main, true), { ...branch(fix), upstream }, branch('refs/heads/other')];
    // The two's, HEAD's among them.
    git.byBranch[main] = [...history(2, ['HEAD -> refs/heads/main'], 'h'), ...history(1, [], 'f')];
    git.revisions = { [main]: 'c1', [fix]: 'c2' };
    mount();
    await expect.poll(branchNames).toContain('other');
    const filterText = () =>
      document.querySelector('.playground-log__toolbar .cerebro-toolbar-dropdown')?.textContent;
    const asked = () => host.params('git.graph') as { branches?: string[] }[];
    const before = asked().length;
    await userEvent.click(named('main'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(named('fix'));
    await userEvent.keyboard('{/Control}');
    // The toolbar's actions are one branch's, but for those that take several.
    expect(button('log.branches.navigate').disabled).toBe(true);
    expect(oneSelected(undefined)).toBeUndefined();
    expect(paneContext(undefined)?.selection).toMatchObject({
      kind: 'several',
      branches: [
        { ref: main, current: true },
        { ref: fix, current: false, upstream },
      ],
    });
    expect(asked()).toHaveLength(before);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => asked().at(-1)?.branches).toEqual([main, fix]);
    expect(asked()).toHaveLength(before + 1);
    await expect.poll(filterText).toBe('Branch: main|fix');
    // The current branch's still stand out from the other's.
    await expect
      .poll(() =>
        rows()
          .filter((row) => row.querySelector('.playground-log__is-current'))
          .map((row) => row.getAttribute('data-key')),
      )
      .toEqual(['h0', 'h1']);
    // Both are checked in the filter's popup.
    await userEvent.click(
      document.querySelector('.playground-log__toolbar .cerebro-toolbar-dropdown') as HTMLElement,
    );
    await expect
      .poll(() =>
        [...document.querySelectorAll('.cerebro-popup [role="option"]')]
          .filter((option) => option.querySelector('svg'))
          .map((option) => option.textContent),
      )
      .toEqual(['main', 'fix']);
    // One chosen there is the filter alone.
    await userEvent.keyboard('main{Enter}');
    await expect.poll(() => asked().at(-1)?.branches).toEqual([main]);
    // As they're selected, once for each click; a directory alone is All.
    services.commands.execute('log.branches.onSelection.filter');
    await userEvent.click(named('other'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(named('fix'));
    await userEvent.keyboard('{/Control}');
    await expect.poll(() => asked().at(-1)?.branches).toEqual([fix, 'refs/heads/other']);
    expect(asked()).toHaveLength(before + 4);
    // Not with a directory among them.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(named('Local'));
    await userEvent.keyboard('{/Control}');
    expect(paneContext(undefined)?.selection).toBeUndefined();
    expect(asked().at(-1)?.branches).toEqual([fix, 'refs/heads/other']);
    await userEvent.click(named('Local'));
    await expect.poll(filterText).toBe('Branch');
    // The Log goes to a branch's head by one alone, not two.
    services.commands.execute('log.branches.onSelection.navigate');
    await userEvent.click(named('main'));
    await expect.poll(selected).toBe('c1');
    const resolved = host.params('git.resolveRevision').length;
    await userEvent.keyboard('{Control>}');
    await userEvent.click(named('fix'));
    await userEvent.keyboard('{/Control}');
    expect(host.params('git.resolveRevision')).toHaveLength(resolved);
    services.commands.execute('log.branches.onSelection.navigate');
  });

  it('greys the branches’ commits the current one has already, with Not Cherry-Picked Commits', async () => {
    git.log = history(1);
    const fix = 'refs/heads/fix';
    git.branches = [branch('refs/heads/main', true), branch(fix)];
    git.byBranch[fix] = history(3, [], 'f');
    git.notPicked = ['f0', 'f1'];
    mount();
    await expect.poll(branchNames).toContain('fix');
    const greyed = () =>
      rows()
        .filter((row) => row.querySelector('.playground-log__is-picked'))
        .map((row) => row.getAttribute('data-key'));
    const asked = () => host.params('git.notPicked');
    services.commands.execute('log.view.notPicked', { source: 'log' });
    // Every branch's: nothing to compare.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked()).toEqual([]);
    await userEvent.dblClick(named('fix'));
    await expect.poll(greyed).toEqual(['f2']);
    expect(asked()).toEqual([{ path: '/r', branches: [fix] }]);
    const message = () =>
      getComputedStyle(rows()[2]?.querySelector('.playground-log__message') as Element).color;
    expect(message()).not.toBe(
      getComputedStyle(rows()[1]?.querySelector('.playground-log__message') as Element).color,
    );
    // Another picked, which this graph doesn't show: read again with the Log.
    git.notPicked = ['f0'];
    services.commands.execute('log.refresh');
    await expect.poll(greyed).toEqual(['f1', 'f2']);
    // The current branch among them: none.
    git.notPicked = null;
    services.commands.execute('log.refresh');
    await expect.poll(greyed).toEqual([]);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.notPicked = new Error('no HEAD');
    services.commands.execute('log.refresh');
    await expect.poll(() => error.mock.calls.length).toBeGreaterThan(0);
    error.mockRestore();
    // An answer for a filter that's changed since is dropped.
    let answer: (hashes: string[]) => void = () => undefined;
    git.notPicked = new Promise((resolve) => {
      answer = resolve;
    });
    const before = asked().length;
    services.commands.execute('log.refresh');
    await expect.poll(() => asked().length).toBe(before + 1);
    git.byBranch['refs/heads/main'] = history(2, [], 'm');
    git.notPicked = null;
    await userEvent.dblClick(named('main'));
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('m0');
    answer([]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(greyed()).toEqual([]);
    services.commands.execute('log.view.notPicked', { source: 'log' });
  });

  it('leaves a branch out of its filter once it’s deleted, and shows all with none left', async () => {
    git.log = history(1);
    const main = branch('refs/heads/main', true);
    git.branches = [main, branch('refs/heads/one'), branch('refs/heads/two')];
    mount();
    await expect.poll(branchNames).toContain('two');
    const asked = () => (host.params('git.graph').at(-1) as { branches?: string[] }).branches;
    await userEvent.click(named('one'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(named('two'));
    await userEvent.keyboard('{/Shift}{Enter}');
    await expect.poll(asked).toEqual(['refs/heads/one', 'refs/heads/two']);
    git.branches = [main, branch('refs/heads/two')];
    services.commands.execute('log.refresh');
    await expect.poll(asked).toEqual(['refs/heads/two']);
    git.branches = [main];
    services.commands.execute('log.refresh');
    await expect.poll(asked).toBeUndefined();
  });

  it('shows the tags, as IntelliJ’s, unless Show Tags is off; a tag filters and navigates', async () => {
    git.log = history(2);
    git.branches = [branch('refs/heads/main', true)];
    git.tags = ['v1', 'release/v2'];
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'Tags', 'release', 'v1']);
    // A tag's icon.
    expect(named('v1').querySelector('.cerebro-tree-row__content path')?.getAttribute('d')).toBe(
      (icon('tag') as Element).querySelector('path')?.getAttribute('d'),
    );
    const tree = document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement;
    tree.focus();
    await userEvent.keyboard('{End}');
    await expect.poll(() => button('log.branches.navigate').disabled).toBe(false);
    expect(button('log.branches.update').disabled).toBe(true);
    // Double-clicked, it filters the Log, named as the Log names it.
    await userEvent.dblClick(named('v1'));
    await expect
      .poll(() => (host.params('git.graph').at(-1) as { branches?: string[] }).branches)
      .toEqual(['refs/tags/v1']);
    // The search finds tags too.
    const field = document.querySelector(
      '.playground-branches input[aria-label="Git branches search"]',
    ) as HTMLInputElement;
    field.focus();
    await userEvent.keyboard('rel');
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Tags', 'release', 'v2']);
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}');
    // Off: no tags, and none asked for.
    services.commands.execute('log.branches.showTags');
    expect(readPaneSettings().showTags).toBe(false);
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Local', 'main']);
    const tagsAsked = () => host.asked.filter((a) => a.method === 'git.tags').length;
    const asked = tagsAsked();
    host.asked.length = 0;
    services.commands.execute('log.refresh');
    await expect.poll(() => host.params('git.branches').length).toBeGreaterThan(0);
    expect(tagsAsked()).toBe(0);
    expect(asked).toBeGreaterThan(0);
    // On again, read again; where they can't be read, the branches show without them.
    git.tags = new Error('no tags');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    services.commands.execute('log.branches.showTags');
    await expect.poll(() => logged.mock.calls.length).toBeGreaterThan(0);
    expect(logged).toHaveBeenCalledWith('Reading the tags failed', git.tags);
    expect(branchNames()).toEqual(['HEAD (Current Branch)', 'Local', 'main']);
    logged.mockRestore();
  });

  it('keeps the pane’s settings as they were where what’s kept can’t be read or written', () => {
    localStorage.setItem('cerebro.log.branchesPane', '{"onSelection":"other"}');
    expect(readPaneSettings()).toEqual({
      onSelection: undefined,
      byDirectory: true,
      showTags: true,
      showRecent: true,
      actionsInSearch: true,
      popupSize: undefined,
    });
    localStorage.setItem('cerebro.log.branchesPane', 'not JSON');
    expect(readPaneSettings()).toEqual({
      onSelection: undefined,
      byDirectory: true,
      showTags: true,
      showRecent: true,
      actionsInSearch: true,
      popupSize: undefined,
    });
    localStorage.removeItem('cerebro.log.branchesPane');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    services.commands.execute('log.branches.onSelection.filter');
    services.commands.execute('log.branches.onSelection.filter');
    expect(services.commands.isChecked('log.branches.onSelection.filter')).toBe(false);
    vi.restoreAllMocks();
  });

  it('shows what a short pane has no room for behind a » at its foot', async () => {
    git.log = history(1);
    mount();
    const log = document.querySelector('.playground-log') as HTMLElement;
    log.style.height = '120px';
    const more = () => toolbar().querySelector('.cerebro-toolbar-row__more') as HTMLButtonElement;
    await expect.poll(() => more().hidden).toBe(false);
    const hidden = () =>
      [...toolbar().querySelectorAll<HTMLElement>('[data-command], [data-menu]')]
        .filter((item) => item.hidden)
        .map((item) => item.getAttribute('data-command') ?? item.getAttribute('data-menu'));
    expect(hidden()).toContain('log.branches.collapseAll');
    expect(hidden()).not.toContain('log.branches.hide');
    // Pointing at it shows the popup over it, as the row's own tests do.
    more().click();
    const popup = document.querySelector('.cerebro-toolbar-row__popup') as HTMLElement;
    expect(popup.querySelector('[data-command="log.branches.collapseAll"]')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    log.style.height = '';
    await expect.poll(() => more().hidden).toBe(true);
  });

  it('searches, as IntelliJ’s: the branches matched, expanded, the best selected; cleared, as before', async () => {
    git.log = history(1);
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/feat/login'),
      branch('refs/heads/feat/logout'),
      branch('refs/heads/fix/typo'),
      branch('refs/remotes/origin/feat/login'),
    ];
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'fix', 'Remote', 'origin']);
    const field = document.querySelector(
      '.playground-branches input[aria-label="Git branches search"]',
    ) as HTMLInputElement;
    expect(field.placeholder).toBe('Branch or tag');
    const tree = document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement;
    const selectedName = () =>
      document
        .querySelector('.playground-log__branches .cerebro-tree-row--selected')
        ?.textContent.trim();
    // Typed in the tree, it goes to the field: what matches stays, with HEAD; directories opened.
    tree.focus();
    await userEvent.keyboard('login');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('login');
    await expect
      .poll(branchNames)
      .toEqual([
        'HEAD (Current Branch)',
        'Local',
        'feat',
        'login',
        'Remote',
        'origin',
        'feat',
        'login',
      ]);
    // The best match selected; what matched marked.
    expect(selectedName()).toBe('login');
    const marks = [
      ...document.querySelectorAll('.playground-log__branches .playground-branches__match'),
    ];
    expect(marks.map((mark) => mark.textContent)).toEqual(['login', 'login']);
    // Down goes on in the tree.
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(tree);
    await expect.poll(selectedName).toBe('Remote');
    // Nothing matched: the field says so.
    field.focus();
    await userEvent.keyboard('zz');
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)']);
    expect(field.closest('.playground-branches__search--nothing')).not.toBeNull();
    // Cleared, the directories as they were; Escape, with nothing to clear, back to the tree.
    await userEvent.click(
      document.querySelector(
        '.playground-branches .playground-branches__search-clear',
      ) as HTMLElement,
    );
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'fix', 'Remote', 'origin']);
    expect(field.value).toBe('');
    // Spaces alone search nothing: the tree stays as it is.
    field.focus();
    await userEvent.keyboard(' ');
    await expect
      .poll(() => document.querySelector('.playground-branches__search-clear'))
      .not.toBeNull();
    expect(branchNames()).toEqual([
      'HEAD (Current Branch)',
      'Local',
      'main',
      'feat',
      'fix',
      'Remote',
      'origin',
    ]);
    await userEvent.keyboard('{Backspace}');
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(tree);
    // Up, from the field, goes on in the tree too; other keys stay in the field.
    field.focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(tree);
    field.focus();
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(field);
    // Find's key, in the pane: from the tree to the field and back, before Go To Hash/Branch/Tag,
    // which takes it in the rest of the Log.
    expect(services.keymap?.commandsFor('Ctrl+F')).toEqual([
      'log.branches.focusSearch',
      'log.goToRef',
    ]);
    tree.focus();
    commands.execute('log.branches.focusSearch');
    expect(document.activeElement).toBe(field);
    commands.execute('log.branches.focusSearch');
    expect(document.activeElement).toBe(tree);
    (document.querySelector('.playground-log__commits .cerebro-tree') as HTMLElement).focus();
    expect(commands.isEnabled('log.branches.focusSearch')).toBe(false);
    // The field hides the tree's selection from the pane's actions, as IntelliJ's.
    tree.focus();
    await userEvent.keyboard('{Home}{ArrowDown}{ArrowDown}');
    expect(selectedName()).toBe('main');
    expect(paneContext(undefined)?.selection?.kind).toBe('branch');
    field.focus();
    expect(paneContext(undefined)?.selection).toBeUndefined();
  });

  it('shows my branches alone, as IntelliJ’s: those whose own commits are all mine', async () => {
    git.log = history(1);
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/alpha'),
      branch('refs/heads/zed'),
      branch('refs/remotes/origin/zed'),
    ];
    git.tags = ['v1'];
    const me = { name: 'Ann Lee', email: 'ann@x' };
    git.exclusive = {
      branches: {
        // None of its own: not mine.
        'refs/heads/main': [],
        'refs/heads/alpha': [{ name: 'Bob', email: 'bob@x' }, me],
        // "me" as the User filter has it: by the name, or the email's.
        'refs/heads/zed': [me, { name: 'ann lee', email: 'other@x' }],
        'refs/remotes/origin/zed': [{ name: 'Ann.Lee', email: 'ann@x' }],
      },
      me,
    };
    mount();
    await expect
      .poll(branchNames)
      .toEqual([
        'HEAD (Current Branch)',
        'Local',
        'main',
        'alpha',
        'zed',
        'Remote',
        'origin',
        'Tags',
        'v1',
      ]);
    const toggle = button('log.branches.showMy');
    expect(toggle.getAttribute('aria-label')).toBe('Show My Branches');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(toggle);
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'zed', 'Remote', 'origin']);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    // Found again as the Log is read again.
    git.exclusive = { branches: { 'refs/heads/alpha': [me] }, me };
    commands.execute('log.refresh');
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Local', 'alpha']);
    // Where they can't be found, all show.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.exclusive = new Error('fatal: bad object');
    commands.execute('log.refresh');
    await expect.poll(() => branchNames().length).toBe(9);
    expect(logged.mock.calls[0]?.[0] as unknown).toBe('Finding my branches failed');
    // Off: all.
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(host.params('git.exclusiveAuthors')).toHaveLength(3);
  });

  it('marks a branch a favorite, or not: starred, after the branch checked out', async () => {
    git.log = history(1);
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/alpha'),
      branch('refs/heads/zed'),
    ];
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'alpha', 'zed']);
    const toggle = button('log.branches.toggleFavorite');
    expect(toggle.getAttribute('aria-label')).toBe('Toggle Favorite');
    // Off for HEAD, a directory, or nothing selected.
    expect(toggle.disabled).toBe(true);
    const tree = document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement;
    tree.focus();
    expect(toggle.disabled).toBe(true);
    await userEvent.keyboard('{End}');
    await expect.poll(() => toggle.disabled).toBe(false);
    await userEvent.click(toggle);
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'zed', 'alpha']);
    const star = (name: string) =>
      [...named(name).querySelectorAll('path')].at(-1)?.getAttribute('d') ===
      toggle.querySelector('path')?.getAttribute('d');
    expect(star('zed')).toBe(true);
    expect(star('alpha')).toBe(false);
    // Filled, as IntelliJ's.
    expect(
      getComputedStyle([...named('zed').querySelectorAll('path')].at(-1) as Element).fill,
    ).not.toBe('none');
    // main is a favorite to start with, as IntelliJ's; zed unmarked again.
    expect(star('main')).toBe(true);
    await userEvent.click(toggle);
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'alpha', 'zed']);
    expect(star('zed')).toBe(false);
  });

  it('keeps favorites by the worktree’s own path when no project holds it', async () => {
    workspace.openOrActivate({ id: '/x', name: 'x', branch: 'main' });
    git.log = history(1);
    git.branches = [branch('refs/heads/main', true), branch('refs/heads/x')];
    mount();
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Local', 'main', 'x']);
    const tree = document.querySelector('.playground-log__branches .cerebro-tree') as HTMLElement;
    tree.focus();
    await userEvent.keyboard('{End}');
    await userEvent.click(button('log.branches.toggleFavorite'));
    expect(isFavorite('/x', 'refs/heads/x')).toBe(true);
    expect(isFavorite('/r', 'refs/heads/x')).toBe(false);
    setFavorite('/x', 'refs/heads/x', false);
    workspace.close('/x');
  });

  it('keeps its first buttons in place in a short pane, as one further down is focused', () => {
    git.log = history(1);
    mount();
    const log = document.querySelector('.playground-log') as HTMLElement;
    log.style.height = '80px';
    const buttons = [...toolbar().querySelectorAll<HTMLButtonElement>('button')];
    (buttons.at(-1) as HTMLButtonElement).focus();
    expect(toolbar().scrollTop).toBe(0);
    log.style.height = '';
  });

  it('navigates the Log to the head of HEAD or the branch selected; expands and collapses all', async () => {
    git.log = history(3);
    git.branches = [
      branch('refs/heads/main', true),
      branch('refs/heads/feat/x'),
      branch('refs/remotes/origin/main'),
    ];
    git.revisions = { HEAD: 'c0', 'refs/heads/feat/x': 'c2' };
    mount();
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'Remote', 'origin']);
    const navigate = button('log.branches.navigate');
    expect(navigate.getAttribute('aria-label')).toBe('Navigate Log to Selected Branch Head');
    // Nothing selected, or a directory: nowhere to go.
    expect(navigate.disabled).toBe(true);
    await userEvent.click(named('Local'));
    expect(navigate.disabled).toBe(true);
    await userEvent.click(button('log.branches.expandAll'));
    await expect
      .poll(branchNames)
      .toEqual(['HEAD (Current Branch)', 'Local', 'main', 'feat', 'x', 'Remote', 'origin', 'main']);
    await userEvent.click(named('x'));
    await userEvent.click(navigate);
    await expect.poll(selected).toBe('c2');
    expect(host.params('git.resolveRevision').at(-1)).toEqual({
      path: '/r',
      revision: 'refs/heads/feat/x',
    });
    await userEvent.click(branchRows()[0] as HTMLElement);
    await userEvent.click(navigate);
    await expect.poll(selected).toBe('c0');
    // One git can't find, by its name.
    await userEvent.click(branchRows().at(-1) as HTMLElement);
    await userEvent.click(navigate);
    await expect.poll(() => notifications.all.get(0)?.title).toBe('origin/main not found');
    // Select In's key, while the pane has the keyboard, before Select In, as IntelliJ's.
    expect(services.keymap?.commandsFor('Alt+F1')[0]).toBe('log.branches.navigate');
    await userEvent.click(named('x'));
    commands.execute('log.branches.navigate');
    await expect.poll(selected).toBe('c2');
    (document.querySelector('.playground-log__commits .cerebro-tree') as HTMLElement).focus();
    expect(commands.isEnabled('log.branches.navigate')).toBe(false);
    await userEvent.click(button('log.branches.collapseAll'));
    await expect.poll(branchNames).toEqual(['HEAD (Current Branch)', 'Local', 'Remote']);
    git.revisions = {};
  });

  it('gives its actions what’s selected, with the branch checked out, and a way to read the Log again', async () => {
    const given: unknown[] = [];
    commands.register({
      id: 'log.branches.newBranch',
      label: 'New Branch',
      run: (context) => given.push(context),
    });
    git.log = history(2);
    git.branches = [
      { ...branch('refs/heads/main', true), upstream: 'refs/remotes/origin/main' },
      { ...branch('refs/heads/side'), upstream: 'refs/remotes/origin/side' },
    ];
    mount();
    await expect.poll(branchNames).toContain('side');
    await userEvent.click(branchRows()[0] as HTMLElement);
    await userEvent.click(button('log.branches.newBranch'));
    await userEvent.click(named('side'));
    await userEvent.click(button('log.branches.newBranch'));
    expect(given).toMatchObject([
      {
        source: 'log',
        selection: { kind: 'head', branch: 'main', upstream: 'refs/remotes/origin/main' },
      },
      {
        source: 'log',
        selection: {
          kind: 'branch',
          ref: 'refs/heads/side',
          current: false,
          upstream: 'refs/remotes/origin/side',
        },
      },
    ]);
    const reads = host.params('git.graph').length;
    await (given[1] as { refresh: () => Promise<void> }).refresh();
    expect(host.params('git.graph')).toHaveLength(reads + 1);
    // HEAD detached: no branch to suggest.
    git.branches = [branch('refs/heads/side')];
    window.dispatchEvent(new Event('focus'));
    await expect
      .poll(() => document.querySelector('.playground-branches__name--current'))
      .toBeNull();
    await userEvent.click(branchRows()[0] as HTMLElement);
    await userEvent.click(button('log.branches.newBranch'));
    expect((given[2] as { selection: unknown }).selection).toEqual({
      kind: 'head',
      branch: undefined,
    });
  });
});

describe('the branches’ actions, from the keys', () => {
  it('act on the pane’s selection while it has the keyboard, else on what they’re given', async () => {
    git.log = history(1);
    git.branches = [branch('refs/heads/main', true), branch('refs/heads/side')];
    mount();
    const side = await vi.waitUntil(() =>
      [
        ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
      ].find((row) => row.textContent.trim() === 'side'),
    );
    expect(paneContext(undefined)).toBeUndefined();
    await userEvent.click(side);
    expect(paneContext(undefined)).toMatchObject({
      source: 'log',
      selection: { kind: 'branch', ref: 'refs/heads/side', current: false },
    });
    // Elsewhere: not the pane's.
    await userEvent.click(rows()[0] as HTMLElement);
    expect(paneContext(undefined)).toBeUndefined();
    expect(paneContext({ source: 'log' })).toBeUndefined();
    const given = { source: 'log', selection: undefined, refresh: () => Promise.resolve() };
    expect(paneContext(given)).toBe(given);
  });
});

describe('Refresh', () => {
  it('reads the Log and its branches again: from the toolbar, or while the Log has the keyboard', async () => {
    git.log = history(1);
    expect(commands.isEnabled('log.refresh', { source: 'log' })).toBe(false);
    mount();
    await expect.poll(subjects).toEqual(['Change 0']);
    const asked = () => [host.params('git.graph').length, host.params('git.branches').length];
    expect(asked()).toEqual([1, 1]);
    const button = document.querySelector(
      '.playground-log__toolbar [data-command="log.refresh"]',
    ) as HTMLElement;
    expect(button.getAttribute('aria-label')).toBe('Refresh');
    // Its tooltip names its shortcut.
    await userEvent.hover(button);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('RefreshCtrl+F5');
    await userEvent.click(button);
    await expect.poll(asked).toEqual([2, 2]);
    // From the keyboard only while the Log has the focus.
    expect(services.keymap?.shortcutsFor('log.refresh')).toEqual(['Ctrl+F5']);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(commands.isEnabled('log.refresh')).toBe(false);
    await userEvent.click(rows()[0] as HTMLElement);
    expect(commands.isEnabled('log.refresh')).toBe(true);
    commands.execute('log.refresh');
    await expect.poll(asked).toEqual([3, 3]);
    // Gone with the window.
    dispose?.();
    dispose = undefined;
    expect(commands.isEnabled('log.refresh', { source: 'log' })).toBe(false);
  });

  it('shows a ref added at a commit already listed, as a tag made since', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    const refs = () =>
      rows().map((row) =>
        [...row.querySelectorAll('.playground-log__ref')].map((ref) => ref.textContent),
      );
    expect(refs()).toEqual([[], []]);
    git.log = history(2).map((commit, i) =>
      i === 1 ? { ...commit, refs: ['tag: refs/tags/v2'] } : commit,
    );
    commands.execute('log.refresh', { source: 'log' });
    await expect.poll(refs).toEqual([[], ['v2']]);
  });

  it('hides behind a » with the Branch filter when the Log is narrow, as IntelliJ’s toolbar', async () => {
    git.log = history(1);
    const box = mount();
    box.style.width = '800px';
    await expect.poll(subjects).toEqual(['Change 0']);
    const toolbar = document.querySelector('.playground-log__toolbar') as HTMLElement;
    const more = toolbar.querySelector('.cerebro-toolbar-row__more') as HTMLElement;
    await expect.poll(() => more.hidden).toBe(false);
    // Nothing past the toolbar's edge, over what's beside it.
    expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);
    more.click();
    const popup = document.querySelector('.cerebro-toolbar-row__popup') as HTMLElement;
    popup.querySelector<HTMLElement>('[data-command="log.refresh"]')?.click();
    await expect.poll(() => host.params('git.graph').length).toBe(2);
    await userEvent.click(popup.querySelector('.cerebro-toolbar-dropdown') as HTMLElement);
    await expect.poll(() => document.querySelector('.cerebro-popup')).not.toBeNull();
  });

  it('names no shortcut with no keymap', async () => {
    git.log = history(1);
    mount({ commands, menus: new MenuRegistry() });
    await userEvent.hover(
      document.querySelector(
        '.playground-log__toolbar [data-command="log.refresh"]',
      ) as HTMLElement,
    );
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Refresh');
  });

  it('is IntelliJ’s Cmd+R on macOS', () => {
    const keymap = new Keymap('mac');
    setupLog(
      { commands: new CommandRegistry(), menus: new MenuRegistry(), keymap },
      () => undefined,
    );
    expect(keymap.shortcutsFor('log.refresh')).toEqual(['Meta+R']);
  });
});

describe('Graph Options', () => {
  const button = () =>
    document.querySelector(
      '.playground-log__toolbar [data-menu="log/graphOptions"]',
    ) as HTMLElement;
  const menu = async () => {
    await closeAll();
    await userEvent.click(button());
    return [...document.querySelectorAll<HTMLElement>('.cerebro-menu-heading, [role^="menuitem"]')];
  };
  const shown = (entries: HTMLElement[]) =>
    entries.map((entry) => [entry.textContent, entry.getAttribute('aria-checked')]);
  const choose = async (label: string) => {
    const entries = await menu();
    await userEvent.click(entries.find((entry) => entry.textContent === label) as HTMLElement);
  };
  const asked = () => {
    const { graph, filter } = host.params('git.graph').at(-1) as {
      graph?: string;
      filter?: { noMerges?: boolean };
    };
    return [graph, filter?.noMerges];
  };

  afterEach(() => {
    localStorage.removeItem('cerebro.log.graph');
  });

  it('sorts the graph by date or topologically, or lays out first parents alone, kept, as IntelliJ’s', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toHaveLength(2);
    // After the filters, before Refresh.
    expect(button().getAttribute('aria-label')).toBe('Graph Options');
    expect(button().nextElementSibling?.getAttribute('data-command')).toBe('log.refresh');
    expect(shown(await menu())).toEqual([
      ['Sort', null],
      ['By Commit Date', 'true'],
      ['Topologically', 'false'],
      ['Options', null],
      ['First Parent', 'false'],
      ['No Merges', 'false'],
      ['Branch Actions', null],
      ['Collapse Linear Branches', null],
      ['Expand Linear Branches', null],
    ]);
    expect(asked()).toEqual([undefined, undefined]);
    // Badged, as IntelliJ's, while anything but the default is on.
    const badged = () => button().querySelector('.playground-icon__badge') !== null;
    expect(badged()).toBe(false);
    await choose('Topologically');
    await expect.poll(asked).toEqual(['topological', undefined]);
    expect(badged()).toBe(true);
    expect(localStorage.getItem('cerebro.log.graph')).toBe('topological');
    // One at a time: First Parent replaces the sort, and off, back to by date.
    await choose('First Parent');
    await expect.poll(asked).toEqual(['firstParent', undefined]);
    expect(shown(await menu()).slice(1, 5)).toEqual([
      ['By Commit Date', 'false'],
      ['Topologically', 'false'],
      ['Options', null],
      ['First Parent', 'true'],
    ]);
    await userEvent.keyboard('{Escape}');
    await choose('First Parent');
    await expect.poll(asked).toEqual([undefined, undefined]);
    await choose('Topologically');
    await expect.poll(asked).toEqual(['topological', undefined]);
    await choose('By Commit Date');
    await expect.poll(asked).toEqual([undefined, undefined]);
    // Kept for the Logs read after.
    await choose('First Parent');
    await expect.poll(asked).toEqual(['firstParent', undefined]);
    dispose?.();
    mount();
    await expect.poll(subjects).toHaveLength(2);
    expect(asked()).toEqual(['firstParent', undefined]);
    // Off without the Log, as its other actions.
    dispose?.();
    dispose = undefined;
    expect(commands.isEnabled('log.graph.byDate', { source: 'log' })).toBe(false);
  });

  it('hides merges, a filter as IntelliJ’s, cleared with the others', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toHaveLength(2);
    await choose('No Merges');
    await expect.poll(asked).toEqual([undefined, true]);
    expect(button().querySelector('.playground-icon__badge')).not.toBeNull();
    expect(
      (await menu())
        .find((entry) => entry.textContent === 'No Merges')
        ?.getAttribute('aria-checked'),
    ).toBe('true');
    await userEvent.keyboard('{Escape}');
    await choose('No Merges');
    await expect.poll(asked).toEqual([undefined, undefined]);
    // A commit it hides, shown: the filters cleared, as IntelliJ's (the fake lists c0 alone).
    await choose('No Merges');
    await expect.poll(asked).toEqual([undefined, true]);
    await expect.poll(subjects).toEqual(['Change 0']);
    showInLog('c1', 'a.ts');
    await expect.poll(asked).toEqual([undefined, undefined]);
    // Show History shows a file's commits alone, as IntelliJ's.
    await choose('No Merges');
    await expect.poll(asked).toEqual([undefined, true]);
    showHistory('src/');
    await expect.poll(asked).toEqual([undefined, undefined]);
  });

  it('collapses linear branches behind a dotted edge, and expands them, as IntelliJ’s', async () => {
    git.log = history(5, ['HEAD -> refs/heads/main']);
    mount();
    await expect.poll(subjects).toHaveLength(5);
    const collapse = () => commands.isEnabled('log.graph.collapse', { source: 'log' });
    expect(collapse()).toBe(true);
    await choose('Collapse Linear Branches');
    // c0 and c4 alone, those between hidden, the rows read by their hashes.
    await expect.poll(subjects).toEqual(['Change 0', 'Change 4']);
    expect(host.params('git.commits').at(-1)).toEqual({ worktree: '/r', hashes: ['c0', 'c4'] });
    // Dotted, as IntelliJ's dashes: half a row less 2 between, a row's length in all.
    const line = (rows()[0] as HTMLElement).querySelector('.playground-log__line') as Element;
    expect(line.getAttribute('d')).toBe('M8 12 L8 24');
    expect(line.getAttribute('stroke-dasharray')).toBe('14 10');
    expect(line.getAttribute('stroke-dashoffset')).toBe('7');
    // Read again, still collapsed: the graph, and as it's the same, nothing more.
    const reads = [host.params('git.graph').length, host.params('git.commits').length] as const;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => host.params('git.graph').length).toBe(reads[0] + 1);
    expect(host.params('git.commits')).toHaveLength(reads[1]);
    expect(subjects()).toEqual(['Change 0', 'Change 4']);
    await choose('Expand Linear Branches');
    await expect.poll(subjects).toHaveLength(5);
    // A commit they hide, shown in the Log: they're expanded for it.
    await choose('Collapse Linear Branches');
    await expect.poll(subjects).toHaveLength(2);
    showInLog('c2', 'a.ts');
    await expect.poll(subjects).toHaveLength(5);
    // A filter changed: expanded, as IntelliJ's graph made anew.
    await choose('Collapse Linear Branches');
    await expect.poll(subjects).toHaveLength(2);
    await choose('Topologically');
    await expect.poll(subjects).toHaveLength(5);
    // Not where IntelliJ's graph can't: under First Parent, or a filter but the Branch filter's.
    await choose('First Parent');
    await expect.poll(collapse).toBe(false);
    await choose('First Parent');
    await expect.poll(collapse).toBe(true);
    await choose('No Merges');
    await expect.poll(collapse).toBe(false);
    expect(commands.isEnabled('log.graph.expand', { source: 'log' })).toBe(false);
  });

  it('folds the run of commits a line is in, clicked, and opens a dotted one', async () => {
    git.log = history(5, ['HEAD -> refs/heads/main']);
    mount();
    await expect.poll(subjects).toHaveLength(5);
    const line = (row: number) =>
      (rows()[row] as HTMLElement).querySelector('.playground-log__folding-area') as Element;
    const selected = () =>
      document.querySelector('.playground-log__list .cerebro-tree-row--selected')?.textContent;
    const click = (at: Element) => {
      at.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      at.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    // The run's lines are thicker while the pointer's on one of them.
    const pointed = () => document.querySelectorAll('.playground-log__folding--pointed').length;
    const lines = document.querySelectorAll('.playground-log__folding').length;
    const point = (at: Element, on: boolean) =>
      (at.parentNode as Element).dispatchEvent(new MouseEvent(on ? 'mouseenter' : 'mouseleave'));
    point(line(2), true);
    expect(pointed()).toBe(lines);
    point(line(2), false);
    expect(pointed()).toBe(0);
    point(line(2), true);
    const read = host.params('git.commits').length;
    click(line(2));
    await expect.poll(subjects).toEqual(['Change 0', 'Change 4']);
    // The commit above it selected; none read again.
    await expect.poll(selected).toContain('Change 0');
    expect(host.params('git.commits')).toHaveLength(read);
    // Not the dotted one in its place, until the pointer's on it: its two halves.
    expect(pointed()).toBe(0);
    point(line(0), true);
    expect(pointed()).toBe(2);
    // Expand Linear Branches opens it too, as a commit it hides being shown does.
    click(line(0));
    await expect.poll(subjects).toHaveLength(5);
    expect(host.params('git.commits').at(-1)).toMatchObject({ hashes: ['c1', 'c2', 'c3'] });
    await choose('Collapse Linear Branches');
    await expect.poll(subjects).toHaveLength(2);
    click(line(1));
    await expect.poll(subjects).toHaveLength(5);
    // Where the graph doesn't fold, no line does.
    await choose('First Parent');
    await expect.poll(() => document.querySelector('.playground-log__folding')).toBeNull();
    await choose('First Parent');
  });

  it('opens a long run a page at a time, and says why it can’t', async () => {
    git.log = history(2500, ['HEAD -> refs/heads/main']);
    const log = new Log(host, '/r');
    await log.reload();
    expect(log.commits.peek()).toHaveLength(1000);
    await log.fold(['c0', 'c1']);
    expect(log.commits.peek().map((commit) => commit.hash)).toEqual(['c0', 'c2499']);
    expect(log.model.selected).toBe('c0');
    await log.unfold(['c0', 'c2499']);
    expect(log.commits.peek()).toHaveLength(1001);
    log.more();
    await expect.poll(() => log.commits.peek().length).toBe(2001);
    // Filtered while it's read: that's what shows.
    await log.fold(['c0', 'c1']);
    const opening = log.unfold(['c0', 'c2499']);
    await Promise.all([log.collapse(true), opening]);
    expect(log.commits.peek()).toHaveLength(2);
    const commits = host.answers['git.commits'] as () => unknown;
    host.answers['git.commits'] = () => {
      throw new Error('gone');
    };
    try {
      await log.unfold(['c0', 'c2499']);
      expect(log.error.peek()).toBe('gone');
    } finally {
      host.answers['git.commits'] = commits;
    }
    // The history rewritten since: the commit above the run isn't there to select.
    await log.collapse(false);
    git.log = history(1).map((commit) => ({ ...commit, hash: 'd0' }));
    await log.fold(['c0', 'c1']);
    expect(log.commits.peek().map((commit) => commit.hash)).toEqual(['d0']);
  });

  it('fits a dotted edge’s dashes to its length across columns, as IntelliJ’s', async () => {
    // feature's t runs down to b through x1 to x3, hidden; main's m to c passes t on the left.
    const commit = (hash: string, parents: string[], refs: string[] = []) => ({
      ...(history(1)[0] as LogCommit),
      hash,
      parents,
      subject: hash,
      refs,
    });
    git.log = [
      commit('m', ['c'], ['HEAD -> refs/heads/main']),
      commit('t', ['x1'], ['refs/heads/feature']),
      commit('c', []),
      commit('x1', ['x2']),
      commit('x2', ['x3']),
      commit('x3', ['b']),
      commit('b', []),
    ];
    mount();
    await expect.poll(subjects).toHaveLength(7);
    await choose('Collapse Linear Branches');
    await expect.poll(subjects).toEqual(['m', 't', 'c', 'b']);
    // In c's row, t's edge comes down from the second column to b in the first.
    const line = [...(rows()[2] as HTMLElement).querySelectorAll('.playground-log__line')].find(
      (path) => path.getAttribute('stroke-dasharray') !== null,
    ) as Element;
    expect(line.getAttribute('d')).toBe('M25 12 L8 36');
    const length = Math.hypot(17, 24);
    expect(line.getAttribute('stroke-dasharray')).toBe(`${String(length - 10)} 10`);
  });

  it('drops a graph read collapsed before the filters changed', async () => {
    git.log = history(3, ['HEAD -> refs/heads/main']);
    const log = new Log(host, '/r');
    await log.reload();
    host.asked.length = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    host.answers['git.graph'] = async () => {
      await held;
      return graphAnswer(git.log);
    };
    try {
      const collapsing = log.collapse(true);
      await expect.poll(() => host.params('git.graph').length).toBe(1);
      delete host.answers['git.graph'];
      await log.filterMerges(true);
      release();
      await collapsing;
      // No Merges' rows, not those collapsing would read.
      expect(log.collapsed.peek()).toBe(false);
      expect(log.commits.peek().map((commit) => commit.hash)).toEqual(['c0']);
      // The graph No Merges reads, not the one read before.
      expect(log.graphRow('c1')).toBeUndefined();
    } finally {
      delete host.answers['git.graph'];
    }
  });

  it('keeps by date where what’s kept is something else or can’t be read or written', () => {
    localStorage.setItem('cerebro.log.graph', 'bek');
    expect(new Log(host, '/r').graphOptions.peek()).toBe('date');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(new Log(host, '/r').graphOptions.peek()).toBe('date');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    const log = new Log(host, '/r');
    void log.layOut('topological');
    expect(log.graphOptions.peek()).toBe('topological');
    vi.restoreAllMocks();
  });
});

describe('View Options', () => {
  const button = () =>
    document.querySelector('.playground-log__toolbar [data-menu="log/viewOptions"]') as HTMLElement;
  const menu = async () => {
    await closeAll();
    await userEvent.click(button());
    return [...document.querySelectorAll<HTMLElement>('.cerebro-menu-heading, [role^="menuitem"]')];
  };
  /** A row's graph: its width, and its lines' paths. */
  const graphOf = (row: number) => {
    const svg = (rows()[row] as HTMLElement).querySelector(
      '.playground-log__graph',
    ) as SVGSVGElement;
    return {
      width: svg.getAttribute('width'),
      paths: [...svg.querySelectorAll('path')].map((path) => path.getAttribute('d') as string),
    };
  };
  /** Its arrows: paths with a head after their line. */
  const arrows = (row: number) => graphOf(row).paths.filter((d) => d.split('M').length > 2);

  afterEach(() => {
    localStorage.removeItem('cerebro.log.longEdges');
    git.authors = { authors: [], me: undefined };
  });

  it('draws long edges whole with Long Edges, kept, as IntelliJ’s', async () => {
    // t (feature) to base is 41 rows long; main's line runs beside it, and h (a remote branch)
    // starts in row 2, left of it.
    const commit = (hash: string, parents: string[], refs: string[] = []) => ({
      ...(history(1)[0] as LogCommit),
      hash,
      parents,
      subject: hash,
      refs,
    });
    const chain = Array.from({ length: 39 }, (_, i) =>
      commit(
        `c${String(i + 1)}`,
        [i === 38 ? 'base' : `c${String(i + 2)}`],
        i === 0 ? ['refs/heads/main'] : [],
      ),
    );
    git.log = [
      commit('t', ['base'], ['refs/heads/feature']),
      chain[0] as LogCommit,
      commit('h', ['c2'], ['refs/remotes/origin/x']),
      ...chain.slice(1),
      commit('base', []),
    ];
    mount();
    // The rows in view: those of the list's virtualised page.
    await expect.poll(() => subjects().length).toBeGreaterThan(20);
    // IntelliJ's place: the presentation settings, after Cherry-Pick, before Go to Hash.
    expect(button().getAttribute('aria-label')).toBe('View Options');
    expect(button().previousElementSibling?.getAttribute('data-command')).toBe('log.cherryPick');
    expect(
      (await menu()).map((entry) => [entry.textContent, entry.getAttribute('aria-checked')]),
    ).toEqual([
      ['Show', null],
      ['Long Edges', 'false'],
      ['Compact References View', 'true'],
      ['Tag Names', 'true'],
      ['Commit Timestamp', 'false'],
      ['References on the Left', 'false'],
      ['Columns', null],
      ['Highlight', null],
    ]);
    // Cut: an arrow down the row after its top, straight; nothing of it in between.
    expect(arrows(1)).toEqual([expect.stringMatching(/^M25 12 L25 /)]);
    expect(graphOf(20).width).toBe('17');
    // A click on an arrow goes to the commit at its other end, and the one there back.
    const selected = () =>
      document.querySelector('.playground-log__list .cerebro-tree-row--selected')?.textContent;
    const arrow = () => document.querySelectorAll('.playground-log__leading');
    expect(arrow()).toHaveLength(1);
    await userEvent.click(arrow()[0] as Element);
    await expect.poll(selected).toContain('base');
    await userEvent.click(
      await vi.waitUntil(() => rows().at(-2)?.querySelector('.playground-log__leading')),
    );
    await expect.poll(selected).toContain('feature');
    await userEvent.click(
      (await menu()).find((entry) => entry.textContent === 'Long Edges') as HTMLElement,
    );
    // Whole, with an arrow beside its top, where it moves a column to the right.
    await expect.poll(() => graphOf(20).width).toBe('34');
    expect(arrows(1)).toEqual([expect.stringMatching(/^M25 12 L42 36 /)]);
    expect(localStorage.getItem('cerebro.log.longEdges')).toBe('true');
    // Kept: a Log read again has them.
    dispose?.();
    mount();
    await expect.poll(() => subjects().length).toBeGreaterThan(20);
    expect(graphOf(20).width).toBe('34');
    // Turned off while the Log reads its rows again, for a new tag: off once they're read.
    git.log = [...git.log.slice(0, -1), commit('base', [], ['tag: refs/tags/v1'])];
    let release: () => void = () => undefined;
    git.holdPage = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = host.params('git.commits').length;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => host.params('git.commits').length).toBe(read + 1);
    await userEvent.click(
      (await menu()).find((entry) => entry.textContent === 'Long Edges') as HTMLElement,
    );
    await expect.poll(() => graphOf(20).width).toBe('17');
    const before = rows()[0];
    release();
    await expect.poll(() => rows()[0] !== before).toBe(true);
    expect(graphOf(20).width).toBe('17');
  });

  /** Turns an option on or off, as its menu item does. */
  const toggle = (option: string) => {
    void commands.execute(`log.view.${option}`, { source: 'log' });
  };
  const inRow = (row: number, name: string) =>
    (rows()[row] as HTMLElement).querySelector<HTMLElement>(`.playground-log__${name}`);

  it('has what a commit’s row shows: tags’ names, the committed time, the refs’ side, the columns', async () => {
    const [one] = history(1) as [LogCommit];
    const tagged = { ...one, refs: ['refs/heads/x', 'tag: refs/tags/v1'] };
    git.log = [{ ...tagged, time: Date.UTC(2020, 0, 5), committed: Date.UTC(2021, 5, 7) }];
    mount();
    await expect.poll(subjects).toHaveLength(1);
    const tag = () => inRow(0, 'ref--tag') as HTMLElement;
    expect([tag().textContent, tag().title]).toEqual(['v1', '']);
    toggle('tagNames');
    expect([tag().textContent, tag().title]).toEqual(['', 'v1']);
    expect(tag().offsetWidth).toBe(8);

    const date = () => inRow(0, 'date')?.textContent;
    expect(date()).toMatch(/20,/);
    toggle('commitTime');
    expect(date()).toMatch(/21,/);

    const left = (name: string) => inRow(0, name)?.getBoundingClientRect().left as number;
    expect(left('message')).toBeLessThan(left('ref--local'));
    toggle('refsLeft');
    expect(left('message')).toBeGreaterThan(left('ref--tag'));

    expect(inRow(0, 'hash')).toBeNull();
    toggle('hash');
    expect(inRow(0, 'hash')?.textContent).toBe(one.hash.slice(0, 8));
    expect(inRow(0, 'hash')?.scrollWidth).toBe(inRow(0, 'hash')?.clientWidth);
    toggle('author');
    toggle('date');
    expect([inRow(0, 'author'), inRow(0, 'date')]).toEqual([null, null]);
    // Kept.
    expect(JSON.parse(localStorage.getItem('cerebro.log.view') as string)).toMatchObject({
      tagNames: false,
      commitTime: true,
      refsLeft: true,
      author: false,
      hash: true,
    });
    // As they were, and the author's time for one committed at the same.
    for (const option of ['tagNames', 'commitTime', 'refsLeft', 'hash', 'author', 'date']) {
      toggle(option);
    }
    git.log = [{ ...one, hash: 'other', time: Date.UTC(2020, 0, 5) }];
    window.dispatchEvent(new Event('focus'));
    toggle('commitTime');
    await expect.poll(date).toMatch(/20,/);
    toggle('commitTime');
  });

  it('shows every ref with its name, not compact, the message cut short', async () => {
    const [one] = history(1) as [LogCommit];
    const names = Array.from({ length: 6 }, (_, i) => `a-long-name-of-a-branch-${String(i)}`);
    git.log = [
      { ...one, subject: 'A subject '.repeat(9), refs: names.map((name) => `refs/heads/${name}`) },
    ];
    mount();
    await expect.poll(subjects).toHaveLength(1);
    const shown = () =>
      [...(rows()[0] as HTMLElement).querySelectorAll<HTMLElement>('.playground-log__ref')]
        .filter((ref) => ref.offsetWidth > 0)
        .map((ref) => ref.textContent);
    await expect.poll(() => shown().length).toBeLessThan(names.length);
    const width = () => inRow(0, 'message')?.offsetWidth as number;
    const before = width();
    toggle('compactRefs');
    expect(shown()).toEqual(names);
    expect(inRow(0, 'rest')?.offsetWidth).toBe(0);
    expect(width()).toBeLessThan(before);
    toggle('compactRefs');
    await expect.poll(() => shown().length).toBeLessThan(names.length);
  });

  it('highlights my commits, merges, and the current branch’s', async () => {
    const [one] = history(1) as [LogCommit];
    const commit = (hash: string, parents: string[], more: Partial<LogCommit> = {}) => ({
      ...one,
      hash,
      parents,
      subject: hash,
      refs: [],
      ...more,
    });
    const mine = { author: 'Bob', email: 'bob@x' };
    git.authors = {
      authors: [
        { name: one.author, email: one.email },
        { name: 'Bob', email: 'bob@x' },
      ],
      me: { name: 'Bob', email: 'bob@x' },
    };
    git.log = [
      commit('away', ['base'], { refs: ['refs/heads/away'] }),
      commit('merge', ['mine', 'base'], { refs: ['HEAD -> refs/heads/main'] }),
      commit('mine', ['base'], mine),
      commit('base', []),
    ];
    git.branches = [branch('refs/heads/main', true)];
    mount();
    await expect.poll(subjects).toHaveLength(4);
    const look = (row: number) => {
      const message = getComputedStyle(inRow(row, 'message') as HTMLElement);
      return {
        bold: message.fontWeight === '600',
        colour: message.color,
        background: getComputedStyle(rows()[row] as HTMLElement).backgroundColor,
      };
    };
    await expect.poll(() => look(2).bold).toBe(true);
    expect([0, 1, 3].map((row) => look(row).bold)).toEqual([false, false, false]);
    expect(look(1).colour).not.toBe(look(0).colour);
    expect(look(2).colour).toBe(look(0).colour);
    const none = 'rgba(0, 0, 0, 0)';
    expect(look(0).background).toBe(none);
    expect(new Set([1, 2, 3].map((row) => look(row).background)).size).toBe(1);
    expect(look(1).background).not.toBe(none);
    // Each turned off.
    const options = ['myCommits', 'mergeCommits', 'currentBranch'];
    for (const option of options) toggle(option);
    expect(new Set([0, 1, 2, 3].map((row) => JSON.stringify(look(row)))).size).toBe(1);
    for (const option of options) toggle(option);
    // A branch's alone: nothing stands out, as they're all its.
    git.byBranch['refs/heads/main'] = git.log.slice(1);
    await userEvent.dblClick(
      [
        ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
      ].find((row) => row.textContent.trim() === 'main') as HTMLElement,
    );
    await expect.poll(subjects).toEqual(['merge', 'mine', 'base']);
    expect([0, 1, 2].map((row) => look(row).background)).toEqual([none, none, none]);
    expect(look(1).bold).toBe(true);
  });

  it('says so when the authors, for my commits, can’t be read', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    git.authors = new Error('no');
    git.log = history(1);
    mount();
    await expect.poll(() => logged.mock.calls.length).toBeGreaterThan(0);
    expect(logged.mock.calls[0]?.[0]).toBe('Reading the authors failed');
    logged.mockRestore();
  });

  it('is off while the Log has no commits', async () => {
    git.log = [];
    mount();
    await expect.poll(note).toBe('No commits');
    expect(
      (await menu())
        .find((entry) => entry.textContent === 'Long Edges')
        ?.getAttribute('aria-disabled'),
    ).toBe('true');
  });
});

describe('Cherry-Pick, from the toolbar', () => {
  it('picks the commit selected, as IntelliJ’s, off with none selected', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toHaveLength(2);
    const button = document.querySelector(
      '.playground-log__toolbar [data-command="log.cherryPick"]',
    ) as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Cherry-Pick');
    expect(commands.isEnabled('log.cherryPick', { source: 'log' })).toBe(false);
    await userEvent.click(rows()[1] as HTMLElement);
    await expect.poll(() => button.disabled).toBe(false);
    await userEvent.click(button);
    await expect
      .poll(() => host.params('git.cherryPick'))
      .toEqual([{ path: '/r', hash: 'c1', protected: ['main', 'master'] }]);
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cherry-pick successful');
    // The Log read again after.
    await expect.poll(() => host.params('git.graph').length).toBeGreaterThan(1);
  });
});

describe('Go To Hash/Branch/Tag', () => {
  const selected = () =>
    document
      .querySelector('.playground-log__commits .cerebro-tree-row[aria-selected="true"]')
      ?.getAttribute('data-key');
  const suggestions = () =>
    [...document.querySelectorAll('.playground-git-branch__suggestion')].map((s) => s.textContent);
  const button = () =>
    document.querySelector('.playground-log__toolbar [data-command="log.goToRef"]') as HTMLElement;

  beforeEach(() => {
    git.tags = ['v1', 'v2'];
  });

  it('selects the commit a hash, branch or tag names, the branches and tags suggested', async () => {
    git.log = history(3);
    git.branches = [
      { ref: 'refs/heads/main', hash: 'c0', current: true },
      { ref: 'refs/heads/side', hash: 'c1', current: false },
    ];
    git.revisions = { side: 'c1', v2: 'c2' };
    expect(commands.isEnabled('log.goToRef', { source: 'log' })).toBe(false);
    mount();
    await expect.poll(subjects).toHaveLength(3);
    expect(button().getAttribute('aria-label')).toBe('Go To Hash/Branch/Tag');
    await userEvent.hover(button());
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Go To Hash/Branch/TagCtrl+F');
    await userEvent.click(button());
    const shown = await dialog();
    expect(shown.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Go To Hash/Branch/Tag',
    );
    expect(shown.querySelector('.cerebro-dialog-field__label')?.textContent.trim()).toBe(
      'Enter hash or branch/tag name:',
    );
    const ok = [...shown.querySelectorAll<HTMLButtonElement>('.cerebro-dialog__button')].find(
      (b) => b.textContent === 'OK',
    ) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    await answer('si');
    expect(suggestions()).toEqual(['side']);
    await answer('v');
    expect(suggestions()).toEqual(['v1', 'v2']);
    await answer(' v2 ');
    await press('OK');
    await expect.poll(selected).toBe('c2');
    expect(host.params('git.resolveRevision')).toEqual([{ path: '/r', revision: 'v2' }]);
    // From the keyboard, while the Log has the focus.
    expect(services.keymap?.shortcutsFor('log.goToRef')).toEqual(['Ctrl+F']);
    await userEvent.click(rows()[0] as HTMLElement);
    commands.execute('log.goToRef');
    await answer('side');
    await press('OK');
    await expect.poll(selected).toBe('c1');
  });

  it('says what it can’t find; does nothing when cancelled; does without the tags if unread', async () => {
    git.log = history(2);
    git.revisions = { far: 'gone' };
    mount();
    await expect.poll(subjects).toHaveLength(2);
    await userEvent.click(button());
    await answer('nope');
    await press('OK');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('nope not found');
    expect(notifications.all.get(0)?.type).toBe('warning');
    // A commit git knows, but not in the Log.
    await userEvent.click(button());
    await answer('far');
    await press('OK');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('far not found');
    await userEvent.click(button());
    await answer('c1');
    await press('Cancel');
    expect(host.params('git.resolveRevision')).toHaveLength(2);
    git.tags = new Error('no tags');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await userEvent.click(button());
    await answer('v');
    expect(suggestions()).toEqual([]);
    expect(logged).toHaveBeenCalledWith('Reading the tags failed', git.tags);
    await press('Cancel');
    logged.mockRestore();
  });

  it('is IntelliJ’s Cmd+F on macOS', () => {
    const keymap = new Keymap('mac');
    setupLog(
      { commands: new CommandRegistry(), menus: new MenuRegistry(), keymap },
      () => undefined,
    );
    expect(keymap.shortcutsFor('log.goToRef')).toEqual(['Meta+F']);
  });
});

describe('a commit’s menu', () => {
  it('opens on a commit, selecting it, and copies its full hash, as IntelliJ’s first item', async () => {
    git.log = history(2);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    (rows()[1] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    expect(rows()[1]?.getAttribute('aria-selected')).toBe('true');
    const items = () => [...document.querySelectorAll<HTMLElement>('.cerebro-menu-item')];
    // Cherry-Pick after it, as IntelliJ's.
    expect(items().map((item) => item.textContent)).toEqual([
      'Copy Revision Number',
      'Create Patch…',
      'Cherry-Pick',
      'Revert Commit',
      'Go to Child CommitLeft',
      'Go to Parent CommitRight',
    ]);
    await userEvent.click(items()[0] as HTMLElement);
    expect(write).toHaveBeenCalledWith('c1');
  });

  describe('with several selected, shows what they changed together, as IntelliJ’s', () => {
    /** Clicks a row with Ctrl or Shift held. */
    const clickWith = async (key: 'Control' | 'Shift', index: number) => {
      await userEvent.keyboard(`{${key}>}`);
      await userEvent.click(rows()[index] as HTMLElement);
      await userEvent.keyboard(`{/${key}}`);
    };
    const enabled = (id: string) => {
      fileRows()[0]?.focus();
      (document.querySelector('.playground-log__files [role="tree"]') as HTMLElement).focus();
      return commands.isEnabled(id);
    };

    it('from the oldest’s parent to the newest, when each follows the one before, over each’s details', async () => {
      git.log = history(4);
      git.changes['c3..c0'] = [{ path: 'a.ts', status: 'modified' }];
      git.changes['c1..c0'] = [{ path: 'one.ts', status: 'modified' }];
      mount();
      await expect.poll(subjects).toHaveLength(4);
      await userEvent.click(rows()[0] as HTMLElement);
      await expect.poll(files).toEqual(['one.ts']);
      await clickWith('Shift', 2);
      await expect.poll(files).toEqual(['a.ts']);
      expect(host.params('git.zippedRange')).toEqual([]);
      expect(details()).toEqual([
        'Change 0',
        'Why it changed.',
        expect.stringMatching(/^c0 Ada/),
        'Change 1',
        expect.stringMatching(/^c1 Ada/),
        'Change 2',
        expect.stringMatching(/^c2 Ada/),
      ]);
      await userEvent.dblClick(fileRows()[0] as HTMLElement);
      expect(opened.at(-1)).toEqual(diffTab('a.ts', { from: 'c3', to: 'c0' }));
      expect(enabled('log.files.showHistory')).toBe(true);
    });

    it('between the two sides the host makes, when they don’t; what needs one commit is off', async () => {
      git.log = history(3);
      git.changes['before^{tree}..after^{tree}'] = [{ path: 'a.ts', status: 'modified' }];
      host.answers['git.zippedRange'] = () => ({ from: 'before', to: 'after' });
      host.answers['git.applyChanges'] = () => null;
      mount();
      await expect.poll(subjects).toHaveLength(3);
      await userEvent.click(rows()[0] as HTMLElement);
      await clickWith('Control', 2);
      await expect.poll(files).toEqual(['a.ts']);
      expect(host.params('git.zippedRange')).toEqual([{ path: '/r', hashes: ['c2', 'c0'] }]);
      await userEvent.dblClick(fileRows()[0] as HTMLElement);
      expect(opened.at(-1)?.id).toBe('diff@before^{tree}..after^{tree}:a.ts');
      const on = ['showDiff', 'editSource', 'revert', 'createPatch', 'get'];
      const off = [
        'compareWithLocal',
        'compareBeforeWithLocal',
        'openRepositoryVersion',
        'showHistory',
      ];
      expect([...on, ...off].filter((id) => enabled(`log.files.${id}`))).toEqual(on);
      // The host takes a hash.
      commands.execute('log.files.revert');
      await expect
        .poll(() => host.params('git.applyChanges'))
        .toEqual([{ path: '/r', from: 'before', to: 'after', files: ['a.ts'], reverse: true }]);
    });

    it('says why, when the host can’t; and shows fifty commits’ details at most', async () => {
      git.log = history(54);
      host.answers['git.zippedRange'] = () => {
        throw new Error('bad object c2');
      };
      mount();
      await expect.poll(() => rows().length).toBeGreaterThan(3);
      await userEvent.click(rows()[0] as HTMLElement);
      await clickWith('Control', 2);
      await expect.poll(() => pane().textContent).toContain('bad object c2');
      const count = () => document.querySelectorAll('.playground-log__details-commit').length;
      expect(count()).toBe(2);
      await userEvent.keyboard('{Control>}a{/Control}');
      await expect.poll(count).toBe(50);
      expect(details().at(-1)).toBe('4 more commits');
      await clickWith('Control', 0);
      await clickWith('Control', 1);
      await clickWith('Control', 2);
      await expect.poll(() => details().at(-1)).toBe('1 more commit');
    });
  });

  it('with several selected, copies all their hashes, the oldest first; the actions for one are off', async () => {
    git.log = history(3);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await userEvent.click(rows()[0] as HTMLElement);
    await userEvent.keyboard('{Control>}');
    await userEvent.click(rows()[2] as HTMLElement);
    await userEvent.keyboard('{/Control}');
    // Opened on one of them: they stay selected.
    (rows()[2] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    expect(rows().map((row) => row.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'true',
    ]);
    const items = () => [...document.querySelectorAll<HTMLElement>('.cerebro-menu-item')];
    expect(
      items()
        .filter((item) => item.getAttribute('aria-disabled') === 'true')
        .map((item) => item.textContent),
      // The last one's: no parent.
    ).toEqual(['Go to Parent CommitRight']);
    expect(items().map((item) => item.textContent)).toContain('Revert Commits');
    await userEvent.click(items()[0] as HTMLElement);
    expect(write).toHaveBeenCalledWith('c2 c0');
  });

  it('creates a patch of several commits, their changes zipped, under their subjects, as IntelliJ’s', async () => {
    git.log = history(3);
    git.changes['c1..c0'] = [{ path: 'src/a.ts', status: 'modified' }];
    git.changes[`${EMPTY_TREE}..c2`] = [{ path: 'lib/b.ts', status: 'renamed', from: 'src/b.ts' }];
    host.answers['fs.exists'] = (params: { path: string }) =>
      ['/r', '/r/src'].includes(params.path);
    host.answers['git.createPatch'] = () => null;
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    await userEvent.click(rows()[0] as HTMLElement);
    await userEvent.keyboard('{Control>}');
    await userEvent.click(rows()[2] as HTMLElement);
    await userEvent.keyboard('{/Control}');
    (rows()[2] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    await userEvent.click(menuItem('Create Patch…'));
    const settings = await dialog();
    await expect
      .poll(() => (settings.querySelector('input[aria-label="To file"]') as HTMLInputElement).value)
      .toBe('/r/Change_0_Change_2.patch');
    // Their changes are in src and lib, of both: no folder in the repository holds them all.
    const base = settings.querySelector('input[aria-label="Base path"]') as HTMLInputElement;
    await userEvent.clear(base);
    await userEvent.type(base, '/r/src');
    await expect
      .poll(() => [...settings.querySelectorAll('[role="alert"]')].at(-1)?.textContent)
      .toBe("Base path doesn't contain all selected changes (use /r)");
    await userEvent.clear(base);
    await userEvent.type(base, '/r');
    await press('OK');
    await press('Close');
    expect(host.params('git.createPatch')).toEqual([
      {
        path: '/r',
        hashes: ['c2', 'c0'],
        base: '/r',
        reverse: false,
        message: 'Change 0\nChange 2',
        file: '/r/Change_0_Change_2.patch',
      },
    ]);
  });

  it('creates a patch of all the commit changed against its first parent, under its message, as IntelliJ’s', async () => {
    git.log = [
      { ...history(1)[0], parents: ['c1'], body: 'Why.' } as LogCommit,
      ...history(3).slice(1),
    ];
    git.changes['c1..c0'] = [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'lib/b.ts', status: 'renamed', from: 'src/b.ts' },
    ];
    host.answers['fs.exists'] = (params: { path: string }) =>
      ['/r', '/r/src'].includes(params.path);
    host.answers['git.createPatch'] = () => null;
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1', 'Change 2']);
    (rows()[0] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    await userEvent.click(menuItem('Create Patch…'));
    const settings = await dialog();
    expect(settings.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Patch File Settings',
    );
    await expect
      .poll(() => (settings.querySelector('input[aria-label="To file"]') as HTMLInputElement).value)
      .toBe('/r/Change_0__Why_.patch');
    // All its changes are under the repository: no folder in it holds them all.
    const base = settings.querySelector('input[aria-label="Base path"]') as HTMLInputElement;
    await userEvent.clear(base);
    await userEvent.type(base, '/r/src');
    await expect
      .poll(() => [...settings.querySelectorAll('[role="alert"]')].at(-1)?.textContent)
      .toBe("Base path doesn't contain all selected changes (use /r)");
    await userEvent.clear(base);
    await userEvent.type(base, '/r');
    await press('OK');
    await press('Close');
    expect(host.params('git.createPatch')).toEqual([
      {
        path: '/r',
        from: 'c1',
        to: 'c0',
        base: '/r',
        reverse: false,
        message: 'Change 0\n\nWhy.',
        file: '/r/Change_0__Why_.patch',
      },
    ]);
  });

  it('gives its commands the commit, its worktree and host, HEAD’s, and ways to read the Log again and select a commit', async () => {
    git.log = history(2, ['HEAD -> refs/heads/main']);
    mount();
    await expect.poll(subjects).toEqual(['Change 0', 'Change 1']);
    let given: LogCommitContext | undefined;
    services.commands.register<LogCommitContext>({
      id: 'test.logCommit',
      label: 'Test',
      run: (context) => {
        given = context;
      },
    });
    services.menus.contribute({ menu: 'log/commit', item: { command: 'test.logCommit' } });
    (rows()[1] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    );
    const item = [...document.querySelectorAll<HTMLElement>('.cerebro-menu-item')].find(
      (i) => i.textContent === 'Test',
    );
    await userEvent.click(item as HTMLElement);
    expect(given).toMatchObject({ commit: { hash: 'c1' }, worktree: '/r', host, head: 'c0' });
    await given?.refresh();
    expect(host.params('git.graph')).toHaveLength(2);
    expect(await given?.select('c0')).toBe(true);
    expect(await given?.select('gone')).toBe(false);
  });
});

describe('Go to Parent and Child Commit', () => {
  /** A merge `m` of `a` and `b`, both from `base`, as `--date-order` lists them. */
  const merged = (subject = 'Change b'): LogCommit[] => {
    const [m, a, b, base] = history(4);
    return [
      { ...(m as LogCommit), hash: 'm', parents: ['a', 'b'] },
      { ...(a as LogCommit), hash: 'a', parents: ['base'] },
      { ...(b as LogCommit), hash: 'b', parents: ['base'], subject },
      { ...(base as LogCommit), hash: 'base', parents: [] },
    ];
  };
  const selected = () =>
    document.querySelector('.playground-log__commits .cerebro-tree-row--selected')?.textContent;
  const items = () => [...document.querySelectorAll<HTMLElement>('.cerebro-menu-item')];
  const heading = () => document.querySelector('.cerebro-menu-heading')?.textContent;
  const when = (time: number) => {
    const date = new Date(time);
    return `on ${date.toLocaleDateString()} at ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  };

  it('go to the one there is with Right and Left while the commits have the keyboard, as IntelliJ’s', async () => {
    git.log = merged();
    mount();
    await expect.poll(subjects).toHaveLength(4);
    expect(services.keymap?.shortcutsFor('log.goToParent')).toEqual(['ArrowRight']);
    expect(services.keymap?.shortcutsFor('log.goToChild')).toEqual(['ArrowLeft']);
    await userEvent.click(rows()[1] as HTMLElement);
    commands.execute('log.goToParent');
    await expect.poll(selected).toContain('Change 3');
    await userEvent.click(rows()[2] as HTMLElement);
    commands.execute('log.goToChild');
    await expect.poll(selected).toContain('Change 0');
    expect(document.activeElement).toBe(tree());
    // Not with the keyboard elsewhere.
    tree().blur();
    expect(commands.isEnabled('log.goToChild')).toBe(false);
  });

  it('act on the commit right-clicked, or with the keys, the one selected', async () => {
    git.log = merged();
    mount();
    await expect.poll(subjects).toHaveLength(4);
    await userEvent.click(rows()[1] as HTMLElement);
    expect(commitAt(undefined)?.commit.subject).toBe('Change 1');
    const context = { commit: { hash: 'x' } };
    expect(commitAt(context)).toBe(context);
    tree().blur();
    expect(commitAt(undefined)).toBeUndefined();
  });

  it('choose among several in a numbered popup at the row, as IntelliJ’s', async () => {
    git.log = merged('A & B, a subject longer than forty characters');
    mount();
    await expect.poll(subjects).toHaveLength(4);
    await userEvent.click(rows()[0] as HTMLElement);
    commands.execute('log.goToParent');
    expect(heading()).toBe('Select Parent to Navigate');
    const time = (git.log[0] as LogCommit).time;
    expect(items().map((item) => item.textContent)).toEqual([
      `1. a "Change 1" by Ada ${when(time)}`,
      `2. b "A & B, a subject longer than forty ch..." by Ada ${when(time)}`,
    ]);
    // Its items only from it, not from Find Action.
    expect(commands.isEnabled('log.adjacent.0')).toBe(false);
    await userEvent.keyboard('2');
    await expect.poll(selected).toContain('A & B');
    await userEvent.click(rows()[3] as HTMLElement);
    commands.execute('log.goToChild');
    expect(heading()).toBe('Select Child to Navigate');
    await userEvent.keyboard('{Escape}');
    expect(selected()).toContain('Change 3');
  });

  it('sit last in a commit’s menu, off with none to go to', async () => {
    git.log = merged();
    mount();
    await expect.poll(subjects).toHaveLength(4);
    (rows()[3] as HTMLElement).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    const labels = items().map(
      (item) => item.querySelector('.cerebro-menu-item__label')?.textContent,
    );
    expect(labels.slice(-2)).toEqual(['Go to Child Commit', 'Go to Parent Commit']);
    expect(items().at(-1)?.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(items().at(-2) as HTMLElement);
    expect(heading()).toBe('Select Child to Navigate');
    await userEvent.keyboard('{Escape}');
  });

  it('load pages until the parent is there; do nothing if it never is', async () => {
    git.log = history(PAGE + 1);
    (git.log[1] as LogCommit).parents = ['gone'];
    mount();
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    const from = (i: number) => ({ commit: git.log[i] });
    commands.execute('log.goToParent', from(PAGE - 1));
    await expect.poll(selected).toContain(`Change ${String(PAGE)}`);
    expect(skips()).toEqual([0, PAGE]);
    // Not there once all are loaded: nothing.
    commands.execute('log.goToParent', from(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(selected()).toContain(`Change ${String(PAGE)}`);
    expect(skips()).toEqual([0, PAGE]);
  });

  it('list a parent not loaded yet last, by its hash, and load it once chosen', async () => {
    git.log = history(PAGE + 1);
    (git.log[0] as LogCommit).parents = ['c1', `c${String(PAGE)}`];
    mount();
    await expect.poll(() => rows().length).toBeGreaterThan(0);
    // From a commit not drawn: the popup at the window's corner.
    commands.execute('log.goToParent', { commit: git.log[0] });
    expect(items().map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^1\. c1 "Change 1"/),
      `2. c${String(PAGE)}`,
    ]);
    await userEvent.keyboard('2');
    await expect.poll(selected).toContain(`Change ${String(PAGE)}`);
  });
});

describe('matchRanges', () => {
  it('finds the text in any case unless Match Case, or the expression’s matches', () => {
    const plain = { text: 'a.b', regex: false, matchCase: false };
    expect(matchRanges('A.B axb a.b', plain)).toEqual([
      [0, 3],
      [8, 11],
    ]);
    expect(matchRanges('A.B a.b', { ...plain, matchCase: true })).toEqual([[4, 7]]);
    expect(matchRanges('A.B axb', { ...plain, regex: true })).toEqual([
      [0, 3],
      [4, 7],
    ]);
    // Empty matches mark nothing; an expression JavaScript can't read, nothing.
    expect(matchRanges('abc', { text: 'x*', regex: true, matchCase: false })).toEqual([]);
    expect(matchRanges('a(b', { text: '(', regex: true, matchCase: false })).toEqual([]);
  });
});

describe('the text filter’s history', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps five, the latest first, trimmed, the same in another case moved first', () => {
    expect(logTextHistory.texts()).toEqual([]);
    logTextHistory.remember('  ');
    expect(logTextHistory.texts()).toEqual([]);
    for (const text of ['a', ' b ', 'c', 'd', 'e', 'f']) logTextHistory.remember(text);
    expect(logTextHistory.texts()).toEqual(['f', 'e', 'd', 'c', 'b']);
    logTextHistory.remember('C');
    expect(logTextHistory.texts()).toEqual(['C', 'f', 'e', 'd', 'b']);
    // First already, in any case: left as it was.
    logTextHistory.remember('c');
    expect(logTextHistory.texts()).toEqual(['C', 'f', 'e', 'd', 'b']);
  });

  it('reads none from what isn’t a list of texts, and goes on when it can’t be kept', () => {
    localStorage.setItem('cerebro.log.textHistory', 'not JSON');
    expect(logTextHistory.texts()).toEqual([]);
    localStorage.setItem('cerebro.log.textHistory', '{"a":1}');
    expect(logTextHistory.texts()).toEqual([]);
    localStorage.setItem('cerebro.log.textHistory', '["a",1]');
    expect(logTextHistory.texts()).toEqual(['a']);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    logTextHistory.remember('b');
    setItem.mockRestore();
    expect(logTextHistory.texts()).toEqual(['a']);
  });
});

describe('the text filter', () => {
  const field = () => document.querySelector('.playground-log__search-field') as HTMLInputElement;
  const filters = () =>
    host.params('git.graph').map((p) => (p as { filter?: { text?: unknown } }).filter?.text);
  const option = (label: string) =>
    document.querySelector(`.playground-log__search [aria-label="${label}"]`) as HTMLElement;

  it('shows the commits its text matches once Enter applies it, with Regex and Match Case', async () => {
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    expect(field().placeholder).toBe('Text or hash');
    expect(field().getAttribute('aria-label')).toBe('r log text or hash filter');
    await userEvent.click(field());
    await userEvent.keyboard('fix');
    // Not as it's typed, as IntelliJ's.
    expect(filters()).toEqual([undefined]);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    expect(filters()).toEqual([undefined, { text: 'fix', regex: false, matchCase: false }]);
    // An option applies the text again with it.
    await userEvent.click(option('Regex'));
    expect(option('Regex').getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(option('Match Case'));
    await expect
      .poll(() => filters().at(-1))
      .toEqual({ text: 'fix', regex: true, matchCase: true });
    expect(document.activeElement).toBe(field());
    // Emptied, it's off.
    await userEvent.clear(field());
    await userEvent.keyboard('{Enter}');
    await expect.poll(subjects).toHaveLength(3);
    expect(filters().at(-1)).toBeUndefined();
    // Then an option alone reads nothing again.
    const asked = filters().length;
    await userEvent.click(option('Regex'));
    expect(filters()).toHaveLength(asked);
  });

  it('marks its matches in the commits’ subjects, as IntelliJ’s Log does', async () => {
    git.log = history(3);
    git.byText.fix = [
      { ...(history(1, [], 'f')[0] as LogCommit), subject: 'Fix the FIX, a prefix' },
    ];
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const marked = () =>
      [...document.querySelectorAll('.playground-log__message .playground-log__match')].map(
        (match) => match.textContent,
      );
    expect(marked()).toEqual([]);
    await userEvent.click(field());
    await userEvent.keyboard('fix{Enter}');
    await expect.poll(marked).toEqual(['Fix', 'FIX', 'fix']);
    expect(document.querySelector('.playground-log__message')?.textContent).toBe(
      'Fix the FIX, a prefix',
    );
    // Match Case: only the text as typed.
    await userEvent.click(option('Match Case'));
    await expect.poll(marked).toEqual(['fix']);
  });

  it('remembers what Enter applied, shown on Alt+Down or the magnifier, Alt+Up going round', async () => {
    localStorage.clear();
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    git.byText.docs = history(1, [], 'd');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const magnifier = document.querySelector('.playground-log__search-history') as HTMLElement;
    const popup = () => document.querySelector('.cerebro-popup');
    const items = () =>
      [...document.querySelectorAll('.cerebro-popup-item__label')].map(
        (label) => label.textContent,
      );
    // No history yet: the magnifier shows nothing.
    await userEvent.click(magnifier);
    expect(popup()).toBeNull();
    await userEvent.click(field());
    // Nor Alt+Down or Alt+Up.
    await userEvent.keyboard('{Alt>}{ArrowDown}{ArrowUp}{/Alt}');
    expect(popup()).toBeNull();
    expect(field().value).toBe('');
    await userEvent.keyboard('fix{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    await userEvent.clear(field());
    await userEvent.keyboard('docs{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('d0');
    // Leaving the field applies, but isn't remembered, as IntelliJ's.
    await userEvent.clear(field());
    await userEvent.keyboard('other');
    await userEvent.click(rows()[0] as HTMLElement);
    expect(logTextHistory.texts()).toEqual(['docs', 'fix']);
    await userEvent.click(field());
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(popup()?.querySelector('[role="listbox"]')).not.toBeNull();
    expect(popup()?.getAttribute('aria-label')).toBe('Search History');
    // Opening it remembers the text in the field, as IntelliJ's.
    expect(items()).toEqual(['other', 'docs', 'fix']);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(popup()).toBeNull();
    // Put in the field, to apply with Enter.
    expect(field().value).toBe('fix');
    expect(rows()[0]?.getAttribute('data-key')).not.toBe('f0');
    expect(logTextHistory.texts()).toEqual(['fix', 'other', 'docs']);
    await userEvent.click(magnifier);
    expect(items()).toEqual(['fix', 'other', 'docs']);
    await userEvent.keyboard('{Escape}');
    // Alt+Up: from the last, round.
    await userEvent.click(field());
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(field().value).toBe('docs');
    await userEvent.keyboard('{Alt>}{ArrowUp}{ArrowUp}{ArrowUp}{/Alt}');
    expect(field().value).toBe('docs');
    // Text not in it is added first.
    await userEvent.clear(field());
    await userEvent.keyboard('new{Alt>}{ArrowUp}{/Alt}');
    expect(logTextHistory.texts()).toEqual(['new', 'fix', 'other', 'docs']);
    expect(field().value).toBe('fix');
  });

  it('applies as it loses the focus, if changed; its button clears it', async () => {
    git.log = history(3);
    git.byText.fix = history(1, [], 'f');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    await userEvent.click(field());
    await userEvent.keyboard('fix');
    await userEvent.click(rows()[0] as HTMLElement);
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('f0');
    // The same text, or blank for none: nothing to apply.
    const asked = filters().length;
    await userEvent.click(field());
    await userEvent.click(rows()[0] as HTMLElement);
    expect(filters()).toHaveLength(asked);
    const clear = document.querySelector('.playground-log__search-clear') as HTMLElement;
    await userEvent.click(clear);
    await expect.poll(subjects).toHaveLength(3);
    expect(field().value).toBe('');
    expect(document.querySelector('.playground-log__search-clear')).toBeNull();
    await userEvent.click(field());
    await userEvent.keyboard('  ');
    await userEvent.click(rows()[0] as HTMLElement);
    expect(filters()).toHaveLength(asked + 1);
  });

  it('is focused with Ctrl+L while the Log has the keyboard, and gives it back to the list', async () => {
    git.log = history(1);
    mount();
    await expect.poll(subjects).toHaveLength(1);
    expect(services.keymap?.shortcutsFor('log.focusTextFilter')).toEqual(['Ctrl+L']);
    await userEvent.hover(field());
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Filter by Commit Message or HashesCtrl+L');
    (document.activeElement as HTMLElement | null)?.blur();
    expect(commands.isEnabled('log.focusTextFilter')).toBe(false);
    await userEvent.click(rows()[0] as HTMLElement);
    commands.execute('log.focusTextFilter');
    expect(document.activeElement).toBe(field());
    commands.execute('log.focusTextFilter');
    expect(document.activeElement).toBe(tree());
  });

  it('is focused with Cmd+L on macOS, as IntelliJ’s keymaps take Ctrl there', () => {
    const keymap = new Keymap('mac');
    setupLog(
      { commands: new CommandRegistry(), menus: new MenuRegistry(), keymap },
      () => undefined,
    );
    expect(keymap.shortcutsFor('log.focusTextFilter')).toEqual(['Meta+L']);
  });
});

describe('the User, Date and Paths filters', () => {
  const dropdown = (label: string) =>
    document.querySelector(
      `.playground-log__toolbar .cerebro-toolbar-dropdown[aria-label^="${label}"]`,
    ) as HTMLElement;
  const text = (label: string) =>
    dropdown(label).querySelector('.cerebro-toolbar-dropdown__text')?.textContent;
  const clear = (label: string) =>
    document.querySelector<HTMLElement>(`[aria-label="Clear ${label}"]`);
  const items = () =>
    [...document.querySelectorAll('.cerebro-popup-item__label')].map((label) => label.textContent);
  const asked = () =>
    host.params('git.graph').at(-1) as {
      filter?: { authors?: string[]; after?: number; before?: number; paths?: string[] };
    };

  beforeEach(() => {
    localStorage.clear();
    git.authors = {
      authors: [
        { name: 'ada lovelace', email: 'ada@x' },
        { name: 'Ada Lovelace', email: 'ada@work' },
        { name: '', email: 'bob@x' },
      ],
      me: { name: 'Bob', email: 'bob@x' },
    };
  });

  it('User: chosen from the authors, "me", or names typed; remembered; cleared with its X', async () => {
    git.log = history(3);
    git.byAuthors['ada lovelace <ada@x>, Ada Lovelace <ada@work>'] = history(1, [], 'a');
    git.byAuthors['bob@x'] = history(1, [], 'b');
    git.byAuthors['bob@x, ada lovelace <ada@x>, Ada Lovelace <ada@work>'] = history(2, [], 'm');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    expect(text('User')).toBe('User');
    expect(clear('User')).toBeNull();
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me']);
    // Typing searches "me" and each author, by short name, first and last capitalized.
    await userEvent.keyboard('o');
    await expect.poll(items).toEqual(['bob', 'Ada Lovelace']);
    await userEvent.keyboard('{Backspace}a');
    await expect.poll(items).toEqual(['Ada Lovelace']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('a0');
    // Every author by that name, exactly.
    expect(asked().filter?.authors).toEqual(['ada lovelace <ada@x>', 'Ada Lovelace <ada@work>']);
    expect(text('User')).toBe('User: Ada Lovelace');
    // "me", and the last choice under Recent.
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me', 'Ada Lovelace']);
    expect(
      [...document.querySelectorAll('.cerebro-popup__group')].map((g) => g.textContent),
    ).toEqual(['Recent']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('b0');
    expect(text('User')).toBe('User: me');
    // Names typed, between bars.
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me', 'me', 'Ada Lovelace']);
    await userEvent.keyboard('{Enter}');
    const field = await vi.waitUntil(() =>
      document.querySelector<HTMLTextAreaElement>('.playground-values__field'),
    );
    expect(field.value).toBe('me');
    await vi.waitUntil(() => document.activeElement === field);
    // Enter starts a line; Ctrl+Enter takes them.
    await userEvent.keyboard('{End}{Enter}ada lovelace{Control>}{Enter}{/Control}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('m0');
    expect(text('User')).toBe('User: me|ada lovelace');
    // Cleared with its X, or Delete on it.
    await userEvent.click(clear('User') as HTMLElement);
    await expect.poll(subjects).toHaveLength(3);
    expect(asked().filter).toBeUndefined();
    expect(text('User')).toBe('User');
  });

  it('User: none for a name no author has, and none for "me" when git has no user', async () => {
    git.log = history(3);
    git.authors = { authors: [{ name: 'Ada', email: 'ada@x' }], me: undefined };
    mount();
    await expect.poll(subjects).toHaveLength(3);
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…']);
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() => document.activeElement?.matches('.playground-values__field'));
    await userEvent.keyboard('me|nobody{Control>}{Enter}{/Control}');
    await expect.poll(() => asked().filter?.authors).toEqual([]);
    // Cancelled, it stays.
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me|nobody']);
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() => document.activeElement?.matches('.playground-values__field'));
    await userEvent.keyboard('{Escape}');
    expect(text('User')).toBe('User: me|nobody');
    // Emptied, the filter goes.
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me|nobody']);
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() => document.activeElement?.matches('.playground-values__field'));
    await userEvent.keyboard('{Control>}a{/Control}{Backspace}{Control>}{Enter}{/Control}');
    await expect.poll(() => text('User')).toBe('User');
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me|nobody']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('User')).toBe('User: me|nobody');
    dropdown('User').focus();
    await userEvent.keyboard('{Delete}');
    await expect.poll(() => text('User')).toBe('User');
  });

  it('Date: the last 24 hours, the last 7 days, or a period; cleared with its X', async () => {
    git.log = history(3);
    mount();
    await expect.poll(subjects).toHaveLength(3);
    expect(text('Date')).toBe('Date');
    const day = (time: number) =>
      new Date(time).toLocaleDateString(undefined, { dateStyle: 'short' });
    await userEvent.click(dropdown('Date'));
    await expect.poll(items).toEqual(['Select…', 'Last 24 hours', 'Last 7 days']);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    await expect.poll(() => asked().filter?.after).toBeDefined();
    const week = Date.now() - 7 * 24 * 3_600_000;
    expect(Math.abs((asked().filter?.after as number) - week)).toBeLessThan(2 * 3_600_000);
    expect(text('Date')).toBe(`Date: Since ${day(week)}`);
    await userEvent.click(dropdown('Date'));
    await expect.poll(items).toHaveLength(3);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('Date')).toBe(`Date: Since ${day(Date.now() - 24 * 3_600_000)}`);
    // A period: After and Before, each on when checked; the dialog starts with the filter's.
    await userEvent.click(dropdown('Date'));
    await expect.poll(items).toHaveLength(3);
    await userEvent.keyboard('{Enter}');
    const sides = await vi.waitUntil(() => {
      const found = document.querySelectorAll<HTMLInputElement>('.playground-period input');
      return found.length === 4 ? [...found] : undefined;
    });
    const [afterOn, after, beforeOn, before] = sides as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    expect(afterOn.checked).toBe(true);
    expect(before.disabled).toBe(true);
    await userEvent.click(beforeOn);
    expect(before.disabled).toBe(false);
    await userEvent.fill(after, '2026-01-02');
    await userEvent.fill(before, '2026-01-05');
    await userEvent.click(
      document.querySelector('.cerebro-dialog__button--primary') as HTMLElement,
    );
    await expect
      .poll(() => asked().filter)
      .toEqual({
        after: new Date(2026, 0, 2).getTime(),
        before: new Date(2026, 0, 5).getTime(),
      });
    expect(text('Date')).toBe(
      `Date: ${day(new Date(2026, 0, 2).getTime())}-${day(new Date(2026, 0, 5).getTime())}`,
    );
    // Before alone; then neither, which leaves it as it was.
    for (const off of [true, false]) {
      await userEvent.click(dropdown('Date'));
      await expect.poll(items).toHaveLength(3);
      await userEvent.keyboard('{Enter}');
      const checks = await vi.waitUntil(() => {
        const found = document.querySelectorAll<HTMLInputElement>(
          '.playground-period input[type="checkbox"]',
        );
        return found.length === 2 ? [...found] : undefined;
      });
      if (checks[0]?.checked) await userEvent.click(checks[0]);
      if (!off) await userEvent.click(checks[1] as HTMLElement);
      await userEvent.click(
        document.querySelector('.cerebro-dialog__button--primary') as HTMLElement,
      );
      if (off) {
        await expect
          .poll(() => text('Date'))
          .toBe(`Date: Until ${day(new Date(2026, 0, 5).getTime())}`);
      }
    }
    expect(text('Date')).toBe(`Date: Until ${day(new Date(2026, 0, 5).getTime())}`);
    // Closed without a choice: as it was.
    await userEvent.click(dropdown('Date'));
    await expect.poll(items).toHaveLength(3);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(clear('Date') as HTMLElement);
    await expect.poll(() => text('Date')).toBe('Date');
    expect(asked().filter).toBeUndefined();
  });

  it('Paths: typed, a line each, or checked in the tree; remembered; cleared with its X', async () => {
    git.log = history(3);
    git.byPaths['a.txt, src/'] = history(1, [], 'p');
    git.byPaths['src/main.ts'] = history(1, [], 'q');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    expect(text('Paths')).toBe('Paths');
    await userEvent.click(dropdown('Paths'));
    await expect.poll(items).toEqual(['Select…', 'Select in Tree…']);
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() => document.activeElement?.matches('.playground-values__field'));
    // Given in full, from the repository's top.
    await userEvent.keyboard('src/{Enter}/r/a.txt{Control>}{Enter}{/Control}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('p0');
    expect(asked().filter?.paths).toEqual(['src/', 'a.txt']);
    expect(text('Paths')).toBe('Paths: a.txt + 1');
    // In the tree: the repository's files and folders, the ignored left out.
    await userEvent.click(dropdown('Paths'));
    await expect.poll(items).toEqual(['Select…', 'Select in Tree…', 'a.txt + 1']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    const box = (name: string) =>
      document.querySelector<HTMLInputElement>(`.playground-paths input[aria-label="${name}"]`);
    await vi.waitUntil(() => box('src'));
    expect(
      [...document.querySelectorAll('.playground-paths .cerebro-tree-row')].map(
        (r) => r.textContent,
      ),
    ).toEqual(['src', 'a.txt']);
    expect(box('src')?.checked).toBe(true);
    await userEvent.click(box('src') as HTMLElement);
    await userEvent.click(box('a.txt') as HTMLElement);
    expect(
      document.querySelector<HTMLButtonElement>('.cerebro-dialog__button--primary')?.disabled,
    ).toBe(true);
    await userEvent.dblClick(
      document.querySelector('.playground-paths .cerebro-tree-row') as HTMLElement,
    );
    await vi.waitUntil(() => box('main.ts'));
    await userEvent.click(box('main.ts') as HTMLElement);
    await userEvent.click(
      document.querySelector('.cerebro-dialog__button--primary') as HTMLElement,
    );
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('q0');
    expect(asked().filter?.paths).toEqual(['src/main.ts']);
    expect(text('Paths')).toBe('Paths: src/main.ts');
    expect(host.params('fs.list')).toEqual([{ path: '/r' }, { path: '/r/src' }]);
    // Its tooltip lists the paths, as IntelliJ's.
    const tip = () => document.querySelector('.cerebro-tooltip')?.textContent;
    await userEvent.hover(dropdown('Paths'));
    await expect.poll(tip).toBe('Paths:\nsrc/main.ts');
    await userEvent.unhover(dropdown('Paths'));
    // A recent choice, then cleared with its X.
    await userEvent.click(dropdown('Paths'));
    await expect.poll(items).toEqual(['Select…', 'Select in Tree…', 'src/main.ts', 'a.txt + 1']);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    await expect.poll(() => text('Paths')).toBe('Paths: a.txt + 1');
    await userEvent.click(clear('Paths') as HTMLElement);
    await expect.poll(() => text('Paths')).toBe('Paths');
    expect(asked().filter).toBeUndefined();
  });

  it('Branch: cleared with its X', async () => {
    git.log = history(3);
    git.byBranch['refs/heads/main'] = history(1, [], 'm');
    git.branches = [branch('refs/heads/main', true)];
    mount();
    await expect.poll(subjects).toHaveLength(3);
    await userEvent.dblClick(
      await vi.waitUntil(() =>
        [
          ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
        ].find((row) => row.textContent.trim() === 'main'),
      ),
    );
    await expect.poll(() => text('Branch')).toBe('Branch: main');
    await userEvent.click(clear('Branch') as HTMLElement);
    await expect.poll(subjects).toHaveLength(3);
    expect(text('Branch')).toBe('Branch');
  });

  it('say in their popups that Delete clears the filter, and Delete does, closing the popup', async () => {
    git.log = history(3);
    git.byBranch['refs/heads/main'] = history(1, [], 'm');
    git.byAuthors['bob@x'] = history(1, [], 'b');
    git.branches = [branch('refs/heads/main', true)];
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const ad = () => document.querySelector('.cerebro-popup__ad')?.textContent;
    const deleted = async (label: string) => {
      await userEvent.click(dropdown(label));
      await expect.poll(ad).toBe('Press Delete to clear the filter');
      await userEvent.keyboard('{Delete}');
      expect(document.querySelector('.cerebro-popup')).toBeNull();
      await expect.poll(() => text(label)).toBe(label);
    };
    // On: Delete clears it.
    await userEvent.dblClick(
      await vi.waitUntil(() =>
        [
          ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
        ].find((row) => row.textContent.trim() === 'main'),
      ),
    );
    await expect.poll(() => text('Branch')).toBe('Branch: main');
    await deleted('Branch');
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('User')).toBe('User: me');
    await deleted('User');
    await userEvent.click(dropdown('Date'));
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('Date')).not.toBe('Date');
    await deleted('Date');
    // Off, as IntelliJ's: it stays off, and the popup closes.
    await deleted('Paths');
    await expect.poll(subjects).toHaveLength(3);
    expect(asked().filter).toBeUndefined();
  });

  it('have tooltips while on, as IntelliJ’s: Branch’s and User’s values, none for Date', async () => {
    git.log = history(3);
    git.byBranch['refs/heads/main'] = history(1, [], 'm');
    git.byAuthors['bob@x'] = history(1, [], 'b');
    git.branches = [branch('refs/heads/main', true)];
    mount();
    await expect.poll(subjects).toHaveLength(3);
    const tip = async (label: string) => {
      // Off it first: after a click the pointer is over it already, and hovering wouldn't enter it.
      await userEvent.unhover(dropdown(label));
      await userEvent.hover(dropdown(label));
      // The pause before a tooltip shows, and a little more.
      await new Promise((resolve) => setTimeout(resolve, SHOW_DELAY + 100));
      const text = document.querySelector('.cerebro-tooltip')?.textContent;
      await userEvent.unhover(dropdown(label));
      return text;
    };
    // Off: none.
    for (const label of ['Branch', 'User', 'Date', 'Paths'])
      expect(await tip(label)).toBeUndefined();
    await userEvent.dblClick(
      await vi.waitUntil(() =>
        [
          ...document.querySelectorAll<HTMLElement>('.playground-log__branches .cerebro-tree-row'),
        ].find((row) => row.textContent.trim() === 'main'),
      ),
    );
    await expect.poll(() => text('Branch')).toBe('Branch: main');
    expect(await tip('Branch')).toBe('main');
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('User')).toBe('User: me');
    expect(await tip('User')).toBe('me');
    await userEvent.click(dropdown('Date'));
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => text('Date')).not.toBe('Date');
    expect(await tip('Date')).toBeUndefined();
    // Its X: Clear, and the key that clears it too.
    await userEvent.hover(clear('Date') as HTMLElement);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('ClearDelete');
  });

  it('read the authors again after the Log is', async () => {
    git.log = history(3);
    git.byAuthors['bob@x'] = history(1, [], 'b');
    mount();
    await expect.poll(subjects).toHaveLength(3);
    await userEvent.click(dropdown('User'));
    await expect.poll(items).toEqual(['Select…', 'me']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => rows()[0]?.getAttribute('data-key')).toBe('b0');
    const read = host.params('git.authors').length;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => host.params('git.authors').length).toBe(read + 1);
  });
});
