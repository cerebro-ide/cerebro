// What's checked before a commit, as WebStorm's commit checks (its documentation, "Commit and push
// changes"): Analyze Code and Check TODO, turned on and off in the commit options, with Sign-off
// Commit, or in Settings → Version Control → Commit. What they look at, and that both are on to
// start with, is Claude's choice: errors in the files committed, by their language servers and
// the project's linters, and the TODO comments the last commit hasn't. Reformat Code and Optimize Imports, off to start with, change
// the files first (`tidy.ts`).

import { todosIn } from '@cerebro-ide/ui-editor';
import type { Problem } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { inChosen } from './chosen-encodings.js';
import type { Change } from './changes.js';
import type { Host } from './environments.js';
import type { TextMatch } from './find.js';
import { withLinter } from './linters.js';
import { globalSettings } from './settings.js';
import { todosFound } from './todo-words.js';

/** What a check found: its count, "2 errors", and the lines. */
export interface Finding {
  title: string;
  matches: readonly TextMatch[];
}

/** The commit options' menu, from the button beside Commit. */
export const COMMIT_OPTIONS = 'changes/commitOptions';

/** The commit options; `changed` once one's turned on or off. */
export function setupCommitOptions(
  { commands, menus }: Pick<MenuServices, 'commands' | 'menus'>,
  changed: () => void,
): void {
  for (const [option, label, group] of [
    ['signOff', 'Sign-off Commit', 'a'],
    ['reformatCode', 'Reformat Code', 'b'],
    ['optimizeImports', 'Optimize Imports', 'b'],
    ['analyzeCode', 'Analyze Code', 'b'],
    ['checkTodo', 'Check TODO', 'b'],
  ] as const) {
    const setting = `commit.${option}`;
    commands.register({
      id: `changes.${option}`,
      label,
      checked: () => globalSettings.get(setting) === true,
      run: () => {
        globalSettings.layers.global.set(setting, globalSettings.get(setting) !== true);
        changed();
      },
    });
    if (option === 'reformatCode') {
      menus.contribute({ menu: COMMIT_OPTIONS, item: { heading: 'Commit Checks' }, group });
    }
    menus.contribute({ menu: COMMIT_OPTIONS, item: { command: `changes.${option}` }, group });
  }
}

const counted = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** A file's errors, a line each, as its editor would have them: its language server's and its linter's. */
async function errorsIn(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<TextMatch[]> {
  const file = { worktree, path, text };
  const server = host.request('lsp.problems', file) as Promise<Problem[] | null>;
  const problems = await withLinter(host.request.bind(host), file, server, () => undefined);
  const lines = text.split(/\r?\n/);
  const found = new Map<number, TextMatch>();
  for (const { severity, message, from, to } of problems ?? []) {
    if (severity !== 'error') continue;
    const line = lines[from.line] ?? '';
    const before = found.get(from.line);
    const end = to.line === from.line ? to.column : line.length;
    found.set(from.line, {
      path,
      line: from.line,
      text: line,
      ranges: [...(before?.ranges ?? []), [from.column, end]],
      note: before ? `${String(before.note)}; ${message}` : message,
    });
  }
  return [...found.values()];
}

/** A file's TODO comments that the last commit hasn't, by their words: one moved isn't new. */
async function newTodos(
  host: Host,
  worktree: string,
  change: Change,
  path: string,
  text: string,
): Promise<TextMatch[]> {
  const words = ({ text, range }: { text: string; range: [number, number] }) =>
    text.slice(...range);
  const todos = todosIn(path, text, todosFound());
  if (todos.length === 0) return [];
  const before: string[] = [];
  if (change.status === 'modified' || change.status === 'renamed') {
    const { original } = (await host.request('git.diff', {
      path: worktree,
      file: change.path,
      ...inChosen(path),
    })) as { original: string };
    before.push(...todosIn(path, original, todosFound()).map(words));
  }
  return todos
    .filter((todo) => {
      const at = before.indexOf(words(todo));
      if (at >= 0) before.splice(at, 1);
      return at < 0;
    })
    .map((todo) => ({ path, line: todo.line, text: todo.text, ranges: [todo.range] }));
}

/** Runs the checks that are on, on the files to commit as they're saved. */
export async function commitChecks(
  host: Host,
  worktree: string,
  files: readonly Change[],
): Promise<Finding[]> {
  const analyze = globalSettings.get('commit.analyzeCode') === true;
  const todo = globalSettings.get('commit.checkTodo') === true;
  if (!analyze && !todo) return [];
  const errors: TextMatch[][] = [];
  const todos: TextMatch[][] = [];
  await Promise.all(
    files.map(async (change, i) => {
      if (change.status === 'deleted') return;
      const path = `${worktree}/${change.path}`;
      const text = await host.request('fs.read', { path }).then(
        (read) => (read as { text: string }).text,
        // An image, or a file too large to read: nothing in it to check.
        () => undefined,
      );
      if (text === undefined) return;
      [errors[i], todos[i]] = await Promise.all([
        analyze ? errorsIn(host, worktree, path, text) : [],
        todo ? newTodos(host, worktree, change, path, text) : [],
      ]);
    }),
  );
  const errorLines = errors.flat();
  const todoLines = todos.flat();
  const count = errorLines.reduce((sum, { ranges }) => sum + ranges.length, 0);
  return [
    ...(count > 0 ? [{ title: counted(count, 'error'), matches: errorLines }] : []),
    ...(todoLines.length > 0
      ? [{ title: counted(todoLines.length, 'new TODO item'), matches: todoLines }]
      : []),
  ];
}
