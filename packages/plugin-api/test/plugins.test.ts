import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { ToolWindows } from '@cerebro-ide/layout';
import { Settings, SettingsLayer, SettingsRegistry } from '@cerebro-ide/settings';
import { describe, expect, it, vi } from 'vitest';
import {
  PluginRegistry,
  ViewRegistry,
  type BeforeSave,
  type Editors,
  type Host,
  type Plugin,
  type Reformat,
  type ViewContribution,
} from '../src/index.js';

function setup() {
  const commands = new CommandRegistry();
  const menus = new MenuRegistry();
  const keymap = new Keymap('other');
  const toolWindows = new ToolWindows();
  const views = new ViewRegistry(toolWindows);
  const settings = new SettingsRegistry();
  const values = new Settings(settings, {
    global: new SettingsLayer(settings, 'global'),
    repo: new SettingsLayer(settings, 'repo'),
    worktree: new SettingsLayer(settings, 'worktree'),
  });
  const hooks = new Set<BeforeSave>();
  const reformats = new Set<Reformat>();
  const pastes = new Map<Reformat, string>();
  const selectedFiles = { any: vi.fn(() => true), format: vi.fn() };
  const editors = {
    focused: vi.fn(() => '/r/a.ts'),
    format: vi.fn<Editors['format']>(),
    beforeSave: (hook: BeforeSave) => {
      hooks.add(hook);
      return {
        dispose: () => {
          hooks.delete(hook);
        },
      };
    },
    onReformat: (reformat: Reformat) => {
      reformats.add(reformat);
      return {
        dispose: () => {
          reformats.delete(reformat);
        },
      };
    },
    onPaste: (format: Reformat, name: string) => {
      pastes.set(format, name);
      return {
        dispose: () => {
          pastes.delete(format);
        },
      };
    },
  };
  const host: Host = { request: () => Promise.resolve(null) };
  const settingsOf = vi.fn(() => values);
  const hostOf = vi.fn(() => host);
  const plugins = new PluginRegistry({
    commands,
    menus,
    keymap,
    views,
    settings,
    settingsOf,
    hostOf,
    editors,
    selectedFiles,
  });
  return {
    commands,
    menus,
    keymap,
    toolWindows,
    views,
    plugins,
    settings,
    values,
    hooks,
    reformats,
    pastes,
    editors,
    selectedFiles,
    host,
    settingsOf,
    hostOf,
  };
}

const view = (id: string): ViewContribution => ({
  id,
  title: id,
  anchor: 'right',
  mount: (container) => {
    container.textContent = id;
    return undefined;
  },
});

/** A plugin that adds one of everything. */
const notes: Plugin = {
  id: 'cerebro.notes',
  name: 'Notes',
  activate(context) {
    context.registerCommand({ id: 'notes.clear', label: 'Clear Notes', run: () => undefined });
    context.contributeMenu({ menu: 'main/view', item: { command: 'notes.clear' } });
    context.bindKey('Ctrl+Alt+N', 'notes.clear');
    context.registerView(view('notes'));
  },
};

describe('ViewRegistry', () => {
  it('adds a view with its tool window, and removes both', () => {
    const { views, toolWindows } = setup();
    const added = views.register(view('notes'));
    expect(views.get('notes')?.title).toBe('notes');
    expect(toolWindows.windows.get('notes')?.anchor).toBe('right');
    added.dispose();
    added.dispose();
    expect(views.get('notes')).toBeUndefined();
    expect(toolWindows.windows.has('notes')).toBe(false);
  });

  it('refuses a view whose tool window exists', () => {
    const { views, toolWindows } = setup();
    toolWindows.register({ id: 'notes', title: 'Notes', anchor: 'left' });
    expect(() => views.register(view('notes'))).toThrow(/already registered/);
  });
});

