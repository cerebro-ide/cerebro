// Plugins installed from disk, as WebStorm's "Install Plugin from Disk…": a folder with a
// `cerebro-plugin.json`, copied into the app's data folder, so the plugin stays as it was installed
// whatever becomes of the folder chosen. The page runs them (disk-plugins.tsx in the playground).

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { handle } from './ipc.js';

export const PLUGINS_LIST = 'cerebro:plugins:list';
export const PLUGINS_READ = 'cerebro:plugins:read';
export const PLUGINS_INSTALL = 'cerebro:plugins:install';
export const PLUGINS_UNINSTALL = 'cerebro:plugins:uninstall';

/** What says a folder is a plugin, and which. */
const MANIFEST = 'cerebro-plugin.json';

/** A plugin on disk, as its manifest says. */
export interface DiskPlugin {
  /** Dotted by publisher: `acme.clock`. */
  id: string;
  name: string;
  description?: string;
  version?: string;
  /** Who makes it. */
  vendor?: string;
  /** The address of its script, a module. */
  script: string;
}

/** An id that's a folder's name on every platform. */
const ID = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;

/** Not copied with a plugin: its script has all it needs, or files beside it. */
const NOT_COPIED = new Set(['.git', 'node_modules']);

/** The plugin in `folder`; throws, saying why, where it isn't one. */
export function readPlugin(folder: string): DiskPlugin {
  const wrong = (why: string) => new Error(`${folder} isn’t a Cerebro plugin: ${why}.`);
  let text: string;
  try {
    text = readFileSync(join(folder, MANIFEST), 'utf8');
  } catch {
    throw wrong(`it has no ${MANIFEST}`);
  }
  let manifest: Record<string, unknown> | null;
  try {
    manifest = JSON.parse(text) as typeof manifest;
  } catch (error) {
    throw wrong(`its ${MANIFEST} can’t be read (${(error as Error).message})`);
  }
  const said = (key: string) => {
    const value = manifest?.[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };
  const [id, name, main] = [said('id'), said('name'), said('main') ?? 'main.js'];
  if (id === undefined || !ID.test(id)) {
    throw wrong(`its ${MANIFEST} needs an "id" in lower case, dotted by publisher (acme.clock)`);
  }
  if (name === undefined) throw wrong(`its ${MANIFEST} needs a "name"`);
  const script = resolve(folder, main);
  const inside = relative(folder, script);
  if (inside.startsWith('..') || isAbsolute(inside) || !existsSync(script)) {
    throw wrong(`its script, ${main}, isn’t in it`);
  }
  const more = Object.fromEntries(
    (['description', 'version', 'vendor'] as const).flatMap((key) => {
      const value = said(key);
      return value === undefined ? [] : [[key, value]];
    }),
  );
  return { id, name, ...more, script: pathToFileURL(script).href };
}

/**
 * The plugins installed, each in a folder of `folder` named by its id and when it was installed: a
 * page keeps the modules it has loaded by their address, so one installed again needs another.
 */
export class PluginStore {
  constructor(
    private readonly folder: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** The folders a plugin's in: more than one only where an earlier one couldn't be deleted. */
  private foldersOf(id: string): string[] {
    return this.folders().filter((name) => name.startsWith(`${id}@`));
  }

  /** Every plugin's folder, the latest installed last. */
  private folders(): string[] {
    if (!existsSync(this.folder)) return [];
    const at = (name: string) => Number(name.split('@')[1]);
    return readdirSync(this.folder)
      .filter((name) => at(name) > 0)
      .sort((a, b) => at(a) - at(b));
  }

  /** The plugins installed, by name; one that can't be read any more is left out, and reported. */
  list(): DiskPlugin[] {
    const plugins = new Map<string, DiskPlugin>();
    for (const name of this.folders()) {
      try {
        const plugin = readPlugin(join(this.folder, name));
        plugins.set(plugin.id, plugin);
      } catch (error) {
        console.error(error);
      }
    }
    return [...plugins.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Installs the plugin in a folder, in place of the one with its id, if there is. */
  install(from: string): DiskPlugin {
    const { id } = readPlugin(from);
    const earlier = this.foldersOf(id);
    const to = join(this.folder, `${id}@${String(this.now())}`);
    // Whole or not at all: copied under a name that isn't a plugin's, then given its own.
    const copying = join(this.folder, 'copying');
    rmSync(copying, { recursive: true, force: true });
    mkdirSync(this.folder, { recursive: true });
    cpSync(from, copying, {
      recursive: true,
      // A link's file: the folder it leads to may go.
      dereference: true,
      filter: (path) => path === from || !NOT_COPIED.has(basename(path)),
    });
    renameSync(copying, to);
    this.delete(earlier);
    return readPlugin(to);
  }

  uninstall(id: string): void {
    this.delete(this.foldersOf(id));
  }

  private delete(names: readonly string[]): void {
    for (const name of names) rmSync(join(this.folder, name), { recursive: true, force: true });
  }
}

/** Lets pages list, install and uninstall plugins. */
export function installPlugins(store: PluginStore): void {
  handle(PLUGINS_LIST, () => store.list());
  handle(PLUGINS_READ, (_event, folder: unknown) => readPlugin(String(folder)));
  handle(PLUGINS_INSTALL, (_event, folder: unknown) => store.install(String(folder)));
  handle(PLUGINS_UNINSTALL, (_event, id: unknown) => {
    store.uninstall(String(id));
  });
}
