import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { ToolWindows } from '@cerebro-ide/layout';
import { PluginRegistry, ViewRegistry, type Plugin } from '@cerebro-ide/plugin-api';
import { Settings, SettingsLayer, SettingsRegistry } from '@cerebro-ide/settings';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { DiskPlugin } from '../src/bridge.js';
import {
  addDiskPlugins,
  addPlugins,
  disabledPlugins,
  loadDisabled,
  pluginsPage,
} from '../src/plugins-page.js';
import { closeAll, dialogText, press } from './fakes.js';

const STORAGE_KEY = 'cerebro.plugins.disabled';
let dispose: (() => void) | undefined;

afterEach(async () => {
  await closeAll();
  delete window.cerebro;
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  localStorage.clear();
  disabledPlugins.set(new Set());
});

function registry() {
  const settings = new SettingsRegistry();
  const values = new Settings(settings, {
    global: new SettingsLayer(settings, 'global'),
    repo: new SettingsLayer(settings, 'repo'),
    worktree: new SettingsLayer(settings, 'worktree'),
  });
  const commands = new CommandRegistry();
  return {
    commands,
    plugins: new PluginRegistry({
      commands,
      menus: new MenuRegistry(),
      keymap: new Keymap('other'),
      views: new ViewRegistry(new ToolWindows()),
      settings,
      settingsOf: () => values,
      hostOf: () => undefined,
      selectedFiles: { any: () => false, format: () => undefined },
      editors: {
        focused: () => undefined,
        format: () => undefined,
        beforeSave: () => ({ dispose: () => undefined }),
        onReformat: () => ({ dispose: () => undefined }),
        onPaste: () => ({ dispose: () => undefined }),
      },
    }),
  };
}

/** A plugin that adds a command named after it. */
const plugin = (id: string, description?: string): Plugin => ({
  id,
  name: id.toUpperCase(),
  ...(description === undefined ? {} : { description }),
  activate: (context) => {
    context.registerCommand({ id: `${id}.go`, label: 'Go', run: () => undefined });
  },
});

function show() {
  const page = pluginsPage();
  const handle = render(() => page.render(() => undefined), document.body);
  dispose = () => {
    handle.dispose();
  };
  return page;
}

const rows = () =>
  [...document.querySelectorAll('.playground-plugins__item')].map((item) => [
    item.querySelector('.playground-plugins__name')?.textContent,
    item.querySelector('input')?.checked,
    [...item.querySelectorAll('.playground-plugins__note')].map((n) => n.textContent).join(' | '),
  ]);

const box = (name: string) =>
  [...document.querySelectorAll('.playground-plugins__item')]
    .find((item) => item.querySelector('.playground-plugins__name')?.textContent === name)
    ?.querySelector('input') as HTMLInputElement;

describe('the plugins turned off', () => {
  it('are read from storage, or are none where it holds nothing readable', () => {
    expect(loadDisabled()).toEqual(new Set());
    localStorage.setItem(STORAGE_KEY, '{unreadable');
    expect(loadDisabled()).toEqual(new Set());
    localStorage.setItem(STORAGE_KEY, '["a"]');
    expect(loadDisabled()).toEqual(new Set(['a']));
  });
});

