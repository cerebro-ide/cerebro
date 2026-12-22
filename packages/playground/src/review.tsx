// The Review tool window (docs/design-review-notes.md): the active worktree's review notes by file,
// those sent under the session they went to, and, below, a field for what's said about it all and
// Send, with the session it goes to.

import { onCleanup } from '@cerebro-ide/jsx';
import { computed, effect, signal, untracked, ObservableMap } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import { fuzzyFilter, openPicker, type PickerItem } from '@cerebro-ide/ui-popup';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { agentLabels, agentSessions, type Session } from './agents.js';
import { documentFor, documentRead } from './documents.js';
import { active, activeProject, worktreeHolding } from './environments.js';
import { icon } from './icons.js';
import {
  byFile,
  changedSince,
  linesOf,
  notesOf,
  notesSent,
  removeNotes,
  resendNotes,
  reviewPrompt,
  settleNotes,
  type ReviewNote,
} from './review-notes.js';
import { sessionOf, sessionTab } from './sessions.js';

/** Sends a prompt to a session, or a new one, and shows it; gives the session's id. */
export type SendTo = (session: string | undefined, text: string) => string;

/** What's typed about it all, by worktree, until it's sent. */
const overall = new ObservableMap<string, string>();

/** The session chosen to send to, by worktree: null for a new one. */
const chosen = new ObservableMap<string, string | null>();

/**
 * The active worktree's notes stay on their lines as its files change with no editor to follow them
 * (an agent's work): their files are read, and read again as they change. Until disposed.
 */
export function followNotes(): () => void {
  const following = effect(() => {
    const env = active();
    if (!env) return undefined;
    for (const path of new Set(notesOf(env.id).map((note) => note.path))) {
      const doc = documentRead(path);
      if (!doc) {
        untracked(() => void documentFor(path));
        continue;
      }
      const text = doc.text.get();
      // Once an editor showing it has followed the change: its notes are then where they are.
      queueMicrotask(() => {
        settleNotes(env.id, path, text.toString());
      });
    }
    return undefined;
  });
  return () => {
    following.dispose();
  };
}

/** The active project's sessions, the last active first. */
const sessions = (): Session[] => {
  const project = activeProject()?.path;
  return [...agentSessions.values()]
    .filter((session) => session.project === project)
    .sort((a, b) => b.time - a.time);
};

/**
 * The session a worktree's notes go to: the one chosen; else the one whose tab is active; else the
 * last active in the worktree; else a new one, undefined. Read reactively.
 */
export function sessionFor(worktree: string): string | undefined {
  const own = chosen.get(worktree);
  if (own === null) return undefined;
  if (own !== undefined && agentSessions.has(own)) return own;
  const tab = active()?.editor.activeGroup.activeTab;
  const shown = tab && sessionOf(tab.id);
  if (shown !== undefined) return shown;
  return sessions().find((session) => worktreeHolding(session.cwd) === worktree)?.id;
}

const NEW = 'New Session';

/** Asks which session the notes go to: the project's, or a new one. */
async function choose(worktree: string): Promise<void> {
  type Choice = PickerItem & { id: string | null };
  const items: Choice[] = [
    ...sessions().map((session) => ({
      id: session.id,
      label: sessionTab(session.id).title,
      detail: agentLabels[session.state],
    })),
    { id: null, label: NEW },
  ];
  const choice = await openPicker<Choice>({
    label: 'Send to',
    header: () => <span class="playground-popup__title">Send to</span>,
    position: 'top',
    placeholder: 'Filter',
    items: (query) => fuzzyFilter(items, query),
  }).result;
  if (choice) chosen.set(worktree, choice.id);
}

/**
 * Asks before a prompt's typed to a session waiting for the user: one asking something (a
 * permission) doesn't take it (measured on 2.1.355). It may not be asking: no hook tells an
 * interrupted turn's end.
 */
async function sendAnyway(title: string): Promise<boolean> {
  const answer = await openDialog<true>({
    title: 'Claude Is Waiting for You',
    ok: { label: 'Send Anyway', accept: () => true },
    content: () => (
      <div class="playground-question">
        <p>{`If “${title}” is asking a question, the notes won’t reach it: answer it first.`}</p>
      </div>
    ),
  }).result;
  return answer === true;
}

