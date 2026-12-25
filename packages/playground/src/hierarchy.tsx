// Call Hierarchy, as IntelliJ's `CallHierarchy` (Ctrl+Alt+H; `CallHierarchyBrowserBase` and
// `CallHierarchyNodeDescriptor`, read from its source): the Hierarchy tool window shows "Callers of
// {name}", a tree of the function or method at the caret, what calls it, what calls those, and so
// on, each loaded as it's expanded, from the file's language server; or, with Callee Methods
// Hierarchy, "Callees of {name}", what it calls. A node that's called more than once says how many
// times: " (2 usages)". A double click or Enter on one opens where the call is: a caller's, in its
// own file; a callee's, in the file of the one it's under; the one asked about, its name; and
// highlights each call there, until Escape. It shows
// the active worktree's last one, starting with its callers; a new one replaces it. The window is
// registered the first time it's used, as IntelliJ's appears.
// Its toolbar, IntelliJ's in its order (`prependActions`, then `HierarchyBrowserBaseEx` and
// `HierarchyBrowserBase`'s `appendActions`), with what Cerebro has of it: Caller and Callee Methods
// Hierarchy, Sort Alphabetically (by name, numbers by value: `AlphaComparator`), Refresh,
// Navigate with Single Click (selecting a node opens it, the focus left in the tree) and Collapse
// All. Sorting and Navigate with Single Click are off to start with (`HierarchyBrowserManager`'s
// state) and kept in the browser's storage. So is Scope: all of what's found, or what's in tests or
// what isn't, by their files' names.
// Type Hierarchy, as IntelliJ's `TypeHierarchy` (Ctrl+H; `TypeHierarchyBrowserBase`, read from its
// source), in the same window: its Class Hierarchy view, "Class {name}", shows the superclasses
// from the top down to the type, open, and its subtypes under it; Supertypes Hierarchy, what it
// extends or implements, and so on up; Subtypes Hierarchy, what extends or implements it, and so on
// down. An interface opens on its subtypes, its Class Hierarchy disabled, as IntelliJ's.
// Method Hierarchy, as IntelliJ's (Ctrl+Shift+H), in the same window: "Method {name}", the types from
// the topmost that has the method down, open to the one asked about's, each marked with whether it
// defines the method (+), has it from above or needs none (−), or should define it (!). A row opens
// the method, or the type where it doesn't define it.
// A row's menu bases the hierarchy on it (`BaseOnThisMethodAction`, `BaseOnThisTypeAction`): shown
// anew with it as the one asked about, the same way round where it has that one.

