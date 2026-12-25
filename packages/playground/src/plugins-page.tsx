// Settings → Plugins, as IntelliJ's Installed tab: each plugin, its name and what it does, with a
// checkbox that turns it on or off. Every plugin is on until it's turned off (Ido, 2026-11-04: "for
// now all plugins we create should be enabled by default"). Turning one off removes it and all it
// added at once, where IntelliJ mostly asks to restart; which are off is kept in the browser's
// storage, as the settings are.
//
// Under them, Install Plugin from Disk…, as WebStorm's gear there: a plugin's folder, copied into the
// app's data by its main process (plugins.ts in `app`), whose script the page loads and runs as one
// of Cerebro's own, with all they can do; so it's asked about first, as WebStorm's notice does.

import type { Plugin, PluginContext, PluginRegistry } from '@cerebro-ide/plugin-api';
import { batch, signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { CustomPage } from '@cerebro-ide/ui-settings';
import type { DiskPlugin } from './bridge.js';

const STORAGE_KEY = 'cerebro.plugins.disabled';

/** The plugins turned off, as saved; none where they can't be read. */
export function loadDisabled(): ReadonlySet<string> {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return new Set(JSON.parse(saved) as string[]);
  } catch {
    // Unreadable storage leaves every plugin on.
  }
  return new Set();
}

/** The ids of the plugins turned off. */
export const disabledPlugins = signal<ReadonlySet<string>>(loadDisabled());

/** How long the page waits for the plugins from disk as it starts, in milliseconds. */
const DISK_WAIT = 1000;

/** A plugin the page lists; one from disk has what its manifest says too. */
type Listed = Plugin & { disk?: DiskPlugin };

/** The plugins there are, on or off. */
const listed = signal<readonly Listed[]>([]);
/** The registry the ones on are in. */
let registry: PluginRegistry | undefined;

/** Adds a plugin; one whose activation fails says so on the page, and in the console. */
async function turnOn(plugin: Plugin): Promise<void> {
  await registry?.add(plugin).catch((error: unknown) => {
    console.error(error);
  });
}

/** Adds the plugins that aren't turned off, and lists them all on the Plugins page. */
export async function addPlugins(to: PluginRegistry, plugins: readonly Plugin[]) {
  registry = to;
  listed.set(plugins);
  const off = disabledPlugins.peek();
  for (const plugin of plugins) if (!off.has(plugin.id)) await turnOn(plugin);
}

/** A plugin from disk: its script's `activate`, once it's loaded. */
const fromDisk = (disk: DiskPlugin): Listed => ({
  id: disk.id,
  name: disk.name,
  ...(disk.description === undefined ? {} : { description: disk.description }),
  disk,
  activate: async (context) => {
    const module = (await import(/* @vite-ignore */ disk.script)) as {
      activate?: (context: PluginContext) => void | Promise<void>;
    };
    if (typeof module.activate !== 'function') {
      throw new Error('its script has no “activate” function to call');
    }
    await module.activate(context);
  },
});

/**
 * Adds the plugins installed from disk, together. Resolves once they've started, so that the layout
 * is restored with their tool windows; or after a second, as one that's slow, or never starts, isn't
 * the rest's to wait for.
 */
export async function addDiskPlugins(): Promise<void> {
  const disk =
    (await window.cerebro?.plugins.list().catch((error: unknown) => {
      console.error(error);
    })) ?? [];
  // One since made part of Cerebro is Cerebro's.
  const plugins = disk.filter(({ id }) => !isListed(id)).map(fromDisk);
  listed.set([...listed.peek(), ...plugins]);
  const off = disabledPlugins.peek();
  await Promise.race([
    Promise.all(plugins.filter(({ id }) => !off.has(id)).map(turnOn)),
    new Promise((resolve) => setTimeout(resolve, DISK_WAIT)),
  ]);
}

const isListed = (id: string) => listed.peek().some((plugin) => plugin.id === id);

/** Which are off, kept for the next run. */
function setDisabled(off: ReadonlySet<string>): void {
  disabledPlugins.set(off);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...off]));
  } catch {
    // Storage may be full or blocked; the plugins stay as chosen until reload.
  }
}

/** Asks, resolving whether the user agreed. */
const agreed = async (title: string, label: string, content: () => Node): Promise<boolean> =>
  (await openDialog<true>({ title, ok: { label, accept: () => true }, content }).result) === true;

/** Takes a plugin from disk out of the page. */
function takeOut(id: string): void {
  registry?.remove(id);
  listed.set(listed.peek().filter((plugin) => plugin.id !== id));
}