/** Sends a worktree's notes that weren't yet. */
async function send(worktree: string, to: SendTo): Promise<void> {
  const id = sessionFor(worktree);
  const session = id === undefined ? undefined : agentSessions.get(id);
  if (session?.state === 'waiting' && !(await sendAnyway(sessionTab(session.id).title))) return;
  const notes = notesOf(worktree).filter((note) => !note.sent);
  const text = reviewPrompt(worktree, notes, (overall.get(worktree) ?? '').trim());
  const went = to(id, text);
  notesSent(worktree, new Set(notes.map((note) => note.id)), went);
  overall.delete(worktree);
  // The next go there too.
  chosen.set(worktree, went);
}

type Node =
  | { kind: 'file'; key: string }
  | { kind: 'session'; key: string; session: string }
  | { kind: 'note'; key: string };

/** What the window's commands act on: its tree's selected notes, a file's or a session's with it. */
interface Selected {
  worktree: string;
  notes: () => readonly ReviewNote[];
}

/** The window's tree, while it has the keyboard: Delete's key then acts on it. */
const focusedTree = signal<Selected | undefined>(undefined);

/** The menu of the window's rows, given its tree. */
const ROW_MENU = 'review/item';

/** The window's commands, and its rows' menu. */
export function setupReview(services: MenuServices): void {
  const { commands, menus, keymap } = services;
  const treeOf = (context: unknown) =>
    (context as { review?: Selected } | undefined)?.review ?? focusedTree.get();
  const add = (
    id: string,
    label: string,
    // Those it acts on: ones not sent, or sent.
    sent: boolean,
    run: (worktree: string, ids: ReadonlySet<string>) => void,
  ) => {
    const on = (context: unknown) =>
      (treeOf(context)?.notes() ?? []).filter((note) => (note.sent !== undefined) === sent);
    commands.register({
      id,
      label,
      visible: (context) => on(context).length > 0,
      enabled: (context) => on(context).length > 0,
      run: (context) => {
        run((treeOf(context) as Selected).worktree, new Set(on(context).map((note) => note.id)));
      },
    });
    menus.contribute({ menu: ROW_MENU, item: { command: id }, group: 'a' });
  };
  add('review.sendAgain', 'Send Again', true, resendNotes);
  add('review.resolve', 'Resolve', true, removeNotes);
  add('review.delete', 'Delete Note', false, removeNotes);
  keymap?.bindDefault('Delete', 'review.delete');
  keymap?.bindDefault('Delete', 'review.resolve');
}

/** The active worktree's notes; `go` opens a note's place, `send` sends them. */
export function ReviewView(props: {
  go: (note: ReviewNote) => void;
  send: SendTo;
  services: MenuServices;
}) {
  // The tree stays as its notes change, its rows' selection and the keyboard with it.
  const empty = computed(() => {
    const env = active();
    return env === undefined || notesOf(env.id).length === 0;
  });
  return (
    <div class="playground-review">
      {() => {
        const env = active();
        if (!env) return null;
        if (empty.get()) {
          return (
            <div class="playground-project__empty">
              <p>No review notes.</p>
              <p>Add one from the + beside a line, or Add Review Note on lines selected.</p>
            </div>
          );
        }
        return [
          <Notes worktree={env.id} go={props.go} services={props.services} />,
          <Sending worktree={env.id} send={props.send} />,
        ];
      }}
    </div>
  );
}

