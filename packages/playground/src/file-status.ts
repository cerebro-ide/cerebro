// The colours of files' names by what git says of them, as WebStorm's: changed since the last commit,
// new, in conflict. In the Project view and on the editor's tabs, as the changes are read
// (changes.tsx), whether or not the Commit window shows.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { Change } from './changes.js';
import { globalSettings } from './settings.js';

type Status = Change['status'];

/** Each worktree's changed files, by their whole path, and the folders they're in. */
const statuses = new ObservableMap<
  string,
  { files: ReadonlyMap<string, Status>; folders: ReadonlySet<string> }
>();

/** Gives a worktree's changes, as they're read. */
export function setFileStatuses(worktree: string, changes: readonly Change[]): void {
  const files = new Map<string, Status>();
  const folders = new Set<string>();
  for (const { path, status } of changes) {
    const file = `${worktree}/${path}`;
    files.set(file, status);
    // Up to the worktree's own, or one that's known, and so what it's in.
    for (let folder = parent(file); !folders.has(folder); folder = parent(folder)) {
      folders.add(folder);
      if (folder === worktree) break;
    }
  }
  statuses.set(worktree, { files, folders });
}

const parent = (path: string) => path.slice(0, path.lastIndexOf('/'));

const classOf = (status: Status | undefined) => status && `playground-change--${status}`;

/** The class that colours a file's name, if it's changed. Read reactively. */
export function fileStatusClass(path: string): string | undefined {
  for (const { files } of statuses.values()) {
    const status = files.get(path);
    if (status) return classOf(status);
  }
  return undefined;
}

/** The class that colours a folder's name, if it has changed files and its setting's on. */
export function folderStatusClass(path: string): string | undefined {
  if (globalSettings.get('vcs.changedFolders') !== true) return undefined;
  for (const { folders } of statuses.values()) if (folders.has(path)) return classOf('modified');
  return undefined;
}
