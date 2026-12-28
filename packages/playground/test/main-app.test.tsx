import { Environments, type Tab } from '@cerebro-ide/layout';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { diffSource, type EditorDocument } from '@cerebro-ide/ui-editor';
import { SHOW_DELAY } from '@cerebro-ide/ui-tooltip';
import { fileProblems } from '../src/problems.js';
import { keepEncoding } from '../src/chosen-encodings.js';
import { bookmarkAt, bookmarkMarks, bookmarksOf, toggleBookmark } from '../src/bookmarks.js';
import { allDiffsTab, blankDiffTab, diffTab, revisionTab } from '../src/tab-ids.js';
import { compareTab } from '../src/compare-branches.js';
import { comparisonOf } from '../src/compare-files.js';
import { icon } from '../src/icons.js';
import { agentSessions } from '../src/agents.js';
import { sessionTab } from '../src/sessions.js';
import { awaitCoverage } from '../src/test-coverage.js';
import { awaitReport } from '../src/test-results.js';
import { shellsFor } from '../src/terminals.js';
import { documentFor, documentRead } from '../src/documents.js';
import { workspace } from '../src/environments.js';
import { readState } from '../src/repository-state.js';
import { addReviewNote, notesOf, removeNotes, type ReviewNote } from '../src/review-notes.js';
import { carets, changePlaces, history, recentTabs, reveals } from '../src/navigation.js';
import { notifications } from '../src/notifications.js';
import { RECENT_LANGUAGES } from '../src/scratches.js';
import { loadProjects } from '../src/projects.js';
import { globalSettings } from '../src/settings.js';
import { EMPTY_TREE } from '../src/git-refs.js';
import {
  added,
  answers,
  calls,
  fileReads,
  host,
  installBridge,
  jumped,
  notify,
  othersAtWork,
  sessionAsked,
  shownAgain,
  tabbed,
  annotationDoes,
  askedDocument,
  told,
} from './app-bridge.js';
import {
  answer,
  closeAll,
  dialog,
  dialogText,
  menuItem,
  menuItems,
  doubleShift,
  popupItems,
  press,
  fileIcons,
} from './fakes.js';

// The page, as the desktop app shows it: a window with a project, its host answering through the
// app's bridge. It's made once, as it's imported: each test goes on from where the last left it.

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  installBridge('linux');
  // The layout the window was left with: the main worktree, a file open.
  const saved = new Environments();
  saved.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  saved.active?.editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
  localStorage.setItem('cerebro.layout:/r', JSON.stringify({ environments: saved.state() }));
  await loadProjects();
  const app = document.createElement('div');
  app.id = 'app';
  document.body.append(app);
  await import('../src/main.js');
});

afterEach(async () => {
  await closeAll();
  answers.clear();
  vi.restoreAllMocks();
});

const q = (selector: string) => document.querySelector(selector) as HTMLElement;
/** The status bar's texts, of the items shown. */
const status = () =>
  [
    ...document.querySelectorAll('.cerebro-statusbar__item:not([hidden]) .cerebro-statusbar__text'),
  ].map((t) => t.textContent);
const stripe = (id: string) => q(`.cerebro-stripe-button[data-id="${id}"]`);
const tooltipText = () => document.querySelector('.cerebro-tooltip')?.textContent;
const env = () => workspace.active as NonNullable<typeof workspace.active>;
const editorRoot = () =>
  document.querySelector(
    '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-code',
  )?.shadowRoot;
const code = () => editorRoot()?.querySelector<HTMLElement>('.cm-content');
/** Closes every tab: a file opened by a test before is made again, as it would be by a new start. */
const closeTabs = () => {
  for (const group of env().editor.groups) {
    for (const tab of group.tabs) env().editor.close(group.id, tab.id);
  }
};
/** What matches on the board that shows: each environment has its own of a tab kept open. */
const onBoard = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(`.playground-board ${selector}`)].find((e) =>
    e.checkVisibility({ visibilityProperty: true }),
  ) as HTMLElement;
const row = (key: string) => {
  const rows = [...document.querySelectorAll('.cerebro-tree-row')];
  const keyed = (is: (rowKey: string) => boolean) =>
    rows.find((r) => is(r.getAttribute('data-key') ?? ''));
  // Its own key first: `c` is also how one session's random id in 16 ends.
  return (keyed((k) => k === key) ?? keyed((k) => k.endsWith(key))) as HTMLElement;
};

describe('the page in the app', () => {
  it('opens the window’s project as it was left, named after it, in the app’s look', async () => {
    expect(document.documentElement.classList).toContain('cerebro-app');
    expect(document.documentElement.classList).toContain('cerebro-platform-linux');
    expect(document.title).toBe('r');
    expect(env().id).toBe('/r');
    expect(env().editor.activeGroup.active).toBe('/r/src/a.ts');
    await expect.poll(() => code()?.textContent).toContain('// /r/src/a.ts');
    expect(calls).toContainEqual(['scale', expect.any(String)]);
    expect(status()[0]).toBe('r · main');
  });

  it('shows the index’s progress in the status bar, from the host', async () => {
    notify('/r', 'index.progress', { worktree: '/r', done: 1, total: 4 });
    await expect.poll(() => status()[2]).toBe('Indexing… 1 / 4');
    const item = document.querySelectorAll('.cerebro-statusbar__item')[2] as HTMLElement;
    await userEvent.hover(item);
    await expect.poll(tooltipText).toBe('The worktree’s sources, indexed for navigation by name');
    await userEvent.unhover(item);
    notify('/r', 'index.progress', { worktree: '/r', done: 4, total: 4 });
    await expect.poll(() => status()[2]).toBe('Indexed');
  });
});

describe('a comparison’s tab', () => {
  it('opens from the branches popup, comparing in the worktree, its icon Diff’s', async () => {
    answers.set('git.branches', [
      { ref: 'refs/heads/main', current: true },
      { ref: 'refs/heads/feature', current: false },
    ]);
    answers.set('git.tags', []);
    await doubleShift();
    await userEvent.keyboard('Branches');
    await expect.poll(popupItems).toContain('Branches…');
    await userEvent.keyboard('{Enter}');
    await expect.poll(popupItems).toContain('feature');
    await userEvent.click(
      [...document.querySelectorAll('.cerebro-popup-item')].find((item) =>
        item.textContent.includes('feature'),
      ) as Element,
    );
    await userEvent.click(menuItem("Compare with 'main'"));
    await expect
      .poll(() => document.querySelector('.playground-compare__explanation')?.textContent)
      .toBe("Commits that exist in feature but don't exist in main");
    expect(env().editor.activeGroup.active).toBe(compareTab('main', 'feature').id);
    expect(host('/r').params('git.graph')).toContainEqual(
      expect.objectContaining({ worktree: '/r', branches: ['main..feature'] }),
    );
    expect(
      document.querySelector('.cerebro-editor-tab--active .cerebro-editor-tab__icon path')
        ?.outerHTML,
    ).toBe((icon('diff') as Element).querySelector('path')?.outerHTML);
    // It shows no file: none in the status bar, nor in Recent Files.
    expect(status().join(' ')).not.toContain('compare:');
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    expect(document.querySelector('.cerebro-popup')?.textContent).not.toContain('Compare');
    await userEvent.keyboard('{Escape}');
    env().editor.close(env().editor.activeGroup.id, compareTab('main', 'feature').id);
  });
});

describe('Show Diff with Working Tree', () => {
  it('shows the files that differ in a Changes tool window on the left, there from then on', async () => {
    answers.set('git.branches', [
      { ref: 'refs/heads/main', current: true },
      { ref: 'refs/heads/feature', current: false },
    ]);
    answers.set('git.tags', []);
    answers.set('git.changes', [{ path: 'src/a.ts', status: 'modified' }]);
    const showDiff = async (branch: string) => {
      await doubleShift();
      await userEvent.keyboard('Branches');
      await expect.poll(popupItems).toContain('Branches…');
      await userEvent.keyboard('{Enter}');
      await expect.poll(popupItems).toContain(branch);
      await userEvent.click(
        [...document.querySelectorAll('.cerebro-popup-item')].find(
          (item) => item.querySelector('.cerebro-popup-item__label')?.textContent === branch,
        ) as Element,
      );
      await userEvent.click(menuItem('Show Diff with Working Tree'));
    };
    const window = '.cerebro-tool-window[data-id="vcsChanges"]';
    const words = () =>
      document.querySelector(`${window} .playground-compare__explanation`)?.textContent;
    expect(q('.cerebro-stripe-button[data-id="vcsChanges"]')).toBeNull();
    await showDiff('feature');
    await expect
      .poll(words)
      .toBe('Difference between current working tree on main and files in feature: Swap Branches');
    // Under its folder, as IntelliJ's changes trees group them.
    await expect
      .poll(() =>
        [...document.querySelectorAll(`${window} .cerebro-tree-row`)].map((r) => r.textContent),
      )
      .toContain('a.ts');
    // Again: in the same window, in place of the one before.
    await showDiff('main');
    await expect
      .poll(words)
      .toBe('Difference between current working tree on main and files in main: Swap Branches');
    expect(document.querySelectorAll('.cerebro-stripe-button[data-id="vcsChanges"]')).toHaveLength(
      1,
    );
    answers.delete('git.changes');
  });
});

describe('Search Everywhere', () => {
  it('has the ignored files too on a second double Shift, and opens one', async () => {
    answers.set('files.others', ['node_modules/dep/quux.js']);
    await doubleShift();
    await userEvent.keyboard('quux');
    await doubleShift();
    await expect.poll(popupItems).toContain('quux.js');
    expect(host('/r').params('files.others')).toEqual([{ path: '/r' }]);
    await userEvent.keyboard('{Enter}');
    const opened = '/r/node_modules/dep/quux.js';
    await expect.poll(() => env().editor.activeGroup.activeTab?.id).toBe(opened);
    env().editor.close(env().editor.activeGroupId, opened);
    // With Shift+Enter, in the split at the right.
    env().editor.open({ id: '/r/left.ts', title: 'left.ts' });
    const left = env().editor.activeGroupId;
    await doubleShift();
    await userEvent.keyboard('quux');
    await doubleShift();
    await expect.poll(popupItems).toContain('quux.js');
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(() => env().editor.activeGroup.activeTab?.id).toBe(opened);
    expect(env().editor.activeGroupId).not.toBe(left);
    expect(env().editor.group(left).active).toBe('/r/left.ts');
    env().editor.close(env().editor.activeGroupId, opened);
    env().editor.close(left, '/r/left.ts');
  });
});

describe('a repository version’s tab', () => {
  it('shows the file as it was at the commit, as Open Repository Version opens it', async () => {
    answers.set('git.fileAt', { text: 'then\n' });
    env().editor.open(revisionTab('src/a.ts', 'c0ffee'));
    await expect
      .poll(
        () =>
          document
            .querySelector(
              '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-code',
            )
            ?.shadowRoot?.querySelector('.cm-content')?.textContent,
      )
      .toBe('then');
    expect(host('/r').params('git.fileAt')).toEqual([
      { path: '/r', hash: 'c0ffee', file: 'src/a.ts' },
    ]);
    expect(
      document.querySelector('.cerebro-editor-group--active .cerebro-editor-tab--active')
        ?.textContent,
    ).toContain('a.ts (c0ffee)');
    // Its gutter's menu: Annotate with Git Blame, blamed at its commit; none in its text.
    const root = () =>
      document.querySelector(
        '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-code',
      )?.shadowRoot;
    await userEvent.click(root()?.querySelector('.cm-content') as HTMLElement, { button: 'right' });
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    const hash = 'a'.repeat(40);
    answers.set('git.blame', {
      lines: [hash],
      commits: [{ hash, author: 'Ada Lovelace', email: '', time: 0, committed: 0, message: 'M' }],
    });
    await userEvent.click(root()?.querySelector('.cm-gutters') as HTMLElement, { button: 'right' });
    expect(await menuItems()).toEqual(['Annotate with Git Blame', 'Soft-Wrap', 'Appearance']);
    await userEvent.click(menuItem('Annotate with Git Blame'));
    const annotations = () =>
      [...(root()?.querySelectorAll('.cerebro-annotation') ?? [])]
        .map((a) => a.textContent)
        .join('');
    await expect.poll(annotations).toContain('Lovelace');
    expect(host('/r').params('git.blame').at(-1)).toMatchObject({
      file: 'src/a.ts',
      hash: 'c0ffee',
    });
    // Again: closed.
    await userEvent.click(root()?.querySelector('.cm-gutters') as HTMLElement, { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Annotate with Git Blame'));
    await expect.poll(annotations).toBe('');
    answers.delete('git.blame');
    env().editor.close(env().editor.activeGroup.id, revisionTab('src/a.ts', 'c0ffee').id);
    answers.delete('git.fileAt');
  });

  it('shows an image as it was at the commit in the image viewer', async () => {
    const canvas = document.createElement('canvas');
    answers.set('git.fileAt', { data: canvas.toDataURL('image/png').split(',')[1] });
    const tab = revisionTab('src/logo.png', 'c0ffee');
    env().editor.open(tab);
    await expect
      .poll(() => document.querySelector('.playground-image__info')?.textContent)
      .toMatch(/^300x150 PNG /);
    env().editor.close(env().editor.activeGroup.id, tab.id);
    answers.delete('git.fileAt');
  });

  it('shows an SVG’s text beside what it draws', async () => {
    const path = '/r/src/icon.svg';
    fileReads(path, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"/>');
    env().editor.open({ id: path, title: 'icon.svg' });
    await expect
      .poll(() => document.querySelector('.playground-image__info')?.textContent)
      .toMatch(/^24x16 SVG /);
    expect(document.querySelector('.playground-previewed .cerebro-editor-code')).not.toBeNull();
    env().editor.close(env().editor.activeGroup.id, path);
  });
});

describe('a diff tab', () => {
  it('shows the changes the host reads, or why it can’t', async () => {
    const sides = () => [
      ...(document
        .querySelector(
          '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-diff',
        )
        ?.shadowRoot?.querySelectorAll('.cm-content') ?? []),
    ];
    env().editor.open(diffTab('src/a.ts', { from: 'a1', to: 'b2' }));
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['a', 'b']);
    // A note on a line of the file as it is, that was there then.
    const file = (await documentFor('/r/src/a.ts')) as EditorDocument;
    const before = file.text.peek().toString();
    file.replace('new\nb\n');
    addReviewNote('/r', '/r/src/a.ts', { line: 1, last: 1, quote: 'b' }, 'Why?');
    await expect
      .poll(() => sides()[1]?.querySelector('.cerebro-note__text')?.textContent)
      .toBe('Why?');
    removeNotes('/r', new Set(notesOf('/r').map(({ id }) => id)));
    file.replace(before);
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['a', 'b']);
    expect(host('/r').params('git.diff')).toContainEqual({
      path: '/r',
      file: 'src/a.ts',
      from: 'a1',
      to: 'b2',
    });
    // As it is: the right side is the file's document, as IntelliJ's, and edits it.
    answers.set('fs.read', { text: 'd\n' });
    env().editor.open(diffTab('src/edited.ts'));
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['a', 'd']);
    const doc = documentRead('/r/src/edited.ts') as EditorDocument;
    await userEvent.click(sides()[1] as Element);
    await userEvent.keyboard('{Control>}{End}{/Control}// typed');
    expect(doc.text.get().toString()).toBe('d\n// typed');
    expect(doc.modified.get()).toBe(true);
    // Edited elsewhere (its tab): shown.
    doc.replace('c\n');
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['a', 'c']);
    doc.saved();
    answers.delete('fs.read');
    env().editor.close(env().editor.activeGroup.id, diffTab('src/edited.ts').id);
    // Swapped: the document on the left, followed there; neither side edited, nor noted.
    answers.set('fs.read', { text: 'd\n' });
    answers.set('git.diff', { original: 'saved\n', text: 'theirs\n' });
    const swapped = diffTab('src/swapped.ts', { from: 'refs/heads/b', swapped: true });
    env().editor.open(swapped);
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['d', 'theirs']);
    const left = documentRead('/r/src/swapped.ts') as EditorDocument;
    left.replace('typed\n');
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['typed', 'theirs']);
    for (const side of [0, 1]) {
      await userEvent.click(sides()[side] as Element);
      await userEvent.keyboard('x{Control>}{Alt>}c{/Alt}{/Control}');
    }
    expect(sides().map((side) => side.textContent)).toEqual(['typed', 'theirs']);
    expect(notesOf('/r')).toEqual([]);
    left.saved();
    env().editor.close(env().editor.activeGroup.id, swapped.id);
    // Its folds name what they're in, from the file's language server; without one, they don't.
    const same = 'same\n'.repeat(20);
    const folds = () =>
      [
        ...(document
          .querySelector('.cerebro-editor-tab-content--active .cerebro-editor-diff')
          ?.shadowRoot?.querySelectorAll('.cm-diff-b .cm-diff-fold') ?? []),
      ].map((fold) => fold.textContent.trim());
    answers.set('git.diff', { original: `${same}old\n`, text: '' });
    answers.set('fs.read', { text: `${same}new\n` });
    const shape = { line: 0, column: 0 };
    // A tab still open asks too, of its own text.
    answers.set('lsp.structure', ({ path }: { path: string }) =>
      path === '/r/src/folded.ts'
        ? [{ name: 'Shape', from: shape, to: { line: 20, column: 3 }, at: shape, children: [] }]
        : [],
    );
    // And its errors show in it.
    answers.set('lsp.problems', ({ path }: { path: string }) =>
      path === '/r/src/folded.ts'
        ? [{ from: shape, to: { line: 0, column: 4 }, severity: 'error', message: 'Broken.' }]
        : [],
    );
    const errors = () =>
      document
        .querySelector('.cerebro-editor-tab-content--active .cerebro-editor-diff')
        ?.shadowRoot?.querySelector('.cm-diff-b .cerebro-problems__count--error')?.textContent;
    const folded = diffTab('src/folded.ts');
    env().editor.open(folded);
    await expect.poll(errors).toBe('1');
    expect(host('/r').params('lsp.problems')).toContainEqual({
      worktree: '/r',
      path: '/r/src/folded.ts',
      text: `${same}new\n`,
    });
    await expect.poll(folds).toEqual(['Shape']);
    expect(host('/r').params('lsp.structure')).toContainEqual({
      worktree: '/r',
      path: '/r/src/folded.ts',
      text: `${same}new\n`,
    });
    env().editor.close(env().editor.activeGroup.id, folded.id);
    answers.set('lsp.structure', new Error('no server'));
    answers.set('lsp.problems', new Error('no server'));
    env().editor.open(diffTab('src/unnamed.ts'));
    await expect.poll(folds).toEqual(['']);
    expect(errors()).toBeUndefined();
    answers.delete('lsp.problems');
    env().editor.close(env().editor.activeGroup.id, diffTab('src/unnamed.ts').id);
    answers.delete('lsp.structure');
    // Unread, what git has.
    answers.set('git.diff', { original: 'saved\n', text: 'theirs\n' });
    answers.set('fs.read', new Error('ENOENT'));
    const unread = diffTab('src/unread.ts', { from: 'refs/heads/b', swapped: true });
    env().editor.open(unread);
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['saved', 'theirs']);
    env().editor.close(env().editor.activeGroup.id, unread.id);
    // Deleted: its document can't be read; what git has, not edited.
    answers.set('fs.read', new Error('ENOENT'));
    answers.set('git.diff', { original: 'gone\n', text: '' });
    env().editor.open(diffTab('src/deleted.ts'));
    await expect.poll(() => sides().map((side) => side.textContent)).toEqual(['gone', '']);
    await userEvent.click(sides()[1] as Element);
    await userEvent.keyboard('x');
    expect(sides()[1]?.textContent).toBe('');
    answers.delete('fs.read');
    env().editor.close(env().editor.activeGroup.id, diffTab('src/deleted.ts').id);
    answers.set('git.diff', new Error('no such file'));
    env().editor.open(diffTab('src/b.ts'));
    await expect
      .poll(
        () =>
          document.querySelector(
            '.cerebro-editor-group--active .cerebro-editor-tab-content--active .playground-code__note',
          )?.textContent,
      )
      .toBe('Can’t show the changes to src/b.ts: no such file');
  });

  it('follows a commit, and what’s written over an image, as it’s read again', async () => {
    const statuses = () =>
      [
        ...document.querySelectorAll(
          '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-image-diff__status',
        ),
      ].map((e) => e.textContent);
    const image = (last: string) => btoa(`\x89PNG\r\n\x1a\n\0${last}`);
    answers.set('git.diff', { binary: true, original: image('a'), text: image('b') });
    const tab = diffTab('art/followed.png');
    env().editor.open(tab);
    await expect.poll(statuses).toEqual(['Files contents are different']);
    // Written over, by an agent say: seen with the focus back, as in a diff's window.
    answers.set('git.diff', { binary: true, original: image('a'), text: image('a') });
    window.dispatchEvent(new Event('focus'));
    await expect.poll(statuses).toEqual(['Files contents are identical']);
    // Another commit: HEAD's side is that one's.
    answers.set('git.diff', { binary: true, original: image('c'), text: image('a') });
    answers.set('git.state', { conflicts: false, refs: 'another commit' });
    await readState('/r');
    await expect.poll(statuses).toEqual(['Files contents are different']);
    env().editor.close(env().editor.activeGroup.id, tab.id);
    answers.delete('git.state');
    answers.delete('git.diff');
  });

  it('shows an image’s two versions in the image diff, and says whether another binary differs', async () => {
    const active = (selector: string) =>
      [
        ...document.querySelectorAll(
          `.cerebro-editor-group--active .cerebro-editor-tab-content--active ${selector}`,
        ),
      ].map((e) => e.textContent);
    // A PNG's first bytes: enough for its sides, not to show.
    const png = btoa('\x89PNG\r\n\x1a\n\0');
    answers.set('git.diff', { binary: true, original: png, text: null });
    env().editor.open(diffTab('art/logo.png', { from: 'abcdef0123', to: '9876543210' }));
    await expect.poll(() => active('.cerebro-image-diff__title')).toEqual(['abcdef01']);
    expect(active('.cerebro-image-diff__empty')).toEqual(['No image']);
    expect(active('.cerebro-image-diff__status')).toEqual(['Files contents are different']);
    env().editor.close(
      env().editor.activeGroup.id,
      diffTab('art/logo.png', { from: 'abcdef0123', to: '9876543210' }).id,
    );
    answers.set('git.diff', { binary: true, original: null, text: png });
    env().editor.open(diffTab('art/new.png'));
    await expect.poll(() => active('.cerebro-image-diff__title')).toEqual(['Your version']);
    env().editor.close(env().editor.activeGroup.id, diffTab('art/new.png').id);
    // The mode chosen in one is the next one's.
    const mode = (label: string) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-image-diff__mode',
        ),
      ].find((b) => b.textContent === label);
    answers.set('git.diff', { binary: true, original: png, text: png });
    env().editor.open(diffTab('art/a.png'));
    await expect.poll(() => mode('Onion Skin')).toBeDefined();
    mode('Onion Skin')?.click();
    env().editor.close(env().editor.activeGroup.id, diffTab('art/a.png').id);
    env().editor.open(diffTab('art/b.png'));
    await expect.poll(() => mode('Onion Skin')?.getAttribute('aria-checked')).toBe('true');
    mode('Side by Side')?.click();
    env().editor.close(env().editor.activeGroup.id, diffTab('art/b.png').id);
    // Not an image: whether it differs, as IntelliJ's.
    answers.set('git.diff', { binary: true, original: png, text: png });
    env().editor.open(diffTab('lib/a.bin'));
    await expect
      .poll(() => active('.playground-code__note'))
      .toEqual(['Files contents are identical']);
    env().editor.close(env().editor.activeGroup.id, diffTab('lib/a.bin').id);
    answers.set('git.diff', { binary: true, original: png, text: null });
    env().editor.open(diffTab('lib/b.bin'));
    await expect
      .poll(() => active('.playground-code__note'))
      .toEqual(['Files contents are different']);
    env().editor.close(env().editor.activeGroup.id, diffTab('lib/b.bin').id);
    answers.delete('git.diff');
  });

  it('jumps to the source a diff window sends back, if the file’s still there', async () => {
    answers.set('fs.exists', false);
    jumped({ env: '/r', path: 'src/gone.ts', line: 1, column: 0 });
    await expect
      .poll(() => host('/r').params('fs.exists'))
      .toContainEqual({
        path: '/r/src/gone.ts',
      });
    answers.delete('fs.exists');
    jumped({ env: '/r', path: 'src/c.ts', line: 2, column: 3 });
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/c.ts');
    expect(env().editor.activeGroup.tabs.map((tab) => tab.id)).not.toContain('/r/src/gone.ts');
  });
});

describe('an annotation in a diff window', () => {
  it('does in this window what it does in its own, in the diff’s worktree if it’s open', async () => {
    const tab = revisionTab('src/a.ts', 'abcd1234');
    annotationDoes({ env: '/r', action: 'open', given: [tab] });
    await expect.poll(() => env().editor.activeGroup.active).toBe(tab.id);
    env().editor.close(env().editor.activeGroup.id, tab.id);
    annotationDoes({ env: '/r', action: 'failed', given: ['fatal: no such path'] });
    expect(notifications.all.get(0)).toMatchObject({
      title: 'Cannot load annotations',
      content: 'fatal: no such path',
    });
    const before = env().editor.activeGroup.active;
    annotationDoes({ env: '/closed', action: 'open', given: [tab] });
    expect(env().editor.activeGroup.active).toBe(before);
  });
});

describe('a diff window’s document', () => {
  it('is this window’s, told to its diff windows as it changes, and edited from them', async () => {
    const file = '/r/src/shared.ts';
    const told = () => calls.filter((call) => call[0] === 'documentText' && call[1] === file);
    answers.set('fs.read', { text: 'disk\n' });
    askedDocument(file, null);
    await expect.poll(told).toEqual([['documentText', file, 'disk\n']]);
    const doc = documentRead(file) as EditorDocument;
    // Edited from a diff window: the document's text, told back.
    askedDocument(file, 'edited\n');
    await expect.poll(() => doc.text.get().toString()).toBe('edited\n');
    expect(doc.modified.get()).toBe(true);
    await expect.poll(() => told().at(-1)).toEqual(['documentText', file, 'edited\n']);
    // Changed here: told.
    doc.replace('here\n');
    await expect.poll(() => told().at(-1)).toEqual(['documentText', file, 'here\n']);
    // Asked again, by another diff window: told as it is.
    const before = told().length;
    askedDocument(file, null);
    await expect.poll(() => told().length).toBe(before + 1);
    doc.saved();
    answers.delete('fs.read');
    // One that can't be read: null.
    answers.set('fs.read', new Error('ENOENT'));
    askedDocument('/r/src/none.ts', null);
    await expect.poll(() => calls.at(-1)).toEqual(['documentText', '/r/src/none.ts', null]);
    answers.delete('fs.read');
  });
});

describe('every file’s diff in one tab', () => {
  it('shows each file the host lists; a file opens from it, at the line its diff is at', async () => {
    answers.set('git.changes', [{ path: 'src/a.ts', status: 'modified' }]);
    answers.set('git.diff', { original: 'a\nb\n', text: 'a\nc\n' });
    const { id: group, active: before } = env().editor.activeGroup;
    const tab = allDiffsTab({ from: 'a1', to: 'b2' });
    keepEncoding('/r/src/a.ts', 'windows-1255');
    env().editor.open(tab);
    const shown = () =>
      document.querySelector<HTMLElement>(
        '.cerebro-editor-group--active .cerebro-editor-tab-content--active .playground-all-diffs',
      );
    const right = () =>
      shown()
        ?.querySelector('.cerebro-editor-diff')
        ?.shadowRoot?.querySelector<HTMLElement>('.cm-diff-b .cm-content');
    await expect.poll(() => right()?.textContent).toBe('ac');
    expect(host('/r').params('git.diff').at(-1)).toMatchObject({
      file: 'src/a.ts',
      from: 'a1',
      chosen: 'windows-1255',
    });
    keepEncoding('/r/src/a.ts', 'utf-8');
    // It isn't one file's: none in the status bar, and no window of its own to move to.
    expect(status().join(' ')).not.toContain('diffs@');
    await userEvent.click(shown()?.querySelector('[data-menu="diff/settings"]') as Element);
    expect(await menuItems()).not.toContain('Show Diff in Separate Window');
    await closeAll();
    await userEvent.click(right()?.querySelectorAll('.cm-line')[1] as Element);
    await userEvent.keyboard('{F4}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/a.ts');
    env().editor.activate(group, tab.id);
    await userEvent.click(shown()?.querySelector('[aria-label="Jump to Source"]') as Element);
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/a.ts');
    env().editor.close(group, tab.id);
    // As it was found, for the tests after.
    env().editor.activate(group, before as string);
  });
});

describe('a diff moved between a window and a tab', () => {
  it('shows a diff window’s diff as a tab of its worktree, if open, and moves it back to a window', async () => {
    answers.set('git.diff', { original: 'a\n', text: 'b\n' });
    const { id: group, active: before } = env().editor.activeGroup;
    tabbed({ project: '/r', env: '/gone', path: 'src/m.ts' });
    expect(env().editor.activeGroup.active).not.toBe(diffTab('src/m.ts').id);
    tabbed({ project: '/r', env: '/r', path: 'src/n.ts' });
    tabbed({ project: '/r', env: '/r', path: 'src/m.ts' });
    expect(env().editor.activeGroup.active).toBe(diffTab('src/m.ts').id);
    const gear = await vi.waitUntil(() =>
      document.querySelector(
        '.cerebro-editor-group--active .cerebro-editor-tab-content--active [data-menu="diff/settings"]',
      ),
    );
    await userEvent.click(gear);
    const item = [...document.querySelectorAll('.cerebro-menu [role^="menuitem"]')].find((i) =>
      i.textContent.includes('Show Diff in Separate Window'),
    ) as Element;
    await userEvent.click(item);
    const ids = env().editor.activeGroup.tabs.map((tab) => tab.id);
    expect(ids).not.toContain(diffTab('src/m.ts').id);
    expect(ids).not.toContain(diffTab('src/n.ts').id);
    // Every diff tab moves, as IntelliJ's, the one chosen from last, so its window is in front.
    expect(calls.filter((call) => call[0] === 'diff').slice(-2)).toEqual([
      ['diff', { project: '/r', env: '/r', path: 'src/n.ts' }],
      ['diff', { project: '/r', env: '/r', path: 'src/m.ts' }],
    ]);
    // As it was found, for the tests after.
    env().editor.activate(group, before as string);
  });
});

describe('a file that can’t be read', () => {
  it('says why', async () => {
    answers.set('fs.read', new Error('EACCES'));
    env().editor.open({ id: '/r/locked.ts', title: 'locked.ts' });
    await expect
      .poll(
        () =>
          document.querySelector(
            '.cerebro-editor-group--active .cerebro-editor-tab-content--active .playground-code__note',
          )?.textContent,
      )
      .toBe('Can’t open /r/locked.ts: EACCES');
    // Nothing of its own on the status bar.
    expect(status()).not.toContain('UTF-8');
  });
});

