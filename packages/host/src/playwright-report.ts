// What a Playwright run found. Its own JSON reporter takes a file for its report only by its
// environment, which each shell sets its own way, so it's given a reporter instead: a file beside the
// report, which any program can read (one in the app's archive isn't there for others). It writes
// what Playwright tells it, as plain as it can, and the rest is done here (its reporter's API
// measured with Playwright 1.66.1).

import type { TestReport, TestResult } from './test-reports.js';

/** The reporter: `1.cjs` writes `1.json`. */
export const PLAYWRIGHT_REPORTER = `'use strict';
// Cerebro's: what the tests found, for its Tests tool window.
module.exports = class {
  errors = [];
  onBegin(config, suite) {
    this.suite = suite;
  }
  onError({ message, stack, value, location }) {
    this.errors.push({ text: stack ?? message ?? value, file: location?.file });
  }
  onEnd() {
    const tests = (this.suite?.allTests() ?? []).map((test) => ({
      file: test.location.file,
      path: test.titlePath(),
      outcome: test.outcome(),
      results: test.results.map(({ duration, errors }) => ({
        duration,
        errors: errors.map(({ message, stack, value }) => stack ?? message ?? value),
      })),
    }));
    const report = __filename.replace(/cjs$/, 'json');
    require('node:fs').writeFileSync(report, JSON.stringify({ tests, errors: this.errors }));
  }
};
`;

/** What the reporter writes. */
export interface PlaywrightWritten {
  tests: {
    file: string;
    /** An empty one, its project's name, its file's, its groups' and its own. */
    path: string[];
    outcome: 'skipped' | 'expected' | 'unexpected' | 'flaky';
    /** Each time it was tried. */
    results: { duration: number; errors: string[] }[];
  }[];
  errors: { text: string; file?: string }[];
}

/** The tests of each file; one that couldn't be loaded says why. */
export function playwrightFiles(
  { tests, errors }: PlaywrightWritten,
  failureOf: (text: string) => string,
): TestReport['files'] {
  const files = new Map<string, TestReport['files'][number]>();
  // A test is run in each project: named only where there are several.
  const several = new Set(tests.map(({ path }) => path[1])).size > 1;
  for (const { file, path, outcome, results } of tests) {
    const [, project = '', , ...names] = path;
    const title = names.at(-1) as string;
    const result: TestResult = {
      name: names.join(' '),
      groups: names.slice(0, -1),
      title: several ? `${title} [${project}]` : title,
    };
    if (outcome !== 'skipped') {
      // One that's to fail (`test.fail`) and did is as expected; flaky, it passed when tried again.
      result.passed = outcome !== 'unexpected';
      result.duration = results.reduce((sum, { duration }) => sum + duration, 0);
      const failure = failureOf((results.at(-1)?.errors ?? []).join('\n\n'));
      if (!result.passed && failure) result.failure = failure;
    }
    const found = files.get(file) ?? { path: file, tests: [] };
    found.tests.push(result);
    files.set(file, found);
  }
  for (const { text, file } of errors) {
    // One of no file (none found, a server not up) is in the Terminal.
    if (file !== undefined && !files.has(file)) {
      files.set(file, { path: file, tests: [], failure: failureOf(text) });
    }
  }
  return [...files.values()];
}
