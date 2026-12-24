// The npm tool window: the project's packages' scripts, run and gone to.

import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { NpmView, setupNpmWindow } from '../src/npm-window.js';
import { SETTLE, setupServerChanges } from '../src/server-changes.js';
import { closeAll, FakeHost, menuItem, menuItems, project } from './fakes.js';

const files: Record<string, string> = {};
const host = new FakeHost({
  'git.files': () => [...Object.keys(files), 'a.ts'],
  'fs.read': ({ path }: { path: string }) => ({ text: files[path.slice('/r/'.length)] }),
});
const commands = new CommandRegistry();
const services = { commands, menus: new MenuRegistry(), keymap: new Keymap('other') };
const open = vi.fn();
const show = vi.fn();
const runScript = vi.fn(() => Promise.resolve());
let changed: () => void;
let dispose: (() => void) | undefined;

beforeAll(() => {
  useProjects([project('/r', host), project('/none', undefined)]);
  setupNpmWindow(services, { show, open, runScript });
  setupServerChanges((listener) => {
    changed = () => {
      listener('lsp.changed', { worktree: '/r' });
    };
  });
});
beforeEach(() => {
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  for (const name of Object.keys(files)) Reflect.deleteProperty(files, name);
  files['packages/app/package.json'] = '{\n  "scripts": { "start": "node ." } }';
  files['package.json'] = '{\n  "scripts": {\n    "build": "tsc -b",\n    "test": "vitest" } }';
  files['packages/none/package.json'] = '{}';
});
afterEach(async () => {
  await closeAll();
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const mount = () => {
  const handle = render(() => <NpmView services={services} runScript={runScript} />, document.body);
  dispose = () => {
    handle.dispose();
  };
};
const rows = () => [...document.querySelectorAll<HTMLElement>('.cerebro-tree-row')];
const texts = () =>
  rows().map((row) => row.querySelector('.cerebro-tree-row__content')?.textContent.trim());
const row = (text: string) => rows().find((r) => r.textContent.includes(text)) as HTMLElement;
const ALL = [
  'package.json',
  'buildtsc -b',
  'testvitest',
  'packages/app/package.json',
  'startnode .',
];

it('lists each package’s scripts, the project’s own first; a double click or Enter runs one', async () => {
  mount();
  await expect.poll(texts).toEqual(ALL);
  await userEvent.dblClick(row('build'));
  expect(runScript.mock.calls).toEqual([['/r', '/r/package.json', 'build']]);
  await userEvent.click(row('start'));
  await userEvent.keyboard('{Enter}');
  expect(runScript.mock.lastCall).toEqual(['/r', '/r/packages/app/package.json', 'start']);
});

it('runs a script and goes to it from its menu, or to its package', async () => {
  mount();
  await expect.poll(texts).toEqual(ALL);
  // Neither its menu nor the focus: nothing to act on.
  expect(commands.isEnabled('npm.jumpToSource')).toBe(false);
  expect(commands.isEnabled('npm.run')).toBe(false);
  expect(commands.get('npm.run')?.text?.(undefined)).toBe("Run ''");
  await userEvent.click(row('test'), { button: 'right' });
  expect(await menuItems()).toEqual(["Run 'test'", 'Jump to Source']);
  await userEvent.click(menuItem("Run 'test'"));
  expect(runScript.mock.calls).toEqual([['/r', '/r/package.json', 'test']]);
  await userEvent.click(row('test'));
  commands.execute('npm.jumpToSource');
  expect(open.mock.lastCall).toEqual([{ path: '/r/package.json', line: 3, column: 0 }]);
  await userEvent.click(row('packages/app'), { button: 'right' });
  expect(await menuItems()).toEqual(['Jump to Source']);
  await userEvent.click(menuItem('Jump to Source'));
  expect(open.mock.lastCall).toEqual([
    { path: '/r/packages/app/package.json', line: 0, column: 0 },
  ]);
});

it('follows the files as they change, down to none', async () => {
  mount();
  await expect.poll(texts).toEqual(ALL);
  await userEvent.click(row('start'));
  files['package.json'] = '{ "scripts": { "lint": "eslint" } }';
  changed();
  await expect
    .poll(texts, { timeout: SETTLE + 2000 })
    .toEqual(['package.json', 'linteslint', ...ALL.slice(3)]);
  // What's selected stays so.
  expect(row('start').getAttribute('aria-selected')).toBe('true');
  files['package.json'] = files['packages/app/package.json'] = '{}';
  changed();
  await expect.poll(() => document.body.textContent, { timeout: SETTLE + 2000 }).toBe('No scripts');
});

it('is the desktop app’s, where a host reads the files', () => {
  expect(commands.isEnabled('npm.showScripts')).toBe(false);
  vi.stubGlobal('cerebro', {});
  expect(commands.isEnabled('npm.showScripts')).toBe(true);
  // In the Project view's menu, only a package.json's.
  expect(commands.get('npm.showScripts')?.visible?.(undefined)).toBe(false);
  commands.execute('npm.showScripts');
  expect(show).toHaveBeenCalledTimes(1);
  workspace.openOrActivate({ id: '/none', name: 'none', branch: 'main' });
  mount();
  expect(document.body.textContent).toBe('npm scripts show in the desktop app.');
});
