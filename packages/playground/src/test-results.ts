// What the last run of each test found: from the reports its runners write (Vitest's, Jest's,
// Playwright's and Node's), which the host tells of as each is written, for the gutter's marks; and each worktree's last run
// whole, for the Tests tool window. Kept while the window's open.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { Mark } from '@cerebro-ide/ui-editor';

type Result = NonNullable<Mark['result']>;

/** A test as the host tells of it, without `passed` where it wasn't run. */
export interface TestFound {
  /** Its groups' names and its own, a space between. */
  name: string;
  groups: readonly string[];
  title: string;
  passed?: boolean;
  /** Still to run, or running. */
  waiting?: true;
  /** In ms. */
  duration?: number;
  failure?: string;
}

/** A file's tests, or why none could run. */
export interface FileFound {
  path: string;
  tests: readonly TestFound[];
  failure?: string;
}

/** A run's report as the host tells of it. */
interface TestReport {
  report: string;
  /** What's found so far, of a run that goes on. */
  soFar?: true;
  files: readonly FileFound[];
}

/** A test, or a group of them, by its names' pattern (test-runs.ts). */
interface Named {
  pattern: string;
  group: boolean;
}

/** A run asked for, and how to run it again. */
export interface AskedRun {
  worktree: string;
  /** The files and folders run, and which of a file's tests; all of them with none. */
  targets: readonly { path: string; tests: readonly Named[] }[];
  /** Whether its runner says nothing of the tests it wasn't asked for, as Node's own. */
  silent?: boolean;
  /** Runs the same again, with coverage if it was, or as said. */
  again: (covered?: boolean) => Promise<void>;
  /** Runs those tests of files that have these names. */
  only: (failed: readonly { path: string; names: readonly string[] }[]) => Promise<void>;
}

/** What a run found, or has so far. */
export interface TestRun extends AskedRun {
  /** Its report: the same as it goes and once it has ended. */
  report: string;
  files: readonly FileFound[];
}

/** Each worktree's last run that has found anything, one under way too. */
export const lastRuns = new ObservableMap<string, TestRun>();

/** The names a test's run may have, or a group's tests', as some are filled in as it runs (`each`). */
const namesOf = ({ pattern, group }: Named) => new RegExp(`^${pattern}${group ? ' .*' : ''}$`, 's');

/** Whether a test's run had this name, or was in this group. */
export const isOf = (test: Named, name: string): boolean => namesOf(test).test(name);

/** What came of a run waited for: one stopped may have found something all the same. */
export type Ended = TestRun | 'stopped';

/** The runs, by the report each was asked to write, and who waits for what each finds. */
const awaited = new Map<string, { run: AskedRun; ended: (run: Ended) => void }>();

/** A run under way. */
interface Running {
  report: string;
  /** Its tab's title. */
  title: string;
  stop: () => void;
}

/** Each worktree's run under way, the last begun. */
export const runningTests = new ObservableMap<string, Running>();

/** Says that a worktree's run is under way. */
export function testsBegun(worktree: string, running: Running): void {
  runningTests.set(worktree, running);
}

/** The run of a report is under way no more. */
function over(worktree: string, report: string): void {
  if (runningTests.get(worktree)?.report === report) runningTests.delete(worktree);
}

/** Says that a report's run may have been stopped. What it writes all the same is still shown. */
export function testsStopped(report: string): void {
  const asked = awaited.get(report);
  if (!asked) return;
  over(asked.run.worktree, report);
  asked.ended('stopped');
}
/**
 * By file, then by a test's name after its groups', undefined for one not run yet; another map as a
 * run changes it.
 */
const results = new ObservableMap<string, ReadonlyMap<string, Result | undefined>>();
/** How many runs each file's results are from. */
const runs = new ObservableMap<string, number>();

