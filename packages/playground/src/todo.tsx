// The TODO tool window, as WebStorm's (its documentation, "TODO tool window"): the TODO comments
// (`todosIn`) of the project, of the file open, or of the files changed since the last commit, its
// Current Changelist: what an agent left to do is there. The lines are the Find window's tree, with
// its Group By and Preview Source, and Next and Previous Occurrence step through them. Filter TODO
// Items shows those of one word alone.
//
// The host finds the files with the words in them, and the comments are found here, by the editor's
// parsers. Read again while the window shows, as others write the files; a file's parsed again only
// when its text is another.

import { onCleanup } from '@cerebro-ide/jsx';
import { computed, effect, signal, untracked } from '@cerebro-ide/reactive';
import { todoPattern, todosIn } from '@cerebro-ide/ui-editor';
import { ToolTabs } from '@cerebro-ide/ui-layout';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Change } from './changes.js';
import { documentFor } from './documents.js';
import { active, gitRepository, hostFor, type Host } from './environments.js';
import type { TextMatch } from './find.js';
import { groupedBy, Results, type OpenLine } from './find-window.js';
import { todosFound, todoWords } from './todo-words.js';

type TodoTab = 'project' | 'file' | 'changes';

/** WebStorm's tabs; its Current Changelist is Changes, as the Commit window's list. */
const TABS: readonly [TodoTab, string][] = [
  ['project', 'Project'],
  ['file', 'Current File'],
  ['changes', 'Changes'],
];
const chosen = signal<TodoTab>('project');
/** The tab shown: a folder that's no repository has no changes. */
const shownTab = (): TodoTab =>
  chosen.get() === 'changes' && !gitRepository.get() ? 'project' : chosen.get();

/** The window's tabs, in its header. */
export function TodoTabs() {
  return (
    <ToolTabs
      tabs={() =>
        TABS.filter(([id]) => id !== 'changes' || gitRepository.get()).map(([id, title]) => ({
          id,
          title,
          active: id === shownTab(),
          select: () => {
            chosen.set(id);
          },
        }))
      }
    />
  );
}

/** The word chosen in Filter TODO Items; none, every word's are shown. */
const filter = signal<string | undefined>(undefined);
/** The word filtered by, while it's still one of the words. */
const onlyWord = () => todoWords.get().find((word) => word === filter.get());

/** Filter TODO Items' menu, from the button in the window's header. */
export const TODO_FILTER = 'todo/filter';

/** Filter TODO Items: every word's, or one's, WebStorm's filters by its patterns; and the words. */
export function setupTodos({ commands, menus }: Pick<MenuServices, 'commands' | 'menus'>): void {
  const word = (c: unknown) => (c as { word?: string } | undefined)?.word;
  commands.register({
    id: 'todo.filter',
    label: 'Show All',
    // The menu's alone, which says which word.
    enabled: (c) => c !== undefined,
    checked: (c) => onlyWord() === word(c),
    run: (c) => {
      filter.set(word(c));
    },
  });
  menus.contribute({
    menu: TODO_FILTER,
    item: () => [
      { command: 'todo.filter', context: {} },
      ...todoWords.get().map((w) => ({ command: 'todo.filter', label: w, context: { word: w } })),
    ],
    group: 'a',
  });
  menus.contribute({
    menu: TODO_FILTER,
    item: { command: 'file.settings', label: 'Edit Words', context: { page: 'editor/todo' } },
    group: 'b',
  });
}

/** How often the files are read again while the window shows, in ms. */
export const TODO_REFRESH = 5000;
/** How long the current file's text stays as it is before it's read again, in ms. */
export const TODO_SETTLE = 300;

interface Found {
  matches: readonly TextMatch[];
  limited: boolean;
}

/** A file's TODOs, each a row: one of several lines reads on in it, what ends its comment left out. */
const matchesOf = (path: string, text: string): TextMatch[] =>
  todosIn(path, text, todosFound()).map((todo) => {
    const [from, to] = todo.range;
    if (todo.rest.length === 0)
      return { path, line: todo.line, text: todo.text, ranges: [[from, to]] };
    const whole = [todo.text.slice(0, to), ...todo.rest].join(' ');
    return { path, line: todo.line, text: whole, ranges: [[from, whole.length]] };
  });

