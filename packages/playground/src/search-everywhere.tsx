// Search Everywhere, as IntelliJ's (double Shift): one popup with tabs along its top, each searching
// one kind: Classes and Symbols through the host's index, Files by name, Actions (the commands),
// and Text through ripgrep. All lists the first few of each but Text, under their kind's header,
// with "… more" after a kind that has more, which shows more of it.
// Tab and Shift+Tab move between the tabs. The highlighted result's file shows below, at its place.
// Go to File, Go to Class, Go to Symbol and Find Action open it on their own tab, as IntelliJ's do.

import { ModifierTaps } from '@cerebro-ide/commands';
import { effect, signal, untracked } from '@cerebro-ide/reactive';
import { languageName } from '@cerebro-ide/ui-editor';
import { fuzzyFilter, openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import { active, hostFor } from './environments.js';
import { choiceOf, placeOf, Preview, SEARCH_DELAY, type Place, type TextMatch } from './find.js';
import { icon } from './icons.js';
import { placed } from './links.js';
import { endingsLeftOut, listed, SearchFilter } from './search-filter.js';

export type SearchTab = 'all' | 'classes' | 'files' | 'symbols' | 'actions' | 'text';

const TABS: readonly { id: SearchTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'classes', label: 'Classes' },
  { id: 'files', label: 'Files' },
  { id: 'symbols', label: 'Symbols' },
  { id: 'actions', label: 'Actions' },
  { id: 'text', label: 'Text' },
];

/** The kinds of definitions the Classes tab lists: types, as IntelliJ's for TypeScript. */
export const CLASS_KINDS = ['class', 'interface', 'enum', 'type'];

/** How many of each kind All lists. */
export const ALL_LIMIT = 8;
/** How many more of a kind All lists for its "… more": IntelliJ's (`SearchEverywhereUI`). */
export const MORE = 15;

/** A result: what choosing it does, and the place its preview shows, if it has one. */
export type Result = PickerItem & {
  run: () => void;
  at?: Place;
  /** An action's, as the Keymap page has them: one typed in full lists it first. */
  abbreviations?: readonly string[];
};

export interface SearchSources {
  /** The project's files, for the query to filter. */
  files: () => readonly Result[];
  /** What's in the project's folder and isn't its file (ignored, as dependencies are): asked for. */
  others: () => Promise<readonly Result[]>;
  /** The files opened lately, most recent first: what Files and All show before anything's typed. */
  recent: () => readonly Result[];
  /**
   * The commands, as they are when the popup opens: what had the focus before it, as IntelliJ's
   * Find Action takes its context from (`GotoActionModel`), not its own search field.
   */
  actions: () => readonly Result[];
  /** The settings found for a query, as they are now. */
  settings: (query: string) => readonly Result[];
  /** Opens a file at a place. */
  open: (at: Place) => void;
  /** Has what's opened next open in the split at the right: IntelliJ's Open In Right Split. */
  toRight: () => void;
}

/** A definition as the host's index gives it. */
interface Definition {
  name: string;
  kind: string;
  path: string;
  line: number;
  column: number;
}

/** Results under a header, or not (a tab of one kind has none). */
function grouped(results: readonly Result[], group: string | undefined): Result[] {
  return results.map((result) => {
    const copy = { ...result };
    delete copy.group;
    return group === undefined ? copy : { ...copy, group };
  });
}

/**
 * Opens Search Everywhere on a tab. Double Shift while it's open includes the non-project items, or
 * leaves them out, as IntelliJ's.
 */
