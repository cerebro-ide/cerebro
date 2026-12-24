// A test file's tests, run from the gutter beside each and by Run Tests in File and
// Run Test at Caret, as WebStorm's (from
// memory, a claim): Vitest's, Playwright's and Jest's, in the Terminal, in a tab for each test file.
//
// Vitest and Playwright are given the test's line, `a.test.ts:12`, and Jest, which takes none, its
// name. All measured with Vitest 5, and the Playwright and Jest of 2026-12-24.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { fileLanguage, type Mark } from '@cerebro-ide/ui-editor';
import { saveFiles, textNow } from './documents.js';
import { active, hostFor, type Host } from './environments.js';
import { isTest } from './go-to-test.js';
import { remember } from './last-run.js';
import { notificationsOf } from './notifications.js';
import { managerOf, PLAIN } from './npm-scripts.js';
import { shellsFor } from './terminals.js';
import { awaitReport, isOf, resultOf } from './test-results.js';

const notifications = notificationsOf('files');

/** A test, or a group of them, and the line a runner knows it by, zero-based. */
export interface Test {
  name: string;
  line: number;
  /** Whether it's a group. */
  group: boolean;
  /** Its first line, and its last. */
  from: number;
  to: number;
  /**
   * A regular expression of its name after its groups', of plain characters alone, whatever a
   * runner puts between them.
   */
  pattern: string;
}

type Runner = 'vitest' | 'playwright' | 'jest';

