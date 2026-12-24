// The Tests tool window: what the worktree's last test run found, as WebStorm's Run window shows it
// (from memory, a claim): its files, their groups and tests as a tree, each with whether it passed
// and how long it took, and beside it what the one selected failed with, its places links. It opens
// as a run ends, beside the Terminal the run is in, on the first that failed. A double click or Enter
// goes to a test; Next and Previous Occurrence go through those that failed. The toolbar runs it all
// again, with coverage if asked (test-coverage.ts), or those that failed alone, and hides what passed or was ignored.

import { onCleanup } from '@cerebro-ide/jsx';
import { effect, signal, untracked, type Signal } from '@cerebro-ide/reactive';
import { Splitter } from '@cerebro-ide/ui-layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { textNow } from './documents.js';
import { active } from './environments.js';
import type { OpenLine } from './find-window.js';
import { icon } from './icons.js';
import { terminalLink } from './links.js';
import { provideOccurrences, treeOccurrences } from './occurrences.js';
import {
  isOf,
  lastRuns,
  runningTests,
  type FileFound,
  type TestFound,
  type TestRun,
} from './test-results.js';
import { testsIn } from './test-runs.js';

type State = 'passed' | 'failed' | 'ignored';

/** A file, a group or a test. */
interface TestNode {
  key: string;
  title: string;
  state: State;
  /** In ms, of all under it. */
  duration: number;
  children: TestNode[];
  path: string;
  /** A file's folder in the worktree, where there are several. */
  folder?: string;
  /** A group's or a test's name after its groups'. */
  name?: string;
  failure?: string;
}

/** A node's state from those under it: failed if any did, and ignored if all were. */
const stateOf = (children: readonly TestNode[]): State =>
  (['failed', 'passed'] as const).find((state) => children.some((c) => c.state === state)) ??
  'ignored';

/** A group's children: its tests, and the groups in it where each is first met. */
function childrenOf(
  tests: readonly TestFound[],
  parent: Pick<TestNode, 'key' | 'path' | 'name'>,
  depth: number,
): TestNode[] {
  const nodes: TestNode[] = [];
  const groups = new Set<string>();
  tests.forEach((test, index) => {
    const title = test.groups[depth];
    if (title === undefined) {
      const { passed, duration = 0, failure } = test;
      nodes.push({
        key: `${parent.key}/${String(index)}`,
        title: test.title,
        state: passed === undefined ? 'ignored' : passed ? 'passed' : 'failed',
        duration,
        children: [],
        path: parent.path,
        name: test.name,
        ...(failure === undefined ? {} : { failure }),
      });
      return;
    }
    if (groups.has(title)) return;
    groups.add(title);
    const name = parent.name === undefined ? title : `${parent.name} ${title}`;
    const group = { key: `${parent.key}/${title}`, path: parent.path, name };
    const within = tests.filter((other) => other.groups[depth] === title);
    const children = childrenOf(within, group, depth + 1);
    nodes.push({ ...group, title, children, ...summed(children) });
  });
  return nodes;
}

const summed = (children: readonly TestNode[]) => ({
  state: stateOf(children),
  duration: children.reduce((sum, { duration }) => sum + duration, 0),
});

function fileNode({ path, tests, failure }: FileFound): TestNode {
  const file = { key: path, path };
  const children = childrenOf(tests, file, 0);
  return {
    ...file,
    title: path.slice(path.lastIndexOf('/') + 1),
    children,
    ...summed(children),
    ...(failure === undefined ? {} : { failure, state: 'failed' }),
  };
}

