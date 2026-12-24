import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { testReportOf, TestReports, type TestReport } from '../src/index.js';

const tests = (...assertionResults: object[]) =>
  JSON.stringify({ testResults: [{ name: '/r/a.test.ts', assertionResults }] });

describe('a test run’s report', () => {
  it('says of each test whether it passed, and what it failed with, in a line', () => {
    const text = tests(
      { fullName: 'g adds', status: 'passed', failureMessages: [] },
      { fullName: 'g fails', status: 'failed', failureMessages: ['\u001b[31mno\u001b[39m\n at x'] },
      { fullName: 'bare', status: 'failed', failureMessages: null },
      // Vitest's word, and Jest's.
      { fullName: 'left', status: 'skipped' },
      { fullName: 'out', status: 'pending' },
    );
    expect(testReportOf('/t/1.json', text)).toEqual({
      report: '/t/1.json',
      files: [
        {
          path: '/r/a.test.ts',
          tests: [
            { name: 'g adds', passed: true },
            { name: 'g fails', passed: false, message: 'no' },
            { name: 'bare', passed: false },
            { name: 'left' },
            { name: 'out' },
          ],
        },
      ],
    });
    expect(testReportOf('/t/1.json', '{}').files).toEqual([]);
  });
});

describe('reports awaited', () => {
  const told: TestReport[] = [];
  const reports = new TestReports((report) => told.push(report));
  afterEach(() => {
    told.length = 0;
  });

  it('are told of once each is written whole, and removed; and none once closed', async () => {
    const first = await reports.next();
    const second = await reports.next();
    expect(second).not.toBe(first);
    const text = tests({ fullName: 'a', status: 'passed' });
    // Half of it, as a look between two writes finds it.
    writeFileSync(second, text.slice(0, 20));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(told).toEqual([]);
    writeFileSync(second, text);
    await expect.poll(() => told.map(({ report }) => report)).toEqual([second]);
    await expect.poll(() => existsSync(second)).toBe(false);
    writeFileSync(first, text);
    await expect.poll(() => told).toHaveLength(2);
    // Its folder goes with it.
    reports.close();
    expect(existsSync(dirname(first))).toBe(false);
  });

  it('close with none asked for', () => {
    const none = new TestReports(() => undefined);
    expect(() => {
      none.close();
    }).not.toThrow();
  });
});
