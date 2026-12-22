// The Git tool window's Log end to end: a repository's commits, with a branch merged back, a tag
// and the branch checked out, from real git through the host; read again with the focus back.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { diffWindow, launch, type Running } from './app.js';

let running: Running;
// The real path: on Windows, the temporary folder can come with an 8.3 short name.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-log-')));
const repo = join(root, 'project');
let time = 1_700_000_000;
/** Git in the repository, each commit a second after the last, so the order is known. */
const git = (...args: string[]) => {
  time += 1;
  const date = `${String(time)} +0000`;
  return execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
};
const commit = (message: string) => {
  writeFileSync(join(repo, 'file.txt'), `${message}\n`);
  git('add', '.');
  git('commit', '-qm', message);
};
/** Through the host, which runs git: longer than `expect.poll`'s second (rule "End-to-end"). */
const HOST = { timeout: 15_000 };

const page = () => running.page;
const subjects = () => page().locator('.playground-log__message').allTextContents();
/**
 * One of the Log toolbar's filters and actions, in the popup its » shows them in when pointed at:
 * the popup lies over the », so a click there would land on what's in it.
 */
const inToolbar = async (selector: string) => {
  const popup = page().locator('.cerebro-toolbar-row__popup');
  if ((await popup.count()) === 0) {
    const more = page().locator('.playground-log__toolbar .cerebro-toolbar-row__more');
    // In case it's hidden again (it was, when the window was resized after it showed): what was seen.
    if (!(await more.isVisible()))
      console.log(
        'The » is hidden:',
        await page().evaluate(() => ({
          window: [innerWidth, innerHeight],
          toolbar: document.querySelector('.playground-log__toolbar')?.getBoundingClientRect()
            .width,
          row: document
            .querySelector('.playground-log__toolbar .cerebro-toolbar-row')
            ?.getBoundingClientRect().width,
          // Wider than shown, with the » hidden: the row's fit (in an animation frame) hasn't run.
          items: (() => {
            const items = document.querySelector(
              '.playground-log__toolbar .cerebro-toolbar-row__items',
            );
            return items && { scroll: items.scrollWidth, client: items.clientWidth };
          })(),
          visibility: document.visibilityState,
          focused: document.hasFocus(),
        })),
        // Whether the page's animation frames run, where the row fits its items: frames in 500 ms.
        await page().evaluate(
          () =>
            new Promise<number>((resolve) => {
              let frames = 0;
              const count = () => {
                frames++;
                requestAnimationFrame(count);
              };
              requestAnimationFrame(count);
              setTimeout(() => {
                resolve(frames);
              }, 500);
            }),
        ),
        await running.app.evaluate(({ BrowserWindow, screen }) => ({
          windows: BrowserWindow.getAllWindows().map((window) => window.getBounds()),
          screen: screen.getPrimaryDisplay().workArea,
        })),
      );
    await more.hover({ force: true });
  }
  return popup.locator(selector);
};

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commit('First');
  git('checkout', '-qb', 'side');
  commit('On the side');
  git('checkout', '-q', 'main');
  writeFileSync(join(repo, 'other.txt'), 'other\n');
  git('add', '.');
  git('commit', '-qm', 'On main');
  git('merge', '-q', '--no-ff', '-m', 'Merge side', 'side');
  git('tag', 'v1');
  // As narrow as CI's macOS and Windows windows came out: the Log's toolbar hides its filters and
  // Refresh behind its » here, on every platform.
  running = await launch({
    CEREBRO_REPO: repo,
    CEREBRO_LANGUAGE_SERVERS: '',
    CEREBRO_WINDOW_SIZE: '1024x768',
  });
});

afterAll(async () => {
  await running.close();
  rmSync(root, { recursive: true, force: true });
});

it('lists the commits newest first, with the graph and the refs at each', async () => {
  await page().locator('.cerebro-stripe-button[data-id="git"]').click();
  await expect.poll(subjects, HOST).toEqual(['Merge side', 'On main', 'On the side', 'First']);
  const refs = (row: number) =>
    page()
      .locator('.cerebro-tool-window[data-id="git"] .playground-log__list .cerebro-tree-row')
      .nth(row)
      .locator('.playground-log__ref')
      .allTextContents();
  expect(await refs(0)).toEqual(['main', 'v1']);
  expect(await refs(2)).toEqual(['side']);
  // The merge's second parent in a lane of its own: the graph is two lanes wide.
  expect(await page().locator('.playground-log__graph').first().getAttribute('width')).toBe('34');
  expect(await page().locator('.playground-log__author').first().textContent()).toBe('Ada');
  // A commit made outside the app shows when the window gets the focus back.
  commit('Later');
  await page().evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect
    .poll(subjects, HOST)
    .toEqual(['Later', 'Merge side', 'On main', 'On the side', 'First']);
});