/** `38 ms`, or `1.2 s`. */
const took = (ms: number) =>
  ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`;

/** The run in a line, as WebStorm's: "Tests failed: 1, passed: 3 of 4 tests – 38 ms". */
function summary({ files }: TestRun): string {
  const tests = files.flatMap((file) => file.tests);
  const count = (passed: boolean | undefined) => tests.filter((t) => t.passed === passed).length;
  const counts = [
    ['failed', count(false)],
    ['passed', count(true)],
    ['ignored', count(undefined)],
  ] as const;
  const said = counts.filter(([, n]) => n > 0).map(([state, n]) => `${state}: ${String(n)}`);
  const broken = files.filter(({ failure }) => failure !== undefined).length;
  const time = tests.reduce((sum, { duration = 0 }) => sum + duration, 0);
  return [
    ...(said.length > 0
      ? [`Tests ${said.join(', ')} of ${String(tests.length)} tests – ${took(time)}`]
      : []),
    ...(broken > 0 ? [`${String(broken)} ${broken === 1 ? 'file' : 'files'} couldn’t run`] : []),
  ].join('; ');
}

/** What shows, kept between runs of the app; both to start with. */
const SHOWN = [
  ['passed', 'Show Passed'],
  ['ignored', 'Show Ignored'],
] as const;
const keyOf = (state: State) => `cerebro.tests.${state}`;
const shows = Object.fromEntries(
  SHOWN.map(([state]) => [state, signal(localStorage.getItem(keyOf(state)) !== 'hidden')]),
) as Record<(typeof SHOWN)[number][0], Signal<boolean>>;

const isShown = ({ state, children }: TestNode): boolean =>
  state === 'failed' || (children.length > 0 ? children.some(isShown) : shows[state].get());

/** The tree shown, which the toolbar acts on. */
const shownTree = signal<TreeModel<TestNode> | undefined>(undefined);

const runShown = () => {
  const env = active();
  return env && lastRuns.get(env.id);
};
const running = () => {
  const env = active();
  return env && runningTests.get(env.id);
};
/** The files with tests that failed, and their names; none of one that couldn't run, but the file. */
const failedTests = ({ files }: TestRun) =>
  files
    .map(({ path, tests, failure }) => ({
      path,
      failure,
      names: tests.filter(({ passed }) => passed === false).map(({ name }) => name),
    }))
    .filter(({ names, failure }) => failure !== undefined || names.length > 0)
    .map(({ path, names }) => ({ path, names }));

const TOOLBAR = [
  ['tests.stop', 'stop'],
  ['tests.rerun', 'rerun'],
  ['tests.rerunFailed', 'rerunFailed'],
  ['tests.rerunCovered', 'rerunCovered'],
  ['tests.show.passed', 'passed'],
  ['tests.show.ignored', 'ignored'],
  ['tests.expandAll', 'expandAll'],
  ['tests.collapseAll', 'collapseAll'],
] as const;

export function setupTestsWindow({
  commands,
  keymap,
}: Pick<MenuServices, 'commands' | 'keymap'>): void {
  commands.register({
    id: 'tests.stop',
    label: 'Stop Tests',
    enabled: () => running() !== undefined,
    run: () => {
      running()?.stop();
    },
  });
  keymap?.bindDefault('Ctrl+F2', 'tests.stop');
  commands.register({
    id: 'tests.rerun',
    label: 'Rerun Tests',
    enabled: () => runShown() !== undefined,
    run: () => runShown()?.again(),
  });
  commands.register({
    id: 'tests.rerunCovered',
    label: 'Rerun Tests with Coverage',
    enabled: () => runShown() !== undefined,
    run: () => runShown()?.again(true),
  });
  commands.register({
    id: 'tests.rerunFailed',
    label: 'Rerun Failed Tests',
    enabled: () => {
      const run = runShown();
      return run !== undefined && failedTests(run).length > 0;
    },
    run: () => {
      const run = runShown() as TestRun;
      return run.only(failedTests(run));
    },
  });
  for (const [state, label] of SHOWN) {
    commands.register({
      id: `tests.show.${state}`,
      label,
      enabled: () => shownTree.get() !== undefined,
      checked: () => shows[state].get(),
      run: () => {
        const now = !shows[state].peek();
        shows[state].set(now);
        localStorage.setItem(keyOf(state), now ? 'shown' : 'hidden');
      },
    });
  }
  commands.register({
    id: 'tests.expandAll',
    label: 'Expand All',
    enabled: () => shownTree.get() !== undefined,
    run: () => shownTree.peek()?.expandAll(),
  });
  commands.register({
    id: 'tests.collapseAll',
    label: 'Collapse All',
    enabled: () => shownTree.get() !== undefined,
    run: () => {
      shownTree.peek()?.collapseAll();
    },
  });
}

/** The active worktree's last run; `open` opens a place in a file. */
export function TestsView(props: { services: MenuServices; open: OpenLine }) {
  return (
    <div class="playground-occurrences">
      {() => {
        const run = runShown();
        // Before its first ends, with the toolbar to stop it.
        if (!run) {
          return running() ? (
            <Toolbar services={props.services} summary="" />
          ) : (
            <p class="playground-project__empty">No tests were run</p>
          );
        }
        // Made without tracking: the tree's model reads and writes its own state as it's made.
        return untracked(() => <Run run={run} services={props.services} open={props.open} />);
      }}
    </div>
  );
}

/** The window's toolbar, and what's under way, or else what was found. */
function Toolbar(props: { services: MenuServices; summary: string }) {
  return (
    <div class="playground-changes__toolbar" role="toolbar" aria-label="Tests">
      {TOOLBAR.map(([command, name]) => (
        <ToolbarButton commands={props.services.commands} command={command} icon={icon(name)} />
      ))}
      <span class="playground-tests__summary">
        {() => {
          const now = running();
          return now ? `Running ${now.title}…` : props.summary;
        }}
      </span>
    </div>
  );
}

function Run(props: { run: TestRun; services: MenuServices; open: OpenLine }) {
  const { run, services, open } = props;
  const files = run.files.map((file) => {
    const inWorktree = file.path.startsWith(`${run.worktree}/`);
    const folder = file.path.slice(run.worktree.length + 1).replace(/\/?[^/]*$/, '');
    return { ...fileNode(file), ...(inWorktree && run.files.length > 1 ? { folder } : {}) };
  });
  const model = new TreeModel<TestNode>({
    children: (node) =>
      (node?.children ?? files).filter((child) => untracked(() => isShown(child))),
    key: ({ key }) => key,
    isLeaf: ({ children }) => children.length === 0,
  });
  /** Every node that failed, a parent before its children. */
  const failing = (nodes: readonly TestNode[]): TestNode[] =>
    nodes
      .filter(({ state }) => state === 'failed')
      .flatMap((node) => [node, ...failing(node.children)]);
  const failed = failing(files);
  // Open where something failed, on the first that did; else the files alone.
  for (const node of failed.length > 0 ? failed : files) model.expand(node);
  model.select((failed.find(({ children }) => children.length === 0) ?? files[0])?.key);
  shownTree.set(model);
  let first = true;
  const filtering = effect(() => {
    for (const [state] of SHOWN) shows[state].get();
    if (!first) void untracked(() => model.refresh());
    first = false;
    return undefined;
  });
  const goTo = async ({ path, name }: TestNode, focus = true) => {
    const text = await textNow(path);
    const named =
      name !== undefined && typeof text === 'string'
        ? testsIn(path, text).find((test) => isOf({ ...test, group: false }, name))
        : undefined;
    open({ path, line: named?.from ?? 0, column: 0 }, focus);
  };
  onCleanup(
    provideOccurrences(
      'tests',
      treeOccurrences(
        model,
        ({ state, children }) => state === 'failed' && children.length === 0,
        (node) => void goTo(node),
      ),
    ),
  );
  onCleanup(() => {
    filtering.dispose();
    // A tree goes before the next one's made.
    shownTree.set(undefined);
  });
  const all = new Map<string, TestNode>();
  const add = (node: TestNode) => {
    all.set(node.key, node);
    node.children.forEach(add);
  };
  files.forEach(add);
  const output = (
    <div class="playground-tests__output" tabIndex={0} role="region" aria-label="Failures">
      {() => {
        const node = all.get(model.selected ?? '');
        const failures = node ? failing([node]).filter((each) => each.failure !== undefined) : [];
        if (failures.length === 0) return <p class="playground-project__empty">No failures</p>;
        return failures.flatMap(({ title, path, failure }) => [
          <div class="playground-tests__failed">{title}</div>,
          <pre class="playground-tests__failure">{linked(failure as string, path, open)}</pre>,
        ]);
      }}
    </div>
  ) as HTMLElement;
  output.style.flexBasis = '50%';
  return [
    <Toolbar services={services} summary={summary(run)} />,
    <div class="playground-occurrences__body">
      <div class="playground-occurrences__tree">
        <TreeView
          model={model}
          label="Tests"
          openParents={({ name }) => name !== undefined}
          row={({ state, title, folder, duration }) => [
            <span class={`playground-tests__state playground-tests__state--${state}`} title={state}>
              {icon(state)}
            </span>,
            <span class="playground-occurrences__name">{title}</span>,
            folder ? <span class="playground-tests__folder">{folder}</span> : null,
            state === 'ignored' ? null : (
              <span class="playground-occurrences__count">{took(duration)}</span>
            ),
          ]}
          onOpen={(node) => void goTo(node)}
        />
      </div>
      <Splitter
        line="vertical"
        start={() => output.offsetWidth}
        onDrag={(width, delta) => {
          output.style.flexBasis = `${String(Math.max(0, width - delta))}px`;
        }}
      />
      {output}
    </div>,
  ];
}

/** A file's name and a place in it, as a trace has them. */
const PLACE = /((?:file:\/\/)?[^\s()'"]+\.\w+:\d+(?::\d+)?)/;

/** A failure's text, each place in a file a link to it. */
function linked(failure: string, path: string, open: OpenLine): (string | Node)[] {
  const folder = path.slice(0, path.lastIndexOf('/'));
  return failure.split(PLACE).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <button
        type="button"
        class="playground-link"
        on:click={() => {
          void terminalLink(folder, part, (at) => {
            open(at);
          }).then((go) => go?.());
        }}
      >
        {part}
      </button>
    ),
  );
}
