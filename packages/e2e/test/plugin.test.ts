// A plugin from disk end to end: installed from its folder in Settings → Plugins, its tool window and
// command there at once and after a restart, and gone once it's uninstalled.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { findAction, KEYS, launch, type Running } from './app.js';

let running: Running;
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-plugin-')));
const repo = join(root, 'project');
const folder = join(root, 'clock');
const page = () => running.page;

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'cerebro-plugin.json'),
    JSON.stringify({ id: 'acme.clock', name: 'Clock', version: '1.0', vendor: 'Acme' }),
  );
  // With a file beside its script.
  writeFileSync(join(folder, 'time.js'), "export const time = 'half past two';");
  writeFileSync(
    join(folder, 'main.js'),
    `import { time } from './time.js';
    export function activate(context) {
      let shown;
      context.registerView({
        id: 'acme.clock', title: 'Clock', anchor: 'right', icon: 'note',
        mount(container) {
          shown = document.createElement('p');
          shown.className = 'acme-clock';
          shown.textContent = time;
          container.append(shown);
        },
      });
      context.registerCommand({
        id: 'acme.clock.stop', label: 'Stop the Clock',
        run: () => { shown.textContent = 'stopped'; },
      });
    }`,
  );
  running = await launch({ CEREBRO_REPO: repo, CEREBRO_LANGUAGE_SERVERS: '' });
});

afterAll(async () => {
  await running.close();
  rmSync(root, { recursive: true, force: true });
});

const clock = () => page().locator('.acme-clock');
const stripe = () => page().locator('.cerebro-stripe-button[data-id="acme.clock"]');
const openPlugins = async () => {
  await page().keyboard.press(KEYS.settings);
  await page().locator('[data-page="plugins"]').click();
};
const press = (label: string) =>
  page().locator('.cerebro-dialog__button', { hasText: label }).last().click();

it('installs a plugin from its folder, once agreed to, and runs it', async () => {
  // The system's dialog can't be driven: it answers with the folder.
  await running.app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [chosen] });
  }, folder);
  await openPlugins();
  await press('Install Plugin from Disk…');
  await page().locator('.playground-plugins__notice').waitFor();
  await press('Accept');
  await page().locator('.playground-plugins__item', { hasText: 'Clock' }).waitFor();
  await press('OK');
  await stripe().click();
  await expect.poll(() => clock().textContent()).toBe('half past two');
  await findAction(page(), 'Stop the Clock');
  await expect.poll(() => clock().textContent()).toBe('stopped');
});

it('has it after a restart, its tool window open as it was, whatever became of the folder', async () => {
  rmSync(folder, { recursive: true });
  await running.restart();
  await clock().waitFor({ timeout: 15_000 });
  expect(await clock().textContent()).toBe('half past two');
});

it('uninstalls it, with what it added', async () => {
  await openPlugins();
  await page().locator('.playground-plugins__item button', { hasText: 'Uninstall' }).click();
  await press('Uninstall');
  await stripe().waitFor({ state: 'detached' });
  expect(await clock().count()).toBe(0);
  await press('OK');
  await running.restart();
  expect(await stripe().count()).toBe(0);
  expect(running.messages.filter((message) => message.includes('plugin'))).toEqual([]);
});