it('shows a commit’s files and message, and opens a file’s diff between it and its parent', async () => {
  const log = page().locator('.cerebro-tool-window[data-id="git"]');
  await log.locator('.cerebro-tree-row', { hasText: 'On the side' }).click({ force: true });
  const file = log.locator('.playground-log__files .cerebro-tree-row', { hasText: 'file.txt' });
  await file.waitFor(HOST);
  expect(await log.locator('.playground-log__details-subject').textContent()).toBe('On the side');
  // The diff, in a window of its own: the first commit's text on the left, the side's on the right.
  const diff = await diffWindow(running, () => file.dblclick({ force: true }));
  const added = diff.locator('.cerebro-editor-diff .cm-diff-b .cm-diff-line');
  await expect.poll(() => added.allTextContents(), HOST).toEqual(['On the side']);
  expect(await diff.title()).toMatch(/^file\.txt \([0-9a-f]{8}\.\.[0-9a-f]{8}\)$/);
  // Escape closes it, as IntelliJ's.
  const closed = diff.waitForEvent('close');
  // Gone as the key goes down: the key's release finds no page (measured), so it may fail.
  await diff.keyboard.press('Escape').catch(() => undefined);
  await closed;
});

it('filters by the branch double-clicked in its pane, or chosen in the toolbar, and refreshes', async () => {
  const log = page().locator('.cerebro-tool-window[data-id="git"]');
  const branch = log.locator('.playground-log__branches .cerebro-tree-row', { hasText: /^side$/ });
  await branch.waitFor(HOST);
  await branch.dblclick({ force: true });
  await expect.poll(subjects, HOST).toEqual(['On the side', 'First']);
  const filter = await inToolbar('.cerebro-toolbar-dropdown[aria-label^="Branch:"]');
  expect(await filter.textContent()).toBe('Branch: side');
  await filter.click({ force: true });
  await page().locator('.cerebro-popup-item', { hasText: 'All' }).first().waitFor();
  await page().keyboard.press('Enter');
  await expect.poll(subjects, HOST).toHaveLength(5);
  // A commit made outside the app shows on Refresh.
  commit('After refresh');
  await (await inToolbar('[data-command="log.refresh"]')).click({ force: true });
  await expect.poll(async () => (await subjects())[0], HOST).toBe('After refresh');
  // Away from the popup: it goes.
  await page().locator('.cerebro-statusbar').click({ force: true });
  await expect.poll(() => page().locator('.cerebro-toolbar-row__popup').count()).toBe(0);
});

it('filters by text on Enter, in any case or as typed, and by a hash', async () => {
  const log = page().locator('.cerebro-tool-window[data-id="git"]');
  const field = log.locator('.playground-log__search-field');
  await field.click({ force: true });
  await field.fill('on');
  await page().keyboard.press('Enter');
  // In any case, in the messages of every branch.
  await expect.poll(subjects, HOST).toEqual(['On main', 'On the side']);
  await log.locator('.playground-log__search [aria-label="Match Case"]').click({ force: true });
  await expect.poll(subjects, HOST).toEqual([]);
  await log.locator('.playground-log__search [aria-label="Match Case"]').click({ force: true });
  const hash = git('rev-parse', '--short', 'HEAD~1').trim();
  await field.fill(hash);
  await page().keyboard.press('Enter');
  await expect.poll(subjects, HOST).toEqual(['Later']);
  await log.locator('.playground-log__search-clear').click({ force: true });
  await expect.poll(subjects, HOST).toHaveLength(6);
});

it('filters by user and by date, each cleared with its X', async () => {
  git(
    '-c',
    'user.name=Bob',
    '-c',
    'user.email=bob@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'By Bob',
  );
  await (await inToolbar('[data-command="log.refresh"]')).click({ force: true });
  await expect.poll(async () => (await subjects())[0], HOST).toBe('By Bob');
  await (await inToolbar('.cerebro-toolbar-dropdown[aria-label^="User"]')).click({ force: true });
  await page().keyboard.type('bob');
  await page().locator('.cerebro-popup-item', { hasText: 'Bob' }).first().waitFor(HOST);
  await page().keyboard.press('Enter');
  await expect.poll(subjects, HOST).toEqual(['By Bob']);
  await (await inToolbar('[aria-label="Clear User"]')).click({ force: true });
  await expect.poll(subjects, HOST).toHaveLength(7);
  // The commits here were made in 2023: none in the last 24 hours.
  await (await inToolbar('.cerebro-toolbar-dropdown[aria-label^="Date"]')).click({ force: true });
  await page().locator('.cerebro-popup-item', { hasText: 'Last 24 hours' }).waitFor();
  await page().keyboard.press('ArrowDown');
  await page().keyboard.press('Enter');
  await expect.poll(subjects, HOST).toEqual([]);
  await (await inToolbar('[aria-label="Clear Date"]')).click({ force: true });
  await expect.poll(subjects, HOST).toHaveLength(7);
});

