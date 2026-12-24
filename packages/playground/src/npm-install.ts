// A worktree whose npm packages aren't installed, as one just made, or aren't those its lockfile asks
// for, as after a checkout, is told of, and they're installed in the Terminal: WebStorm's offer to
// run npm install (from memory, a claim).

import { effect, type Disposable } from '@cerebro-ide/reactive';
import type { Environment } from '@cerebro-ide/layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Notification } from '@cerebro-ide/ui-notifications';
import { active, currentHost, hostFor, type Host } from './environments.js';
import { notificationsOf } from './notifications.js';
import { managerOf } from './npm-scripts.js';
import { changesIn } from './server-changes.js';
import { shellsFor } from './terminals.js';

/** The packages an install would bring: the host's `packagesLacking`. */
type Lacking = 'none' | string[] | null;

/** How many are named in a notification. */
const NAMED = 3;

/** Another value once a worktree's branch or files have changed. Read reactively. */
const followed = ({ id, branch }: Environment) => `${branch} ${String(changesIn(id))}`;

/** What's said of what a worktree lacks. */
function said(name: string, lacking: 'none' | string[]): { title: string; content: string } {
  if (lacking === 'none') {
    return {
      title: 'Packages aren’t installed',
      content: `${name} has a package.json, and no node_modules.`,
    };
  }
  const more = lacking.length - NAMED;
  const names = lacking.slice(0, NAMED).join(', ') + (more > 0 ? ` and ${String(more)} more` : '');
  return {
    title: 'Packages are out of date',
    content: `What’s installed in ${name} isn’t what its package-lock.json says: ${names}.`,
  };
}

/**
 * Install npm Packages, and the notification that offers it: as a worktree is shown, as its branch
 * changes, and as its files do. `show` shows the Terminal.
 */
export function setupNpmInstall(
  { commands }: Pick<MenuServices, 'commands'>,
  show: () => void,
): Disposable {
  const install = async (worktree: string) => {
    const command = `${await managerOf(hostFor(worktree) as Host, worktree, worktree)} install`;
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
  /** What each worktree lacked when last asked, and what was said of it: said once. */
  const last = new Map<string, { lacking: string; offered?: Notification }>();
  const look = async (worktree: string, name: string) => {
    const host = hostFor(worktree) as Host;
    const lacking = (await host.request('npm.lacking', { path: worktree })) as Lacking;
    tell(worktree, name, lacking, lacking && (await managerOf(host, worktree, worktree)));
  };
  const tell = (worktree: string, name: string, lacking: Lacking, manager: string | null) => {
    const before = last.get(worktree);
    const key = String(lacking);
    if (before?.lacking === key) return;
    if (before?.offered) expire(before.offered);
    last.set(worktree, { lacking: key });
    if (!lacking) return;
    const offered = notify({
      ...said(name, lacking),
      display: 'sticky',
      actions: [
        {
          label: `Run '${manager as string} install'`,
          run: () => {
            expire(offered);
            void install(worktree);
          },
        },
      ],
    });
    last.set(worktree, { lacking: key, offered });
  };
  return effect(() => {
    const worktree = active();
    if (!worktree || !enabled()) return;
    const { id, name } = worktree;
    followed(worktree);
    // One whose host goes meanwhile isn't told of.
    look(id, name).catch(() => undefined);
  });
}
