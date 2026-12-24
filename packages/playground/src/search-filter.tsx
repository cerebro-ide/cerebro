// Search Everywhere's filter, as WebStorm's: a button at its tabs' end opens a list of what the tab
// lists, each checked or not: the kinds in All, the files' types in Files, and the languages in
// Classes and Symbols. Its choices are kept.

import { signal } from '@cerebro-ide/reactive';
import { languages } from '@cerebro-ide/ui-editor';
import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import { icon } from './icons.js';

/** What each tab that has a filter can leave out. */
const CHOICES = {
  all: ['Classes', 'Files', 'Symbols', 'Actions'],
  files: languages().map(({ name }) => name),
  // Those the index has some of (its languages.ts).
  classes: ['JavaScript', 'Python', 'TypeScript', 'TypeScript JSX'],
  symbols: [
    'CSS',
    'JavaScript',
    'Less',
    'Python',
    'SCSS',
    'Shell Script',
    'TypeScript',
    'TypeScript JSX',
  ],
};

export type FilteredTab = keyof typeof CHOICES;

const KEY = 'cerebro.search.filter';

/** What's left out of each tab, as it's kept: nothing where it can't be read. */
export function readLeftOut(): Record<FilteredTab, readonly string[]> {
  const kept = (): Partial<Record<FilteredTab, unknown>> | null => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '{}') as object | null;
    } catch {
      // Unreadable: nothing's left out.
      return null;
    }
  };
  const found = kept();
  // Only what there is to choose: another could never be brought back.
  const of = (tab: FilteredTab) => {
    const names: unknown = found?.[tab];
    return Array.isArray(names)
      ? CHOICES[tab].filter((name) => (names as unknown[]).includes(name))
      : [];
  };
  return { all: of('all'), files: of('files'), classes: of('classes'), symbols: of('symbols') };
}

const leftOut = signal(readLeftOut());

function leaveOut(tab: FilteredTab, names: readonly string[]): void {
  leftOut.set({ ...leftOut.peek(), [tab]: names });
  try {
    localStorage.setItem(KEY, JSON.stringify(leftOut.peek()));
  } catch {
    // Not kept: it applies until the page is reloaded.
  }
}

/** Whether a tab lists this kind, or files of this type. Read reactively. */
export const listed = (tab: FilteredTab, name: string): boolean =>
  !leftOut.get()[tab].includes(name);

/** How the names end of the files a tab leaves out (`.py`). Read reactively. */
export const endingsLeftOut = (tab: 'classes' | 'symbols'): string[] =>
  languages()
    .filter(({ name }) => !listed(tab, name))
    .flatMap(({ extensions }) => extensions.map((extension) => `.${extension}`));

/** The filter's button, lit while it leaves something out; hidden on a tab without one. */
export function SearchFilter(props: { tab: () => string }): Node {
  const filtered = (): FilteredTab | undefined => {
    const tab = props.tab();
    return tab in CHOICES ? (tab as FilteredTab) : undefined;
  };
  const open = (tab: FilteredTab, button: HTMLElement) => {
    const names = CHOICES[tab];
    const out = () => leftOut.get()[tab];
    void openPicker({
      label: 'Filter',
      placeholder: 'Filter',
      width: 260,
      position: { below: button },
      owner: button,
      toolbar: () =>
        (
          [
            ['All', () => []],
            ['None', () => names],
            ['Invert', () => names.filter((name) => !out().includes(name))],
          ] as const
        ).map(([label, next]) => (
          <button
            type="button"
            class="playground-find__scope"
            on:mousedown={(event) => {
              // Keeps the focus in the search field.
              event.preventDefault();
            }}
            on:click={() => {
              leaveOut(tab, next());
            }}
          >
            {label}
          </button>
        )),
      items: (query) =>
        fuzzyFilter(
          names.map((name) => {
            const checked = !out().includes(name);
            return {
              label: name,
              ...(checked ? { icon: () => icon('check') } : {}),
              option: {
                checked,
                run: () => {
                  leaveOut(tab, checked ? [...out(), name] : out().filter((n) => n !== name));
                },
              },
            };
          }),
          query,
        ),
    });
  };
  return (
    <button
      type="button"
      class="playground-find__option playground-search__filter"
      aria-label="Filter"
      title="Filter"
      hidden={() => filtered() === undefined}
      aria-pressed={() => {
        const tab = filtered();
        return String(tab !== undefined && leftOut.get()[tab].length > 0);
      }}
      on:mousedown={(event) => {
        event.preventDefault();
      }}
      on:click={(event) => {
        // Hidden on a tab without one.
        open(filtered() as FilteredTab, event.currentTarget as HTMLElement);
      }}
    >
      {icon('filter')}
    </button>
  );
}
