import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { setupOccurrences } from '../src/occurrences.js';
import {
  lastRuns,
  testsBegun,
  testsStopped,
  awaitReport,
  setupTestResults,
  type FileFound,
  type TestFound,
} from '../src/test-results.js';
import { setupTestsWindow, TestsView } from '../src/tests-window.js';
import { FakeHost, project } from './fakes.js';
import '../src/playground.css';

const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
const { commands } = services;
const opened: unknown[] = [];
const again = vi.fn(() => Promise.resolve());
const only = vi.fn(() => Promise.resolve());

const TEXT = `describe('g', () => {
  it('adds', () => {});
  it('fails', () => {});
  it('later', () => {});
});
`;
const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => {
    if (path !== '/r/a.test.ts') throw new Error('ENOENT');
    return { text: TEXT };
  },
  'fs.kind': () => 'file',
});

const test = (groups: string[], title: string, more: Partial<TestFound> = {}): TestFound => ({
  name: [...groups, title].join(' '),
  groups,
  title,
  ...more,
});
const passed = { passed: true, duration: 2.4 };
const TESTS = [
  test(['g'], 'adds', passed),
  test(['g', 'deep'], 'one', passed),
  test(['g'], 'fails', {
    passed: false,
    duration: 1500,
    failure: 'expected 1\n    at g (/r/a.test.ts:3:9)',
  }),
  test(['g'], 'later'),
  test([], 'top', passed),
];
let runs = 0;
const ran = (...files: FileFound[]) => {
  const report = `/t/${String(++runs)}.json`;
  lastRuns.set('/r', { worktree: '/r', report, targets: [], again, only, files });
};