/** Install Plugin from Disk…: asks for its folder, says what it can do, installs it and turns it on. */
async function installFromDisk(bridge: Bridge): Promise<string | undefined> {
  const folder = await bridge.project.pick();
  if (folder === null) return undefined;
  const { id, name, vendor } = await bridge.plugins.read(folder);
  const there = listed.peek().find((plugin) => plugin.id === id);
  if (there && !there.disk)
    throw new Error(`${there.name} (${id}) is one of Cerebro’s own plugins.`);
  const agrees = await agreed('Third-Party Plugin Notice', 'Accept', () => (
    <div class="playground-plugins__notice">
      <p>
        {name}
        {vendor === undefined ? '' : ` (${vendor})`} doesn’t come from Cerebro.
      </p>
      <p>
        It can do all that Cerebro can: read and change your files, and run programs. Install it
        only if you trust who made it.
      </p>
    </div>
  ));
  if (!agrees) return undefined;
  const plugin = fromDisk(await bridge.plugins.install(folder));
  batch(() => {
    takeOut(id);
    listed.set([...listed.peek(), plugin]);
  });
  await turnOn(plugin);
  return id;
}

type Bridge = NonNullable<Window['cerebro']>;

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/** The Plugins page's list, with its own draft of which are off, applied with the dialog's. */
export function pluginsPage(): CustomPage {
  const draft = signal<ReadonlySet<string>>(disabledPlugins.peek());
  const toggle = (id: string, on: boolean) => {
    const next = new Set(draft.get());
    if (on) next.delete(id);
    else next.add(id);
    draft.set(next);
  };
  /** Installed and uninstalled at once, not with the dialog's Apply: said if it fails. */
  const now = (title: string, work: () => Promise<void>) => () => {
    work().catch((error: unknown) => {
      openDialog({
        title,
        content: () => <p class="cerebro-selectable">{(error as Error).message}</p>,
      });
    });
  };
  /** Forgets that one was off, here and as kept: it's a new one, or gone. */
  const forget = (id: string) => {
    toggle(id, true);
    setDisabled(new Set([...disabledPlugins.peek()].filter((off) => off !== id)));
  };
  const bridge = window.cerebro;
  const install = (from: Bridge) =>
    now('Install Plugin from Disk', async () => {
      const id = await installFromDisk(from);
      if (id !== undefined) forget(id);
    });
  const uninstall = (from: Bridge, { id, name }: Plugin) =>
    now('Uninstall Plugin', async () => {
      const sure = `Are you sure you want to uninstall the plugin “${name}”?`;
      if (!(await agreed('Uninstall Plugin?', 'Uninstall', () => <p>{sure}</p>))) return;
      await from.plugins.uninstall(id);
      takeOut(id);
      forget(id);
    });
  const list = () => (
    <ul class="playground-plugins" aria-label="Installed">
      {() =>
        listed.get().map((plugin) => (
          <li class="playground-plugins__item">
            <label class="playground-plugins__row">
              <span class="playground-plugins__name">
                {plugin.name}
                {plugin.disk && (
                  <span class="playground-plugins__from">
                    {[plugin.disk.version, plugin.disk.vendor]
                      .filter((said) => said !== undefined)
                      .join(' · ')}
                  </span>
                )}
              </span>
              <input
                type="checkbox"
                checked={() => !draft.get().has(plugin.id)}
                on:change={(event) => {
                  toggle(plugin.id, (event.currentTarget as HTMLInputElement).checked);
                }}
              />
            </label>
            {plugin.description === undefined ? null : (
              <div class="playground-plugins__note">{plugin.description}</div>
            )}
            {() => {
              const error = registry?.plugins.get(plugin.id)?.error;
              return error === undefined ? null : (
                <div class="playground-plugins__note playground-plugins__note--error">
                  Failed to start: {error}
                </div>
              );
            }}
            {bridge && plugin.disk && (
              <button type="button" class="playground-link" on:click={uninstall(bridge, plugin)}>
                Uninstall
              </button>
            )}
          </li>
        ))
      }
    </ul>
  );
  return {
    render: () => (
      <div>
        {list()}
        {bridge && (
          <button
            type="button"
            class="cerebro-dialog__button playground-plugins__install"
            on:click={install(bridge)}
          >
            Install Plugin from Disk…
          </button>
        )}
      </div>
    ),
    changed: () => !same(draft.get(), disabledPlugins.get()),
    apply: () => {
      const off = draft.peek();
      setDisabled(off);
      for (const plugin of listed.peek()) {
        const entry = registry?.plugins.get(plugin.id);
        if (off.has(plugin.id)) {
          if (entry) registry?.remove(plugin.id);
        } else if (entry?.state !== 'active' && entry?.state !== 'activating') {
          // One that failed to start is tried again.
          if (entry) registry?.remove(plugin.id);
          void turnOn(plugin);
        }
      }
    },
  };
}