it('filters by paths typed or checked in the tree, cleared with its X', async () => {
  await (await inToolbar('.cerebro-toolbar-dropdown[aria-label^="Paths"]')).click({ force: true });
  await page().locator('.cerebro-popup-item', { hasText: 'Select…' }).waitFor();
  await page().keyboard.press('Enter');
  await page().locator('.playground-values__field:focus').waitFor();
  await page().keyboard.type('other.txt');
  await page().keyboard.press('ControlOrMeta+Enter');
  await expect.poll(subjects, HOST).toEqual(['On main']);
  // In the tree: other.txt unchecked, file.txt checked.
  await (await inToolbar('.cerebro-toolbar-dropdown[aria-label^="Paths"]')).click({ force: true });
  await page().locator('.cerebro-popup-item', { hasText: 'Select in Tree…' }).waitFor();
  await page().keyboard.press('ArrowDown');
  await page().keyboard.press('Enter');
  const box = (name: string) => page().locator(`.playground-paths input[aria-label="${name}"]`);
  await box('other.txt').waitFor(HOST);
  await box('other.txt').click({ force: true });
  await box('file.txt').click({ force: true });
  await page().locator('.cerebro-dialog__button--primary').click({ force: true });
  // The merge leaves file.txt as the side has it: git simplifies it away.
  await expect.poll(subjects, HOST).toEqual(['After refresh', 'Later', 'On the side', 'First']);
  await (await inToolbar('[aria-label="Clear Paths"]')).click({ force: true });
  await expect.poll(subjects, HOST).toHaveLength(7);
});

it('tags the commit right-clicked, from its menu’s New Tag…, and shows the tag at it', async () => {
  const log = page().locator('.cerebro-tool-window[data-id="git"]');
  const row = log.locator('.playground-log__list .cerebro-tree-row', { hasText: 'On the side' });
  await row.click({ button: 'right', force: true });
  await page().locator('.cerebro-menu-item', { hasText: 'New Tag…' }).click({ force: true });
  const box = page().locator('.cerebro-dialog');
  expect(await box.locator('.cerebro-dialog__title').textContent()).toBe(
    `Create New Tag On ${git('rev-parse', 'side').trim()}`,
  );
  await page().keyboard.type('side-e2e');
  await page().keyboard.press('Enter');
  await expect
    .poll(() => git('rev-parse', 'side-e2e^{}').trim(), HOST)
    .toBe(git('rev-parse', 'side').trim());
  await expect
    .poll(() => row.locator('.playground-log__ref').allTextContents(), HOST)
    .toEqual(['side', 'side-e2e']);
});

it('resets the branch to the commit right-clicked, from Reset Current Branch to Here…', async () => {
  const log = page().locator('.cerebro-tool-window[data-id="git"]');
  const later = git('log', '-1', '--format=%H', '--grep=^Later$').trim();
  const row = log.locator('.playground-log__list .cerebro-tree-row', { hasText: 'Later' });
  await row.click({ button: 'right', force: true });
  await page()
    .locator('.cerebro-menu-item', { hasText: 'Reset Current Branch to Here…' })
    .click({ force: true });
  const box = page().locator('.cerebro-dialog');
  expect(await box.locator('.cerebro-dialog__title').textContent()).toBe('Git Reset');
  // Mixed, IntelliJ's default: the branch moved, the file as it was.
  await page().keyboard.press('Enter');
  await expect.poll(() => git('rev-parse', 'HEAD').trim(), HOST).toBe(later);
  expect(git('status', '--porcelain').trim()).toBe('M file.txt');
  await expect.poll(async () => (await subjects())[0], HOST).toBe('Later');
});

it('shows a file’s history up to a commit in a tab of its own, the selected revision’s diff beside it', async () => {
  const window = page().locator('.cerebro-tool-window[data-id="git"]');
  await window
    .locator('.playground-log__list .cerebro-tree-row', { hasText: 'On the side' })
    .click({ force: true });
  const file = window.locator('.playground-log__files .cerebro-tree-row', { hasText: 'file.txt' });
  await file.waitFor(HOST);
  await file.click({ button: 'right', force: true });
  await page()
    .locator('.cerebro-menu-item', { hasText: 'History Up to Here' })
    .click({ force: true });
  const side = git('rev-parse', '--short=8', 'side').trim();
  const tabs = window.locator('.cerebro-tool-tab');
  await expect
    .poll(() => tabs.allTextContents(), HOST)
    .toEqual(['Log', `History: file.txt (${side})`]);
  const history = window.locator('.playground-history');
  const rows = history.locator('.cerebro-tree-row');
  await expect
    .poll(() => rows.locator('.playground-log__message').allTextContents(), HOST)
    .toEqual(['On the side', 'First']);
  await rows.first().click({ force: true });
  const added = history.locator('.playground-history__diff .cm-diff-b .cm-diff-line');
  await expect.poll(() => added.allTextContents(), HOST).toEqual(['On the side']);
  // Closed, the Log shows again, as the later tests expect.
  await window.locator('.cerebro-tool-tab__close').click({ force: true });
  await expect.poll(() => tabs.count()).toBe(0);
});
