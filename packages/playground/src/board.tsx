// The board (docs/design-board.md): the project's tasks for its agents, a card each, in an editor tab.
// A card is there before any session is; started, it has one, and its column follows the session's
// state, but for Done, which is the user's to say. The project's host keeps the cards, with its
// sessions.

import { onCleanup } from '@cerebro-ide/jsx';
import {
  computed,
  effect,
  ObservableMap,
  ObservableSet,
  signal,
  untracked,
} from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { agentLabels, agentSessions } from './agents.js';
import { lastWords } from './at-work.js';
import {
  activeProject,
  projectOf,
  projects,
  worktreeHolding,
  type ProjectState,
} from './environments.js';
import { icon } from './icons.js';
import { notificationsOf } from './notifications.js';
import { notesOf } from './review-notes.js';
import { placeOf, SESSION_MENU, sessionTab, turnsKept } from './sessions.js';

/** A task for an agent, as the host keeps it. */
export interface Card {
  id: string;
  title: string;
  /** What's to be done, as in a prompt; empty when the title says it all. */
  text: string;
  /** The session it was started in, or put on the board from. */
  session?: string;
  /** When the user said it's done, in milliseconds since the epoch. */
  done?: number;
}

type Column = 'todo' | 'progress' | 'review' | 'done';
const COLUMNS: readonly Column[] = ['todo', 'progress', 'review', 'done'];
const NAMES: Readonly<Record<Column, string>> = {
  todo: 'To do',
  progress: 'In progress',
  review: 'In review',
  done: 'Done',
};

/** What the board has the app do. */
export interface BoardActions {
  /** Starts a session of a project with its first prompt, and shows it; gives its id. */
  start: (project: string, prompt: string) => string;
  open: (session: string) => void;
  /** Ends a session's agent, if it runs, and closes its tab. */
  end: (session: string) => void;
  /** Shows what a session changed, in its worktree. */
  changes: (session: string, worktree: string) => void;
}

const notifications = notificationsOf('sessions');

/** Each project's cards, once read. */
const boards = new ObservableMap<string, readonly Card[]>();
const asked = new Set<string>();
/** Sessions started from a card in this run: no hook tells of one before its first prompt is taken. */
const started = new ObservableSet<string>();

async function load({ path, host }: ProjectState): Promise<void> {
  if (!host || asked.has(path)) return;
  asked.add(path);
  try {
    boards.set(path, (await host.request('cards.list')) as readonly Card[]);
  } catch (error) {
    // Not shown as an empty board: a card written there would take the place of those kept. Read
    // again as its tab next opens.
    asked.delete(path);
    notifications.notify({
      title: 'The Board Couldn’t Be Read',
      content: (error as Error).message,
      type: 'error',
    });
  }
}

/** Changes a project's cards, which are read, and has its host keep them. */
function keep(project: string, change: (cards: readonly Card[]) => readonly Card[]): void {
  const cards = change(boards.get(project) as readonly Card[]);
  boards.set(project, cards);
  const host = projects.get().find((p) => p.path === project)?.host;
  host?.request('cards.keep', { cards }).catch((error: unknown) => {
    notifications.notify({
      title: 'The Board Couldn’t Be Saved',
      content: (error as Error).message,
      type: 'error',
    });
  });
}

/** Changes one card. */
function changeCard(project: string, id: string, to: (card: Card) => Card): void {
  keep(project, (cards) => cards.map((card) => (card.id === id ? to(card) : card)));
}

const undone = (card: Card): Card => {
  const copy = { ...card };
  delete copy.done;
  return copy;
};

/** Whether a done card's session was given more to do since. */
function takenUp({ session, done }: Card): boolean {
  const { state, since = 0 } = agentSessions.get(session ?? '') ?? {};
  return done !== undefined && state !== undefined && state !== 'done' && since > done;
}

/** The column a card is in. */
function columnOf(card: Card): Column {
  if (card.done !== undefined && !takenUp(card)) return 'done';
  if (card.session === undefined) return 'todo';
  const session = agentSessions.get(card.session);
  // Never heard of: it's starting; or it didn't in an earlier run, and is to start again.
  if (!session) return started.has(card.session) ? 'progress' : 'todo';
  // Background tasks go on after a turn, and their end starts another.
  return session.state === 'done' && !session.tasks?.length ? 'review' : 'progress';
}

/** Whether a card in progress has a session that waits for the user. */
const needsYou = ({ session }: Card) => agentSessions.get(session as string)?.state === 'waiting';