import { signal, untracked } from '@cerebro-ide/reactive';
import { effect } from '@cerebro-ide/reactive';
import { onCleanup } from '@cerebro-ide/jsx';
import { openContextMenu, openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { TreeModel, TreeView, type TreeRow } from '@cerebro-ide/ui-tree';
import { natural } from './compare.js';
import { active } from './environments.js';
import { isTest } from './go-to-test.js';
import { provideOccurrences, treeOccurrences } from './occurrences.js';
import { icon, symbolIcon } from './icons.js';

interface Position {
  line: number;
  column: number;
}

/** A function or method in a call hierarchy, as the host's `lsp.prepareCalls` gives it. */
export interface Call {
  name: string;
  /** What the server adds to the name: TypeScript's, the file or class it's in. */
  detail?: string;
  kind?: string;
  path: string;
  /** Where its name starts. */
  at: Position;
  /**
   * Where it's called: a caller's, in its own file; a callee's, in the file of the one it's under.
   * None for the root.
   */
  calls: Position[];
  /** The server's item, given back to ask for its callers or callees. */
  item: unknown;
  /** A type in a method hierarchy: what it is to the method, and where it defines it. */
  method?: { state: MethodState; at?: Position };
}

/**
 * What a type is to a method: it defines it, has it from a class above or needs none (an interface,
 * an abstract class), or has no implementation though it needs one.
 */
export type MethodState = 'defined' | 'inherited' | 'missing';

/** What calls a call, or what it calls, from its file's language server; null with none. */
export type AskCalls = (call: Call) => Promise<readonly Call[] | null>;

/** A call hierarchy shown: its worktree, and the function or method it's of. */
export interface CallHierarchy {
  of: 'calls';
  worktree: string;
  root: Call;
  callers: AskCalls;
  callees: AskCalls;
}

/** A type hierarchy shown: its worktree, and the class or interface it's of (a `Call` with no calls). */
export interface TypeHierarchy {
  of: 'types';
  worktree: string;
  root: Call;
  supertypes: AskCalls;
  subtypes: AskCalls;
}

/** A method hierarchy shown: its worktree, and the topmost type that has the method. */
export interface MethodHierarchy {
  of: 'methods';
  worktree: string;
  root: Call;
  /** The method's name. */
  method: string;
  /** The types from the topmost down to the one asked about's. */
  chain: readonly Call[];
  subtypes: AskCalls;
}

export type Hierarchy = CallHierarchy | TypeHierarchy | MethodHierarchy;

/** Which way the tree goes: IntelliJ's view types. */
type Kind = 'callers' | 'callees' | 'class' | 'supertypes' | 'subtypes' | 'method';

/** How far up Class Hierarchy follows the superclasses (a claim: deeper ones are rare). */
const DEPTH = 8;

/** Where a call is: the file it's in, and the place; `marks`, each place it's called there. */
type Site = Position & { path: string; marks?: readonly Position[] };

interface Node {
  key: string;
  call: Call;
  /** Where the call is. */
  site: Site;
  /** In Class Hierarchy, a superclass's one child: the next one down. */
  next?: Node;
}

/** The last one shown, by worktree. */
const shown = signal<ReadonlyMap<string, Hierarchy>>(new Map());

/** Shows a hierarchy in the Hierarchy window, in place of the worktree's last one. */
export function showHierarchy(hierarchy: Hierarchy): void {
  shown.set(new Map([...shown.peek(), [hierarchy.worktree, hierarchy]]));
}

const SETTINGS_KEY = 'cerebro.hierarchy';

/** What's shown under a node: all, what isn't in a test, or what is. */
type Scope = 'all' | 'production' | 'tests';

interface HierarchySettings {
  alphabetical: boolean;
  toSource: boolean;
  scope: Scope;
}

/** The toolbar's settings, as kept; IntelliJ's defaults, both off and all shown. */
export function readHierarchySettings(): HierarchySettings {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as {
      alphabetical?: unknown;
      toSource?: unknown;
      scope?: unknown;
    };
    const { scope } = stored;
    return {
      alphabetical: stored.alphabetical === true,
      toSource: stored.toSource === true,
      scope: scope === 'production' || scope === 'tests' ? scope : 'all',
    };
  } catch {
    return { alphabetical: false, toSource: false, scope: 'all' };
  }
}

const settings = readHierarchySettings();
const alphabetical = signal(settings.alphabetical);
const toSource = signal(settings.toSource);
const scope = signal(settings.scope);

/** Whether the scope has a file, told by its name in the worktree. */
const inScope = (worktree: string, path: string) =>
  scope.peek() === 'all' ||
  isTest(path.startsWith(`${worktree}/`) ? path.slice(worktree.length + 1) : path) ===
    (scope.peek() === 'tests');

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        alphabetical: alphabetical.peek(),
        toSource: toSource.peek(),
        scope: scope.peek(),
      }),
    );
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
}

/** The tree shown, which the toolbar acts on: its way, and its model. */
const shownTree = signal<{ kind: Kind; model: TreeModel<Node> } | undefined>(undefined);
/** The way each worktree's last hierarchy is shown, while it's the last. */
const kinds = new WeakMap<Hierarchy, ReturnType<typeof signal<Kind>>>();
const kindOf = (hierarchy: Hierarchy) => {
  let kind = kinds.get(hierarchy);
  if (!kind) {
    kind = signal<Kind>(
      hierarchy.of === 'calls'
        ? 'callers'
        : hierarchy.of === 'methods'
          ? 'method'
          : hierarchy.root.kind === 'interface'
            ? 'subtypes'
            : 'class',
    );
    kinds.set(hierarchy, kind);
  }
  return kind;
};

/** What a row's menu is for: the hierarchy, and the row's function, method or type. */
interface RowContext {
  hierarchy: Hierarchy;
  call: Call;
}

/** The menu of the tree's rows. */
const ROW_MENU = 'hierarchy/node';
/** The toolbar's Scope button's menu. */
const SCOPE_MENU = 'hierarchy/scope';

