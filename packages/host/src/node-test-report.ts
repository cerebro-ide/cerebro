// What a run of Node's own test runner found. It takes reporters alone, so it's given one, as
// Playwright is (playwright-report.ts): what each event says is written as plain as it can be, and
// the rest is done here (its events measured with Node 24.22.1).

import { SO_FAR } from './report-so-far.js';
import type { TestReport, TestResult } from './test-reports.js';

/** The reporter: `1.cjs` writes `1.json`, `1.part.json` as it goes, and with coverage `1/coverage-final.json`. */
export const NODE_REPORTER = `${SO_FAR}// Cerebro's: what the tests found, for its Tests tool window.
const { mkdirSync } = require('node:fs');
const { inspect } = require('node:util');
module.exports = async function* (source) {
  const events = [];
  const printed = {};
  let covered;
  for await (const { type, data } of source) {
    const file = data.entryFile ?? data.file;
    if (type === 'test:stderr') printed[file] = (printed[file] ?? '') + data.message;
    if (type === 'test:coverage') {
      covered = data.summary.files.map(({ path, lines, branches }) => ({ path, lines, branches }));
    }
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const { name, nesting, skip, todo, details } = data;
    const { cause, message, failureType } = details.error ?? {};
    events.push({
      file,
      name,
      nesting,
      suite: details.type === 'suite',
      state: skip !== undefined || todo !== undefined ? 'ignored' : type.slice(5),
      duration: details.duration_ms,
      within: failureType === 'subtestsFailed',
      error: details.error && (typeof cause === 'string' ? cause : (cause?.stack ?? inspect(cause ?? message))),
    });
    soon(() => ({ events, printed }));
  }
  over();
  const base = __filename.replace(/\\.cjs$/, '');
  writeFileSync(base + '.json', JSON.stringify({ events, printed }));
  if (covered) {
    mkdirSync(base, { recursive: true });
    writeFileSync(base + '/coverage-final.json', JSON.stringify({ node: covered }));
  }
};
`;

/** What the reporter writes. */
export interface NodeWritten {
  /** The tests and groups as each ended, those in one before it. */
  events: {
    file: string;
    name: string;
    /** How many it's in. */
    nesting: number;
    suite: boolean;
    state: 'pass' | 'fail' | 'ignored';
    duration: number;
    /** Whether it failed only as one in it did. */
    within: boolean;
    error?: string;
  }[];
  /** What each file printed as its errors. */
  printed: Record<string, string>;
}

/** The tests of each file; one that couldn't be loaded says why. */
export function nodeFiles(
  { events, printed }: NodeWritten,
  failureOf: (text: string) => string,
): TestReport['files'] {
  const files = new Map<string, TestReport['files'][number]>();
  /** By how deep each is, those ended whose group hasn't yet. */
  const ended: TestResult[][] = [];
  for (const { file, name, nesting, suite, state, duration, within, error } of events) {
    const found = files.get(file) ?? { path: file, tests: [] };
    files.set(file, found);
    // A file with no test in it, or that couldn't be loaded, is told of as a test, by its path.
    if (nesting === 0 && ['/', '\\'].some((slash) => file.endsWith(slash + name))) {
      if (state === 'fail') {
        // Without the line of Node's own that threw it.
        const said = (printed[file] ?? '').replace(/^[\s\S]*?^(?=\w*Error\b)/m, '');
        found.failure = failureOf(said) || String(error);
      }
      continue;
    }
    const inside = ended[nesting + 1] ?? [];
    for (const test of inside) test.groups.unshift(name);
    const own: TestResult = { name, groups: [], title: name };
    if (state !== 'ignored') {
      own.passed = state === 'pass';
      own.duration = duration;
      const failure = failureOf(error ?? '');
      if (failure) own.failure = failure;
    }
    // A group that failed by itself, as in what it runs before its tests, says so.
    const told = !suite || (state === 'fail' && !within);
    ended.length = nesting + 1;
    ended[nesting] = [...(ended[nesting] ?? []), ...(told ? [own] : []), ...inside];
    if (nesting === 0) {
      for (const test of ended[0] as TestResult[]) {
        found.tests.push({ ...test, name: [...test.groups, test.title].join(' ') });
      }
      ended.length = 0;
    }
  }
  return [...files.values()];
}
