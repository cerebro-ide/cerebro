// What's checked before a commit, as WebStorm's commit checks (its documentation, "Commit and push
// changes"): Analyze Code and Check TODO, turned on and off in the commit options, with Sign-off
// Commit, or in Settings → Version Control → Commit. What they look at, and that both are on to
// start with, is Claude's choice: errors in the files committed, by their language servers and
// the project's linters, and the TODO comments the last commit hasn't. Reformat Code and Optimize Imports, off to start with, change
// the files first (`tidy.ts`). Run Tests, off to start with too, runs their package's tests, once
// the other checks have nothing new to say.

import { todosIn } from '@cerebro-ide/ui-editor';
import type { Problem } from '@cerebro-ide/ui-editor';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { inChosen } from './chosen-encodings.js';
import type { Change } from './changes.js';
import type { Host } from './environments.js';
import type { TextMatch } from './find.js';
import { withLinter } from './linters.js';
import { globalSettings } from './settings.js';
import type { Ended } from './test-results.js';
import { todosFound } from './todo-words.js';

/** What a check found: its count, "2 errors", and the lines. */
export interface Finding {
  title: string;
  matches: readonly TextMatch[];
  /** Of tests that failed: the files they were run on, as they were. They're in the Tests window. */
  tested?: string;
}

/** Runs the tests of the package files are in; undefined where nothing's known to run them. */
export type RunPackage = (worktree: string, paths: readonly string[]) => Promise<Ended | undefined>;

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
    ['runTests', 'Run Tests', 'b'],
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

/** "1 error", "2 errors". */
export const counted = (n: number, one: string) => `${String(n)} ${one}${n === 1 ? '' : 's'}`;

/** A file's problems, as its editor would have them; null where nothing here tells any. */
export function problemsOf(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<readonly Problem[] | null> {
  const file = { worktree, path, text };
  const server = serverProblems(host, worktree, path, text);
  return withLinter(host.request.bind(host), file, server, () => undefined);
}

/** A file's problems as its language server alone tells them: of one of many, not kept open there. */
export function serverProblems(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<readonly Problem[] | null> {
  return host.request('lsp.problems', { worktree, path, text, once: true }) as Promise<
    Problem[] | null
  >;
}

/** The lines problems are on, each once, with what they say. */
export function linesOf(path: string, text: string, problems: readonly Problem[]): TextMatch[] {
  const lines = text.split(/\r?\n/);
  const found = new Map<number, TextMatch>();
  for (const { message, from, to } of problems) {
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

/** A file's errors, a line each: its language server's and its linter's. */
async function errorsIn(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<TextMatch[]> {
  const problems = (await problemsOf(host, worktree, path, text)) ?? [];
  return linesOf(
    path,
    text,
    problems.filter(({ severity }) => severity === 'error'),
  );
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

/** The tests of the files' package that failed, or that they were stopped, as a finding; one whose file couldn't run is one. */
async function failedTests(
  run: RunPackage,
  worktree: string,
  files: readonly Change[],
  tested: string,
): Promise<Finding[]> {
  const ran = await run(
    worktree,
    files.map(({ path }) => `${worktree}/${path}`),
  );
  // Whoever stopped them didn't say to commit.
  if (ran === 'stopped') return [{ title: 'Tests stopped', matches: [], tested }];
  const failed = (ran?.files ?? []).reduce(
    (sum, { tests, failure }) =>
      sum +
      (tests.filter(({ passed }) => passed === false).length || (failure === undefined ? 0 : 1)),
    0,
  );
  return failed > 0 ? [{ title: counted(failed, 'failed test'), matches: [], tested }] : [];
}

/** Whether the checks found the same. */
export const sameFound = (a: readonly Finding[], b: readonly Finding[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Runs the checks that are on, on the files to commit as they're saved. `told` is what they found
 * before, if it's been said.
 */
export async function commitChecks(
  host: Host,
  worktree: string,
  files: readonly Change[],
  told: readonly Finding[],
  run: RunPackage,
): Promise<Finding[]> {
  const analyze = globalSettings.get('commit.analyzeCode') === true;
  const todo = globalSettings.get('commit.checkTodo') === true;
  const test = globalSettings.get('commit.runTests') === true && files.length > 0;
  if (!analyze && !todo && !test) return [];
  const texts: (string | undefined)[] = [];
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
      texts[i] = text;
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
  const found = [
    ...(count > 0 ? [{ title: counted(count, 'error'), matches: errorLines }] : []),
    ...(todoLines.length > 0
      ? [{ title: counted(todoLines.length, 'new TODO item'), matches: todoLines }]
      : []),
  ];
  const others = told.filter(({ tested }) => tested === undefined);
  // What's found at once is told first: the tests may take minutes.
  if (!test || (found.length > 0 && !sameFound(found, others))) return found;
  const tested = JSON.stringify(files.map(({ path, status }, i) => [path, status, texts[i]]));
  // Committed anyway: not run again on the same files.
  const before = told.filter((finding) => finding.tested === tested);
  return [
    ...found,
    ...(before.length > 0 ? before : await failedTests(run, worktree, files, tested)),
  ];
}
