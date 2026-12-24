// The Structure tool window, as IntelliJ's (StructureViewWrapperImpl and StructureViewComponent,
// read from its source): the symbols of the active editor's file, as a tree, from its language
// server, as File Structure's popup lists them, read again as the file changes. With IntelliJ's
// defaults (StructureViewFactoryImpl): selecting a symbol shows it in the editor (Autoscroll to
// Source), the focus staying in the tree; double click or Enter goes to it, the editor focused; it
// doesn't follow the caret (Autoscroll from Source is off). Its empty texts are IntelliJ's
// (LangBundle's `panel.empty.text.no.structure`, `status.text.structure.empty`).
// Its title's buttons, as IntelliJ's new UI (StructureViewWrapperImpl: `getViewActions` in View
// Options, `getDotsActions` in the gear's menu): View Options, its Sort heading over Alphabetically
// (`Sorter.ALPHA_SORTER`, names compared ignoring case, off to start with); Options, with Expand
// All and Collapse All, then IntelliJ's two Autoscrolls under their words, Navigate with Single
// Click (to source, on) and Always Select Opened Element (from source, off: a second after the
// caret moves, the innermost symbol holding it selected, without showing it again). View Options'
// Show has WebStorm's two for JavaScript, by its documentation: Fields (on, a claim), and Inherited
// (off, a claim), each type's members from its bases after its own, in grey. Its Group heading has
// Methods by Defining Type (off, a claim): those under each base's name. A symbol with lines
// changed since the last commit has its name in the colour of changed files' names, one all new in
// new files'. Kept in the browser's storage, one for every project (IntelliJ keeps them per
// project): Claude's choice, open to change.

import { onCleanup } from '@cerebro-ide/jsx';
import { computed, effect, signal, untracked } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { TreeModel, TreeView, type TreeRow } from '@cerebro-ide/ui-tree';
import type { ChangedLines, EditorDocument } from '@cerebro-ide/ui-editor';
import { symbolIcon } from './icons.js';
import {
  changesSince,
  holds,
  statusOf,
  withInherited,
  type FileSymbol,
  type Inherited,
} from './structure.js';

interface Place {
  path: string;
  line: number;
  column: number;
}

/** How long after an edit the symbols are asked for again: once typing pauses (a claim). */
export const UPDATE_DELAY = 300;

/** How long after the caret moves Always Select Opened Element selects (IntelliJ's alarm's). */
export const FOLLOW_DELAY = 1000;

const SETTINGS_KEY = 'cerebro.structure';

/** The window's settings, as kept; IntelliJ's defaults (`StructureViewFactoryImpl.State`). */
export function readStructureSettings(): {
  alphabetical: boolean;
  toSource: boolean;
  fromSource: boolean;
  fields: boolean;
  inherited: boolean;
  byType: boolean;
} {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as {
      alphabetical?: unknown;
      toSource?: unknown;
      fromSource?: unknown;
      fields?: unknown;
      inherited?: unknown;
      byType?: unknown;
    };
    return {
      alphabetical: stored.alphabetical === true,
      toSource: stored.toSource !== false,
      fromSource: stored.fromSource === true,
      fields: stored.fields !== false,
      inherited: stored.inherited === true,
      byType: stored.byType === true,
    };
  } catch {
    return {
      alphabetical: false,
      toSource: true,
      fromSource: false,
      fields: true,
      inherited: false,
      byType: false,
    };
  }
}

const settings = readStructureSettings();
const alphabetical = signal(settings.alphabetical);
const toSource = signal(settings.toSource);
const fromSource = signal(settings.fromSource);
const fields = signal(settings.fields);
const inherited = signal(settings.inherited);
const byType = signal(settings.byType);

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        alphabetical: alphabetical.peek(),
        toSource: toSource.peek(),
        fromSource: fromSource.peek(),
        fields: fields.peek(),
        inherited: inherited.peek(),
        byType: byType.peek(),
      }),
    );
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
}

/** The tree shown, which Expand All and Collapse All act on. */
const shownTree = signal<TreeModel<SymbolNode> | undefined>(undefined);