describe('the Plugins page', () => {
  it('lists nothing before the plugins are added', () => {
    const page = show();
    expect(rows()).toEqual([]);
    page.apply();
  });

  it('lists the plugins, all on, and turns one off and on again', async () => {
    const { commands, plugins } = registry();
    await addPlugins(plugins, [plugin('notes', 'Keeps notes.'), plugin('prettier')]);
    expect(commands.get('notes.go')).toBeDefined();
    const page = show();
    expect(rows()).toEqual([
      ['NOTES', true, 'Keeps notes.'],
      ['PRETTIER', true, ''],
    ]);
    expect(page.changed()).toBe(false);
    await userEvent.click(box('NOTES'));
    expect(page.changed()).toBe(true);
    // Not until it's applied.
    expect(commands.get('notes.go')).toBeDefined();
    page.apply();
    expect(commands.get('notes.go')).toBeUndefined();
    expect(plugins.plugins.has('notes')).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('["notes"]');
    expect(page.changed()).toBe(false);
    await userEvent.click(box('NOTES'));
    page.apply();
    await expect.poll(() => commands.get('notes.go')).toBeDefined();
    expect(localStorage.getItem(STORAGE_KEY)).toBe('[]');
  });

  it('leaves off the plugins turned off, and keeps them off where storage fails', async () => {
    disabledPlugins.set(new Set(['notes']));
    const { commands, plugins } = registry();
    await addPlugins(plugins, [plugin('notes')]);
    expect(commands.get('notes.go')).toBeUndefined();
    const page = show();
    expect(rows()).toEqual([['NOTES', false, '']]);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await userEvent.click(box('NOTES'));
    await userEvent.click(box('NOTES'));
    page.apply();
    expect(disabledPlugins.peek()).toEqual(new Set(['notes']));
    expect(commands.get('notes.go')).toBeUndefined();
  });

  it('says why one failed to start, and tries it again when applied; leaves one starting', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fails = true;
    let finish: () => void = () => undefined;
    const { commands, plugins } = registry();
    const broken: Plugin = {
      id: 'broken',
      name: 'Broken',
      activate: (context) => {
        if (fails) throw new Error('missing dependency');
        context.registerCommand({ id: 'broken.go', label: 'Go', run: () => undefined });
      },
    };
    const slow: Plugin = {
      id: 'slow',
      name: 'Slow',
      activate: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    };
    await addPlugins(plugins, [broken]);
    expect(errors).toHaveBeenCalledWith(new Error('missing dependency'));
    const adding = addPlugins(plugins, [broken, slow]);
    const page = show();
    expect(rows()).toEqual([
      ['Broken', true, 'Failed to start: missing dependency'],
      ['Slow', true, ''],
    ]);
    fails = false;
    page.apply();
    await expect.poll(() => commands.get('broken.go')).toBeDefined();
    expect(plugins.plugins.get('slow')?.state).toBe('activating');
    finish();
    await adding;
    expect(plugins.plugins.get('slow')?.state).toBe('active');
    expect(rows()[0]).toEqual(['Broken', true, '']);
  });
});

