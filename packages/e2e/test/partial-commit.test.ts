// Committing some of a file's changes: one left out in its diff's window, seen in the project's, the
// rest committed by git; then what was left out, put back in from the editor.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { diffWindow, findAction, KEYS, launch, type Running } from './app.js';

let running: Running;
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-partial-')));
const repo = join(root, 'project');
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const page = () => running.page;
const row = () => page().locator('.cerebro-tree-row[data-key$="changes:a.ts"]');
const isPartlyIn = () =>
  row()
    .locator('.playground-changes__include')
    .evaluate((box) => (box as HTMLInputElement).indeterminate);
const LINES = Array.from({ length: 12 }, (_, i) => `const line${String(i)} = ${String(i)};`);
const CHANGED = LINES.with(1, 'const first = 1;').with(9, 'const second = 9;');
const textOf = (lines: string[]) => `${lines.join('\n')}\n`;

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  // As written, on Windows too: its git may turn line breaks into its own.
  git('config', 'core.autocrlf', 'false');
  writeFileSync(join(repo, 'a.ts'), textOf(LINES));
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'First');
  writeFileSync(join(repo, 'a.ts'), textOf(CHANGED));
  running = await launch({
    CEREBRO_REPO: repo,
    CEREBRO_LANGUAGE_SERVERS: '',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  });
});

afterAll(async () => {
  await running.close();
  rmSync(root, { recursive: true, force: true });
});

const commit = async (message: string) => {
  await page().locator('.playground-commit__message').click();
  await page().keyboard.type(message);
  await page().keyboard.press('Control+Enter');
  await expect
    .poll(() => git('log', '-1', '--format=%s'), { timeout: 15_000 })
    .toBe(`${message}\n`);
};

it('commits a file but for the change left out in its diff’s window', async () => {
  await page().keyboard.press(KEYS.commit);
  await row().click();
  const diff = await diffWindow(running, () => page().keyboard.press('ControlOrMeta+d'));
  const checks = diff.locator('.cerebro-commitCheck:visible');
  await expect.poll(() => checks.count(), { timeout: 15_000 }).toBe(2);
  await checks.first().click();
  await expect.poll(() => checks.first().isChecked()).toBe(false);
  // The project's window is told.
  await expect.poll(isPartlyIn).toBe(true);
  await page().bringToFront();
  await commit('Second alone');
  expect(git('show', 'HEAD:a.ts')).toBe(textOf(LINES.with(9, 'const second = 9;')));
  expect(readFileSync(join(repo, 'a.ts'), 'utf8')).toBe(textOf(CHANGED));
  expect(git('status', '--porcelain')).toBe(' M a.ts\n');
  // What was left out still is.
  await expect.poll(() => row().locator('.playground-changes__include').isChecked()).toBe(false);
  await diff.close();
});

it('commits the rest once its lines are put in from the editor', async () => {
  await row().click();
  await page().keyboard.press('F4');
  const line = page().locator('.cerebro-editor-code:visible .cm-line', { hasText: 'first' });
  await line.click();
  // Once the file as committed is read: its changes are known by it.
  await page().locator('.cerebro-editor-code:visible .cerebro-change').first().waitFor();
  await findAction(page(), 'Include Lines into Commit');
  await expect.poll(() => row().locator('.playground-changes__include').isChecked()).toBe(true);
  await commit('And first');
  expect(git('show', 'HEAD:a.ts')).toBe(textOf(CHANGED));
  expect(git('status', '--porcelain')).toBe('');
});
