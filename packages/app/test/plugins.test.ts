import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => {
      handlers.set(channel, handler);
    },
  },
}));

const {
  installPlugins,
  PluginStore,
  PLUGINS_INSTALL,
  PLUGINS_LIST,
  PLUGINS_READ,
  PLUGINS_UNINSTALL,
  readPlugin,
} = await import('../src/plugins.js');

const temporary = () => mkdtempSync(join(tmpdir(), 'cerebro-plugins-'));
const CLOCK = { id: 'acme.clock', name: 'Clock' };

/** A plugin's folder, as its maker has it. */
function plugin(manifest: unknown = CLOCK, script = 'export const activate = () => {};'): string {
  const folder = temporary();
  writeFileSync(
    join(folder, 'cerebro-plugin.json'),
    typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
  );
  writeFileSync(join(folder, 'main.js'), script);
  return folder;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a plugin’s folder', () => {
  it('says what it is in its manifest', () => {
    const folder = plugin({ ...CLOCK, version: '1.2', vendor: 'Acme', description: ' ', more: 1 });
    const { script, ...said } = readPlugin(folder);
    expect(said).toEqual({ ...CLOCK, version: '1.2', vendor: 'Acme' });
    expect(fileURLToPath(script)).toBe(join(folder, 'main.js'));
    mkdirSync(join(folder, 'dist'));
    writeFileSync(join(folder, 'dist', 'a.js'), '');
    writeFileSync(
      join(folder, 'cerebro-plugin.json'),
      JSON.stringify({ ...CLOCK, main: './dist/a.js' }),
    );
    expect(readPlugin(folder).script).toMatch(/\/dist\/a\.js$/);
  });

  it('isn’t one’s, saying why, without what it needs', () => {
    const why = (folder: string) => {
      try {
        readPlugin(folder);
      } catch (error) {
        return (error as Error).message.replace(`${folder} isn’t a Cerebro plugin: `, '');
      }
      return undefined;
    };
    expect(why(temporary())).toBe('it has no cerebro-plugin.json.');
    expect(why(plugin('{'))).toMatch(/^its cerebro-plugin\.json can’t be read \(.+\)\.$/);
    for (const id of [undefined, 1, 'clock', '../a.b', 'Acme.Clock', 'a.b/c']) {
      expect(why(plugin({ name: 'Clock', id }))).toMatch(/needs an "id"/);
    }
    expect(why(plugin('null'))).toMatch(/needs an "id"/);
    expect(why(plugin({ id: 'a.b' }))).toMatch(/needs a "name"/);
    for (const main of ['../main.js', '/main.js', 'none.js']) {
      expect(why(plugin({ ...CLOCK, main }))).toBe(`its script, ${main}, isn’t in it.`);
    }
  });
});

describe('the plugins installed', () => {
  it('are copies, one of each, replaced when installed again, at another address', () => {
    const folder = join(temporary(), 'plugins');
    let now = 1;
    const store = new PluginStore(folder, () => now++);
    expect(store.list()).toEqual([]);
    const from = plugin();
    mkdirSync(join(from, 'node_modules'));
    mkdirSync(join(from, 'images'));
    writeFileSync(join(from, 'images', 'a.svg'), '<svg/>');
    const first = store.install(from);
    expect(first).toMatchObject(CLOCK);
    const at = fileURLToPath(new URL('.', first.script));
    expect(readdirSync(at).sort()).toEqual(['cerebro-plugin.json', 'images', 'main.js']);
    store.install(plugin({ id: 'acme.alarm', name: 'Alarm' }));
    // One whose id starts the same isn't it.
    store.install(plugin({ id: 'acme.clock-face', name: 'Face' }));
    writeFileSync(join(from, 'main.js'), 'export const activate = 2;');
    const second = store.install(from);
    expect(second.script).not.toBe(first.script);
    expect(readFileSync(new URL(second.script), 'utf8')).toBe('export const activate = 2;');
    expect(existsSync(at)).toBe(false);
    // As the next run finds them.
    expect(new PluginStore(folder).list().map(({ name }) => name)).toEqual([
      'Alarm',
      'Clock',
      'Face',
    ]);
    store.uninstall('acme.clock');
    expect(store.list().map(({ name }) => name)).toEqual(['Alarm', 'Face']);
  });

  it('are the others’ where one can’t be read, or was being copied', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const folder = temporary();
    const store = new PluginStore(folder);
    store.install(plugin());
    mkdirSync(join(folder, 'acme.broken@5'));
    mkdirSync(join(folder, 'copying'));
    writeFileSync(join(folder, 'copying', 'half.js'), '');
    expect(store.list().map(({ id }) => id)).toEqual(['acme.clock']);
    expect(errors).toHaveBeenCalledTimes(1);
    // What was left half copied isn't in the next one.
    const { script } = store.install(plugin({ id: 'acme.alarm', name: 'Alarm' }));
    expect(existsSync(new URL('half.js', script))).toBe(false);
  });

  it('are asked for by pages', async () => {
    installPlugins(new PluginStore(join(temporary(), 'plugins')));
    const ask = (channel: string, ...args: unknown[]) => handlers.get(channel)?.({}, ...args);
    const from = plugin();
    expect(await ask(PLUGINS_READ, from)).toMatchObject({ result: CLOCK });
    expect(await ask(PLUGINS_READ, undefined)).toMatchObject({
      error: expect.stringContaining('isn’t a Cerebro plugin') as unknown,
    });
    expect(await ask(PLUGINS_INSTALL, from)).toMatchObject({ result: CLOCK });
    expect(await ask(PLUGINS_LIST)).toMatchObject({ result: [CLOCK] });
    await ask(PLUGINS_UNINSTALL, CLOCK.id);
    expect(await ask(PLUGINS_LIST)).toEqual({ result: [] });
  });
});