/** The toolbar's commands, and the rows' menu's. */
export function setupCallHierarchy(services: MenuServices): void {
  const { commands, menus } = services;
  // Each in its own hierarchy's menu, off on the one asked about, as IntelliJ's.
  for (const [id, label, of] of [
    ['hierarchy.baseOnMethod', 'Base on This Method', 'calls'],
    ['hierarchy.baseOnType', 'Base on This Type', 'types'],
  ] as const) {
    const rowOf = (context: unknown) => {
      const row = context as Partial<RowContext> | undefined;
      return row?.hierarchy?.of === of ? (row as RowContext) : undefined;
    };
    commands.register({
      id,
      label,
      visible: (context) => rowOf(context) !== undefined,
      enabled: (context) => {
        const row = rowOf(context);
        return row !== undefined && placeKey(row.call) !== placeKey(row.hierarchy.root);
      },
      run: (context) => {
        const { hierarchy, call } = rowOf(context) as RowContext;
        const based = { ...hierarchy, root: { ...call, calls: [] } };
        const kind = kindOf(hierarchy).peek();
        // An interface has no Class Hierarchy: its own first way stays.
        if (!(kind === 'class' && call.kind === 'interface')) kindOf(based).set(kind);
        showHierarchy(based);
      },
    });
    menus.contribute({ menu: ROW_MENU, item: { command: id }, group: 'a' });
  }
  const showing = () => {
    const env = active();
    return env && shown.get().get(env.id);
  };
  for (const [id, label, kind, of] of [
    ['hierarchy.callers', 'Caller Methods Hierarchy', 'callers', 'calls'],
    ['hierarchy.callees', 'Callee Methods Hierarchy', 'callees', 'calls'],
    ['hierarchy.class', 'Class Hierarchy', 'class', 'types'],
    ['hierarchy.supertypes', 'Supertypes Hierarchy', 'supertypes', 'types'],
    ['hierarchy.subtypes', 'Subtypes Hierarchy', 'subtypes', 'types'],
  ] as const) {
    commands.register({
      id,
      label,
      icon: kind,
      // An interface has no Class Hierarchy (IntelliJ's `ViewClassHierarchyAction`).
      enabled: () => {
        const hierarchy = showing();
        return hierarchy?.of === of && !(kind === 'class' && hierarchy.root.kind === 'interface');
      },
      checked: () => shownTree.get()?.kind === kind,
      run: () => {
        kindOf(showing() as Hierarchy).set(kind);
      },
    });
  }
  for (const [id, label, setting, name] of [
    ['hierarchy.sortAlphabetically', 'Alphabetically', alphabetical, 'sorted'],
    ['hierarchy.autoscrollToSource', 'Navigate with Single Click', toSource, 'autoscroll'],
  ] as const) {
    commands.register({
      id,
      label,
      icon: name,
      checked: () => setting.get(),
      run: () => {
        setting.set(!setting.peek());
        saveSettings();
      },
    });
  }
  for (const [id, label, which] of [
    ['hierarchy.scope.all', 'All', 'all'],
    ['hierarchy.scope.production', 'Production', 'production'],
    ['hierarchy.scope.tests', 'Tests', 'tests'],
  ] as const) {
    commands.register({
      id,
      label,
      checked: () => scope.get() === which,
      run: () => {
        scope.set(which);
        saveSettings();
      },
    });
    menus.contribute({ menu: SCOPE_MENU, item: { command: id }, group: 'a' });
  }
  commands.register({
    id: 'hierarchy.refresh',
    label: 'Refresh',
    icon: 'refresh',
    enabled: () => shownTree.get() !== undefined,
    run: () => shownTree.peek()?.model.refresh(),
  });
  commands.register({
    id: 'hierarchy.collapseAll',
    label: 'Collapse All',
    icon: 'collapseAll',
    enabled: () => shownTree.get() !== undefined,
    run: () => {
      shownTree.peek()?.model.collapseAll();
    },
  });
}

/** A function's or method's name, as IntelliJ's shows one: with its parentheses. */
const named = (call: Call) =>
  call.kind === 'function' || call.kind === 'method' || call.kind === 'constructor'
    ? `${call.name}()`
    : call.name;

/** The active worktree's last hierarchy, as a tree; `open` opens a place in a file. */
export function HierarchyView(props: {
  services: MenuServices;
  open: (at: Site, focus: boolean) => void;
}) {
  return (
    <div class="playground-occurrences">
      {() => {
        const env = active();
        const hierarchy = env && shown.get().get(env.id);
        if (!hierarchy) return <p class="playground-project__empty">No hierarchy</p>;
        const kind = kindOf(hierarchy).get();
        // Made without tracking: the tree's model reads and writes its own state as it's made.
        return untracked(() => (
          <Calls hierarchy={hierarchy} kind={kind} services={props.services} open={props.open} />
        ));
      }}
    </div>
  );
}