/** A column's cards of a board that's read, in their order, those that need the user first. */
function cardsIn(project: string, column: Column): readonly Card[] {
  const cards = (boards.get(project) as readonly Card[]).filter(
    (card) => columnOf(card) === column,
  );
  return column === 'progress'
    ? [...cards.filter(needsYou), ...cards.filter((card) => !needsYou(card))]
    : cards;
}

/** Moves a card before another, or last. */
function place(project: string, id: string, before: string | undefined): void {
  keep(project, (cards) => {
    const card = cards.find((c) => c.id === id) as Card;
    const others = cards.filter((c) => c !== card);
    const at = others.findIndex((c) => c.id === before);
    return at < 0 ? [...others, card] : others.toSpliced(at, 0, card);
  });
}

/** Asks for a card's title and what's to be done; undefined if cancelled. */
async function askCard(
  title: string,
  ok: string,
  { title: first, text: before }: Pick<Card, 'title' | 'text'> = { title: '', text: '' },
): Promise<Pick<Card, 'title' | 'text'> | undefined> {
  const name = signal(first);
  const text = signal(before);
  return openDialog<Pick<Card, 'title' | 'text'>>({
    title,
    width: 500,
    ok: {
      label: ok,
      enabled: () => name.get().trim() !== '',
      accept: () => ({ title: name.peek().trim(), text: text.peek().trim() }),
    },
    content: () => (
      <div class="playground-board__form">
        <label class="cerebro-dialog-field">
          <span class="cerebro-dialog-field__label">Title:</span>
          <input
            class="cerebro-dialog-field__input"
            type="text"
            value={first}
            on:input={(event) => {
              name.set((event.currentTarget as HTMLInputElement).value);
            }}
          />
        </label>
        <label class="cerebro-dialog-field">
          <span class="cerebro-dialog-field__label">What’s to be done:</span>
          <textarea
            class="cerebro-dialog-field__input playground-board__text"
            value={before}
            on:input={(event) => {
              text.set((event.currentTarget as HTMLTextAreaElement).value);
            }}
          />
        </label>
      </div>
    ),
  }).result;
}

async function agreed(title: string, label: string, question: string): Promise<boolean> {
  const answer = await openDialog<true>({
    title,
    ok: { label, accept: () => true },
    content: () => (
      <div class="playground-question">
        <p>{question}</p>
      </div>
    ),
  }).result;
  return answer === true;
}

/** The card a board's command is for. */
interface CardContext {
  project: string;
  id: string;
}

/** A card's menu. */
const CARD_MENU = 'board/card';

/** The card a command is for, if there's one still. */
const cardAt = (at: CardContext | undefined) =>
  at && boards.get(at.project)?.find((card) => card.id === at.id);

/** The active project's board, if its cards are read. */
const activeBoard = (): string | undefined => {
  const path = activeProject()?.path;
  return path !== undefined && boards.has(path) ? path : undefined;
};

