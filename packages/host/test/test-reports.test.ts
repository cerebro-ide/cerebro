import { existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { testReportOf, TestReports, type TestReport } from '../src/index.js';

const tests = (...assertionResults: object[]) =>
  JSON.stringify({ testResults: [{ name: '/r/a.test.ts', message: '', assertionResults }] });

describe('a test run’s report', () => {
  it('says of each test whether it passed, how long it took, and what it failed with', () => {
    const in_ = (...ancestorTitles: string[]) => ({ ancestorTitles });
    const trace = `\u001b[31mno\u001b[39m
    at /r/a.test.ts:2:133
    at file:///r/node_modules/vitest/dist/run.js:1632:35
    at new Promise (<anonymous>)
    at processTicksAndRejections (node:internal/process/task_queues:104:5)`;
    const text = tests(
      { ...in_('g'), title: 'adds', fullName: 'g adds', status: 'passed', failureMessages: [] },
      {
        ...in_('g'),
        title: 'fails',
        fullName: 'g fails',
        status: 'failed',
        duration: 5.9,
        failureMessages: [trace, 'and no'],
      },
      { ...in_(), title: 'bare', fullName: 'bare', status: 'failed', failureMessages: null },
      // Vitest's word, and Jest's.
      { ...in_(), title: 'left', fullName: 'left', status: 'skipped' },
      { ...in_(), title: 'out', fullName: 'out', status: 'pending', duration: null },
    );
    expect(testReportOf('/t/1.json', text)).toEqual({
      report: '/t/1.json',
      files: [
        {
          path: '/r/a.test.ts',
          tests: [
            { name: 'g adds', groups: ['g'], title: 'adds', passed: true },
            {
              name: 'g fails',
              groups: ['g'],
              title: 'fails',
              passed: false,
              duration: 5.9,
              failure: 'no\n    at /r/a.test.ts:2:133\n\nand no',
            },
            { name: 'bare', groups: [], title: 'bare', passed: false },
            { name: 'left', groups: [], title: 'left' },
            { name: 'out', groups: [], title: 'out' },
          ],
        },
      ],
    });
    expect(testReportOf('/t/1.json', '{}').files).toEqual([]);
  });

  it('says why a file’s tests couldn’t run', () => {
    const broken = { name: '/r/b.test.ts', message: 'Cannot find module', assertionResults: [] };
    expect(testReportOf('/t/1.json', JSON.stringify({ testResults: [broken] })).files).toEqual([
      { path: '/r/b.test.ts', tests: [], failure: 'Cannot find module' },
    ]);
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
    const text = tests({ ancestorTitles: [], title: 'a', fullName: 'a', status: 'passed' });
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