/** Each hierarchy's own buttons, then the ones they share. */
const VIEWS = {
  calls: [
    ['hierarchy.callers', 'callers'],
    ['hierarchy.callees', 'callees'],
  ],
  types: [
    ['hierarchy.class', 'classHierarchy'],
    ['hierarchy.supertypes', 'supertypes'],
    ['hierarchy.subtypes', 'subtypes'],
  ],
  methods: [],
} as const;

const TOOLBAR = [
  ['hierarchy.sortAlphabetically', 'sorted'],
  ['hierarchy.refresh', 'refresh'],
  ['hierarchy.autoscrollToSource', 'autoscroll'],
  ['hierarchy.collapseAll', 'collapseAll'],
] as const;

/** What a hierarchy's view asks for under a node. */
function askerOf(hierarchy: Hierarchy, kind: Kind): AskCalls {
  if (hierarchy.of === 'calls') return kind === 'callees' ? hierarchy.callees : hierarchy.callers;
  return kind === 'supertypes' ? (hierarchy as TypeHierarchy).supertypes : hierarchy.subtypes;
}

const placeKey = (call: Call) => `${call.path}:${String(call.at.line)}:${String(call.at.column)}`;

/** A type's superclasses, from the top down, then the type: what it extends that's a class. */
async function chainOf(root: Call, supertypes: AskCalls): Promise<Call[]> {
  const chain = [root];
  const seen = new Set([placeKey(root)]);
  for (let depth = 0; depth < DEPTH; depth++) {
    const above = ((await supertypes(chain[0] as Call)) ?? []).find((t) => t.kind === 'class');
    // None, or a cycle (a broken project).
    if (!above || seen.has(placeKey(above))) break;
    seen.add(placeKey(above));
    chain.unshift(above);
  }
  return chain;
}

/** A method hierarchy's marks, and what each says of its type. */
const STATES: Record<MethodState, readonly [string, string]> = {
  defined: ['+', 'Defines the method'],
  inherited: ['−', 'Doesn’t define the method'],
  missing: ['!', 'Should define the method'],
};

/** The title over the tree, as IntelliJ's names its content (IdeBundle's `title.hierarchy.*`). */
function titleOf(kind: Kind, hierarchy: Hierarchy): string {
  if (kind === 'method') return `Method ${(hierarchy as MethodHierarchy).method}`;
  const name = named(hierarchy.root);
  if (kind === 'class') return `Class ${name}`;
  const of = {
    callers: 'Callers',
    callees: 'Callees',
    supertypes: 'Supertypes',
    subtypes: 'Subtypes',
  };
  return `${of[kind]} of ${name}`;
}

/**
 * The toolbar, then the tree under its title: the root expanded, as IntelliJ's opens; in Class
 * Hierarchy, the superclasses above it expanded down to it, and it selected.
 */