/** Has a report's results be this run's, and gives them, once it's written or the run's stopped. */
export function awaitReport(report: string, run: AskedRun): Promise<Ended> {
  return new Promise((ended) => {
    awaited.set(report, { run, ended });
  });
}

/** Another number once a run of the file's tests has ended. Read reactively. */
export function runsOf(path: string): number {
  return runs.get(path) ?? 0;
}

/** A path as its report writes it, whichever way its separators lean. */
const slashed = (path: string) => path.replaceAll('\\', '/');

/** Keeps what a run found, and says which it was once it has ended: none, if it wasn't this window's. */
function reported({ report, soFar, files }: TestReport): AskedRun | undefined {
  const asked = awaited.get(report);
  if (!asked) return undefined;
  const { run, ended } = asked;
  if (soFar) {
    // Of two at once, the one begun last; and one stopped goes on being shown, if it was.
    const now = runningTests.get(run.worktree) ?? lastRuns.get(run.worktree);
    if (now?.report !== report) return undefined;
  } else {
    awaited.delete(report);
    over(run.worktree, report);
  }
  const found = files.map((file) => {
    const path = slashed(file.path);
    const target =
      run.targets.find((each) => slashed(each.path) === path) ??
      // As the editor has it, whatever link the runner followed: by its name, where it's no other's.
      run.targets.find(
        (each) =>
          path.endsWith(each.path.slice(each.path.lastIndexOf('/'))) &&
          !files.some((other) => slashed(other.path) === slashed(each.path)),
      );
    /** Whether a test was asked for: the others are in the report too, as not run. */
    const asked = (name: string) =>
      !target?.tests.length || target.tests.some((test) => isOf(test, name));
    return { file: { ...file, path: target?.path ?? path }, asked };
  });
  const done: TestRun = {
    ...run,
    report,
    files: found.map(({ file, asked }) => ({
      ...file,
      tests: file.tests.filter(({ name, passed }) => passed !== undefined || asked(name)),
    })),
  };
  lastRuns.set(run.worktree, done);
  if (soFar) return undefined;
  for (const { file, asked } of found) keep(file, asked, run.silent);
  ended(done);
  return run;
}

/** Keeps a file's results, for the gutter. */
function keep(
  { path, tests }: FileFound,
  asked: (name: string) => boolean,
  silent: boolean | undefined,
): void {
  const before = results.get(path);
  // One no longer there goes.
  const found = new Map<string, Result | undefined>();
  for (const { name, passed, failure } of tests) {
    // Run in several projects, as Playwright's may be, it failed if it did in any.
    if (found.get(name)?.passed === false) continue;
    if (passed !== undefined) {
      const message = failure?.split('\n', 1)[0];
      found.set(name, { passed, ...(message ? { message } : {}) });
    }
    // Not asked for this time: as it was last found. One asked for and not run is skipped by itself.
    else if (!asked(name) && !found.has(name)) found.set(name, before?.get(name));
  }
  for (const [name, result] of (silent && before) || []) {
    if (!asked(name) && !found.has(name)) found.set(name, result);
  }
  results.set(path, found);
  runs.set(path, runsOf(path) + 1);
}

/** Listens to the hosts, and tells of each run that ended, by its worktree. */
export function setupTestResults(
  onNotification: (listener: (method: string, params: unknown) => void) => unknown,
  ended: (worktree: string) => void,
): void {
  onNotification((method, params) => {
    const run = method === 'tests.reported' ? reported(params as TestReport) : undefined;
    if (run) ended(run.worktree);
  });
}

/**
 * What the last run of a test found, or of a group's tests: failed if any did, and passed once all
 * have, but those skipped by themselves.
 */
export function resultOf(path: string, test: Named): Result | undefined {
  const names = namesOf(test);
  const found = [...(results.get(path) ?? [])].filter(([name]) => names.test(name));
  const all = found.map(([, result]) => result);
  return (
    all.find((result) => result?.passed === false) ?? (all.includes(undefined) ? undefined : all[0])
  );
}