describe('a file changed on disk while its tab was hidden', () => {
  it('is read again as its tab is shown, not only every 2 seconds', async () => {
    answers.set('fs.read', { text: 'text\n' });
    const { editor } = env();
    const reads = () =>
      host('/r')
        .params('fs.read')
        .filter((p) => (p as { path: string }).path === '/r/hidden.txt').length;
    editor.open({ id: '/r/hidden.txt', title: 'hidden.txt' });
    await expect.poll(() => documentRead('/r/hidden.txt')).toBeDefined();
    editor.open({ id: '/r/other.txt', title: 'other.txt' });
    await expect.poll(() => documentRead('/r/other.txt')).toBeDefined();
    // Five times at once: the reads of the timer, one every 2 s at most, can't add up to them.
    const before = reads();
    for (let i = 0; i < 5; i++) {
      editor.open({ id: '/r/hidden.txt', title: 'hidden.txt' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      editor.open({ id: '/r/other.txt', title: 'other.txt' });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(reads() - before).toBeGreaterThanOrEqual(5);
    answers.delete('fs.read');
    for (const id of ['/r/hidden.txt', '/r/other.txt']) editor.close(editor.activeGroup.id, id);
  });
});

describe('a file with Windows’ line breaks', () => {
  it('says so on the status bar', async () => {
    answers.set('fs.read', { text: 'one\r\ntwo\r\n' });
    env().editor.open({ id: '/r/crlf.txt', title: 'crlf.txt' });
    // Too few lines to tell its indent: the settings', IntelliJ's 4 spaces.
    await expect.poll(status).toEqual(expect.arrayContaining(['1:1', 'CRLF', 'UTF-8', '4 spaces']));
    const item = q('.cerebro-statusbar__item[data-id="separator"]');
    await userEvent.hover(item);
    await expect.poll(tooltipText).toBe('Line Separator: \\r\\n');
    await userEvent.unhover(item);
  });

  it('converts them from the status bar, as IntelliJ’s, and saves the file', async () => {
    answers.set('fs.read', { text: 'one\r\ntwo\r\n' });
    env().editor.open({ id: '/r/convert.txt', title: 'convert.txt' });
    const item = q('.cerebro-statusbar__item[data-id="separator"]');
    await expect.poll(() => item.textContent).toBe('CRLF');
    await userEvent.click(item);
    expect(q('.cerebro-menu-heading').textContent).toBe('Line Separator');
    expect(await menuItems()).toEqual([
      'CRLF - Windows (\\r\\n)',
      'LF - Unix and macOS (\\n)',
      'CR - Classic Mac OS (\\r)',
    ]);
    // The file's own can't be chosen.
    expect(
      [...document.querySelectorAll('.cerebro-menu-item--disabled')].map((i) => i.textContent),
    ).toEqual(['CRLF - Windows (\\r\\n)']);
    await userEvent.click(menuItem('CR - Classic Mac OS (\\r)'));
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/convert.txt', text: 'one\rtwo\r' });
    expect(item.textContent).toBe('CR');
    await userEvent.click(item);
    await userEvent.click(menuItem('LF - Unix and macOS (\\n)'));
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/convert.txt', text: 'one\ntwo\n' });
    expect(item.textContent).toBe('LF');
  });
});

describe('a file’s byte order mark', () => {
  it('is added or removed from the status bar’s encoding, as IntelliJ’s, and the file saved', async () => {
    answers.set('fs.read', { text: '\uFEFFone\n' });
    env().editor.open({ id: '/r/bom.txt', title: 'bom.txt' });
    const item = q('.cerebro-statusbar__item[data-id="encoding"]');
    await expect.poll(() => item.hidden).toBe(false);
    await userEvent.click(item);
    expect(q('.cerebro-menu-heading').textContent).toBe('File Encoding');
    // Then the encodings, its own first.
    expect((await menuItems()).slice(0, 5)).toEqual([
      'Remove BOM',
      'UTF-8',
      'UTF-16LE',
      'UTF-16BE',
      'windows-1250',
    ]);
    await userEvent.click(menuItem('Remove BOM'));
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/bom.txt', text: 'one\n' });
    await userEvent.click(item);
    expect((await menuItems())[0]).toBe('Add BOM');
    await userEvent.click(menuItem('Add BOM'));
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/bom.txt', text: '\uFEFFone\n' });
  });
});

describe('a file that isn’t UTF-8', () => {
  it('says its encoding on the status bar, and is converted from there', async () => {
    answers.set('fs.read', { text: 'café\n', encoding: 'windows-1252' });
    env().editor.open({ id: '/r/latin.txt', title: 'latin.txt' });
    const item = q('.cerebro-statusbar__item[data-id="encoding"]');
    await expect.poll(() => item.textContent).toBe('windows-1252');
    await userEvent.hover(item);
    await expect.poll(tooltipText).toBe('File Encoding: windows-1252');
    await userEvent.click(item);
    // A byte order mark is Unicode's.
    expect((await menuItems())[0]).toBe('UTF-8');
    await userEvent.click(menuItem('UTF-8'));
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/latin.txt', text: 'café\n', encoding: 'utf-8' });
    await expect.poll(() => item.textContent).toBe('UTF-8');
  });
});

describe('the terminals', () => {
  const terminal = () => q('.cerebro-tool-window[data-id="terminal"]');
  const tabs = () =>
    [...terminal().querySelectorAll('.cerebro-tool-tab')].map((t) => t.textContent.trim());
  const writes = () =>
    host('/r')
      .params('terminal.write')
      .map((p) => (p as { data: string }).data)
      .join('');

  it('run the worktree’s shells, a tab each', async () => {
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(1);
    expect(tabs()).toHaveLength(1);
    await userEvent.click(q('.cerebro-tool-tabs__add[aria-label="New Tab"]'));
    await expect.poll(tabs).toHaveLength(2);
    expect(document.activeElement?.closest('.cerebro-terminal')).not.toBeNull();
    await userEvent.click(terminal().querySelectorAll('.cerebro-tool-tab')[0] as HTMLElement);
    await expect
      .poll(() => terminal().querySelector('.cerebro-tool-tab--active'))
      .toBe(terminal().querySelectorAll('.cerebro-tool-tab')[0]);
  });

  it('let the app’s shortcuts through, but not plain Ctrl+key, which programs use', async () => {
    await userEvent.click(terminal().querySelector('.cerebro-terminal') as HTMLElement);
    const before = writes();
    await userEvent.keyboard('{Control>}c{/Control}');
    await expect.poll(writes).toBe(`${before}\u0003`);
    // A modifier alone, and a key bound to nothing, are the program's too.
    await userEvent.keyboard('{Shift}{Alt>}q{/Alt}');
    // Alt+1 is the Project tool window's: it takes the keyboard from the terminal, as IntelliJ
    // activates a window, and Alt+1 again hides it.
    const shown = () => stripe('project').classList.contains('cerebro-stripe-button--active');
    const was = shown();
    await userEvent.keyboard('{Alt>}1{/Alt}');
    await expect
      .poll(() => document.activeElement?.closest('.cerebro-tool-window')?.getAttribute('data-id'))
      .toBe('project');
    await userEvent.keyboard('{Alt>}1{/Alt}');
    await expect.poll(shown).toBe(false);
    if (was) await userEvent.click(stripe('project'));
  });

  /** Writes to the shell shown, the last opened but one, by its number. */
  let written = 0;
  let shellId = 0;
  const output = (data: string) => {
    notify('/r', 'terminal.data', { id: shellId, data, at: written });
    written += data.length;
  };

  it('are searched by Find, and cleared, from a menu too; a full-screen program has its key', async () => {
    const element = () => terminal().querySelector('.cerebro-terminal') as HTMLElement;
    const bar = () => element().querySelector('.cerebro-terminal__find');
    await userEvent.click(element());
    shellId = (host('/r').params('terminal.write').at(-1) as { id: number }).id;
    output('one\r\ntwo');
    await expect.poll(() => element().textContent).toContain('one');
    await userEvent.keyboard('{Control>}f{/Control}');
    await vi.waitUntil(bar);
    await userEvent.keyboard('one{Escape}');
    await expect.poll(bar).toBeNull();
    const before = writes();
    output('\x1b[?1049h');
    await expect.poll(() => element().textContent).not.toContain('one');
    await userEvent.keyboard('{Control>}f{/Control}');
    await expect.poll(writes).toBe(`${before}\u0006`);
    expect(bar()).toBeNull();
    output('\x1b[?1049l');
    await expect.poll(() => element().textContent).toContain('one');
    await userEvent.click(element(), { button: 'right' });
    expect(await menuItems()).toEqual(['Copy', 'Paste', 'Find…', 'Clear Buffer']);
    await userEvent.click(menuItem('Clear Buffer'));
    await expect.poll(() => element().textContent).not.toContain('one');
    await userEvent.click(element(), { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Find…'));
    await vi.waitUntil(bar);
    // The bar has no menu of the terminal's.
    await userEvent.click(bar()?.querySelector('input') as Element, { button: 'right' });
    expect(document.querySelector('.cerebro-menu')).toBeNull();
    await userEvent.click(bar()?.querySelector('[aria-label^="Close"]') as Element);
  });

  it('show a folder they name in the Project view, by a Ctrl+click', async () => {
    answers.set('fs.list', ({ path }: { path: string }) =>
      path === '/r' ? [{ path: '/r/lib', name: 'lib', kind: 'directory' }] : [],
    );
    answers.set('fs.kind', 'folder');
    const shown = () => stripe('project').classList.contains('cerebro-stripe-button--active');
    const was = shown();
    if (!was) await userEvent.click(stripe('project'));
    // Its tree is read again.
    window.dispatchEvent(new Event('focus'));
    await vi.waitUntil(() => row('/r/lib'));
    await userEvent.click(stripe('project'));
    output('\x1b[H/r/lib/ is a folder');
    const line = () => terminal().querySelector('.cerebro-terminal__row') as HTMLElement;
    await expect.poll(() => line().textContent).toContain('/r/lib/ is');
    const position = { x: 20, y: 6 };
    await userEvent.hover(line(), { position });
    await vi.waitUntil(() => terminal().querySelector('.cerebro-terminal--link'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(line(), { position });
    await userEvent.keyboard('{/Control}');
    await expect
      .poll(() => document.querySelector('.playground-project [aria-selected="true"]')?.textContent)
      .toBe('lib');
    if (!was) await userEvent.click(stripe('project'));
    for (const method of ['fs.list', 'fs.kind']) answers.delete(method);
  });

  it('are renamed and closed from a tab’s menu; the last one closed hides the window', async () => {
    const tab = (i: number) => terminal().querySelectorAll('.cerebro-tool-tab')[i] as HTMLElement;
    await userEvent.click(tab(1), { button: 'right' });
    expect(await menuItems()).toEqual([
      'Rename Session…',
      'Close Tab',
      'Close All Tabs',
      'Close Other Tabs',
    ]);
    await userEvent.click(q('.cerebro-menu-item'));
    expect(await dialogText()).toContain('Session name:');
    await press('Cancel');
    await userEvent.click(tab(1), { button: 'right' });
    await userEvent.click(q('.cerebro-menu-item'));
    const field = (await dialog()).querySelector('input') as HTMLInputElement;
    await userEvent.clear(field);
    await userEvent.type(field, 'build{Enter}');
    await expect.poll(tabs).toContain('build');
    await userEvent.click(tab(1), { button: 'right' });
    await userEvent.click(document.querySelectorAll('.cerebro-menu-item')[1] as HTMLElement);
    await expect.poll(tabs).toHaveLength(1);
    await userEvent.click(q('.cerebro-tool-window[data-id="terminal"] [aria-label^="Close "]'));
    const hidden = () =>
      expect
        .poll(() => document.querySelector('.cerebro-tool-window[data-id="terminal"]'))
        .toBeNull();
    await hidden();
    // Its other tabs, then all of them.
    await userEvent.click(stripe('terminal'));
    const add = () => q('.cerebro-tool-window[data-id="terminal"] [aria-label="New Tab"]');
    await userEvent.click(add());
    await userEvent.click(add());
    await expect.poll(tabs).toEqual(['Local', 'Local (2)', 'Local (3)']);
    await userEvent.click(tab(1), { button: 'right' });
    await userEvent.click(menuItem('Close Other Tabs'));
    await expect.poll(tabs).toEqual(['Local (2)']);
    await userEvent.click(tab(0), { button: 'right' });
    expect(menuItem('Close Other Tabs').getAttribute('aria-disabled')).toBe('true');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(add());
    await expect.poll(tabs).toHaveLength(2);
    await userEvent.click(tab(0), { button: 'right' });
    await userEvent.click(menuItem('Close All Tabs'));
    await hidden();
    // Not in Find Action, which has no tab to give them.
    await doubleShift();
    await userEvent.keyboard('Rename Session');
    await expect.poll(popupItems).not.toContain('Close Tab');
    expect(await popupItems()).not.toContain('Rename Session…');
    await userEvent.keyboard('{Escape}');
  });
});

describe('Find in Files', () => {
  const button = (label: string) =>
    [...document.querySelectorAll('.cerebro-popup button')].find(
      (b) => b.textContent === label,
    ) as HTMLElement;
  const found = () => ({
    matches: [{ path: '/r/src/a.ts', line: 1, text: 'const a = 1;', ranges: [[0, 5]] }],
    limited: false,
  });

  it('shows what it finds in the Find window, which appears the first time', async () => {
    answers.set('search.text', found);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    // F, as a keyboard sends it with Shift: an f with Shift is CodeMirror's Ctrl-f, the editor's
    // Find, which keeps the key (measured).
    await userEvent.keyboard('{Control>}{Shift>}F{/Shift}{/Control}');
    await popupItems().catch(() => undefined);
    await userEvent.keyboard('const');
    await expect.poll(() => button('Open in Find Window')).toBeDefined();
    await userEvent.click(button('Open in Find Window'));
    await expect
      .poll(() => document.querySelector('.cerebro-tool-window[data-id="find"]')?.textContent)
      .toContain('const');
    // Its search's tab in its header, and Preview Source.
    const window = document.querySelector('.cerebro-tool-window[data-id="find"]') as HTMLElement;
    expect(window.querySelector('.cerebro-tool-tab')?.textContent).toBe("Occurrences of 'const'");
    expect(window.querySelector('[aria-label="Preview Source"]')).not.toBeNull();
    // Its menu: Close Tab, then Pin Tab.
    await userEvent.click(window.querySelector('.cerebro-tool-tab__title') as HTMLElement, {
      button: 'right',
    });
    expect(await menuItems()).toEqual([
      'Close Tab',
      'Close All Tabs',
      'Close Other Tabs',
      'Pin Tab',
    ]);
    await userEvent.keyboard('{Escape}');
    // Replace in Files, from Search Everywhere's actions: the window's there already.
    await doubleShift();
    await userEvent.keyboard('Replace in Files');
    await expect.poll(popupItems).toContain('Replace in Files…');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => button('Open in Find Window')).toBeDefined();
    await userEvent.keyboard('const');
    await userEvent.click(button('Open in Find Window'));
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(document.querySelector('.cerebro-tool-window[data-id="find"]')).not.toBeNull();
  });
});

describe('the Git window', () => {
  it('shows the Log, on Alt+9', async () => {
    answers.set('git.log', [
      {
        hash: 'c0',
        parents: [],
        author: 'Ada',
        email: 'ada@example.com',
        time: 0,
        subject: 'First',
        refs: ['HEAD -> refs/heads/main'],
      },
    ]);
    // A commit's files, for below.
    answers.set('git.changes', [
      { path: 'src/a.ts', status: 'added' },
      { path: 'src/b.ts', status: 'added' },
    ]);
    answers.set('git.diff', { original: '', text: 'const a = 1;\n' });
    const branchesRead = () => host('/r').params('git.recentCheckouts').length;
    const read = branchesRead();
    await userEvent.keyboard('{Alt>}9{/Alt}');
    await expect
      .poll(
        () =>
          document.querySelector('.cerebro-tool-window[data-id="git"] .playground-log__message')
            ?.textContent,
      )
      .toBe('First');
    expect(host('/r').params('git.graph')).toContainEqual({ worktree: '/r' });
    // The commits take the keyboard, as IntelliJ's commits table does.
    await expect
      .poll(() => document.activeElement?.closest('.playground-log__list'))
      .not.toBeNull();
    // A commit's file opens its diff in a window of its own, which goes through its files.
    const window = '.cerebro-tool-window[data-id="git"]';
    await userEvent.click(
      document.querySelector(`${window} .playground-log__commits .cerebro-tree-row`) as Element,
    );
    // The branches read, for its menu's branch actions: once one was selected, the first as it opened.
    await expect.poll(branchesRead).toBeGreaterThan(read);
    // Under its folder, as IntelliJ's changes trees group them.
    const file = await vi.waitUntil(() =>
      [...document.querySelectorAll(`${window} .playground-log__files .cerebro-tree-row`)].find(
        (row) => row.textContent === 'a.ts',
      ),
    );
    await userEvent.dblClick(file);
    expect(calls.at(-1)).toEqual([
      'diff',
      {
        project: '/r',
        env: '/r',
        path: 'src/a.ts',
        range: { from: EMPTY_TREE, to: 'c0' },
        chain: ['src/a.ts', 'src/b.ts'],
      },
    ]);
    // Chosen in a diff's Settings, in this window or another: as a tab.
    localStorage.setItem('cerebro.diff', JSON.stringify({ inTab: true }));
    const opened = calls.length;
    const { id: group, active: before } = env().editor.activeGroup;
    await userEvent.dblClick(file);
    expect(env().editor.activeGroup.active).toBe(
      diffTab('src/a.ts', { from: EMPTY_TREE, to: 'c0' }).id,
    );
    expect(calls.length).toBe(opened);
    localStorage.removeItem('cerebro.diff');
    env().editor.close(group, env().editor.activeGroup.active as string);
    env().editor.activate(group, before as string);
    await userEvent.keyboard('{Alt>}9{/Alt}');
  });
});

describe('Git → Current File → Show Diff', () => {
  it('opens the editor’s file at its caret line, in a tab or a window of its own', async () => {
    const run = async () => {
      // Focused, not clicked: Vitest finds a clicked element again by its text, which the diff's
      // tab, kept open behind, shows too.
      (await vi.waitUntil(code)).focus();
      carets.set('/r/src/a.ts', { line: 1, column: 0 });
      await doubleShift();
      await userEvent.keyboard('Show Diff');
      await expect.poll(popupItems).toContain('Show Diff');
      await userEvent.keyboard('{Enter}');
    };
    await run();
    expect(calls.at(-1)).toEqual(['diff', { project: '/r', env: '/r', path: 'src/a.ts', line: 1 }]);
    localStorage.setItem('cerebro.diff', JSON.stringify({ inTab: true }));
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await run();
    const diff = () =>
      document.querySelector(
        '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-diff',
      ) ?? undefined;
    await expect.poll(diff).toBeDefined();
    expect(diffSource(diff() as Element)?.line).toBe(1);
    env().editor.close(env().editor.activeGroup.id, diffTab('src/a.ts').id);
    // Open already, behind the file's tab: made again as it's shown, at the line, which isn't kept
    // for its next opening.
    env().editor.open(diffTab('src/a.ts'));
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await run();
    expect(env().editor.activeGroup.active).toBe(diffTab('src/a.ts').id);
    await expect.poll(diff).toBeDefined();
    expect(diffSource(diff() as Element)?.line).toBe(1);
    env().editor.close(env().editor.activeGroup.id, diffTab('src/a.ts').id);
    env().editor.open(diffTab('src/a.ts'));
    await expect.poll(diff).toBeDefined();
    expect(diffSource(diff() as Element)?.line).toBe(0);
    env().editor.close(env().editor.activeGroup.id, diffTab('src/a.ts').id);
    localStorage.removeItem('cerebro.diff');
  });
});

describe('the lines changed since the last commit', () => {
  it('are marked in the gutter, their popup opening the file’s diff at them; none in a scratch file', async () => {
    answers.set('git.state', { conflicts: false, refs: 'marked' });
    answers.set('git.committed', 'one\ntwo\nthree');
    fileReads('/r/marked.txt', 'one\ntwo\n3');
    await readState('/r');
    env().editor.open({ id: '/r/marked.txt', title: 'marked.txt' });
    const mark = () => editorRoot()?.querySelector('.cerebro-change--modified') ?? undefined;
    await expect.poll(mark).toBeDefined();
    expect(host('/r').params('git.committed').at(-1)).toEqual({ path: '/r', file: 'marked.txt' });
    await userEvent.click(mark() as Element);
    const show = () => editorRoot()?.querySelector('.cerebro-changed [aria-label="Show Diff"]');
    await expect.poll(show).toBeTruthy();
    await userEvent.click(show() as Element);
    expect(calls.at(-1)).toEqual([
      'diff',
      { project: '/r', env: '/r', path: 'marked.txt', line: 2 },
    ]);
    env().editor.close(env().editor.activeGroup.id, '/r/marked.txt');
    const asked = host('/r').params('git.committed').length;
    env().editor.open({ id: '/data/scratches/scratch_9.txt', title: 'scratch_9.txt' });
    await expect.poll(code).toBeDefined();
    expect(host('/r').params('git.committed')).toHaveLength(asked);
    env().editor.close(env().editor.activeGroup.id, '/data/scratches/scratch_9.txt');
    answers.delete('git.committed');
    answers.delete('git.state');
  });
});

describe('Ctrl+D', () => {
  it('duplicates in the editor, shows the Project view’s file’s diff, and nothing elsewhere', async () => {
    const diffs = () => calls.filter((call) => call[0] === 'diff');
    answers.set('fs.list', [
      { path: '/r/src', name: 'src', kind: 'directory' },
      { path: '/r/b.ts', name: 'b.ts', kind: 'file' },
    ]);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    const before = diffs().length;
    const lines = () => code()?.querySelectorAll('.cm-line').length ?? 0;
    const count = lines();
    await userEvent.keyboard('{Control>}d{/Control}');
    expect(lines()).toBe(count + 1);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(lines()).toBe(count);
    expect(diffs()).toHaveLength(before);
    // The Project view's selected file, as IntelliJ's Compare.SameVersion takes it there.
    if (!document.querySelector('.cerebro-tool-window[data-id="project"]')) {
      await userEvent.click(stripe('project'));
    }
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/b.ts')));
    await userEvent.keyboard('{Control>}d{/Control}');
    await expect
      .poll(() => diffs().at(-1))
      .toEqual(['diff', { project: '/r', env: '/r', path: 'b.ts' }]);
    // A folder: no file to show.
    await userEvent.click(row('/r/src'));
    await userEvent.keyboard('{Control>}d{/Control}');
    // Another tool window, which has no file: not the editor's.
    await userEvent.click(stripe('git'));
    await vi.waitUntil(() =>
      document.querySelector('.cerebro-tool-window[data-id="git"] .cerebro-tree'),
    );
    (
      document.querySelector('.cerebro-tool-window[data-id="git"] .cerebro-tree') as HTMLElement
    ).focus();
    await userEvent.keyboard('{Control>}d{/Control}');
    expect(diffs()).toHaveLength(before + 1);
    await userEvent.click(stripe('git'));
    answers.delete('fs.list');
  });
});

describe('the Push dialog', () => {
  it('opens a file’s diff in a window over it, by its keys too, when diffs open as tabs', async () => {
    const diffs = () => calls.filter((call) => call[0] === 'diff');
    answers.set('git.outgoing', {
      branch: 'main',
      remote: 'origin',
      target: 'main',
      isNew: false,
      commits: [
        { hash: 'c1', parents: ['c0'], author: 'Ada', email: '', time: 0, subject: 'S', refs: [] },
      ],
      remotes: ['origin'],
      upstream: { remote: 'origin', target: 'main' },
    });
    answers.set('git.divergence', null);
    answers.set('git.changes', [{ path: 'src/a.ts', status: 'modified' }]);
    localStorage.setItem('cerebro.diff', JSON.stringify({ inTab: true }));
    const before = diffs().length;
    await userEvent.keyboard('{Control>}{Shift>}k{/Shift}{/Control}');
    await userEvent.click(
      await vi.waitUntil(() =>
        document.querySelector<HTMLElement>('.playground-push__files [data-key="src/a.ts"]'),
      ),
    );
    await userEvent.keyboard('{Control>}d{/Control}');
    await userEvent.keyboard('{Enter}');
    const opened = {
      project: '/r',
      env: '/r',
      path: 'src/a.ts',
      range: { from: 'c0', to: 'c1' },
    };
    await expect
      .poll(() => diffs().slice(before))
      .toEqual([
        ['diff', opened],
        ['diff', opened],
      ]);
    // Neither pushed nor closed.
    expect(document.querySelector('.playground-push')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    localStorage.removeItem('cerebro.diff');
    for (const method of ['git.outgoing', 'git.divergence', 'git.changes']) answers.delete(method);
  });
});

describe('a commit’s checks', () => {
  it('list what they found in the Find window, by Review', async () => {
    answers.set('git.changes', [{ path: 'src/todo.ts', status: 'modified' }]);
    fileReads('/r/src/todo.ts', '// TODO left\n');
    await userEvent.keyboard('{Control>}k{/Control}');
    // Read once more, as the list was shown before.
    await userEvent.click(
      await vi.waitUntil(() =>
        document.querySelector('.playground-changes [aria-label="Refresh"]'),
      ),
    );
    await expect
      .poll(() => document.querySelector('.playground-changes')?.textContent)
      .toContain('todo.ts');
    await userEvent.type(
      document.querySelector('.playground-commit__message') as Element,
      'M{Control>}{Enter}{/Control}',
    );
    const review = await vi.waitUntil(() =>
      document.querySelector<HTMLElement>('.playground-commit__found button'),
    );
    review.click();
    await expect
      .poll(() => document.querySelector('.cerebro-tool-window[data-id="find"]')?.textContent)
      .toContain('1 new TODO item to commit');
    expect(host('/r').params('git.commit')).toEqual([]);
    await userEvent.clear(document.querySelector('.playground-commit__message') as Element);
    await userEvent.click(stripe('find'));
    await userEvent.click(stripe('commit'));
    answers.delete('git.changes');
    answers.delete('fs.read');
  });

  it('are asked of every uncommitted file by Inspect Uncommitted Files, in the Find window too', async () => {
    answers.set('git.changes', [{ path: 'src/odd.ts', status: 'modified' }]);
    answers.set('lsp.problems', [
      {
        from: { line: 0, column: 0 },
        to: { line: 0, column: 3 },
        severity: 'warning',
        message: 'Odd.',
      },
    ]);
    fileReads('/r/src/odd.ts', 'let a;\n');
    try {
      await doubleShift();
      await userEvent.keyboard('Inspect Uncommitted Files');
      await expect.poll(popupItems).toContain('Inspect Uncommitted Files');
      await userEvent.keyboard('{Enter}');
      await expect
        .poll(() => document.querySelector('.cerebro-tool-window[data-id="find"]')?.textContent)
        .toContain('1 warning in 1 uncommitted file');
      await userEvent.click(stripe('find'));
    } finally {
      for (const method of ['git.changes', 'lsp.problems', 'fs.read']) answers.delete(method);
    }
  });

  it('are asked of every file by Check Project for Errors, in the Problems window', async () => {
    answers.set('git.files', ['src/broken.ts']);
    const at = { line: 0, column: 0 };
    answers.set('lsp.problems', [{ from: at, to: at, severity: 'error', message: 'Broken.' }]);
    fileReads('/r/src/broken.ts', 'let a;\n');
    try {
      await doubleShift();
      await userEvent.keyboard('Check Project for Errors');
      await expect.poll(popupItems).toContain('Check Project for Errors');
      await userEvent.keyboard('{Enter}');
      const shown = () =>
        document.querySelector('.cerebro-tool-window[data-id="problems"]')?.textContent;
      await expect.poll(shown).toContain('Broken.');
      expect(shown()).toContain('Project Errors 1');
      await userEvent.click(stripe('problems'));
    } finally {
      for (const method of ['git.files', 'lsp.problems', 'fs.read']) answers.delete(method);
      fileProblems.delete('/r/src/broken.ts');
    }
  });
});

describe('Git → Current File → Show History', () => {
  it('shows the Git window, its Log the editor file’s commits on HEAD', async () => {
    answers.set('git.log', [
      { hash: 'c0', parents: [], author: 'Ada', email: '', time: 0, subject: 'First', refs: [] },
    ]);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await doubleShift();
    await userEvent.keyboard('Show History');
    await expect.poll(popupItems).toContain('Show History');
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => host('/r').params('git.graph').at(-1))
      .toEqual({
        worktree: '/r',
        branches: ['HEAD'],
        filter: { paths: ['src/a.ts'] },
      });
    // In a tab of its own, in the window's header; Show in Git Log takes the Log's back.
    const git = '.cerebro-tool-window[data-id="git"]';
    const tabs = () =>
      [...document.querySelectorAll(`${git} .cerebro-tool-tab`)].map((tab) => tab.textContent);
    await expect.poll(tabs).toEqual(['Log', 'History: a.ts']);
    const row = await vi.waitUntil(() =>
      document.querySelector(`${git} .playground-file-history .cerebro-tree-row`),
    );
    await userEvent.click(row);
    const button = document.querySelector(
      `${git} .playground-file-history [aria-label="Show in Git Log"]`,
    ) as HTMLButtonElement;
    await expect.poll(() => button.disabled).toBe(false);
    await userEvent.click(button);
    await expect
      .poll(
        () => document.querySelector(`${git} .cerebro-tool-tab[aria-selected="true"]`)?.textContent,
      )
      .toBe('Log');
    (document.querySelector(`${git} .cerebro-tool-tab__close`) as HTMLElement).click();
    // Closed, and its filters back, for the tests after.
    await userEvent.keyboard('{Alt>}9{/Alt}');
  });
});

describe('Git → Current File → Show History for Selection', () => {
  it('has a revision’s menu: its diff in a window, Show in Git Log in the Git window', async () => {
    answers.set('git.log', [
      { hash: 'c0', parents: [], author: 'Ada', email: '', time: 0, subject: 'First', refs: [] },
    ]);
    answers.set('git.fileNames', ['src/a.ts']);
    answers.set('git.fileAt', { text: 'then\n' });
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await doubleShift();
    await userEvent.keyboard('Show History for Selection');
    await expect.poll(popupItems).toContain('Show History for Selection…');
    await userEvent.keyboard('{Enter}');
    const revision = () =>
      [...document.querySelectorAll('.playground-selection-history__row[aria-selected]')].find(
        (row) => row.firstElementChild?.textContent === 'c0',
      );
    await userEvent.click(await vi.waitUntil(revision), { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Compare'));
    expect(calls.at(-1)).toMatchObject([
      'diff',
      { project: '/r', env: '/r', path: 'src/a.ts', range: { to: 'c0' } },
    ]);
    await userEvent.click(revision() as Element, { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Show in Git Log'));
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    await expect
      .poll(() => document.querySelector('.cerebro-tool-window[data-id="git"]'))
      .not.toBeNull();
    answers.delete('git.fileAt');
    await userEvent.keyboard('{Alt>}9{/Alt}');
  });
});

describe('Git → Current File → Compare with Branch or Tag…', () => {
  it('opens the file against the branch chosen, in a window named after the current branch', async () => {
    answers.set('git.branches', [
      { ref: 'refs/heads/main', current: true },
      { ref: 'refs/heads/other', current: false },
    ]);
    answers.set('git.tags', []);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await doubleShift();
    await userEvent.keyboard('Compare with Branch');
    await expect.poll(popupItems).toContain('Compare with Branch or Tag…');
    await userEvent.keyboard('{Enter}');
    await expect.poll(popupItems).toEqual(['other']);
    await userEvent.keyboard('{Enter}');
    // Then the file's text, told to the window: its right side is the file as it is.
    await expect
      .poll(() => calls.filter((call) => call[0] === 'diff').at(-1))
      .toEqual([
        'diff',
        {
          project: '/r',
          env: '/r',
          path: 'src/a.ts',
          range: { from: 'refs/heads/other' },
          branch: 'main',
        },
      ]);
  });
});

describe('the Commit window', () => {
  it('is shown by Commit, its changes and shelved files opening their diffs', async () => {
    answers.set('git.changes', ({ from }: { from?: string }) =>
      from === undefined
        ? [{ path: 'src/a.ts', status: 'modified' }]
        : [{ path: 'src/s.ts', status: 'added' }],
    );
    answers.set('git.shelves', [{ id: 's1', commit: 'c', base: 'b', message: 'Aside', time: 0 }]);
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}k{/Control}');
    await expect.poll(() => row(':src/a.ts')).toBeDefined();
    await userEvent.dblClick(row(':src/a.ts'));
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/a.ts');
    await userEvent.click(row(':src/a.ts'));
    await userEvent.keyboard('{Control>}d{/Control}');
    // One file alone: nothing to go through.
    expect(calls.at(-1)).toEqual(['diff', { project: '/r', env: '/r', path: 'src/a.ts' }]);
    // Show Shelf, from Search Everywhere's actions.
    await doubleShift();
    await userEvent.keyboard('Show Shelf');
    await expect.poll(popupItems).toContain('Show Shelf');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => row('shelf:s1')).toBeDefined();
    await userEvent.dblClick(row('shelf:s1'));
    await expect.poll(() => row('shelf:s1:src/s.ts')).toBeDefined();
    await userEvent.click(row('shelf:s1:src/s.ts'));
    await userEvent.keyboard('{Control>}d{/Control}');
    expect(calls.at(-1)).toEqual([
      'diff',
      { project: '/r', env: '/r', path: 'src/s.ts', range: { from: 'b', to: 'c' } },
    ]);
  });
});

describe('the Agent Changes window', () => {
  it('opens a file a turn changed', async () => {
    answers.set('agent.turns', [
      { id: 't2', start: 'b', end: 'c', prompt: 'Fix it', session: 's', time: 0 },
    ]);
    answers.set('git.changes', ({ from }: { from?: string }) =>
      from === undefined ? [] : [{ path: 'src/t.ts', status: 'modified' }],
    );
    answers.set('agent.changes', [{ path: 'src/t.ts', status: 'modified', content: '1' }]);
    await userEvent.click(stripe('agentChanges'));
    await expect.poll(() => row('all:s:src/t.ts')).toBeDefined();
    await expect.poll(() => row('turn:t2')).toBeDefined();
    await userEvent.dblClick(row('turn:t2'));
    await expect.poll(() => row('turn:t2:src/t.ts')).toBeDefined();
    await userEvent.dblClick(row('turn:t2:src/t.ts'));
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/t.ts');
    await userEvent.click(stripe('agentChanges'));
  });
});

describe('a line an agent wrote, annotated', () => {
  it('shows its turn in Agent Changes on a click, and opens its session from its menu', async () => {
    const turn = { start: 'b', prompt: 'Fix it', session: 'w', started: 0 };
    answers.set('git.blame', { lines: [null, null], origins: [null, null], commits: [] });
    answers.set('agent.writers', { writers: [{ turn, time: 1 }], lines: [0, 0] });
    answers.set('sessions.adopt', { id: 'w', name: 'Fix it', cwd: '/r', state: 'done', time: 0 });
    answers.set('sessions.prompts', [{ id: 'p', text: 'Fix it', time: 0 }]);
    answers.set('agent.changes', []);
    answers.set('git.changes', []);
    answers.set('agent.turns', [{ id: 't9', ...turn, end: 'c', time: 1 }]);
    env().editor.open({ id: '/r/src/w.ts', title: 'w.ts' });
    const gutters = await vi.waitUntil(() => editorRoot()?.querySelector('.cm-gutters'));
    await userEvent.click(gutters, { button: 'right' });
    await userEvent.click(menuItem('Annotate with Git Blame'));
    const line = () => editorRoot()?.querySelector('.cerebro-annotation__icon') as HTMLElement;
    await expect.poll(line).toBeTruthy();
    await userEvent.click(line());
    await expect
      .poll(() => document.querySelector('[data-key="turn:t9"]')?.getAttribute('aria-selected'))
      .toBe('true');
    await userEvent.click(line(), { button: 'right' });
    await userEvent.click(menuItem('Open Session'));
    await expect.poll(() => env().editor.activeGroup.active).toBe('session:w');
    closeTabs();
    await userEvent.click(stripe('agentChanges'));
    agentSessions.delete('w');
    for (const method of ['git.blame', 'agent.writers', 'sessions.adopt', 'sessions.prompts']) {
      answers.delete(method);
    }
  });
});

describe('the Agent Sessions window', () => {
  it('lists the sessions the project’s host tells of', async () => {
    answers.set('sessions.list', []);
    answers.set('groups.list', []);
    await userEvent.click(stripe('agentSessions'));
    notify('/r', 'sessions.changed', {
      id: 's',
      name: 'Fix it',
      cwd: '/r',
      state: 'done',
      time: 0,
    });
    await expect
      .poll(() => document.querySelector('.playground-sessions__name')?.textContent)
      .toBe('Fix it');
    // Moved: the project's worktrees are read again, for one it made.
    const reads = host('/r').params('git.worktrees').length;
    notify('/r', 'sessions.changed', {
      id: 's',
      name: 'Fix it',
      cwd: '/r/src',
      state: 'done',
      time: 0,
    });
    await expect.poll(() => host('/r').params('git.worktrees').length).toBe(reads + 1);
    await userEvent.click(stripe('agentSessions'));
  });

  it('opens a session in its tab, kept open when switching, and starts new ones', async () => {
    closeTabs();
    await userEvent.click(stripe('agentSessions'));
    const opened = host('/r').params('terminal.open').length;
    await userEvent.click(q('button[aria-label="New Session"]'));
    const id = env().editor.activeGroup.active as string;
    expect(id).toMatch(/^session:/);
    expect(workspace.keptIn(id)).toBe('/r');
    const session = id.slice('session:'.length);
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 1);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({
      key: id,
      cwd: '/r',
      command: 'claude',
      args: ['--session-id', session],
      agent: true,
    });
    const tab = () => q('.cerebro-editor-group--active .cerebro-editor-tab--active');
    expect(tab().textContent).toContain('New session');
    // Its terminal has the keyboard, not the button: Enter there made another.
    const focused = () => document.activeElement?.closest('.cerebro-editor-tab-content--active');
    await expect.poll(() => focused()?.querySelector('.cerebro-terminal')).toBeTruthy();
    // Every plain Ctrl+key is its agent's, Find's too.
    await userEvent.keyboard('{Control>}f{/Control}');
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: '\u0006' });
    expect(tab().querySelector('.cerebro-editor-tab__icon svg')?.outerHTML).toBe(
      (icon('agent') as Element).outerHTML,
    );
    // Its first prompt names it, and says where it works.
    notify('/r', 'sessions.changed', {
      id: session,
      name: 'Do it',
      cwd: '/r',
      state: 'working',
      time: 1,
    });
    await expect.poll(() => tab().textContent).toContain('Do it');
    // In the worktree whose tab is selected, that isn't said, unless asked for in Settings.
    const said = () => tab().querySelector('.cerebro-editor-tab__detail')?.textContent;
    expect(said()).toBeUndefined();
    globalSettings.layers.global.set('editor.sessionTabs', 'both');
    await expect.poll(said).toBe('r · main');
    globalSettings.layers.global.reset('editor.sessionTabs');
    await userEvent.hover(tab());
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('Do it\nr · main');
    await userEvent.unhover(tab());
    // One from the list, resumed.
    await userEvent.dblClick(row('s'));
    expect(env().editor.activeGroup.active).toBe('session:s');
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 2);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({ args: ['--resume', 's'] });
    closeTabs();
    expect(workspace.kept).toEqual([]);
    await userEvent.click(stripe('agentSessions'));
  });

  it('has a menu on each session: Open, Rename, End Session', async () => {
    closeTabs();
    await userEvent.click(stripe('agentSessions'));
    /** Ends the session from its menu: its agent's process closed, its tab with it. */
    const end = async () => {
      const closed = host('/r').params('terminal.close').length;
      await userEvent.click(row('s'), { button: 'right' });
      await userEvent.click(menuItem('End Session'));
      await expect.poll(() => host('/r').params('terminal.close').length).toBe(closed + 1);
      expect(workspace.keptIn('session:s')).toBeUndefined();
      expect(env().editor.groups.some((g) => g.tabs.some((t) => t.id === 'session:s'))).toBe(false);
    };
    // Asked for by Search Everywhere without a session: disabled, so not shown (measured before:
    // End Session's state threw, and the popup never opened).
    await doubleShift();
    await userEvent.keyboard('End Session');
    await expect
      .poll(() => document.querySelector('.cerebro-popup')?.textContent)
      .toContain('Nothing found');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(row('s'), { button: 'right' });
    expect(await menuItems()).toEqual([
      'Open',
      'Rename…',
      'Move to Group…',
      'Put on Board',
      'End Session',
    ]);
    await userEvent.keyboard('{Escape}');
    // Still running from before, its tab closed.
    await end();
    // Not running: nothing to end.
    await userEvent.click(row('s'), { button: 'right' });
    expect(menuItem('End Session').getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(menuItem('Open'));
    expect(env().editor.activeGroup.active).toBe('session:s');
    // Renamed through the host, which tells of it; not if cancelled.
    answers.set('sessions.rename', null);
    await userEvent.click(row('s'), { button: 'right' });
    await userEvent.click(menuItem('Rename…'));
    await dialog();
    await press('Cancel');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(host('/r').params('sessions.rename')).toEqual([]);
    await userEvent.click(row('s'), { button: 'right' });
    await userEvent.click(menuItem('Rename…'));
    const field = (await dialog()).querySelector('input') as HTMLInputElement;
    expect(field.value).toBe('Fix it');
    await userEvent.clear(field);
    await userEvent.type(field, 'Mine{Enter}');
    await expect
      .poll(() => host('/r').params('sessions.rename').at(-1))
      .toEqual({ id: 's', name: 'Mine' });
    // Open, kept: closed everywhere.
    await end();
    await userEvent.click(stripe('agentSessions'));
  });

  it('has a board of the project’s tasks, whose cards start sessions, show them and end them', async () => {
    closeTabs();
    answers.set('cards.keep', null);
    answers.set('agent.changes', []);
    await userEvent.click(stripe('agentSessions'));
    await userEvent.click(q('button[aria-label="Board"]'));
    expect(env().editor.activeGroup.active).toBe('board:/r');
    await userEvent.click(onBoard('button[aria-label^="New Card"]'));
    await userEvent.type((await dialog()).querySelector('input') as HTMLInputElement, 'Retry');
    await press('Create');
    // Started: its session shows, given the task as its first prompt.
    const card = () => onBoard('[data-card]');
    await expect.poll(card).toBeDefined();
    await userEvent.click(card().querySelector('button') as HTMLElement);
    const tab = env().editor.activeGroup.active as string;
    expect(tab).toMatch(/^session:/);
    const session = tab.slice('session:'.length);
    await expect
      .poll(() => host('/r').params('terminal.open').at(-1))
      .toMatchObject({ key: tab, args: ['--session-id', session, 'Retry'] });
    expect(host('/r').params('cards.keep').at(-1)).toMatchObject({
      cards: [{ title: 'Retry', session }],
    });
    notify('/r', 'sessions.changed', {
      id: session,
      name: 'Retry',
      cwd: '/r/w',
      state: 'done',
      time: 1,
      since: 1,
    });
    // The window follows the session shown, to its worktree, and the board's there too. The
    // session's tab again, from the card.
    await expect.poll(() => workspace.activeId).toBe('/r/w');
    env().editor.activate(env().editor.activeGroup.id, 'board:/r');
    await expect
      .poll(() => card().closest('[data-column]')?.getAttribute('data-column'))
      .toBe('review');
    await userEvent.dblClick(card());
    expect(env().editor.activeGroup.active).toBe(tab);
    // What it changed, in the worktree it's in.
    env().editor.activate(env().editor.activeGroup.id, 'board:/r');
    await expect.poll(card).toBeDefined();
    await userEvent.click(card(), { button: 'right' });
    await userEvent.click(menuItem('Show Changes'));
    expect(workspace.activeId).toBe('/r/w');
    expect(env().editor.activeGroup.active).toContain(session);
    workspace.activate('/r');
    env().editor.activate(env().editor.activeGroup.id, 'board:/r');
    // Done: its agent ended, its tab closed.
    const closed = host('/r').params('terminal.close').length;
    await userEvent.click(card(), { button: 'right' });
    await userEvent.click(menuItem('Done'));
    await expect.poll(() => host('/r').params('terminal.close').length).toBe(closed + 1);
    expect(workspace.keptIn(tab)).toBeUndefined();
    closeTabs();
    answers.delete('cards.keep');
    answers.delete('agent.changes');
    await userEvent.click(stripe('agentSessions'));
    agentSessions.delete(session);
  });

  it('shows what sessions call for: on the status bar, in a balloon, on their tab', async () => {
    closeTabs();
    // Those before, done and seen.
    for (const session of agentSessions.values()) {
      agentSessions.set(session.id, { ...session, state: 'done' });
    }
    const widget = () => q('.cerebro-statusbar__item[data-id="sessions"]');
    notify('/r', 'sessions.changed', {
      id: 'b',
      name: 'Busy',
      cwd: '/r',
      state: 'working',
      time: 0,
    });
    await expect.poll(() => widget().hidden).toBe(false);
    expect(widget().textContent).toBe('1 working');
    await userEvent.hover(widget());
    await expect.poll(tooltipText).toBe('The agent sessions at work, in every open project');
    await userEvent.unhover(widget());
    // Running in its tab, which is closed.
    const opened = host('/r').params('terminal.open').length;
    env().editor.open({ id: 'session:b', title: 'Busy' });
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 1);
    closeTabs();
    // Needing input while its tab doesn't show: a balloon, whose Open shows it.
    notify('/r', 'sessions.changed', {
      id: 'b',
      name: 'Busy',
      cwd: '/r',
      state: 'waiting',
      time: 1,
      last: { tool: 'Bash', text: 'npm test' },
    });
    /** The balloon of the session. */
    const balloon = () =>
      [...document.querySelectorAll<HTMLElement>('.cerebro-balloon')].find(
        (b) => b.querySelector('.cerebro-notification__title')?.textContent === 'Busy',
      );
    await expect.poll(balloon).toBeDefined();
    expect(balloon()?.textContent).toContain('Wants to run: npm test');
    expect(widget().textContent).toBe('1 needs input');
    // The system's told too: the app shows it only while none of its windows is in use.
    expect(calls).toContainEqual(['notify', '/r', 'b', 'Busy', 'Wants to run: npm test']);
    await userEvent.click(
      [...(balloon() as HTMLElement).querySelectorAll<HTMLElement>('button')].find(
        (b) => b.textContent === 'Open',
      ) as HTMLElement,
    );
    expect(env().editor.activeGroup.active).toBe('session:b');
    const dot = () =>
      q('.cerebro-editor-group--active .cerebro-editor-tab--active .playground-agent');
    expect(dot().getAttribute('aria-label')).toBe('Claude is waiting for you');
    // Done while it shows: seen, so no dot, and nothing to count.
    notify('/r', 'sessions.changed', { id: 'b', name: 'Busy', cwd: '/r', state: 'done', time: 2 });
    await expect.poll(dot).toBeNull();
    expect(widget().hidden).toBe(true);
    notify('/r', 'sessions.changed', {
      id: 'b',
      name: 'Busy',
      cwd: '/r',
      state: 'working',
      time: 3,
    });
    await expect.poll(() => widget().hidden).toBe(false);
    // Its background tasks running, counted after its icon.
    const tasks = () =>
      document.querySelector(
        '.cerebro-editor-tab--active .playground-session-icon .playground-tasks',
      );
    expect(tasks()).toBeNull();
    notify('/r', 'sessions.changed', {
      id: 'b',
      name: 'Busy',
      cwd: '/r',
      state: 'working',
      time: 3,
      tasks: ['t1', 't2'],
    });
    await expect.poll(() => tasks()?.textContent).toBe('2');
    expect(tasks()?.getAttribute('title')).toBe('2 background tasks running');
    notify('/r', 'sessions.changed', { id: 'b', name: 'Busy', cwd: '/r', state: 'done', time: 4 });
    closeTabs();
  });

  it('has Follow Session in its header, on by default, turned off and on', async () => {
    await userEvent.click(stripe('agentSessions'));
    const follow = q('button[aria-label="Follow Session"]');
    expect(follow.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(follow);
    await expect.poll(() => follow.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(follow);
    await expect.poll(() => follow.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(stripe('agentSessions'));
  });

  it('shows a session’s terminal or its Chat, from the buttons at its tab row’s end', async () => {
    closeTabs();
    answers.set('sessions.chat', {
      of: 'x',
      revision: 1,
      first: 0,
      from: 0,
      entries: [{ kind: 'reply', id: 'r', text: 'Hello' }],
    });
    notify('/r', 'sessions.changed', { id: 'c', name: 'Chat', cwd: '/r', state: 'done', time: 1 });
    await expect.poll(() => agentSessions.has('c')).toBe(true);
    env().editor.open({ id: 'session:c', title: 'Chat' });
    const button = (label: string) =>
      q(`.cerebro-editor-group--active button[aria-label="${label}"]`);
    await expect.poll(() => button('Terminal').getAttribute('aria-pressed')).toBe('true');
    expect(button('Chat').getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(button('Chat'));
    await expect
      .poll(() => document.querySelector('.playground-chat .cerebro-markdown-text'))
      .not.toBeNull();
    expect(button('Chat').getAttribute('aria-pressed')).toBe('true');
    // A prompt sent from it goes into its agent, as typed in its terminal.
    await userEvent.click(q('.playground-chat__field'));
    await userEvent.keyboard('Go on{Enter}');
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: 'Go on\r' });
    // Its model clicked: Claude Code's list of them is asked for, in the terminal, with the keyboard.
    notify('/r', 'sessions.changed', {
      id: 'c',
      name: 'Chat',
      cwd: '/r',
      state: 'done',
      time: 2,
      model: 'claude-haiku-5-5',
    });
    await expect.poll(() => document.querySelector('.playground-chat__model')).not.toBeNull();
    await userEvent.click(q('.playground-chat__model'));
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: '/model\r' });
    await expect.poll(() => document.querySelector('.playground-chat')).toBeNull();
    const terminal = q('.cerebro-editor-group--active .cerebro-terminal');
    await expect.poll(() => terminal.contains(document.activeElement)).toBe(true);
    // A prompt opened from the tool window shows the Chat, there.
    answers.set('sessions.prompts', [{ id: 'u1', text: 'Hi', time: 1 }]);
    answers.set('sessions.chat', {
      of: 'x',
      revision: 1,
      first: 0,
      from: 0,
      entries: [{ kind: 'prompt', id: 'u1', text: 'Hi', time: 1 }],
    });
    await userEvent.click(stripe('agentSessions'));
    await userEvent.click(row('c').querySelector('.cerebro-tree-row__arrow') as Element);
    // Its prompts come from the host.
    await expect.poll(() => row('prompt:c:u1')).toBeDefined();
    await userEvent.dblClick(row('prompt:c:u1'));
    await expect.poll(() => button('Chat').getAttribute('aria-pressed')).toBe('true');
    await expect.poll(() => document.querySelector('[data-id="u1"]')).not.toBeNull();
    await userEvent.click(stripe('agentSessions'));
    // Left as it was: new tabs show their terminal.
    await userEvent.click(button('Terminal'));
    // A session's Chat, kept as the session changes: what's typed in it stays.
    closeTabs();
    notify('/r', 'sessions.changed', { id: 'k', name: 'Kept', cwd: '/r', state: 'done', time: 1 });
    await expect.poll(() => agentSessions.has('k')).toBe(true);
    env().editor.open({ id: 'session:k', title: 'Kept' });
    await userEvent.click(button('Chat'));
    await userEvent.click(q('.playground-chat__field'));
    await userEvent.keyboard('Half typed');
    notify('/r', 'sessions.changed', {
      id: 'k',
      name: 'Kept',
      cwd: '/r',
      state: 'working',
      time: 2,
    });
    await expect.poll(() => agentSessions.get('k')?.state).toBe('working');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((q('.playground-chat__field') as HTMLTextAreaElement).value).toBe('Half typed');
    // Named (renamed, or a new session's first prompt): its tab takes the name, its Chat kept.
    notify('/r', 'sessions.changed', {
      id: 'k',
      name: 'Fresh',
      cwd: '/r',
      state: 'working',
      time: 3,
    });
    await expect
      .poll(() => q('.cerebro-editor-tab--active .cerebro-editor-tab__title').textContent)
      .toBe('Fresh');
    // Shown again from a list, its Chat's field has the keyboard.
    const panel = document.querySelector('.cerebro-tool-window[data-id="agentSessions"]');
    if (!panel) await userEvent.click(stripe('agentSessions'));
    await userEvent.click(row('k'));
    expect(document.activeElement?.classList.contains('playground-chat__field')).toBe(false);
    await userEvent.dblClick(row('k'));
    await expect
      .poll(() => document.activeElement?.classList.contains('playground-chat__field'))
      .toBe(true);
    if (!panel) await userEvent.click(stripe('agentSessions'));
    expect((q('.playground-chat__field') as HTMLTextAreaElement).value).toBe('Half typed');
    await userEvent.click(button('Terminal'));
    // Another tab has no such buttons.
    closeTabs();
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await expect
      .poll(() => document.querySelector('.cerebro-editor-group button[aria-label="Chat"]'))
      .toBeNull();
    closeTabs();
  });

  it('opens a file a session’s Chat or terminal links to, at its line, if it’s in an open project', async () => {
    closeTabs();
    fileReads('/r/src/linked.ts', 'one\ntwo\nthree\n');
    answers.set('sessions.chat', {
      of: 'x',
      revision: 1,
      first: 0,
      from: 0,
      entries: [{ kind: 'reply', id: 'r', text: '[out](/out/x.ts) [in](src/linked.ts:3)' }],
    });
    notify('/r', 'sessions.changed', { id: 'n', name: 'N', cwd: '/r', state: 'done', time: 1 });
    await expect.poll(() => agentSessions.has('n')).toBe(true);
    env().editor.open({ id: 'session:n', title: 'N' });
    await userEvent.click(q('.cerebro-editor-group--active button[aria-label="Chat"]'));
    const links = () => [
      ...(document
        .querySelector('.playground-chat .cerebro-markdown-text')
        ?.shadowRoot?.querySelectorAll('.cerebro-doc__link') ?? []),
    ];
    await expect.poll(() => links().length).toBe(2);
    const tabs = () => env().editor.groups.flatMap((g) => g.tabs.map((t) => t.id));
    await userEvent.click(links()[0] as Element);
    expect(tabs()).toEqual(['session:n']);
    await userEvent.click(links()[1] as Element);
    expect(tabs()).toEqual(['session:n', '/r/src/linked.ts']);
    await expect.poll(() => q('.cerebro-statusbar').textContent).toContain('3:1');
    env().editor.open({ id: 'session:n', title: 'N' });
    await userEvent.click(q('.cerebro-editor-group--active button[aria-label="Terminal"]'));
    // And a file its terminal names, with a Ctrl+click.
    answers.set('fs.kind', 'file');
    const id = 9001;
    answers.set('terminal.open', { id, buffer: 'src/other.ts:2:3', end: 16 });
    notify('/r', 'sessions.changed', { id: 'o', name: 'O', cwd: '/r', state: 'done', time: 1 });
    env().editor.open({ id: 'session:o', title: 'O' });
    const named = () =>
      [...document.querySelectorAll<HTMLElement>('.cerebro-terminal__row span')].find((span) =>
        span.textContent.startsWith('src/other.ts'),
      );
    await expect.poll(named).toBeDefined();
    await userEvent.hover(named() as Element, { position: { x: 10, y: 5 } });
    await expect.poll(() => document.querySelector('.cerebro-terminal--link')).not.toBeNull();
    await userEvent.click(named() as Element, {
      position: { x: 10, y: 5 },
      modifiers: ['Control'],
    });
    await expect.poll(tabs).toContain('/r/src/other.ts');
    await expect.poll(() => q('.cerebro-statusbar').textContent).toContain('2:3');
    closeTabs();
  });

  it('has the user’s groups: made, named, deleted, sessions moved and started in them', async () => {
    closeTabs();
    let groups: { id: string; name: string }[] = [];
    const tell = () => {
      notify('/r', 'groups.changed', groups);
    };
    answers.set('groups.add', (params: { name: string }) => {
      const group = { id: `g${String(groups.length + 1)}`, name: params.name };
      groups = [...groups, group];
      tell();
      return group;
    });
    answers.set('groups.rename', (params: { id: string; name: string }) => {
      groups = groups.map((g) => (g.id === params.id ? { ...g, name: params.name } : g));
      tell();
      return null;
    });
    answers.set('groups.remove', (params: { id: string }) => {
      groups = groups.filter((g) => g.id !== params.id);
      tell();
      return null;
    });
    answers.set('sessions.group', (params: { id: string; group: string | null }) => {
      const session = agentSessions.get(params.id);
      if (!session) return null;
      const moved: Record<string, unknown> = { ...session };
      delete moved['project'];
      if (params.group === null) delete moved['group'];
      else moved['group'] = params.group;
      notify('/r', 'sessions.changed', moved);
      return moved;
    });
    const grouped = () => host('/r').params('sessions.group');
    await userEvent.click(stripe('agentSessions'));
    /** Move to Group on session s: the items listed. */
    const move = async () => {
      await userEvent.click(row('s'), { button: 'right' });
      await userEvent.click(menuItem('Move to Group…'));
      return popupItems();
    };
    // In none, and no groups: only a new one; cancelled, nothing.
    expect(await move()).toEqual(['New Group…']);
    await userEvent.keyboard('{Enter}');
    await dialog();
    await press('Cancel');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(host('/r').params('groups.add')).toEqual([]);
    expect(grouped()).toEqual([]);
    // Into a new group.
    await move();
    await userEvent.keyboard('{Enter}');
    await userEvent.type(
      (await dialog()).querySelector('input') as HTMLInputElement,
      'Front{Enter}',
    );
    await expect.poll(grouped).toEqual([{ id: 's', group: 'g1' }]);
    await expect.poll(() => agentSessions.get('s')?.group).toBe('g1');
    await expect
      .poll(() => document.querySelector('.cerebro-tree-row[data-key="group:g1"]'))
      .not.toBeNull();
    // In it: out to none; dismissed, nothing.
    expect(await move()).toEqual(['No Group', 'New Group…']);
    await userEvent.keyboard('{Escape}');
    expect(grouped()).toHaveLength(1);
    await move();
    await userEvent.keyboard('{Enter}');
    await expect.poll(grouped).toEqual([
      { id: 's', group: 'g1' },
      { id: 's', group: null },
    ]);
    // Into one there is.
    expect(await move()).toEqual(['Front', 'New Group…']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => grouped().at(-1)).toEqual({ id: 's', group: 'g1' });
    // Several selected: all of them, to where they aren't all already.
    notify('/r', 'sessions.changed', {
      id: 'z',
      name: 'Zed',
      cwd: '/r',
      state: 'done',
      time: 1,
    });
    await expect.poll(() => row('z')).toBeDefined();
    const both = async () => {
      await userEvent.click(row('z'));
      await userEvent.keyboard('{Control>}');
      await userEvent.click(row('s'));
      await userEvent.keyboard('{/Control}');
      await userEvent.click(row('s'), { button: 'right' });
    };
    await both();
    expect(menuItem('Rename…').getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(menuItem('Move to Group…'));
    expect(await popupItems()).toEqual(['Front', 'No Group', 'New Group…']);
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => grouped().slice(-2))
      .toEqual(
        expect.arrayContaining([
          { id: 's', group: 'g1' },
          { id: 'z', group: 'g1' },
        ]),
      );
    await expect.poll(() => agentSessions.get('z')?.group).toBe('g1');
    // Open, a tab each; End Session, those running: not one whose tab hasn't shown, so not started.
    await both();
    await userEvent.click(menuItem('Open'));
    const tabs = () =>
      env()
        .editor.groups.flatMap((g) => g.tabs.map((t) => t.id))
        .filter((t) => t.startsWith('session:'));
    expect(tabs()).toEqual(expect.arrayContaining(['session:s', 'session:z']));
    await both();
    await userEvent.click(menuItem('End Session'));
    await expect.poll(tabs).not.toContain('session:s');
    expect(tabs()).toContain('session:z');
    closeTabs();
    const moved = grouped().length;
    // A group's menu.
    const group = () => row('group:g1');
    await userEvent.click(group(), { button: 'right' });
    expect(await menuItems()).toEqual([
      'New Session',
      'New Group…',
      'Rename Group…',
      'Delete Group',
    ]);
    // New Session in it: put in it before it starts.
    const opened = host('/r').params('terminal.open').length;
    await userEvent.click(menuItem('New Session'));
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 1);
    const started = grouped().at(-1) as { id: string; group: string };
    expect(started.group).toBe('g1');
    expect(env().editor.activeGroup.active).toBe(`session:${started.id}`);
    closeTabs();
    // The toolbar's New Session: in the selected group, or in none.
    await userEvent.click(group());
    await userEvent.click(q('button[aria-label="New Session"]'));
    await expect.poll(() => grouped().length).toBe(moved + 2);
    expect((grouped().at(-1) as { group: string }).group).toBe('g1');
    closeTabs();
    // New Group, cancelled: nothing; made: a group.
    await userEvent.click(group(), { button: 'right' });
    await userEvent.click(menuItem('New Group…'));
    await dialog();
    await press('Cancel');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    await userEvent.click(group(), { button: 'right' });
    await userEvent.click(menuItem('New Group…'));
    await userEvent.type((await dialog()).querySelector('input') as HTMLInputElement, 'Two{Enter}');
    await expect.poll(() => host('/r').params('groups.add').at(-1)).toEqual({ name: 'Two' });
    // Renamed, from its name; cancelled, not.
    await userEvent.click(group(), { button: 'right' });
    await userEvent.click(menuItem('Rename Group…'));
    await dialog();
    await press('Cancel');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(host('/r').params('groups.rename')).toEqual([]);
    await userEvent.click(group(), { button: 'right' });
    await userEvent.click(menuItem('Rename Group…'));
    const field = (await dialog()).querySelector('input') as HTMLInputElement;
    expect(field.value).toBe('Front');
    await userEvent.clear(field);
    await userEvent.type(field, 'Back{Enter}');
    await expect
      .poll(() => host('/r').params('groups.rename'))
      .toEqual([{ id: 'g1', name: 'Back' }]);
    // Deleted.
    for (const id of ['g1', 'g2']) {
      await userEvent.click(row(`group:${id}`), { button: 'right' });
      await userEvent.click(menuItem('Delete Group'));
      await expect.poll(() => host('/r').params('groups.remove').at(-1)).toEqual({ id });
    }
    await expect
      .poll(() => document.querySelector('.cerebro-tree-row[data-key^="group:"]'))
      .toBeNull();
    await userEvent.click(stripe('agentSessions'));
    agentSessions.delete('z');
  });

  it('groups its sessions by status from View Options, and back', async () => {
    await userEvent.click(stripe('agentSessions'));
    await userEvent.click(q('button[aria-label="View Options"]'));
    expect(await menuItems()).toEqual(['Status']);
    await userEvent.click(menuItem('Status'));
    await expect.poll(() => localStorage.getItem('cerebro.sessions.byStatus')).toBe('true');
    await expect
      .poll(() => document.querySelector('.playground-sessions__group')?.textContent)
      .toBeTruthy();
    await userEvent.click(q('button[aria-label="View Options"]'));
    await userEvent.click(menuItem('Status'));
    await expect.poll(() => localStorage.getItem('cerebro.sessions.byStatus')).toBe('false');
    await userEvent.click(stripe('agentSessions'));
  });
});

describe('Local History', () => {
  it('shows the active file’s, from Search Everywhere', async () => {
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await doubleShift();
    await userEvent.keyboard('Show History');
    await expect.poll(popupItems).toContain('Show History');
    await userEvent.keyboard('{Escape}');
  });

  it('has room for its diff, whatever the Git window’s file history looks like', async () => {
    answers.set('history.file', [{ commit: 'c0', time: 0, label: 'Turn 1', put: false }]);
    answers.set('history.text', { text: 'then\n' });
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code), { button: 'right' });
    await menuItems();
    await userEvent.hover(menuItem('Local History'));
    await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    await userEvent.click(menuItem('Show History'));
    const diff = await vi.waitUntil(() =>
      document.querySelector('.playground-history__diff .cerebro-editor-diff'),
    );
    const size = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    expect(size('.playground-history')?.height).toBe(520);
    // All the dialog's width past the versions: 280 and a gap.
    const width = size('.playground-history')?.width as number;
    expect(diff.getBoundingClientRect().width).toBeCloseTo(width - 288, 0);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    answers.delete('history.file');
    answers.delete('history.text');
  });
});

describe('navigation in the editor', () => {
  const b = { path: '/r/src/b.ts', line: 0, column: 0, name: 'a' };
  const active = () => env().editor.activeGroup.active;
  /** Back to c.ts, the caret on its `a`. */
  const onA = async () => {
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}{End}');
    await userEvent.keyboard('{ArrowLeft}'.repeat(6));
  };

  it('shows code vision over a definition: its usages found, or its file annotated, on a click', async () => {
    closeTabs();
    const hash = 'c'.repeat(40);
    const commit = { hash, author: 'Ann', email: 'a@x.org', time: 0, committed: 0, message: 'M' };
    answers.set('lsp.codeVision', [{ name: 'a', line: 1, column: 0, start: 1, end: 1, usages: 2 }]);
    answers.set('git.blame', { lines: [hash, hash, hash], origins: [0, 1, 2], commits: [commit] });
    try {
      env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
      const entry = (kind: string) =>
        vi.waitUntil(() => editorRoot()?.querySelector<HTMLElement>(`[data-entry="${kind}"]`));
      const usages = await entry('usages');
      expect(usages.parentElement?.textContent).toBe('2 usagesAnn');
      // Files changed on disk, an agent's say: asked again.
      const one = { name: 'a', line: 1, column: 0, start: 1, end: 1, usages: 1 };
      answers.set('lsp.codeVision', [one]);
      notify('/r', 'lsp.changed', { worktree: '/r' });
      await expect
        .poll(async () => (await entry('usages')).textContent, { timeout: 3000 })
        .toBe('1 usage');
      await userEvent.click(await entry('usages'));
      await expect
        .poll(() => host('/r').params('index.usages'))
        .toContainEqual({ worktree: '/r', name: 'a' });
      await closeAll();
      await userEvent.click(await entry('author'));
      const annotations = () =>
        [...(editorRoot()?.querySelectorAll('.cerebro-annotation') ?? [])]
          .map((a) => a.textContent)
          .join();
      await expect.poll(annotations).toContain('Ann');
      // Again: closed, as Annotate's toggle is.
      await userEvent.click(await entry('author'));
      await expect.poll(annotations).toBe('');
    } finally {
      answers.delete('lsp.codeVision');
      answers.delete('git.blame');
    }
  });

  it('goes to the declaration from a diff, by its click in a tab, or as a diff window asks', async () => {
    closeTabs();
    const text = 'let c;\nc;\n';
    answers.set('fs.read', { text });
    answers.set('git.diff', { original: 'let b;\n', text });
    answers.set('lsp.definitions', [{ path: '/r/src/declares.ts', line: 1, column: 0 }]);
    const active = () => env().editor.activeGroup.active;
    const asked = { path: '/r/src/reads.ts', text, line: 1, column: 0 };
    try {
      env().editor.open(diffTab('src/reads.ts'));
      const line = () =>
        document
          .querySelector('.cerebro-editor-tab-content--active .cerebro-editor-diff')
          ?.shadowRoot?.querySelectorAll('.cm-diff-b .cm-line')[1];
      await expect.poll(() => line()?.textContent).toBe('c;');
      const at = { position: { x: 10, y: 10 } };
      await userEvent.keyboard('{Control>}');
      await userEvent.click(line() as Element, at);
      await userEvent.keyboard('{/Control}');
      await expect.poll(active).toBe('/r/src/declares.ts');
      expect(host('/r').params('lsp.definitions')).toContainEqual(
        expect.objectContaining({ worktree: '/r', path: asked.path, text, line: 1 }),
      );
      await expect.poll(() => carets.get('/r/src/declares.ts')).toEqual({ line: 1, column: 0 });
      closeTabs();
      annotationDoes({ env: '/r', action: 'navigate', given: ['goToDefinition', 'c', asked] });
      await expect.poll(active).toBe('/r/src/declares.ts');
    } finally {
      for (const answer of ['fs.read', 'git.diff', 'lsp.definitions']) answers.delete(answer);
      closeTabs();
    }
  });

  it('folds what Settings → Code Folding has on as a file first opens, nothing by default', async () => {
    closeTabs();
    answers.set('fs.read', { text: "import a from 'a';\nimport b from 'b';\nlet c;\n" });
    answers.set('lsp.folds', [
      { from: { line: 0, column: 0 }, to: { line: 1, column: 18 }, kind: 'imports' },
    ]);
    const { global } = globalSettings.layers;
    const shown = () =>
      [...(editorRoot()?.querySelectorAll('.cm-line') ?? [])].map((line) => line.textContent);
    try {
      env().editor.open({ id: '/r/src/unfolded.ts', title: 'unfolded.ts' });
      await expect.poll(() => editorRoot()?.querySelector('.cerebro-fold--open')).toBeTruthy();
      expect(shown()).toHaveLength(4);
      global.set('editor.folded.imports', true);
      env().editor.open({ id: '/r/src/folds-first.ts', title: 'folds-first.ts' });
      await expect.poll(shown).toEqual(["import a from 'a';...", 'let c;', '']);
    } finally {
      global.reset('editor.folded.imports');
      answers.delete('lsp.folds');
      answers.delete('fs.read');
      closeTabs();
    }
  });

  it('shows the inlay hints of the kinds Settings → Editor → Inlay Hints has on', async () => {
    closeTabs();
    answers.set('lsp.inlays', [
      { line: 0, column: 0, text: 'T', kind: 'type' },
      { line: 0, column: 0, text: 'P', kind: 'parameter' },
      { line: 0, column: 0, text: 'V', kind: 'value' },
    ]);
    const { global } = globalSettings.layers;
    try {
      env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
      const shown = () =>
        [...(editorRoot()?.querySelectorAll('.cerebro-inlay') ?? [])]
          .map((hint) => hint.textContent)
          .sort()
          .join('');
      await expect.poll(shown).toBe('PTV');
      global.set('editor.inlays.type', false);
      await expect.poll(shown).toBe('PV');
      global.set('editor.inlays.parameter', false);
      global.set('editor.inlays.value', false);
      await expect.poll(shown).toBe('');
    } finally {
      for (const kind of ['type', 'parameter', 'value']) global.reset(`editor.inlays.${kind}`);
      answers.delete('lsp.inlays');
    }
  });

  it('hides code vision’s usages or authors from their menu', async () => {
    closeTabs();
    const hash = 'c'.repeat(40);
    const commit = { hash, author: 'Ann', email: 'a@x.org', time: 0, committed: 0, message: 'M' };
    answers.set('lsp.codeVision', [{ name: 'a', line: 1, column: 0, start: 1, end: 1, usages: 2 }]);
    answers.set('git.blame', { lines: [hash, hash, hash], origins: [0, 1, 2], commits: [commit] });
    try {
      env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
      const entry = (kind: string) =>
        vi.waitUntil(() => editorRoot()?.querySelector<HTMLElement>(`[data-entry="${kind}"]`));
      const line = () => editorRoot()?.querySelector('.cerebro-vision')?.textContent;
      await userEvent.click(await entry('author'), { button: 'right' });
      expect(await menuItems()).toEqual([
        'Hide ‘Code author’ Inlay Hints',
        'Configure Inlay Hints…',
      ]);
      await userEvent.click(menuItem('Hide ‘Code author’ Inlay Hints'));
      await expect.poll(line).toBe('2 usages');
      expect(globalSettings.get('editor.codeVision.author')).toBe(false);
      await userEvent.click(await entry('usages'), { button: 'right' });
      await menuItems();
      await userEvent.click(menuItem('Hide ‘Usages’ Inlay Hints'));
      await expect.poll(line).toBeUndefined();
    } finally {
      for (const kind of ['usages', 'author']) {
        globalSettings.layers.global.reset(`editor.codeVision.${kind}`);
      }
      answers.delete('lsp.codeVision');
      answers.delete('git.blame');
    }
  });

  it('leaves a function’s parameters’ names out, from a hint’s menu', async () => {
    closeTabs();
    const path = '/r/src/padded.ts';
    fileReads(path, "pad('a');\npad('b');\nfill('c');\n");
    answers.set(
      'lsp.inlays',
      [4, 4, 5].map((column, line) => ({ line, column, text: 'text: ', kind: 'parameter' })),
    );
    const { global } = globalSettings.layers;
    global.set('editor.inlays.exclude', 'trim');
    try {
      env().editor.open({ id: path, title: 'padded.ts' });
      const hints = () => [
        ...(editorRoot()?.querySelectorAll<HTMLElement>('.cerebro-inlay') ?? []),
      ];
      await expect.poll(() => hints().length).toBe(3);
      await userEvent.click(hints()[0] as HTMLElement, { button: 'right' });
      expect(await menuItems()).toEqual([
        'Hide Parameter Names of ‘pad’',
        'Hide ‘Parameter names’ Inlay Hints',
        'Hide All Inlay Hints',
        'Configure Inlay Hints…',
      ]);
      await userEvent.click(menuItem('Hide Parameter Names of ‘pad’'));
      await expect.poll(() => hints().map((hint) => hint.dataset['called'])).toEqual(['fill']);
      expect(globalSettings.get('editor.inlays.exclude')).toBe('trim, pad');
    } finally {
      global.reset('editor.inlays.exclude');
      answers.delete('lsp.inlays');
      closeTabs();
    }
  });

  it('hides an inlay hint’s kind, or all of them, from its menu, and goes to the type it names', async () => {
    closeTabs();
    const at = { path: '/r/src/lib.ts', line: 1, column: 2 };
    const links = [{ from: 0, to: 1, at }];
    answers.set('lsp.inlays', [
      { line: 0, column: 0, text: 'T', kind: 'type', links },
      { line: 0, column: 0, text: 'P', kind: 'parameter' },
    ]);
    const { global } = globalSettings.layers;
    try {
      env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
      const hints = () => [
        ...(editorRoot()?.querySelectorAll<HTMLElement>('.cerebro-inlay') ?? []),
      ];
      const shown = () => hints().map((hint) => hint.textContent);
      const type = () => hints().find((hint) => hint.textContent === 'T') as HTMLElement;
      await expect.poll(() => shown().sort()).toEqual(['P', 'T']);
      await userEvent.click(type(), { button: 'right' });
      expect(await menuItems()).toEqual([
        'Hide ‘Types’ Inlay Hints',
        'Hide All Inlay Hints',
        'Configure Inlay Hints…',
      ]);
      await userEvent.click(menuItem('Hide ‘Types’ Inlay Hints'));
      await expect.poll(shown).toEqual(['P']);
      expect(globalSettings.get('editor.inlays.type')).toBe(false);
      await userEvent.click(hints()[0] as HTMLElement, { button: 'right' });
      await menuItems();
      await userEvent.click(menuItem('Configure Inlay Hints…'));
      await expect
        .poll(() => document.querySelector('.cerebro-settings')?.textContent)
        .toContain('Show inlay hints');
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => document.querySelector('.cerebro-settings')).toBeNull();
      await userEvent.click(hints()[0] as HTMLElement, { button: 'right' });
      await menuItems();
      await userEvent.click(menuItem('Hide All Inlay Hints'));
      await expect.poll(shown).toEqual([]);
      // On again, as each kind was.
      global.reset('editor.inlays');
      await expect.poll(shown).toEqual(['P']);
      global.reset('editor.inlays.type');
      await expect.poll(() => shown().length).toBe(2);
      await userEvent.keyboard('{Control>}');
      await userEvent.click(type());
      await userEvent.keyboard('{/Control}');
      await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/lib.ts');
      expect(reveals.get('/r/src/lib.ts')).toMatchObject({ line: 1, column: 2 });
    } finally {
      for (const id of ['', '.type', '.parameter', '.value']) global.reset(`editor.inlays${id}`);
      answers.delete('lsp.inlays');
    }
  });

  it('focuses the editor as it jumps to an open file, not once the file’s read again', async () => {
    closeTabs();
    fileReads('/r/src/jumped.ts', 'const a = 1;\nconst b = 2;\n');
    const to = { ...b, path: '/r/src/jumped.ts', line: 1, column: 6 };
    answers.set('index.definitions', [to]);
    env().editor.open({ id: '/r/src/jumped.ts', title: 'jumped.ts' });
    await expect.poll(() => documentRead('/r/src/jumped.ts')).toBeDefined();
    await onA();
    // Its read as the disk stalls.
    let read: () => void = () => undefined;
    const stalled = new Promise<void>((resolve) => {
      read = resolve;
    });
    fileReads('/r/src/jumped.ts', 'const a = 1;\nconst b = 2;\n', stalled);
    await userEvent.keyboard('{Control>}b{/Control}');
    await expect.poll(active).toBe('/r/src/jumped.ts');
    await expect
      .poll(() => editorRoot()?.activeElement?.classList.contains('cm-content'))
      .toBe(true);
    // The find bar's opened meanwhile, and keeps what's typed.
    await userEvent.keyboard('{Control>}f{/Control}');
    await userEvent.keyboard('Sh');
    read();
    const field = () => editorRoot()?.querySelector<HTMLInputElement>('.cerebro-find__field');
    // There now, as the caret went to the definition.
    await expect.poll(status).toContain('2:7');
    await userEvent.keyboard('ape');
    expect(field()?.value).toBe('Shape');
    expect((documentRead('/r/src/jumped.ts') as EditorDocument).modified.get()).toBe(false);
    await userEvent.keyboard('{Escape}');
    answers.delete('fs.read');
    closeTabs();
  });

  it('goes to a definition, an implementation and a type’s declaration, and finds usages', async () => {
    closeTabs();
    answers.set('index.definitions', [b]);
    await onA();
    await userEvent.keyboard('{Control>}b{/Control}');
    await expect.poll(active).toBe('/r/src/b.ts');
    await closeAll();
    // Go to Implementation and Go to Type Declaration, from the language server.
    answers.set('lsp.implementations', [b]);
    await onA();
    await userEvent.keyboard('{Control>}{Alt>}b{/Alt}{/Control}');
    await expect.poll(active).toBe('/r/src/b.ts');
    await closeAll();
    answers.set('lsp.typeDefinitions', [b]);
    await onA();
    await userEvent.keyboard('{Control>}{Shift>}B{/Shift}{/Control}');
    await expect.poll(active).toBe('/r/src/b.ts');
    await onA();
    // Find Usages: in the Find window, or why there are none, at the caret; Show Usages: in a list.
    await userEvent.keyboard('{Alt>}{F7}{/Alt}');
    await expect
      .poll(() => editorRoot()?.querySelector('.cerebro-hint')?.textContent)
      .toBe('No usages of a');
    answers.set('index.usages', [b]);
    answers.set('fs.lines', [['']]);
    await userEvent.keyboard('{Alt>}{F7}{/Alt}');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe("Usages of 'a' in Project, by name1 usage in 1 file");
    // Again from the window, and from the recent ones, in its place.
    answers.set('index.usages', [b, { ...b, line: 3 }]);
    await userEvent.click(q('[data-command="find.rerun"]'));
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe("Usages of 'a' in Project, by name2 usages in 1 file");
    answers.set('index.usages', [b]);
    const recent = async () => {
      await doubleShift();
      await userEvent.keyboard('Recent Find Usages');
      await expect.poll(popupItems).toContain('Recent Find Usages…');
      await userEvent.keyboard('{Enter}');
      await expect.poll(popupItems).toEqual(['a']);
    };
    await recent();
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe("Usages of 'a' in Project, by name1 usage in 1 file");
    await recent();
    await userEvent.keyboard('{Escape}');
    await onA();
    await userEvent.keyboard('{Control>}{Alt>}{F7}{/Alt}{/Control}');
    // The line as its file, open, has it.
    await expect.poll(popupItems).toEqual(['// /r/src/b.ts']);
    await closeAll();
    answers.delete('index.usages');
  });

  it('runs a package.json’s script from the gutter, in a tab of the Terminal', async () => {
    closeTabs();
    // The others stay as they are: the files open are read again every few seconds.
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text:
        path === '/r/package.json'
          ? '{\n  "scripts": {\n    "build": "tsc"\n  }\n}\n'
          : `// ${path}\nconst a = 1;\n`,
    }));
    env().editor.open({ id: '/r/package.json', title: 'package.json' });
    const mark = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-marker'),
    );
    expect(mark.title).toBe("Run 'build'");
    await userEvent.click(mark);
    const tab = () =>
      [...document.querySelectorAll('.cerebro-tool-window[data-id="terminal"] [role="tab"]')].at(
        -1,
      );
    await expect.poll(() => tab()?.textContent).toBe('build');
    await expect.poll(() => host('/r').params('terminal.open').at(-1)).toMatchObject({ cwd: '/r' });
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: 'npm run build\r' });
    shellsFor('/r').close(shellsFor('/r').active);
    answers.delete('fs.read');
    closeTabs();
  });

  it('runs a test from the gutter, in its file’s tab of the Terminal', async () => {
    closeTabs();
    const text = "import { it } from 'vitest';\nit('adds', () => {});\n\n\n\n\n";
    answers.set('fs.read', { text });
    // With no language server's marks beside them.
    answers.set('lsp.markers', null);
    env().editor.open({ id: '/r/src/sum.test.ts', title: 'sum.test.ts' });
    const mark = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-marker'),
    );
    expect(mark.title).toBe("Run 'adds'");
    await userEvent.click(mark);
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: expect.stringContaining('vitest run src/sum.test.ts:2\r') as string });
    expect(shellsFor('/r').numbers.map((n) => shellsFor('/r').titleOf(n))).toContain('sum.test.ts');
    // By its key, at the caret, which is in none: the file.
    await userEvent.click(editorRoot()?.querySelector('.cm-line') as HTMLElement);
    await userEvent.keyboard('{Control>}{Shift>}{F10}{/Shift}{/Control}');
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: expect.stringMatching(/vitest run src\/sum\.test\.ts\r$/) as string });
    shellsFor('/r').close(shellsFor('/r').active);
    answers.delete('lsp.markers');
    answers.delete('fs.read');
    closeTabs();
  });

  it('goes where a gutter mark says, where a click with Ctrl does, and to a method', async () => {
    // c.ts's editor asks for its gutter marks as it's made, after the answer's set.
    closeTabs();
    answers.set('index.definitions', [b]);
    answers.set('lsp.implementations', [b]);
    answers.set('lsp.markers', [{ line: 1, kind: 'implemented', name: 'a', targets: [b] }]);
    await onA();
    // Ctrl over a name asks whether it has a definition, to show it as a link.
    const asked = host('/r').params('index.definitions').length;
    const line = editorRoot()?.querySelectorAll<HTMLElement>('.cm-line')[1] as HTMLElement;
    await userEvent.keyboard('{Control>}');
    await userEvent.hover(line, { position: { x: 3, y: 3 } });
    await expect.poll(() => host('/r').params('index.definitions').length).toBeGreaterThan(asked);
    await userEvent.keyboard('{/Control}');
    const mark = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-marker'),
    );
    await userEvent.click(mark);
    await expect.poll(active).toBe('/r/src/b.ts');
    // Ctrl+click and Ctrl+Alt+click on the name: the keymap's mouse shortcuts, Go to Declaration
    // and Go to Implementation at the caret the click puts there.
    for (const modifiers of [['Control'], ['Control', 'Alt']] as const) {
      await closeAll();
      await onA();
      const content = editorRoot()?.querySelector<HTMLElement>('.cm-content') as HTMLElement;
      const cursor = (
        editorRoot()?.querySelector('.cm-cursor') as HTMLElement
      ).getBoundingClientRect();
      const box = content.getBoundingClientRect();
      // Away from it first.
      await userEvent.keyboard('{Control>}{Home}{/Control}');
      await userEvent.click(content, {
        position: { x: cursor.left - box.left + 2, y: cursor.top - box.top + cursor.height / 2 },
        modifiers: [...modifiers],
      });
      await expect.poll(active).toBe('/r/src/b.ts');
    }
    // Go to Super Method: where the up marker of the symbol around the caret goes.
    await closeAll();
    answers.set('lsp.structure', [
      {
        name: 'a',
        from: { line: 0, column: 0 },
        to: { line: 2, column: 0 },
        at: { line: 1, column: 0 },
        children: [],
      },
    ]);
    answers.set('lsp.markers', [{ line: 1, kind: 'overrides', name: 'a', targets: [b] }]);
    await onA();
    await userEvent.keyboard('{Control>}u{/Control}');
    await expect.poll(active).toBe('/r/src/b.ts');
    // Next Method: the structure's next symbol after the caret's line.
    await closeAll();
    answers.set('lsp.structure', [
      {
        name: 'z',
        from: { line: 2, column: 0 },
        to: { line: 2, column: 5 },
        at: { line: 2, column: 1 },
        children: [],
      },
    ]);
    await onA();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await expect
      .poll(() => reveals.get('/r/src/c.ts'))
      .toMatchObject({ line: 2, column: 1, scroll: 'centerDown' });
  });

  it('shows the hierarchy of the function or the class at the caret, or says why there’s none', async () => {
    // Call Hierarchy: the Hierarchy tool window, with what calls the function at the caret.
    closeTabs();
    answers.set('lsp.prepareCalls', [
      { name: 'a', kind: 'function', path: '/r/src/c.ts', at: { line: 1, column: 0 }, calls: [] },
    ]);
    answers.set('lsp.incomingCalls', [
      { name: 'z', path: '/r/src/b.ts', at: { line: 0, column: 0 }, calls: [], item: 1 },
    ]);
    await onA();
    await userEvent.keyboard('{Control>}{Alt>}h{/Alt}{/Control}');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe('Callers of a()');
    await expect
      .poll(() => document.querySelectorAll('.cerebro-tree-row').length)
      .toBeGreaterThan(1);
    // Again, in the window there: nothing for no function at the caret.
    answers.set('lsp.prepareCalls', [
      { name: 'b', kind: 'function', path: '/r/src/c.ts', at: { line: 1, column: 0 }, calls: [] },
    ]);
    await onA();
    await userEvent.keyboard('{Control>}{Alt>}h{/Alt}{/Control}');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe('Callers of b()');
    answers.set('lsp.prepareCalls', []);
    await onA();
    await userEvent.keyboard('{Control>}{Alt>}h{/Alt}{/Control}');
    // Why there's none, at the caret.
    const hint = () => editorRoot()?.querySelector('.cerebro-hint')?.textContent;
    await expect.poll(hint).toBe('No function or method at the caret.');
    answers.set('lsp.prepareCalls', null);
    await userEvent.keyboard('{Control>}{Alt>}h{/Alt}{/Control}');
    await expect.poll(hint).toBe('No language server answered.');
    answers.set('lsp.prepareTypes', []);
    await userEvent.keyboard('{Control>}h{/Control}');
    await expect.poll(hint).toBe('No class or interface at the caret.');
    answers.set('lsp.prepareTypes', null);
    await userEvent.keyboard('{Control>}h{/Control}');
    await expect.poll(hint).toBe('No language server answered.');
    answers.set('lsp.prepareMethod', []);
    await userEvent.keyboard('{Control>}{Shift>}H{/Shift}{/Control}');
    await expect.poll(hint).toBe('No method at the caret.');
    // With the keyboard in no editor, as after closing what had it: nowhere to say so.
    await onA();
    await expect.poll(hint).toBeUndefined();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    button.remove();
    const before = host('/r').params('lsp.prepareTypes').length;
    await userEvent.keyboard('{Control>}h{/Control}');
    await expect.poll(() => host('/r').params('lsp.prepareTypes').length).toBe(before + 1);
    expect(hint()).toBeUndefined();
    expect(document.querySelector('.playground-occurrences__title')?.textContent).toBe(
      'Callers of b()',
    );
    // Type Hierarchy, on Ctrl+H, in the same window: the class at the caret.
    answers.set('lsp.prepareTypes', [
      { name: 'Square', kind: 'class', path: '/r/src/c.ts', line: 1, column: 6 },
    ]);
    answers.set('lsp.supertypes', []);
    answers.set('lsp.subtypes', []);
    await onA();
    await userEvent.keyboard('{Control>}h{/Control}');
    await expect
      .poll(() => document.querySelector('.playground-occurrences__title')?.textContent)
      .toBe('Class Square');
  });

  it('shows a definition in a popup, whose Edit Source opens it', async () => {
    closeTabs();
    answers.set('lsp.definitionSpans', [{ ...b, first: 0, last: 0 }]);
    await onA();
    await userEvent.keyboard('{Control>}{Shift>}I{/Shift}{/Control}');
    await vi.waitUntil(() => editorRoot()?.querySelector('.cerebro-quickDef'));
    await userEvent.keyboard('{F4}');
    await expect.poll(active).toBe('/r/src/b.ts');
  });

  it('renames a typo a diff window corrects where it’s declared, and takes a word for right there', async () => {
    const asked = { path: '/r/src/reads.ts', text: 'let speling;\n', line: 0, column: 5 };
    answers.set('lsp.rename', { refused: 'Not that one.' });
    annotationDoes({ env: '/r', action: 'renameTypo', given: [asked, 'spelling'] });
    await expect
      .poll(() => host('/r').params('lsp.rename').at(-1))
      .toEqual({ worktree: '/r', ...asked, name: 'spelling' });
    await expect
      .poll(() =>
        [...document.querySelectorAll('.cerebro-balloon .cerebro-notification__content')].map(
          (said) => said.textContent,
        ),
      )
      .toContain('Not that one.');
    answers.delete('lsp.rename');
    annotationDoes({ env: '/r', action: 'acceptWord', given: ['Speling'] });
    expect(globalSettings.get('editor.spelling.words')).toBe('speling');
    globalSettings.layers.global.reset('editor.spelling.words');
  });

  it('says a diff window’s word has no usages in a notification, with no editor to say it in', async () => {
    closeTabs();
    (document.activeElement as HTMLElement).blur();
    answers.set('lsp.usages', []);
    const asked = { path: '/r/src/reads.ts', text: 'c;\n', line: 0, column: 0 };
    annotationDoes({ env: '/r', action: 'navigate', given: ['findUsages', 'c', asked] });
    await expect
      .poll(() =>
        [...document.querySelectorAll('.cerebro-balloon .cerebro-notification__content')].map(
          (said) => said.textContent,
        ),
      )
      .toContain('No usages of c');
    answers.delete('lsp.usages');
  });
});