/** The title's menus' commands and items. */
export function setupStructureView(services: MenuServices): void {
  const { commands, menus } = services;
  const toggles = [
    ['structure.sortAlphabetically', 'Alphabetically', alphabetical],
    ['structure.showFields', 'Fields', fields],
    ['structure.showInherited', 'Inherited', inherited],
    ['structure.autoscrollToSource', 'Navigate with Single Click', toSource],
    ['structure.autoscrollFromSource', 'Always Select Opened Element', fromSource],
  ] as const;
  for (const [id, label, setting] of toggles) {
    commands.register({
      id,
      label,
      checked: () => setting.get(),
      run: () => {
        setting.set(!setting.peek());
        saveSettings();
      },
    });
  }
  commands.register({
    id: 'structure.groupByType',
    label: 'Methods by Defining Type',
    checked: () => byType.get(),
    // Only what's inherited has another type.
    enabled: () => inherited.get(),
    run: () => {
      byType.set(!byType.peek());
      saveSettings();
    },
  });
  commands.register({
    id: 'structure.expandAll',
    label: 'Expand All',
    icon: 'expandAll',
    enabled: () => shownTree.get() !== undefined,
    run: () => shownTree.peek()?.expandAll(),
  });
  commands.register({
    id: 'structure.collapseAll',
    label: 'Collapse All',
    icon: 'collapseAll',
    enabled: () => shownTree.get() !== undefined,
    run: () => {
      shownTree.peek()?.collapseAll();
    },
  });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Sort' } });
  menus.contribute({ menu: VIEW_MENU, item: { command: 'structure.sortAlphabetically' } });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Group' }, group: 'a2' });
  menus.contribute({ menu: VIEW_MENU, item: { command: 'structure.groupByType' }, group: 'a2' });
  menus.contribute({ menu: VIEW_MENU, item: { heading: 'Show' }, group: 'b' });
  for (const command of ['structure.showFields', 'structure.showInherited']) {
    menus.contribute({ menu: VIEW_MENU, item: { command }, group: 'b' });
  }
  for (const command of ['structure.expandAll', 'structure.collapseAll']) {
    menus.contribute({ menu: OPTIONS_MENU, item: { command }, group: 'a' });
  }
  for (const command of ['structure.autoscrollToSource', 'structure.autoscrollFromSource']) {
    menus.contribute({ menu: OPTIONS_MENU, item: { command }, group: 'b' });
  }
}

/** The title's View Options menu, and its Options (IntelliJ's gear) menu. */
export const VIEW_MENU = 'structure/view';
export const OPTIONS_MENU = 'structure/options';

export interface StructureViewProps {
  /** The active editor's file; undefined with none. */
  file: () => string | undefined;
  /** A file's document, as its editor has it, or why it can't be read. */
  document: (path: string) => Promise<EditorDocument | { error: string }>;
  /** A file's symbols, for its text, from its language server; null without one. */
  symbols: (path: string, text: string) => Promise<readonly FileSymbol[] | null>;
  /** What a file's types have from their bases, for its text; null without a server. */
  inherited: (path: string, text: string) => Promise<readonly Inherited[] | null>;
  /** A file's text as last committed, read reactively, until disposed; none for one not in git. */
  committed: (path: string) => { text: () => string | undefined; dispose: () => void } | undefined;
  /** Shows a place in its file's editor; `focus` puts the focus there. */
  show: (at: Place, focus: boolean) => void;
  /** The active editor's caret, read reactively: Always Select Opened Element follows it. */
  caret: () => { line: number; column: number } | undefined;
}

interface SymbolNode {
  key: string;
  symbol: FileSymbol;
  /** A base's row, Methods by Defining Type on: what's inherited from it, `symbol` its name alone. */
  members?: SymbolNode[];
}

const FIELDS = new Set(['field', 'property']);

/**
 * Symbols' nodes, but fields if they're not shown, keyed by where they are in the file, so sorting
 * and hiding some keep their keys.
 */
