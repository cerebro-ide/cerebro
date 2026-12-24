// What the last run of each test found: from the reports its runners write (Vitest's and Jest's),
// which the host tells of as each is written, for the gutter's marks; and each worktree's last run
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
  path: string;
  /** What of the file was run; all of it with none. */
  ran: readonly Named[];
  /** Runs the same again. */
  again: () => Promise<void>;
  /** Runs those of the file's tests that have these names. */
  only: (names: readonly string[]) => Promise<void>;
}

/** A run that ended, with what it found. */
export interface TestRun extends AskedRun {
  files: readonly FileFound[];
}

/** Each worktree's last run. */
export const lastRuns = new ObservableMap<string, TestRun>();

/** The names a test's run may have, or a group's tests', as some are filled in as it runs (`each`). */
const namesOf = ({ pattern, group }: Named) => new RegExp(`^${pattern}${group ? ' .*' : ''}$`, 's');

/** Whether a test's run had this name, or was in this group. */
export const isOf = (test: Named, name: string): boolean => namesOf(test).test(name);

/** The runs, by the report each was asked to write. */
const awaited = new Map<string, AskedRun>();
/**
 * By file, then by a test's name after its groups', undefined for one not run yet; another map as a
 * run changes it.
 */
const results = new ObservableMap<string, ReadonlyMap<string, Result | undefined>>();
/** How many runs each file's results are from. */
const runs = new ObservableMap<string, number>();

/** Has a report's results be this run's, once it's written. */
export function awaitReport(report: string, run: AskedRun): void {
  awaited.set(report, run);
}

/** Another number once a run of the file's tests has ended. Read reactively. */
export function runsOf(path: string): number {
  return runs.get(path) ?? 0;
}

/** A path as its report writes it, whichever way its separators lean. */
const slashed = (path: string) => path.replaceAll('\\', '/');

/** Keeps what a run found, and says which it was: none, if it wasn't this window's. */
function reported({ report, files }: TestReport): AskedRun | undefined {
  const run = awaited.get(report);
  if (!run) return undefined;
  awaited.delete(report);
  const { path, ran } = run;
  /** Whether a test was asked for: the others are in the report too, as not run. */
  const asked = (name: string) => ran.length === 0 || ran.some((test) => isOf(test, name));
  // A runner given `a.test.ts` runs `aa.test.ts` too, and may follow a link to the folder.
  const name = slashed(path).slice(slashed(path).lastIndexOf('/'));
  const own =
    files.find((file) => slashed(file.path) === slashed(path)) ??
    files.find((file) => slashed(file.path).endsWith(name));
  lastRuns.set(run.worktree, {
    ...run,
    files: files.map((file) => ({
      ...file,
      // As the editor has it, whatever link the runner followed.
      path: file === own ? path : file.path,
      tests: file.tests.filter(({ name, passed }) => passed !== undefined || asked(name)),
    })),
  });
  if (!own) return run;
  const before = results.get(path);
  // One no longer there goes.
  const found = new Map<string, Result | undefined>();
  for (const { name, passed, failure } of own.tests) {
    if (passed !== undefined) {
      const message = failure?.split('\n', 1)[0];
      found.set(name, { passed, ...(message ? { message } : {}) });
    }
    // Not asked for this time: as it was last found. One asked for and not run is skipped by itself.
    else if (!asked(name)) found.set(name, before?.get(name));
  }
  results.set(path, found);
  runs.set(path, runsOf(path) + 1);
  return run;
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