describe('review notes', () => {
  const prompt = '1. src/reviewed.ts, line 2:\n> second\nWhy?';
  const sentence = `Review notes on reviewed.ts: please address them.\n\n${prompt}`;

  it('are left in the editor, listed in Review, and sent to a new session in its tab', async () => {
    closeTabs();
    fileReads('/r/src/reviewed.ts', 'first\nsecond\n');
    env().editor.open({ id: '/r/src/reviewed.ts', title: 'reviewed.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}');
    await userEvent.keyboard('{Control>}{Alt>}c{/Alt}{/Control}');
    await userEvent.keyboard('Why{Enter}');
    const cards = () =>
      [...(editorRoot()?.querySelectorAll('.cerebro-note__text') ?? [])].map((c) => c.textContent);
    await expect.poll(cards).toEqual(['Why']);
    const press = (name: string) =>
      userEvent.click(
        [...(editorRoot()?.querySelectorAll('.cerebro-note button') ?? [])].find(
          (b) => b.textContent === name,
        ) as HTMLElement,
      );
    await press('Edit');
    await userEvent.keyboard('{End}?{Enter}');
    await expect.poll(cards).toEqual(['Why?']);
    const icon = () => editorRoot()?.querySelector('.cerebro-noteIcon') as HTMLElement;
    await userEvent.click(icon());
    await expect.poll(cards).toEqual([]);
    await userEvent.click(icon());
    await userEvent.click(stripe('review'));
    const [note] = notesOf('/r') as [ReviewNote];
    await vi.waitUntil(() => row(note.id));
    await userEvent.dblClick(row(note.id));
    await expect
      .poll(() => reveals.get('/r/src/reviewed.ts'))
      .toMatchObject({ line: 1, column: 0 });
    // To a new session: started with it, in its tab.
    await userEvent.click(q('button[aria-label="Session"]'));
    await popupItems();
    await userEvent.keyboard('New Session{Enter}');
    const opened = host('/r').params('terminal.open').length;
    await userEvent.click(q('.playground-review__to .cerebro-dialog__button--primary'));
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 1);
    const session = notesOf('/r')[0]?.sent?.session as string;
    expect(env().editor.activeGroup.active).toBe(`session:${session}`);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({
      args: ['--session-id', session, sentence],
    });
    // Sent again and resolved from its card.
    env().editor.open({ id: '/r/src/reviewed.ts', title: 'reviewed.ts' });
    await vi.waitUntil(() => cards().length === 1);
    await press('Send Again');
    expect(notesOf('/r')[0]?.sent).toBeUndefined();
    // To a session that runs: into its terminal, not a second one of it.
    notify('/r', 'sessions.changed', {
      id: 'tool',
      name: 'Tool',
      cwd: '/r',
      state: 'done',
      time: 9e15,
    });
    await userEvent.click(q('button[aria-label="Session"]'));
    await popupItems();
    await userEvent.keyboard('Tool{Enter}');
    const before = host('/r').params('terminal.open').length;
    env().editor.open(sessionTab('tool'));
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(before + 1);
    env().editor.open({ id: '/r/src/reviewed.ts', title: 'reviewed.ts' });
    const starts = host('/r').params('terminal.open').length;
    await userEvent.click(q('.playground-review__to .cerebro-dialog__button--primary'));
    await expect
      .poll(() => JSON.stringify(host('/r').params('terminal.write').at(-1)))
      .toContain('second');
    expect(host('/r').params('terminal.open')).toHaveLength(starts);
    expect(env().editor.activeGroup.active).toBe('session:tool');
    env().editor.open({ id: '/r/src/reviewed.ts', title: 'reviewed.ts' });
    // It follows its line as the text's edited.
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{Enter}');
    expect(notesOf('/r')[0]?.line).toBe(2);
    await press('Resolve');
    expect(notesOf('/r')).toEqual([]);
    await userEvent.click(stripe('review'));
    closeTabs();
  });
});