/** Registers the board's commands and its cards' menu, and reads each project's cards as it opens. */
export function setupBoard(services: MenuServices, show: () => void, actions: BoardActions): void {
  const { commands, menus } = services;
  /** Starts a card's task in a session of its own. */
  const start = (at: CardContext) => {
    const { title, text } = cardAt(at) as Card;
    const session = actions.start(at.project, text === '' ? title : `${title}\n\n${text}`);
    started.add(session);
    changeCard(at.project, at.id, (card) => ({ ...card, session }));
  };
  /** Says a card is done, which ends its session: asked first if it's at work, or asking. */
  const finish = async (at: CardContext) => {
    const { session } = cardAt(at) as Card;
    const state = agentSessions.get(session ?? '')?.state;
    if (state === 'working' || state === 'waiting') {
      const now = state === 'working' ? 'is still at work on it' : 'is waiting for you';
      const question = `Claude ${now}. Its session ends if the card is done.`;
      if (!(await agreed('Done', 'End Session', question))) return;
    }
    changeCard(at.project, at.id, (card) => ({ ...card, done: Date.now() }));
    if (session !== undefined) actions.end(session);
  };
  commands.register({
    id: 'board.open',
    label: 'Board',
    enabled: () => activeProject()?.host !== undefined,
    run: show,
  });
  // On the board it's given, whose button it is, or the active project's.
  commands.register<{ project: string } | undefined>({
    id: 'board.newCard',
    label: 'New Card',
    dialog: true,
    enabled: (c) => c !== undefined || activeBoard() !== undefined,
    run: async (c) => {
      const { project } = c ?? { project: activeBoard() as string };
      const asked = await askCard('New Card', 'Create');
      if (asked) keep(project, (cards) => [...cards, { id: crypto.randomUUID(), ...asked }]);
    },
  });
  /** A command on a card, for the cards it's `enabled` for. */
  const onCard = (
    id: string,
    label: string,
    enabled: (card: Card) => boolean,
    run: (at: CardContext, card: Card) => unknown,
    dialog = false,
  ) => {
    commands.register<CardContext | undefined>({
      id,
      label,
      ...(dialog ? { dialog } : {}),
      enabled: (at) => {
        const card = cardAt(at);
        return card !== undefined && enabled(card);
      },
      run: async (at) => {
        await run(at as CardContext, cardAt(at) as Card);
      },
    });
  };
  const toDo = (card: Card) => columnOf(card) === 'todo';
  const isDone = (card: Card) => columnOf(card) === 'done';
  const hasSession = ({ session = '' }: Card) => agentSessions.has(session) || started.has(session);
  onCard('board.start', 'Start', toDo, start);
  onCard('board.openSession', 'Open Session', hasSession, (_at, { session }) => {
    actions.open(session as string);
  });
  onCard(
    'board.showChanges',
    'Show Changes',
    ({ session = '' }) => worktreeOf(session) !== undefined,
    (_at, { session }) => {
      actions.changes(session as string, worktreeOf(session as string) as string);
    },
  );
  onCard(
    'board.edit',
    'Edit',
    toDo,
    async (at, card) => {
      const asked = await askCard('Edit Card', 'OK', card);
      if (asked) changeCard(at.project, at.id, (now) => ({ ...now, ...asked }));
    },
    true,
  );
  onCard('board.done', 'Done', (card) => !isDone(card), finish);
  onCard('board.reopen', 'Reopen', isDone, (at) => {
    changeCard(at.project, at.id, undone);
  });
  onCard(
    'board.delete',
    'Delete',
    () => true,
    async (at, { title }) => {
      if (!(await agreed('Delete Card', 'Delete', `Delete “${title}”? Its session stays.`))) return;
      keep(at.project, (cards) => cards.filter((card) => card.id !== at.id));
    },
    true,
  );
  for (const [command, group] of [
    ['board.start', 'a'],
    ['board.openSession', 'a'],
    ['board.showChanges', 'a'],
    ['board.edit', 'b'],
    ['board.done', 'c'],
    ['board.reopen', 'c'],
    ['board.delete', 'd'],
  ] as const) {
    menus.contribute({ menu: CARD_MENU, item: { command }, group });
  }
  // A session started without a card, put on the board: Agent Sessions' menu.
  commands.register<{ ids: readonly string[] } | undefined>({
    id: 'agentSessions.toBoard',
    label: 'Put on Board',
    enabled: (c) => {
      const board = activeBoard();
      if (c === undefined || board === undefined) return false;
      const on = (boards.get(board) as readonly Card[]).map((card) => card.session);
      return c.ids.some((id) => !on.includes(id));
    },
    run: (c) => {
      const { ids } = c as { ids: readonly string[] };
      keep(activeBoard() as string, (cards) => [
        ...cards,
        ...ids
          .filter((id) => !cards.some((card) => card.session === id))
          .map((session) => ({
            id: crypto.randomUUID(),
            title: sessionTab(session).title,
            text: '',
            session,
          })),
      ]);
    },
  });
  menus.contribute({
    menu: SESSION_MENU,
    item: { command: 'agentSessions.toBoard' },
    group: 'b',
  });
  // Read before their board shows: a done card is taken up again whether it does or not.
  effect(() => {
    for (const project of projects.get()) void untracked(() => load(project));
    return undefined;
  });
  effect(() => {
    for (const [project, cards] of boards) {
      for (const card of cards.filter(takenUp)) {
        untracked(() => {
          changeCard(project, card.id, undone);
        });
      }
    }
    return undefined;
  });
}

/** The worktree a session is working in, if both are known. */
function worktreeOf(session: string): string | undefined {
  const cwd = agentSessions.get(session)?.cwd;
  return cwd === undefined ? undefined : worktreeHolding(cwd);
}

const counted = (count: number, one: string) => `${String(count)} ${one}${count === 1 ? '' : 's'}`;

/** How many files a session changed, read again as each of its turns is kept; empty until read. */
function FilesChanged(props: { session: string; project: ProjectState }): () => string {
  const files = signal<number | undefined>(undefined);
  let reads = 0;
  // Not read again for all else that's told of the session.
  const worktree = computed(() => worktreeOf(props.session));
  const reading = effect(() => {
    turnsKept.get(props.session);
    const path = worktree.get();
    if (path === undefined) return undefined;
    const read = ++reads;
    props.project.host?.request('agent.changes', { path, session: props.session }).then(
      (changes) => {
        if (read === reads) files.set((changes as unknown[]).length);
      },
      (error: unknown) => {
        console.error('Reading a session’s changes failed', error);
      },
    );
    return undefined;
  });
  onCleanup(() => {
    reading.dispose();
    reads++;
  });
  return () => {
    const count = files.get();
    return count === undefined ? '' : counted(count, 'file');
  };
}

