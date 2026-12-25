// Check Project for Errors: every file of the project's errors, for the Problems window's Project
// Errors tab, as its language server tells them: TypeScript's own compiler for its files. Only when
// it's asked for, as a large project takes a minute or more.
//
// Not by `tsc --noEmit` (measured, TypeScript 7.0.2): in a project made of references it tells of
// errors there aren't unless it's been built (TS6305), says nothing of a `tsconfig.json` that only
// lists references, and writes `.tsbuildinfo` files. Its language server does none of these.

import { batch } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { problemsOf, serverProblems } from './commit-checks.js';
import { active, hostFor, type Host } from './environments.js';
import { fileProblems, filesWithErrors, projectChecks } from './problems.js';
import { problemsThrough } from './problems-pass.js';
import { tidyingFiles } from './tidy-files.js';

const NAME = 'Checking the project';

/** Asks for the problems of every file of a worktree, and keeps them. */
async function check(worktree: string): Promise<void> {
  const host = hostFor(worktree) as Host;
  const listed = (await host.request('git.files', { path: worktree })) as string[];
  // Those with errors too, though not listed: they may be gone since.
  const paths = [
    ...new Set([...listed.map((path) => `${worktree}/${path}`), ...filesWithErrors(worktree)]),
  ];
  // Another pass over files began meanwhile: it has the status bar, which says so.
  if (tidyingFiles.peek()) return;
  projectChecks.set(worktree, 'going');
  const { looked, stopped } = await problemsThrough(NAME, paths, (path, text) =>
    // An opened file's linter told of it too. Not of the others: ESLint may take far longer.
    fileProblems.has(path)
      ? problemsOf(host, worktree, path, text)
      : serverProblems(host, worktree, path, text),
  );
  const told = looked.filter(({ problems }) => problems !== null);
  batch(() => {
    for (const { path, text, problems } of looked) {
      if (text === undefined) fileProblems.delete(path);
      else if (problems && (problems.length > 0 || fileProblems.has(path))) {
        fileProblems.set(path, problems);
      }
    }
    projectChecks.set(worktree, { files: told.length, stopped });
  });
}

/** Check Project for Errors, in the Code menu and the Project Errors tab; `show` shows the tab. */
export function setupProjectErrors(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  show: () => void,
): void {
  commands.register({
    id: 'problems.checkProject',
    label: 'Check Project for Errors',
    enabled: () => {
      const env = active();
      return env !== undefined && hostFor(env.id) !== undefined && tidyingFiles.get() === undefined;
    },
    run: async () => {
      show();
      await check((active() as { id: string }).id);
    },
  });
  menus.contribute({
    menu: 'main/code',
    item: { command: 'problems.checkProject' },
    group: 'c',
    order: 2,
  });
}