describe('PluginRegistry', () => {
  it('activates a plugin, which contributes commands, menus, shortcuts and views', async () => {
    const { plugins, commands, menus, keymap, views } = setup();
    await plugins.add(notes);
    expect(plugins.plugins.get('cerebro.notes')?.state).toBe('active');
    expect(commands.get('notes.clear')?.label).toBe('Clear Notes');
    expect(menus.entries('main/view')).toEqual([{ command: 'notes.clear' }]);
    expect(keymap.shortcutsFor('notes.clear')).toEqual(['Ctrl+Alt+N']);
    expect(views.get('notes')).toBeDefined();
  });

  it('removes everything a plugin added when it’s removed', async () => {
    const { plugins, commands, menus, keymap, views } = setup();
    const cleanup = vi.fn();
    await plugins.add({
      ...notes,
      activate(context) {
        void notes.activate(context);
        context.onDispose(cleanup);
      },
    });
    plugins.remove('cerebro.notes');
    expect(plugins.plugins.has('cerebro.notes')).toBe(false);
    expect(commands.get('notes.clear')).toBeUndefined();
    expect(menus.entries('main/view')).toEqual([]);
    expect(keymap.shortcutsFor('notes.clear')).toEqual([]);
    expect(views.get('notes')).toBeUndefined();
    expect(cleanup).toHaveBeenCalledOnce();
    // Removing again, or something never added, does nothing.
    plugins.remove('cerebro.notes');
    plugins.remove('unknown');
  });

  it('adds settings and their page, a step before saving, and reaches settings, hosts and editors', async () => {
    const {
      plugins,
      settings,
      values,
      hooks,
      reformats,
      pastes,
      editors,
      selectedFiles,
      host,
      settingsOf,
      hostOf,
    } = setup();
    const hook: BeforeSave = () => Promise.resolve(undefined);
    const formatter = () => Promise.resolve({ text: '' });
    const words = { name: 'Format', formatted: String, unchanged: 'None' };
    const seen: unknown[] = [];
    await plugins.add({
      id: 'cerebro.format',
      name: 'Format',
      activate(context) {
        context.registerSettingsPage({ id: 'format', title: 'Format' });
        context.registerSetting({
          id: 'format.onSave',
          title: 'Run on save',
          page: 'format',
          type: 'boolean',
          default: false,
        });
        context.beforeSave(hook);
        context.onReformat(formatter);
        context.onPaste(formatter, 'P');
        seen.push(
          context.settings('/r/a.ts').get('format.onSave'),
          context.host('/r/a.ts'),
          context.editors.focused(),
        );
        context.editors.format(formatter, words);
        if (context.selectedFiles.any()) context.selectedFiles.format(formatter, 'F');
      },
    });
    expect(settings.pages.get('format')?.title).toBe('Format');
    expect(seen).toEqual([false, host, '/r/a.ts']);
    expect(settingsOf).toHaveBeenCalledWith('/r/a.ts');
    expect(hostOf).toHaveBeenCalledWith('/r/a.ts');
    expect(values.get('format.onSave')).toBe(false);
    expect(editors.format).toHaveBeenCalledWith(formatter, words);
    expect(selectedFiles.format).toHaveBeenCalledWith(formatter, 'F');
    expect([...hooks]).toEqual([hook]);
    expect([...reformats]).toEqual([formatter]);
    expect([...pastes]).toEqual([[formatter, 'P']]);
    plugins.remove('cerebro.format');
    expect(settings.pages.has('format')).toBe(false);
    expect(settings.get('format.onSave')).toBeUndefined();
    expect(hooks.size).toBe(0);
    expect(reformats.size).toBe(0);
    expect(pastes.size).toBe(0);
  });

  it('waits for an async activation', async () => {
    const { plugins, commands } = setup();
    let finish: () => void = () => undefined;
    const adding = plugins.add({
      id: 'slow',
      name: 'Slow',
      activate: async (context) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        context.registerCommand({ id: 'slow.go', label: 'Go', run: () => undefined });
      },
    });
    expect(plugins.plugins.get('slow')?.state).toBe('activating');
    finish();
    await adding;
    expect(plugins.plugins.get('slow')?.state).toBe('active');
    expect(commands.get('slow.go')).toBeDefined();
  });

  it('undoes at once what a plugin removed while activating adds after, even when added again', async () => {
    const { plugins, commands } = setup();
    const finish: (() => void)[] = [];
    const cleanup = vi.fn();
    const slow = (command: string, fail = false): Plugin => ({
      id: 'slow',
      name: 'Slow',
      activate: async (context) => {
        await new Promise<void>((resolve) => finish.push(resolve));
        context.registerCommand({ id: command, label: 'Go', run: () => undefined });
        context.onDispose(cleanup);
        if (fail) throw new Error('late');
      },
    });
    const first = plugins.add(slow('slow.first', true));
    plugins.remove('slow');
    // Added again while the first activation still awaits.
    const second = plugins.add(slow('slow.second'));
    finish[0]?.();
    await expect(first).rejects.toThrow('late');
    expect(commands.get('slow.first')).toBeUndefined();
    expect(cleanup).toHaveBeenCalledOnce();
    finish[1]?.();
    await second;
    // The first's failure didn't undo the second.
    expect(commands.get('slow.second')).toBeDefined();
    expect(plugins.plugins.get('slow')?.state).toBe('active');
  });

  it('undoes what a failing plugin added, and records why it failed', async () => {
    const { plugins, commands } = setup();
    await expect(
      plugins.add({
        id: 'broken',
        name: 'Broken',
        activate(context) {
          context.registerCommand({ id: 'broken.half', label: 'Half', run: () => undefined });
          throw new Error('missing dependency');
        },
      }),
    ).rejects.toThrow('missing dependency');
    expect(commands.get('broken.half')).toBeUndefined();
    const entry = plugins.plugins.get('broken');
    expect(entry?.state).toBe('failed');
    expect(entry?.error).toBe('missing dependency');
    await expect(
      plugins.add({
        id: 'odd',
        name: 'Odd',
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- what a careless plugin does
        activate: () => Promise.reject('a string'),
      }),
    ).rejects.toBe('a string');
    expect(plugins.plugins.get('odd')?.error).toBe('a string');
  });

  it('refuses a plugin added twice', async () => {
    const { plugins } = setup();
    await plugins.add(notes);
    await expect(plugins.add(notes)).rejects.toThrow(/already added/);
  });
});
