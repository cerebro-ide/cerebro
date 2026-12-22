// Lists kept between runs, one per worktree, in the page's storage: its bookmarks, its review notes.

import { ObservableMap } from '@cerebro-ide/reactive';

export class KeptLists<T> {
  /** Each worktree's list, by its path, once changed in this run. */
  private readonly lists = new ObservableMap<string, readonly T[]>();

  /**
   * Each worktree's list as an earlier run kept it, once read: not observable, as they're read where
   * nothing may be written (a popup's list).
   */
  private readonly stored = new Map<string, readonly T[]>();

  /** `name`: what they're kept under, before the worktree's path. */
  constructor(private readonly name: string) {}

  /** A worktree's list: as kept by an earlier run, the first time; empty when unreadable. */
  of(worktree: string): readonly T[] {
    const known = this.lists.get(worktree) ?? this.stored.get(worktree);
    if (known) return known;
    let kept: readonly T[] = [];
    try {
      const read = JSON.parse(localStorage.getItem(this.key(worktree)) ?? '[]') as unknown;
      if (Array.isArray(read)) kept = read as T[];
    } catch {
      // Unreadable: none.
    }
    this.stored.set(worktree, kept);
    return kept;
  }

  keep(worktree: string, list: readonly T[]): void {
    this.lists.set(worktree, list);
    try {
      localStorage.setItem(this.key(worktree), JSON.stringify(list));
    } catch {
      // Storage may be full or blocked: they just aren't kept.
    }
  }

  private key(worktree: string): string {
    return `${this.name}:${worktree}`;
  }
}
