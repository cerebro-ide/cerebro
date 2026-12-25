// Quitting end to end: closing the app's last window ends its process, as IntelliJ's (on macOS, the
// last project's window shows the Welcome window first, and closing that quits).

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ended, launch, processesUnder, shown, type Running } from './app.js';

let running: Running;
// The real path: on Windows, the temporary folder can come with an 8.3 short name.
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-quit-')));
const repo = join(root, 'project');

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'README.md'), '# project');
  running = await launch({ CEREBRO_REPO: repo, CEREBRO_LANGUAGE_SERVERS: '' });
});

afterAll(async () => {
  await running.close();
  rmSync(root, { recursive: true, force: true });
});

/** Closes the app's one window as its title bar's close button does. */
const closeWindow = () =>
  running.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
  });

it('shows its window when it’s started again on the same data, the second copy quitting', async () => {
  const { app } = running;
  const { data, program, args } = await app.evaluate((electron) => {
    electron.app.once('second-instance', () => {
      Object.assign(globalThis, { startedAgain: true });
    });
    return {
      data: electron.app.getPath('userData'),
      program: process.execPath,
      // As the first was started.
      args: [
        ...(electron.app.commandLine.hasSwitch('no-sandbox') ? ['--no-sandbox'] : []),
        ...(electron.app.isPackaged ? [] : [electron.app.getAppPath()]),
      ],
    };
  });
  const second = spawn(program, args, {
    env: { ...process.env, TERM: 'xterm', CEREBRO_USER_DATA: data, CEREBRO_REPO: repo },
    stdio: 'ignore',
  });
  const code = await new Promise((resolve) => second.once('exit', resolve));
  expect(code).toBe(0);
  await expect
    .poll(() => app.evaluate(() => (globalThis as { startedAgain?: boolean }).startedAgain))
    .toBe(true);
  expect(app.windows()).toHaveLength(1);
}, 30_000);

it('quits when its last window closes, and its hosts end', { timeout: 30_000 }, async () => {
  const process = running.app.process();
  const under = processesUnder(process.pid as number);
  const exited = new Promise<void>((resolve) => {
    process.once('exit', () => {
      resolve();
    });
  });
  if (globalThis.process.platform === 'darwin') {
    const welcome = running.app.waitForEvent('window');
    await closeWindow();
    const page = await welcome;
    await shown(running.app, page);
    await page.locator('.playground-welcome').waitFor();
  }
  // Playwright told of it too, as on Windows in CI, where the app's process can't be asked after.
  const closed = running.app.waitForEvent('close');
  await closeWindow();
  await exited;
  await closed;
  // Its hosts too, which finish after it: until then the project's folder can't go on Windows.
  await ended(under);
});
