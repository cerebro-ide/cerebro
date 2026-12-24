// What a test run found, for the gutter and the Tests tool window: Vitest and Jest write a report beside what they print
// (Jest's JSON, which Vitest's `json` reporter writes too), into a file given to them here, in a
// folder of the host's own, and each is read once it's written whole, told of, and removed (their
// form measured with Vitest 5.0.5 and the Jest of 2026-12-24).

import { rmSync, watch, type FSWatcher } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/** A test, by its groups' names and its own, a space between; without `passed`, it wasn't run. */
export interface TestResult {
  name: string;
  /** The groups it's in, the outermost first, and its own name. */
  groups: string[];
  title: string;
  passed?: boolean;
  /** How long it took, in ms. */
  duration?: number;
  /** What it failed with, and where in the project. */
  failure?: string;
}

/** A run's report, by the file it was asked to write: the tests of each file. */
export interface TestReport {
  report: string;
  files: {
    path: string;
    tests: TestResult[];
    /** Why none of its tests ran: it couldn't be loaded. */
    failure?: string;
  }[];
}

interface Written {
  testResults?: {
    name: string;
    message?: string;
    assertionResults: {
      ancestorTitles: string[];
      title: string;
      fullName: string;
      status: string;
      duration?: number | null;
      failureMessages?: string[] | null;
    }[];
  }[];
}

/** The most kept of a failure, in characters: one may print a whole page (a guess). */
const MOST = 20_000;

/** A failure as it's shown: without its colours, and the calls of its trace outside the project. */
const failureOf = (text: string): string =>
  stripVTControlCharacters(text)
    .split('\n')
    .filter((line) => !/^\s+at /.test(line) || (/:\d+:\d+/.test(line) && !OUTSIDE.test(line)))
    .join('\n')
    .trim()
    .slice(0, MOST);
const OUTSIDE = /[\\/]node_modules[\\/]|\(?node:/;

/** What a report's text says; throws for one not written whole. */
export function testReportOf(report: string, text: string): TestReport {
  const { testResults = [] } = JSON.parse(text) as Written;
  return {
    report,
    files: testResults.map(({ name, message, assertionResults }) => ({
      path: name,
      tests: assertionResults.map((test) => {
        const named = { name: test.fullName, groups: test.ancestorTitles, title: test.title };
        if (test.status !== 'passed' && test.status !== 'failed') return named;
        const failure = failureOf((test.failureMessages ?? []).join('\n\n'));
        return {
          ...named,
          passed: test.status === 'passed',
          ...(typeof test.duration === 'number' ? { duration: test.duration } : {}),
          ...(failure ? { failure } : {}),
        };
      }),
      // Jest's says its tests' failures too, which each has.
      ...(message && assertionResults.length === 0 ? { failure: failureOf(message) } : {}),
    })),
  };
}

/** Gives test runs the files to write their reports to, and tells of each as it's written. */
export class TestReports {
  #folder: Promise<string> | undefined;
  #made: string | undefined;
  #watcher: FSWatcher | undefined;
  /** Those not written yet. */
  readonly #awaited = new Set<string>();
  #count = 0;

  constructor(private readonly told: (report: TestReport) => void) {}

  /** A file for a run's report: none yet, in a folder made the first time. */
  async next(): Promise<string> {
    this.#folder ??= this.#make();
    const file = join(await this.#folder, `${String(++this.#count)}.json`);
    this.#awaited.add(file);
    return file;
  }

  async #make(): Promise<string> {
    const folder = await mkdtemp(join(tmpdir(), 'cerebro-tests-'));
    this.#made = folder;
    // Which file changed isn't always said, so each one awaited is looked at; a change at a time, so
    // none is told of twice.
    let looked = Promise.resolve();
    this.#watcher = watch(folder, () => {
      looked = looked.then(async () => {
        for (const file of this.#awaited) await this.#look(file);
      });
    });
    return folder;
  }

  async #look(file: string): Promise<void> {
    let found: TestReport;
    try {
      found = testReportOf(file, await readFile(file, 'utf8'));
    } catch {
      // Not there, or not whole yet: it's looked at again as more is written.
      return;
    }
    this.#awaited.delete(file);
    await rm(file, { force: true });
    this.told(found);
  }

  close(): void {
    this.#watcher?.close();
    this.#awaited.clear();
    if (this.#made !== undefined) rmSync(this.#made, { recursive: true, force: true });
  }
}