describe('bookmarks', () => {
  const linesOf = (worktree: string, path: string) =>
    bookmarkMarks(worktree, path).map((mark) => mark.line);
  const marked = () =>
    [...(editorRoot()?.querySelectorAll('.cerebro-bookmarks .cm-gutterElement') ?? [])].flatMap(
      (element, index) => (element.querySelector('.cerebro-bookmark') ? [index] : []),
    );

  it('are toggled on the caret’s line on F11, shown in the gutter, and listed in their window', async () => {
    // On a file just opened, before its editor has said where its caret is: its first line.
    env().editor.open({ id: '/r/src/marked.ts', title: 'marked.ts' });
    expect(carets.get('/r/src/marked.ts')).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F11', code: 'F11' }));
    expect(linesOf('/r', '/r/src/marked.ts')).toEqual([0]);
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}{F11}');
    expect(linesOf('/r', '/r/src/marked.ts')).toEqual([0, 1]);
    await expect.poll(marked).toEqual([0, 1]);
    // Taken away on F11 again.
    await userEvent.keyboard('{F11}');
    await expect.poll(marked).toEqual([0]);
    // Moved with its line, and kept where it went.
    await userEvent.keyboard('{Control>}{Home}{/Control}{Enter}');
    expect(linesOf('/r', '/r/src/marked.ts')).toEqual([1]);
    await userEvent.click(stripe('bookmarks'));
    await expect
      .poll(() =>
        [...document.querySelectorAll('[aria-label="Bookmarks"] .cerebro-tree-row')].map(
          (r) => r.textContent,
        ),
      )
      // Its line's text, its description.
      .toEqual(['rDefault', 'marked.tssrc', '2:// /r/src/marked.ts']);
    await userEvent.dblClick(row('/r/src/marked.ts:1'));
    await expect.poll(() => reveals.get('/r/src/marked.ts')).toMatchObject({ line: 1, column: 0 });
    // Opened, it's read again: the host's file is as it was, without the line added above, and
    // the bookmark goes up with its line.
    await expect.poll(() => linesOf('/r', '/r/src/marked.ts')).toEqual([0]);
    // A row's menu, for its bookmark.
    await vi.waitUntil(() => row('/r/src/marked.ts:0'));
    await userEvent.click(row('/r/src/marked.ts:0'), { button: 'right' });
    expect(await menuItems()).toEqual(['Rename Bookmark…', 'Assign Mnemonic…', 'Delete Bookmark']);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(stripe('bookmarks'));
    toggleBookmark('/r', { path: '/r/src/marked.ts', line: 0 });
  });

  it('are gone through from the caret’s line by Next and Previous Line Bookmark', async () => {
    /** Find Action's commands named so, of those on. */
    const listed = async (name: string) => {
      await userEvent.click(q('.cerebro-statusbar'));
      await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard(name);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return [...document.querySelectorAll('.cerebro-popup-item__label')]
        .map((label) => label.textContent)
        .filter((label) => label === name);
    };
    const run = async (name: string) => {
      expect(await listed(name)).toEqual([name]);
      await userEvent.keyboard('{Enter}');
    };
    // None: nothing to go to.
    expect(await listed('Next Line Bookmark')).toEqual([]);
    await userEvent.keyboard('{Escape}');
    toggleBookmark('/r', { path: '/r/src/b.ts', line: 1 });
    toggleBookmark('/r', { path: '/r/src/c.ts', line: 0 });
    // From no file: the first.
    for (const group of env().editor.groups) {
      for (const tab of group.tabs) env().editor.close(group.id, tab.id);
    }
    await run('Next Line Bookmark');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/b.ts');
    await expect.poll(() => reveals.get('/r/src/b.ts')).toMatchObject({ line: 1, column: 0 });
    // From the caret's line: the one before it.
    env().editor.open({ id: '/r/src/d.ts', title: 'd.ts' });
    await run('Previous Line Bookmark');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/c.ts');
    await expect.poll(() => carets.get('/r/src/c.ts')?.line).toBe(0);
    expect(await listed('Next Line Bookmark')).toEqual([]);
    await userEvent.keyboard('{Escape}');
    // Show Bookmarks, on Shift+F11: the popup, in the order added.
    await userEvent.keyboard('{Shift>}{F11}{/Shift}');
    // Each by its description, its line's text, once its file's read.
    await expect.poll(popupItems).toEqual(['const a = 1;', '// /r/src/c.ts']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/b.ts');
    toggleBookmark('/r', { path: '/r/src/b.ts', line: 1 });
    toggleBookmark('/r', { path: '/r/src/c.ts', line: 0 });
  });

  it('are gone through in the focused editor’s file alone by Next and Previous Line Bookmark in Editor', async () => {
    /**
     * Runs a command through Find Action, from the focused editor; whether it was listed, on. With
     * Shift, the key is "A", as a keyboard's: an "a" is the editor's Select All (measured: the caret
     * went to the text's end).
     */
    const run = async (name: string) => {
      await userEvent.keyboard('{Control>}{Shift>}A{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard(name);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const listed = [...document.querySelectorAll('.cerebro-popup-item__label')].some(
        (label) => label.textContent === name,
      );
      await userEvent.keyboard(listed ? '{Enter}' : '{Escape}');
      return listed;
    };
    toggleBookmark('/r', { path: '/r/src/a.ts', line: 1 });
    toggleBookmark('/r', { path: '/r/src/b.ts', line: 0 });
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    // On the first line.
    await userEvent.click(await vi.waitUntil(() => code()?.querySelector<HTMLElement>('.cm-line')));
    await expect.poll(() => carets.get('/r/src/a.ts')?.line).toBe(0);
    const recorded = history()?.back.length;
    expect(await run('Next Line Bookmark in Editor')).toBe(true);
    await expect.poll(() => carets.get('/r/src/a.ts')?.line).toBe(1);
    // Not gone to through the history; and no further in this file, b.ts's not its.
    expect(history()?.back.length).toBe(recorded);
    expect(await run('Next Line Bookmark in Editor')).toBe(false);
    expect(env().editor.activeGroup.active).toBe('/r/src/a.ts');
    expect(await run('Previous Line Bookmark in Editor')).toBe(false);
    toggleBookmark('/r', { path: '/r/src/a.ts', line: 1 });
    toggleBookmark('/r', { path: '/r/src/b.ts', line: 0 });
  });
});

describe('the gutter’s menu', () => {
  it('has the bookmarks’ commands, for the line it’s opened on', async () => {
    env().editor.open({ id: '/r/src/g.ts', title: 'g.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}');
    const root = () =>
      document.querySelector(
        '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-code',
      )?.shadowRoot as ShadowRoot;
    const number = (text: string) =>
      [...root().querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')].find(
        (element) => element.textContent === text,
      ) as HTMLElement;
    await userEvent.click(number('2'), { button: 'right' });
    const items = await menuItems();
    expect(items).toContain('Toggle Bookmark');
    expect(items).toContain('Add Mnemonic Bookmark…');
    expect(items).not.toContain('Rename Bookmark…');
    // On that line, not the caret's.
    await userEvent.click(menuItem('Toggle Bookmark'));
    expect(bookmarkMarks('/r', '/r/src/g.ts')).toEqual([{ line: 1, mnemonic: undefined }]);
    await userEvent.click(number('2'), { button: 'right' });
    expect(await menuItems()).toContain('Rename Bookmark…');
    expect(await menuItems()).toContain('Assign Mnemonic…');
    await closeAll();
    toggleBookmark('/r', { path: '/r/src/g.ts', line: 1 });
  });
});

describe('a file’s .editorconfig', () => {
  it('says how it’s indented, is opened from the status bar, and is turned off there', async () => {
    // The others stay as they are, read again with the focus below.
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text: path.endsWith('configured.ts')
        ? 'function f() {\n    one();\n    two();\n}\n'
        : `// ${path}\nconst a = 1;\n`,
    }));
    answers.set('editorconfig.of', {
      file: '/r/.editorconfig',
      indentStyle: 'space',
      indentSize: 3,
    });
    env().editor.open({ id: '/r/src/configured.ts', title: 'configured.ts' });
    const item = () => q('.cerebro-statusbar__item[data-id="indent"]');
    // Over the file's own, 4.
    await expect.poll(() => item().textContent).toBe('3 spaces');
    await userEvent.hover(item());
    await expect.poll(tooltipText).toBe('Indent: 3 spaces (EditorConfig)');
    await userEvent.click(item());
    expect(await menuItems()).toEqual([
      'Configure Indents for TypeScript…',
      'Open .editorconfig',
      'Disable EditorConfig',
    ]);
    // Asked again as the window gets the focus.
    await userEvent.keyboard('{Escape}');
    answers.set('editorconfig.of', { file: '/r/.editorconfig', indentSize: 5 });
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => item().textContent).toBe('5 spaces');
    await userEvent.click(item());
    await userEvent.click(menuItem('Disable EditorConfig'));
    await expect.poll(() => item().textContent).toBe('4 spaces');
    expect(globalSettings.get('editor.editorConfig')).toBe(false);
    globalSettings.layers.global.reset('editor.editorConfig');
    await expect.poll(() => item().textContent).toBe('5 spaces');
    await userEvent.click(item());
    await userEvent.click(menuItem('Open .editorconfig'));
    await expect.poll(() => env().editor.activeGroup.activeTab?.id).toBe('/r/.editorconfig');
    // Closed, for what comes after: its language server's answers are for others.
    for (const file of ['/r/.editorconfig', '/r/src/configured.ts']) {
      env().editor.close(env().editor.activeGroupId, file);
    }
  });

  it('says how it’s written: its line separator, without one, and its lines’ ends as it’s saved', async () => {
    const file = '/r/src/written.ts';
    const plain = '/r/src/plain.ts';
    const saved = () =>
      (host('/r').params('fs.write') as { path: string; text: string }[])
        .filter((write) => write.path === file)
        .at(-1)?.text;
    // As saved, once it is: open files are read again every 2 seconds of the fake clock, which each
    // check of `vi.waitUntil` moves on, so it can come at any line.
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text:
        path === file ? (saved() ?? 'one') : path === plain ? 'one' : `// ${path}\nconst a = 1;\n`,
    }));
    const separator = () => q('.cerebro-statusbar__item[data-id="separator"]').textContent;
    // Its line separator not said: the settings'.
    answers.set('editorconfig.of', { file: '/r/.editorconfig', indentSize: 3 });
    env().editor.open({ id: plain, title: 'plain.ts' });
    await expect.poll(separator).toBe('LF');
    answers.set('editorconfig.of', {
      file: '/r/.editorconfig',
      endOfLine: 'crlf',
      trimTrailingWhitespace: true,
    });
    env().editor.open({ id: file, title: 'written.ts' });
    await expect.poll(separator).toBe('CRLF');
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{End}{/Control}  {Enter}two  ');
    // Not the line being typed in.
    await userEvent.keyboard('{Control>}s{/Control}');
    await expect.poll(saved).toBe('one\r\ntwo  ');
    // Every line, with the keyboard elsewhere, and with the window not the one in use.
    await userEvent.keyboard('!  ');
    q('.cerebro-stripe-button').focus();
    await expect.poll(saved).toBe('one\r\ntwo  !');
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{End}{/Control}?  ');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    await userEvent.keyboard('{Control>}s{/Control}');
    await expect.poll(saved).toBe('one\r\ntwo  !?');
    for (const path of [plain, file]) env().editor.close(env().editor.activeGroupId, path);
  });
});

describe('the sticky lines', () => {
  const root = () =>
    document.querySelector(
      '.cerebro-editor-group--active .cerebro-editor-tab-content--active .cerebro-editor-code',
    )?.shadowRoot;

  // For each: the open files are read again meanwhile, the answers gone after each test.
  beforeEach(() => {
    const lines = Array.from({ length: 100 }, (_, i) => `  line(${String(i)});`);
    const long = (path: string) => path.endsWith('long.ts');
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text: long(path)
        ? ['function long() {', ...lines, '}', ''].join('\n')
        : `// ${path}\nconst a = 1;\n`,
    }));
    answers.set('lsp.structure', ({ path }: { path: string }) =>
      long(path)
        ? [
            {
              name: 'long',
              kind: 'function',
              from: { line: 0, column: 0 },
              to: { line: 101, column: 1 },
              at: { line: 0, column: 9 },
              children: [],
            },
          ]
        : [],
    );
  });

  it('keep a file’s functions at the top as it scrolls, turned off and on from their menus', async () => {
    env().editor.open({ id: '/r/src/long.ts', title: 'long.ts' });
    const line = () => root()?.querySelector<HTMLElement>('.cerebro-sticky__line');
    await vi.waitUntil(() => root()?.textContent.includes('function long'));
    (root()?.querySelector('.cm-scroller') as HTMLElement).scrollTop = 400;
    await expect.poll(() => line()?.textContent).toBe('1function long() {');
    await userEvent.click(line() as HTMLElement, { button: 'right' });
    expect(await menuItems()).toEqual(['Configure Sticky Lines…', 'Disable']);
    await userEvent.click(menuItem('Disable'));
    await expect.poll(line).toBeNull();
    const gutterMenu = async () => {
      await userEvent.click(root()?.querySelector('.cm-gutters') as HTMLElement, {
        button: 'right',
      });
      await menuItems();
      await userEvent.hover(menuItem('Appearance'));
      return vi.waitUntil(() => menuItem('Show Sticky Lines'));
    };
    await userEvent.click(await gutterMenu());
    await expect.poll(() => line()?.textContent).toBe('1function long() {');
    // Beside it, the method separators, off to start with.
    const separated = () => globalSettings.get('editor.methodSeparators');
    expect(separated()).toBe(false);
    for (const on of [true, false]) {
      await gutterMenu();
      await userEvent.click(menuItem('Show Method Separators'));
      expect(separated()).toBe(on);
    }
    // Its page of the settings.
    await userEvent.click(line() as HTMLElement, { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Configure Sticky Lines…'));
    await expect
      .poll(() => document.querySelector('.cerebro-settings')?.textContent)
      .toContain('Maximum number of lines');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-settings')).toBeNull();
  });

  it('and the breadcrumbs say what the caret is in, placed from their menu', async () => {
    const bar = () => root()?.querySelector<HTMLElement>('.cerebro-breadcrumbs');
    const crumb = () => bar()?.querySelector<HTMLElement>('.cerebro-breadcrumbs__crumb');
    const above = () => bar()?.closest('.cm-panels-top') !== null;
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => bar()?.textContent).toBe('long');
    expect(above()).toBe(false);
    const choose = async (label: string, on = crumb()) => {
      await userEvent.click(on as HTMLElement, { button: 'right' });
      expect(await menuItems()).toContain('Appearance');
      await userEvent.hover(menuItem('Appearance'));
      await userEvent.hover(await vi.waitUntil(() => menuItem('Breadcrumbs')));
      await userEvent.click(await vi.waitUntil(() => menuItem(label)));
    };
    await choose('Top');
    await expect.poll(above).toBe(true);
    await choose('Don’t Show');
    await expect.poll(bar).toBeNull();
    // Without them, from the gutter's.
    await choose('Bottom', root()?.querySelector<HTMLElement>('.cm-gutters'));
    await expect.poll(() => bar()?.textContent).toBe('long');
    expect(above()).toBe(false);
  });
});

describe('an editor tab’s menu', () => {
  it('has Bookmarks, for the tab’s file, as IntelliJ’s; none for a tab of no file of its own', async () => {
    const tabMenu = async (id: string) => {
      await userEvent.click(q(`[data-tab="${id}"]`), { button: 'right' });
      if (!(await menuItems()).includes('Bookmarks')) {
        await closeAll();
        return null;
      }
      await userEvent.hover(menuItem('Bookmarks'));
      const menus = () => document.querySelectorAll('.cerebro-menu');
      await expect.poll(() => menus().length).toBe(2);
      return [...(menus()[1] as HTMLElement).querySelectorAll('.cerebro-menu-item__label')].map(
        (label) => label.textContent,
      );
    };
    env().editor.open({ id: '/r/src/h.ts', title: 'h.ts' });
    expect(await tabMenu('/r/src/h.ts')).toEqual(['Toggle Bookmark']);
    await userEvent.click(menuItem('Toggle Bookmark'));
    // The file's, not a line's.
    expect(bookmarkAt('/r', { path: '/r/src/h.ts' })).toEqual({ path: '/r/src/h.ts' });
    expect(await tabMenu('/r/src/h.ts')).toEqual(['Rename Bookmark…', 'Toggle Bookmark']);
    await userEvent.click(menuItem('Toggle Bookmark'));
    expect(bookmarkAt('/r', { path: '/r/src/h.ts' })).toBeUndefined();
    env().editor.close(env().editor.activeGroup.id, '/r/src/h.ts');
    const diff = diffTab('src/h.ts');
    env().editor.open(diff);
    expect(await tabMenu(diff.id)).toBeNull();
    env().editor.close(env().editor.activeGroup.id, diff.id);
  });
});

describe('mnemonic bookmarks', () => {
  it('are toggled on Ctrl+Shift and a digit, shown with it, and gone to on Ctrl and it', async () => {
    localStorage.setItem('cerebro.bookmarks.rewrite', 'false');
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}');
    await userEvent.keyboard('{Control>}{Shift>}3{/Shift}{/Control}');
    await expect
      .poll(() => editorRoot()?.querySelector('.cerebro-bookmark--mnemonic')?.textContent)
      .toBe('3');
    // From another file.
    env().editor.open({ id: '/r/src/b.ts', title: 'b.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}3{/Control}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/c.ts');
    await expect.poll(() => reveals.get('/r/src/c.ts')).toMatchObject({ line: 1, column: 0 });
    // Taken for another line, without asking (as told): the first's gone.
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{Control>}{Shift>}3{/Shift}{/Control}');
    await expect
      .poll(() => bookmarkMarks('/r', '/r/src/c.ts'))
      .toEqual([{ line: 0, mnemonic: '3' }]);
    await userEvent.keyboard('{Control>}{Shift>}3{/Shift}{/Control}');
    await expect.poll(() => bookmarkMarks('/r', '/r/src/c.ts')).toEqual([]);
    localStorage.removeItem('cerebro.bookmarks.rewrite');
  });

  it('are chosen for the caret’s line on Ctrl+F11, said so in the menu, and gone to on Ctrl+Shift+F11', async () => {
    /** Edit → Bookmarks's items. */
    const bookmarksMenu = async () => {
      await userEvent.click(q('.cerebro-menubar__button'));
      // File's menu, then Edit's.
      await menuItems();
      await userEvent.keyboard('{ArrowRight}');
      await expect.poll(menuItems).toContain('Undo');
      await userEvent.hover(menuItem('Bookmarks'));
      const menus = () => document.querySelectorAll('.cerebro-menu');
      await expect.poll(() => menus().length).toBe(2);
      const items = [...(menus()[1] as HTMLElement).querySelectorAll('.cerebro-menu-item__label')];
      const labels = items.map((label) => label.textContent);
      await closeAll();
      return labels;
    };
    // No file: what IntelliJ's keymap calls it; Go to Mnemonic off, none having one.
    for (const group of env().editor.groups) {
      for (const tab of group.tabs) env().editor.close(group.id, tab.id);
    }
    expect(await bookmarksMenu()).toEqual([
      'Toggle Bookmark',
      'Toggle Bookmark Mnemonic…',
      'Previous Line Bookmark',
      'Next Line Bookmark',
      'Show Bookmarks…',
      'Go to Mnemonic…',
    ]);
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    expect(await bookmarksMenu()).toContain('Add Mnemonic Bookmark…');
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}');
    await userEvent.keyboard('{Control>}{F11}{/Control}');
    expect(await dialogText()).toContain('Quickly set');
    await userEvent.keyboard('m');
    await expect
      .poll(() => bookmarkMarks('/r', '/r/src/c.ts'))
      .toEqual([{ line: 1, mnemonic: 'M' }]);
    // With Rename Bookmark and Remove Mnemonic, around Toggle Bookmark, as IntelliJ's.
    expect((await bookmarksMenu()).slice(0, 4)).toEqual([
      'Rename Bookmark…',
      'Toggle Bookmark',
      'Remove Mnemonic',
      'Change Mnemonic…',
    ]);
    // Gone to from another file.
    env().editor.open({ id: '/r/src/b.ts', title: 'b.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Shift>}{F11}{/Shift}{/Control}');
    await expect.poll(popupItems).toEqual(['const a = 1;']);
    await userEvent.keyboard('m');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/c.ts');
    await expect.poll(() => reveals.get('/r/src/c.ts')).toMatchObject({ line: 1, column: 0 });
    // Renamed, then its mnemonic removed, from Find Action.
    const run = async (name: string) => {
      await userEvent.click(q('.cerebro-statusbar'));
      await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard(name);
      await expect
        .poll(() => document.querySelector('.cerebro-popup-item--highlighted')?.textContent)
        .toContain(name);
      await userEvent.keyboard('{Enter}');
    };
    await run('Rename Bookmark');
    await answer('the area');
    await press('OK');
    expect(bookmarksOf('/r')).toEqual([
      { path: '/r/src/c.ts', line: 1, mnemonic: 'M', description: 'the area' },
    ]);
    await run('Remove Mnemonic');
    await expect
      .poll(() => bookmarksOf('/r'))
      .toEqual([{ path: '/r/src/c.ts', line: 1, description: 'the area' }]);
    toggleBookmark('/r', { path: '/r/src/c.ts', line: 1 });
  });
});