function Notes(props: {
  worktree: string;
  go: (note: ReviewNote) => void;
  services: MenuServices;
}) {
  const { worktree } = props;
  const listed = () => notesOf(worktree);
  const noteOf = (id: string) => listed().find((note) => note.id === id);
  const inOrder = (notes: readonly ReviewNote[]) => [...byFile(notes).values()].flat();
  const under = (node: Node): readonly ReviewNote[] =>
    node.kind === 'file'
      ? inOrder(listed().filter((note) => !note.sent && note.path === node.key))
      : node.kind === 'session'
        ? inOrder(listed().filter((note) => note.sent?.session === node.session))
        : [noteOf(node.key)].filter((note) => note !== undefined);
  const tops = (): Node[] => [
    ...[...byFile(listed().filter((note) => !note.sent)).keys()].map((path): Node => ({
      kind: 'file',
      key: path,
    })),
    ...[...new Set(listed().flatMap((note) => (note.sent ? [note.sent.session] : [])))].map(
      (session): Node => ({ kind: 'session', key: `sent:${session}`, session }),
    ),
  ];
  const model = new TreeModel<Node>({
    children: (node) =>
      node === undefined ? tops() : under(node).map((note) => ({ kind: 'note', key: note.id })),
    key: (node) => node.key,
    isLeaf: (node) => node.kind === 'note',
  });
  // Read again as the notes change; a new file's or session's open, one closed stays so.
  const seen = new Set<string>();
  const watch = effect(() => {
    const now = tops();
    untracked(() => {
      for (const { key } of now) {
        if (!seen.has(key)) model.expanded.add(key);
        seen.add(key);
      }
      void model.refresh();
    });
    return undefined;
  });
  const selected: Selected = {
    worktree,
    notes: () => [...new Set(model.selectedNodes.flatMap(under))],
  };
  onCleanup(() => {
    watch.dispose();
    if (focusedTree.peek() === selected) focusedTree.set(undefined);
  });
  const pathOf = (path: string) => {
    const relative = path.slice(worktree.length + 1);
    const slash = relative.lastIndexOf('/');
    return { name: relative.slice(slash + 1), folder: relative.slice(0, Math.max(slash, 0)) };
  };
  return (
    <div
      class="playground-review__notes"
      on:focusin={() => {
        focusedTree.set(selected);
      }}
      on:focusout={() => {
        focusedTree.set(undefined);
      }}
    >
      <TreeView
        model={model}
        label="Review Notes"
        onContextMenu={(event) => {
          openContextMenu(props.services, ROW_MENU, event, { review: selected });
        }}
        onOpen={(node) => {
          // A file or a session opens in place: a note's.
          props.go(noteOf(node.key) as ReviewNote);
        }}
        row={(node) => () => {
          if (node.kind === 'file') {
            const { name, folder } = pathOf(node.key);
            return [
              icon('file'),
              <span class="playground-occurrences__name">{name}</span>,
              <span class="playground-occurrences__count">{folder}</span>,
            ];
          }
          if (node.kind === 'session') {
            return (
              <span class="playground-review__sent">{`Sent to “${sessionTab(node.session).title}”`}</span>
            );
          }
          const note = noteOf(node.key);
          // Gone, until the tree's read again.
          if (!note) return null;
          return [
            <span class="playground-review__text" title={note.text}>
              {note.text.split('\n', 1)[0]}
            </span>,
            <span class="playground-review__lines">
              {[
                // First, as the rest may be cut short. Said by its lines being gone, too.
                ...(changedSince(note) && !note.gone ? ['changed since'] : []),
                ...(note.sent ? [pathOf(note.path).name] : []),
                linesOf(note),
              ].join(' · ')}
            </span>,
          ];
        }}
      />
    </div>
  );
}

/** Below the notes: what's said about it all, and Send, with the session it goes to. */
function Sending(props: { worktree: string; send: SendTo }) {
  const { worktree } = props;
  const count = computed(() => notesOf(worktree).filter((note) => !note.sent).length);
  const said = computed(() => (overall.get(worktree) ?? '').trim() !== '');
  return (
    <div class="playground-review__sending">
      <textarea
        class="playground-commit__message playground-review__overall"
        placeholder="Anything to say about it all (optional)"
        aria-label="About it all"
        value={() => overall.get(worktree) ?? ''}
        on:input={(event) => {
          overall.set(worktree, (event.currentTarget as HTMLTextAreaElement).value);
        }}
      />
      <div class="playground-review__to">
        <button
          type="button"
          class="cerebro-dialog__button cerebro-dialog__button--primary"
          disabled={() => count.get() === 0 && !said.get()}
          on:click={() => {
            void send(worktree, props.send);
          }}
        >
          {() =>
            count.get() === 0
              ? 'Send'
              : count.get() === 1
                ? 'Send 1 Note'
                : `Send ${String(count.get())} Notes`
          }
        </button>
        to
        <button
          type="button"
          class="cerebro-dialog__button playground-review__session"
          aria-label="Session"
          on:click={() => {
            void choose(worktree);
          }}
        >
          {() => {
            const id = sessionFor(worktree);
            return id === undefined ? NEW : sessionTab(id).title;
          }}
        </button>
      </div>
    </div>
  );
}
