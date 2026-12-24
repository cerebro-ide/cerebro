// What a test run found, for the gutter: Vitest and Jest write a report beside what they print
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
  passed?: boolean;
  /** The first line of what it failed with. */
  message?: string;
}

/** A run's report, by the file it was asked to write: the tests of each file. */
export interface TestReport {
  report: string;
  files: { path: string; tests: TestResult[] }[];
}

interface Written {
  testResults?: {
    name: string;
    assertionResults: { fullName: string; status: string; failureMessages?: string[] | null }[];
  }[];
}

/** What a report's text says; throws for one not written whole. */
export function testReportOf(report: string, text: string): TestReport {
  const { testResults = [] } = JSON.parse(text) as Written;
  return {
    report,
    files: testResults.map(({ name, assertionResults }) => ({
      path: name,
      tests: assertionResults.map(({ fullName, status, failureMessages }) => {
        if (status !== 'passed' && status !== 'failed') return { name: fullName };
        const first = stripVTControlCharacters(failureMessages?.[0] ?? '').split('\n')[0] as string;
        return {
          name: fullName,
          passed: status === 'passed',
          ...(first ? { message: first } : {}),
        };
      }),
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
