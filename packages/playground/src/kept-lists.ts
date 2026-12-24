// Lists kept between runs, one per worktree, in the page's storage: its bookmarks, its review notes.

import { ObservableMap } from '@cerebro-ide/reactive';

/** Where a path went, for a file or folder moved, or a file in one; undefined for any other. */
export type Moved = (path: string) => string | undefined;

export class KeptLists<T extends { path: string }> {
  /** Each worktree's list, by its path, once changed in this run. */
  private readonly lists = new ObservableMap<string, readonly T[]>();

  /**
   * Each worktree's list as an earlier run kept it, once read: not observable, as they're read where
   * nothing may be written (a popup's list).
   */
  private readonly stored = new Map<string, readonly T[]>();

  /** `name`: what they're kept under, before the worktree's path. */
  constructor(private readonly name: string) {
    // Changed in another window (a diff's): the same here.
    window.addEventListener('storage', ({ key }) => {
      if (!key?.startsWith(this.key(''))) return;
      const worktree = key.slice(this.key('').length);
      this.lists.set(worktree, this.read(worktree));
    });
  }

  /** A worktree's list: as kept by an earlier run, the first time; empty when unreadable. */
  of(worktree: string): readonly T[] {
    const known = this.lists.get(worktree) ?? this.stored.get(worktree);
    if (known) return known;
    const kept = this.read(worktree);
    this.stored.set(worktree, kept);
    return kept;
  }

  private read(worktree: string): readonly T[] {
    try {
      const read = JSON.parse(localStorage.getItem(this.key(worktree)) ?? '[]') as unknown;
      if (Array.isArray(read)) return read as T[];
    } catch {
      // Unreadable: none.
    }
    return [];
  }

  keep(worktree: string, list: readonly T[]): void {
    this.lists.set(worktree, list);
    try {
      localStorage.setItem(this.key(worktree), JSON.stringify(list));
    } catch {
      // Storage may be full or blocked: they just aren't kept.
    }
  }

  /** Files moved: what's kept of them goes with them, in place of what a file they replaced had. */
  move(worktree: string, moved: Moved): void {
    const list = this.of(worktree);
    const to = new Set(list.map(({ path }) => moved(path)));
    to.delete(undefined);
    if (to.size === 0) return;
    this.keep(
      worktree,
      list.flatMap((item) => {
        const path = moved(item.path);
        if (path !== undefined) return [{ ...item, path }];
        return to.has(item.path) ? [] : [item];
      }),
    );
  }

  private key(worktree: string): string {
    return `${this.name}:${worktree}`;
  }
}