/** The project's TODOs, or its changed files', each reading keeping what's parsed for the next. */
function reader(host: Host, worktree: string, tab: 'project' | 'changes') {
  let parsed = new Map<string, { text: string; matches: TextMatch[] }>();
  return async (): Promise<Found> => {
    const [read, changes] = (await Promise.all([
      host.request('search.todos', { path: worktree, words: todoWords.peek() }),
      tab === 'changes' ? host.request('git.changes', { path: worktree }) : undefined,
    ])) as [{ files: { path: string; text: string }[]; limited: boolean }, Change[] | undefined];
    const changed = changes && new Set(changes.map((change) => `${worktree}/${change.path}`));
    const now: typeof parsed = new Map();
    for (const { path, text } of read.files) {
      if (changed?.has(path) === false) continue;
      const kept = parsed.get(path);
      if (kept?.text === text) {
        now.set(path, kept);
        continue;
      }
      now.set(path, { text, matches: matchesOf(path, text) });
      // The page goes on between two files.
      await new Promise((resolve) => setTimeout(resolve));
    }
    parsed = now;
    return { matches: [...now.values()].flatMap(({ matches }) => matches), limited: read.limited };
  };
}

export function TodoView(props: {
  /** The active editor's file. Read reactively. */
  file: () => string | undefined;
  open: OpenLine;
}) {
  return (
    <div class="playground-occurrences">
      {() => {
        const env = active();
        const host = env && hostFor(env.id);
        if (!env || !host) {
          return <p class="playground-project__empty">TODO items show in the desktop app.</p>;
        }
        const tab = shownTab();
        const file = tab === 'file' ? props.file() : undefined;
        if (tab === 'file' && file === undefined) {
          return <p class="playground-project__empty">Open a file to see its TODO items</p>;
        }
        const by = groupedBy();
        // Looked for anew once they're other words.
        todoWords.get();
        const found = signal<Found | undefined>(undefined);
        let last: string | undefined;
        /** Shown only as it changes, and not once another tab or worktree shows. */
        let shown = true;
        const show = (next: Found) => {
          const now = JSON.stringify(next);
          if (!shown || now === last) return;
          last = now;
          found.set(next);
        };
        onCleanup(() => {
          shown = false;
        });
        untracked(() => {
          if (tab === 'file') followFile(file as string, show);
          else follow(reader(host, env.id, tab), show);
        });
        const matches = computed(() => {
          const all = found.get()?.matches;
          const word = onlyWord();
          if (!all || word === undefined) return all;
          const starts = todoPattern([word]);
          return all.filter(({ text, ranges }) =>
            ranges.some(([from]) => starts.exec(text.slice(from))?.index === 0),
          );
        });
        // The tree's made once, and follows what's found.
        const count = computed(() => Math.min(matches.get()?.length ?? -1, 1));
        return () => {
          const kind = onlyWord() ?? 'TODO';
          if (count.get() < 0)
            return <p class="playground-project__empty">Looking for TODO items…</p>;
          if (count.get() === 0) {
            return <p class="playground-project__empty">{`No ${kind} items found`}</p>;
          }
          return untracked(() => (
            <Results
              window="todo"
              worktree={env.id}
              label="TODO"
              matches={() => matches.get() as readonly TextMatch[]}
              limited={() => (found.get() as Found).limited}
              title={(items) => `Found ${items}`}
              noun={[`${kind} item`, `${kind} items`]}
              by={by}
              open={props.open}
            />
          ));
        };
      }}
    </div>
  );
}

/** Reads now, every while, and with the focus back; not twice at once. */
function follow(read: () => Promise<Found>, show: (found: Found) => void): void {
  let reading = false;
  const refresh = () => {
    if (reading) return;
    reading = true;
    read()
      .then(show, (error: unknown) => {
        console.error('Reading the TODO items failed', error);
      })
      .finally(() => {
        reading = false;
      });
  };
  refresh();
  const timer = setInterval(refresh, TODO_REFRESH);
  window.addEventListener('focus', refresh);
  onCleanup(() => {
    clearInterval(timer);
    window.removeEventListener('focus', refresh);
  });
}

/** The TODOs of a file as the editor has it, its edits too once they've settled. */
function followFile(path: string, show: (found: Found) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let following: { dispose(): void } | undefined;
  let left = false;
  void documentFor(path).then((doc) => {
    if (left) return;
    if ('error' in doc) {
      show({ matches: [], limited: false });
      return;
    }
    let first = true;
    following = effect(() => {
      const text = doc.text.get();
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          show({ matches: matchesOf(path, text.toString()), limited: false });
        },
        first ? 0 : TODO_SETTLE,
      );
      first = false;
      return undefined;
    });
  });
  onCleanup(() => {
    left = true;
    clearTimeout(timer);
    following?.dispose();
  });
}