describe('the plugins from disk', () => {
  /** One whose script adds the command `<id>.go`, labelled `label`, or does what's said. */
  const onDisk = (id: string, label: string, script?: string): DiskPlugin => ({
    id,
    name: id.toUpperCase(),
    script: `data:text/javascript,${encodeURIComponent(
      script ??
        `export const activate = (context) => {
          context.registerCommand({ id: '${id}.go', label: '${label}', run: () => undefined });
        };`,
    )}`,
  });
  /** What the app has: the plugins installed, and those in folders. */
  const disk = {
    installed: [] as DiskPlugin[],
    folders: {} as Record<string, DiskPlugin>,
    picked: null as string | null,
  };
  const uninstall = vi.fn();
  const list = vi.fn(() => Promise.resolve(disk.installed));
  const read = (folder: string) => {
    const plugin = disk.folders[folder];
    return plugin ? Promise.resolve(plugin) : Promise.reject(new Error(`${folder} isn’t one`));
  };
  beforeEach(() => {
    disk.installed = [];
    disk.folders = {};
    disk.picked = null;
    uninstall.mockReset();
    window.cerebro = {
      project: { pick: () => Promise.resolve(disk.picked) },
      plugins: { list, read, install: read, uninstall },
    } as unknown as NonNullable<Window['cerebro']>;
  });
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLElement;
  const install = async (folder: string | null) => {
    disk.picked = folder;
    await userEvent.click(button('Install Plugin from Disk…'));
  };

  it('are added with the rest, but those turned off, and listed with who makes them', async () => {
    disk.installed = [
      {
        ...onDisk('a.clock', 'Go'),
        version: '1.2',
        vendor: 'Acme',
        description: 'Tells the time.',
      },
      onDisk('a.off', 'Go'),
      // Cerebro's own since.
      onDisk('notes', 'Theirs'),
    ];
    disabledPlugins.set(new Set(['a.off']));
    const { commands, plugins } = registry();
    await addPlugins(plugins, [plugin('notes')]);
    await addDiskPlugins();
    expect(commands.get('a.clock.go')).toBeDefined();
    expect(commands.get('a.off.go')).toBeUndefined();
    expect(commands.get('notes.go')?.label).toBe('Go');
    show();
    expect(rows()).toEqual([
      ['NOTES', true, ''],
      ['A.CLOCK1.2 · Acme', true, 'Tells the time.'],
      ['A.OFF', false, ''],
    ]);
  });

  it('that fail, or are slow to start, don’t keep the others, nor the page', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { commands, plugins } = registry();
    await addPlugins(plugins, []);
    disk.installed = [
      onDisk('a.slow', '', 'export const activate = () => new Promise(() => {});'),
      onDisk('a.none', '', 'export const other = 1;'),
      onDisk('a.clock', 'Go'),
    ];
    await addDiskPlugins();
    expect(commands.get('a.clock.go')).toBeDefined();
    expect(plugins.plugins.get('a.slow')?.state).toBe('activating');
    show();
    expect(rows()[1]?.[2]).toBe('Failed to start: its script has no “activate” function to call');
    // Nor does their list, unread.
    list.mockRejectedValueOnce(new Error('unreadable'));
    await addDiskPlugins();
    expect(errors).toHaveBeenLastCalledWith(new Error('unreadable'));
    // In a browser there are none.
    delete window.cerebro;
    await addDiskPlugins();
    expect(rows()).toHaveLength(3);
  });

  it('are installed from a folder, once that’s agreed to, in place of the one there is', async () => {
    const { commands, plugins } = registry();
    await addPlugins(plugins, [plugin('notes')]);
    const page = show();
    disk.folders = {
      '/clock': { ...onDisk('a.clock', 'One'), vendor: 'Acme' },
      '/clock2': onDisk('a.clock', 'Two'),
      '/notes': onDisk('notes', 'Theirs'),
    };
    // No folder chosen: nothing.
    await install(null);
    await install('/clock');
    await expect.poll(dialogText).toContain('A.CLOCK (Acme) doesn’t come from Cerebro.');
    await press('Cancel');
    expect(rows()).toHaveLength(1);
    await install('/clock');
    await press('Accept');
    await expect.poll(() => commands.get('a.clock.go')?.label).toBe('One');
    expect(rows()[1]).toEqual(['A.CLOCKAcme', true, '']);
    // Turned off, and installed again: on.
    await userEvent.click(box('A.CLOCKAcme'));
    page.apply();
    expect(commands.get('a.clock.go')).toBeUndefined();
    await install('/clock2');
    await expect.poll(dialogText).toContain('A.CLOCK doesn’t come from Cerebro.');
    await press('Accept');
    await expect.poll(() => commands.get('a.clock.go')?.label).toBe('Two');
    await expect.poll(rows).toEqual([
      ['NOTES', true, ''],
      ['A.CLOCK', true, ''],
    ]);
    expect(page.changed()).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBe('[]');
    // Not one, or Cerebro's own: said.
    await install('/else');
    await expect.poll(dialogText).toContain('/else isn’t one');
    await closeAll();
    await install('/notes');
    await expect.poll(dialogText).toContain('NOTES (notes) is one of Cerebro’s own plugins.');
  });

  it('are uninstalled, once that’s sure, with what they added', async () => {
    disk.installed = [onDisk('a.clock', 'Go')];
    const { commands, plugins } = registry();
    await addPlugins(plugins, [plugin('notes')]);
    await addDiskPlugins();
    show();
    expect([...document.querySelectorAll('.playground-link')]).toHaveLength(1);
    await userEvent.click(button('Uninstall'));
    await expect.poll(dialogText).toContain('uninstall the plugin “A.CLOCK”?');
    await press('Cancel');
    expect(uninstall).not.toHaveBeenCalled();
    await userEvent.click(button('Uninstall'));
    await press('Uninstall');
    await expect.poll(rows).toEqual([['NOTES', true, '']]);
    expect(uninstall).toHaveBeenCalledWith('a.clock');
    expect(commands.get('a.clock.go')).toBeUndefined();
  });
});