function Calls(props: {
  hierarchy: Hierarchy;
  kind: Kind;
  services: MenuServices;
  open: (at: Site, focus: boolean) => void;
}) {
  const { root } = props.hierarchy;
  const ask = askerOf(props.hierarchy, props.kind);
  const nodeOf = (key: string, call: Call): Node => ({
    key,
    call,
    site: { path: call.path, ...(call.method?.at ?? call.at) },
  });
  /** In Method Hierarchy, the types still to open to, down to the one asked about's. */
  const way = props.hierarchy.of === 'methods' ? props.hierarchy.chain.slice(1).map(placeKey) : [];
  const top = async (): Promise<Node> => {
    if (props.kind !== 'class') return nodeOf('0', root);
    const chain = await chainOf(root, (props.hierarchy as TypeHierarchy).supertypes);
    const nodes = chain.map((call, depth) => nodeOf('0' + '/0'.repeat(depth), call));
    nodes.forEach((node, depth) => {
      const next = nodes[depth + 1];
      if (next) node.next = next;
      model.expand(node);
    });
    model.select((nodes.at(-1) as Node).key);
    return nodes[0] as Node;
  };
  const model = new TreeModel<Node>({
    children: async (node) => {
      if (node === undefined) {
        const first = await top();
        model.expand(first);
        if (props.kind === 'method' && way.length === 0) model.select(first.key);
        return [first];
      }
      if (node.next) return [node.next];
      const found = ((await ask(node.call)) ?? []).filter(({ path }) =>
        inScope(props.hierarchy.worktree, path),
      );
      const nodes = found.map((call, index) => ({
        key: `${node.key}/${String(index)}`,
        call,
        // A caller calls in its own file; the one it's under calls a callee in its file. With no
        // place given, its name.
        site: call.calls[0]
          ? {
              path: props.kind === 'callers' ? call.path : node.call.path,
              ...call.calls[0],
              marks: call.calls,
            }
          : nodeOf('', call).site,
      }));
      // On the way down: open to the one asked about's, which is selected.
      const down = nodes.find(({ call }) => placeKey(call) === way[0]);
      if (down) {
        way.shift();
        if (way.length > 0) model.expand(down);
        else model.select(down.key);
      }
      return alphabetical.peek()
        ? nodes.sort((a, b) => natural(named(a.call), named(b.call)))
        : nodes;
    },
    key: (node) => node.key,
    isLeaf: () => false,
  });
  shownTree.set({ kind: props.kind, model });
  // Sorted otherwise, or another scope: read again, what's expanded and selected kept.
  const how = () => `${String(alphabetical.get())} ${scope.get()}`;
  let read = untracked(how);
  const reading = effect(() => {
    if (how() !== read) {
      read = untracked(how);
      void model.refresh();
    }
    return undefined;
  });
  // Navigate with Single Click: the node selected opened, the focus left in the tree; turned on,
  // it waits for the next one, as IntelliJ's (`setAutoScrollMode` alone).
  let opened: string | undefined;
  const following = effect(() => {
    const key = model.selected;
    if (key === undefined || key === opened) return undefined;
    opened = key;
    if (!untracked(() => toSource.get())) return undefined;
    const row = untracked(() => model.rows.find((r) => r.key === key)) as TreeRow<Node>;
    props.open(row.node.site, false);
    return undefined;
  });
  // Every node, for Next and Previous Occurrence.
  onCleanup(
    provideOccurrences(
      'hierarchy',
      treeOccurrences(
        model,
        () => true,
        (node) => {
          props.open(node.site, true);
        },
      ),
    ),
  );
  onCleanup(() => {
    reading.dispose();
    following.dispose();
    // A tree goes before the next one's made.
    shownTree.set(undefined);
  });
  const title = titleOf(props.kind, props.hierarchy);
  return [
    <div class="playground-changes__toolbar" role="toolbar" aria-label="Hierarchy">
      {[...VIEWS[props.hierarchy.of], ...TOOLBAR].map(([command, name]) => (
        <ToolbarButton commands={props.services.commands} command={command} icon={icon(name)} />
      ))}
      <button
        type="button"
        class={() =>
          scope.get() === 'all'
            ? 'cerebro-toolbar-button'
            : 'cerebro-toolbar-button cerebro-toolbar-button--pressed'
        }
        aria-label="Scope"
        data-menu={SCOPE_MENU}
        ref={tooltip({ text: () => 'Scope', placement: 'below' })}
        on:click={(event) => {
          const anchor = event.currentTarget as HTMLElement;
          openMenu(props.services, SCOPE_MENU, { anchor, placement: 'below' }, { owner: anchor });
        }}
      >
        {icon('filter')}
      </button>
    </div>,
    <div class="playground-occurrences__title">{title}</div>,
    <TreeView
      model={model}
      label={title}
      openParents
      row={(node) => {
        const { call } = node;
        const usages = call.calls.length;
        return [
          call.method ? (
            <span
              class={`playground-occurrences__state playground-occurrences__state--${call.method.state}`}
              title={STATES[call.method.state][1]}
            >
              {STATES[call.method.state][0]}
            </span>
          ) : null,
          symbolIcon(call.kind),
          <span class="playground-occurrences__name">{named(call)}</span>,
          usages > 1 ? (
            <span class="playground-occurrences__count">{`(${String(usages)} usages)`}</span>
          ) : null,
          call.detail ? <span class="playground-occurrences__count">{call.detail}</span> : null,
        ];
      }}
      openSelected
      onContextMenu={(event, node) => {
        // Its rows have none.
        if (props.hierarchy.of === 'methods') {
          event.preventDefault();
          return;
        }
        const context: RowContext = { hierarchy: props.hierarchy, call: node.call };
        openContextMenu(props.services, ROW_MENU, event, context);
      }}
      onOpen={(node) => {
        props.open(node.site, true);
      }}
    />,
  ];
}
