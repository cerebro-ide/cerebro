// What a test run found, for the gutter and the Tests tool window: Vitest and Jest write a report beside what they print
// (Jest's JSON, which Vitest's `json` reporter writes too), into a file given to them here, in a
// folder of the host's own, and each is read once it's written whole, told of, and removed (their
// form measured with Vitest 5.0.5 and the Jest of 2026-12-24); Playwright by a reporter given to it
// (playwright-report.ts).

import { rmSync, watch, type FSWatcher } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { lineCoverageOf, type FileCoverage } from './line-coverage.js';
import {
  PLAYWRIGHT_REPORTER,
  playwrightFiles,
  type PlaywrightWritten,
} from './playwright-report.js';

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
  const written = JSON.parse(text) as Written | PlaywrightWritten;
  if ('tests' in written) return { report, files: playwrightFiles(written, failureOf) };
  const { testResults = [] } = written;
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

/** Beside its report: the reporter's named after it. */
const reporterOf = (report: string) => report.replace(/json$/, 'cjs');

/** Where a run writes what it says. */
export interface AskedReport {
  /** The file for its tests' results. */
  report: string;
  /** The folder for which lines it ran, where that's asked for. */
  coverage?: string;
  /** Playwright's reporter, which writes the report, where that's asked for. */
  reporter?: string;
}

/** A file's lines, and its text as they ran: what's edited since is told by it. */
export interface CoveredFile extends FileCoverage {
  text: string;
}

/** The lines a run ran, by the report it was asked to write. */
export interface CoverageReport {
  report: string;
  files: CoveredFile[];
}

/** How often, and for how long after a run's report, its coverage is looked for, in ms. */
const LOOK_EVERY = 200;
const LOOK_FOR = 60_000;

/** Gives test runs the files to write their reports to, and tells of each as it's written. */
export class TestReports {
  #folder: Promise<string> | undefined;
  #made: string | undefined;
  #watcher: FSWatcher | undefined;
  /** Those not written yet. */
  readonly #awaited = new Set<string>();
  /** The folders for the coverage of those not written yet, by their reports. */
  readonly #coverage = new Map<string, string>();
  #count = 0;
  #closed = false;

  constructor(
    private readonly told: (report: TestReport) => void,
    private readonly covered: (report: CoverageReport) => void,
  ) {}

  /**
   * A file for a run's report, and a folder for its coverage if it's asked for: neither there yet, in
   * a folder made the first time. For Playwright, the reporter that writes the report too.
   */
  async next(
    asked: { coverage?: boolean; playwright?: boolean } | undefined,
  ): Promise<AskedReport> {
    this.#folder ??= this.#make();
    const folder = join(await this.#folder, String(++this.#count));
    const report = `${folder}.json`;
    this.#awaited.add(report);
    if (asked?.playwright) {
      const reporter = reporterOf(report);
      await writeFile(reporter, PLAYWRIGHT_REPORTER);
      return { report, reporter };
    }
    if (!asked?.coverage) return { report };
    this.#coverage.set(report, folder);
    return { report, coverage: folder };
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
    await Promise.all([file, reporterOf(file)].map((each) => rm(each, { force: true })));
    this.told(found);
    const folder = this.#coverage.get(file);
    if (folder !== undefined) void this.#cover(file, folder);
  }

  /**
   * The coverage of the run whose report this is: Vitest writes it after the report, in the folder,
   * which it makes anew, and Jest before (measured). Looked for, as a folder made anew isn't watched.
   */
  async #cover(report: string, folder: string): Promise<void> {
    this.#coverage.delete(report);
    let files: FileCoverage[] | undefined;
    for (let waited = 0; !files && !this.#closed && waited < LOOK_FOR; waited += LOOK_EVERY) {
      if (waited > 0) await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY));
      // Not there yet, or not whole.
      files = await readFile(join(folder, 'coverage-final.json'), 'utf8')
        .then(lineCoverageOf)
        .catch(() => undefined);
    }
    // None: a run whose coverage failed says so in the Terminal.
    if (!files || this.#closed) return;
    await rm(folder, { recursive: true, force: true });
    const read = await Promise.all(
      files.map(({ path, ...lines }) =>
        readFile(path, 'utf8').then(
          (text) => [{ path, ...lines, text }],
          // One made as it ran, or gone since.
          () => [],
        ),
      ),
    );
    this.covered({ report, files: read.flat() });
  }

  close(): void {
    this.#closed = true;
    this.#watcher?.close();
    this.#awaited.clear();
    if (this.#made !== undefined) rmSync(this.#made, { recursive: true, force: true });
  }
}