describe('file and folder bookmarks', () => {
  it('are toggled on the Project view’s selection, and gone to: a file opened, a folder selected', async () => {
    localStorage.setItem('cerebro.bookmarks.rewrite', 'false');
    answers.set('fs.list', [
      { path: '/r/lib', name: 'lib', kind: 'directory' },
      { path: '/r/d.ts', name: 'd.ts', kind: 'file' },
    ]);
    const before = bookmarksOf('/r');
    // Left as it's found.
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/d.ts')));
    await userEvent.keyboard('{F11}');
    expect(bookmarkAt('/r', { path: '/r/d.ts' })).toEqual({ path: '/r/d.ts' });
    await userEvent.keyboard('{Control>}{Shift>}6{/Shift}{/Control}');
    expect(bookmarkAt('/r', { path: '/r/d.ts' })).toEqual({ path: '/r/d.ts', mnemonic: '6' });
    await userEvent.click(row('/r/lib'));
    await userEvent.keyboard('{Control>}{Shift>}5{/Shift}{/Control}');
    expect(bookmarkAt('/r', { path: '/r/lib' })).toEqual({
      path: '/r/lib',
      folder: true,
      mnemonic: '5',
    });
    // From the editor: the file opened; the folder selected in the Project view.
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}6{/Control}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/d.ts');
    await userEvent.click(stripe('project'));
    expect(document.querySelector('.cerebro-tool-window[data-id="project"]')).toBeNull();
    await userEvent.keyboard('{Control>}5{/Control}');
    await expect.poll(() => row('/r/lib').getAttribute('aria-selected')).toBe('true');
    // Nothing selected there: nothing to bookmark, not the editor's line.
    answers.set('fs.list', [{ path: '/r/e.ts', name: 'e.ts', kind: 'file' }]);
    window.dispatchEvent(new Event('focus'));
    await vi.waitUntil(() => row('/r/e.ts'));
    q('.playground-project .cerebro-tree').focus();
    await userEvent.keyboard('{F11}');
    expect(bookmarksOf('/r')).toHaveLength(before.length + 2);
    // The view's menu, on a row: its Bookmarks, for it.
    await userEvent.click(row('/r/e.ts'), { button: 'right' });
    await userEvent.hover(menuItem('Bookmarks'));
    await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    await userEvent.click(menuItem('Toggle Bookmark'));
    expect(bookmarkAt('/r', { path: '/r/e.ts' })).toEqual({ path: '/r/e.ts' });
    toggleBookmark('/r', { path: '/r/e.ts' });
    toggleBookmark('/r', { path: '/r/d.ts' });
    toggleBookmark('/r', { path: '/r/lib', folder: true });
    expect(bookmarksOf('/r')).toEqual(before);
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
    localStorage.removeItem('cerebro.bookmarks.rewrite');
  });
});