let dispose: (() => void) | undefined;
function mount(): void {
  const handle = render(
    () => (
      <div class="cerebro-tool-window" data-id="tests">
        <TestsView services={services} open={(at, focus) => opened.push([at, focus])} />
      </div>
    ),
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
}

const rows = () =>
  [...document.querySelectorAll('.cerebro-tree-row')].map((row) => {
    const state = row.querySelector('.playground-tests__state')?.getAttribute('title') ?? '';
    return `${state}: ${row.textContent}`;
  });
const text = (selector: string) => document.querySelector(selector)?.textContent;
const row = (key: string) => document.querySelector(`[data-key="${key}"]`) as HTMLElement;

/** Tells of what a run found, as its host does. */
let told: (report: string, soFar: boolean, ...files: FileFound[]) => void;
const ended = vi.fn();

beforeAll(() => {
  setupTestsWindow(services);
  setupTestResults((listener) => {
    told = (report, soFar, ...files) => {
      listener('tests.reported', { report, ...(soFar ? { soFar } : {}), files });
    };
  }, ended);
  setupOccurrences(services);
  useProjects([project('/r', host)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  opened.length = 0;
});

describe('the Tests tool window', () => {
  it('says there’s none before a run', () => {
    mount();
    expect(text('.playground-project__empty')).toBe('No tests were run');
    for (const id of [
      'rerun',
      'rerunCovered',
      'rerunFailed',
      'show.passed',
      'expandAll',
      'collapseAll',
    ]) {
      expect(commands.isEnabled(`tests.${id}`)).toBe(false);
    }
  });

  it('says what’s under way, which can be stopped, before the first ends and over the last', async () => {
    const stop = vi.fn();
    const begin = () => {
      const report = '/t/now.json';
      void awaitReport(report, { worktree: '/r', targets: [], again, only });
      testsBegun('/r', { report, title: 'a.test.ts', stop });
    };
    mount();
    expect(commands.isEnabled('tests.stop')).toBe(false);
    begin();
    const said = () => text('.playground-tests__summary');
    await expect.poll(said).toBe('Running a.test.ts…');
    await userEvent.click(document.querySelector('[aria-label^="Stop Tests"]') as Element);
    expect(stop).toHaveBeenCalledOnce();
    testsStopped('/t/now.json');
    await expect.poll(() => text('.playground-project__empty')).toBe('No tests were run');
    ran({ path: '/r/a.test.ts', tests: [test([], 'top', passed)] });
    const found = 'Tests passed: 1 of 1 tests – 2 ms';
    await expect.poll(said).toBe(found);
    begin();
    // Over what the last found, till it finds something itself.
    await expect.poll(said).toBe(`Running a.test.ts… ${found}`);
    expect(rows()).toHaveLength(2);
    testsStopped('/t/now.json');
    await expect.poll(said).toBe(found);
    lastRuns.clear();
  });

  it('fills in as the run goes, leaving what’s been closed or selected since', async () => {
    const report = '/t/going.json';
    const stop = vi.fn();
    void awaitReport(report, { worktree: '/r', targets: [], again, only });
    testsBegun('/r', { report, title: '2 test files', stop });
    mount();
    const waiting = { waiting: true } as const;
    const no = { passed: false, duration: 5, failure: 'no' };
    const a = (...tests: TestFound[]) => ({ path: '/r/a.test.ts', tests });
    const b = (...tests: TestFound[]) => ({ path: '/r/b.test.ts', tests });
    told(report, true, a(test(['g'], 'one', waiting), test(['g'], 'two', waiting)));
    // The only file: open.
    await expect.poll(rows).toEqual(['waiting: a.test.ts', 'waiting: g']);
    const said = () => text('.playground-tests__summary');
    expect(said()).toBe('Running 2 test files…');
    const tree = document.querySelector('.cerebro-tree-row')?.parentElement;
    told(
      report,
      true,
      a(test(['g'], 'one', passed), test(['g'], 'two', waiting)),
      b(test([], 'three', waiting), test([], 'four', no)),
    );
    await expect
      .poll(rows)
      .toEqual([
        'waiting: a.test.ts',
        'waiting: g',
        'failed: b.test.ts5 ms',
        'waiting: three',
        'failed: four5 ms',
      ]);
    expect(said()).toBe('Running 2 test files… Tests failed: 1, passed: 1 of 4 tests – 7 ms');
    const selected = () => text('.cerebro-tree-row[aria-selected="true"]');
    await expect.poll(selected).toBe('four5 ms');
    // One that fails before it leaves the failure being read.
    const two = test(['g'], 'two', { ...no, failure: 'nor this' });
    told(
      report,
      true,
      a(test(['g'], 'one', passed), two),
      b(test([], 'three', waiting), test([], 'four', no)),
    );
    await expect.poll(rows).toHaveLength(7);
    expect(selected()).toBe('four5 ms');
    expect(text('.playground-tests__failure')).toBe('no');
    // Selected and closed by hand: left so.
    await userEvent.click(row('/r/a.test.ts/g/0'));
    commands.execute('tests.show.passed');
    commands.execute('tests.show.passed');
    await userEvent.dblClick(row('/r/b.test.ts'));
    await userEvent.click(row('/r/a.test.ts/g/0'));
    await userEvent.keyboard('{ArrowUp}{ArrowLeft}');
    await expect.poll(() => rows().includes('passed: one2 ms')).toBe(false);
    // Stopped, one that was still to run wasn't.
    expect(ended).not.toHaveBeenCalled();
    testsStopped(report);
    await expect.poll(said).toBe('Tests failed: 2, passed: 1, ignored: 1 of 4 tests – 12 ms');
    // What it still says is of the run shown; and its end is told of.
    told(report, true, a(test(['g'], 'one', passed), two));
    await expect.poll(said).toBe('Tests failed: 1, passed: 1 of 2 tests – 7 ms');
    told(report, false, a(test(['g'], 'one', passed), two), b(test([], 'four', no)));
    await expect.poll(said).toBe('Tests failed: 2, passed: 1 of 3 tests – 12 ms');
    expect(ended).toHaveBeenCalledExactlyOnceWith('/r');
    expect(rows()).not.toContain('passed: one2 ms');
    expect(document.querySelector('.cerebro-tree-row')?.parentElement).toBe(tree);
    // Of two at once, the one begun last.
    for (const each of ['/t/x.json', '/t/y.json']) {
      void awaitReport(each, { worktree: '/r', targets: [], again, only });
      testsBegun('/r', { report: each, title: each, stop });
    }
    told('/t/x.json', true, a(test([], 'x', passed)));
    expect(lastRuns.get('/r')?.report).toBe(report);
    // Its first finds show in place of the last run's, whose tree goes.
    // Of several files, closed till one fails.
    told('/t/y.json', true, a(test([], 'y', waiting)), b(test([], 'z', waiting)));
    await expect.poll(rows).toEqual(['waiting: a.test.ts', 'waiting: b.test.ts']);
    told('/t/y.json', true, a(test([], 'y', waiting)));
    await expect.poll(rows).toEqual(['waiting: a.test.ts', 'waiting: y']);
    testsStopped('/t/y.json');
    await expect.poll(rows).toEqual(['ignored: a.test.ts', 'ignored: y']);
    lastRuns.clear();
  });

  it('shows a run’s tests in their groups, open at the first that failed, with what it says', async () => {
    ran({ path: '/r/a.test.ts', tests: TESTS });
    mount();
    expect(text('.playground-tests__summary')).toBe(
      'Tests failed: 1, passed: 3, ignored: 1 of 5 tests – 1.5 s',
    );
    await expect
      .poll(rows)
      .toEqual([
        'failed: a.test.ts1.5 s',
        'failed: g1.5 s',
        'passed: adds2 ms',
        'passed: deep2 ms',
        'failed: fails1.5 s',
        'ignored: later',
        'passed: top2 ms',
      ]);
    const selected = () => text('.cerebro-tree-row[aria-selected="true"]');
    expect(selected()).toBe('fails1.5 s');
    expect(text('.playground-tests__failure')).toBe('expected 1\n    at g (/r/a.test.ts:3:9)');
    // Its place is a link.
    await userEvent.click(document.querySelector('.playground-tests__failure button') as Element);
    await expect
      .poll(() => opened)
      .toEqual([[{ path: '/r/a.test.ts', line: 2, column: 8 }, undefined]]);
    // Of a group or a file, what's under it; of one that passed, none.
    await userEvent.click(row('/r/a.test.ts'));
    expect(text('.playground-tests__failed')).toBe('fails');
    await userEvent.click(row('/r/a.test.ts/g/0'));
    expect(text('.playground-tests__output')).toBe('No failures');
  });

  it('goes to a test or a group, and by Next Occurrence to the next that failed', async () => {
    ran({ path: '/r/a.test.ts', tests: TESTS }, { path: '/r/gone.test.ts', tests: TESTS });
    mount();
    await expect.poll(rows).toHaveLength(14);
    await userEvent.dblClick(row('/r/a.test.ts/g/0'));
    await expect.poll(() => opened).toEqual([[{ path: '/r/a.test.ts', line: 1, column: 0 }, true]]);
    await userEvent.dblClick(row('/r/a.test.ts/g'));
    await expect
      .poll(() => opened.at(-1))
      .toEqual([{ path: '/r/a.test.ts', line: 0, column: 0 }, true]);
    // One written another way since, and one whose file can't be read: the file.
    await userEvent.dblClick(row('/r/a.test.ts/4'));
    await expect.poll(() => opened).toHaveLength(3);
    commands.execute('navigate.nextOccurrence');
    await expect
      .poll(() => opened.at(-1))
      .toEqual([{ path: '/r/gone.test.ts', line: 0, column: 0 }, true]);
  });

  it('runs it again, or what failed alone, and hides what passed or was ignored', async () => {
    ran({ path: '/r/a.test.ts', tests: TESTS });
    mount();
    commands.execute('tests.rerun');
    expect(again).toHaveBeenCalledTimes(1);
    commands.execute('tests.rerunCovered');
    expect(again).toHaveBeenLastCalledWith(true);
    commands.execute('tests.rerunFailed');
    expect(only).toHaveBeenCalledWith([{ path: '/r/a.test.ts', names: ['g fails'] }]);
    commands.execute('tests.show.passed');
    commands.execute('tests.show.ignored');
    expect(commands.get('tests.show.passed')?.checked?.(undefined)).toBe(false);
    await expect
      .poll(rows)
      .toEqual(['failed: a.test.ts1.5 s', 'failed: g1.5 s', 'failed: fails1.5 s']);
    expect(localStorage.getItem('cerebro.tests.passed')).toBe('hidden');
    commands.execute('tests.show.passed');
    commands.execute('tests.show.ignored');
    commands.execute('tests.collapseAll');
    await expect.poll(rows).toEqual(['failed: a.test.ts1.5 s']);
    commands.execute('tests.expandAll');
    await expect.poll(rows).toHaveLength(8);
  });

  it('says why files couldn’t run, and opens a run that passed at its files', async () => {
    ran({ path: '/r/a.test.ts', tests: [], failure: 'Cannot find module' });
    mount();
    expect(text('.playground-tests__summary')).toBe('1 file couldn’t run');
    await expect.poll(rows).toEqual(['failed: a.test.ts0 ms']);
    expect(text('.playground-tests__failure')).toBe('Cannot find module');
    await userEvent.dblClick(row('/r/a.test.ts'));
    await expect.poll(() => opened).toHaveLength(1);
    // Rerun with what failed: the file, whole.
    commands.execute('tests.rerunFailed');
    expect(only).toHaveBeenLastCalledWith([{ path: '/r/a.test.ts', names: [] }]);
    ran(
      { path: '/r/a.test.ts', tests: [test(['g'], 'adds', passed)] },
      { path: '/r/lib/b.test.ts', tests: [], failure: 'No' },
      { path: '/elsewhere/c.test.ts', tests: [], failure: 'No' },
    );
    // Several are told apart by their folders.
    await expect
      .poll(rows)
      .toEqual(['passed: a.test.ts2 ms', 'failed: b.test.tslib0 ms', 'failed: c.test.ts0 ms']);
    expect(text('.playground-tests__summary')).toBe(
      'Tests passed: 1 of 1 tests – 2 ms; 2 files couldn’t run',
    );
    ran({ path: '/r/a.test.ts', tests: [test(['g'], 'adds', passed)] });
    await expect.poll(rows).toEqual(['passed: a.test.ts2 ms', 'passed: g2 ms']);
    expect(commands.isEnabled('tests.rerunFailed')).toBe(false);
    ran();
    await expect.poll(rows).toEqual([]);
  });

  it('gives what failed the width it’s dragged to', async () => {
    ran({ path: '/r/a.test.ts', tests: TESTS });
    mount();
    const output = document.querySelector('.playground-tests__output') as HTMLElement;
    const before = output.offsetWidth;
    const splitter = document.querySelector('.cerebro-splitter') as Element;
    const { left, top } = splitter.getBoundingClientRect();
    const at = (type: string, x: number) =>
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        pointerId: 1,
        clientX: x,
        clientY: top + 5,
      });
    splitter.dispatchEvent(at('pointerdown', left));
    splitter.dispatchEvent(at('pointermove', left + 40));
    splitter.dispatchEvent(at('pointerup', left + 40));
    await expect.poll(() => output.offsetWidth).toBeLessThan(before);
  });
});