export async function searchEverywhere(
  sources: SearchSources,
  start: SearchTab,
  typed = '',
): Promise<void> {
  const tab = signal(start);
  /** Whether the non-project items are included: off each time, as IntelliJ's (a claim). */
  const including = signal(false);
  const others = signal<readonly Result[]>([]);
  /** Whether what's chosen opens in the split at the right: chosen with Shift+Enter. */
  let right = false as boolean;
  /** Files alone: the index has the project's definitions. */
  const hasOthers = () => tab.get() === 'all' || tab.get() === 'files';
  const toggle = () => {
    including.set(!including.peek());
    // Read each time, as they're many and seldom looked for.
    if (including.peek()) {
      sources.others().then(
        (found) => {
          others.set(found);
        },
        (error: unknown) => {
          console.error('Listing the non-project files failed', error);
        },
      );
    }
  };
  const query = signal(typed);
  const classes = signal<Result[]>([]);
  const symbols = signal<Result[]>([]);
  const text = signal<Result[]>([]);
  const actions = sources.actions();
  const worktree = active()?.id;
  const host = worktree === undefined ? undefined : hostFor(worktree);
  const relative = (path: string) =>
    worktree !== undefined && path.startsWith(`${worktree}/`)
      ? path.slice(worktree.length + 1)
      : path;
  const definition = (d: Definition): Result => {
    const at = { path: d.path, line: d.line, column: d.column, end: d.column + d.name.length };
    return {
      label: d.name,
      detail: `${relative(d.path)}:${String(d.line + 1)}`,
      shortcut: d.kind,
      icon: () => icon('structure'),
      at,
      run: () => {
        sources.open(at);
      },
    };
  };
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Asks the host for what the tab shows, for the query; only the latest answer counts. */
  const search = () => {
    clearTimeout(timer);
    const asked = ++latest;
    const q = query.peek();
    const shown = tab.peek();
    classes.set([]);
    symbols.set([]);
    text.set([]);
    if (!host || worktree === undefined || q.trim() === '') return;
    const index = (target: typeof classes, kinds?: string[]) => {
      // As All's are the kinds', each tab's filter is its own.
      const without = shown === 'classes' || shown === 'symbols' ? endingsLeftOut(shown) : [];
      const asking = {
        worktree,
        query: q,
        ...(kinds ? { kinds } : {}),
        ...(without.length > 0 ? { without } : {}),
      };
      void host.request('index.symbols', asking).then(
        (found) => {
          if (asked === latest) target.set((found as Definition[]).map(definition));
        },
        () => undefined,
      );
    };
    if (shown === 'all' || shown === 'classes') index(classes, CLASS_KINDS);
    if (shown === 'all' || shown === 'symbols') index(symbols);
    if (shown === 'text') {
      // As Find in Files: after typing pauses.
      timer = setTimeout(() => {
        void host.request('search.text', { path: worktree, query: q }).then(
          (found) => {
            if (asked !== latest) return;
            text.set(
              (found as { matches: TextMatch[] }).matches.map((match): Result => {
                const at = placeOf(match);
                return {
                  ...choiceOf(match),
                  at,
                  run: () => {
                    sources.open(at);
                  },
                };
              }),
            );
          },
          () => undefined,
        );
      }, SEARCH_DELAY);
    }
  };
  /** How many times each kind's "… more" was chosen in All, for this query. */
  const mores = signal<Readonly<Record<string, number>>>({});
  /** A kind's first results in All, under its header, and "… more" when it has more. */
  const some = (results: readonly Result[], group: string): Result[] => {
    const limit = ALL_LIMIT + MORE * (mores.get()[group] ?? 0);
    const shown = grouped(results.slice(0, limit), group);
    if (results.length <= limit) return shown;
    // Never run: choosing it lists more, and the popup stays open.
    const more = {
      label: '\u2026 more',
      group,
      more: () => {
        const was = mores.peek();
        right = false;
        mores.set({ ...was, [group]: (was[group] ?? 0) + 1 });
      },
    } as Result;
    return [...shown, more];
  };
  /**
   * The files, opened at the line written after the name if there is one (`a.ts:12`, as tools and
   * agents write a place); found by their whole path too.
   */
  const files = (q: string): readonly Result[] => {
    if (q.trim() === '') return sources.recent();
    const { name, place } = placed(relative(q.trim()));
    // Its line about to be typed.
    const asked = name.replace(/:$/, '');
    const found = [
      ...fuzzyFilter(sources.files(), asked),
      // After the project's, however well they match.
      ...(including.get() ? fuzzyFilter(others.get(), asked) : []),
    ];
    if (!place) return found;
    return found.map((file) => {
      if (!file.at) return file;
      const at = { path: file.at.path, ...place };
      return {
        ...file,
        at,
        run: () => {
          sources.open(at);
        },
      };
    });
  };
  /** The actions, then the settings: Find Action's, as IntelliJ's. */
  const doing = (q: string) => {
    const hits = abbreviated(q);
    const rest = fuzzyFilter(actions, q).filter((action) => !hits.includes(action));
    return [...hits, ...rest, ...sources.settings(q)];
  };
  /** The actions with the abbreviation typed: All's Top Hit, as IntelliJ's. */
  const abbreviated = (q: string) => {
    const word = q.trim().toLowerCase();
    return actions.filter((a) => a.abbreviations?.some((w) => w.toLowerCase() === word));
  };
  const items = (q: string): Result[] => {
    switch (tab.get()) {
      case 'classes':
        return classes.get();
      case 'files':
        return grouped(
          files(q).filter(({ label }) => listed('files', languageName(label))),
          undefined,
        );
      case 'symbols':
        return symbols.get();
      case 'actions':
        return grouped(doing(q), undefined);
      case 'text':
        return text.get();
      case 'all': {
        const typed = q.trim() !== '';
        // Classes are symbols too: listed once, as classes.
        // A symbol's shortcut is its kind.
        const others = symbols.get().filter((s) => !CLASS_KINDS.includes(s.shortcut as string));
        return [
          ...grouped(abbreviated(q), 'Top Hit'),
          ...(listed('all', 'Classes') ? some(classes.get(), 'Classes') : []),
          ...(listed('all', 'Files') ? some(files(q), typed ? 'Files' : 'Recent Files') : []),
          ...(listed('all', 'Symbols') ? some(others, 'Symbols') : []),
          ...(typed && listed('all', 'Actions') ? some(doing(q), 'Actions') : []),
        ];
      }
    }
  };
  const select = (to: SearchTab) => {
    tab.set(to);
    mores.set({});
    search();
  };
  // The picker reports a query as it changes: a text it starts with is asked for here.
  if (typed !== '') search();
  // Its own, as a popup's keys don't get to the app's.
  const taps = new ModifierTaps();
  const onKeyUp = (event: KeyboardEvent) => {
    if (taps.keyup(event) === 'Shift Shift' && hasOthers()) toggle();
  };
  window.addEventListener('keyup', onKeyUp);
  const open = (results: readonly Result[]) => {
    if (right && results[0]?.at) sources.toRight();
    for (const result of results) result.run();
  };
  // Asked again as its filter changes: the host leaves them out before it cuts the list.
  let filtered: string | undefined;
  const refiltering = effect(() => {
    const now = [...endingsLeftOut('classes'), '', ...endingsLeftOut('symbols')].join();
    if (filtered !== undefined && now !== filtered) untracked(search);
    filtered = now;
    return undefined;
  });
  const chosen = await openPicker<Result>({
    label: 'Search Everywhere',
    query: typed,
    placeholder: 'Search everywhere',
    position: 'top',
    width: 800,
    empty: 'Nothing found',
    ad: 'Press Shift+Enter to open in the right split',
    header: () => [
      ...TABS.map(({ id, label }) => (
        <button
          type="button"
          role="tab"
          class="playground-find__scope"
          aria-selected={() => String(tab.get() === id)}
          on:mousedown={(event) => {
            // Keeps the focus in the search field.
            event.preventDefault();
          }}
          on:click={() => {
            select(id);
          }}
        >
          {label}
        </button>
      )),
      <label
        class="playground-checkbox playground-search__others"
        hidden={() => !hasOthers()}
        on:mousedown={(event) => {
          event.preventDefault();
        }}
        on:click={(event) => {
          // Not the checkbox's own click, which would take the focus.
          event.preventDefault();
          toggle();
        }}
      >
        <input type="checkbox" tabIndex={-1} checked={() => including.get()} />
        Include non-project items
      </label>,
      <SearchFilter tab={() => tab.get()} />,
    ],
    items,
    preview: (item) => (item?.at ? <Preview at={item.at} /> : null),
    onQueryChange: (q) => {
      query.set(q);
      mores.set({});
      search();
    },
    onKey: (event) => {
      taps.keydown(event);
      right = event.key === 'Enter' && event.shiftKey;
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return false;
      const at = TABS.findIndex((t) => t.id === tab.peek());
      const next = TABS[
        (at + (event.shiftKey ? TABS.length - 1 : 1)) % TABS.length
      ] as (typeof TABS)[number];
      select(next.id);
      return true;
    },
    // Files and places: an action runs alone.
    several: {
      can: (item) => item.at !== undefined,
      run: open,
    },
  }).result;
  refiltering.dispose();
  window.removeEventListener('keyup', onKeyUp);
  clearTimeout(timer);
  if (chosen) open([chosen]);
}
