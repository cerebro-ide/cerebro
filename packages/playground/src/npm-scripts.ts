// A package.json's scripts, run from the gutter beside each and by Run npm Script…, as WebStorm's
// (from memory, a claim): in the Terminal, a tab for each, in the package's folder, with the package
// manager whose lockfile is there. A shell's tab, so it's the user's environment, and it stays with
// what was printed once the script ends. A project whose packages aren't installed, as in a worktree
// just made, is told of, and they're installed the same way.

import { effect, untracked, type Disposable } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Mark } from '@cerebro-ide/ui-editor';
import { fuzzyFilter, openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import { saveFiles } from './documents.js';
import { active, currentHost, hostFor, type Host } from './environments.js';
import { icon } from './icons.js';
import { remember } from './last-run.js';
import { notificationsOf } from './notifications.js';
import { shellsFor } from './terminals.js';

/** A script, and the line its name is on, zero-based. */
export interface Script {
  name: string;
  command: string;
  line: number;
}

/**
 * Names given to a shell as they are, whichever it is. One with anything else isn't offered: how it's
 * quoted differs by shell, and what it says may be a command itself.
 */
export const PLAIN = /^[\w.:@/][\w.:@/+-]*$/;

/** The scripts of a package.json's text, as it's edited too, when it may not be JSON. */
export function scriptsIn(text: string): Script[] {
  const scripts: Script[] = [];
  /** The keys of what's open, outermost first; the file's own object has none. */
  const open: string[] = [];
  let last: { value: string; at: number } | undefined;
  let key: typeof last;
  /** The last script's command. */
  let taken: typeof last;
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\\n]|\\.)*"|[{}[\],:]/g)) {
    if (token === '{' || token === '[') {
      open.push(token === '[' ? '[' : (key?.value ?? ''));
      key = undefined;
    } else if (token === '}' || token === ']') {
      open.pop();
      key = undefined;
    } else if (token === ',') key = undefined;
    else if (token === ':') {
      // Another name, where the one before has no value yet.
      if (last && last === taken) scripts.pop();
      key = last;
    } else {
      last = { value: unquoted(token), at: index };
      if (key && open.length === 2 && open[1] === 'scripts' && PLAIN.test(key.value)) {
        taken = last;
        const line = text.slice(0, key.at).split('\n').length - 1;
        scripts.push({ name: key.value, command: last.value, line });
      }
    }
  }
  return scripts;
}

/** A string's value; as it's written where an escape in it is wrong. */
function unquoted(token: string): string {
  try {
    return JSON.parse(token) as string;
  } catch {
    return token.slice(1, -1);
  }
}

const isPackage = (path: string) => /(^|\/)package\.json$/.test(path);

/** The gutter's marks in a package.json, one for each script; undefined for another file. */
export function scriptMarks(path: string, text: string): Mark[] | undefined {
  if (!isPackage(path)) return undefined;
  return scriptsIn(text).map(({ name, line }) => ({ line, kind: 'run', name }));
}

const LOCKFILES: Readonly<Record<string, string>> = {
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'bun.lock': 'bun',
  'bun.lockb': 'bun',
  'package-lock.json': 'npm',
};

/** The package manager of the nearest lockfile, from the package's folder up to the worktree's. */
export async function managerOf(host: Host, worktree: string, folder: string): Promise<string> {
  for (let at = folder; ; at = at.slice(0, at.lastIndexOf('/'))) {
    const entries = (await host.request('fs.list', { path: at })) as { name: string }[];
    const manager = entries.map(({ name }) => LOCKFILES[name]).find(Boolean);
    if (manager) return manager;
    if (at === worktree || !at.startsWith(`${worktree}/`)) return 'npm';
  }
}

/**
 * Runs a script of the package.json at `path`, saved first, in its own tab of the worktree's
 * Terminal: run again, it's stopped there if it still runs, and started over.
 */
async function run(worktree: string, path: string, name: string): Promise<void> {
  await saveFiles([path]);
  const folder = path.slice(0, path.lastIndexOf('/'));
  const manager = await managerOf(hostFor(worktree) as Host, worktree, folder);
  shellsFor(worktree).run(name, folder, `${manager} run ${name}`);
}

/** What a package.json has that an install brings. */
const NEEDS = ['dependencies', 'devDependencies', 'workspaces'];