/** The review notes sent to a session and not yet resolved, in words; none, nothing. */
function notesSentTo(session: string): string {
  const worktree = worktreeOf(session);
  const notes =
    worktree === undefined
      ? []
      : notesOf(worktree).filter((note) => note.sent?.session === session);
  return notes.length === 0 ? '' : ` · ${counted(notes.length, 'review note')}`;
}

/** What a card says under its title, by its column. */
function Details(props: { card: Card; column: Column; project: ProjectState }): Node | null {
  const { card, column, project } = props;
  if (column === 'done') return null;
  if (column === 'todo') {
    return card.text === '' ? null : <div class="playground-board__what">{card.text}</div>;
  }
  const id = card.session as string;
  return (
    <>
      {column === 'review' ? (
        <div class="playground-board__line">
          <FilesChanged session={id} project={project} />
          {() => notesSentTo(id)}
        </div>
      ) : (
        <div class="playground-board__line">
          {() => {
            const { state = 'working' } = agentSessions.get(id) ?? {};
            return (
              <span
                class={`playground-agent playground-agent--${state}`}
                role="img"
                aria-label={agentLabels[state]}
              />
            );
          }}
          <span class="playground-board__words">
            {() => {
              const session = agentSessions.get(id);
              return session ? lastWords(session) : 'Starting…';
            }}
          </span>
        </div>
      )}
      <div class="playground-board__line playground-board__place">
        {() => {
          const session = agentSessions.get(id);
          return session ? placeOf(session) : '';
        }}
      </div>
    </>
  );
}

/** Where a dragged card would go: a column, before a card or last. */
interface Drop {
  column: Column;
  before?: string;
}

