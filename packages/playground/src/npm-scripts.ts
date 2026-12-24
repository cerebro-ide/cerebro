// A package.json's scripts, run from the gutter beside each and by Run npm Script…, as WebStorm's
// (from memory, a claim): in the Terminal, a tab for each, in the package's folder, with the package
// manager whose lockfile is there. A shell's tab, so it's the user's environment, and it stays with
// what was printed once the script ends.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Mark } from '@cerebro-ide/ui-editor';
import { fuzzyFilter, openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import { saveFiles } from './documents.js';
import { active, currentHost, hostFor, type Host } from './environments.js';
import { icon } from './icons.js';
import { remember } from './last-run.js';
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

export const isPackage = (path: string) => /(^|\/)package\.json$/.test(path);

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

/** A package.json, by its path within its worktree, and the scripts in it. */
export interface Package {
  file: string;
  path: string;
  scripts: readonly Script[];
}

/** A worktree's packages with scripts, its own first. */
export async function packagesOf(host: Host, worktree: string): Promise<Package[]> {
  const files = (await host.request('git.files', { path: worktree })) as string[];
  const packages = await Promise.all(
    files.filter(isPackage).map(async (file) => {
      const path = `${worktree}/${file}`;
      // One gone since it was listed has none.
      const { text } = (await host.request('fs.read', { path }).catch(() => ({ text: '' }))) as {
        text: string;
      };
      return { file, path, scripts: scriptsIn(text) };
    }),
  );
  // The worktree's own is the shortest.
  return packages
    .filter(({ scripts }) => scripts.length > 0)
    .sort((a, b) => a.file.length - b.file.length);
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
      const items = (await packagesOf(host, worktree)).flatMap(({ file, path, scripts }) =>
        scripts.map(({ name, command }) => ({
          label: name,
          detail: command,
          group: file,
          icon: () => icon('run'),
          path,
        })),
      );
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
