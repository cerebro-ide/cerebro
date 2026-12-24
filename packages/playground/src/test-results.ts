// What the last run of each test found: from the reports its runners write (Vitest's and Jest's),
// which the host tells of as each is written, for the gutter's marks. Kept while the window's open.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { Mark } from '@cerebro-ide/ui-editor';

type Result = NonNullable<Mark['result']>;

/** A run's report as the host tells of it: each file's tests, without `passed` where not run. */
interface TestReport {
  report: string;
  files: { path: string; tests: { name: string; passed?: boolean; message?: string }[] }[];
}

/** A test, or a group of them, by its names' pattern (test-runs.ts). */
interface Named {
  pattern: string;
  group: boolean;
}

/** The names a test's run may have, or a group's tests', as some are filled in as it runs (`each`). */
const namesOf = ({ pattern, group }: Named) => new RegExp(`^${pattern}${group ? ' .*' : ''}$`, 's');

/** The runs, by the report each was asked to write: a file's tests, or what of them was run. */
const awaited = new Map<string, { path: string; ran?: Named | undefined }>();
/**
 * By file, then by a test's name after its groups', undefined for one not run yet; another map as a
 * run changes it.
 */
const results = new ObservableMap<string, ReadonlyMap<string, Result | undefined>>();
/** How many runs each file's results are from. */
const runs = new ObservableMap<string, number>();

/** Has a report's results be those of `path`, once it's written, of a run of `ran` or of it all. */
export function awaitReport(report: string, path: string, ran?: Named): void {
  awaited.set(report, { path, ran });
}

/** Another number once a run of the file's tests has ended. Read reactively. */
export function runsOf(path: string): number {
  return runs.get(path) ?? 0;
}

/** A path as its report writes it, whichever way its separators lean. */
const slashed = (path: string) => path.replaceAll('\\', '/');

function reported({ report, files }: TestReport): void {
  const run = awaited.get(report);
  if (!run) return;
  awaited.delete(report);
  const { path, ran } = run;
  // A runner given `a.test.ts` runs `aa.test.ts` too, and may follow a link to the folder.
  const name = slashed(path).slice(slashed(path).lastIndexOf('/'));
  const own =
    files.find((file) => slashed(file.path) === slashed(path)) ??
    files.find((file) => slashed(file.path).endsWith(name));
  if (!own) return;
  const before = results.get(path);
  // One no longer there goes.
  const found = new Map<string, Result | undefined>();
  for (const { name, passed, message } of own.tests) {
    if (passed !== undefined) found.set(name, { passed, ...(message ? { message } : {}) });
    // Not asked for this time: as it was last found. One asked for and not run is skipped by itself.
    else if (ran && !namesOf(ran).test(name)) found.set(name, before?.get(name));
  }
  results.set(path, found);
  runs.set(path, runsOf(path) + 1);
}

/** Listens to the hosts. */
export function setupTestResults(
  onNotification: (listener: (method: string, params: unknown) => void) => unknown,
): void {
  onNotification((method, params) => {
    if (method === 'tests.reported') reported(params as TestReport);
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