/** The board of the project a worktree is of. */
export function Board(props: { worktree: string; services: MenuServices }): Node {
  const project = projectOf(props.worktree);
  if (!project?.host) {
    return <p class="playground-project__empty">The board shows in the desktop app.</p>;
  }
  void load(project);
  const { path } = project;
  const { services } = props;
  const read = computed(() => boards.has(path));
  const selected = signal<string | undefined>(undefined);
  const dragged = signal<string | undefined>(undefined);
  const drop = signal<Drop | undefined>(undefined);
  const find = (id: string) => cardAt({ project: path, id });
  const element = (id: string) => board.querySelector<HTMLElement>(`[data-card="${id}"]`);

  const run = (command: string, id: string | undefined) => {
    const at = id === undefined ? undefined : { project: path, id };
    if (services.commands.isEnabled(command, at)) void services.commands.execute(command, at);
  };
  /** A card's own: its session, or, without one, its text. */
  const open = (id: string | undefined) => {
    const todo =
      id !== undefined && services.commands.isEnabled('board.edit', { project: path, id });
    run(todo ? 'board.edit' : 'board.openSession', id);
  };
  const select = (id: string | undefined) => {
    selected.set(id);
    if (id !== undefined) element(id)?.scrollIntoView({ block: 'nearest' });
  };

  /** Moves the selection among a column's cards, or to the next column with any. */
  const step = (across: number, down: number) => {
    const columns = COLUMNS.map((column) => cardsIn(path, column).map((card) => card.id)).filter(
      (ids) => ids.length > 0,
    );
    const at = columns.findIndex((ids) => ids.includes(selected.peek() ?? ''));
    if (at < 0) {
      select(columns[0]?.[0]);
      return;
    }
    const row = (columns[at] as string[]).indexOf(selected.peek() as string);
    const column = columns[Math.max(0, Math.min(at + across, columns.length - 1))] as string[];
    select(column[Math.max(0, Math.min(row + down, column.length - 1))]);
  };
  const keys: Readonly<Record<string, () => void>> = {
    ArrowUp: () => {
      step(0, -1);
    },
    ArrowDown: () => {
      step(0, 1);
    },
    ArrowLeft: () => {
      step(-1, 0);
    },
    ArrowRight: () => {
      step(1, 0);
    },
    Enter: () => {
      open(selected.peek());
    },
    Delete: () => {
      run('board.delete', selected.peek());
    },
  };

  /** Where the dragged card would go over a column: its order there, a start, or done. */
  const dropAt = (event: DragEvent, column: Column): Drop | undefined => {
    const id = dragged.peek();
    const card = id === undefined ? undefined : find(id);
    if (!card) return undefined;
    const from = columnOf(card);
    if (from !== column) {
      return column === 'done' || (from === 'todo' && column === 'progress')
        ? { column }
        : undefined;
    }
    const after = [
      ...(event.currentTarget as Element).querySelectorAll<HTMLElement>('[data-card]'),
    ].find((other) => {
      const { top, height } = other.getBoundingClientRect();
      return event.clientY < top + height / 2;
    });
    const before = after?.dataset['card'];
    return { column, ...(before === undefined ? {} : { before }) };
  };
  const endDrag = () => {
    dragged.set(undefined);
    drop.set(undefined);
  };

  const CardView = ({ id, column }: { id: string; column: Column }) => {
    const at = { project: path, id };
    const command =
      column === 'todo' ? 'board.start' : column === 'done' ? undefined : 'board.done';
    return (
      <div
        class={() =>
          [
            'playground-board__card',
            selected.get() === id && 'playground-board__card--selected',
            dragged.get() === id && 'playground-board__card--dragged',
            drop.get()?.before === id && 'playground-board__card--before',
          ]
            .filter(Boolean)
            .join(' ')
        }
        role="option"
        id={`board-${id}`}
        data-card={id}
        aria-selected={() => String(selected.get() === id)}
        draggable={true}
        on:click={() => {
          select(id);
        }}
        on:dblclick={() => {
          open(id);
        }}
        on:contextmenu={(event) => {
          select(id);
          openContextMenu(services, CARD_MENU, event, at);
        }}
        on:dragstart={(event) => {
          select(id);
          dragged.set(id);
          (event.dataTransfer as DataTransfer).effectAllowed = 'move';
        }}
        on:dragend={endDrag}
      >
        {() => {
          // There while it's drawn: its column, which reads the cards before it, is drawn again first.
          const card = find(id) as Card;
          return (
            <>
              <div class="playground-board__title">
                <span class="playground-board__name">{card.title}</span>
                {command === undefined ? null : (
                  <ToolbarButton
                    commands={services.commands}
                    command={command}
                    icon={icon(column === 'todo' ? 'run' : 'check')}
                    context={() => at}
                  />
                )}
              </div>
              <Details card={card} column={column} project={project} />
            </>
          );
        }}
      </div>
    );
  };

  const ColumnView = ({ column }: { column: Column }) => {
    // Its cards drawn again only as they come, go or move: each follows its own session.
    const ids = computed(() =>
      cardsIn(path, column)
        .map((card) => card.id)
        .join('\n'),
    );
    const list = () => (ids.get() === '' ? [] : ids.get().split('\n'));
    return (
      <div
        class={() =>
          drop.get()?.column === column && drop.get()?.before === undefined
            ? 'playground-board__column playground-board__column--drop'
            : 'playground-board__column'
        }
        role="group"
        aria-label={NAMES[column]}
        data-column={column}
        on:dragover={(event) => {
          const to = dropAt(event, column);
          drop.set(to);
          if (to) event.preventDefault();
        }}
        on:dragleave={(event) => {
          const to = event.relatedTarget as Node | null;
          if (!(event.currentTarget as Node).contains(to)) drop.set(undefined);
        }}
        on:drop={(event) => {
          event.preventDefault();
          const id = dragged.peek() as string;
          const to = drop.peek();
          endDrag();
          if (!to) return;
          const from = columnOf(find(id) as Card);
          if (from === column) place(path, id, to.before);
          else run(column === 'done' ? 'board.done' : 'board.start', id);
        }}
      >
        <div class="playground-board__header">
          <span>{NAMES[column]}</span>
          <span class="playground-board__count">{() => String(list().length)}</span>
          {column === 'todo' ? (
            <ToolbarButton
              commands={services.commands}
              command="board.newCard"
              icon={icon('add')}
              context={() => ({ project: path })}
            />
          ) : null}
        </div>
        <div class="playground-board__cards">
          {() => list().map((id) => <CardView id={id} column={column} />)}
        </div>
      </div>
    );
  };

  const board = (
    <div
      class="playground-board"
      role="listbox"
      aria-label="Board"
      aria-activedescendant={() => {
        const id = selected.get();
        return id === undefined ? null : `board-${id}`;
      }}
      tabIndex={0}
      on:keydown={(event) => {
        // Its cards' keys: a button's are its own.
        const key = event.target === event.currentTarget ? keys[event.key] : undefined;
        if (!key || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        key();
      }}
    >
      {() => (read.get() ? COLUMNS.map((column) => <ColumnView column={column} />) : null)}
    </div>
  ) as HTMLElement;
  return board;
}