describe('the Project view’s menu', () => {
  it('copies the path of the row it’s opened on; so does the key while the view has the focus', async () => {
    const copied: string[] = [];
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation((text) => {
      copied.push(text);
      return Promise.resolve();
    });
    answers.set('fs.list', [
      { path: '/r/lib', name: 'lib', kind: 'directory' },
      { path: '/r/d.ts', name: 'd.ts', kind: 'file' },
    ]);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const copy = async (key: string, item: string) => {
      await userEvent.click(row(key), { button: 'right' });
      await userEvent.hover(menuItem('Copy Path/Reference…'));
      await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
      await userEvent.click(menuItem(item));
    };
    await vi.waitUntil(() => row('/r/lib'));
    await copy('/r/lib', 'Absolute Path');
    await copy('/r/d.ts', 'Path from Content Root');
    // The key, with d.ts selected there: its, not the active tab's.
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    // A tab's menu: the tab's, the view's focus notwithstanding.
    await userEvent.click(q('[data-tab="/r/src/a.ts"]'), { button: 'right' });
    await userEvent.hover(menuItem('Copy Path/Reference…'));
    await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    await userEvent.click(menuItem('File Name'));
    await expect.poll(() => copied).toEqual(['/r/lib', 'd.ts', '/r/d.ts', 'a.ts']);
    // Nothing selected there: nothing to copy, not the active tab's.
    answers.set('fs.list', [{ path: '/r/e.ts', name: 'e.ts', kind: 'file' }]);
    window.dispatchEvent(new Event('focus'));
    await vi.waitUntil(() => row('/r/e.ts'));
    q('.playground-project .cerebro-tree').focus();
    await userEvent.keyboard('{Control>}{Shift>}C{/Shift}{/Control}');
    expect(copied).toHaveLength(4);
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
  });

  it('finds in the folder it’s opened on, or the file’s', async () => {
    answers.set('fs.list', [
      { path: '/r/lib', name: 'lib', kind: 'directory' },
      { path: '/r/d.ts', name: 'd.ts', kind: 'file' },
    ]);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const directory = () =>
      (document.querySelector('.playground-find__directory') as HTMLInputElement).value;
    await userEvent.click(await vi.waitUntil(() => row('/r/lib')), { button: 'right' });
    await userEvent.click(menuItem('Find in Files…'));
    await expect.poll(directory).toBe('lib');
    await closeAll();
    // The worktree's folder: the whole of it, as IntelliJ's project folder.
    await userEvent.click(await vi.waitUntil(() => row('/r')), { button: 'right' });
    await userEvent.click(menuItem('Find in Files…'));
    await expect.poll(directory).toBe('');
    await closeAll();
    await userEvent.click(await vi.waitUntil(() => row('/r/d.ts')), { button: 'right' });
    await userEvent.click(menuItem('Replace in Files…'));
    await expect.poll(directory).toBe('');
    await userEvent.click(
      [...document.querySelectorAll('.cerebro-popup button')].find(
        (b) => b.textContent === 'In Project',
      ) as HTMLElement,
    );
    await closeAll();
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
  });

  it('annotates the file it’s opened on from its Git submenu, in the file’s editor', async () => {
    const hash = 'b'.repeat(40);
    const commit = { hash, author: 'Grace Hopper', email: 'g@x.org', time: 0, message: 'Second' };
    answers.set('git.blame', { lines: [hash, hash], origins: [0, 1], commits: [commit] });
    answers.set('fs.list', [
      { path: '/r/lib', name: 'lib', kind: 'directory' },
      { path: '/r/e.ts', name: 'e.ts', kind: 'file' },
    ]);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const git = async (key: string) => {
      await userEvent.click(await vi.waitUntil(() => row(key)), { button: 'right' });
      await userEvent.hover(menuItem('Git'));
      await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    };
    // A folder's: none to annotate.
    await git('/r/lib');
    expect(document.querySelectorAll('.cerebro-menu')[1]?.textContent).not.toContain('Annotate');
    await closeAll();
    await git('/r/e.ts');
    await userEvent.click(menuItem('Annotate with Git Blame'));
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/e.ts');
    await expect
      .poll(() =>
        [...(editorRoot()?.querySelectorAll('.cerebro-annotation') ?? [])]
          .map((a) => a.textContent)
          .join(),
      )
      .toContain('Hopper');
    // Beside code vision's, which gives the editor's path.
    expect(host('/r').params('git.blame')).toContainEqual(
      expect.objectContaining({ file: 'e.ts' }),
    );
    // Again: closed.
    await git('/r/e.ts');
    await userEvent.click(menuItem('Annotate with Git Blame'));
    await expect.poll(() => editorRoot()?.querySelector('.cerebro-annotation')).toBeNull();
    env().editor.close(env().editor.activeGroupId, '/r/e.ts');
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
    answers.delete('git.blame');
  });

  it('makes a new file or folder where it’s opened, selected, the file opened', async () => {
    // Each folder's, as made below. Not lib, which the tests after list as holding itself: loaded
    // here, the tree's refresh would go down it forever.
    const folders: Record<string, readonly { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/made', name: 'made', kind: 'directory' },
        { path: '/r/d.ts', name: 'd.ts', kind: 'file' },
      ],
      '/r/made': [
        { path: '/r/made/d.ts', name: 'd.ts', kind: 'file' },
        { path: '/r/made/x', name: 'x', kind: 'directory' },
      ],
      '/r/made/x': [{ path: '/r/made/x/n.ts', name: 'n.ts', kind: 'file' }],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const ask = async (key: string, item: string) => {
      await userEvent.click(await vi.waitUntil(() => row(key)), { button: 'right' });
      await userEvent.hover(menuItem('New'));
      await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
      await userEvent.click(menuItem(item));
      return vi.waitUntil(() => document.querySelector<HTMLElement>('.cerebro-dialog'));
    };
    const error = () => document.querySelector('.cerebro-dialog-field__error')?.textContent;
    // In the folder: a name that's there is taken; one with folders on its way, made.
    const box = await ask('/r/made', 'File…');
    expect(box.textContent).toContain('New File');
    await userEvent.keyboard('d.ts');
    expect(error()).toBe("A file with the name 'd.ts' already exists");
    await userEvent.clear(document.activeElement as HTMLInputElement);
    await userEvent.keyboard('x/n.ts{Enter}');
    await expect.poll(() => host('/r').params('fs.create')).toEqual([{ path: '/r/made/x/n.ts' }]);
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/made/x/n.ts');
    expect(document.querySelector('.playground-project [aria-selected="true"]')?.textContent).toBe(
      'n.ts',
    );
    env().editor.close(env().editor.activeGroupId, '/r/made/x/n.ts');
    // Beside the file; one that can't be made, said so.
    answers.set('fs.create', new Error('EACCES: permission denied'));
    await ask('/r/d.ts', 'Directory…');
    expect(document.querySelector('.cerebro-dialog')?.textContent).toContain('New Directory');
    await userEvent.keyboard('pkg{Enter}');
    await expect
      .poll(() => host('/r').params('fs.create').at(-1))
      .toEqual({ path: '/r/pkg', directory: true });
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Create Directory');
    expect(notifications.all.get(0)?.content).toContain('EACCES');
    await ask('/r/d.ts', 'File…');
    await userEvent.keyboard('e.ts{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Create File');
    answers.delete('fs.create');
    // Cancelled: nothing made.
    const made = host('/r').params('fs.create').length;
    await ask('/r/d.ts', 'File…');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(host('/r').params('fs.create')).toHaveLength(made);
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
  });

  it('makes it beside the editor’s file from elsewhere, else in the worktree', async () => {
    const directory = async () => {
      await userEvent.keyboard('{Control>}{Shift>}A{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard('Directory');
      await userEvent.click(
        await vi.waitUntil(() =>
          [...document.querySelectorAll<HTMLElement>('.cerebro-popup-item')].find(
            (item) =>
              item.querySelector('.cerebro-popup-item__label')?.textContent === 'Directory…',
          ),
        ),
      );
      await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
      await userEvent.keyboard('gen{Enter}');
      await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
      return host('/r').params('fs.create').at(-1);
    };
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    expect(await directory()).toEqual({ path: '/r/src/gen', directory: true });
    // A tab that isn't a file in the worktree: in the worktree.
    env().editor.open({ id: 'untitled-9', title: 'untitled-9' });
    expect(await directory()).toEqual({ path: '/r/gen', directory: true });
    env().editor.close(env().editor.activeGroupId, 'untitled-9');
  });

  it('opens the file selected in the Project view in the right split with Shift+Enter', async () => {
    answers.set('fs.list', [{ path: '/r/a.ts', name: 'a.ts', kind: 'file' }]);
    if (!document.querySelector('.playground-project')) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    await vi.waitUntil(() => row('/r/a.ts'));
    const { editor } = env();
    editor.open({ id: '/r/b.ts', title: 'b.ts' });
    const left = editor.activeGroup;
    const before = editor.groups.length;
    await userEvent.click(row('/r/a.ts'));
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(() => editor.groups.length).toBe(before + 1);
    const right = editor.activeGroup;
    expect([right.active, left.active]).toEqual(['/r/a.ts', '/r/b.ts']);
    // The split there, from the left; from its menu too, but not for a folder.
    editor.activate(left.id, '/r/b.ts');
    await userEvent.click(row('/r/a.ts'), { button: 'right' });
    await userEvent.click(menuItem('Open in Right Split'));
    await expect.poll(() => editor.activeGroupId).toBe(right.id);
    expect(editor.groups).toHaveLength(before + 1);
    await userEvent.click(row('/r'), { button: 'right' });
    expect(await menuItems()).not.toContain('Open in Right Split');
    await userEvent.keyboard('{Escape}');
    editor.close(right.id, '/r/a.ts');
    editor.close(left.id, '/r/b.ts');
    answers.delete('fs.list');
  });

  it('formats the files selected, the status bar saying how far it is until a click stops it', async () => {
    const files = ['f1.ts', 'f2.ts'].map((name) => ({ path: `/r/${name}`, name, kind: 'file' }));
    answers.set('fs.list', ({ path }: { path: string }) => (path === '/r' ? files : []));
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    answers.set('lsp.format', ({ path }: { path: string }) =>
      path === '/r/f1.ts' ? [] : held.then(() => []),
    );
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/f1.ts')));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('/r/f2.ts'));
    await userEvent.keyboard('{/Shift}');
    const item = q('.cerebro-statusbar__item[data-id="tidy"]');
    expect(item.hidden).toBe(true);
    await userEvent.click(row('/r/f2.ts'), { button: 'right' });
    expect(await menuItems()).toEqual(
      expect.arrayContaining(['Reformat Code…', 'Optimize Imports…']),
    );
    await userEvent.keyboard('{Escape}{Control>}{Alt>}l{/Alt}{/Control}');
    await press('Run');
    await expect.poll(() => item.hidden).toBe(false);
    expect(item.textContent).toBe('Reformat Code');
    await userEvent.hover(item);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('1 of 2 files; click to stop');
    await userEvent.click(item);
    answer();
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Reformat Code stopped');
    await expect.poll(() => item.hidden).toBe(true);
    // Over as the pointer rested on it: no tooltip.
    item.dispatchEvent(new PointerEvent('pointerenter', { clientX: 1 }));
    await new Promise((resolve) => setTimeout(resolve, SHOW_DELAY + 100));
    expect(document.querySelector('.cerebro-tooltip')).toBeNull();
    item.dispatchEvent(new PointerEvent('pointerleave'));
    // With Prettier, on its key there.
    answers.set('prettier.format', { refused: 'File f1.ts has unsupported type', skip: true });
    await userEvent.click(row('/r/f1.ts'));
    await userEvent.keyboard('{Control>}{Alt>}{Shift>}p{/Shift}{/Alt}{/Control}');
    await press('Run');
    await expect.poll(() => notifications.all.get(0)?.content).toBe('No files changed, of 1.');
    expect(notifications.all.get(0)?.title).toBe('Reformat Code With Prettier');
    for (const method of ['fs.list', 'lsp.format', 'prettier.format']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('compares the two files selected, or one with another chosen, or with the editor’s', async () => {
    const files = ['a.ts', 'b.ts'].map((name) => ({ path: `/r/${name}`, name, kind: 'file' }));
    answers.set('fs.list', ({ path }: { path: string }) =>
      path === '/r'
        ? [
            { path: '/r/dir', name: 'dir', kind: 'directory' },
            { path: '/r/other', name: 'other', kind: 'directory' },
            ...files,
          ]
        : [],
    );
    answers.set('git.files', ['a.ts', 'b.ts', 'dir/c.d.ts']);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const compared = () => calls.filter((call) => call[0] === 'diff').at(-1)?.[1];
    const from = (path: string) => ({ from: `file:${path}` });
    // Two, with the key: the first on the left.
    await userEvent.click(await vi.waitUntil(() => row('/r/a.ts')));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('/r/b.ts'));
    await userEvent.keyboard('{/Shift}{Control>}d{/Control}');
    await expect
      .poll(compared)
      .toMatchObject({ project: '/r', env: '/r', path: 'b.ts', range: from('/r/a.ts') });
    // One of them a folder: not files to compare.
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('/r/dir'));
    await userEvent.keyboard('{/Control}');
    const last = calls.length;
    await userEvent.keyboard('{Control>}d{/Control}');
    expect(calls.slice(last).filter((call) => call[0] === 'diff')).toEqual([]);
    // Two folders, with the same key: what differs, in the Changes tool window.
    await userEvent.click(row('/r/dir'));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('/r/other'));
    await userEvent.keyboard('d{/Control}');
    await expect
      .poll(() => document.querySelector('.playground-compare__explanation')?.textContent)
      .toBe('Difference Between dir and other');
    await expect
      .poll(() => host('/r').params('git.changes').at(-1))
      .toEqual({ path: '/r', from: 'folders:other:/r/dir' });
    // The window is where the Project view was.
    await userEvent.click(stripe('project'));
    await vi.waitUntil(() => row('/r/a.ts'));
    // One, with another chosen by its name, itself not listed; cancelled, nothing opens.
    const before = calls.length;
    await userEvent.click(row('/r/a.ts'));
    for (const key of ['{Escape}', 'c.d{Enter}']) {
      await userEvent.click(row('/r/a.ts'), { button: 'right' });
      await userEvent.click(menuItem('Compare With…'));
      await vi.waitUntil(() => document.querySelectorAll('.cerebro-popup-item').length === 2);
      expect(fileIcons('.cerebro-popup')).toEqual(['typeScript', 'typeScript']);
      if (key === '{Escape}') {
        await userEvent.keyboard(key);
        await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
        expect(calls.slice(before).filter((call) => call[0] === 'diff')).toEqual([]);
        continue;
      }
      await userEvent.keyboard('c.d');
      await expect.poll(() => document.querySelectorAll('.cerebro-popup-item').length).toBe(1);
      await userEvent.keyboard('{Enter}');
    }
    await expect.poll(compared).toMatchObject({ path: 'dir/c.d.ts', range: from('/r/a.ts') });
    // With the editor's: the selected file on the left.
    const { id: group, active: was } = env().editor.activeGroup;
    env().editor.open({ id: '/r/b.ts', title: 'b.ts' });
    await userEvent.click(row('/r/a.ts'), { button: 'right' });
    await userEvent.click(menuItem('Compare File with Editor'));
    await expect.poll(compared).toMatchObject({ path: 'b.ts', range: from('/r/a.ts') });
    // Itself in the editor: nothing to compare.
    await userEvent.click(row('/r/b.ts'), { button: 'right' });
    expect(await menuItems()).not.toContain('Compare File with Editor');
    await userEvent.keyboard('{Escape}');
    // The files can't be listed: said so.
    answers.set('git.files', new Error('EACCES'));
    await userEvent.click(row('/r/a.ts'), { button: 'right' });
    await userEvent.click(menuItem('Compare With…'));
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Compare Files');
    env().editor.close(group, '/r/b.ts');
    if (was !== undefined) env().editor.activate(group, was);
    for (const method of ['fs.list', 'git.files']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('opens a blank diff, its texts kept as its tab’s closed and opened again', async () => {
    const { id: group, active: was } = env().editor.activeGroup;
    const tab = blankDiffTab();
    env().editor.open(tab);
    const pane = (side: string) =>
      document
        .querySelector('.cerebro-editor-tab-content--active .cerebro-editor-diff')
        ?.shadowRoot?.querySelector(`.cm-diff-${side} .cm-content`) as HTMLElement;
    await expect.poll(() => pane('a')).toBeTruthy();
    await userEvent.click(pane('a'));
    await userEvent.keyboard('one');
    await userEvent.click(pane('b'));
    await userEvent.keyboard('two');
    env().editor.close(group, tab.id);
    env().editor.open(tab);
    await expect.poll(() => (pane('a') as HTMLElement | null)?.textContent).toBe('one');
    expect(pane('b').textContent).toBe('two');
    env().editor.close(group, tab.id);
    if (was !== undefined) env().editor.activate(group, was);
  });

  it('shows two files’ diff as a tab, read again once the other’s edits are saved', async () => {
    const { id: group, active: was } = env().editor.activeGroup;
    const tab = comparisonOf('/r', '/r/x/one..two.ts', '/r/two.ts') as Tab;
    expect(tab.title).toBe('one..two.ts vs two.ts');
    const other = (await documentFor('/r/x/one..two.ts')) as EditorDocument;
    env().editor.open(tab);
    const asked = () =>
      host('/r')
        .params('git.diff')
        .filter((p) => (p as { from?: string }).from === 'file:/r/x/one..two.ts').length;
    await expect.poll(asked).toBeGreaterThan(0);
    other.replace('edited\n');
    const before = asked();
    other.saved();
    await expect.poll(asked).toBeGreaterThan(before);
    // The other way round, in the tab's place, by its toolbar.
    const swap = await vi.waitUntil(() =>
      document.querySelector<HTMLElement>(
        '.cerebro-editor-tab-content--active [data-command="diff.swapSides"]',
      ),
    );
    await userEvent.click(swap);
    const swapped = comparisonOf('/r', '/r/two.ts', '/r/x/one..two.ts') as Tab;
    await expect.poll(() => env().editor.activeGroup.active).toBe(swapped.id);
    expect(env().editor.activeGroup.tabs.map((t) => t.id)).not.toContain(tab.id);
    await expect
      .poll(() => host('/r').params('git.diff').at(-1))
      .toMatchObject({ file: 'x/one..two.ts', from: 'file:/r/two.ts' });
    env().editor.close(group, swapped.id);
    if (was !== undefined) env().editor.activate(group, was);
  });

  it('compares the editor’s selection, or its file, with the clipboard', async () => {
    const { id: group, active: was } = env().editor.activeGroup;
    const read = vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('copied');
    env().editor.open({ id: '/r/clip.ts', title: 'clip.ts' });
    const clip = await vi.waitUntil(() => {
      const shown = code();
      return shown?.textContent.includes('/r/clip.ts') ? shown : undefined;
    });
    const sides = () =>
      [
        ...(document
          .querySelector('.cerebro-dialog .cerebro-editor-diff')
          ?.shadowRoot?.querySelectorAll('.cm-content') ?? []),
      ].map((side) => side.textContent);
    await userEvent.click(clip);
    for (const [keys, text] of [
      ['{Control>}{Home}{/Control}', '// /r/clip.tsconst a = 1;'],
      ['{Control>}{Home}{/Control}{Shift>}{ArrowRight}{ArrowRight}{/Shift}', '//'],
    ] as const) {
      await userEvent.keyboard(keys);
      await userEvent.click(clip, { button: 'right', position: { x: 8, y: 8 } });
      await userEvent.click(menuItem('Compare with Clipboard'));
      await expect.poll(sides).toEqual(['copied', text]);
      expect(document.querySelector('.cerebro-dialog')?.textContent).toContain(
        'Clipboard vs clip.ts',
      );
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    }
    read.mockRestore();
    env().editor.close(group, '/r/clip.ts');
    if (was !== undefined) env().editor.activate(group, was);
  });

  it('lists the TODO comments in their tool window', async () => {
    answers.set('search.todos', { files: [], limited: false });
    await userEvent.click(stripe('todo'));
    const todo = () => document.querySelector('.cerebro-tool-window[data-id="todo"]');
    await expect.poll(() => host('/r').params('search.todos').length).toBeGreaterThan(0);
    await userEvent.click(todo()?.querySelector('[aria-label="Filter TODO Items"]') as Element);
    expect(await menuItems()).toEqual(['Show All', 'TODO', 'FIXME', 'Edit Words…']);
    await userEvent.keyboard('{Escape}');
    // The current file's: of the one shown.
    const tab = [...(todo()?.querySelectorAll('[role="tab"]') ?? [])].find(
      (b) => b.textContent === 'Current File',
    ) as Element;
    await userEvent.click(tab);
    await userEvent.click(stripe('todo'));
    expect(todo()).toBeNull();
    answers.delete('search.todos');
  });

  it('deletes the file or folder it’s opened on to the trash, once asked', async () => {
    // A folder of its own, as the test before: lib, listed as holding itself later, isn't loaded.
    const folders: Record<string, readonly { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/old', name: 'old', kind: 'directory' },
        { path: '/r/gone.ts', name: 'gone.ts', kind: 'file' },
      ],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const trashed = () => calls.filter((call) => call[0] === 'trash');
    // A folder, from the menu: what goes with it said; cancelled, nothing goes.
    await userEvent.click(await vi.waitUntil(() => row('/r/old')), { button: 'right' });
    await userEvent.click(menuItem('Delete…'));
    const box = await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect([...box.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Delete directory "old"?',
      'All files and subdirectories in "old" will be deleted.',
      'You might not be able to fully undo this operation!',
    ]);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    expect(trashed()).toEqual([]);
    // A file open in the editor, with the key: gone from the tree, its tab closed.
    answers.set('fs.read', ({ path }: { path: string }) => {
      if (path === '/r/gone.ts' && trashed().length > 0) throw new Error('ENOENT');
      return { text: `// ${path}\nconst a = 1;\n` };
    });
    answers.set('fs.exists', ({ path }: { path: string }) => path !== '/r/gone.ts');
    env().editor.open({ id: '/r/gone.ts', title: 'gone.ts' });
    await userEvent.click(await vi.waitUntil(() => row('/r/gone.ts')));
    await userEvent.keyboard('{Delete}');
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe('Delete file "gone.ts"?');
    folders['/r'] = [{ path: '/r/old', name: 'old', kind: 'directory' }];
    await userEvent.keyboard('{Enter}');
    await expect.poll(trashed).toEqual([['trash', '/r/gone.ts']]);
    await expect.poll(() => row('/r/gone.ts')).toBeUndefined();
    await expect
      .poll(() => env().editor.activeGroup.tabs.map((t) => t.id))
      .not.toContain('/r/gone.ts');
    // Several, with Ctrl+click: counted by kind, each to the trash.
    folders['/r'] = [
      { path: '/r/old', name: 'old', kind: 'directory' },
      { path: '/r/a.ts', name: 'a.ts', kind: 'file' },
      { path: '/r/b.ts', name: 'b.ts', kind: 'file' },
    ];
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/a.ts')));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('/r/b.ts'));
    await userEvent.keyboard('{/Shift}{Control>}');
    await userEvent.click(row('/r/old'));
    await userEvent.keyboard('{/Control}{Delete}');
    const several = await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect([...several.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Delete 2 files and 1 directory?',
      'All files and subdirectories in the selected directory(s) will be deleted.',
      'You might not be able to fully undo this operation!',
    ]);
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    // A folder with a file in it: the folder's question, as IntelliJ's leaves out what's inside.
    folders['/r/old'] = [{ path: '/r/old/in.ts', name: 'in.ts', kind: 'file' }];
    await userEvent.dblClick(row('/r/old'));
    await userEvent.click(await vi.waitUntil(() => row('/r/old/in.ts')));
    await userEvent.keyboard('{Control>}');
    await userEvent.click(row('/r/old'));
    await userEvent.keyboard('{/Control}{Delete}');
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe(
      'Delete directory "old"?',
    );
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-dialog')).toBeNull();
    await userEvent.click(row('/r/a.ts'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('/r/b.ts'));
    await userEvent.keyboard('{/Shift}{Delete}');
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe('Delete 2 files?');
    folders['/r'] = [{ path: '/r/old', name: 'old', kind: 'directory' }];
    await userEvent.keyboard('{Enter}');
    await expect.poll(trashed).toEqual([
      ['trash', '/r/gone.ts'],
      ['trash', '/r/a.ts'],
      ['trash', '/r/b.ts'],
    ]);
    await expect.poll(() => row('/r/a.ts')).toBeUndefined();
    // One the trash won't take: said so.
    answers.set('shell.trash', new Error('Permission denied'));
    await userEvent.click(await vi.waitUntil(() => row('/r/old')), { button: 'right' });
    await userEvent.click(menuItem('Delete…'));
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Delete');
    expect(notifications.all.get(0)?.content).toBe('Permission denied');
    for (const method of ['shell.trash', 'fs.read', 'fs.exists', 'fs.list']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('deletes what’s selected in the Commit window too, but not from its message', async () => {
    const trashed = () => calls.filter((call) => call[0] === 'trash').map((call) => call[1]);
    const before = trashed().length;
    const box = () => document.querySelector('.cerebro-dialog');
    const list = () => document.querySelector('.playground-changes .cerebro-tree');
    const shownRow = (path: string) =>
      [...(list()?.querySelectorAll<HTMLElement>('.cerebro-tree-row') ?? [])].find((r) =>
        r.getAttribute('data-key')?.endsWith(`:${path}`),
      );
    answers.set('git.changes', [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'one.txt', status: 'untracked' },
      { path: 'two.txt', status: 'untracked' },
      { path: 'was.ts', status: 'deleted' },
    ]);
    if (!list()) await userEvent.click(stripe('commit'));
    await userEvent.click(
      document.querySelector('.playground-changes [aria-label="Refresh"]') as Element,
    );
    await userEvent.click(await vi.waitUntil(() => shownRow('one.txt')));
    // In the message, the key is the text's.
    await userEvent.click(document.querySelector('.playground-commit__message') as Element);
    await userEvent.keyboard('{Delete}');
    expect(box()).toBeNull();
    // A file that's gone already has nothing to delete.
    await userEvent.click(shownRow('was.ts') as Element);
    await userEvent.keyboard('{Delete}');
    expect(box()).toBeNull();
    // Several, with the key.
    await userEvent.click(shownRow('one.txt') as Element);
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(shownRow('two.txt') as Element);
    await userEvent.keyboard('{/Shift}{Delete}');
    await vi.waitUntil(box);
    expect(box()?.querySelector('p')?.textContent).toBe('Delete 2 files?');
    answers.set('git.changes', [{ path: 'src/a.ts', status: 'modified' }]);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => trashed().slice(before)).toEqual(['/r/one.txt', '/r/two.txt']);
    // The list is read again at once, and a tracked file goes the same way, from the menu.
    await expect.poll(() => shownRow('one.txt')).toBeUndefined();
    await userEvent.click(shownRow('src/a.ts') as Element, { button: 'right' });
    await userEvent.click(menuItem('Delete…'));
    await vi.waitUntil(box);
    expect(box()?.querySelector('p')?.textContent).toBe('Delete file "a.ts"?');
    await userEvent.keyboard('{Escape}');
    await expect.poll(box).toBeNull();
    answers.delete('git.changes');
  });

  it('finds the usages of the file or folder it’s opened on, asked before it’s deleted too', async () => {
    const entry = (name: string, kind = 'file') => ({ path: `/r/${name}`, name, kind });
    let entries = [entry('old', 'directory'), entry('a.ts'), entry('b.ts')];
    answers.set('fs.list', ({ path }: { path: string }) => (path === '/r' ? entries : []));
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const title = () =>
      document.querySelector('.cerebro-tool-window[data-id="find"] .playground-occurrences__title')
        ?.textContent;
    const box = () => document.querySelector('.cerebro-dialog');
    const heading = () => document.querySelector('.cerebro-dialog__title')?.textContent;
    const trashed = () => calls.filter((call) => call[0] === 'trash').length;
    const press = (label: string) =>
      userEvent.click(
        [...document.querySelectorAll('.cerebro-dialog button')].find(
          (b) => b.textContent === label,
        ) as Element,
      );
    const before = trashed();
    // None: said so.
    await userEvent.click(await vi.waitUntil(() => row('/r/a.ts')), { button: 'right' });
    await userEvent.click(menuItem('Find Usages'));
    await expect.poll(() => notifications.all.get(0)?.content).toBe('No usages of a.ts');
    // By its key, in the Find window.
    const used = (path: string, line: number) => ({ path, line, column: 0, length: 3 });
    answers.set('lsp.fileUsages', [used('/r/b.ts', 0)]);
    answers.set('fs.lines', [['abc']]);
    await userEvent.click(row('/r/a.ts'));
    await userEvent.keyboard('{Alt>}{F7}{/Alt}');
    await expect.poll(title).toBe("Usages of 'a.ts' in Project1 usage in 1 file");
    // Deleted, it's used: shown instead, or not deleted, or deleted all the same.
    const remove = async () => {
      await userEvent.click(row('/r/a.ts'));
      await userEvent.keyboard('{Delete}');
      await expect.poll(heading).toBe('Delete');
      await press('Delete');
    };
    answers.set('lsp.fileUsages', [used('/r/b.ts', 0), used('/r/c.ts', 0), used('/r/c.ts', 1)]);
    answers.set('fs.lines', [['abc'], ['abc', 'abc']]);
    await remove();
    await expect.poll(heading).toBe('Usages Detected');
    expect(box()?.querySelector('p')?.textContent).toBe(
      "Usages of 'a.ts' in Project: 3 lines in 2 files.",
    );
    await press('View Usages');
    await expect.poll(title).toBe("Usages of 'a.ts' in Project3 usages in 2 files");
    answers.set('lsp.fileUsages', [used('/r/b.ts', 0)]);
    answers.set('fs.lines', [['abc']]);
    await remove();
    await expect.poll(heading).toBe('Usages Detected');
    expect(box()?.querySelector('p')?.textContent).toBe(
      "Usages of 'a.ts' in Project: 1 line in 1 file.",
    );
    await userEvent.keyboard('{Escape}');
    await expect.poll(box).toBeNull();
    expect(trashed()).toBe(before);
    // Of several, those outside them all, a line once, found again from the window.
    answers.set('lsp.fileUsages', [
      used('/r/b.ts', 0),
      used('/r/old/in.ts', 0),
      used('/r/c.ts', 0),
    ]);
    answers.set('fs.lines', [['abc'], ['abc'], ['abc']]);
    await userEvent.click(row('/r/b.ts'));
    await userEvent.keyboard('{Shift>}');
    await userEvent.click(row('/r/old'));
    await userEvent.keyboard('{/Shift}{Delete}');
    await expect.poll(heading).toBe('Delete');
    await press('Delete');
    await expect.poll(heading).toBe('Usages Detected');
    await press('View Usages');
    await expect.poll(title).toBe('Usages of 3 files in Project1 usage in 1 file');
    await userEvent.click(q('[data-command="find.rerun"]'));
    await expect.poll(title).toBe('Usages of 3 files in Project1 usage in 1 file');
    // Not looked for, once unticked; ticked again for the next.
    const ask = async () => {
      await userEvent.click(row('/r/a.ts'));
      await userEvent.keyboard('{Delete}');
      await expect.poll(heading).toBe('Delete');
      await userEvent.click(box()?.querySelector('input') as Element);
    };
    await ask();
    entries = [entry('old', 'directory'), entry('b.ts')];
    await press('Delete');
    await expect.poll(trashed).toBe(before + 1);
    await expect.poll(() => row('/r/a.ts')).toBeUndefined();
    entries = [entry('a.ts')];
    window.dispatchEvent(new Event('focus'));
    await vi.waitUntil(() => row('/r/a.ts'));
    await ask();
    answers.set('lsp.fileUsages', [used('/r/b.ts', 0)]);
    answers.set('fs.lines', [['abc']]);
    await press('Delete');
    await expect.poll(heading).toBe('Usages Detected');
    entries = [];
    await press('Delete Anyway');
    await expect.poll(trashed).toBe(before + 2);
    for (const method of ['lsp.fileUsages', 'fs.lines', 'fs.list']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('renames the file or folder it’s opened on, its tabs following it', async () => {
    // Folders of its own, as the tests before.
    const folders: Record<string, { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/pre', name: 'pre', kind: 'directory' },
        { path: '/r/one.ts', name: 'one.ts', kind: 'file' },
      ],
      '/r/pre': [{ path: '/r/pre/in.ts', name: 'in.ts', kind: 'file' }],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const renamed = () => host('/r').params('fs.rename');
    const field = () => document.querySelector('.cerebro-dialog input') as HTMLInputElement;
    const error = () => document.querySelector('.cerebro-dialog-field__error')?.textContent;
    // A file, from the menu: its name to start with; a sibling's is taken, a path invalid.
    await userEvent.click(await vi.waitUntil(() => row('/r/one.ts')), { button: 'right' });
    await userEvent.click(menuItem('Rename…'));
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect(document.querySelector('.cerebro-dialog-field__label')?.textContent).toBe(
      "Rename file 'one.ts' to:",
    );
    expect(field().value).toBe('one.ts');
    await userEvent.clear(field());
    await userEvent.keyboard('pre');
    expect(error()).toBe('File pre already exists');
    await userEvent.clear(field());
    await userEvent.keyboard('a/b.ts');
    expect(error()).toBe("'a/b.ts' is an invalid file name");
    await userEvent.keyboard('{Escape}');
    expect(renamed()).toEqual([]);
    // A folder with a file open, with the key: the file's tab follows it.
    env().editor.open({ id: '/r/pre/in.ts', title: 'in.ts' });
    // So do what's kept of it: its bookmarks, its notes, and where its caret was.
    toggleBookmark('/r', { path: '/r/pre/in.ts', line: 1 });
    addReviewNote('/r', '/r/pre/in.ts', { line: 1, last: 1, quote: 'const a = 1;' }, 'Why?');
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{End}{/Control}');
    await expect.poll(() => carets.get('/r/pre/in.ts')).toEqual({ line: 2, column: 0 });
    await userEvent.click(await vi.waitUntil(() => row('/r/pre')));
    await userEvent.keyboard('{Shift>}{F6}{/Shift}');
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    expect(document.querySelector('.cerebro-dialog-field__label')?.textContent).toBe(
      "Rename directory 'pre' to:",
    );
    folders['/r'] = [
      { path: '/r/post', name: 'post', kind: 'directory' },
      { path: '/r/one.ts', name: 'one.ts', kind: 'file' },
    ];
    folders['/r/post'] = [{ path: '/r/post/in.ts', name: 'in.ts', kind: 'file' }];
    await userEvent.clear(field());
    await userEvent.keyboard('post{Enter}');
    await expect.poll(renamed).toEqual([{ path: '/r/pre', to: '/r/post' }]);
    await expect
      .poll(() => env().editor.activeGroup.tabs.map((t) => t.id))
      .toContain('/r/post/in.ts');
    expect(env().editor.activeGroup.tabs.map((t) => t.id)).not.toContain('/r/pre/in.ts');
    await expect
      .poll(() => document.querySelector('.playground-project [aria-selected="true"]')?.textContent)
      .toBe('post');
    expect(bookmarkAt('/r', { path: '/r/post/in.ts', line: 1 })).toBeDefined();
    toggleBookmark('/r', { path: '/r/post/in.ts', line: 1 });
    const notes = notesOf('/r').filter(({ text }) => text === 'Why?');
    expect(notes.map(({ path }) => path)).toEqual(['/r/post/in.ts']);
    removeNotes('/r', new Set(notes.map(({ id }) => id)));
    await expect.poll(() => carets.get('/r/post/in.ts')).toEqual({ line: 2, column: 0 });
    env().editor.close(env().editor.activeGroupId, '/r/post/in.ts');
    // A file: what refers to it changed first, as its server says, and saved; one that can't be
    // read, said so. Each file's text is `// <path>` then `const a = 1;`.
    const at = (line: number, column: number) => ({ line, column });
    const edit = { from: at(1, 6), to: at(1, 7), text: 'b' };
    answers.set('lsp.willRename', [
      { path: '/r/src/user.ts', edits: [edit] },
      { path: '/r/src/lost.ts', edits: [edit] },
    ]);
    answers.set('fs.read', ({ path }: { path: string }) => {
      if (path === '/r/src/lost.ts') throw new Error('No such file');
      return { text: `// ${path}\nconst a = 1;\n` };
    });
    await userEvent.click(await vi.waitUntil(() => row('/r/one.ts')), { button: 'right' });
    await userEvent.click(menuItem('Rename…'));
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    // A file's name selected without its extension, as IntelliJ's.
    await expect.poll(() => [field().selectionStart, field().selectionEnd]).toEqual([0, 3]);
    await userEvent.clear(field());
    await userEvent.keyboard('uno.ts{Enter}');
    await expect.poll(renamed).toContainEqual({ path: '/r/one.ts', to: '/r/uno.ts' });
    // The folder's first: its files' references change with it, as IntelliJ's.
    expect(host('/r').params('lsp.willRename')).toEqual([
      { worktree: '/r', path: '/r/pre', to: '/r/post' },
      { worktree: '/r', path: '/r/one.ts', to: '/r/uno.ts' },
    ]);
    expect(host('/r').params('fs.write')).toContainEqual(
      expect.objectContaining({
        path: '/r/src/user.ts',
        text: '// /r/src/user.ts\nconst b = 1;\n',
      }),
    );
    expect(notifications.all.get(0)).toMatchObject({
      title: 'Rename',
      content: 'Not changed: /r/src/lost.ts: No such file',
    });
    for (const method of ['lsp.willRename', 'fs.read']) answers.delete(method);
    // One the host won't rename: said so.
    answers.set('fs.rename', new Error('EACCES: permission denied'));
    await userEvent.click(await vi.waitUntil(() => row('/r/one.ts')), { button: 'right' });
    await userEvent.click(menuItem('Rename…'));
    await vi.waitUntil(() => document.querySelector('.cerebro-dialog'));
    await userEvent.clear(field());
    await userEvent.keyboard('two.ts{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Rename');
    for (const method of ['fs.rename', 'fs.list']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('copies the file or folder selected, and pastes it where asked, once asked', async () => {
    // Folders of its own, as the tests before.
    const folders: Record<string, { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/into', name: 'into', kind: 'directory' },
        { path: '/r/cp.ts', name: 'cp.ts', kind: 'file' },
      ],
      '/r/into': [],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const taken = new Set<string>();
    answers.set('fs.exists', ({ path }: { path: string }) => taken.has(path));
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const copies = () => host('/r').params('fs.copy');
    const dialog = () => document.querySelector('.cerebro-dialog');
    const fields = () => [...document.querySelectorAll<HTMLInputElement>('.cerebro-dialog input')];
    const answer = (label: string) =>
      [...document.querySelectorAll<HTMLElement>('.cerebro-dialog__button')].find(
        (button) => button.textContent === label,
      ) as HTMLElement;
    // A file, with the keys, pasted into a folder: asked where, its name without its extension
    // selected; copied, selected and opened.
    await userEvent.click(await vi.waitUntil(() => row('/r/cp.ts')));
    await userEvent.keyboard('{Control>}c{/Control}');
    await userEvent.click(await vi.waitUntil(() => row('/r/into')));
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe('Copy file /r/cp.ts');
    const [name, directory, open] = fields() as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    expect([name.value, directory.value, open.checked]).toEqual(['cp.ts', '/r/into', true]);
    await expect.poll(() => [name.selectionStart, name.selectionEnd]).toEqual([0, 2]);
    expect(document.activeElement).toBe(name);
    folders['/r/into'] = [{ path: '/r/into/cp.ts', name: 'cp.ts', kind: 'file' }];
    await userEvent.keyboard('{Enter}');
    await expect.poll(copies).toEqual([{ path: '/r/cp.ts', to: '/r/into/cp.ts', over: false }]);
    await expect
      .poll(() => env().editor.activeGroup.tabs.map((t) => t.id))
      .toContain('/r/into/cp.ts');
    env().editor.close(env().editor.activeGroupId, '/r/into/cp.ts');
    // There already: asked, and skipped; then gone over.
    taken.add('/r/into/cp.ts');
    const paste = async () => {
      await userEvent.click(await vi.waitUntil(() => row('/r/into/cp.ts')), { button: 'right' });
      await userEvent.click(menuItem('Paste'));
      await vi.waitUntil(dialog);
      await userEvent.click(fields()[2] as HTMLInputElement);
      await userEvent.keyboard('{Enter}');
      await vi.waitUntil(() =>
        document.querySelector('.cerebro-dialog p')?.textContent.startsWith('File'),
      );
    };
    await paste();
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe(
      "File 'cp.ts' already exists in directory '/r/into'",
    );
    await userEvent.click(answer('Skip'));
    await paste();
    await userEvent.click(answer('Overwrite'));
    await expect.poll(() => copies().length).toBe(2);
    expect(copies()[1]).toEqual({ path: '/r/cp.ts', to: '/r/into/cp.ts', over: true });
    expect(env().editor.activeGroup.tabs.map((t) => t.id)).not.toContain('/r/into/cp.ts');
    // A folder, from the menu, into the worktree under another name: no Open in editor.
    await userEvent.click(await vi.waitUntil(() => row('/r/into')), { button: 'right' });
    await userEvent.click(menuItem('Copy'));
    await userEvent.click(await vi.waitUntil(() => row('/r/cp.ts')), { button: 'right' });
    await userEvent.click(menuItem('Paste'));
    await vi.waitUntil(dialog);
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe('Copy directory /r/into');
    expect(fields().map((field) => field.value)).toEqual(['into', '/r']);
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('onto{Enter}');
    await expect.poll(() => copies().length).toBe(3);
    expect(copies()[2]).toEqual({ path: '/r/into', to: '/r/onto', over: false });
    // Onto itself: nothing; one the host won't copy: said so.
    await userEvent.click(await vi.waitUntil(() => row('/r/into')));
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.clear(fields()[1] as HTMLInputElement);
    await userEvent.keyboard('/r{Enter}');
    await expect.poll(dialog).toBeNull();
    // Out of the worktree: copied, not looked for in the view.
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.clear(fields()[1] as HTMLInputElement);
    await userEvent.keyboard('/elsewhere/{Enter}');
    await expect.poll(() => copies().length).toBe(4);
    expect(copies()[3]).toEqual({ path: '/r/into', to: '/elsewhere/into', over: false });
    answers.set('fs.copy', new Error('EACCES: permission denied'));
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Copy');
    expect(copies()).toHaveLength(5);
    for (const method of ['fs.copy', 'fs.list', 'fs.exists']) answers.delete(method);
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('cuts the file or folder selected, and moves it where asked on Paste, once asked', async () => {
    // Folders of its own, as the tests before.
    const folders: Record<string, { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/away', name: 'away', kind: 'directory' },
        { path: '/r/mv.ts', name: 'mv.ts', kind: 'file' },
      ],
      '/r/away': [],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const taken = new Set<string>();
    answers.set('fs.exists', ({ path }: { path: string }) => taken.has(path));
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    // The renames of the tests before left out.
    const before = host('/r').params('fs.rename').length;
    const moves = () => host('/r').params('fs.rename').slice(before);
    const asked = host('/r').params('lsp.willRename').length;
    const referred = () => host('/r').params('lsp.willRename').slice(asked);
    const dialog = () => document.querySelector('.cerebro-dialog');
    const fields = () => [...document.querySelectorAll<HTMLInputElement>('.cerebro-dialog input')];
    const error = () => document.querySelector('.cerebro-dialog-field__error')?.textContent;
    const answer = (label: string) =>
      [...document.querySelectorAll<HTMLElement>('.cerebro-dialog__button')].find(
        (button) => button.textContent === label,
      ) as HTMLElement;
    const tabs = () => env().editor.activeGroup.tabs.map((t) => t.id);
    // A file open in the editor, with the keys, into a folder: asked where, the folder's name
    // selected; what refers to it changed, moved, its tab following it, opened.
    env().editor.open({ id: '/r/mv.ts', title: 'mv.ts' });
    answers.set('lsp.willRename', []);
    await userEvent.click(await vi.waitUntil(() => row('/r/mv.ts')));
    await userEvent.keyboard('{Control>}x{/Control}');
    await userEvent.click(await vi.waitUntil(() => row('/r/away')));
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toBe('Move');
    expect(document.querySelector('.cerebro-dialog p')?.textContent).toBe('Move file /r/mv.ts');
    const [directory, references, open] = fields() as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    expect([directory.value, references.checked, open.checked]).toEqual(['/r/away', true, true]);
    await expect.poll(() => [directory.selectionStart, directory.selectionEnd]).toEqual([3, 7]);
    folders['/r'] = [{ path: '/r/away', name: 'away', kind: 'directory' }];
    folders['/r/away'] = [{ path: '/r/away/mv.ts', name: 'mv.ts', kind: 'file' }];
    await userEvent.click(answer('Refactor'));
    await expect.poll(moves).toEqual([{ path: '/r/mv.ts', to: '/r/away/mv.ts' }]);
    expect(referred()).toEqual([{ worktree: '/r', path: '/r/mv.ts', to: '/r/away/mv.ts' }]);
    await expect.poll(tabs).toContain('/r/away/mv.ts');
    expect(tabs()).not.toContain('/r/mv.ts');
    // Pasted once: no more.
    await userEvent.click(await vi.waitUntil(() => row('/r/away')));
    await userEvent.keyboard('{Control>}v{/Control}');
    expect(dialog()).toBeNull();
    // Where it is already: said so, and kept open.
    await userEvent.click(await vi.waitUntil(() => row('/r/away/mv.ts')), { button: 'right' });
    await userEvent.click(menuItem('Cut'));
    await userEvent.click(await vi.waitUntil(() => row('/r/away')), { button: 'right' });
    await userEvent.click(menuItem('Paste'));
    await vi.waitUntil(dialog);
    await userEvent.keyboard('{Enter}');
    await expect.poll(error).toBe('Already in this directory. Choose another one.');
    expect(dialog()).not.toBeNull();
    // Over a file of its name, without its references: asked, and gone over.
    await userEvent.clear(fields()[0] as HTMLInputElement);
    expect(error()).toBe('');
    await userEvent.keyboard('/r');
    await userEvent.click(fields()[1] as HTMLInputElement);
    await userEvent.click(fields()[2] as HTMLInputElement);
    taken.add('/r/mv.ts');
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() =>
      document.querySelector('.cerebro-dialog p')?.textContent.startsWith('File'),
    );
    expect(document.querySelector('.cerebro-dialog__title')?.textContent).toBe('Move');
    await userEvent.click(answer('Overwrite'));
    await expect.poll(() => moves().length).toBe(2);
    expect(moves()[1]).toEqual({ path: '/r/away/mv.ts', to: '/r/mv.ts', over: true });
    expect(referred()).toHaveLength(1);
    env().editor.close(env().editor.activeGroupId, '/r/mv.ts');
    // Skipped: not moved. A folder: not asked about; one the host won't move: said so.
    folders['/r'] = [
      { path: '/r/away', name: 'away', kind: 'directory' },
      { path: '/r/mv.ts', name: 'mv.ts', kind: 'file' },
    ];
    folders['/r/away'] = [];
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/mv.ts')));
    await userEvent.keyboard('{Control>}x{/Control}');
    await userEvent.click(await vi.waitUntil(() => row('/r/away')));
    taken.add('/r/away/mv.ts');
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() =>
      document.querySelector('.cerebro-dialog p')?.textContent.startsWith('File'),
    );
    await userEvent.click(answer('Skip'));
    expect(moves()).toHaveLength(2);
    // Cancelled: kept to paste again; out of the worktree: moved, not looked for in the view.
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.keyboard('{Escape}');
    await expect.poll(dialog).toBeNull();
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('/elsewhere{Enter}');
    await expect.poll(() => moves().length).toBe(3);
    expect(moves()[2]).toEqual({ path: '/r/mv.ts', to: '/elsewhere/mv.ts' });
    answers.set('fs.rename', new Error('EEXIST: already exists'));
    await userEvent.click(await vi.waitUntil(() => row('/r/away')));
    await userEvent.keyboard('{Control>}x{/Control}');
    await userEvent.click(await vi.waitUntil(() => row('/r/mv.ts')));
    await userEvent.keyboard('{Control>}v{/Control}');
    await vi.waitUntil(dialog);
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('/r/other{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Move');
    expect(moves()[3]).toEqual({ path: '/r/away', to: '/r/other/away' });
    for (const method of ['fs.rename', 'fs.list', 'fs.exists', 'lsp.willRename']) {
      answers.delete(method);
    }
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('copies or moves every file and folder selected, asking for each name taken, or once for all', async () => {
    // The tests before's notifications left out.
    notifications.clear();
    const folders: Record<string, { path: string; name: string; kind: string }[]> = {
      '/r': [
        { path: '/r/into', name: 'into', kind: 'directory' },
        { path: '/r/more', name: 'more', kind: 'directory' },
        { path: '/r/a.ts', name: 'a.ts', kind: 'file' },
        { path: '/r/b.ts', name: 'b.ts', kind: 'file' },
      ],
      '/r/into': [],
      '/r/more': [],
    };
    answers.set('fs.list', ({ path }: { path: string }) => folders[path] ?? []);
    const taken = new Set(['/r/into/a.ts', '/r/into/b.ts']);
    answers.set('fs.exists', ({ path }: { path: string }) => taken.has(path));
    answers.set('lsp.willRename', []);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const copied = host('/r').params('fs.copy').length;
    const copies = () => host('/r').params('fs.copy').slice(copied);
    const renamed = host('/r').params('fs.rename').length;
    const moves = () => host('/r').params('fs.rename').slice(renamed);
    const dialog = () => document.querySelector('.cerebro-dialog');
    const said = () => document.querySelector('.cerebro-dialog p')?.textContent;
    const fields = () => [...document.querySelectorAll<HTMLInputElement>('.cerebro-dialog input')];
    const answer = async (label: string) => {
      await vi.waitUntil(() => said()?.startsWith('File'));
      await userEvent.click(
        [...document.querySelectorAll<HTMLElement>('.cerebro-dialog__button')].find(
          (button) => button.textContent === label,
        ) as HTMLElement,
      );
    };
    const tabs = () => env().editor.activeGroup.tabs.map((t) => t.id);
    /** Selects the rows, the first clicked and the others Ctrl+clicked, and presses the key. */
    const keep = async (key: 'c' | 'x', ...paths: string[]) => {
      await userEvent.click(await vi.waitUntil(() => row(paths[0] as string)));
      await userEvent.keyboard('{Control>}');
      for (const path of paths.slice(1)) await userEvent.click(row(path));
      await userEvent.keyboard(`${key}{/Control}`);
    };
    const paste = async (on: string) => {
      await userEvent.click(await vi.waitUntil(() => row(on)));
      await userEvent.keyboard('{Control>}v{/Control}');
      await vi.waitUntil(dialog);
    };
    // Two files into a folder with both: no name asked, nothing opened to start with; skipped for
    // all, then gone over for all, and the first opened.
    await keep('c', '/r/a.ts', '/r/b.ts');
    await paste('/r/into');
    expect(said()).toBe('Copy specified files');
    expect(fields().map((field) => [field.value, field.checked])).toEqual([
      ['/r/into', false],
      ['on', false],
    ]);
    expect(document.activeElement).toBe(fields()[0]);
    await userEvent.keyboard('{Enter}');
    await answer('Skip for all');
    await expect.poll(dialog).toBeNull();
    expect(copies()).toEqual([]);
    await paste('/r/into');
    await userEvent.click(fields()[1] as HTMLInputElement);
    await userEvent.keyboard('{Enter}');
    await answer('Overwrite for all');
    await expect.poll(() => copies().length).toBe(2);
    expect(copies()).toEqual([
      { path: '/r/a.ts', to: '/r/into/a.ts', over: true },
      { path: '/r/b.ts', to: '/r/into/b.ts', over: true },
    ]);
    await expect.poll(tabs).toContain('/r/into/a.ts');
    expect(tabs()).not.toContain('/r/into/b.ts');
    env().editor.close(env().editor.activeGroupId, '/r/into/a.ts');
    // A folder and a file, where they are: nothing copied.
    await keep('c', '/r/into', '/r/a.ts');
    await paste('/r/b.ts');
    expect(said()).toBe('Copy specified files and directories');
    await userEvent.keyboard('{Enter}');
    await expect.poll(dialog).toBeNull();
    expect(copies()).toHaveLength(2);
    await keep('c', '/r/into', '/r/more');
    await paste('/r/b.ts');
    expect(said()).toBe('Copy specified directories');
    await userEvent.keyboard('{Escape}');
    await expect.poll(dialog).toBeNull();
    // Moved: all skipped, so still cut; then the first gone over, the second skipped, and opened.
    await keep('x', '/r/a.ts', '/r/b.ts');
    await paste('/r/into');
    expect(said()).toBe('Move specified files');
    await userEvent.keyboard('{Enter}');
    await answer('Skip for all');
    await expect.poll(dialog).toBeNull();
    expect(moves()).toEqual([]);
    await paste('/r/into');
    await userEvent.keyboard('{Enter}');
    await answer('Overwrite');
    await answer('Skip');
    await expect.poll(tabs).toContain('/r/into/a.ts');
    expect(moves()).toEqual([{ path: '/r/a.ts', to: '/r/into/a.ts', over: true }]);
    env().editor.close(env().editor.activeGroupId, '/r/into/a.ts');
    // Pasted once.
    await userEvent.click(row('/r/into'));
    await userEvent.keyboard('{Control>}v{/Control}');
    expect(dialog()).toBeNull();
    // One where it's going already stays; folders, not opened, the host refusing the first.
    folders['/r'] = [
      { path: '/r/into', name: 'into', kind: 'directory' },
      { path: '/r/more', name: 'more', kind: 'directory' },
      { path: '/r/b.ts', name: 'b.ts', kind: 'file' },
    ];
    folders['/r/into'] = [{ path: '/r/into/c.ts', name: 'c.ts', kind: 'file' }];
    window.dispatchEvent(new Event('focus'));
    // Opened, if it isn't yet.
    await userEvent.click(await vi.waitUntil(() => row('/r/into')));
    await userEvent.keyboard('{ArrowRight}');
    await keep('x', '/r/into/c.ts', '/r/b.ts');
    await paste('/r/more');
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('/r');
    await userEvent.click(fields()[2] as HTMLInputElement);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => moves().length).toBe(2);
    expect(moves()[1]).toEqual({ path: '/r/into/c.ts', to: '/r/c.ts' });
    await keep('x', '/r/into', '/r/b.ts');
    await paste('/r/more');
    expect(said()).toBe('Move specified elements');
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('/r{Enter}');
    await expect
      .poll(() => document.querySelector('.cerebro-dialog-field__error')?.textContent)
      .toBe('Already in this directory. Choose another one.');
    await userEvent.keyboard('{Escape}');
    await expect.poll(dialog).toBeNull();
    // The first folder moved, the second refused.
    answers.set('fs.rename', ({ path }: { path: string }) => {
      if (path === '/r/more') throw new Error('EACCES: permission denied');
    });
    await keep('x', '/r/into', '/r/more');
    await paste('/r/b.ts');
    expect(said()).toBe('Move specified directories');
    await userEvent.clear(fields()[0] as HTMLInputElement);
    await userEvent.keyboard('/elsewhere{Enter}');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Move');
    expect(moves().slice(2)).toEqual([
      { path: '/r/into', to: '/elsewhere/into' },
      { path: '/r/more', to: '/elsewhere/more' },
    ]);
    for (const method of ['fs.rename', 'fs.list', 'fs.exists', 'lsp.willRename']) {
      answers.delete(method);
    }
    if (!shown) await userEvent.click(stripe('project'));
  });

  it('opens the file or folder it’s opened on in the file manager', async () => {
    answers.set('fs.list', [{ path: '/r/lib', name: 'lib', kind: 'directory' }]);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    await userEvent.click(await vi.waitUntil(() => row('/r/lib')), { button: 'right' });
    await userEvent.hover(menuItem('Open In'));
    await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    await userEvent.click(menuItem('File Manager'));
    expect(calls.at(-1)).toEqual(['reveal', '/r/lib']);
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
  });

  it('shows the Local History of the file or the folder it’s opened on', async () => {
    answers.set('fs.list', [
      { path: '/r/lib', name: 'lib', kind: 'directory' },
      { path: '/r/d.ts', name: 'd.ts', kind: 'file' },
    ]);
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    const history = async (key: string) => {
      await userEvent.click(await vi.waitUntil(() => row(key)), { button: 'right' });
      await userEvent.hover(menuItem('Local History'));
      await expect.poll(() => document.querySelectorAll('.cerebro-menu').length).toBe(2);
    };
    const asked: unknown[] = [];
    answers.set('history.file', (params: unknown) => {
      asked.push(params);
      return [];
    });
    await history('/r/lib');
    await userEvent.click(menuItem('Show History'));
    await expect.poll(() => asked).toEqual([{ path: '/r', file: 'lib' }]);
    await closeAll();
    await history('/r/d.ts');
    await userEvent.click(menuItem('Show History'));
    await expect
      .poll(() => asked)
      .toEqual([
        { path: '/r', file: 'lib' },
        { path: '/r', file: 'd.ts' },
      ]);
    answers.delete('history.file');
    await closeAll();
    if (!shown) await userEvent.click(stripe('project'));
    answers.delete('fs.list');
  });
});

describe('errors and warnings', () => {
  it('mark the file’s tab, and show in the Problems tool window from the editor’s counts', async () => {
    answers.set('lsp.problems', [
      {
        from: { line: 1, column: 2 },
        to: { line: 1, column: 3 },
        severity: 'error',
        message: "Cannot find name 'z'.",
      },
    ]);
    env().editor.open({ id: '/r/src/e.ts', title: 'e.ts' });
    const count = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-problems__count'),
    );
    expect(q('[data-tab="/r/src/e.ts"] .cerebro-editor-tab__title--errors')).not.toBeNull();
    await userEvent.click(count);
    const window = () => q('.cerebro-tool-window[data-id="problems"]');
    await expect.poll(() => window().textContent).toContain("Cannot find name 'z'.:2");
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await expect.poll(() => window().textContent).not.toContain("Cannot find name 'z'.");
    env().editor.open({ id: '/r/src/e.ts', title: 'e.ts' });
    await userEvent.dblClick(await vi.waitUntil(() => row("#error:1:2:Cannot find name 'z'.")));
    // Gone to, the editor focused.
    await expect.poll(() => editorRoot()?.activeElement).toBe(code());
    expect(env().editor.activeGroup.active).toBe('/r/src/e.ts');
    // The preview underlines the file's problems, asked of its server as the tab asks.
    const preview = window().querySelector('[aria-label="Open Editor Preview"]') as HTMLElement;
    await userEvent.click(preview);
    await userEvent.click(row("#error:1:2:Cannot find name 'z'."));
    await expect
      .poll(
        () =>
          window()
            .querySelector('.playground-problems__preview .cerebro-editor-code')
            ?.shadowRoot?.querySelectorAll('.cerebro-problem--error').length,
      )
      .toBe(1);
    await userEvent.click(preview);
  });
});

describe('context actions', () => {
  it('list a fix at the caret with Alt+Enter, and make the one chosen in the editor', async () => {
    answers.set('lsp.contextActions', [
      {
        title: 'Declare z',
        edits: [{ from: { line: 1, column: 0 }, to: { line: 1, column: 0 }, text: 'let z;\n' }],
      },
    ]);
    env().editor.open({ id: '/r/src/f.ts', title: 'f.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
    expect(await popupItems()).toEqual(['Declare z']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => code()?.textContent).toContain('let z;const a = 1;');
    await expect.poll(() => editorRoot()?.activeElement).toBe(code());
    expect(host('/r').params('lsp.contextActions')).toContainEqual(
      expect.objectContaining({ worktree: '/r', path: '/r/src/f.ts' }),
    );
  });

  it('rename a name declared with a typo in it, in every file', async () => {
    answers.set('lsp.contextActions', []);
    answers.set('fs.read', { text: 'const helo = 1;\n' });
    const edit = { from: { line: 0, column: 6 }, to: { line: 0, column: 10 }, text: 'hello' };
    answers.set('lsp.rename', [{ path: '/r/src/typo.ts', edits: [edit] }]);
    env().editor.open({ id: '/r/src/typo.ts', title: 'typo.ts' });
    await userEvent.click(await vi.waitUntil(() => editorRoot()?.querySelector('.cerebro-typo')));
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
    expect(await popupItems()).toEqual([
      "Typo: Rename to 'hello'",
      "Typo: Rename to 'help'",
      "Save 'helo' to dictionary",
      "Save 'helo' to project dictionary",
    ]);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => code()?.textContent).toContain('const hello = 1;');
    expect(host('/r').params('lsp.rename')).toContainEqual(
      expect.objectContaining({ worktree: '/r', path: '/r/src/typo.ts', line: 0, name: 'hello' }),
    );
  });

  it('show a bulb by the caret’s line at a problem, which lists them', async () => {
    const start = { line: 0, column: 0 };
    answers.set('lsp.problems', [
      { from: start, to: { line: 0, column: 3 }, severity: 'error', message: 'No.' },
    ]);
    answers.set('lsp.contextActions', [
      { title: 'Declare y', edits: [{ from: start, to: start, text: 'let y;\n' }] },
    ]);
    env().editor.open({ id: '/r/src/bulb.ts', title: 'bulb.ts' });
    const bulb = await vi.waitUntil(() => editorRoot()?.querySelector('.cerebro-bulb'));
    await userEvent.click(bulb);
    expect(await popupItems()).toEqual(['Declare y']);
    await userEvent.keyboard('{Escape}');
  });
});

describe('completion', () => {
  it('lists what can go at the caret as one types, and puts in the one chosen with its import', async () => {
    answers.set('lsp.completions', {
      incomplete: false,
      items: [{ label: 'target', kind: 'function', description: './t', resolve: { data: 1 } }],
    });
    answers.set('lsp.completionDetails', {
      edits: [
        {
          from: { line: 0, column: 0 },
          to: { line: 0, column: 0 },
          text: 'import { target } from "./t";\n',
        },
      ],
      documentation: 'Aims.',
    });
    env().editor.open({ id: '/r/src/g.ts', title: 'g.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{End}{/Control}ta');
    const list = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cm-tooltip-autocomplete'),
    );
    // Its kind's icon, its name, and where it's from.
    expect(list.querySelector('li')?.textContent).toBe('ftarget./t');
    // What it is, beside the list.
    await expect.poll(() => list.querySelector('.cerebro-doc')?.textContent).toBe('Aims.');
    // CodeMirror's list takes no keys for its first 75 ms.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => code()?.textContent).toContain('import { target } from "./t";');
    expect(code()?.textContent).toContain('target');
    expect(host('/r').params('lsp.completions')).toContainEqual(
      expect.objectContaining({ worktree: '/r', path: '/r/src/g.ts' }),
    );
    expect(host('/r').params('lsp.completionDetails')).toContainEqual({
      worktree: '/r',
      path: '/r/src/g.ts',
      item: { data: 1 },
    });
  });
});

describe('quick documentation', () => {
  it('shows what the symbol at the caret is on Ctrl+Q, from its language server', async () => {
    answers.set('lsp.hover', { text: '```typescript\nconst a: 1\n```\nThe first.' });
    env().editor.open({ id: '/r/src/h.ts', title: 'h.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{Control>}q{/Control}');
    const shown = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-quickDoc'),
    );
    expect(shown.textContent).toBe('const a: 1The first.');
    expect(host('/r').params('lsp.hover')).toContainEqual(
      expect.objectContaining({ worktree: '/r', path: '/r/src/h.ts', line: 0, column: 0 }),
    );
  });

  it('opens a web link’s page, and shows a symbol’s documentation for its link, as IntelliJ’s', async () => {
    answers.set('lsp.hover', {
      text: 'See [MDN](https://developer.mozilla.org) and [total](file:///r/src/k.ts#1,10-1,15).',
    });
    fileReads('/r/src/l.ts', 'function total() {}\n');
    env().editor.open({ id: '/r/src/l.ts', title: 'l.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{Control>}q{/Control}');
    const shown = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-quickDoc'),
    );
    const press = (label: string) => {
      const link = [...shown.querySelectorAll<HTMLElement>('.cerebro-doc__link')].find(
        (l) => l.textContent === label,
      );
      (link as HTMLElement).click();
    };
    press('MDN');
    expect(calls).toContainEqual(['browse', 'https://developer.mozilla.org']);
    answers.set('lsp.hover', { text: 'A total.' });
    press('total');
    await expect.poll(() => shown.textContent).toBe('A total.');
    expect(host('/r').params('lsp.hover')).toContainEqual(
      expect.objectContaining({ path: '/r/src/k.ts', line: 0, column: 9 }),
    );
    answers.delete('fs.read');
  });

  it('opens the Documentation tool window on Ctrl+Q again, which follows the caret', async () => {
    const { id: group, active: before } = env().editor.activeGroup;
    answers.set('lsp.hover', { text: 'The first.' });
    fileReads('/r/src/m.ts', 'first second\n');
    env().editor.open({ id: '/r/src/m.ts', title: 'm.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}');
    const quick = () => editorRoot()?.querySelector('.cerebro-quickDoc');
    const said = () => document.querySelector('.cerebro-documentation')?.shadowRoot?.textContent;
    // Shown again, the same window.
    for (let time = 0; time < 2; time++) {
      await userEvent.keyboard('{Control>}q{/Control}');
      await vi.waitUntil(quick);
      await userEvent.keyboard('{Control>}q{/Control}');
      await expect.poll(said).toBe('The first.');
      expect(quick()).toBeNull();
    }
    answers.set('lsp.hover', { text: 'The second.' });
    await userEvent.keyboard('{End}');
    await expect.poll(said, { timeout: 3000 }).toBe('The second.');
    expect(host('/r').params('lsp.hover').at(-1)).toMatchObject({
      path: '/r/src/m.ts',
      line: 0,
      column: 12,
    });
    await userEvent.click(stripe('documentation'));
    answers.delete('fs.read');
    if (before !== undefined) env().editor.activate(group, before);
  });
});

describe('parameter info', () => {
  it('shows what’s called at the caret on Ctrl+P, from its language server', async () => {
    answers.set('lsp.signatures', {
      signatures: [{ label: 'f(a: number)', parameters: [{ from: 2, to: 11 }], active: 0 }],
      active: 0,
    });
    env().editor.open({ id: '/r/src/p.ts', title: 'p.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{End}{/Control}{Control>}p{/Control}');
    const shown = await vi.waitUntil(() =>
      editorRoot()?.querySelector<HTMLElement>('.cerebro-parameterInfo strong'),
    );
    expect(shown.textContent).toBe('a: number');
    expect(host('/r').params('lsp.signatures')).toContainEqual(
      expect.objectContaining({ worktree: '/r', path: '/r/src/p.ts' }),
    );
  });
});

describe('New Scratch File', () => {
  const create = async (typed: string) => {
    await userEvent.keyboard('{Control>}{Alt>}{Shift>}{Insert}{/Shift}{/Alt}{/Control}');
    const items = await popupItems();
    expect(document.querySelector('.cerebro-popup .playground-popup__title')?.textContent).toBe(
      'New Scratch File',
    );
    await userEvent.keyboard(`${typed}{Enter}`);
    return items;
  };

  it('asks for a language, the last chosen first, and opens a new scratch file of it', async () => {
    localStorage.removeItem(RECENT_LANGUAGES);
    let made = 0;
    answers.set('scratches.create', ({ extension }: { extension: string }) => {
      made++;
      return `/data/scratches/scratch_${String(made)}.${extension}`;
    });
    // By name, the first time.
    expect((await create('python')).slice(0, 3)).toEqual(['C', 'C#', 'C++']);
    expect(host('/r').params('scratches.create')).toEqual([{ extension: 'py' }]);
    await expect.poll(() => env().editor.activeGroup.active).toBe('/data/scratches/scratch_1.py');
    // Then the last ones chosen, the latest first.
    expect((await create('yaml')).slice(0, 3)).toEqual(['Python', 'C', 'C#']);
    expect((await create('{Escape}')).slice(0, 3)).toEqual(['YAML', 'Python', 'C']);
    expect(host('/r').params('scratches.create')).toHaveLength(2);
    // Storage that can't be written: made all the same, and listed by name next time.
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await create('markdown');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/data/scratches/scratch_3.md');
    expect(blocked).toHaveBeenCalled();
    expect((await create('{Escape}')).slice(0, 1)).toEqual(['C']);
    vi.restoreAllMocks();
    // One that can't be made, said so.
    answers.set('scratches.create', new Error('EACCES: permission denied'));
    await create('json');
    await expect.poll(() => notifications.all.get(0)?.title).toBe('Cannot Create Scratch File');
    expect(notifications.all.get(0)?.content).toContain('EACCES');
    answers.delete('scratches.create');
    await closeAll();
  });

  it('makes one of the text selected, in its file’s language; off with none', async () => {
    /** Runs it through Find Action, from the focused editor; whether it was listed, on. */
    const run = async () => {
      const name = 'New Scratch File from Selection';
      await userEvent.keyboard('{Control>}{Shift>}A{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard(name);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const listed = [...document.querySelectorAll('.cerebro-popup-item__label')].some(
        (label) => label.textContent === name,
      );
      await userEvent.keyboard(listed ? '{Enter}' : '{Escape}');
      return listed;
    };
    answers.set(
      'scratches.create',
      ({ extension }: { extension: string }) => `/data/scratches/scratch.${extension}`,
    );
    const asked = () => host('/r').params('scratches.create').at(-1);
    // Each file's text is `// <path>` then `const a = 1;`.
    env().editor.open({ id: '/r/src/from.ts', title: 'from.ts' });
    await userEvent.click(await vi.waitUntil(code));
    expect(await run()).toBe(false);
    await userEvent.keyboard('{Control>}{Home}{/Control}{Shift>}{End}{/Shift}');
    expect(await run()).toBe(true);
    await expect.poll(asked).toEqual({ extension: 'ts', text: '// /r/src/from.ts' });
    await expect.poll(() => env().editor.activeGroup.active).toBe('/data/scratches/scratch.ts');
    await closeAll();
    // A file whose name has no extension, a dot file among them: plain text.
    env().editor.open({ id: '/r/.env', title: '.env' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{Shift>}{End}{/Shift}');
    expect(await run()).toBe(true);
    await expect.poll(asked).toEqual({ extension: 'txt', text: '// /r/.env' });
    answers.delete('scratches.create');
    await closeAll();
  });
});

describe('Go to Test', () => {
  it('opens the editor’s file’s test on Ctrl+Shift+T', async () => {
    answers.set('git.files', ['src/tested.ts', 'test/tested.test.ts']);
    env().editor.open({ id: '/r/src/tested.ts', title: 'tested.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Shift>}t{/Shift}{/Control}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/test/tested.test.ts');
    expect(env().editor.activeGroup.activeTab?.title).toBe('tested.test.ts');
    answers.delete('git.files');
    closeTabs();
  });
});

describe('files’ names', () => {
  it('are in the colour of what git says of them, in the Project view and on their tabs', async () => {
    answers.set('git.changes', [
      { path: 'src/a.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
    ]);
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    env().editor.open({ id: '/r/src/b.ts', title: 'b.ts' });
    window.dispatchEvent(new Event('focus'));
    const title = (id: string) =>
      document.querySelector(`[data-tab="${id}"] .cerebro-editor-tab__title`)?.classList;
    await expect.poll(() => title('/r/src/a.ts')).toContain('playground-change--modified');
    expect(title('/r/src/b.ts')).not.toContain('playground-change--modified');
    // Go to File's too.
    answers.set('git.files', ['src/a.ts', 'src/b.ts']);
    await userEvent.keyboard('{Control>}{Shift>}n{/Shift}{/Control}');
    await popupItems();
    await userEvent.keyboard('.ts');
    const changed = () =>
      [...document.querySelectorAll('.cerebro-popup .playground-change--modified')].map(
        (label) => label.textContent,
      );
    await expect.poll(changed).toEqual(['a.ts']);
    await userEvent.keyboard('{Escape}');
    answers.delete('git.files');
    // And Recent Files'.
    await userEvent.keyboard('{Control>}e{/Control}');
    const recent = () =>
      [...document.querySelectorAll('.cerebro-switcher .playground-change--modified')].map(
        (label) => label.textContent,
      );
    await expect.poll(recent).toEqual(['a.ts']);
    await userEvent.keyboard('{Escape}');
    // Committed: as any other.
    answers.delete('git.changes');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => title('/r/src/a.ts')).not.toContain('playground-change--modified');
    closeTabs();
  });
});

describe('File Structure', () => {
  const caret = () => carets.get('/r/src/s.ts');

  it('lists the file’s symbols on Ctrl+F12, from its language server, and goes to the one chosen', async () => {
    // Each file's text is `// <path>` then `const a = 1;`.
    answers.set('lsp.structure', [
      {
        name: 'a',
        kind: 'constant',
        from: { line: 1, column: 0 },
        to: { line: 1, column: 12 },
        at: { line: 1, column: 6 },
        children: [],
      },
    ]);
    answers.set('git.committed', '// /r/src/s.ts\nconst a = 0;\n');
    answers.set('git.state', { conflicts: false, refs: 'file structure' });
    await readState('/r');
    env().editor.open({ id: '/r/src/s.ts', title: 's.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}');
    await expect.poll(caret).toEqual({ line: 0, column: 0 });
    await userEvent.keyboard('{Control>}{F12}{/Control}');
    expect(await popupItems()).toEqual(['a']);
    // Changed since the last commit: in changed files' colour.
    await vi.waitUntil(() =>
      document.querySelector('.cerebro-popup-item__label.playground-change--modified'),
    );
    answers.delete('git.committed');
    answers.delete('git.state');
    // Its key again, for the inherited members, which it asks for; another does nothing of its own.
    answers.set('lsp.inherited', []);
    await userEvent.keyboard('{Shift}{Control>}{F12}{/Control}');
    await expect
      .poll(() => host('/r').params('lsp.inherited'))
      .toEqual([{ worktree: '/r', path: '/r/src/s.ts', text: '// /r/src/s.ts\nconst a = 1;\n' }]);
    expect(host('/r').params('lsp.structure')).toContainEqual({
      worktree: '/r',
      path: '/r/src/s.ts',
      text: '// /r/src/s.ts\nconst a = 1;\n',
    });
    await userEvent.keyboard('{Enter}');
    await expect.poll(caret).toEqual({ line: 1, column: 6 });
  });

  it('starts from the file’s start when its caret hasn’t moved, and goes nowhere when closed', async () => {
    answers.set('lsp.structure', [
      {
        name: 'a',
        kind: 'constant',
        from: { line: 1, column: 0 },
        to: { line: 1, column: 12 },
        at: { line: 1, column: 6 },
        children: [],
      },
    ]);
    // Asked as it opens, before its editor has said where its caret is.
    env().editor.open({ id: '/r/src/fresh.ts', title: 'fresh.ts' });
    expect(carets.get('/r/src/fresh.ts')).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12', code: 'F12', ctrlKey: true }));
    expect(await popupItems()).toEqual(['a']);
    // The caret at the start is in no symbol: the first highlighted.
    expect(
      document.querySelector('.cerebro-popup-item--highlighted .cerebro-popup-item__label')
        ?.textContent,
    ).toBe('a');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(carets.get('/r/src/fresh.ts')).toEqual({ line: 0, column: 0 });
  });

  it('isn’t shown for a file that couldn’t be read', async () => {
    answers.set('fs.read', new Error('No such file'));
    env().editor.open({ id: '/r/src/unread.ts', title: 'unread.ts' });
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/unread.ts');
    // Another file's editor may still ask, for its sticky lines.
    const structures = () =>
      host('/r')
        .params('lsp.structure')
        .filter((params) => (params as { path: string }).path === '/r/src/unread.ts');
    await userEvent.keyboard('{Control>}{F12}{/Control}');
    // Nothing to wait for: what it would have asked by now.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector('.cerebro-popup')).toBeNull();
    expect(structures()).toEqual([]);
    // Nor is Call Hierarchy asked about it.
    const calls = host('/r').params('lsp.prepareCalls').length;
    await userEvent.keyboard('{Control>}{Alt>}h{/Alt}{/Control}');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host('/r').params('lsp.prepareCalls')).toHaveLength(calls);
  });
});

describe('the Structure tool window', () => {
  it('shows the active file’s symbols; selecting one shows it, Enter goes to it', async () => {
    answers.set('lsp.structure', [
      {
        name: 'a',
        kind: 'constant',
        from: { line: 1, column: 0 },
        to: { line: 1, column: 12 },
        at: { line: 1, column: 6 },
        children: [],
      },
    ]);
    answers.set('git.committed', '// /r/src/tree.ts\nconst a = 0;\n');
    answers.set('git.state', { conflicts: false, refs: 'structure' });
    await readState('/r');
    env().editor.open({ id: '/r/src/tree.ts', title: 'tree.ts' });
    await userEvent.click(stripe('structure'));
    const window = q('.cerebro-tool-window[data-id="structure"]');
    const symbol = () => window.querySelector('.playground-occurrences__name');
    await expect.poll(() => symbol()?.textContent).toBe('a');
    // Changed since the last commit.
    await expect.poll(() => symbol()?.classList).toContain('playground-change--modified');
    // The bases' members too, asked for.
    answers.set('lsp.inherited', []);
    const askedFor = () => host('/r').params('lsp.inherited').length;
    const before = askedFor();
    const inherited = async () => {
      await userEvent.click(window.querySelector('[data-menu="structure/view"]') as HTMLElement);
      await menuItems();
      await userEvent.click(menuItem('Inherited'));
    };
    await inherited();
    await expect.poll(askedFor).toBe(before + 1);
    await inherited();
    // A scratch file isn't in git: its last commit isn't asked for.
    const committed = () => host('/r').params('git.committed').length;
    const read = committed();
    env().editor.open({ id: '/data/scratches/scratch_8.ts', title: 'scratch_8.ts' });
    await expect.poll(() => symbol()?.className).toBe('playground-occurrences__name');
    expect(committed()).toBe(read);
    env().editor.close(env().editor.activeGroup.id, '/data/scratches/scratch_8.ts');
    answers.delete('git.committed');
    answers.delete('git.state');
    await expect.poll(() => symbol()?.textContent).toBe('a');
    await userEvent.click(window.querySelector('.playground-occurrences__name') as HTMLElement);
    await expect.poll(() => carets.get('/r/src/tree.ts')).toEqual({ line: 1, column: 6 });
    // The focus stays in the tree, until Enter.
    expect(document.activeElement?.closest('.cerebro-tool-window')).toBe(window);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => editorRoot()?.activeElement).toBe(code());
    // Its title's View Options and Options, as IntelliJ's new UI.
    const buttons = [...window.querySelectorAll('[data-menu]')].map((b) => [
      b.getAttribute('aria-label'),
      b.getAttribute('data-menu'),
    ]);
    expect(buttons).toEqual([
      ['View Options', 'structure/view'],
      ['Options', 'structure/options'],
    ]);
    await userEvent.click(window.querySelector('[data-menu="structure/view"]') as HTMLElement);
    await expect
      .poll(() => q('.cerebro-menu .cerebro-menu-item__label').textContent)
      .toBe('Alphabetically');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(stripe('structure'));
  });
});

describe('folding', () => {
  it('folds where the language server says, all on the keymap’s Ctrl+Shift+-, and back on Ctrl+Shift+=', async () => {
    // Each file's text is `// <path>` then `const a = 1;`.
    answers.set('lsp.folds', [
      { from: { line: 0, column: 0 }, to: { line: 1, column: 12 }, collapsedText: 'Both lines' },
    ]);
    env().editor.open({ id: '/r/src/fold.ts', title: 'fold.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/fold.ts');
    expect(host('/r').params('lsp.folds')).toContainEqual({
      worktree: '/r',
      path: '/r/src/fold.ts',
      text: '// /r/src/fold.ts\nconst a = 1;\n',
    });
    await userEvent.click(code() as HTMLElement);
    // The keys a keyboard sends: `_` and `+`, Shift held.
    await expect
      .poll(async () => {
        await userEvent.keyboard('{Control>}{Shift>}{Minus}{/Shift}{/Control}');
        return code()?.textContent;
      })
      .toContain('Both lines');
    await userEvent.keyboard('{Control>}{Shift>}{Equal}{/Shift}{/Control}');
    await expect.poll(() => code()?.textContent).toContain('const a = 1;');
  });
});

describe('Reformat Code', () => {
  it('formats the file on Ctrl+Alt+L by its language server’s edits, or says why not', async () => {
    // Each file's text is `// <path>` then `const a = 1;`.
    answers.set('lsp.format', [
      { from: { line: 1, column: 7 }, to: { line: 1, column: 8 }, text: '  ' },
    ]);
    env().editor.open({ id: '/r/src/fmt.ts', title: 'fmt.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/fmt.ts');
    await userEvent.click(code() as HTMLElement);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => code()?.textContent).toContain('const a  = 1;');
    expect(host('/r').params('lsp.format')).toContainEqual({
      worktree: '/r',
      path: '/r/src/fmt.ts',
      text: '// /r/src/fmt.ts\nconst a = 1;\n',
      tabSize: 4,
      insertSpaces: true,
    });
    const hint = () => editorRoot()?.querySelector('.cerebro-hint')?.textContent;
    await expect.poll(hint).toBe('Formatted 1 line');
    // The selection, and no answer.
    answers.set('lsp.format', null);
    await userEvent.keyboard('{Control>}a{/Control}{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(hint).toBe('No language server answered.');
    expect(host('/r').params('lsp.format').at(-1)).toMatchObject({
      from: { line: 0, column: 0 },
      to: { line: 2, column: 0 },
    });
    // The project's Prettier, in its place: the selection, then why it can't.
    const before = host('/r').params('lsp.format').length;
    answers.set('prettier.format', { text: '// /r/src/fmt.ts\nconst a = 2;\n' });
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => code()?.textContent).toContain('const a = 2;');
    expect(host('/r').params('prettier.format').at(-1)).toMatchObject({
      path: '/r/src/fmt.ts',
      from: 0,
      to: 31,
    });
    answers.set('prettier.format', { refused: 'Prettier: a syntax error' });
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(hint).toBe('Prettier: a syntax error');
    expect(host('/r').params('lsp.format')).toHaveLength(before);
    // What's pasted, once that's turned on.
    globalSettings.layers.global.set('prettier.onPaste', true);
    answers.set('prettier.format', { text: '// pasted, tidied\n' });
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '//pasted');
    const paste = { clipboardData, bubbles: true, cancelable: true };
    code()?.dispatchEvent(new ClipboardEvent('paste', paste));
    await expect.poll(() => code()?.textContent).toContain('// pasted, tidied');
    globalSettings.layers.global.reset('prettier.onPaste');
    answers.delete('prettier.format');
  });
});

describe('Optimize Imports', () => {
  it('organizes the file’s imports on Ctrl+Alt+O by its language server’s edits, or says why not', async () => {
    // Each file's text is `// <path>` then `const a = 1;`.
    answers.set('lsp.organizeImports', [
      { from: { line: 1, column: 0 }, to: { line: 2, column: 0 }, text: '' },
    ]);
    env().editor.open({ id: '/r/src/imports.ts', title: 'imports.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/imports.ts');
    await userEvent.click(code() as HTMLElement);
    await userEvent.keyboard('{Control>}{Alt>}o{/Alt}{/Control}');
    await expect.poll(() => code()?.textContent).not.toContain('const a');
    expect(host('/r').params('lsp.organizeImports')).toContainEqual({
      worktree: '/r',
      path: '/r/src/imports.ts',
      text: '// /r/src/imports.ts\nconst a = 1;\n',
    });
    const hint = () => editorRoot()?.querySelector('.cerebro-hint')?.textContent;
    await expect.poll(hint).toBe('Imports optimized');
    answers.set('lsp.organizeImports', null);
    await userEvent.keyboard('{Control>}{Alt>}o{/Alt}{/Control}');
    await expect.poll(hint).toBe('No language server answered.');
  });
});

describe('Generate', () => {
  it('asks for the class at the caret on Alt+Insert, and has what’s written indented as the file', async () => {
    answers.set('lsp.class', { name: 'A', constructed: false, inherits: false, fields: [] });
    for (const [name, indent] of [
      ['spaces', '  '],
      ['tabs', '\t'],
    ] as const) {
      const path = `/r/src/${name}.ts`;
      const text = `class A {\n${indent}a() {\n${indent}${indent}b();\n${indent}}\n}\n`;
      answers.set('fs.read', (asked: { path: string }) => ({
        text: asked.path === path ? text : `// ${asked.path}\nconst a = 1;\n`,
      }));
      answers.set('lsp.generate', { text: `// Made ${name}\n`, at: 0 });
      env().editor.open({ id: path, title: `${name}.ts` });
      await expect.poll(() => code()?.textContent).toContain('b();');
      await userEvent.click(code() as HTMLElement);
      await userEvent.keyboard('{Alt>}{Insert}{/Alt}');
      await expect.poll(menuItems).toContain('Constructor');
      await userEvent.click(menuItem('Constructor'));
      await expect.poll(() => code()?.textContent).toBe(`// Made ${name}`);
      expect(host('/r').params('lsp.generate').at(-1)).toMatchObject({
        worktree: '/r',
        path,
        text,
        what: 'constructor',
        names: [],
        indent,
      });
    }
  });
});

describe('Reformat Code’s indent', () => {
  it('is the settings’ for the whole file, the file’s own for a part, as IntelliJ’s', async () => {
    // Other files as they are, or they'd have changed on disk.
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text:
        path === '/r/src/two.ts' ? 'if (a) {\n  b();\n  c();\n}\n' : `// ${path}\nconst a = 1;\n`,
    }));
    answers.set('lsp.format', []);
    env().editor.open({ id: '/r/src/two.ts', title: 'two.ts' });
    await expect.poll(() => code()?.textContent).toContain('c();');
    await userEvent.click(code() as HTMLElement);
    await userEvent.keyboard('{Control>}{Alt>}l{/Alt}{/Control}');
    await expect
      .poll(() => host('/r').params('lsp.format').at(-1))
      .toMatchObject({ path: '/r/src/two.ts', tabSize: 4, insertSpaces: true });
    const asked = host('/r').params('lsp.format').length;
    await userEvent.keyboard('{Control>}a{/Control}{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => host('/r').params('lsp.format').length).toBe(asked + 1);
    expect(host('/r').params('lsp.format').at(-1)).toMatchObject({
      tabSize: 2,
      insertSpaces: true,
    });
    // With tabs, the tab size's.
    globalSettings.layers.global.set('editor.useTabCharacter', true);
    globalSettings.layers.global.set('editor.tabSize', 3);
    await userEvent.keyboard('{ArrowDown}{Control>}{Alt>}l{/Alt}{/Control}');
    await expect.poll(() => host('/r').params('lsp.format').length).toBe(asked + 2);
    expect(host('/r').params('lsp.format').at(-1)).toMatchObject({
      tabSize: 3,
      insertSpaces: false,
    });
    globalSettings.layers.global.reset('editor.useTabCharacter');
    globalSettings.layers.global.reset('editor.tabSize');
  });
});

describe('Annotate with Git Blame', () => {
  it('shows who last changed each line from the gutter’s menu, with its own menu on them', async () => {
    const hash = 'a'.repeat(40);
    const commit = { hash, author: 'Ada Lovelace', email: 'ada@x.org', time: 0, message: 'First' };
    answers.set('git.blame', { lines: [hash, null], origins: [0, null], commits: [commit] });
    env().editor.open({ id: '/r/src/blamed.ts', title: 'blamed.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/blamed.ts');
    const number = editorRoot()?.querySelector(
      '.cm-lineNumbers .cm-gutterElement:not([style*="hidden"])',
    );
    await userEvent.click(number as HTMLElement, { button: 'right' });
    // Annotate first, then the bookmarks', as IntelliJ's.
    expect(await menuItems()).toEqual([
      'Annotate with Git Blame',
      'Toggle Bookmark',
      'Add Mnemonic Bookmark…',
      'Soft-Wrap',
      'Appearance',
    ]);
    await userEvent.click(menuItem('Annotate with Git Blame'));
    const annotation = () =>
      [...(editorRoot()?.querySelectorAll<HTMLElement>('.cerebro-annotation') ?? [])].find(
        (a) => a.textContent !== '',
      );
    await expect.poll(() => annotation()?.textContent).toContain('Lovelace');
    // Earlier tests blame other files.
    expect(
      host('/r')
        .params('git.blame')
        .filter((p) => (p as { file: string }).file === 'src/blamed.ts'),
    ).toEqual([
      {
        path: '/r',
        file: 'src/blamed.ts',
        contents: '// /r/src/blamed.ts\nconst a = 1;\n',
        ignoreWhitespace: true,
        movements: 'none',
      },
    ]);
    // On an annotation, its own menu, not the editor's.
    await userEvent.click(annotation() as HTMLElement, { button: 'right' });
    expect(await menuItems()).toEqual([
      'Close Annotations',
      'Show Diff',
      'View',
      'Copy Revision Number',
      'Annotate Revision',
      'Annotate Previous Revision',
      'Show in File History',
      'Options',
    ]);
    // Annotate Previous Revision: none, where the commit added the file.
    expect(menuItem('Annotate Previous Revision').getAttribute('aria-disabled')).toBe('true');
    // Annotate Revision: the file at that commit, annotated in a tab of its own, at the line asked on.
    answers.set('git.fileAt', { text: 'then\n// /r/src/blamed.ts\n' });
    await userEvent.click(menuItem('Annotate Revision'));
    const version = revisionTab('src/blamed.ts', hash);
    await expect
      .poll(
        () =>
          document.querySelector('.cerebro-editor-group--active .cerebro-editor-tab--active')
            ?.textContent,
      )
      .toContain(`blamed.ts (${hash})`);
    await expect.poll(() => annotation()?.textContent).toContain('Lovelace');
    // Code vision asks who wrote other files too.
    const blames = host('/r').params('git.blame') as { file: string }[];
    expect(blames.findLast(({ file }) => file === 'src/blamed.ts')).toEqual({
      path: '/r',
      file: 'src/blamed.ts',
      hash,
      ignoreWhitespace: true,
      movements: 'none',
    });
    // The line asked on, the first, is the second there.
    expect(editorRoot()?.querySelector('.cm-activeLine')?.textContent).toBe('// /r/src/blamed.ts');
    env().editor.close(env().editor.activeGroup.id, version.id);
    answers.delete('git.fileAt');
    // Back to the file: earlier tests leave others open.
    env().editor.open({ id: '/r/src/blamed.ts', title: 'blamed.ts' });
    await expect.poll(() => annotation()?.textContent).toContain('Lovelace');
    await userEvent.click(annotation() as HTMLElement, { button: 'right' });
    await menuItems();
    // Show Diff: the commit's changes to the file, in a window of its own.
    await userEvent.click(menuItem('Show Diff'));
    expect(calls.at(-1)).toMatchObject(['diff', { env: '/r', path: 'src/blamed.ts' }]);
    await expect.poll(() => annotation()?.textContent).toContain('Lovelace');
    // A click: the commit in the Git tool window's Log.
    await userEvent.click(annotation() as HTMLElement);
    await expect.poll(() => document.querySelector('.playground-log')).not.toBeNull();
    await userEvent.click(annotation() as HTMLElement, { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Close Annotations'));
    await expect.poll(annotation).toBeUndefined();
  });
});

describe('the Prettier plugin', () => {
  const hint = () => editorRoot()?.querySelector('.cerebro-hint')?.textContent;

  it('reformats the file with the project’s Prettier on Ctrl+Alt+Shift+P and from the editor’s menu', async () => {
    // Each file's text is `// <path>` then `const a = 1;`.
    answers.set('prettier.format', { text: '// /r/src/pretty.ts\nconst a = 2;\n' });
    env().editor.open({ id: '/r/src/pretty.ts', title: 'pretty.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/pretty.ts');
    await userEvent.click(code() as HTMLElement);
    const before = host('/r').params('prettier.format').length;
    await userEvent.keyboard('{Control>}{Alt>}{Shift>}P{/Shift}{/Alt}{/Control}');
    await expect.poll(() => code()?.textContent).toContain('const a = 2;');
    expect(host('/r').params('prettier.format').slice(before)).toEqual([
      { path: '/r/src/pretty.ts', text: '// /r/src/pretty.ts\nconst a = 1;\n' },
    ]);
    await expect.poll(hint).toBe('Prettier: formatted 1 line');
    // The selection, from the editor's context menu, last in it as IntelliJ adds it.
    answers.set('prettier.format', { refused: 'Prettier: package is not installed' });
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.click(code() as HTMLElement, { button: 'right' });
    expect((await menuItems()).at(-1)).toBe('Reformat with Prettier');
    await userEvent.click(
      [...document.querySelectorAll('.cerebro-menu-item')].find((item) =>
        item.textContent.includes('Reformat with Prettier'),
      ) as HTMLElement,
    );
    await expect.poll(hint).toBe('Prettier: package is not installed');
  });

  it('formats a file as it’s saved when Run on save is on', async () => {
    answers.set('prettier.format', { text: '// /r/src/saved.ts\nconst a = 3;\n' });
    globalSettings.layers.global.set('prettier.onSave', true);
    env().editor.open({ id: '/r/src/saved.ts', title: 'saved.ts' });
    await expect.poll(() => code()?.textContent).toContain('// /r/src/saved.ts');
    await userEvent.click(code() as HTMLElement);
    await userEvent.keyboard('x');
    await userEvent.keyboard('{Control>}s{/Control}');
    await expect
      .poll(() => host('/r').params('fs.write').at(-1))
      .toMatchObject({ path: '/r/src/saved.ts', text: '// /r/src/saved.ts\nconst a = 3;\n' });
    expect(host('/r').params('prettier.format').at(-1)).toMatchObject({ path: '/r/src/saved.ts' });
    expect(code()?.textContent).toContain('const a = 3;');
    globalSettings.layers.global.reset('prettier.onSave');
  });

  it('has its page in Settings, and Settings → Plugins lists it with Notes, on', async () => {
    await userEvent.keyboard('{Control>}{Alt>}s{/Alt}{/Control}');
    const settings = await dialog();
    (settings.querySelector('[data-page="languages/javascript/prettier"]') as HTMLElement).click();
    await expect
      .poll(() => settings.querySelector('.cerebro-settings__page')?.textContent)
      .toContain('Run on save');
    (settings.querySelector('[data-page="plugins"]') as HTMLElement).click();
    await expect
      .poll(() =>
        [...settings.querySelectorAll('.playground-plugins__item')].map((item) => [
          item.querySelector('.playground-plugins__name')?.textContent,
          item.querySelector('input')?.checked,
        ]),
      )
      .toEqual([
        ['Notes', true],
        ['Prettier', true],
      ]);
  });
});

describe('rename', () => {
  it('renames the name at the caret on Shift+F6 in every file its server says, saved', async () => {
    // Each file's text is `// <path>` then `const a = 1;`: `a` on line 1.
    answers.set('lsp.renaming', {
      from: { line: 1, column: 6 },
      to: { line: 1, column: 7 },
      name: 'a',
    });
    const at = (line: number, column: number) => ({ line, column });
    answers.set('lsp.rename', [
      { path: '/r/src/n.ts', edits: [{ from: at(1, 6), to: at(1, 7), text: 'b' }] },
      { path: '/r/src/m.ts', edits: [{ from: at(1, 6), to: at(1, 7), text: 'b' }] },
    ]);
    env().editor.open({ id: '/r/src/n.ts', title: 'n.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}{End}');
    for (let n = 0; n < 6; n++) await userEvent.keyboard('{ArrowLeft}');
    await userEvent.keyboard('{Shift>}{F6}{/Shift}');
    await vi.waitUntil(() => editorRoot()?.querySelector('.cerebro-rename'));
    await userEvent.keyboard('b{Enter}');
    await expect
      .poll(() => host('/r').params('fs.write'))
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '/r/src/n.ts', text: '// /r/src/n.ts\nconst b = 1;\n' }),
          expect.objectContaining({ path: '/r/src/m.ts', text: '// /r/src/m.ts\nconst b = 1;\n' }),
        ]),
      );
    expect(host('/r').params('lsp.rename')).toContainEqual(
      expect.objectContaining({
        worktree: '/r',
        path: '/r/src/n.ts',
        text: '// /r/src/n.ts\nconst a = 1;\n',
        line: 1,
        column: 6,
        name: 'b',
      }),
    );
  });

  it('says why when its server refuses, or there’s no answer', async () => {
    answers.set('lsp.renaming', {
      from: { line: 1, column: 6 },
      to: { line: 1, column: 7 },
      name: 'a',
    });
    answers.set('lsp.rename', { refused: 'Not a name.' });
    env().editor.open({ id: '/r/src/o.ts', title: 'o.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Home}{/Control}{ArrowDown}{End}');
    for (let n = 0; n < 6; n++) await userEvent.keyboard('{ArrowLeft}');
    const hint = () => editorRoot()?.querySelector('.cerebro-hint')?.textContent;
    const rename = async () => {
      await userEvent.keyboard('{Shift>}{F6}{/Shift}');
      await vi.waitUntil(() => editorRoot()?.querySelector('.cerebro-rename'));
      await userEvent.keyboard('b{Enter}');
    };
    await rename();
    await expect.poll(hint).toBe('Not a name.');
    answers.set('lsp.rename', null);
    await userEvent.keyboard('{ArrowLeft}{ArrowRight}');
    await rename();
    await expect.poll(hint).toBe('No language server answered the rename.');
    // A file it can't read is named; the others are renamed.
    const at = (line: number, column: number) => ({ line, column });
    const edit = { from: at(1, 6), to: at(1, 7), text: 'b' };
    answers.set('lsp.rename', [
      { path: '/r/src/o.ts', edits: [edit] },
      { path: '/r/src/gone.ts', edits: [edit] },
    ]);
    answers.set('fs.read', ({ path }: { path: string }) => {
      if (path === '/r/src/gone.ts') throw new Error('No such file');
      return { text: `// ${path}\nconst a = 1;\n` };
    });
    await userEvent.keyboard('{ArrowLeft}{ArrowRight}');
    await rename();
    await expect.poll(hint).toBe('Not renamed in src/gone.ts: No such file');
    expect(code()?.textContent).toContain('const b = 1;');
    // Not saved first: not renamed. A file not renamed before: the fake disk keeps no writes.
    answers.set('fs.write', new Error('Read-only'));
    answers.set('lsp.rename', [{ path: '/r/src/q.ts', edits: [edit] }]);
    env().editor.open({ id: '/r/src/q.ts', title: 'q.ts' });
    await userEvent.click(await vi.waitUntil(() => editorRoot()?.querySelector('.cm-content')));
    await userEvent.keyboard('{Control>}{Home}{/Control}{End}x{ArrowDown}{End}');
    for (let n = 0; n < 6; n++) await userEvent.keyboard('{ArrowLeft}');
    await rename();
    await expect.poll(hint).toBe('Not renamed: Couldn’t save /r/src/q.ts: Read-only');
    answers.delete('fs.write');
  });
});

describe('the editor’s file', () => {
  const writes = () => host('/r').params('fs.write').length;

  it('is selected in the file manager, and listed in Recent Files by its folder', async () => {
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Alt>}{F1}{/Alt}');
    expect(await menuItems()).toEqual(['1. Project', '2. Show in File Manager', '3. Terminal']);
    await userEvent.keyboard('2');
    await expect.poll(() => calls).toContainEqual(['reveal', '/r/src/c.ts']);
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    expect(q('.cerebro-popup').textContent).toContain('c.tssrc');
    await userEvent.keyboard('{Escape}');
  });

  it('is selected in the Commit window, where it’s listed as changed', async () => {
    answers.set('git.changes', [{ path: 'src/c.ts', status: 'modified' }]);
    const commit = '.cerebro-tool-window[data-id="commit"]';
    await userEvent.click(q('.cerebro-stripe-button[data-id="commit"]'));
    await expect.poll(() => document.querySelector(`${commit} .cerebro-tree-row`)).not.toBeNull();
    await userEvent.click(q('.cerebro-stripe-button[data-id="commit"]'));
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Alt>}{F1}{/Alt}');
    expect(await menuItems()).toEqual([
      '1. Project',
      '2. Commit',
      '3. Show in File Manager',
      '4. Terminal',
    ]);
    await userEvent.keyboard('2');
    await expect
      .poll(() =>
        document
          .querySelector(`${commit} .cerebro-tree-row[data-key$=":src/c.ts"]`)
          ?.getAttribute('aria-selected'),
      )
      .toBe('true');
    answers.delete('git.changes');
  });

  it('opens a shell in its folder, from Select In’s Terminal', async () => {
    const opened = host('/r').params('terminal.open').length;
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Alt>}{F1}{/Alt}');
    // Its number: the Commit window's may come before it.
    const terminalItem = (await menuItems()).find((item) => item.endsWith('Terminal')) as string;
    await userEvent.keyboard(terminalItem.split('.')[0] as string);
    await expect.poll(() => host('/r').params('terminal.open').length).toBe(opened + 1);
    expect(host('/r').params('terminal.open').at(-1)).toMatchObject({ cwd: '/r/src' });
    const terminal = q('.cerebro-tool-window[data-id="terminal"]');
    const tabs = [...terminal.querySelectorAll('.cerebro-tool-tab')];
    expect(tabs.at(-1)?.getAttribute('aria-selected')).toBe('true');
    // Closed again, for the tests after.
    await userEvent.click(tabs.at(-1) as HTMLElement, { button: 'right' });
    await userEvent.click(menuItem('Close Tab'));
    await expect
      .poll(() => terminal.querySelectorAll('.cerebro-tool-tab').length)
      .toBe(tabs.length - 1);
  });

  it('opens Recent Files as IntelliJ’s Switcher: speed search, and Go to File with what’s typed', async () => {
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    const left = [...document.querySelectorAll('[data-side="left"] .cerebro-popup-item')];
    expect(left.length).toBeGreaterThan(1);
    // The tool windows without their mnemonics; Recent Locations last, with its key, as IntelliJ's.
    const shortcuts = left.map(
      (row) => row.querySelector('.cerebro-popup-item__shortcut')?.textContent,
    );
    expect(shortcuts).toEqual([...left.slice(1).map(() => ''), 'Ctrl+Shift+E']);
    const item = (left.at(-1) as HTMLElement).querySelector('.cerebro-popup-item__label');
    expect(item?.textContent).toBe('Recent Locations');
    // Show edited only: the edited ones, without the key.
    await userEvent.keyboard('{Control>}e{/Control}');
    const last = () =>
      [...document.querySelectorAll('[data-side="left"] .cerebro-popup-item')].at(-1);
    expect(last()?.querySelector('.cerebro-popup-item__label')?.textContent).toBe(
      'Recently Edited Locations',
    );
    expect(last()?.querySelector('.cerebro-popup-item__shortcut')?.textContent).toBe('');
    // Chosen, it opens Recent Locations as it reads.
    await userEvent.click(last() as HTMLElement);
    await expect
      .poll(() => document.querySelector('.playground-locations__header b')?.textContent)
      .toBe('Recently Edited Locations');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    expect(q('.cerebro-switcher__header').textContent).toBe('Recent FilesShow edited onlyCtrl+E');
    await userEvent.keyboard('zzqq');
    expect(q('[data-side="right"] .cerebro-switcher__empty').textContent).toBe(
      "Press 'Enter' to search in Project",
    );
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => document.querySelector<HTMLInputElement>('.cerebro-popup__search')?.value)
      .toBe('zzqq');
    expect(
      document.querySelector('.playground-find__scope[aria-selected="true"]')?.textContent,
    ).toBe('Files');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
  });

  it('opens a file in the split at the right with Shift+Enter in Recent Files', async () => {
    const { editor } = env();
    editor.open({ id: '/r/src/beside.ts', title: 'beside.ts' });
    editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    const left = editor.activeGroupId;
    const count = editor.groups.length;
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
    await expect.poll(() => editor.groups.length).toBe(count + 1);
    expect(editor.activeGroupId).not.toBe(left);
    expect(editor.activeGroup.active).toBe('/r/src/beside.ts');
    expect(editor.group(left).active).toBe('/r/src/c.ts');
    editor.close(editor.activeGroupId, '/r/src/beside.ts');
    editor.close(left, '/r/src/beside.ts');
  });

  it('closes a file with Delete in Recent Files, and takes it off the list shown', async () => {
    env().editor.open({ id: '/r/src/closed-by-delete.ts', title: 'closed-by-delete.ts' });
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    const files = () =>
      [...document.querySelectorAll('[data-side="right"] .cerebro-popup-item__label')].map(
        (label) => label.textContent,
      );
    await userEvent.keyboard('{Control>}e{/Control}');
    await popupItems();
    // The first not shown now is selected: closed-by-delete.ts.
    expect(
      q('.cerebro-switcher .cerebro-popup-item--highlighted .cerebro-popup-item__label')
        .textContent,
    ).toBe('closed-by-delete.ts');
    await userEvent.keyboard('{Delete}');
    expect(files()).not.toContain('closed-by-delete.ts');
    expect(env().editor.groups.flatMap((g) => g.tabs.map((t) => t.id))).not.toContain(
      '/r/src/closed-by-delete.ts',
    );
    expect(recentTabs()?.tabs.map((t) => t.id)).not.toContain('/r/src/closed-by-delete.ts');
    // Off the edited files when they're shown, and only those.
    recentTabs()?.edit({ id: '/r/src/edited-then-deleted.ts', title: 'edited-then-deleted.ts' });
    await userEvent.keyboard('{Control>}e{/Control}');
    // The latest edited, first and selected.
    await expect.poll(() => files()[0]).toBe('edited-then-deleted.ts');
    expect(
      q('.cerebro-switcher .cerebro-popup-item--highlighted .cerebro-popup-item__label')
        .textContent,
    ).toBe('edited-then-deleted.ts');
    await userEvent.keyboard('{Delete}');
    expect(recentTabs()?.edited.map((t) => t.id)).not.toContain('/r/src/edited-then-deleted.ts');
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
  });

  it('keeps a place left by a click on another line, or Ctrl+Home and Ctrl+End, for Back', async () => {
    // The open files are read again every two seconds: the others as they were.
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text: path.endsWith('clicked.ts')
        ? Array.from({ length: 20 }, (_, i) => `line ${String(i)}`).join('\n')
        : `// ${path}\nconst a = 1;\n`,
    }));
    const shown = env().editor.activeGroup.active as string;
    env().editor.open({ id: '/r/src/clicked.ts', title: 'clicked.ts' });
    const line = async (n: number) =>
      vi.waitUntil(() => editorRoot()?.querySelectorAll<HTMLElement>('.cm-line')[n]);
    const last = () => {
      const place = history()?.back.at(-1);
      return `${String(place?.tab.id)}:${String(place?.at?.line)}`;
    };
    await userEvent.click(await line(1));
    await userEvent.click(await line(12));
    expect(last()).toBe('/r/src/clicked.ts:1');
    await userEvent.keyboard('{Control>}{Home}{/Control}');
    expect(last()).toBe('/r/src/clicked.ts:12');
    // Back returns to it.
    await userEvent.keyboard('{Control>}{Alt>}{ArrowLeft}{/Alt}{/Control}');
    await expect.poll(() => carets.get('/r/src/clicked.ts')?.line).toBe(12);
    env().editor.close(env().editor.activeGroup.id, '/r/src/clicked.ts');
    env().editor.open({ id: shown, title: shown.slice(shown.lastIndexOf('/') + 1) });
  });

  it('lists the places behind in Recent Locations, each with its lines, as IntelliJ’s', async () => {
    const text = Array.from({ length: 12 }, (_, i) => `const v${String(i)} = ${String(i)};`);
    answers.set('fs.read', ({ path }: { path: string }) => {
      if (path.endsWith('loc-gone.ts')) throw new Error('ENOENT');
      if (path.endsWith('loc-blank.ts')) return { text: 'a\n\n\n\n\n\n\n\nb' };
      // The open files are read again every two seconds: the others as they were.
      return { text: path.includes('/loc-') ? text.join('\n') : `// ${path}\nconst a = 1;\n` };
    });
    const place = (name: string, line: number) => ({
      tab: { id: `/r/src/${name}`, title: name },
      at: { line, column: 0 },
    });
    const shown = env().editor.activeGroup.active as string;
    const back = history()?.back ?? [];
    const edited = changePlaces()?.places ?? [];
    (history() as { back: unknown }).back = [
      place('loc-a.ts', 6),
      place('loc-gone.ts', 1),
      // A diff's place has no caret: left out.
      { tab: diffTab('/r/src/loc-a.ts') },
      place('loc-b.ts', 0),
    ];
    (changePlaces() as { places: unknown }).places = [
      place('loc-blank.ts', 4),
      place('loc-edited.ts', 11),
    ];
    const labels = () =>
      [...document.querySelectorAll('.cerebro-popup .cerebro-popup-item__label')].map(
        (label) => label.textContent,
      );
    const lines = () =>
      [
        ...document.querySelectorAll('.cerebro-popup-item--highlighted .cerebro-snippet__number'),
      ].map((n) => n.textContent);
    await userEvent.keyboard('{Control>}{Shift>}e{/Shift}{/Control}');
    await expect.poll(labels).toEqual(['loc-b.ts', 'loc-a.ts']);
    expect(q('.playground-locations__header').textContent).toBe(
      'Recent Locations(2)Show edited onlyCtrl+Shift+E',
    );
    // Near the start, the lines after it; then 2 before and after.
    expect(lines()).toEqual(['1', '2', '3', '4', '5']);
    expect(q('.cerebro-popup-item--highlighted .cerebro-snippet__code').textContent).toBe(
      'const v0 = 0;',
    );
    await userEvent.keyboard('{ArrowDown}');
    expect(lines()).toEqual(['5', '6', '7', '8', '9']);
    // Recent Locations' key flips Show edited only.
    await userEvent.keyboard('{Control>}{Shift>}e{/Shift}{/Control}');
    await expect.poll(labels).toEqual(['loc-edited.ts', 'loc-blank.ts']);
    expect(q('.playground-locations__header b').textContent).toBe('Recently Edited Locations');
    expect(lines()).toEqual(['9', '10', '11', '12']);
    // Lines all blank: “Empty lines”, greyed.
    expect(
      [...document.querySelectorAll('.playground-locations__empty')].map((e) => e.textContent),
    ).toEqual(['Empty lines']);
    // Delete forgets the place, the next highlighted; typed text it edits instead.
    await userEvent.keyboard('{Delete}');
    await expect.poll(labels).toEqual(['loc-blank.ts']);
    await userEvent.keyboard('{Delete}');
    await expect.poll(labels).toEqual([]);
    expect(changePlaces()?.places).toEqual([]);
    expect(q('.cerebro-popup').textContent).toContain('No recent locations found');
    await userEvent.click(q('.playground-locations__header input'));
    await expect.poll(labels).toEqual(['loc-b.ts', 'loc-a.ts']);
    await userEvent.keyboard('v6');
    await expect.poll(labels).toEqual(['loc-a.ts']);
    await userEvent.keyboard('{Backspace}{Backspace}');
    await expect.poll(labels).toEqual(['loc-b.ts', 'loc-a.ts']);
    await userEvent.keyboard('{Backspace}');
    await expect.poll(labels).toEqual(['loc-a.ts']);
    await userEvent.keyboard('{Escape}');
    // Named by the symbols it's in, once the language server's answered, the file's name after
    // them; found by either.
    const at = (line: number) => ({ line, column: 0 });
    const symbol = (name: string, from: number, to: number, children: object[] = []) => ({
      name,
      from: at(from),
      to: at(to),
      at: at(from),
      children,
    });
    answers.set('lsp.structure', ({ path }: { path: string }) =>
      path.endsWith('loc-a.ts')
        ? [symbol('Shape', 2, 9, [symbol('past', 3, 5), symbol('area', 6, 8)])]
        : null,
    );
    (history() as { back: unknown }).back = [place('loc-a.ts', 6), place('loc-b.ts', 0)];
    await userEvent.keyboard('{Control>}{Shift>}e{/Shift}{/Control}');
    await expect.poll(labels).toEqual(['loc-b.ts', 'Shape › area']);
    expect(
      [...document.querySelectorAll('.cerebro-popup .cerebro-popup-item__detail')].map(
        (detail) => detail.textContent,
      ),
    ).toEqual(['', 'loc-a.ts']);
    await userEvent.keyboard('loc-a');
    await expect.poll(labels).toEqual(['Shape › area']);
    await userEvent.keyboard('{Control>}a{/Control}zz');
    await expect.poll(labels).toEqual([]);
    await userEvent.keyboard('{Control>}a{/Control}area');
    await expect.poll(labels).toEqual(['Shape › area']);
    answers.delete('lsp.structure');
    // Enter goes to the place.
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/loc-a.ts');
    await expect.poll(() => reveals.get('/r/src/loc-a.ts')).toMatchObject({ line: 6 });
    env().editor.close(env().editor.activeGroup.id, '/r/src/loc-a.ts');
    env().editor.open({ id: shown, title: shown.slice(shown.lastIndexOf('/') + 1) });
    (history() as { back: unknown }).back = back;
    (changePlaces() as { places: unknown }).places = edited;
  });

  it('lists diffs in Recent Files when they’re always in the navigation history', async () => {
    answers.set('git.diff', { original: 'a\n', text: 'b\n' });
    env().editor.open(diffTab('/r/src/diffed.ts'));
    env().editor.open({ id: '/r/src/c.ts', title: 'c.ts' });
    const items = async () => {
      await userEvent.keyboard('{Control>}e{/Control}');
      const listed = await popupItems();
      await userEvent.keyboard('{Escape}');
      await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
      return listed;
    };
    await vi.waitUntil(code);
    expect(await items()).not.toContain('diffed.ts');
    globalSettings.layers.global.set('diff.navigationHistory', 'always');
    expect(await items()).toContain('diffed.ts');
    globalSettings.layers.global.reset('diff.navigationHistory');
    // c.ts stays open, as the test before left it, for the next.
    env().editor.close(env().editor.activeGroupId, diffTab('/r/src/diffed.ts').id);
    answers.delete('git.diff');
  });

  it('opens in the image viewer when it’s an image, its tab with a picture', async () => {
    const canvas = document.createElement('canvas');
    answers.set('fs.readBytes', { data: canvas.toDataURL('image/png').split(',')[1] });
    env().editor.open({ id: '/r/logo.png', title: 'logo.png' });
    await expect
      .poll(() => q('.playground-image__info').textContent)
      .toMatch(/^300x150 PNG \(32-bit color\) /);
    expect(fileIcons('.cerebro-editor-tab--active')).toEqual(['image']);
    env().editor.close(env().editor.activeGroupId, '/r/logo.png');
  });

  it('is saved as the focus leaves the editor, not as it moves inside it', async () => {
    globalSettings.layers.global.set('system.saveWhenIdle', false);
    // A disk that keeps what's written: the open files are read again every two seconds, and one
    // that took the saved text back would change it under the clicks below, which find the editor
    // by its text (measured: the click waited for "…const a = 1;y" until it timed out, as a test
    // before it made the reading fall between the save and the click).
    const disk = new Map<string, string>();
    answers.set('fs.write', ({ path, text }: { path: string; text: string }) => {
      disk.set(path, text);
    });
    answers.set('fs.read', ({ path }: { path: string }) => ({
      text: disk.get(path) ?? `// ${path}\nconst a = 1;\n`,
    }));
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await expect.poll(() => code()?.textContent).toBe('// /r/src/a.tsconst a = 1;');
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('y');
    const before = writes();
    // Its find bar.
    await userEvent.keyboard('{Control>}f{/Control}');
    await expect.poll(() => editorRoot()?.activeElement?.className).toBe('cerebro-find__field');
    expect(writes()).toBe(before);
    await userEvent.click(q('.cerebro-statusbar'));
    await expect.poll(writes).toBe(before + 1);
    // Left as found, saved as it was: the host's own file doesn't keep what's written.
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}z{/Control}');
    await userEvent.click(q('.cerebro-statusbar'));
    expect(code()?.textContent).toBe('// /r/src/a.tsconst a = 1;');
    await expect.poll(() => disk.get('/r/src/a.ts')).toBe('// /r/src/a.ts\nconst a = 1;\n');
    answers.delete('fs.write');
    answers.delete('fs.read');
    globalSettings.layers.global.reset('system.saveWhenIdle');
  });
});

describe('the Switcher', () => {
  const active = () => env().editor.activeGroup.active;
  const labels = (side: string) =>
    [...document.querySelectorAll(`[data-side="${side}"] .cerebro-popup-item`)].map((row) =>
      [...row.querySelectorAll('span:not(.playground-file-icon)')]
        .map((part) => part.textContent)
        .join('|'),
    );
  const selected = () =>
    document.querySelector(
      '.cerebro-switcher .cerebro-popup-item--highlighted .cerebro-popup-item__label',
    )?.textContent;
  const open = (path: string) => {
    env().editor.open({ id: path, title: path.split('/').at(-1) as string });
  };
  it('goes back to the tab shown before on a press and a release of Ctrl+Tab, or to the last with Shift', async () => {
    closeTabs();
    for (const path of ['/r/src/a.ts', '/r/src/b.ts', '/r/src/c.ts']) open(path);
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('{Control>}{Tab}');
    await vi.waitUntil(() => document.querySelector('.cerebro-switcher'));
    expect(labels('right')).toEqual(['|c.ts||', '|b.ts||', '|a.ts||']);
    expect(selected()).toBe('b.ts');
    expect(q('.cerebro-switcher__status').textContent).toBe('/r/src');
    // The tool windows, each with its number, or a capital of its name, or the next free; in
    // IntelliJ's order, by them: digits first.
    expect(labels('left')).toEqual([
      '|Commit||0',
      '|Project||1',
      '|Bookmarks||2',
      // Database took D, so Documentation (Ctrl+Q twice's window, there since it ran) takes the next
      // free of 0-9 and A-Z.
      '|Documentation||3',
      // A plugin's capital is taken too.
      '|Notifications||4',
      '|Problems||6',
      '|Structure||7',
      '|Services||8',
      '|Git||9',
      '|Agent Changes||A',
      // Show Diff with Working Tree's window, there since it ran.
      '|Changes||C',
      '|Database||D',
      // Find in Files' window, there since it ran.
      '|Find||F',
      // Call Hierarchy's window, there since it ran.
      '|Hierarchy||H',
      '|Notes||N',
      // Terminal took T.
      '|TODO||O',
      '|Review||R',
      // Agent Changes took A.
      '|Agent Sessions||S',
      '|Terminal||T',
    ]);
    await userEvent.keyboard('{/Control}');
    await expect.poll(active).toBe('/r/src/b.ts');
    expect(document.querySelector('.cerebro-switcher')).toBeNull();
    await userEvent.keyboard('{Control>}{Shift>}{Tab}{/Shift}');
    expect(selected()).toBe('a.ts');
    await userEvent.keyboard('{/Control}');
    await expect.poll(active).toBe('/r/src/a.ts');
  });

  it('opens a tool window by its mnemonic, with Ctrl held, and closes a tab or hides a window with Delete', async () => {
    const project = () => document.querySelector('.cerebro-tool-window[data-id="project"]');
    if (project()) await userEvent.click(stripe('project'));
    await userEvent.keyboard('{Control>}{Tab}1{/Control}');
    await expect.poll(project).not.toBeNull();
    await expect
      .poll(() => document.activeElement?.closest('.cerebro-tool-window')?.getAttribute('data-id'))
      .toBe('project');
    // Delete closes the selected tab: b.ts, the one before a.ts.
    open('/r/src/a.ts');
    await userEvent.keyboard('{Control>}{Tab}');
    expect(selected()).toBe('b.ts');
    await userEvent.keyboard('{Delete}');
    expect(labels('right')).toEqual(['|a.ts||', '|c.ts||']);
    expect(env().editor.groups.flatMap((g) => g.tabs.map((t) => t.id))).not.toContain(
      '/r/src/b.ts',
    );
    // A tool window hides, and stays listed.
    await userEvent.keyboard('{ArrowLeft}');
    while (selected() !== 'Project') await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Delete}');
    expect(project()).toBeNull();
    expect(selected()).toBe('Project');
    await userEvent.keyboard('{Escape}{/Control}');
    expect(active()).toBe('/r/src/a.ts');
    await userEvent.click(stripe('project'));
  });

  it('lists the recent files with fewer than two tabs open, a name shared by its folder, and opens from Find Action', async () => {
    closeTabs();
    open('/r/lib/a.ts');
    await userEvent.click(q('.cerebro-statusbar'));
    await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
    await popupItems();
    await userEvent.keyboard('Switcher');
    await expect
      .poll(() => document.querySelector('.cerebro-popup-item__label')?.textContent)
      .toBe('Switcher');
    await userEvent.keyboard('{Enter}');
    await vi.waitUntil(() => document.querySelector('.cerebro-switcher'));
    // Closing a.ts showed c.ts, so it comes first among the closed.
    expect(labels('right').slice(0, 3)).toEqual(['|a.ts|lib|', '|c.ts||', '|a.ts|src|']);
    // Opened without Ctrl held, it stays until Enter.
    expect(selected()).toBe('c.ts');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(active).toBe('/r/src/a.ts');
  });
});

describe('the editor’s tabs, as Settings say', () => {
  it('have an icon, unless set not to, with no gap where it was', async () => {
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    const slot = () =>
      document.querySelector(
        '.cerebro-env-editor:not([hidden]) [data-tab="/r/src/a.ts"] .cerebro-editor-tab__icon',
      ) as HTMLElement;
    await expect.poll(() => slot().childElementCount).toBe(1);
    globalSettings.layers.global.set('editor.tabs.icons', false);
    await expect.poll(() => getComputedStyle(slot()).display).toBe('none');
    globalSettings.layers.global.reset('editor.tabs.icons');
    await expect.poll(() => slot().childElementCount).toBe(1);
  });
});

describe('a tab kept open when switching', () => {
  it('shows in every worktree, as its own worktree’s, named after it in the others', async () => {
    workspace.openOrActivate({ id: '/r/w', name: 'w', branch: 'w' });
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    answers.set('git.fileAt', { text: 'then\n' });
    const id = revisionTab('src/a.ts', 'c0ffee').id;
    env().editor.open(revisionTab('src/a.ts', 'c0ffee'));
    const shown = () => document.querySelector('.cerebro-env-editor:not([hidden])') as HTMLElement;
    const tab = () => shown().querySelector(`[data-tab="${id}"]`) as HTMLElement;
    await userEvent.click(await vi.waitUntil(tab), { button: 'right' });
    await menuItems();
    await userEvent.click(menuItem('Keep Open When Switching'));
    // In its own worktree, as it was.
    expect(tab().querySelector('.cerebro-editor-tab__detail')).toBeNull();
    workspace.activate('/r/w');
    await expect
      .poll(() => tab().querySelector('.cerebro-editor-tab__detail')?.textContent)
      .toBe('r');
    await userEvent.click(tab());
    // Read from its own worktree.
    await expect
      .poll(() => host('/r').params('git.fileAt').at(-1))
      .toEqual({ path: '/r', hash: 'c0ffee', file: 'src/a.ts' });
    // Closed in one, closed in all.
    (tab().querySelector('.cerebro-editor-tab__close') as HTMLElement).click();
    expect(workspace.kept).toEqual([]);
    expect(workspace.get('/r').editor.groups.flatMap((g) => g.tabs.map((t) => t.id))).not.toContain(
      id,
    );
    workspace.activate('/r');
    workspace.close('/r/w');
    answers.delete('git.fileAt');
  });
});

describe('saving', () => {
  const tabs = () => env().editor.groups.flatMap((group) => group.tabs.map((tab) => tab.id));

  it('says why it couldn’t, and closes the tabs of a file deleted on disk', async () => {
    // Another environment, without the file.
    workspace.openOrActivate({ id: '/r/w', name: 'w', branch: 'w' });
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    env().editor.open({ id: '/r/src/a.ts', title: 'a.ts' });
    await userEvent.click(await vi.waitUntil(code));
    await userEvent.keyboard('x');
    answers.set('fs.write', new Error('EROFS'));
    await userEvent.keyboard('{Control>}s{/Control}');
    expect(await dialogText()).toContain('EROFS');
    await closeAll();
    // Before the window closes: there's no one to tell.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await (globalThis as unknown as { cerebroSaveAll: () => Promise<void> }).cerebroSaveAll();
    expect(String(logged.mock.calls[0]?.[0])).toContain('EROFS');
    answers.set('fs.read', new Error('ENOENT'));
    answers.set('fs.exists', false);
    // Not through `vi.waitUntil`, which ticks the fake clock (50 ms a check, measured in Vitest's
    // source): a tick onto the documents' reading again (every 2 s) would close the tabs first.
    await userEvent.click(code() as HTMLElement);
    await userEvent.keyboard('{Control>}s{/Control}');
    await expect.poll(tabs).not.toContain('/r/src/a.ts');
  });
});

// After the Switcher's: the window stays known, and they list them all.
describe('the Tests tool window', () => {
  it('has the lines a run with coverage ran marked in the editor', async () => {
    const path = '/r/src/a.ts';
    env().editor.open({ id: path, title: 'a.ts' });
    const first = await vi.waitUntil(() => editorRoot()?.querySelector('.cm-line')?.textContent);
    const bars = () => editorRoot()?.querySelectorAll('.cerebro-coverage').length;
    expect(bars()).toBe(0);
    awaitCoverage('/t/c.json', env().id);
    const lines = { text: first, covered: [0], partial: [], missed: [] };
    notify('/r', 'tests.covered', { report: '/t/c.json', files: [{ path, ...lines }] });
    await expect.poll(bars).toBe(1);
  });

  it('shows what a test run found beside the Terminal, for the worktree in front', async () => {
    const window = () => document.querySelector('.cerebro-tool-window[data-id="tests"]');
    const asked = { targets: [], again: vi.fn(), only: vi.fn() };
    const file = { path: '/r/a.test.ts', tests: [], failure: 'No such module' };
    void awaitReport('/t/other.json', { ...asked, worktree: '/other' });
    notify('/r', 'tests.reported', { report: '/t/other.json', files: [file] });
    expect(window()).toBeNull();
    // Shown again for each run, wherever it was left.
    for (const report of ['/t/1.json', '/t/2.json']) {
      void awaitReport(report, { ...asked, worktree: env().id });
      notify('/r', 'tests.reported', { report, files: [file] });
      await expect.poll(() => window()?.textContent).toContain('No such module');
      await userEvent.click(window()?.querySelector('[aria-label^="Hide"]') as Element);
      await expect.poll(window).toBeNull();
    }
  });

  it('is shown by Review, where tests a commit ran failed', async () => {
    const window = () => document.querySelector('.cerebro-tool-window[data-id="tests"]');
    const { global } = globalSettings.layers;
    answers.set('git.changes', [{ path: 'src/a.ts', status: 'modified' }]);
    answers.set('fs.list', [{ path: '/r/package.json', name: 'package.json', kind: 'file' }]);
    answers.set('fs.read', { text: '{ "devDependencies": { "vitest": "5.0.0" } }' });
    answers.set('tests.report', { report: '/t/commit.json' });
    global.set('commit.runTests', true);
    try {
      await userEvent.click(stripe('commit'));
      await userEvent.click(
        await vi.waitUntil(() =>
          document.querySelector('.playground-changes [aria-label="Refresh"]'),
        ),
      );
      await expect
        .poll(() => document.querySelector('.playground-changes')?.textContent)
        .toContain('a.ts');
      const asked = host('/r').params('tests.report').length;
      await userEvent.type(
        document.querySelector('.playground-commit__message') as Element,
        'M{Control>}{Enter}{/Control}',
      );
      await expect.poll(() => host('/r').params('tests.report')).toHaveLength(asked + 1);
      const file = { path: '/r/src/a.test.ts', tests: [], failure: 'No such module' };
      const review = await vi.waitUntil(() => {
        // Once it's awaited: the answer is on its way.
        notify('/r', 'tests.reported', { report: '/t/commit.json', files: [file] });
        return [...document.querySelectorAll('.playground-commit__found')]
          .find((found) => found.textContent.startsWith('1 failed test'))
          ?.querySelector<HTMLElement>('button');
      });
      await userEvent.click(window()?.querySelector('[aria-label^="Hide"]') as Element);
      await expect.poll(window).toBeNull();
      review.click();
      await expect.poll(() => window()?.textContent).toContain('No such module');
      expect(host('/r').params('git.commit')).toEqual([]);
      await userEvent.clear(document.querySelector('.playground-commit__message') as Element);
      await userEvent.click(window()?.querySelector('[aria-label^="Hide"]') as Element);
    } finally {
      global.reset('commit.runTests');
      for (const method of ['git.changes', 'fs.list', 'fs.read', 'tests.report'])
        answers.delete(method);
    }
  });
});

describe('the Stack Trace tool window', () => {
  it('shows a trace pasted, its places opened in the editor', async () => {
    const window_ = () => document.querySelector('.cerebro-tool-window[data-id="stackTrace"]');
    const copied = vi.spyOn(navigator.clipboard, 'readText');
    copied.mockResolvedValue('at /ci/r/src/traced.ts:2:3');
    answers.set('git.files', ['src/traced.ts']);
    answers.set('fs.read', { text: 'const a = 1;\nconst b = 2;\n' });
    for (const again of [false, true]) {
      await userEvent.keyboard('{Control>}{Shift>}a{/Shift}{/Control}');
      await popupItems();
      await userEvent.keyboard('Analyze Stack Trace');
      await expect.poll(popupItems).toEqual(['Analyze Stack Trace…']);
      await userEvent.keyboard('{Enter}');
      await userEvent.click(
        await vi.waitUntil(() =>
          document.querySelector('.cerebro-dialog .cerebro-dialog__button--primary'),
        ),
      );
      const link = await vi.waitUntil(() => window_()?.querySelector('.playground-trace button'));
      if (again) await userEvent.click(link);
    }
    await expect.poll(() => env().editor.activeGroup.active).toBe('/r/src/traced.ts');
    await userEvent.click(window_()?.querySelector('[aria-label^="Hide"]') as Element);
    for (const method of ['git.files', 'fs.read']) answers.delete(method);
    copied.mockRestore();
    closeTabs();
  });
});

describe('the npm tool window', () => {
  it('lists the packages’ scripts in the npm window, from a package.json’s menu', async () => {
    const window_ = () => document.querySelector('.cerebro-tool-window[data-id="npm"]');
    const at = { path: '/r/package.json', name: 'package.json', kind: 'file' };
    answers.set('fs.list', ({ path }: { path: string }) => (path === '/r' ? [at] : []));
    answers.set('git.files', ['package.json']);
    answers.set('fs.read', { text: '{ "scripts": { "build": "tsc" } }' });
    const shown = document.querySelector('.cerebro-tool-window[data-id="project"]') !== null;
    if (!shown) await userEvent.click(stripe('project'));
    window.dispatchEvent(new Event('focus'));
    for (const again of [false, true]) {
      await userEvent.click(await vi.waitUntil(() => row(at.path)), { button: 'right' });
      expect(await menuItems()).toContain('Show npm Scripts');
      await userEvent.click(menuItem('Show npm Scripts'));
      await expect.poll(() => window_()?.textContent).toContain('buildtsc');
      if (again) break;
      await userEvent.click(window_()?.querySelector('[aria-label^="Hide"]') as Element);
      await expect.poll(window_).toBeNull();
    }
    await userEvent.dblClick(
      window_()?.querySelector('[data-key="/r/package.json:build"]') as Element,
    );
    await expect
      .poll(() => host('/r').params('terminal.write').at(-1))
      .toMatchObject({ data: 'npm run build\r' });
    shellsFor('/r').close(shellsFor('/r').active);
    await userEvent.click(window_()?.querySelector('[aria-label^="Hide"]') as Element);
    if (!shown) await userEvent.click(stripe('project'));
    for (const method of ['fs.list', 'git.files', 'fs.read']) answers.delete(method);
    window.dispatchEvent(new Event('focus'));
  });
});

describe('the window’s projects', () => {
  it('take in a project that joins, named on its tabs, a folder without git showing no branch', async () => {
    added({ path: '/n', name: 'n' });
    await expect.poll(() => env().id).toBe('/n');
    expect(status()[0]).toBe('n');
    await expect.poll(() => q('[aria-label^="Branch:"]')).toBeNull();
    expect(document.querySelector('.cerebro-env-tab--active')?.textContent).toContain('n');
    shownAgain('/r');
    await expect.poll(() => env().id).toBe('/r');
    await expect.poll(() => q('[aria-label^="Branch:"]')).not.toBeNull();
  });

  it('have their sessions at work listed over the status bar, with other windows’, to go to', async () => {
    const atWork = () => userEvent.click(q('.cerebro-statusbar__item[data-id="sessions"]'));
    const asks = { tool: 'AskUserQuestion', text: 'Red or blue?' };
    notify('/n', 'sessions.changed', {
      id: 'n1',
      name: 'Colours',
      cwd: '/n',
      state: 'waiting',
      time: 5,
      last: asks,
    });
    const session = { id: 'n1', name: 'Colours', project: '/n', projectName: 'n' };
    await expect
      .poll(() => told)
      .toContainEqual({ ...session, state: 'waiting', since: 5, last: asks });
    // Another project's of this window: it shows, then its tab.
    await atWork();
    await expect.poll(popupItems).toContain('Colours');
    expect(document.querySelector('.cerebro-popup')?.textContent).toContain('Red or blue?');
    await userEvent.keyboard('Colours{Enter}');
    await expect.poll(() => env().id).toBe('/n');
    expect(env().editor.activeGroup.active).toBe('session:n1');
    // Another window's: shown there.
    const other = { ...session, id: 'o1', name: 'Elsewhere', project: '/o', projectName: 'o' };
    othersAtWork([{ ...other, state: 'working', since: 1 }]);
    await atWork();
    await userEvent.keyboard('Elsewhere{Enter}');
    await expect.poll(() => calls).toContainEqual(['session', '/o', 'o1']);
    othersAtWork([]);
    // This window's, asked for in another.
    sessionAsked('tool', '/r');
    await expect.poll(() => env().id).toBe('/r');
    expect(env().editor.activeGroup.active).toBe('session:tool');
    // One there was before, found in another window's Session History: on its Chat, in its project.
    answers.set('sessions.adopt', {
      id: 'old',
      name: 'Old one',
      cwd: '/r',
      state: 'done',
      time: 1,
    });
    sessionAsked('old', '/r', {});
    await expect.poll(() => env().editor.activeGroup.active).toBe('session:old');
    expect(agentSessions.get('old')?.project).toBe('/r');
    closeTabs();
    // And from this window's, from the Agent Sessions' header.
    answers.set('sessions.history', [{ id: 'old', name: 'Old one', cwd: '/r', time: 1 }]);
    const agentsShown = document.querySelector('.cerebro-tool-window[data-id="agentSessions"]');
    if (!agentsShown) await userEvent.click(stripe('agentSessions'));
    await userEvent.click(q('button[aria-label="Session History…"]'));
    await expect.poll(popupItems).toEqual(['Old one']);
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => env().editor.activeGroup.active).toBe('session:old');
    closeTabs();
    if (!agentsShown) await userEvent.click(stripe('agentSessions'));
    answers.delete('sessions.adopt');
    answers.delete('sessions.history');
    agentSessions.delete('old');
    // None at work: said, from Search Everywhere.
    for (const s of agentSessions.values()) agentSessions.set(s.id, { ...s, state: 'done' });
    await doubleShift();
    await userEvent.keyboard('Sessions at Work');
    await expect.poll(popupItems).toContain('Sessions at Work');
    await userEvent.keyboard('{Enter}');
    await expect
      .poll(() => document.querySelector('.cerebro-popup')?.textContent)
      .toContain('No sessions at work');
    await userEvent.keyboard('{Escape}');
  });

  it('have a board each, there while another shows, whose cards start in their own', async () => {
    const shown = document.querySelector('.cerebro-tool-window[data-id="agentSessions"]');
    if (!shown) await userEvent.click(stripe('agentSessions'));
    await userEvent.click(q('button[aria-label="Board"]'));
    shownAgain('/n');
    await expect.poll(() => env().id).toBe('/n');
    await userEvent.click(q('button[aria-label="Board"]'));
    expect(env().editor.activeGroup.active).toBe('board:/n');
    env().editor.activate(env().editor.activeGroup.id, 'board:/r');
    const card = () => onBoard('[data-column="todo"] [data-card]');
    const kept = host('/n').params('cards.keep').length;
    await userEvent.click(onBoard('button[aria-label^="New Card"]'));
    await userEvent.type((await dialog()).querySelector('input') as HTMLInputElement, 'Mine');
    await press('Create');
    await expect.poll(card).toBeDefined();
    expect(host('/n').params('cards.keep')).toHaveLength(kept);
    await userEvent.click(card().querySelector('button') as HTMLElement);
    expect(env().id).toBe('/r');
    expect(env().editor.activeGroup.active).toMatch(/^session:/);
    closeTabs();
    if (!shown) await userEvent.click(stripe('agentSessions'));
  });

  it('have Quick Switch Scheme by its key', async () => {
    await userEvent.keyboard('{Control>}`{/Control}');
    await expect
      .poll(() => document.querySelector('.cerebro-menu')?.textContent)
      .toMatch(/^Switch1. Theme/);
    await userEvent.keyboard('{Escape}');
  });

  it('are listed in the Project popup, with the recent ones, which open', async () => {
    await userEvent.click(q('[aria-label^="Project:"]'));
    await expect.poll(popupItems).toEqual(['Open…', 'r', 'n', 'x']);
    await userEvent.keyboard('x{Enter}');
    await press('This Window');
    await expect.poll(() => calls).toContainEqual(['open', '/x', 'this', '/r']);
  });

  it('open a file from outside them by Open File, shown under External Files', async () => {
    const { project } = window.cerebro as NonNullable<Window['cerebro']>;
    const pick = vi.spyOn(project, 'pick');
    const openFile = async () => {
      await doubleShift();
      await userEvent.keyboard('Open File…');
      await expect.poll(popupItems).toContain('Open File…');
      await userEvent.keyboard('{Enter}');
    };
    await openFile();
    await expect.poll(() => pick.mock.calls).toEqual([[true]]);
    // Windows gives its own slashes.
    pick.mockResolvedValue('C:\\etc\\outside.txt');
    await openFile();
    await expect.poll(() => env().editor.activeGroup.active).toBe('C:/etc/outside.txt');
    env().editor.close(env().editor.activeGroup.id, 'C:/etc/outside.txt');
    pick.mockRestore();
  });

  it('take one opened in this window in the active one’s place', async () => {
    shownAgain('/n');
    added({ path: '/m', name: 'm', replaces: '/n' });
    await expect.poll(() => env().id).toBe('/m');
    await userEvent.click(q('[aria-label^="Project:"]'));
    await expect.poll(popupItems).toEqual(['Open…', 'r', 'm', 'x']);
  });

  it('close, the last closing the window', async () => {
    const closeProject = async () => {
      await doubleShift();
      await userEvent.keyboard('Close Project');
      await expect.poll(popupItems).toContain('Close Project');
      await userEvent.keyboard('{Enter}');
    };
    await closeProject();
    // One of the project left: `/r`'s.
    await expect.poll(() => env().id).toMatch(/^\/r/);
    expect(calls).toContainEqual(['close', '/m']);
    await closeProject();
    await expect.poll(() => calls).toContainEqual(['close', '/r']);
  });
});

describe('a window with no environment open', () => {
  it('says so in the status bar, with no index to show', async () => {
    for (const open of [...workspace.open]) workspace.close(open.id);
    await expect.poll(() => status()[0]).toBe('No environment');
    expect(status()[2]).toBe('Indexed');
  });
});
