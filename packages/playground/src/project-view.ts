// How the Project tool window shows a folder's entries, as its Options menu's Appearance and Sort By
// choose (WebStorm's, by its documentation): in what order, which are left out, and which are nested
// under another (file-nesting.tsx). Kept in the browser's storage.

import { signal, type Signal } from '@cerebro-ide/reactive';
import { DEFAULT_RULES, nestingOf, parseRules } from './file-nesting.js';
import type { FileNode } from './project.js';

/** A choice kept under `key`, as text; `start` until chosen, or if storage can't be read. */
function kept(key: string, start: string): { value: Signal<string>; set: (to: string) => void } {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(key);
  } catch {
    // Storage may be blocked: as it starts.
  }
  const value = signal(stored ?? start);
  return {
    value,
    set: (to) => {
      value.set(to);
      try {
        localStorage.setItem(key, to);
      } catch {
        // The choice holds until reload.
      }
    },
  };
}

/** A choice on or off, kept under `cerebro.project.<name>`. */
export class Choice {
  private readonly text: ReturnType<typeof kept>;
  constructor(name: string, start = false) {
    this.text = kept(`cerebro.project.${name}`, String(start));
  }
  get(): boolean {
    return this.text.value.get() === 'true';
  }
  peek(): boolean {
    return this.text.value.peek() === 'true';
  }
  set(on: boolean): void {
    this.text.set(String(on));
  }
}

export const SORTS = [
  ['name', 'Name'],
  ['type', 'Type'],
  ['newest', 'Modification Time (Newest First)'],
  ['oldest', 'Modification Time (Oldest First)'],
] as const;
export type SortBy = (typeof SORTS)[number][0];

export const sortBy = kept('cerebro.project.sortBy', 'name') as {
  value: Signal<SortBy>;
  set: (to: SortBy) => void;
};
/** Folders above files; else among them, by name. */
export const foldersOnTop = new Choice('foldersOnTop', true);
/** What git ignores: Cerebro has no excluded folders but those. */
export const showIgnored = new Choice('ignoredFiles', true);
export const showScratches = new Choice('scratches', true);
/** Each file's time and size after its name. */
export const fileDetails = new Choice('fileDetails');
/** A folder with nothing but another in it as one row with it (`src/main`). */
export const compactFolders = new Choice('compactFolders', true);
export const nestFiles = new Choice('nestFiles', true);
export const nestingRules = kept('cerebro.project.nestingRules', DEFAULT_RULES);

/** Whether the files' times and sizes are asked of the host: only where they show or sort. */
export function needsDetails(): boolean {
  return fileDetails.peek() || ['newest', 'oldest'].includes(sortBy.value.peek());
}

/** An entry's name as its row shows it: after the folders above it that aren't rows. */
export const shownName = ({ above, name }: FileNode): string =>
  above === undefined ? name : `${above}/${name}`;

// One collator: `localeCompare` with options took 236 ms to sort 5,000 names, this 4 (measured).
const { compare } = new Intl.Collator(undefined, { sensitivity: 'base' });
const byName = (a: FileNode, b: FileNode) => compare(shownName(a), shownName(b));
const extension = ({ name }: FileNode) => name.slice(name.lastIndexOf('.') + 1);

/** Two files' order by the sort chosen, by name where it says nothing. */
function compareFiles(a: FileNode, b: FileNode): number {
  const by = sortBy.value.peek();
  if (by === 'name') return byName(a, b);
  if (by === 'type') return extension(a).localeCompare(extension(b)) || byName(a, b);
  const older = (a.modified ?? 0) - (b.modified ?? 0);
  return (by === 'newest' ? -older : older) || byName(a, b);
}

/** A folder's entries as the choices show them. */
export function arrange(entries: readonly FileNode[]): FileNode[] {
  const shown = entries.filter((entry) => showIgnored.peek() || entry.ignored !== true);
  const folders = shown.filter((entry) => entry.kind === 'directory').sort(byName);
  const files = shown.filter((entry) => entry.kind === 'file').sort(compareFiles);
  const top = nestFiles.peek() ? nest(files) : files;
  const all = [...folders, ...top];
  // Folders are always by name, as WebStorm's, so they go among the files only when those are too.
  return foldersOnTop.peek() || sortBy.value.peek() !== 'name' ? all : all.sort(byName);
}

function nest(files: readonly FileNode[]): FileNode[] {
  const under = nestingOf(
    files.map((file) => file.name),
    parseRules(nestingRules.value.peek()).rules,
  );
  const nested = new Map<string, FileNode[]>();
  for (const file of files) {
    const top = under.get(file.name);
    if (top !== undefined) nested.set(top, [...(nested.get(top) ?? []), file]);
  }
  return files
    .filter((file) => !under.has(file.name))
    .map((file) => {
      const own = nested.get(file.name);
      return own ? { ...file, nested: own } : file;
    });
}

/** A size as people read it: 1.2 KB. */
export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1000 && unit < units.length - 1) {
    size /= 1000;
    unit++;
  }
  return `${unit === 0 ? String(size) : size.toFixed(1)} ${units[unit] as string}`;
}
