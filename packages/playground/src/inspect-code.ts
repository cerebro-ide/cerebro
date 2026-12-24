// Code → Inspect Uncommitted Files, as WebStorm's Inspect Code with its Uncommitted Files scope (from
// memory, a claim): what the language servers and the project's linters say of every file changed
// since the last commit, in the Find window; and Inspect Code in the Project view's menu, of the files
// and folders selected there. An agent's work is over several files, and an editor
// tells the problems of the one it shows; the commit's checks tell the errors, once one commits.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { isDirectory, type Change } from './changes.js';
import { counted, linesOf, problemsOf } from './commit-checks.js';
import { textNow } from './documents.js';
import { active, hostFor, projectOf, type Host } from './environments.js';
import type { TextMatch } from './find.js';
import type { Occurrences } from './find-window.js';
import { notificationsOf } from './notifications.js';
import { filesOf, goingThrough, selectedFiles, tidyingFiles } from './tidy-files.js';

const NAME = 'Inspecting files';
/** How many files are asked about at once: a guess. */
const AT_ONCE = 8;

const notifications = notificationsOf('files');

/** What's inspected: files of a worktree. */
interface Scope {
  worktree: string;
  /** As its tab names them. */
  name: string;
  /** What one is called. */
  noun: string;
  /** Their paths, read again each time. */
  files: (host: Host) => Promise<string[]>;
}

const uncommitted = (worktree: string): Scope => ({
  worktree,
  name: 'Uncommitted Files',
  noun: 'uncommitted file',
  files: async (host) =>
    ((await host.request('git.changes', { path: worktree })) as Change[])
      .filter((change) => change.status !== 'deleted' && !isDirectory(change))
      .map(({ path }) => `${worktree}/${path}`),
});

/** A scope's problems; undefined with none, having said so. */
async function inspect(scope: Scope): Promise<Occurrences | undefined> {
  const { worktree, name, noun } = scope;
  const host = hostFor(worktree) as Host;
  const paths = await scope.files(host);
  if (paths.length === 0) {
    notifications.notify({ content: `No ${noun}s`, type: 'information' });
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
  const of = `${stopped ? 'the first ' : ''}${counted(done, noun)}${but}`;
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
    tab: `Problems in ${name}`,
    title: `${said.join(' and ')} in ${of}`,
    matches,
    limited: false,
    noun: ['problem', 'problems'],
    again: () => inspect(scope),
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
      const found = await inspect(uncommitted((active() as { id: string }).id));
      if (found) show(found);
    },
  });
  /** Not the worktree itself, all of the project. */
  const selected = (context: unknown) => {
    const found = selectedFiles(context);
    return found?.nodes.some(({ path }) => path === found.worktree) ? undefined : found;
  };
  commands.register({
    id: 'code.inspectSelected',
    label: 'Inspect Code',
    enabled: (context) => selected(context) !== undefined && tidyingFiles.get() === undefined,
    run: async (context) => {
      const { worktree, nodes } = selected(context) as NonNullable<ReturnType<typeof selected>>;
      const found = await inspect({
        worktree,
        name: nodes.length > 1 ? 'Selected Files' : `'${(nodes[0] as { name: string }).name}'`,
        noun: 'file',
        files: (host) => filesOf(host, worktree, nodes, { deep: true, changed: false }),
      });
      if (found) show(found);
    },
  });
  menus.contribute({
    menu: 'project/node',
    item: { command: 'code.inspectSelected' },
    group: 'c-tidy',
    order: 1,
  });
  menus.contribute({
    menu: 'main/code',
    item: { command: 'code.inspectUncommitted' },
    group: 'c',
    order: 2,
  });
}
