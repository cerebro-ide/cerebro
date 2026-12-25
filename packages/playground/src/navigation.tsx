// Navigation: go to definition and find usages from the editor, asking the file's language server
// first (meanings, not names) and the index when none answers. The index matches names, not
// meanings, so its lists say "Name matches". Go to definition on a declaration shows its usages, as
// IntelliJ's Go to Declaration or Usages. Go to Symbol is Search Everywhere's.

import {
  ChangePlaces,
  NavigationHistory,
  RecentTabs,
  type EditorArea,
  type Environment,
  type Place,
  type Position,
  type Tab,
} from '@cerebro-ide/layout';
import { computed, effect, ObservableMap } from '@cerebro-ide/reactive';
import { fuzzyFilter, openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import type {
  CompletionDetails,
  CompletionItem,
  CompletionList,
  Documentation,
  EditorDocument,
  Fold,
  FormatEdit,
  Indent,
  Inlay,
  InlayKind,
  Mark,
  MarkerKind,
  Problem,
  SoFar,
  QuickDefinition,
  Renaming,
  Signatures,
  Selected,
  Usage,
  Vision,
} from '@cerebro-ide/ui-editor';
import { inChosen } from './chosen-encodings.js';
import type { Blame } from './blame.js';
import { reformatted } from './reformatters.js';
import { diffPath } from './tab-ids.js';
import { visionOf, type Definition } from './code-vision.js';
import { saveShared } from './shared-edits.js';
import { settingsFor, type VisionKind } from './settings.js';
import {
  documentFor,
  documentRead,
  editFiles,
  onEdited,
  reloadOpen,
  saveAll,
  type FileEdits,
} from './documents.js';
import { WHOLE_LIMIT, type TextMatch, type UsageType } from './find.js';
import type { FileNode } from './project.js';
import type { Occurrences } from './find-window.js';
import type { Call, Hierarchy, MethodState } from './hierarchy.js';
import { active, currentHost, hostFor, workspace, type Host } from './environments.js';
import { fileIcon } from './file-icons.js';
import { symbolIcon } from './icons.js';
import { chooseAction, type ContextAction } from './context-actions.js';
import { lintActions, withLinter } from './linters.js';
import { changesSince, openStructure, type FileSymbol, type Inherited } from './structure.js';

interface Located {
  path: string;
  line: number;
  column: number;
  name?: string;
  kind?: string;
  /** How long it is there, where it isn't its name's own word: a class's in a selector or markup. */
  length?: number;
  /** A usage that writes to it. */
  write?: true;
  /** What's highlighted in the file as it's opened there: a function's every call. */
  marks?: readonly Position[];
}

/** An import, or an export of another module's, by its line: JavaScript's and Python's. */
const IMPORT = /^\s*(import\b|from\s+\S+\s+import\b|export\b.*\bfrom\b)/;

/** What a usage is, by its line and what's after the name there. */
function usageType(line: string, end: number, write: boolean): UsageType {
  // First: a server says an import's name is written to there.
  if (IMPORT.test(line)) return 'import';
  if (write) return 'write';
  return /^(<[^()]*>)?\(/.test(line.slice(end)) ? 'call' : 'read';
}

type Choice = PickerItem & { at: Located };

/** A symbol whose usages were found: its name, and where it was asked about. */
interface FoundSymbol extends Position {
  name: string;
  path: string;
}

/** Each worktree's last symbols whose usages were found, the latest first; until the app closes. */
const recentUsages = new Map<string, readonly FoundSymbol[]>();
/** How many (a claim: WebStorm's own isn't documented). */
const RECENT_USAGES = 20;

/** Where a symbol's name is in a text, the nearest to where it was; there still, if it's nowhere. */
function nearest(text: string, { name, line, column }: FoundSymbol): Position {
  const lines = text.split('\n');
  const places = lines.flatMap((content, at) =>
    [...content.matchAll(/[\p{L}\p{N}_$]+/gu)]
      .filter(([word]) => word === name)
      .map((word) => ({ line: at, column: word.index })),
  );
  // The caret was within the word, or at its end.
  const away = (at: Position) => {
    const across = Math.max(at.column - column, column - at.column - name.length, 0);
    return [Math.abs(at.line - line), across] as const;
  };
  places.sort((a, b) => {
    const [first, second] = [away(a), away(b)];
    return first[0] - second[0] || first[1] - second[1];
  });
  return places[0] ?? { line, column };
}

/**
 * Whether the definitions found are the word asked about itself: the caret is on a declaration,
 * where IntelliJ's Go to Declaration shows its usages instead (GotoDeclarationOrUsageHandler2's
 * `fromTargetData`: a reference goes to what it refers to; a declaration, referring to nothing
 * else, to its usages). Each starts at the word's start, on the caret's line.
 */
/** A class or interface, as the host's type hierarchy gives it. */
interface TypeItem {
  name: string;
  kind: 'class' | 'interface';
  path: string;
  line: number;
  column: number;
}

/** A type as a hierarchy's node, its file's name beside it (Claude's choice, open to change). */
const typeCall = (type: TypeItem): Call => ({
  name: type.name,
  kind: type.kind,
  detail: type.path.split('/').at(-1) as string,
  path: type.path,
  at: { line: type.line, column: type.column },
  calls: [],
  item: undefined,
});

/** A type in a method's hierarchy, as the host's `lsp.prepareMethod` gives it. */
interface MethodItem extends TypeItem {
  method: string;
  state: MethodState;
  at?: Position;
}

/** A type as a method hierarchy's node, at the method where it defines it. */
const methodCall = (item: MethodItem): Call => ({
  ...typeCall(item),
  method: { state: item.state, ...(item.at ? { at: item.at } : {}) },
});

function declaredAt(places: readonly Located[], name: string, asked: Asked | undefined): boolean {
  return (
    asked !== undefined &&
    places.length > 0 &&
    places.every(
      (place) =>
        place.path === asked.path &&
        place.line === asked.line &&
        place.column <= asked.column &&
        asked.column <= place.column + (place.length ?? name.length),
    )
  );
}

/** A gutter marker, as the host gives it: where it goes too. */
interface Marked extends Mark {
  kind: MarkerKind;
  targets: Located[];
}

/** The list a gutter marker with several places offers, as IntelliJ's (a claim: not measured). */
const MARKED: Record<MarkerKind, string> = {
  implements: 'Super methods of',
  overrides: 'Super methods of',
  implemented: 'Implementations of',
  overridden: 'Overriding methods of',
};

/** A place in a file as the editor has it, unsaved edits and all: what a language server is asked. */
export interface Asked {
  path: string;
  text: string;
  line: number;
  column: number;
}

/**
 * The place a symbol's link in documentation names, zero-based: TypeScript's for JSDoc's `{@link}`
 * (measured, TypeScript 7: `file:///…/a.ts#2,17-2,22`, its line and column from 1, then where the
 * name ends). A Windows drive (`/c%3A/…`) in capitals, as git writes paths. None for another link.
 */
export function linkedPlace(address: string): Omit<Asked, 'text'> | undefined {
  const found = /^file:\/\/(\/[^#]*)#(\d+),(\d+)/.exec(address);
  if (!found) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(found[1] as string);
  } catch {
    return undefined;
  }
  if (/^\/[A-Za-z]:/.test(path)) path = `${(path[1] as string).toUpperCase()}${path.slice(2)}`;
  return { path, line: Number(found[2]) - 1, column: Number(found[3]) - 1 };
}

/** Positions to reveal in open files, by path: the editor follows them. */
export const reveals = new ObservableMap<
  string,
  {
    line: number;
    column: number;
    top?: number | undefined;
    scroll?: 'centerUp' | 'centerDown';
    focus?: false;
    marks?: readonly Position[];
  }
>();

/** Open files whose editor is to take the focus, by path: the editor takes each request once. */
export const focusing = new ObservableMap<string, object>();

const GROUP = 'Name matches';

/** Where each open file's caret is, by path, as its editor says. */
export const carets = new ObservableMap<string, Position>();
/** What each open file's editor has selected, by path, as it says: none for nothing selected. */
export const selections = new ObservableMap<string, Selected>();
/** Which line is at the top of each open file's editor, as it says. */
export const tops = new Map<string, number>();

/** Where each environment's Recent Files is kept between runs, and its edited files. */
const recentKey = (env: Environment) => `cerebro.recent:${env.id}`;
const editedKey = (env: Environment) => `cerebro.recentEdited:${env.id}`;

/** What was kept under `key` in an earlier run: nothing when it's unreadable. */
function saved(key: string): unknown {
  try {
    return kept(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return [];
  }
}

/**
 * Tabs as Recent Files keeps them between runs: without diffs, as IntelliJ keeps none
 * (`DiffVirtualFileBase.isPersistedInEditorHistory`); an earlier run's may have them.
 */
function kept(tabs: unknown): unknown {
  return Array.isArray(tabs)
    ? tabs.filter((tab) => diffPath((tab as Partial<Tab> | null)?.id ?? '') === undefined)
    : tabs;
}

/** Each environment's Back and Forward, following its editor area from when it opens. */
const histories = new WeakMap<Environment, NavigationHistory>();
/** Each environment's Recent Files, likewise. */
const recents = new WeakMap<Environment, RecentTabs>();
/** Each environment's places of changes: Last and Next Edit Location. */
const changes = new WeakMap<Environment, ChangePlaces>();
effect(() => {
  for (const env of workspace.open) {
    if (histories.has(env)) continue;
    const recent = new RecentTabs(env.editor);
    recent.restore(saved(recentKey(env)));
    recent.restoreEdited(saved(editedKey(env)));
    // Kept as they change, as IntelliJ keeps them.
    for (const [key, list] of [
      [recentKey(env), () => recent.tabs],
      [editedKey(env), () => recent.edited],
    ] as const) {
      effect(() => {
        const json = JSON.stringify(kept(list()));
        try {
          localStorage.setItem(key, json);
        } catch {
          // Storage may be full or blocked: it just isn't kept.
        }
        return undefined;
      });
    }
    recents.set(env, recent);
    changes.set(
      env,
      new ChangePlaces((place) => {
        goToPlace(place);
      }),
    );
    histories.set(
      env,
      new NavigationHistory(
        env.editor,
        (path) => carets.get(path),
        (place) => {
          if (place.at) reveals.set(place.tab.id, { ...place.at, top: place.top });
        },
        (path) => tops.get(path),
        // A diff's place, as IntelliJ's setting says (`DiffVirtualFileBase`): always, until its
        // tab closes, or never.
        (place) => {
          if (diffPath(place.tab.id) === undefined) return true;
          const how = settingsFor(env.id).get('diff.navigationHistory');
          if (how === 'always') return true;
          if (how === 'never') return false;
          return env.editor.groups.some((group) => group.tabs.some((t) => t.id === place.tab.id));
        },
      ),
    );
  }
  return undefined;
});

// A file edited goes first among its environment's edited files (the active one's, for a sample).
onEdited((path) => {
  const env = workspace.open.find((e) => path.startsWith(`${e.id}/`)) ?? active();
  const recent = env && recents.get(env);
  const tab = { id: path, title: path.slice(path.lastIndexOf('/') + 1) };
  recent?.edit(tab);
  // A file edited is no longer only previewed, as WebStorm's.
  for (const { editor } of workspace.open) editor.endPreview(path);
  // Where the caret is once the editor has said, after the change.
  const places = env && changes.get(env);
  queueMicrotask(() => {
    places?.changed({ tab, at: carets.get(path), top: tops.get(path) });
  });
});

/**
 * Takes the caret to a place in the active environment, its editor focused: Last Edit Location's,
 * Recent Locations'.
 */
export function goToPlace(place: Place): void {
  const env = active() as Environment;
  // A jump within the file is a place left, as Back's.
  if (env.editor.activeGroup.active === place.tab.id) histories.get(env)?.record();
  env.editor.open(place.tab);
  if (place.at) reveals.set(place.tab.id, { ...place.at, top: place.top });
  focusing.set(place.tab.id, {});
}

/** The active environment's places of changes. */
export function changePlaces(): ChangePlaces | undefined {
  const env = active();
  return env && changes.get(env);
}

/** The active environment's Recent Files. */
export function recentTabs(): RecentTabs | undefined {
  const env = active();
  return env && recents.get(env);
}

/** The active environment's Back and Forward. */
export function history(): NavigationHistory | undefined {
  const env = active();
  return env && histories.get(env);
}

export function setupNavigation(editor: () => EditorArea | undefined) {
  /** Opens a file at a position; `focus` false leaves the focus where it is. */
  /** `scroll` as IntelliJ's `CENTER_UP` or `CENTER_DOWN`; else its middle. */
  const openAt = (at: Located, focus = true, scroll?: 'centerUp' | 'centerDown') => {
    // A jump within the file is a place left too; to another file, the history sees the tab change.
    if (editor()?.activeGroup.active === at.path) history()?.record();
    editor()?.open({ id: at.path, title: at.path.split('/').at(-1) as string });
    // A new object each time, so revealing the same place again works.
    const reveal = (focused: boolean) => {
      reveals.set(at.path, {
        line: at.line,
        column: at.column,
        ...(focused ? {} : { focus: false }),
        ...(scroll === undefined ? {} : { scroll }),
        ...(at.marks === undefined ? {} : { marks: at.marks }),
      });
    };
    // Open, it's read again first: the place may be in what's changed on disk since (measured: F4
    // from a diff put the caret in the editor's old text, read again a second later).
    const reading = reloadOpen(at.path);
    if (!reading) {
      reveal(focus);
      return;
    }
    // Focused now, not once it's read: on a slow disk the keys had nowhere to go until then, and the
    // focus was then taken from the find bar opened meanwhile (measured, a read taking 150 ms).
    if (focus) focusing.set(at.path, {});
    void reading.finally(() => {
      reveal(false);
    });
  };
  /** Opens a file with its editor focused, as IntelliJ does after a file is chosen from a list. */
  const open = (tab: Tab) => {
    editor()?.open(tab);
    // A new object each time, so asking again works.
    focusing.set(tab.id, {});
  };
  const relative = (path: string) => {
    const root = active()?.id;
    return root !== undefined && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  };
  const choice = (at: Located, label: string, group: string | null = GROUP): Choice => ({
    label,
    detail: `${relative(at.path)}:${String(at.line + 1)}`,
    ...(at.kind === undefined ? {} : { shortcut: at.kind }),
    ...(group === null ? {} : { group }),
    icon: () => (at.kind === undefined ? fileIcon(at.path) : symbolIcon(at.kind)),
    at,
  });
  /** A place named by the type it's in, as IntelliJ's lists of implementations; else its file. */
  const typed = (at: Located) =>
    choice(at, at.name ?? (relative(at.path).split('/').at(-1) as string), null);
  const request = async (method: string, params: Record<string, string>) => {
    const env = active();
    if (!env) return [];
    const host = hostFor(env.id);
    if (!host) return [];
    return (await host.request(method, { worktree: env.id, ...params })) as Located[];
  };
  /** A language server's answer; null when there's none (no server, or it didn't answer in time). */
  // A file, a place in it, and a rename's new name.
  const ask = async <T = Located[],>(method: string, asked: object | undefined) => {
    const env = active();
    if (!env || !asked) return null;
    const host = hostFor(env.id);
    if (!host) return null;
    try {
      return (await host.request(method, { worktree: env.id, ...asked })) as T | null;
    } catch {
      return null;
    }
  };
  /** The lines places are on, each once, by path then line, each place's word a match in it. */
  const linesAt = async (places: Located[]): Promise<TextMatch[]> => {
    const files = new Map<string, Map<number, Located[]>>();
    for (const place of places) {
      const { path, line } = place;
      const lines = files.get(path) ?? new Map<number, Located[]>();
      files.set(path, lines.set(line, [...(lines.get(line) ?? []), place]));
    }
    const asked = [...files]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, lines]) => ({ path, lines: [...lines.keys()].sort((a, b) => a - b) }));
    // There are places only with a host.
    const read = (await (currentHost() as Host).request('fs.lines', {
      files: asked,
    })) as string[][];
    return asked.flatMap(({ path, lines }, i) => {
      // As edited, where it's open: the places are of that text.
      const edited = documentRead(path)?.text.peek();
      return lines.map((line, j): TextMatch => {
        const text = edited
          ? line < edited.lines
            ? edited.line(line + 1).text
            : ''
          : (read[i]?.[j] as string);
        const found = (files.get(path)?.get(line) as Located[]).sort((a, b) => a.column - b.column);
        const ranges = found.map(({ column: at, length }): [number, number] => {
          if (length !== undefined) return [at, at + length];
          const word = /^[\p{L}\p{N}_$]*/u.exec(text.slice(at)) as RegExpExecArray;
          return [at, at + word[0].length];
        });
        const uses = ranges.map(([, end], k) => usageType(text, end, found[k]?.write === true));
        return { path, line, text, ranges, uses };
      });
    });
  };
  /** The usages of a symbol: the language server's, or else the index's by name. */
  const usagesOf = async (name: string, asked?: Asked) => {
    const precise = await ask('lsp.usages', asked);
    const found = precise ?? (await request('index.usages', { name }));
    return { byName: !precise, lines: found.length === 0 ? [] : await linesAt(found) };
  };
  /** Find Usages: for the Find window, and again for its Rerun. */
  const findUsages = async (name: string, asked: Asked): Promise<Occurrences> => {
    const worktree = (active() as Environment).id;
    const { path, line, column } = asked;
    const symbol = { name, path, line, column };
    const { byName, lines } = await usagesOf(name, asked);
    const others = (recentUsages.get(worktree) ?? []).filter(
      (other) => other.name !== name || other.path !== path,
    );
    recentUsages.set(worktree, [symbol, ...others].slice(0, RECENT_USAGES));
    const tab = `Usages of '${name}'`;
    return {
      worktree,
      tab,
      title: `${tab} in Project${byName ? ', by name' : ''}`,
      matches: lines,
      limited: false,
      noun: ['usage', 'usages'],
      again: () => usagesAgain(symbol),
    };
  };
  /**
   * Find Usages of a file or a folder: where its path is written, by its language server, as an
   * import's is; else the lines with its name, as for a picture, which no server knows the imports
   * of. Links in documents, pages and style sheets, which go to any file, don't tell of those, so
   * they're with them. Not those in it.
   */
  const fileUsages = async (node: FileNode): Promise<Occurrences> => {
    const { path, name, kind } = node;
    const worktree = (active() as Environment).id;
    const outside = (at: { path: string }) => at.path !== path && !at.path.startsWith(`${path}/`);
    const known = ((await ask('lsp.fileUsages', { path })) ?? []).filter(outside);
    const byName = async (): Promise<TextMatch[]> => {
      const query = kind === 'file' ? name : `${name}/`;
      const { matches } = (await (currentHost() as Host).request('search.text', {
        path: worktree,
        query,
        matchCase: true,
        limit: WHOLE_LIMIT,
      })) as { matches: TextMatch[] };
      return matches.filter(outside).map((match) => ({
        ...match,
        uses: match.ranges.map(([, end]) => usageType(match.text, end, false)),
      }));
    };
    const linksOnly = known.every((at) => /\.(md|html?|css|scss|less)$/i.test(at.path));
    const named = known.length === 0 || (linksOnly && !/\.md$/i.test(path));
    const matches = await linesAt(known);
    if (named) {
      const seen = new Set(matches.map((match) => `${match.path}:${String(match.line)}`));
      matches.push(
        ...(await byName()).filter((match) => !seen.has(`${match.path}:${String(match.line)}`)),
      );
      matches.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
    }
    const tab = `Usages of '${name}'`;
    return {
      worktree,
      tab,
      title: `${tab} in Project${named ? ', by name' : ''}`,
      matches,
      limited: false,
      noun: ['usage', 'usages'],
      again: () => fileUsages(node),
    };
  };
  /** Finds a symbol's usages again: from where its name is now, the nearest to where it was. */
  const usagesAgain = async (symbol: FoundSymbol): Promise<Occurrences> => {
    const { name, path } = symbol;
    const doc = await documentFor(path);
    const text = 'error' in doc ? '' : doc.text.peek().toString();
    return findUsages(name, { path, text, ...nearest(text, symbol) });
  };
  /** Show Usages: in a list to choose from. */
  const showUsages = async (name: string, asked?: Asked) => {
    const { byName, lines } = await usagesOf(name, asked);
    await choose(
      `Usages of ${name}`,
      `No usages of ${name}`,
      lines.map(({ path, line, text, ranges }) =>
        choice(
          { path, line, column: (ranges[0] as [number, number])[0] },
          text.trim(),
          byName ? GROUP : null,
        ),
      ),
    );
  };
  /** A list to choose a place from, opening the one chosen. */
  const choose = async (label: string, empty: string, items: Choice[]) => {
    const chosen = await openPicker<Choice>({
      label,
      placeholder: 'Filter',
      position: 'top',
      empty,
      items: (query) => fuzzyFilter(items, query),
    }).result;
    if (chosen) openAt(chosen.at);
  };

  return {
    openAt,
    open,
    /** Whether navigation by name works here: the app, on a real repository. */
    available: () => currentHost() !== undefined && active() !== undefined,

    /** Starts the file's language server, if it has one, so it's ready when asked. */
    opened(path: string, text: string) {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (host && env)
        void host.request('lsp.open', { worktree: env.id, path, text }).catch(() => undefined);
    },

    /** Where the symbol at a place is in its file, from its language server; none without one. */
    usages(asked: Asked): Promise<Usage[] | null> {
      return ask<Usage[]>('lsp.highlights', asked);
    },

    /** What the symbol at a place is, from its file's language server: its hover; none without. */
    documentation(asked: Asked): Promise<Documentation | null> {
      return ask<Documentation>('lsp.hover', asked);
    },

    /**
     * The documentation of the symbol a link in documentation names (`linkedPlace`), from its
     * file's document (unsaved changes too) and language server; none for another link.
     */
    async linkedDocumentation(address: string): Promise<Documentation | null> {
      const place = linkedPlace(address);
      if (!place) return null;
      const doc = await documentFor(place.path);
      if ('error' in doc) return null;
      return ask<Documentation>('lsp.hover', { ...place, text: doc.text.peek().toString() });
    },

    /**
     * Quick Definition: where the symbol at a place is defined, from its file's language server,
     * each declaration's lines as its document has them (unsaved too), in the server's order.
     */
    async quickDefinition(asked: Asked): Promise<QuickDefinition[] | null> {
      const spans =
        (await ask<(Located & { first: number; last: number })[]>('lsp.definitionSpans', asked)) ??
        [];
      // Each from its file's document, unsaved changes too; one whose file can't be read left out.
      const found = await Promise.all(
        spans.map(async (span): Promise<QuickDefinition | undefined> => {
          const doc = await documentFor(span.path);
          if ('error' in doc) return undefined;
          const text = doc.text.peek();
          const at = text.line(span.line + 1).text.slice(span.column);
          return {
            // The name where it's declared: the word at its place.
            name: (/^[\p{L}\p{N}_$]*/u.exec(at) as RegExpExecArray)[0],
            path: span.path,
            text: text.sliceString(text.line(span.first + 1).from, text.line(span.last + 1).to),
            open: () => {
              openAt(span);
            },
          };
        }),
      );
      const definitions = found.filter((each) => each !== undefined);
      return definitions.length === 0 ? null : definitions;
    },

    /** What's called at a place, from its file's language server: Parameter Info; none without. */
    signatures(asked: Asked): Promise<Signatures | null> {
      return ask<Signatures>('lsp.signatures', asked);
    },

    /** Where the name at a place is that Rename renames, from its language server, or why not. */
    renaming(asked: Asked): Promise<Renaming | { refused: string } | null> {
      return ask<Renaming | { refused: string }>('lsp.renaming', asked);
    },

    /**
     * Renames the name at a place everywhere, from its language server: the edits made in each
     * file's document, as one edit undo takes back, and saved, labelled in the Local History as
     * IntelliJ labels it. The files are saved first: the server reads those not open from disk.
     * Says why not, if it can't be (a file that can't be saved first), and which files it couldn't
     * be renamed in.
     */
    async rename(asked: Asked, name: string): Promise<string | undefined> {
      const unsaved = await saveAll().then(
        () => undefined,
        (error: unknown) => (error as Error).message,
      );
      if (unsaved !== undefined) return `Not renamed: ${unsaved}`;
      const answer = await ask<FileEdits[] | { refused: string }>('lsp.rename', {
        ...asked,
        name,
      });
      if (!answer) return 'No language server answered the rename.';
      if ('refused' in answer) return answer.refused;
      const { failed } = await editFiles(answer, 'Rename', saveShared);
      return failed.length > 0
        ? `Not renamed in ${failed.map((f) => `${relative(f.path)}: ${f.error}`).join(', ')}`
        : undefined;
    },

    /**
     * File Structure (structure.tsx) for a file as the editor has it, from its language server,
     * the symbol at the caret highlighted; goes to the one chosen.
     */
    /**
     * Call Hierarchy: the function or method at a place, from its file's language server, and how
     * to ask what calls it and what it calls; why not, without a server or with nothing there.
     */
    async callHierarchy(asked: Asked): Promise<Hierarchy | { refused: string }> {
      const env = active();
      const found = await ask<Call[]>('lsp.prepareCalls', asked);
      if (!env || !found) return { refused: 'No language server answered.' };
      const [root] = found;
      if (!root) return { refused: 'No function or method at the caret.' };
      return {
        of: 'calls',
        worktree: env.id,
        root,
        callers: (call) => ask<Call[]>('lsp.incomingCalls', { path: call.path, item: call.item }),
        callees: (call) => ask<Call[]>('lsp.outgoingCalls', { path: call.path, item: call.item }),
      };
    },

    /**
     * Type Hierarchy: the class or interface at a place (named there, or the one it's in), from its
     * file's language server, and how to ask for its supertypes and subtypes; why not, without one
     * or outside a type.
     */
    async typeHierarchy(asked: Asked): Promise<Hierarchy | { refused: string }> {
      const env = active();
      const found = await ask<TypeItem[]>('lsp.prepareTypes', asked);
      if (!env || !found) return { refused: 'No language server answered.' };
      const [root] = found;
      if (!root) return { refused: 'No class or interface at the caret.' };
      const types = (request: string) => async (type: Call) => {
        const answer = await ask<TypeItem[]>(request, {
          path: type.path,
          line: type.at.line,
          column: type.at.column,
        });
        return answer && answer.map(typeCall);
      };
      return {
        of: 'types',
        worktree: env.id,
        root: typeCall(root),
        supertypes: types('lsp.supertypes'),
        subtypes: types('lsp.subtypes'),
      };
    },

    /**
     * Method Hierarchy: the method at a place (named there, or the one it's in), from its file's
     * language server, in the types from the topmost that has it to its own, and how to ask for a
     * type's subtypes; why not, without one or outside a method.
     */
    async methodHierarchy(asked: Asked): Promise<Hierarchy | { refused: string }> {
      const env = active();
      const found = await ask<MethodItem[]>('lsp.prepareMethod', asked);
      if (!env || !found) return { refused: 'No language server answered.' };
      const [first] = found;
      if (!first) return { refused: 'No method at the caret.' };
      const { method } = first;
      const chain = found.map(methodCall);
      return {
        of: 'methods',
        worktree: env.id,
        root: chain[0] as Call,
        method,
        chain,
        subtypes: async (type) => {
          const { line, column } = type.at;
          const asking = { path: type.path, line, column, method };
          const answer = await ask<MethodItem[]>('lsp.methodSubtypes', asking);
          return answer && answer.map(methodCall);
        },
      };
    },

    /** A file's symbols, as its editor has it, from its language server; null without one. */
    structure(path: string, text: string): Promise<FileSymbol[] | null> {
      return ask<FileSymbol[]>('lsp.structure', { path, text });
    },

    /** What a file's types have from their bases, as its editor has it; null without a server. */
    inherited(path: string, text: string): Promise<Inherited[] | null> {
      return ask<Inherited[]>('lsp.inherited', { path, text });
    },

    /**
     * File Structure; `again` says whether a key is its own, which Inherited members takes;
     * `committed` is the file as last committed, let go of as the popup closes.
     */
    async fileStructure(
      path: string,
      text: string,
      caret: Position,
      again?: (event: KeyboardEvent) => boolean,
      committed?: { text: () => string | undefined; dispose: () => void },
    ): Promise<void> {
      const changes = computed(() => changesSince(committed?.text(), text));
      const symbols = await ask<FileSymbol[]>('lsp.structure', { path, text });
      const chosen = await openStructure(
        path.split('/').at(-1) as string,
        symbols,
        caret,
        () => ask<Inherited[]>('lsp.inherited', { path, text }),
        again,
        () => changes.get(),
      );
      committed?.dispose();
      if (chosen) openAt({ path: chosen.inherited?.path ?? path, ...chosen.at });
    },

    /**
     * What formats a file as the editor has it, or the part from `from` to `to`: a plugin's text for
     * it (Prettier's), or its language server's edits, indented with `indent`; why not, if it won't.
     */
    async format(
      file: { path: string; text: string },
      indent: Indent,
      tabSize: number,
      range?: { from: Position; to: Position },
    ): Promise<FormatEdit[] | { text: string } | { refused: string }> {
      const own = await reformatted(file, range);
      if (own) return own;
      // LSP's tabSize is the indent's, in spaces; a tab's with tabs.
      const answer = await ask<FormatEdit[] | { refused: string }>('lsp.format', {
        ...file,
        tabSize: indent.tabs ? tabSize : indent.size,
        insertSpaces: !indent.tabs,
        ...range,
      });
      return answer ?? { refused: 'No language server answered.' };
    },

    /** What Generate asks of a class (generate.tsx); null without a server. */
    generating<T>(method: string, params: object): Promise<T | null> {
      return ask<T>(method, params);
    },

    /** The edits that organize a file's imports, from its language server; why not, if none. */
    async organizeImports(file: {
      path: string;
      text: string;
    }): Promise<FormatEdit[] | { refused: string }> {
      const answer = await ask<FormatEdit[]>('lsp.organizeImports', file);
      return answer ?? { refused: 'No language server answered.' };
    },

    /** What can go at a place, from its file's language server; none without one. */
    async completions(asked: Asked, matching: boolean): Promise<CompletionList | null> {
      // All of it where the type expected can't be told, or nothing's of it.
      const found = matching ? await ask<CompletionList>('lsp.smartCompletions', asked) : null;
      return found ?? ask<CompletionList>('lsp.completions', asked);
    },

    /** A completion's other edits (an import) and documentation, from the server that gave it. */
    async completionDetails(path: string, item: CompletionItem): Promise<CompletionDetails | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      try {
        return (await host.request('lsp.completionDetails', {
          worktree: env.id,
          path,
          item: item.resolve,
        })) as CompletionDetails | null;
      } catch {
        return null;
      }
    },

    /** A file's gutter markers, from its language server; none without one. */
    async markers(path: string, text: string): Promise<Marked[] | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      try {
        return (await host.request('lsp.markers', { worktree: env.id, path, text })) as
          Marked[] | null;
      } catch {
        return null;
      }
    },

    /**
     * A file's code vision: its definitions' usages, from its language server, and their authors,
     * from its blame (none for a file git doesn't have), each asked for only when it's of `kinds`.
     * Nothing without a server.
     */
    async codeVision(
      path: string,
      text: string,
      kinds: readonly VisionKind[],
    ): Promise<Vision[] | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      const [definitions, blame] = await Promise.all([
        host
          .request('lsp.codeVision', {
            worktree: env.id,
            path,
            text,
            usages: kinds.includes('usages'),
          })
          .catch(() => null) as Promise<Definition[] | null>,
        // The editor's path as it is: git takes it, absolute, and fails for one outside the
        // repository (measured), leaving no author.
        kinds.includes('author')
          ? (host
              .request('git.blame', { path: env.id, file: path, contents: text, ...inChosen(path) })
              .catch(() => null) as Promise<Blame | null>)
          : null,
      ]);
      return definitions && visionOf(definitions, blame, text);
    },

    /** A file's inlay hints of these kinds, from its language server; none without one. */
    async inlays(path: string, text: string, kinds: readonly InlayKind[]): Promise<Inlay[] | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      try {
        const found = (await host.request('lsp.inlays', { worktree: env.id, path, text })) as
          Inlay[] | null;
        return found && found.filter(({ kind }) => kinds.includes(kind));
      } catch {
        return null;
      }
    },

    /** Where a file folds, from its language server; none without one, and its grammar's then. */
    async folds(path: string, text: string): Promise<Fold[] | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      try {
        return (await host.request('lsp.folds', { worktree: env.id, path, text })) as Fold[] | null;
      } catch {
        return null;
      }
    },

    /** A file's errors and warnings, from its language server and its linter; none without them. */
    async problems(path: string, text: string, soFar: SoFar): Promise<readonly Problem[] | null> {
      const env = active();
      const host = env ? hostFor(env.id) : undefined;
      if (!env || !host) return null;
      const file = { worktree: env.id, path, text };
      const server = host.request('lsp.problems', file).catch(() => null);
      return withLinter(host.request.bind(host), file, server as Promise<Problem[] | null>, soFar);
    },

    /** Whether anything can be done at the caret, `others` too: the bulb's question. */
    async hasContextActions(asked: Asked, others: readonly ContextAction[] = []): Promise<boolean> {
      if (others.length > 0 || lintActions(asked).length > 0) return true;
      return ((await ask<ContextAction[]>('lsp.contextActions', asked)) ?? []).length > 0;
    },

    /**
     * What can be done at the caret, from the file's language server, listed below it, as
     * IntelliJ's Show Context Actions (Alt+Enter). The one chosen is made in the document, as an
     * edit undo takes back, and the editor has the focus again.
     */
    async contextActions(
      asked: Asked,
      caret: Pick<Element, 'getBoundingClientRect'>,
      doc: EditorDocument,
      /** What else can be done there, last: a typo's. */
      others: readonly ContextAction[] = [],
    ) {
      const before = doc.text.peek();
      const found = (await ask<ContextAction[]>('lsp.contextActions', asked)) ?? [];
      const actions: ContextAction[] = [...found, ...lintActions(asked), ...others];
      // Made in the text it was found for: the server's places are in it.
      const action = await chooseAction(actions, caret);
      if (action && 'run' in action) action.run();
      else if (action && doc.text.peek() === before) {
        const offset = (at: Position) => before.line(at.line + 1).from + at.column;
        doc.edit(
          action.edits.map((e) => ({
            from: offset(e.from),
            to: offset(e.to),
            insert: e.text,
          })),
        );
      }
      focusing.set(asked.path, {});
    },

    /** Goes where a gutter marker says: there, or to the one chosen of several. */
    async goToMarked(mark: Mark) {
      const { targets, name, kind } = mark as Marked;
      if (targets.length === 1) {
        openAt(targets[0] as Located);
        return;
      }
      await choose(`${MARKED[kind]} ${name}`, `None found`, targets.map(typed));
    },

    /**
     * Go to Super Method, as IntelliJ's `GotoSuperMethod`: where the gutter's up marker of the
     * innermost member or type around the caret goes (what it implements or overrides); nothing
     * where none has one.
     */
    async goToSuperMethod(asked: Asked) {
      const { path, text, line, column } = asked;
      const [symbols, marks] = await Promise.all([
        ask<FileSymbol[]>('lsp.structure', { path, text }),
        this.markers(path, text),
      ]);
      const before = (a: Position, b: Position) =>
        a.line < b.line || (a.line === b.line && a.column <= b.column);
      const caret = { line, column };
      // The symbols around the caret, the outermost first.
      const around: FileSymbol[] = [];
      let level = symbols ?? [];
      for (;;) {
        const inside = level.find((s) => before(s.from, caret) && before(caret, s.to));
        if (!inside) break;
        around.push(inside);
        level = inside.children;
      }
      const up = (s: FileSymbol) =>
        marks?.find(
          (m) => m.line === s.at.line && (m.kind === 'implements' || m.kind === 'overrides'),
        );
      const mark = around
        .reverse()
        .map(up)
        .find((m) => m !== undefined);
      if (mark) await this.goToMarked(mark);
    },

    /**
     * Next Method (`down`) and Previous Method, as IntelliJ's `MethodDown` and `MethodUp`
     * (`MethodUpDownUtil`, read from its source): the caret to the name of the nearest symbol of
     * the file's structure, any of them, on a line after the caret's (or before it); none without.
     */
    async goToMethod(asked: Asked, down: boolean) {
      const { path, text, line } = asked;
      const symbols = (await ask<FileSymbol[]>('lsp.structure', { path, text })) ?? [];
      const all = (list: FileSymbol[]): Position[] =>
        list.flatMap((symbol) => [symbol.at, ...all(symbol.children)]);
      const places = all(symbols).sort((a, b) => a.line - b.line || a.column - b.column);
      const to = down ? places.find((p) => p.line > line) : places.findLast((p) => p.line < line);
      // Scrolled as IntelliJ's: `CENTER_DOWN` (`CENTER_UP` for Previous Method).
      if (to) openAt({ path, ...to }, true, down ? 'centerDown' : 'centerUp');
    },

    /** Whether the word at a place has a definition to go to: its server's, or a name's match. */
    async hasDefinition(name: string, asked: Asked): Promise<boolean> {
      const precise = await ask('lsp.definitions', asked);
      if (precise) return precise.length > 0;
      try {
        return (await request('index.definitions', { name })).length > 0;
      } catch {
        return false;
      }
    },

    async goToDefinition(name: string, asked?: Asked) {
      const precise = await ask('lsp.definitions', asked);
      if (precise) {
        if (declaredAt(precise, name, asked)) await showUsages(name, asked);
        else if (precise.length === 1) openAt(precise[0] as Located);
        else {
          await choose(
            `Definitions of ${name}`,
            `Cannot find declaration to go to`,
            // Each named by what's declared there: a class and its constructor told apart.
            precise.map((d) => choice(d, d.name ?? name, null)),
          );
        }
        return;
      }
      const found = await request('index.definitions', { name });
      if (declaredAt(found, name, asked)) await showUsages(name, asked);
      else if (found.length === 1) openAt(found[0] as Located);
      else {
        await choose(
          `Definitions of ${name}`,
          `No definition named ${name}`,
          found.map((d) => choice(d, d.name ?? name)),
        );
      }
    },

    /**
     * Go to Implementation(s), as IntelliJ's `GotoImplementation`: the language server's one
     * implementation, or a list of several; with none, IntelliJ's words.
     */
    async goToImplementation(name: string, asked: Asked) {
      const found = (await ask('lsp.implementations', asked)) ?? [];
      if (found.length === 1) {
        openAt(found[0] as Located);
        return;
      }
      // IntelliJ's words (CodeInsightBundle's goto.implementation).
      await choose(
        `Choose Implementation of ${name} (${String(found.length)} found)`,
        'No implementations found',
        found.map(typed),
      );
    },

    /**
     * Go to Type Declaration, as IntelliJ's `GotoTypeDeclaration`: where the type of the symbol is
     * declared, from its language server, or a list of several; nothing with none, as IntelliJ's.
     */
    async goToTypeDeclaration(name: string, asked: Asked) {
      const found = (await ask('lsp.typeDefinitions', asked)) ?? [];
      if (found.length === 0) return;
      if (found.length === 1) {
        openAt(found[0] as Located);
        return;
      }
      // IntelliJ's title (CodeInsightBundle's choose.type.popup.title).
      await choose('Choose Type', '', found.map(typed));
    },

    showUsages,

    findUsages,
    fileUsages,

    /** Recent Find Usages: the last symbols whose usages were found, to find them again. */
    async recentUsages(): Promise<Occurrences | undefined> {
      const worktree = (active() as Environment).id;
      const chosen = await openPicker<PickerItem & { of: FoundSymbol }>({
        label: 'Recent Find Usages',
        placeholder: 'Filter',
        position: 'top',
        empty: 'No usages found yet',
        items: (query) =>
          fuzzyFilter(
            (recentUsages.get(worktree) ?? []).map((of) => ({
              label: of.name,
              detail: relative(of.path),
              icon: () => fileIcon(of.path),
              of,
            })),
            query,
          ),
      }).result;
      return chosen && usagesAgain(chosen.of);
    },
  };
}
