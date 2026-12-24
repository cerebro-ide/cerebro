// A test file's tests, run from the gutter beside each and by Run Tests in File and Run Test at
// Caret, as WebStorm's (from memory, a claim): Vitest's, Playwright's, Jest's, Mocha's and those of
// Node's own runner, in the Terminal, in a tab for each test file.
//
// Vitest and Playwright are given the test's line, `a.test.ts:12`, and Jest, Mocha and Node, which take
// none, its name. All measured with Vitest 5, Node 24, and the Playwright, Jest and Mocha of
// 2026-12-24.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { fileLanguage, type Mark } from '@cerebro-ide/ui-editor';
import { saveAll, saveFiles, textNow } from './documents.js';
import { active, hostFor, type Host } from './environments.js';
import { isTest } from './go-to-test.js';
import { remember } from './last-run.js';
import { notificationsOf } from './notifications.js';
import { managerOf, PLAIN } from './npm-scripts.js';
import { projectTargets } from './project.js';
import { shellsFor } from './terminals.js';
import { awaitCoverage } from './test-coverage.js';
import {
  awaitReport,
  isOf,
  resultOf,
  testsBegun,
  testsStopped,
  type AskedRun,
  type Ended,
} from './test-results.js';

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

type Runner = 'vitest' | 'playwright' | 'jest' | 'mocha' | 'node';

