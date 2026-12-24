// Files changed on disk (an agent's edits, a checkout) can change what the language servers say of
// other files: their errors, usages and hints. The host says once a worktree's servers have been
// told of some (`lsp.changed`); the editors then ask again, once the changes settle.

import { ObservableMap } from '@cerebro-ide/reactive';

/** How long after a change the editors ask again (Claude's choice, open to change). */
export const SETTLE = 500;

/** The longest they wait while files keep changing, as an install changes them (Claude's, too). */
export const SETTLE_MOST = 5000;

/** How many times each worktree's changes have settled. */
const settled = new ObservableMap<string, number>();

/** Another number once files of the worktree have changed. Read reactively. */
export function changesIn(worktree: string): number {
  return settled.get(worktree) ?? 0;
}

/** Listens to the host. */
export function setupServerChanges(
  onNotification: (listener: (method: string, params: unknown) => void) => unknown,
): void {
  const waiting = new Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>();
  onNotification((method, params) => {
    if (method !== 'lsp.changed') return;
    const { worktree } = params as { worktree: string };
    const now = performance.now();
    const before = waiting.get(worktree);
    clearTimeout(before?.timer);
    const since = before?.since ?? now;
    const timer = setTimeout(
      () => {
        waiting.delete(worktree);
        settled.set(worktree, changesIn(worktree) + 1);
      },
      Math.min(SETTLE, Math.max(0, since + SETTLE_MOST - now)),
    );
    waiting.set(worktree, { since, timer });
  });
}
