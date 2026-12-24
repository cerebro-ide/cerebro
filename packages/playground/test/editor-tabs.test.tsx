import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import type { Environment } from '@cerebro-ide/layout';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentSessions } from '../src/agents.js';
import { setupEditorTabs, shownTip, shownTitle, tabStyle } from '../src/editor-tabs.js';
import { workspace } from '../src/environments.js';
import { globalSettings } from '../src/settings.js';
import { diffTab } from '../src/tab-ids.js';

const { global } = globalSettings.layers;
const set = (id: string, value: unknown) => {
  global.set(`editor.tabs.${id}`, value);
};
const tab = (path: string) => ({ id: path, title: path.split(/[\\/]/).at(-1) as string });
let env: Environment;

beforeEach(() => {
  env = workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});
afterEach(() => {
  for (const id of [
    'extensions',
    'directories',
    'paths',
    'sort',
    'atEnd',
    'limit',
    'afterClose',
    'placement',
    'rows',
    'close',
  ]) {
    global.reset(`editor.tabs.${id}`);
  }
  workspace.close('/r');
});

const open = (...paths: string[]) => {
  for (const path of paths) env.editor.open(tab(path));
};
const titles = () => env.editor.activeGroup.tabs.map((t) => shownTitle(t, env.editor));
const ids = () => env.editor.activeGroup.tabs.map((t) => t.id);

describe('a tab’s title', () => {
  it('has as many of its folders as tell it from the others of its name', () => {
    open('/r/a/x/index.ts', '/r/b/x/index.ts', '/r/c/index.ts', '/r/main.ts');
    // A diff of one isn't another file of its name.
    env.editor.open(diffTab('main.ts'));
    expect(titles()).toEqual(['a/x/index.ts', 'b/x/index.ts', 'c/index.ts', 'main.ts', 'main.ts']);
    set('directories', false);
    expect(titles().slice(0, 3)).toEqual(['index.ts', 'index.ts', 'index.ts']);
  });

  it('takes a path as Windows has it, and one that’s the end of another', () => {
    open('C:\\r\\a.ts', 'C:\\r\\s\\a.ts', 'a.ts');
    expect(titles()).toEqual(['r/a.ts', 's/a.ts', 'a.ts']);
  });

  it('goes without its extension, if set to; a dotfile’s name is whole', () => {
    open('/r/a.test.ts', '/r/.gitignore', '/r/x.d/Makefile', '/r/y.d/Makefile');
    set('extensions', false);
    expect(titles()).toEqual(['a.test', '.gitignore', 'x.d/Makefile', 'y.d/Makefile']);
    // Others keep theirs.
    agentSessions.set('s', {
      id: 's',
      name: 'Fix a.ts',
      cwd: '/r',
      state: 'done',
      time: 0,
      project: '/r',
    });
    expect(shownTitle({ id: 'session:s', title: '' }, env.editor)).toBe('Fix a.ts');
    agentSessions.delete('s');
  });
});

describe('a tab’s tooltip', () => {
  it('is its path, unless set not to be', () => {
    expect(shownTip(tab('/r/a.ts'))).toBe('/r/a.ts');
    set('paths', false);
    expect(shownTip(tab('/r/a.ts'))).toBe('');
    expect(shownTip(diffTab('a.ts'))).toBe('a.ts');
  });
});

it('shows the tabs in one row at the top, their close buttons on the right, unless set', () => {
  expect(tabStyle()).toEqual({ placement: 'top', rows: 'scroll', close: 'right' });
  set('placement', 'bottom');
  set('rows', 'several');
  set('close', 'left');
  expect(tabStyle()).toEqual({ placement: 'bottom', rows: 'several', close: 'left' });
});

describe('where tabs open and close', () => {
  it('is as Settings say, a session’s never closed for another', () => {
    env.editor.open({ id: 'session:s', title: '' });
    open(...Array.from({ length: 12 }, (_, i) => `/r/${String(i)}.ts`));
    expect(ids()).toEqual([
      'session:s',
      ...Array.from({ length: 10 }, (_, i) => `/r/${String(i + 2)}.ts`),
    ]);
    env.editor.activate(env.editor.activeGroupId, '/r/3.ts');
    set('atEnd', true);
    open('/r/new.ts');
    expect(ids().at(-1)).toBe('/r/new.ts');
    set('afterClose', 'recent');
    env.editor.close(env.editor.activeGroupId, '/r/new.ts');
    expect(env.editor.activeGroup.active).toBe('/r/3.ts');
  });

  it('changes what’s open with them; Configure Editor Tabs… shows them', async () => {
    const commands = new CommandRegistry();
    const settings = vi.fn();
    commands.register({ id: 'file.settings', label: 'Settings', run: settings });
    setupEditorTabs({ commands, menus: new MenuRegistry(), keymap: new Keymap('other') });
    open('/r/c.ts', '/r/a.ts', '/r/b.ts');
    set('sort', true);
    await expect.poll(ids).toEqual(['/r/a.ts', '/r/b.ts', '/r/c.ts']);
    set('limit', 2);
    await expect.poll(ids).toEqual(['/r/a.ts', '/r/b.ts']);
    commands.execute('editor.configureTabs');
    expect(settings.mock.calls[0]?.[0]).toEqual({ page: 'editor/tabs' });
  });
});