/** What each is imported from, in a test file. */
const IMPORTED: readonly (readonly [RegExp, Runner])[] = [
  [/\bfrom\s*['"]vitest['"]/, 'vitest'],
  [/\bfrom\s*['"](@playwright|playwright)\/test['"]/, 'playwright'],
  [/\bfrom\s*['"]@jest\/globals['"]/, 'jest'],
  [/\b(from\s*|require\()['"]mocha['"]/, 'mocha'],
  [/\b(from\s*|require\()['"]node:test['"]/, 'node'],
];

const importedIn = (text: string) => IMPORTED.find(([from]) => from.test(text))?.[1];

/** What of a `package.json` names each, and its settings' file, but for Node's, which has none. */
const RUNNERS: readonly { runner: Runner; declared: RegExp; config?: RegExp }[] = [
  { runner: 'vitest', declared: /"vitest"/, config: /^(vitest|vite)\.config\.\w+$/ },
  { runner: 'jest', declared: /"jest"/, config: /^jest\.config\.\w+$/ },
  {
    runner: 'playwright',
    declared: /"@playwright\/test"/,
    config: /^playwright\.config\.\w+$/,
  },
  { runner: 'mocha', declared: /"mocha"/, config: /^\.mocharc\.\w+$/ },
  // A script's.
  { runner: 'node', declared: /\b(node|tsx)\b[^"&|;]*\s--test\b/ },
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
): Promise<Omit<Way, 'host'> | undefined> {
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
      const configured = RUNNERS.filter(({ config }) => names.some((name) => config?.test(name)));
      const declared = RUNNERS.filter((each) => manifest && each.declared.test(manifest));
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
  const settings = at?.configured.includes(runner) === true;
  // Node runs TypeScript by itself from 22.18, but for what tsx is there for: other syntax, paths.
  // Mocha's settings say it themselves.
  const tsx =
    (runner === 'node' || (runner === 'mocha' && !settings)) &&
    levels.some(({ manifest }) => manifest?.includes('"tsx"'));
  return { runner, folder: at?.folder ?? worktree, settings, tsx };
}

/** How each package manager runs a package's program. */
const EXEC: Readonly<Record<string, string>> = {
  npm: 'npx',
  pnpm: 'pnpm exec',
  yarn: 'yarn',
  bun: 'bunx',
};

/** A folder's files named as tests, for a runner that finds none by itself. */
const NAMED_TESTS = '**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts}';

/** A path in a folder of tests, whose files Mocha's projects name as they like. */
const IN_TESTS = /(^|\/)tests?\//;

/** A file or a folder run, and the tests of a file that are: all of them with none. */
interface Target {
  path: string;
  tests: readonly Test[];
}

/** What's run, and what runs it. */
interface Way {
  host: Host;
  runner: Runner;
  /** The folder it runs in. */
  folder: string;
  /** Whether its settings are there. */
  settings: boolean;
  /** Whether Node or Mocha is given the project's tsx, for TypeScript. */
  tsx: boolean;
}

/**
 * A path as a runner is given it, from the folder it runs in: a folder's ends with a slash, and is
 * nothing where it's the folder itself, or one it's in.
 */
function givenAs({ folder }: Way, path: string, isFolder: boolean): string {
  return path.startsWith(`${folder}/`)
    ? `${path.slice(folder.length + 1)}${isFolder ? '/' : ''}`
    : '';
}

/** Where a run writes what the host reads, as it says. */
interface Asked {
  report: string;
  /** The folder for its coverage, for a run with it. */
  coverage?: string;
  /** The runner's reporter, which writes what's found so far, and all of it but for Vitest. */
  reporter?: string;
}

/** The command that runs files' tests, or some of them, and writes a report beside what it prints. */
function commandFor(
  { runner, settings, tsx }: Way,
  manager: string,
  targets: readonly { file: string; tests: readonly Test[] }[],
  asked?: Asked,
): string {
  const { report, coverage, reporter } = asked ?? {};
  // One pattern for every file, of those that take a name: none, where all of one's are run.
  const all = targets.some(({ tests }) => tests.length === 0);
  const names = (all ? [] : targets.flatMap(({ tests }) => tests))
    // Mocha has a group's name before its tests', whole.
    .map(({ pattern, group }) => (runner === 'mocha' && group ? `${pattern} .*` : pattern))
    .join('|');
  if (runner === 'node') {
    return words(
      'node',
      tsx ? '--import tsx' : '',
      '--test',
      names && `--test-name-pattern "^(${names})$"`,
      // Each reporter is given where it writes; Cerebro's writes nothing there.
      reporter
        ? `--test-reporter=spec --test-reporter-destination=stdout "--test-reporter=${reporter}" --test-reporter-destination=stdout`
        : '',
      coverage ? '--experimental-test-coverage' : '',
      ...targets.map(({ file }) => (file.endsWith('/') ? `"${file}${NAMED_TESTS}"` : file)),
    );
  }
  const exec = EXEC[manager] as string;
  if (runner === 'jest') {
    const written = report ? `--json "--outputFile=${report}"` : '';
    const named = names && `-t "${names}"`;
    const measured = coverage
      ? `--coverage --coverageReporters=json "--coverageDirectory=${coverage}"`
      : '';
    return words(exec, 'jest', ...targets.map(({ file }) => file), named, written, measured);
  }
  if (runner === 'mocha') {
    return words(
      exec,
      'mocha',
      ...targets.map(({ file }) => {
        if (!file.endsWith('/')) return file;
        // Those its settings name, less those elsewhere, which its reporter leaves out.
        if (settings) return '';
        return IN_TESTS.test(file) ? `${file} --recursive` : `"${file}${NAMED_TESTS}"`;
      }),
      names && `-g "^(${names})$"`,
      tsx ? '--require tsx' : '',
      reporter ? `--require "${reporter}"` : '',
    );
  }
  const at = targets.flatMap(({ file, tests }) =>
    tests.length > 0 ? tests.map(({ line }) => `${file}:${String(line + 1)}`) : [file],
  );
  if (runner === 'playwright') {
    // `list` is what it prints by itself in a terminal.
    return words(exec, 'playwright test', ...at, reporter ? `"--reporter=list,${reporter}"` : '');
  }
  const written = reporter
    ? `--reporter=default --reporter=json "--reporter=${reporter}" "--outputFile.json=${report as string}"`
    : '';
  // Vitest writes none of a run with a failure unless it's asked to (measured).
  const measured = coverage
    ? `--coverage.enabled --coverage.reporter=json --coverage.reportOnFailure "--coverage.reportsDirectory=${coverage}"`
    : '';
  return words(exec, 'vitest run', ...at, written, measured);
}

const words = (...parts: string[]) => parts.filter((part) => part !== '').join(' ');

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The most tests, or files, one command names, or it runs them all: a shell's line has an end. */
const MOST = 20;

export interface TestRunsSetup {
  /** The active editor's file. */
  activeFile: () => string | undefined;
  /** The line of the caret in a file, zero-based. */
  caretLine: (path: string) => number;
  /** Shows the Terminal. */
  show: () => void;
  /** Shows the Tests tool window, for a worktree's run under way. */
  begun: (worktree: string) => void;
}

/** What the gutter needs to mark a test file's tests, and to run one. */
export interface TestRuns {
  /** The marks beside a file's tests; none in a file that isn't a test, or whose runner isn't known. */
  testMarks: (worktree: string, path: string, text: string) => Promise<Mark[]>;
  /** Runs the test on a line, or the whole file without one; `covered` with coverage. */
  runTests: (worktree: string, path: string, line?: number, covered?: boolean) => Promise<void>;
  /**
   * Runs the tests of the package that files are in, or of the nearest around them all, and gives
   * what they found; undefined where nothing's known to run them.
   */
  runPackage: (worktree: string, paths: readonly string[]) => Promise<Ended | undefined>;
}

/** A run begun: what it finds is there once it ends. */
interface Begun {
  ended: Promise<Ended>;
}

export function setupTestRuns(
  { commands, menus, keymap }: MenuServices,
  { activeFile, caretLine, show, begun }: TestRunsSetup,
): TestRuns {
  /**
   * How a file's tests are run. Its path is given to the shell as it is, so one that isn't plain
   * (npm-scripts.ts) has none.
   */
  const how = async (worktree: string, path: string, text: string) => {
    const host = hostFor(worktree);
    if (!host || !path.startsWith(`${worktree}/`) || !isScript(path)) return undefined;
    const known = isTest(path) || importedIn(text) !== undefined;
    if (!known && !IN_TESTS.test(path.slice(worktree.length))) return undefined;
    // A folder that can't be read, one just deleted, says nothing of what runs its tests.
    const found = await runnerOf(host, worktree, path, text).catch(() => undefined);
    const way = found && { ...found, host };
    if (!known && way?.runner !== 'mocha') return undefined;
    return way && PLAIN.test(givenAs(way, path, false)) ? way : undefined;
  };
  const testMarks: TestRuns['testMarks'] = async (worktree, path, text) =>
    (await how(worktree, path, text))
      ? testsIn(path, text).map((test) => {
          const { name, line } = test;
          const result = resultOf(path, test);
          return { line, kind: 'run', name, ...(result ? { result } : {}) };
        })
      : [];
  const notFound = (what: string) => {
    notifications.notify({
      type: 'information',
      title: 'No Test Runner Found',
      content: `None of Vitest, Playwright, Jest, Mocha and Node’s own runner was found for this ${what}.`,
    });
  };
  /**
   * Runs files or folders in a tab of the Terminal, `covered` with coverage, and awaits what's found;
   * `rerun` runs the same.
   */
  const launch = async (
    worktree: string,
    way: Way,
    title: string,
    targets: readonly (Target & { file: string })[],
    covered: boolean,
    rerun: (covered: boolean) => Promise<unknown>,
  ): Promise<Begun | undefined> => {
    const { host, runner, folder } = way;
    const unmeasured = { playwright: 'Playwright', mocha: 'Mocha' }[runner as string];
    if (covered && unmeasured) {
      notifications.notify({
        type: 'information',
        title: `No Coverage from ${unmeasured}`,
        content: `${unmeasured} doesn’t measure which lines its tests run.`,
      });
      return undefined;
    }
    const again = async (as = covered) => {
      await rerun(as);
    };
    const manager = await managerOf(host, worktree, folder);
    // Without a report, the tests run all the same.
    const asked = (await host
      .request('tests.report', {
        coverage: covered,
        // One given to Jest by its command would take the place of those its project names.
        ...(runner === 'jest' ? {} : { reporter: runner }),
        // Those its settings name are run too, but for this.
        ...(runner === 'mocha' ? { only: targets.map(({ path }) => path) } : {}),
      })
      .catch(() => undefined)) as Asked | undefined;
    const only: AskedRun['only'] = (failed) =>
      failed.length > MOST || failed.some(({ path }) => !PLAIN.test(givenAs(way, path, false)))
        ? again(false)
        : runFiles(
            worktree,
            way,
            failed.map(({ path, names }) => ({
              path,
              chosen: (now) =>
                now.filter((test) => !test.group && names.some((name) => isOf(test, name))),
            })),
            // Without coverage: what's known is of them all.
            false,
          );
    const ended =
      asked &&
      awaitReport(asked.report, {
        worktree,
        targets,
        silent: runner === 'node' || runner === 'mocha',
        again,
        only,
      });
    if (asked?.coverage) awaitCoverage(asked.report, worktree);
    const stop = shellsFor(worktree).run(
      title,
      folder,
      commandFor(way, manager, targets, asked),
      asked &&
        (() => {
          testsStopped(asked.report);
        }),
    );
    const [first, ...others] = targets.flatMap(({ tests }) => tests);
    remember(worktree, first && others.length === 0 ? first.name : title, again);
    show();
    if (asked && stop) {
      testsBegun(worktree, { report: asked.report, title, stop });
      begun(worktree);
    }
    return ended && { ended };
  };
  /** Runs the tests chosen of each file's, or the whole file where none are. */
  const runFiles = async (
    worktree: string,
    way: Way,
    files: readonly { path: string; chosen: (tests: readonly Test[]) => readonly Test[] }[],
    covered: boolean,
  ): Promise<void> => {
    const testsNow = async (path: string) => {
      const text = await textNow(path);
      return typeof text === 'string' ? testsIn(path, text) : [];
    };
    // By their places among them: what's saved may be formatted first, its lines moved.
    const places = await Promise.all(
      files.map(async ({ path, chosen }) => {
        const tests = await testsNow(path);
        return chosen(tests).map((test) => tests.indexOf(test));
      }),
    );
    await saveFiles(files.map(({ path }) => path));
    const many = places.flat().length > MOST;
    const targets = await Promise.all(
      files.map(async ({ path }, i) => {
        const tests = await testsNow(path);
        const chosen = (places[i] as number[]).map((place) => tests[place] as Test);
        return { path, file: givenAs(way, path, false), tests: many ? [] : chosen };
      }),
    );
    // By their names, as their lines may be others by then; the file, once there's none of them.
    const rerun = (as: boolean) =>
      runFiles(
        worktree,
        way,
        targets.map(({ path, tests }) => ({
          path,
          chosen: (now) =>
            tests.flatMap((test) => now.find(({ pattern }) => pattern === test.pattern) ?? []),
        })),
        as,
      );
    const title =
      targets.length === 1
        ? nameOf((targets[0] as Target).path)
        : `${String(targets.length)} test files`;
    await launch(worktree, way, title, targets, covered, rerun);
  };
  /** Runs a folder's tests, those of the folders in it too. */
  const runFolder = async (
    worktree: string,
    path: string,
    covered: boolean,
  ): Promise<Begun | undefined> => {
    const host = hostFor(worktree) as Host;
    const found = await runnerOf(host, worktree, `${path}/.`, '').catch(() => undefined);
    const way = found && { ...found, host };
    const file = way && givenAs(way, path, true);
    if (file === undefined || (file !== '' && !PLAIN.test(file))) {
      notFound('folder');
      return undefined;
    }
    await saveAll();
    return launch(
      worktree,
      way as Way,
      `Tests in ${nameOf(path)}`,
      [{ path, file, tests: [] }],
      covered,
      (as) => runFolder(worktree, path, as),
    );
  };
  const runPackage: TestRuns['runPackage'] = async (worktree, paths) => {
    const host = hostFor(worktree) as Host;
    // The folder around them all, or the nearest above it that's there: a commit may delete it.
    let folder = paths[0] as string;
    const listed = () =>
      host.request('fs.list', { path: folder }).then(
        () => true,
        () => false,
      );
    do folder = folder.slice(0, folder.lastIndexOf('/'));
    while (
      folder !== worktree &&
      !(paths.every((path) => path.startsWith(`${folder}/`)) && (await listed()))
    );
    const way = await runnerOf(host, worktree, `${folder}/.`, '').catch(() => undefined);
    return way && (await runFolder(worktree, way.folder, false))?.ended;
  };
  const runTests: TestRuns['runTests'] = async (worktree, path, line, covered = false) => {
    const text = await textNow(path);
    const way = typeof text === 'string' ? await how(worktree, path, text) : undefined;
    if (!way) {
      notFound('file');
      return;
    }
    await runFiles(
      worktree,
      way,
      [{ path, chosen: (tests) => tests.filter((test) => test.line === line).slice(0, 1) }],
      covered,
    );
  };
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
    id: 'test.coverFile',
    label: 'Run Tests in File with Coverage',
    enabled: () => target() !== undefined,
    run: () => runTests((active() as { id: string }).id, target() as string, undefined, true),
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
  /** The folder or the test file selected alone in the Project view, in its worktree. */
  const selected = (context: unknown) => {
    const env = active();
    const nodes = projectTargets(context as { tabMenu?: true } | undefined);
    const node = nodes?.length === 1 ? nodes[0] : undefined;
    if (!window.cerebro || !env || !node) return undefined;
    if (node.path !== env.id && !node.path.startsWith(`${env.id}/`)) return undefined;
    return node.kind === 'directory' || isTest(node.path) ? { env, node } : undefined;
  };
  for (const [id, covered, how, order] of [
    ['test.runSelected', false, '', -2],
    ['test.coverSelected', true, ' with Coverage', -1.5],
  ] as const) {
    commands.register({
      id,
      label: `Run Tests${how}`,
      text: (context) => {
        const node = selected(context)?.node;
        return `${node?.kind === 'file' ? `Run '${node.name}'` : 'Run Tests'}${how}`;
      },
      enabled: (context) => selected(context) !== undefined,
      visible: (context) => selected(context) !== undefined,
      run: async (context) => {
        const { env, node } = selected(context) as NonNullable<ReturnType<typeof selected>>;
        if (node.kind === 'file') await runTests(env.id, node.path, undefined, covered);
        else await runFolder(env.id, node.path, covered);
      },
    });
    menus.contribute({ menu: 'project/node', item: { command: id }, group: 'e-open', order });
  }
  return { testMarks, runTests, runPackage };
}
