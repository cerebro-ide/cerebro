// WebStorm's Run (Shift+F10), from memory, a claim: what was run last in the
// worktree, a script or tests, run again. Kept while the window's open.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { active } from './environments.js';

interface Run {
  /** What its command says it runs. */
  name: string;
  again: () => Promise<void>;
}

/** Each worktree's last. */
const last = new ObservableMap<string, Run>();

/** Has Run run this again in the worktree. */
export function remember(worktree: string, name: string, again: () => Promise<void>): void {
  last.set(worktree, { name, again });
}

export function setupLastRun({
  commands,
  keymap,
}: Pick<MenuServices, 'commands' | 'keymap'>): void {
  const lastRun = () => {
    const worktree = active()?.id;
    return worktree === undefined ? undefined : last.get(worktree);
  };
  commands.register({
    id: 'run.again',
    label: 'Run Again',
    text: () => {
      const run = lastRun();
      return run ? `Run '${run.name}' Again` : 'Run Again';
    },
    enabled: () => lastRun() !== undefined,
    run: () => lastRun()?.again(),
  });
  keymap?.bindDefault('Shift+F10', 'run.again');
}
