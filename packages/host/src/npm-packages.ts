// Whether a project's npm packages are installed, as its package.json and npm's lockfile ask for
// them: a worktree just made has none, and a checkout or a pull may ask for others.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { exists } from './files.js';

/** What a package.json has that an install brings. */
const NEEDS = ['dependencies', 'devDependencies', 'workspaces'];

/** A package in npm's lockfiles, by its folder. */
interface Locked {
  version?: string;
  optional?: boolean;
}

/** A JSON file's object; undefined where there's none, or it's no JSON. */
async function objectIn(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** The packages an npm lockfile lists, by folder; undefined without one, or in one of npm 6's. */
const lockedIn = async (path: string) =>
  (await objectIn(path))?.packages as Record<string, Locked> | undefined;

/**
 * What of a folder's packages an install would bring: `none` is installed, in its folder or, as Node
 * looks for them, in one above it, nor by Yarn's Plug'n'Play; or the names of those that aren't of
 * the version npm's lockfile says. Null: none, or it's not known, as without npm's lockfile.
 */
export async function packagesLacking(folder: string): Promise<'none' | string[] | null> {
  const project = await objectIn(join(folder, 'package.json'));
  if (!NEEDS.some((key) => Object.keys(project?.[key] ?? {}).length > 0)) return null;
  if (!(await exists(join(folder, 'node_modules')))) {
    if (await exists(join(folder, '.pnp.cjs'))) return null;
    for (let at = folder; at !== dirname(at); at = dirname(at)) {
      if (await exists(join(dirname(at), 'node_modules'))) return null;
    }
    return 'none';
  }
  const [asked, installed] = await Promise.all([
    lockedIn(join(folder, 'package-lock.json')),
    // What npm itself writes down of what it installed.
    lockedIn(join(folder, 'node_modules/.package-lock.json')),
  ]);
  if (!asked || !installed) return null;
  const others = Object.entries(asked).filter(([at, { version, optional }]) => {
    // The project itself, and its workspaces' own folders.
    if (!at.includes('node_modules/')) return false;
    const there = installed[at];
    // An optional one may be for another system.
    return there ? there.version !== version : optional !== true;
  });
  const names = new Set(others.map(([at]) => at.slice(at.lastIndexOf('node_modules/') + 13)));
  return names.size > 0 ? [...names] : null;
}
