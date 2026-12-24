// Code → Inspect Uncommitted Files, as WebStorm's Inspect Code with its Uncommitted Files scope (from
// memory, a claim): what the language servers and the project's linters say of every file changed
// since the last commit, in the Find window. An agent's work is over several files, and an editor
// tells the problems of the one it shows; the commit's checks tell the errors, once one commits.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { isDirectory, type Change } from './changes.js';
import { counted, linesOf, problemsOf } from './commit-checks.js';
import { textNow } from './documents.js';
import { active, hostFor, projectOf, type Host } from './environments.js';
import type { TextMatch } from './find.js';
import type { Occurrences } from './find-window.js';
import { notificationsOf } from './notifications.js';
import { goingThrough, tidyingFiles } from './tidy-files.js';

const NAME = 'Inspecting files';
/** How many files are asked about at once: a guess. */
const AT_ONCE = 8;

const notifications = notificationsOf('files');

/** The problems of the worktree's uncommitted files; undefined with none, having said so. */
async function inspect(worktree: string): Promise<Occurrences | undefined> {
  const host = hostFor(worktree) as Host;
  const changes = (await host.request('git.changes', { path: worktree })) as Change[];
  const paths = changes
    .filter((change) => change.status !== 'deleted' && !isDirectory(change))
    .map(({ path }) => `${worktree}/${path}`);
  if (paths.length === 0) {
    notifications.notify({ content: 'No uncommitted files', type: 'information' });
    return undefined;
  }
  // Another pass over files has the status bar, which says so.
  if (tidyingFiles.peek()) return undefined;
  const found: (readonly TextMatch[])[] = [];
  const counts = { error: 0, warning: 0 };
  let unknown = 0;
  let next = 0;
  const { stopped, done } = await goingThrough(NAME, paths.length, async (going, step) => {
    const some = async () => {
      while (going() && next < paths.length) {
        const at = next++;
        const path = paths[at] as string;
        const text = await textNow(path);
        // An image, or a file too large to read, has none to tell of.
        const problems =
          typeof text === 'string'
            ? // One whose server fails is as one without.
              await problemsOf(host, worktree, path, text).catch(() => null)
            : null;
        if (!problems) unknown++;
        else {
          const told = problems.filter(({ severity }) => severity in counts);
          for (const { severity } of told) counts[severity as keyof typeof counts]++;
          found[at] = linesOf(path, text as string, told);
        }
        step();
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, some));
  });
  // Said, as nothing was looked for in them: a language no server or linter here knows.
  const but = unknown > 0 ? `; ${counted(unknown, 'file')} can’t be inspected` : '';
  const of = `${stopped ? 'the first ' : ''}${counted(done, 'uncommitted file')}${but}`;
  const matches = found.flat();
  if (matches.length === 0) {
    notifications.notify({
      title: stopped ? 'Inspection Stopped' : 'No Problems Found',
      content: `${stopped ? 'No problems in' : 'In'} ${of}.`,
      type: 'information',
    });
    return undefined;
  }
  const said = [
    ...(counts.error > 0 ? [counted(counts.error, 'error')] : []),
    ...(counts.warning > 0 ? [counted(counts.warning, 'warning')] : []),
  ];
  return {
    worktree,
    tab: 'Problems in Uncommitted Files',
    title: `${said.join(' and ')} in ${of}`,
    matches,
    limited: false,
    noun: ['problem', 'problems'],
    again: () => inspect(worktree),
  };
}

export function setupInspectCode(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  show: (found: Occurrences) => void,
): void {
  commands.register({
    id: 'code.inspectUncommitted',
    label: 'Inspect Uncommitted Files',
    enabled: () => {
      const env = active();
      return (
        env !== undefined &&
        hostFor(env.id) !== undefined &&
        projectOf(env.id)?.git === true &&
        tidyingFiles.get() === undefined
      );
    },
    run: async () => {
      const found = await inspect((active() as { id: string }).id);
      if (found) show(found);
    },
  });
  menus.contribute({
    menu: 'main/code',
    item: { command: 'code.inspectUncommitted' },
    group: 'c',
    order: 2,
  });
}