const nodes = (symbols: readonly FileSymbol[], parent: string): SymbolNode[] =>
  symbols
    .map((symbol, index) => ({ key: `${parent}/${String(index)}`, symbol }))
    .filter(({ symbol }) => fields.peek() || !FIELDS.has(symbol.kind ?? ''));

/** What's in a symbol: its own, then what it inherits, by the bases that's from if so chosen. */
function within({ key, symbol, members }: SymbolNode): SymbolNode[] {
  if (members) return members;
  const all = nodes(symbol.children, key);
  if (!byType.peek()) return all;
  const bases = new Map<string, SymbolNode & { members: SymbolNode[] }>();
  const own: SymbolNode[] = [];
  for (const node of all) {
    const from = node.symbol.inherited;
    if (!from) {
      own.push(node);
      continue;
    }
    const base = `${key}/${from.path}:${from.owner}`;
    let group = bases.get(base);
    if (!group) {
      group = {
        key: base,
        symbol: { ...node.symbol, name: from.owner, kind: 'class', children: [] },
        members: [],
      };
      bases.set(base, group);
    }
    group.members.push({ ...node, key: `${base}/${node.key}` });
  }
  return [...own, ...bases.values()];
}

/** As Java's `compareToIgnoreCase`, which IntelliJ's sorter uses: not by the locale. */
export function compareIgnoringCase(a: string, b: string): number {
  const x = a.toUpperCase().toLowerCase();
  const y = b.toUpperCase().toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The keys from the outermost symbol holding `caret` down to the innermost; none if none does. */
export function keysAt(symbols: readonly FileSymbol[], caret: FileSymbol['at']): string[] {
  const keys: string[] = [];
  let list = nodes(symbols, '');
  for (;;) {
    const holding = list.find(({ symbol }) => holds(symbol, caret));
    if (!holding) return keys;
    keys.push(holding.key);
    list = nodes(holding.symbol.children, holding.key);
  }
}

/** The window's content: the active file's structure, or why there's none. */
export function StructureView(props: StructureViewProps): Node {
  return (
    <div class="playground-occurrences">
      {() => {
        const path = props.file();
        if (path === undefined) return <p class="playground-project__empty">No structure</p>;
        return untracked(() => <FileStructure path={path} {...props} />);
      }}
    </div>
  );
}

function FileStructure(props: StructureViewProps & { path: string }) {
  const { path } = props;
  /** The symbols last read: undefined until then, null without a server. */
  const read = signal<readonly FileSymbol[] | null | undefined>(undefined);
  /** The text they were read from, which their lines are compared in. */
  const readFrom = signal<string | undefined>(undefined);
  let asked = 0;
  const ask = async (text: string) => {
    const mine = ++asked;
    const [symbols, types] = await Promise.all([
      props.symbols(path, text),
      inherited.peek() ? props.inherited(path, text) : null,
    ]);
    // Only the latest answer: an earlier one may come after it.
    if (mine !== asked) return;
    readFrom.set(text);
    read.set(symbols && types ? withInherited(symbols, types) : symbols);
  };
  const committed = props.committed(path);
  onCleanup(() => committed?.dispose());
  const changes = computed(() => changesSince(committed?.text(), readFrom.get()));
  // The document's effect is made once it's read: stopped with the view, or at once if it's gone.
  let disposed = false;
  let stop: (() => void) | undefined;
  onCleanup(() => {
    disposed = true;
    stop?.();
  });
  void props.document(path).then((doc) => {
    if (disposed) return;
    if ('error' in doc) {
      read.set(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    let withBases = inherited.peek();
    const watching = effect(() => {
      const text = doc.text.get().toString();
      const turned = inherited.get() !== withBases;
      withBases = inherited.peek();
      if (first || turned) {
        first = false;
        clearTimeout(timer);
        void ask(text);
      } else {
        clearTimeout(timer);
        timer = setTimeout(() => void ask(text), UPDATE_DELAY);
      }
      return undefined;
    });
    stop = () => {
      clearTimeout(timer);
      watching.dispose();
    };
  });
  return () => {
    const symbols = read.get();
    if (symbols === undefined) return null;
    if (symbols === null || symbols.length === 0) {
      return (
        <p class="playground-project__empty">
          {symbols === null ? 'No structure' : 'Structure is empty'}
        </p>
      );
    }
    return untracked(() => <Tree {...props} found={symbols} changes={() => changes.get()} />);
  };
}

/** The symbols' tree, every symbol with members expanded; selecting one shows it. */
function Tree(
  props: StructureViewProps & {
    path: string;
    found: readonly FileSymbol[];
    changes: () => readonly ChangedLines[];
  },
) {
  const sorted = (list: SymbolNode[]) =>
    alphabetical.peek()
      ? // The bases stay after what's a type's own.
        [...list].sort(
          (a, b) =>
            Number(a.members !== undefined) - Number(b.members !== undefined) ||
            compareIgnoringCase(a.symbol.name, b.symbol.name),
        )
      : list;
  const model = new TreeModel<SymbolNode>({
    children: (node) => Promise.resolve(sorted(node ? within(node) : nodes(props.found, ''))),
    key: (node) => node.key,
    isLeaf: (node) => within(node).length === 0,
  });
  shownTree.set(model);
  const expand = (
    list: readonly SymbolNode[],
    which: (node: SymbolNode) => boolean = () => true,
  ) => {
    for (const node of list) {
      const inside = within(node);
      if (inside.length === 0) continue;
      if (which(node)) model.expand(node);
      expand(inside, which);
    }
  };
  // Sorted or grouped otherwise, or its fields shown or not: read again, what's expanded and selected
  // kept, the bases open as they come.
  let first = true;
  const relisting = effect(() => {
    alphabetical.get();
    fields.get();
    byType.get();
    if (!first) {
      expand(nodes(props.found, ''), (node) => node.members !== undefined);
      void model.refresh();
    }
    first = false;
    return undefined;
  });
  expand(nodes(props.found, ''));
  const go = (node: SymbolNode, focus: boolean) => {
    // A base's row is a heading: where the base is isn't known.
    if (node.members) return;
    props.show({ path: node.symbol.inherited?.path ?? props.path, ...node.symbol.at }, focus);
  };
  // Autoscroll to Source: the selected symbol shown, the focus left in the tree; not one
  // Always Select Opened Element selected.
  let shown: string | undefined;
  const following = effect(() => {
    const key = model.selected;
    if (key === undefined || key === shown) return undefined;
    shown = key;
    if (!untracked(() => toSource.get())) return undefined;
    // The selection is always a row's: collapsing a symbol selects it, if a member was.
    const row = untracked(() => model.rows.find((r) => r.key === key)) as TreeRow<SymbolNode>;
    go(row.node, false);
    return undefined;
  });
  // Always Select Opened Element: a while after the caret moves, as the tree opens too.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fromCaret = effect(() => {
    const caret = props.caret();
    clearTimeout(timer);
    if (caret === undefined || !untracked(() => fromSource.get())) return undefined;
    timer = setTimeout(() => {
      const keys = keysAt(props.found, caret);
      const last = keys.at(-1);
      if (last === undefined) return;
      shown = last;
      void model.reveal(keys);
    }, FOLLOW_DELAY);
    return undefined;
  });
  onCleanup(() => {
    following.dispose();
    relisting.dispose();
    fromCaret.dispose();
    clearTimeout(timer);
    // A tree goes before the next one's made.
    shownTree.set(undefined);
  });
  const nameClass = (symbol: FileSymbol) => {
    const status = statusOf(symbol, props.changes());
    const name = 'playground-occurrences__name';
    if (symbol.inherited) return `${name} playground-structure__inherited`;
    return status ? `${name} playground-change--${status}` : name;
  };
  return (
    <TreeView
      model={model}
      label="Structure"
      openParents
      row={(node) => [
        symbolIcon(node.symbol.kind),
        <span class={() => nameClass(node.symbol)}>{node.symbol.name}</span>,
        // Under its base's row, or that row: said already.
        node.symbol.inherited && !byType.peek() ? (
          <span class="playground-structure__owner">{node.symbol.inherited.owner}</span>
        ) : null,
      ]}
      openSelected
      onOpen={(node) => {
        go(node, true);
      }}
    />
  );
}