/**
 * Whether a worktree's package.json has packages to install, and none are: in its folder or, as Node
 * looks for them, in one above it; nor by Yarn's Plug'n'Play.
 */
async function lacksPackages(host: Host, worktree: string): Promise<boolean> {
  let has: Record<string, object | undefined>;
  try {
    const { text } = (await host.request('fs.read', { path: `${worktree}/package.json` })) as {
      text: string;
    };
    has = JSON.parse(text) as typeof has;
  } catch {
    // There's none, or it isn't JSON.
    return false;
  }
  if (!NEEDS.some((key) => Object.keys(has[key] ?? {}).length > 0)) return false;
  const places = [`${worktree}/.pnp.cjs`];
  for (let at = worktree; at.includes('/'); at = at.slice(0, at.lastIndexOf('/'))) {
    places.push(`${at}/node_modules`);
  }
  const there = await Promise.all(places.map((path) => host.request('fs.exists', { path })));
  return !there.includes(true);
}

/**
 * Install npm Packages, and a notification that offers it as a worktree whose packages aren't
 * installed is first shown. `show` shows the Terminal.
 */
export function setupNpmInstall(
  { commands }: Pick<MenuServices, 'commands'>,
  show: () => void,
): Disposable {
  const install = async (worktree: string) => {
    const manager = await managerOf(hostFor(worktree) as Host, worktree, worktree);
    const command = `${manager} install`;
    shellsFor(worktree).run(command, worktree, command);
    show();
  };
  const enabled = () => window.cerebro !== undefined && currentHost() !== undefined;
  commands.register({
    id: 'npm.install',
    label: 'Install npm Packages',
    enabled,
    run: () => install((active() as { id: string }).id),
  });
  const { notify, expire } = notificationsOf('packages');
  const asked = new Set<string>();
  const offer = async (worktree: string, name: string) => {
    const host = hostFor(worktree) as Host;
    if (!(await lacksPackages(host, worktree))) return;
    const manager = await managerOf(host, worktree, worktree);
    const offered = notify({
      title: 'Packages aren’t installed',
      content: `${name} has a package.json, and no node_modules.`,
      display: 'sticky',
      actions: [
        {
          label: `Run '${manager} install'`,
          run: () => {
            expire(offered);
            void install(worktree);
          },
        },
      ],
    });
  };
  return effect(() => {
    const worktree = active();
    if (!worktree || !enabled() || asked.has(worktree.id)) return;
    asked.add(worktree.id);
    // One whose host goes meanwhile isn't told of.
    void untracked(() => offer(worktree.id, worktree.name)).catch(() => undefined);
  });
}

/**
 * Run npm Script…: any of the project's packages' scripts, chosen from a list; and what runs one, for
 * the gutter. `show` shows the Terminal.
 */
export function setupNpmScripts(
  { commands }: Pick<MenuServices, 'commands'>,
  show: () => void,
): { runScript: (worktree: string, path: string, name: string) => Promise<void> } {
  const runScript = async (worktree: string, path: string, name: string) => {
    await run(worktree, path, name);
    remember(worktree, name, () => runScript(worktree, path, name));
    show();
  };
  commands.register({
    id: 'npm.runScript',
    label: 'Run npm Script',
    dialog: true,
    enabled: () => window.cerebro !== undefined && currentHost() !== undefined,
    run: async () => {
      const worktree = (active() as { id: string }).id;
      const host = currentHost() as Host;
      const files = (await host.request('git.files', { path: worktree })) as string[];
      // The worktree's own first, as it's the shortest.
      const packages = files.filter(isPackage).sort((a, b) => a.length - b.length);
      const read = await Promise.all(
        packages.map(async (file) => {
          const path = `${worktree}/${file}`;
          // One gone since it was listed has none.
          const { text } = (await host
            .request('fs.read', { path })
            .catch(() => ({ text: '' }))) as { text: string };
          return scriptsIn(text).map(({ name, command }) => ({
            label: name,
            detail: command,
            group: file,
            icon: () => icon('run'),
            path,
          }));
        }),
      );
      const items = read.flat();
      const chosen = await openPicker<PickerItem & { path: string }>({
        label: 'Run npm Script',
        placeholder: 'Filter',
        position: 'top',
        empty: 'No scripts',
        items: (query) => fuzzyFilter(items, query),
      }).result;
      if (chosen) await runScript(worktree, chosen.path, chosen.label);
    },
  });
  return { runScript };
}