/** What each is imported from, in a test file. */
const IMPORTED: readonly (readonly [RegExp, Runner])[] = [
  [/\bfrom\s*['"]vitest['"]/, 'vitest'],
  [/\bfrom\s*['"](@playwright|playwright)\/test['"]/, 'playwright'],
  [/\bfrom\s*['"]@jest\/globals['"]/, 'jest'],
];

const importedIn = (text: string) => IMPORTED.find(([from]) => from.test(text))?.[1];

/** Each one's package, and its settings' file. */
const RUNNERS: readonly { runner: Runner; dependency: string; config: RegExp }[] = [
  { runner: 'vitest', dependency: 'vitest', config: /^(vitest|vite)\.config\.\w+$/ },
  { runner: 'jest', dependency: 'jest', config: /^jest\.config\.\w+$/ },
  { runner: 'playwright', dependency: '@playwright/test', config: /^playwright\.config\.\w+$/ },
];

/** What a call's name starts with, and its first argument, where it's a test's or a group's. */
const CALLED = /^(test|it|describe|suite)\b(?!.*\.step$)/s;

/** A name's pattern: what isn't plain is any character, and what a test's data fills in, anything. */
const patternOf = (name: string) =>
  name.replace(/\\.|\$\{[^}]*\}|\$[\w.]+|%[a-z#$]|\W/gis, (part) =>
    part.length === 1 || part.startsWith('\\') ? '.' : '.*',
  );

const isScript = (path: string) => /\.[cm]?[jt]sx?$/.test(path);

/** The tests of a script's text and their groups, in its order. */
export function testsIn(path: string, text: string): Test[] {
  const found: Test[] = [];
  const lineAt = (offset: number) => text.slice(0, offset).split('\n').length - 1;
  /** The groups and tests around what's read, outermost first. */
  const around: { to: number; pattern: string }[] = [];
  const language = isScript(path) ? fileLanguage(path) : undefined;
  if (!language) return found;
  language.parser.parse(text).iterate({
    enter: ({ name: type, node }) => {
      if (type !== 'CallExpression') return;
      // The first argument, after its parenthesis.
      const title = node.getChild('ArgList')?.firstChild?.nextSibling;
      if (!title || !/^(String|TemplateString)$/.test(title.name)) return;
      type Node = typeof title;
      const args = title.parent as Node;
      const callee = node.firstChild as Node;
      // What's called, without what `each` and `runIf` are given.
      let base = callee;
      while (/^(CallExpression|TaggedTemplateExpression)$/.test(base.name))
        base = base.firstChild as Node;
      const called = text.slice(base.from, base.to);
      if (!CALLED.test(called)) return;
      // One with a name alone is still to be written.
      if (!/^\s*,/.test(text.slice(title.to, args.to))) return;
      while (around.length && (around.at(-1) as { to: number }).to <= node.from) around.pop();
      const name = text.slice(title.from + 1, title.to - 1);
      const pattern = [...around.map((group) => group.pattern), patternOf(name)].join('.*');
      around.push({ to: node.to, pattern: patternOf(name) });
      // Where the runners see the call: at the last name of `it.only`, and at what `each` returned.
      const at =
        callee === base
          ? (base.lastChild ?? base).from
          : callee.name === 'CallExpression'
            ? args.from
            : title.from;
      found.push({
        group: /^(describe|suite)\b|\.describe\b/.test(called),
        name,
        pattern,
        line: lineAt(at),
        from: lineAt(node.from),
        to: lineAt(node.to),
      });
    },
  });
  return found;
}

/** A test file's runner, and the folder it runs in; none found is undefined. */
async function runnerOf(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<{ runner: Runner; folder: string } | undefined> {
  /** The folders from the file's up to the worktree's. */
  const folders: string[] = [];
  for (let at = path; at !== worktree;) {
    at = at.slice(0, at.lastIndexOf('/'));
    folders.push(at);
  }
  const levels = await Promise.all(
    folders.map(async (folder) => {
      const entries = (await host.request('fs.list', { path: folder })) as { name: string }[];
      const names = entries.map(({ name }) => name);
      const manifest = names.includes('package.json')
        ? ((await host.request('fs.read', { path: `${folder}/package.json` })) as { text: string })
            .text
        : undefined;
      const configured = RUNNERS.filter(({ config }) => names.some((name) => config.test(name)));
      const declared = RUNNERS.filter(({ dependency }) => manifest?.includes(`"${dependency}"`));
      return {
        folder,
        manifest,
        configured: configured.map(({ runner }) => runner),
        declared: declared.map(({ runner }) => runner),
      };
    }),
  );
  // Vite's settings alone say nothing of tests, so what's declared goes first.
  const runner =
    importedIn(text) ??
    levels.flatMap(({ declared }) => declared)[0] ??
    levels.flatMap(({ configured }) => configured)[0];
  if (!runner) return undefined;
  // Where its settings are, or else the nearest package.
  const at =
    levels.find(({ configured }) => configured.includes(runner)) ??
    levels.find(({ manifest }) => manifest !== undefined);
  return { runner, folder: at?.folder ?? worktree };
}

/** How each package manager runs a package's program. */
const EXEC: Readonly<Record<string, string>> = {
  npm: 'npx',
  pnpm: 'pnpm exec',
  yarn: 'yarn',
  bun: 'bunx',
};

/**
 * The command that runs a file's tests, or some of them, and writes a report beside what it prints:
 * Playwright takes no file for one but by its environment, which each shell sets its own way.
 */
function commandFor(runner: Runner, file: string, tests: readonly Test[], report?: string): string {
  if (runner === 'jest') {
    const written = report ? ` --json "--outputFile=${report}"` : '';
    const only = tests.map(({ pattern }) => pattern).join('|');
    return `jest ${file}${only ? ` -t "${only}"` : ''}${written}`;
  }
  const at = tests.map(({ line }) => `${file}:${String(line + 1)}`).join(' ') || file;
  if (runner === 'playwright') return `playwright test ${at}`;
  const written = report ? ` --reporter=default --reporter=json "--outputFile.json=${report}"` : '';
  return `vitest run ${at}${written}`;
}

/** The most tests one command names, or it runs the whole file: a shell's line has an end. */
const MOST = 20;

export interface TestRunsSetup {
  /** The active editor's file. */
  activeFile: () => string | undefined;
  /** The line of the caret in a file, zero-based. */
  caretLine: (path: string) => number;
  /** Shows the Terminal. */
  show: () => void;
}

/** What the gutter needs to mark a test file's tests, and to run one. */
export interface TestRuns {
  /** The marks beside a file's tests; none in a file that isn't a test, or whose runner isn't known. */
  testMarks: (worktree: string, path: string, text: string) => Promise<Mark[]>;
  /** Runs the test on a line, or the whole file without one. */
  runTests: (worktree: string, path: string, line?: number) => Promise<void>;
}

export function setupTestRuns(
  { commands, keymap }: Pick<MenuServices, 'commands' | 'keymap'>,
  { activeFile, caretLine, show }: TestRunsSetup,
): TestRuns {
  /**
   * How a file's tests are run. Its path is given to the shell as it is, so one that isn't plain
   * (npm-scripts.ts) has none.
   */
  const how = async (worktree: string, path: string, text: string) => {
    const host = hostFor(worktree);
    if (!host || !path.startsWith(`${worktree}/`) || !isScript(path)) return undefined;
    if (!isTest(path) && !importedIn(text)) return undefined;
    // A folder that can't be read, one just deleted, says nothing of what runs its tests.
    const found = await runnerOf(host, worktree, path, text).catch(() => undefined);
    const file = found && path.slice(found.folder.length + 1);
    return file && PLAIN.test(file) ? { ...found, file, host } : undefined;
  };
  const testMarks: TestRuns['testMarks'] = async (worktree, path, text) =>
    (await how(worktree, path, text))
      ? testsIn(path, text).map((test) => {
          const { name, line } = test;
          const result = resultOf(path, test);
          return { line, kind: 'run', name, ...(result ? { result } : {}) };
        })
      : [];
  /** Runs the tests chosen of a file's, or the whole file where none are. */
  const run = async (
    worktree: string,
    path: string,
    chosen: (tests: readonly Test[]) => readonly Test[],
  ): Promise<void> => {
    const text = await textNow(path);
    const ways = typeof text === 'string' ? await how(worktree, path, text) : undefined;
    if (!ways) {
      notifications.notify({
        type: 'information',
        title: 'No Test Runner Found',
        content: 'Neither Vitest, Playwright nor Jest was found for this file.',
      });
      return;
    }
    const { runner, folder, file, host } = ways;
    // By their places among them: what's saved may be formatted first, its lines moved.
    const before = testsIn(path, text as string);
    const places = chosen(before).map((test) => before.indexOf(test));
    await saveFiles([path]);
    const after = testsIn(path, (await textNow(path)) as string);
    const tests = places.length > MOST ? [] : places.map((place) => after[place] as Test);
    const manager = await managerOf(host, worktree, folder);
    // Without a report, the tests run all the same.
    const report =
      runner === 'playwright'
        ? undefined
        : ((await host.request('tests.report').catch(() => undefined)) as string | undefined);
    // By their names, as their lines may be others by then; the file, once there's none of them.
    const again = () =>
      run(worktree, path, (now) =>
        tests.flatMap((test) => now.find(({ pattern }) => pattern === test.pattern) ?? []),
      );
    const only = (names: readonly string[]) =>
      run(worktree, path, (now) =>
        now.filter((test) => !test.group && names.some((name) => isOf(test, name))),
      );
    if (report) awaitReport(report, { worktree, path, ran: tests, again, only });
    const command = `${EXEC[manager] as string} ${commandFor(runner, file, tests, report)}`;
    const title = path.slice(path.lastIndexOf('/') + 1);
    shellsFor(worktree).run(title, folder, command);
    const [first, ...others] = tests;
    remember(worktree, first && others.length === 0 ? first.name : title, again);
    show();
  };
  const runTests: TestRuns['runTests'] = (worktree, path, line) =>
    run(worktree, path, (tests) => tests.filter((test) => test.line === line).slice(0, 1));
  const target = () => {
    const file = activeFile();
    return window.cerebro && active() && file && isTest(file) ? file : undefined;
  };
  commands.register({
    id: 'test.runFile',
    label: 'Run Tests in File',
    enabled: () => target() !== undefined,
    run: () => runTests((active() as { id: string }).id, target() as string),
  });
  commands.register({
    id: 'test.runAtCaret',
    label: 'Run Test at Caret',
    enabled: () => target() !== undefined,
    run: async () => {
      const path = target() as string;
      const text = await textNow(path);
      const caret = caretLine(path);
      // The innermost: a group's tests come after it. In none: the file, as WebStorm's.
      const around = testsIn(path, typeof text === 'string' ? text : '')
        .filter(({ from, to }) => from <= caret && caret <= to)
        .at(-1);
      await runTests((active() as { id: string }).id, path, around?.line);
    },
  });
  keymap?.bindDefault('Ctrl+Shift+F10', 'test.runAtCaret');
  return { testMarks, runTests };
}
