// IntelliJ's Annotate with Git Blame (`AnnotateToggleAction`, `AnnotationPresentation`,
// `AspectAnnotationFieldGutter`, `GitFileAnnotation`, `AnnotateActionGroup`, `ShowShortenNames`,
// `ShortNameType`, `ShowAnnotationColorsAction`, `AnnotationsSettings`, `ColorGenerator`, read from
// its source): who last changed each line of a file, and when, in the editor's gutter. From the
// gutter's menu, or Git → Current File. Lines changed since the last commit show nothing. Its menu,
// on an annotation (`EditorGutterComponentImpl.getTextAnnotationPopupActions`, then
// `AnnotateToggleAction`'s): Close Annotations, Show Diff, View (the columns, their colours, how
// names show), Copy Revision Number, Annotate Revision and Annotate Previous Revision
// (`AnnotateRevisionActionBase`), and Options (`GitToggleAnnotationOptionsActionProvider`). A
// click on one shows its commit in the Log (`GitFileAnnotation.showAffectedPaths`); hovering one
// shows on its line how the line changed in that commit (View → Show Diff On Hover,
// `InlineDiffFromAnnotation`). The view and the options are kept in the browser's storage.
//
// Cerebro's own (docs/design-line-authors.md): a line an agent's turn wrote has its session's name in
// the author's place, one changed outside a turn and not committed is "You"; a click on a turn's
// shows it in Agent Changes, and its menu has Open Session.

import { effect, ObservableMap, signal } from '@cerebro-ide/reactive';
import {
  lineChange,
  translateLine,
  type AskAnnotation,
  type LineAnnotation,
  type TextAnnotation,
} from '@cerebro-ide/ui-editor';
import type { Tab } from '@cerebro-ide/layout';
import { openContextMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import type { TabContext } from './commands.js';
import { diffTab, notCommitted, revisionOf, revisionTab } from './changes.js';
import { formatCommitDate, formatPrettyDate } from './dates.js';
import { active, gitRepository, hostFor } from './environments.js';
import { EMPTY_TREE } from './git-log.js';
import { icon } from './icons.js';
import { notifications } from './notifications.js';
import { projectTarget } from './project.js';
import { stateOf } from './repository-state.js';
import { sessionName } from './sessions.js';

/** The host's `git.blame`. */
export interface Blame {
  lines: (string | null)[];
  /** Each line's number in its commit's file. */
  origins: (number | null)[];
  commits: BlameCommit[];
}

export interface BlameCommit {
  hash: string;
  author: string;
  email: string;
  time: number;
  /** The committer's date: Show Commit Timestamp's. */
  committed: number;
  message: string;
  path?: string;
  /** The commit before that changed the file, and its path there: none where it was added. */
  previous?: { hash: string; path: string };
}

/** An agent's turn that wrote some line, as the host's `agent.writers` gives it. */
export interface WritingTurn {
  /** The snapshot before it. */
  start: string;
  prompt: string;
  session?: string;
  /** When it started, in ms. */
  started: number;
}

/** The host's `agent.writers`: what wrote each line, by its place among the writers. */
export interface LineWriters {
  /** A turn, or a change outside them; and when. */
  writers: { turn?: WritingTurn; time: number }[];
  lines: number[];
}

/** Who a line is by: a turn, with its commit once there is one; a commit; or, with neither, you. */
interface LineAuthor {
  commit?: BlameCommit;
  turn?: WritingTurn;
  time: number;
}

/** Each line's author; undefined for one changed since the last commit, with no turns to tell by. */
function authorsOf(blame: Blame, writers: LineWriters | null): (LineAuthor | undefined)[] {
  const commits = new Map(blame.commits.map((commit) => [commit.hash, commit]));
  return blame.lines.map((hash, line) => {
    const commit = hash === null ? undefined : commits.get(hash);
    const writer = writers?.writers[writers.lines[line] as number];
    // What a turn brought in (a pull) isn't its own: in a commit made before it.
    if (writer?.turn && !(commit && commit.committed < writer.turn.started)) {
      return { ...writer, ...(commit ? { commit } : {}) };
    }
    if (commit) return { commit, time: commit.time };
    return writer && { time: writer.time };
  });
}

/** The longest a session's name is in the annotations, in characters: the tooltip has all of it. */
const NAME_LIMIT = 30;

/** The name of a turn's session; the turn's own prompt for one kept before turns said theirs. */
const turnName = ({ session, prompt }: WritingTurn) =>
  session === undefined ? prompt.split('\n')[0] || 'Turn' : sessionName(session, prompt);

const cut = (name: string) =>
  name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT).trimEnd()}…` : name;

/** IntelliJ's columns, in its order (`GitFileAnnotation.getAspects`). */
const ASPECTS = [
  ['revision', 'Revision'],
  ['date', 'Date'],
  ['author', 'Author'],
] as const;
type Aspect = (typeof ASPECTS)[number][0];

/** IntelliJ's Colors, in its order: by author, by age, or none. */
const COLORS = [
  ['author', 'Author'],
  ['order', 'Order'],
  ['none', 'Hide'],
] as const;
type ColorMode = (typeof COLORS)[number][0];

/** IntelliJ's Names, in its order. */
const NAMES = [
  ['initials', 'Initials'],
  ['lastname', 'Last Name'],
  ['firstname', 'First Name'],
  ['full', 'Full Name'],
  ['email', 'Email'],
] as const;
type NameType = (typeof NAMES)[number][0];

/** How far moved lines are followed (Options): not, within the file, or across files too. */
const MOVEMENTS = ['none', 'within', 'across'] as const;
type Movements = (typeof MOVEMENTS)[number];

export interface AnnotationView {
  aspects: Record<Aspect, boolean>;
  colors: ColorMode;
  names: NameType;
  /** Options: blame ignoring whitespace (`-w`). */
  ignoreWhitespace: boolean;
  movements: Movements;
  /** Options: the committer's date in the Date column, not the author's. */
  commitDate: boolean;
  /** View: how a line changed, shown on it as its annotation is hovered. */
  diffOnHover: boolean;
}

/**
 * IntelliJ's defaults: the date and the author, coloured by age, last names; whitespace ignored,
 * no movements followed, the author's date (`GitVcsApplicationSettings`, `CommonUiProperties`).
 */
const DEFAULT_VIEW: AnnotationView = {
  aspects: { revision: false, date: true, author: true },
  colors: 'order',
  names: 'lastname',
  ignoreWhitespace: true,
  movements: 'none',
  commitDate: false,
  diffOnHover: true,
};

const VIEW_KEY = 'cerebro.annotate.view';

/** The view as kept, or the defaults where it can't be read. */
export function readView(): AnnotationView {
  try {
    const stored = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<AnnotationView>;
    const one = <T extends string>(
      all: readonly (readonly [T, string])[],
      value: unknown,
      or: T,
    ) => (all.some(([id]) => id === value) ? (value as T) : or);
    const flag = (value: unknown, or: boolean) => (typeof value === 'boolean' ? value : or);
    return {
      aspects: Object.fromEntries(
        ASPECTS.map(([id]) => [
          id,
          typeof stored.aspects?.[id] === 'boolean' ? stored.aspects[id] : DEFAULT_VIEW.aspects[id],
        ]),
      ) as Record<Aspect, boolean>,
      colors: one(COLORS, stored.colors, DEFAULT_VIEW.colors),
      names: one(NAMES, stored.names, DEFAULT_VIEW.names),
      ignoreWhitespace: flag(stored.ignoreWhitespace, DEFAULT_VIEW.ignoreWhitespace),
      movements: MOVEMENTS.includes(stored.movements as Movements)
        ? (stored.movements as Movements)
        : DEFAULT_VIEW.movements,
      commitDate: flag(stored.commitDate, DEFAULT_VIEW.commitDate),
      diffOnHover: flag(stored.diffOnHover, DEFAULT_VIEW.diffOnHover),
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

const view = signal(readView());

function setView(change: Partial<AnnotationView>): void {
  view.set({ ...view.peek(), ...change });
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view.peek()));
  } catch {
    // Not kept: the view still applies until the page is reloaded.
  }
}

/** IntelliJ's `ShortNameType.shorten`: a name, as "Name <email>", as the Names menu says. */
export function shortenName(input: string, type: NameType): string {
  const raw = input.replace(/\s+/g, ' ').trim();
  let name = raw;
  let fromEmail = false;
  const start = name.indexOf('<');
  const end = name.indexOf('>');
  const at = name.indexOf('@');
  if (start >= 0 && start < at && at < end) {
    const email = name.slice(start + 1, end).trim();
    if (type === 'email') return email;
    const before = name.slice(0, start).trim();
    const after = name.slice(end + 1).trim();
    name = [before, after].filter((part) => part !== '').join(' ');
    if (name === '') {
      fromEmail = true;
      name = email;
    }
  }
  if (type === 'full') return name;
  if (type === 'email') {
    const atIndex = name.indexOf('@');
    if (atIndex < 0) return name;
    const from = name.lastIndexOf(' ', atIndex);
    const to = name.indexOf(' ', atIndex);
    return name.slice(Math.max(from, 0), to < 0 ? name.length : to);
  }
  const delimiters = /[.,<>()":_-]/g;
  const atIndex = name.indexOf('@');
  if (atIndex > 0 && !name.includes(' ')) {
    fromEmail = true;
    name = name.slice(0, atIndex).replace(delimiters, ' ');
  }
  const parts = name.split(' ').filter((part) => part.trim() !== '');
  if (parts.length === 0) return raw;
  if (type === 'initials') {
    return parts
      .flatMap((part) => part.split(delimiters))
      .filter((part) => part.trim() !== '')
      .map((part) => (part[0] as string).toUpperCase())
      .join('');
  }
  let one = (type === 'firstname' ? parts[0] : parts.at(-1)) as string;
  // Emails are lower case, names capitalised.
  if (fromEmail && /^\p{Ll}/u.test(one)) one = (one[0] as string).toUpperCase() + one.slice(1);
  return one;
}

/**
 * IntelliJ's annotation colours (`AnnotationsSettings.getOrderedColors`): its five, with four
 * between each two (`ColorGenerator`), 21 from newest to oldest.
 */
export const PALETTE: readonly string[] = Array.from({ length: 21 }, (_, i) => {
  const anchor = Math.floor(i / 5) + 1;
  const step = i % 5;
  const from = `var(--cerebro-annotations-${String(anchor)})`;
  if (step === 0) return from;
  const to = `var(--cerebro-annotations-${String(anchor + 1)})`;
  return `color-mix(in srgb, ${from} ${String(100 - step * 20)}%, ${to})`;
});

/** By author, the palette shuffled so neighbours differ (`getAuthorsColors`). */
const AUTHOR_PALETTE = [0, 1, 2, 3].flatMap((first) =>
  PALETTE.flatMap((_, k) =>
    k * 4 + first < PALETTE.length ? [PALETTE[k * 4 + first] as string] : [],
  ),
);

/** What an author's lines share: their turn, their commit, or neither. */
const groupOf = ({ turn, commit }: LineAuthor) => turn?.start ?? commit?.hash ?? '';

/** The authors' groups, the newest first, each with one of its lines' author. */
function groupsOf(authors: readonly (LineAuthor | undefined)[]): Map<string, LineAuthor> {
  const groups = new Map<string, LineAuthor>();
  for (const author of authors) if (author) groups.set(groupOf(author), author);
  return new Map([...groups].sort(([, a], [, b]) => b.time - a.time));
}

/** Each group's background: by its age, or its author's; none with one, or Hide. */
function backgrounds(
  groups: ReadonlyMap<string, LineAuthor>,
  mode: ColorMode,
): Map<string, string> {
  const colors = new Map<string, string>();
  if (groups.size < 2 || mode === 'none') return colors;
  if (mode === 'order') {
    [...groups.keys()].forEach((group, i) => {
      colors.set(group, PALETTE[Math.floor((PALETTE.length * i) / groups.size)] as string);
    });
    return colors;
  }
  const name = ({ turn, commit }: LineAuthor) =>
    turn ? (turn.session ?? turn.prompt) : (commit?.author ?? '');
  const names = [...new Set([...groups.values()].map(name))].sort();
  for (const [group, author] of groups) {
    const index = names.indexOf(name(author)) % AUTHOR_PALETTE.length;
    colors.set(group, AUTHOR_PALETTE[index] as string);
  }
  return colors;
}

/** "Name <email>", as IntelliJ's `VcsUserUtil.toExactString`. */
const exactName = (commit: BlameCommit) =>
  commit.email === '' ? commit.author : `${commit.author} <${commit.email}>`;

/** IntelliJ's tooltip: the commit, its author and date, where the file was, and its message. */
export function tooltipOf(commit: BlameCommit): string {
  const date = new Date(commit.time).toLocaleString(undefined, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const lines = [`commit ${commit.hash}`, `Author: ${exactName(commit)}`, `Date: ${date}`];
  if (commit.path !== undefined) lines.push(`Path: ${commit.path}`);
  return `${lines.join('\n')}\n\n${commit.message}`;
}

/** What a line's tooltip says: its turn's prompt and session, its commit, or that it has neither. */
function describe({ turn, commit, time }: LineAuthor): string {
  if (!turn) {
    if (commit) return tooltipOf(commit);
    return `Not committed, changed outside an agent’s turn\nDate: ${formatCommitDate(time)}`;
  }
  const lines = [`Session: ${turnName(turn)}`, `Date: ${formatCommitDate(time)}`];
  if (commit)
    lines.push(`Commit: ${commit.hash.slice(0, 8)} ${commit.message.split('\n')[0] as string}`);
  return `${turn.prompt}\n\n${lines.join('\n')}`;
}

/** A blame as the gutter shows it, in the view given, with what its menu and a click do. */
export function present(
  blame: Blame,
  shown: AnnotationView,
  actions: Pick<TextAnnotation, 'menu' | 'click' | 'hover'>,
  now = Date.now(),
  writers: LineWriters | null = null,
): TextAnnotation {
  const authors = authorsOf(blame, writers);
  const groups = groupsOf(authors);
  const colors = backgrounds(groups, shown.colors);
  // The newest, in the latest's colour: the file's last commit, with nothing written since.
  const [latest] = groups.keys();
  const columns = ASPECTS.filter(([id]) => shown.aspects[id]).map(([id]) => id);
  const text = (aspect: Aspect, { turn, commit, time }: LineAuthor) => {
    if (aspect === 'revision') return commit?.hash.slice(0, 8) ?? '';
    if (aspect === 'date') {
      const at = commit && !turn && shown.commitDate ? commit.committed : time;
      return formatPrettyDate(at, now);
    }
    if (turn) return cut(turnName(turn));
    return commit ? shortenName(exactName(commit), shown.names) : 'You';
  };
  const lines = authors.map((author): LineAnnotation | null => {
    if (!author) return null;
    const background = colors.get(groupOf(author));
    return {
      texts: columns.map((aspect) => text(aspect, author)),
      latest: groupOf(author) === latest,
      ...(author.turn && shown.aspects.author ? { icon: () => icon('agent') } : {}),
      ...(background === undefined ? {} : { background }),
    };
  });
  return {
    lines,
    tooltip: (line) => {
      const author = authors[line];
      return author ? describe(author) : '';
    },
    ...actions,
  };
}

/** A file annotated: its worktree, its path in it, and the commit it's at, if not the worktree's. */
interface Annotated {
  worktree: string;
  path: string;
  hash?: string;
}

/** The files annotated, by their tabs' ids. */
const annotated = new ObservableMap<string, Annotated>();

/** The tab of a file at a commit, annotated once it's opened. */
export function annotatedAt(worktree: string, at: { hash: string; path: string }): Tab {
  const tab = revisionTab(at.path, at.hash);
  annotated.set(tab.id, { worktree, ...at });
  return tab;
}

/**
 * Each annotation's base, as IntelliJ's `GitFileAnnotation` keeps it: the file's last commit on HEAD
 * when it was last blamed (null: none). When it moves, the annotation closes.
 */
const bases = new WeakMap<Annotated, string | null>();

/**
 * What the menus on an annotation are given: the file's tab, the line's commit if it's in one, the
 * turn that wrote it if one did, and the line.
 */
export interface AnnotationContext {
  file: string;
  worktree: string;
  hash?: string;
  /** The file's path in its worktree at that commit, or now. */
  path: string;
  commit?: BlameCommit;
  /** The turn, and when it ended. */
  turn?: WritingTurn & { time: number };
  /** The line asked on, zero-based, in the file's text as annotated. */
  line: number;
  text: string;
  /** The file annotated: its path in the worktree, and the commit it's at, if not the worktree's. */
  annotated: { path: string; hash?: string };
}

/** On a line in a commit. */
type CommitContext = AnnotationContext & { hash: string; commit: BlameCommit };

let menuServices: MenuServices | undefined;
let blameSetup: BlameSetup | undefined;

/** What asks for a file's annotations while it's annotated, in the view as it is. Reactive. */
export function annotationFor(file: string): AskAnnotation | undefined {
  const target = annotated.get(file);
  if (!target) return undefined;
  const shown = view.get();
  /** Whether git's authors showed, the turns not yet known: from then on, both at once. */
  let known = false;
  return async (text) => {
    const host = hostFor(target.worktree);
    const options = { ignoreWhitespace: shown.ignoreWhitespace, movements: shown.movements };
    // The turns' lines, of the file as it is; git's authors do without.
    const asking =
      target.hash === undefined
        ? (host
            ?.request('agent.writers', {
              path: target.worktree,
              file: target.path,
              text,
              ...options,
            })
            .catch((error: unknown) => {
              console.error('Reading who wrote each line failed', error);
              return null;
            }) as Promise<LineWriters | null>)
        : null;
    try {
      const [blame, base] = (await Promise.all([
        host?.request('git.blame', {
          path: target.worktree,
          file: target.path,
          ...(target.hash === undefined ? { contents: text } : { hash: target.hash }),
          ...options,
        }),
        // A commit's version doesn't move. Unread, none: as IntelliJ's, which then never closes it.
        target.hash === undefined
          ? host
              ?.request('git.lastCommit', { path: target.worktree, file: target.path })
              .catch(() => null)
          : undefined,
      ])) as [Blame, string | null | undefined];
      if (base !== undefined) bases.set(target, base);
      const contextIn = (writers: LineWriters | null) => {
        const authors = authorsOf(blame, writers);
        return (line: number): AnnotationContext => {
          const { commit, turn, time } = authors[line] as LineAuthor;
          return {
            file,
            worktree: target.worktree,
            path: commit?.path ?? target.path,
            ...(commit ? { hash: commit.hash, commit } : {}),
            ...(turn ? { turn: { ...turn, time } } : {}),
            line,
            text,
            annotated: target,
          };
        };
      };
      // A file's text at a commit, read once: null where it isn't text.
      const texts = new Map<string, Promise<string | null>>();
      const textAt = (hash: string, path: string) => {
        const key = `${hash}:${path}`;
        let read = texts.get(key);
        if (!read) {
          read = (
            host?.request('git.fileAt', { path: target.worktree, hash, file: path }) as Promise<{
              text?: string;
            } | null>
          ).then(
            (file) => file?.text ?? null,
            // Unread: nothing shown, as IntelliJ's, which logs it.
            () => null,
          );
          texts.set(key, read);
        }
        return read;
      };
      const shownWith = (writers: LineWriters | null) => {
        const context = contextIn(writers);
        return present(
          blame,
          shown,
          {
            // As IntelliJ's: the line in its commit's file, against the file in the commit before.
            hover: async (line) => {
              const origin = blame.origins[line];
              if (!view.peek().diffOnHover || origin === null || origin === undefined)
                return undefined;
              const { commit, path } = context(line) as CommitContext;
              const [after, before] = await Promise.all([
                textAt(commit.hash, path),
                commit.previous ? textAt(commit.previous.hash, commit.previous.path) : null,
              ]);
              return after === null ? undefined : lineChange(before, after, origin);
            },
            menu: (line, event) => {
              openContextMenu(
                menuServices as MenuServices,
                'editor/annotation',
                event,
                context(line),
              );
            },
            // A turn, in Agent Changes; else IntelliJ's: the commit in the Log, the file selected among
            // its changes.
            click: (line) => {
              const { hash, path, turn } = context(line);
              if (turn) blameSetup?.showTurn(target.worktree, turn);
              else if (hash !== undefined) blameSetup?.showInLog(hash, path);
            },
          },
          Date.now(),
          writers,
        );
      };
      if (!asking || known) return shownWith(await asking);
      known = true;
      return {
        ...shownWith(null),
        later: asking.then((writers) => (writers ? shownWith(writers) : undefined)),
      };
    } catch (error) {
      annotated.delete(file);
      notifications.notify({
        title: 'Cannot load annotations',
        content: (error as Error).message,
        type: 'error',
      });
      return undefined;
    }
  };
}

export interface BlameSetup {
  /** The active editor tab's id. */
  activeTab: () => string | undefined;
  /** Opens a tab in the editor, at a line if given: Show Diff's, Annotate Revision's. */
  open: (tab: Tab, line?: number) => void;
  /** Shows a commit in the Git tool window's Log, a file (in the worktree) selected in it. */
  showInLog: (hash: string, path: string) => void;
  /** Shows an agent's turn in Agent Changes. */
  showTurn: (worktree: string, turn: WritingTurn) => void;
  /** Opens the session of a turn (over at `time`) at its prompt. */
  openSession: (
    worktree: string,
    turn: { session: string; prompt: string; time: number },
  ) => unknown;
  /**
   * Shows a file's history in the Log, from a revision (HEAD if none), a commit in it selected:
   * Show in File History's.
   */
  showHistory: (path: string, revision: string | undefined, select: string) => void;
}

/** IntelliJ's Options, in its order, toggled as it toggles them (`GitToggleAnnotationOptionsActionProvider`). */
const OPTIONS: readonly {
  id: string;
  label: string;
  checked: (shown: AnnotationView) => boolean;
  toggle: (shown: AnnotationView) => Partial<AnnotationView>;
}[] = [
  {
    id: 'ignoreWhitespace',
    label: 'Ignore Whitespaces',
    checked: (shown) => shown.ignoreWhitespace,
    toggle: (shown) => ({ ignoreWhitespace: !shown.ignoreWhitespace }),
  },
  {
    // Checked for across files too; off, it follows none.
    id: 'movementsWithin',
    label: 'Detect Movements Within File',
    checked: (shown) => shown.movements !== 'none',
    toggle: (shown) => ({ movements: shown.movements === 'none' ? 'within' : 'none' }),
  },
  {
    // Off, it still follows them within the file.
    id: 'movementsAcross',
    label: 'Detect Movements Across Files',
    checked: (shown) => shown.movements === 'across',
    toggle: (shown) => ({ movements: shown.movements === 'across' ? 'within' : 'across' }),
  },
  {
    id: 'commitDate',
    label: 'Show Commit Timestamp',
    checked: (shown) => shown.commitDate,
    toggle: (shown) => ({ commitDate: !shown.commitDate }),
  },
];

/** A file in the active git worktree, or one as it was at a commit, by its tab's id. */
function fileIn(tab: string | undefined): Annotated | undefined {
  const env = active();
  if (!env || tab === undefined || !hostFor(env.id) || !gitRepository.get()) return undefined;
  // A repository version, as IntelliJ's AnnotateVcsVirtualFileAction annotates it.
  const version = revisionOf(tab);
  if (version) return { worktree: env.id, ...version };
  const prefix = `${env.id}/`;
  return tab.startsWith(prefix) ? { worktree: env.id, path: tab.slice(prefix.length) } : undefined;
}

/**
 * Closes a worktree's annotations whose base has moved, as IntelliJ's
 * `VcsAnnotationLocalChangesListenerImpl` does (`isBaseRevisionChanged`): after a commit, a
 * checkout, a pull or a reset that changed the file.
 */
async function closeMoved(worktree: string): Promise<void> {
  const host = hostFor(worktree);
  for (const [file, target] of [...annotated.entries()]) {
    const base = bases.get(target);
    if (target.worktree !== worktree || base === undefined || base === null) continue;
    try {
      const now = await host?.request('git.lastCommit', { path: worktree, file: target.path });
      if (now !== base && annotated.get(file) === target) annotated.delete(file);
    } catch (error) {
      console.error('Reading an annotation’s base failed', error);
    }
  }
}

/** The refs each worktree with annotations had when last looked at. */
const refsSeen = new Map<string, string | undefined>();

/** Annotate with Git Blame, its menus, and the menu on an annotation. */
export function setupBlame(services: MenuServices, setup: BlameSetup): void {
  menuServices = services;
  blameSetup = setup;
  // When a worktree's refs change (the repository's state, read as the window gets the focus,
  // every few seconds, and after Cerebro's own git changes), its annotations' bases are checked.
  effect(() => {
    const worktrees = new Set([...annotated.values()].map((target) => target.worktree));
    for (const worktree of refsSeen.keys()) if (!worktrees.has(worktree)) refsSeen.delete(worktree);
    for (const worktree of worktrees) {
      const refs = stateOf(worktree).refs;
      if (refsSeen.has(worktree) && refsSeen.get(worktree) !== refs) void closeMoved(worktree);
      refsSeen.set(worktree, refs);
    }
    return undefined;
  });
  const { commands, menus } = services;
  /** The file the Project view's menu is for, while it has the focus: null for a folder. */
  const inProject = (c: unknown) => {
    const node = projectTarget(c as TabContext | undefined);
    return node === undefined ? undefined : node?.kind === 'file' ? node.path : null;
  };
  /**
   * The file a command is for: the gutter's, the Project view's, the tab's (from its menu), or the
   * active editor's.
   */
  const target = (c: unknown) => {
    const gutter = (c as { file?: string } | undefined)?.file;
    if (gutter !== undefined) return gutter;
    const node = inProject(c);
    if (node !== undefined) return node ?? undefined;
    const menu = c as TabContext | undefined;
    return menu?.tabMenu ? menu.tab : setup.activeTab();
  };
  commands.register({
    id: 'vcs.annotate',
    label: 'A&nnotate with Git Blame',
    // Hidden for a file git hasn't committed, as IntelliJ's AnnotateToggleAction.
    visible: (c) => {
      const file = fileIn(target(c));
      return (
        file !== undefined && (file.hash !== undefined || !notCommitted(file.worktree, file.path))
      );
    },
    checked: (c) => annotated.has(target(c) as string),
    run: (c) => {
      const file = target(c) as string;
      if (annotated.has(file)) {
        annotated.delete(file);
        return;
      }
      annotated.set(file, fileIn(file) as Annotated);
      // From the Project view, in the file's editor, opened for it as IntelliJ's
      // AnnotateLocalFileAction opens one.
      if (inProject(c)) setup.open({ id: file, title: file.slice(file.lastIndexOf('/') + 1) });
    },
  });
  // The annotation's commands are only on an annotation: Find Action, asking with none, doesn't
  // list them.
  const onAnnotation = (c: AnnotationContext | undefined) => c !== undefined;
  /** On a line in a commit: one an agent wrote, or you, may not be. */
  const onCommit = (c: AnnotationContext | undefined) => c?.commit !== undefined;
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.close',
    label: 'Close Annotations',
    enabled: onAnnotation,
    run: (c) => annotated.delete((c as AnnotationContext).file),
  });
  // The commit's changes to the file: from the commit before that changed it, as IntelliJ's.
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.showDiff',
    label: 'Show Diff',
    enabled: onCommit,
    run: (c) => {
      const { path, commit, hash } = c as CommitContext;
      setup.open(diffTab(path, { from: commit.previous?.hash ?? EMPTY_TREE, to: hash }));
    },
  });
  // As IntelliJ's Log adds it (`ShowInFileHistoryAnnotationAction`): the annotated file's history,
  // from the revision annotated, the line's commit selected.
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.showInFileHistory',
    label: 'Show in File History',
    enabled: onCommit,
    run: (c) => {
      const { annotated: file, hash } = c as CommitContext;
      setup.showHistory(file.path, file.hash, hash);
    },
  });
  // Cerebro's own: the session whose turn wrote the line, at the turn's prompt.
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.openSession',
    label: 'Open Session',
    visible: (c) => c?.turn?.session !== undefined,
    run: (c) => {
      const { worktree, turn } = c as AnnotationContext;
      const { session, prompt, time } = turn as Required<WritingTurn> & { time: number };
      return setup.openSession(worktree, { session, prompt, time });
    },
  });
  for (const option of OPTIONS) {
    commands.register({
      id: `annotate.options.${option.id}`,
      label: option.label,
      checked: () => option.checked(view.get()),
      run: () => {
        setView(option.toggle(view.peek()));
      },
    });
  }
  // The file at a commit, at its path there, annotated in a tab of its own, as IntelliJ's: opened at
  // the line asked on, carried into it (`Diff.translateLine`). The commit's, or the one before it
  // that changed the file: none where it was added.
  const annotateAt = async (c: AnnotationContext, at: { hash: string; path: string }) => {
    const tab = annotatedAt(c.worktree, at);
    let line = c.line;
    try {
      const file = (await hostFor(c.worktree)?.request('git.fileAt', {
        path: c.worktree,
        hash: at.hash,
        file: at.path,
      })) as { text?: string } | null;
      if (typeof file?.text === 'string') line = translateLine(c.text, file.text, c.line);
    } catch {
      // At the line as it is: the tab says why it can't show the file.
    }
    setup.open(tab, line);
  };
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.revision',
    label: 'Annotate Revision',
    enabled: onCommit,
    run: (c) => {
      const { hash, path } = c as CommitContext;
      return annotateAt(c as AnnotationContext, { hash, path });
    },
  });
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.previousRevision',
    label: 'Annotate Previous Revision',
    enabled: (c) => c?.commit?.previous !== undefined,
    run: (c) => {
      const context = c as CommitContext;
      return annotateAt(context, context.commit.previous as { hash: string; path: string });
    },
  });
  commands.register<AnnotationContext | undefined>({
    id: 'annotate.copyRevision',
    label: 'Copy Revision Number',
    enabled: onCommit,
    run: (c) => navigator.clipboard.writeText((c as CommitContext).hash),
  });
  for (const [id, label] of ASPECTS) {
    commands.register({
      id: `annotate.aspect.${id}`,
      label,
      checked: () => view.get().aspects[id],
      run: () => {
        setView({ aspects: { ...view.peek().aspects, [id]: !view.peek().aspects[id] } });
      },
    });
  }
  for (const [id, label] of COLORS) {
    commands.register({
      id: `annotate.colors.${id}`,
      label,
      checked: () => view.get().colors === id,
      run: () => {
        setView({ colors: id });
      },
    });
  }
  for (const [id, label] of NAMES) {
    commands.register({
      id: `annotate.names.${id}`,
      label,
      checked: () => view.get().names === id,
      run: () => {
        setView({ names: id });
      },
    });
  }
  // IntelliJ's `AnnotateDiffOnHoverToggleAction`: on by default.
  commands.register({
    id: 'annotate.diffOnHover',
    label: 'Show Diff On Hover',
    checked: () => view.get().diffOnHover,
    run: () => {
      setView({ diffOnHover: !view.peek().diffOnHover });
    },
  });

  // The gutter's menu, Annotate first, as IntelliJ's; Git → Current File, after Uncommitted Changes.
  menus.contribute({ menu: 'editor/gutter', item: { command: 'vcs.annotate' }, group: 'a' });
  menus.contribute({
    menu: 'main/git',
    item: { submenu: 'main/git/file', label: 'Current File' },
    group: 'b',
    order: 1,
  });
  menus.contribute({ menu: 'main/git/file', item: { command: 'vcs.annotate' } });
  // On an annotation, as IntelliJ's: Close Annotations, Show Diff, View, Copy Revision Number;
  // then Annotate Revision and Annotate Previous Revision; then Show in File History and Options.
  const first = [
    'annotate.close',
    'annotate.showDiff',
    'view',
    'annotate.copyRevision',
    // Cerebro's own.
    'annotate.openSession',
  ];
  first.forEach((id, order) => {
    menus.contribute({
      menu: 'editor/annotation',
      item: id === 'view' ? { submenu: 'editor/annotation/view', label: 'View' } : { command: id },
      group: 'a',
      order,
    });
  });
  for (const id of ['annotate.revision', 'annotate.previousRevision']) {
    menus.contribute({ menu: 'editor/annotation', item: { command: id }, group: 'b' });
  }
  // Then the extensions' actions, after a separator (`addActionsFromExtensions`): the Log's Show in
  // File History, then Git's Options (the platform's extensions before a plugin's, a claim).
  menus.contribute({
    menu: 'editor/annotation',
    item: { command: 'annotate.showInFileHistory' },
    group: 'c',
  });
  menus.contribute({
    menu: 'editor/annotation',
    item: { submenu: 'editor/annotation/options', label: 'Options' },
    group: 'c',
  });
  for (const option of OPTIONS) {
    menus.contribute({
      menu: 'editor/annotation/options',
      item: { command: `annotate.options.${option.id}` },
    });
  }
  for (const [id] of ASPECTS) {
    menus.contribute({
      menu: 'editor/annotation/view',
      item: { command: `annotate.aspect.${id}` },
      group: 'a',
    });
  }
  menus.contribute({
    menu: 'editor/annotation/view',
    item: { submenu: 'editor/annotation/colors', label: 'Colors' },
    group: 'b',
  });
  menus.contribute({
    menu: 'editor/annotation/view',
    item: { submenu: 'editor/annotation/names', label: 'Names' },
    group: 'b',
  });
  // After a separator, as IntelliJ's `AnnotateActionGroup`.
  menus.contribute({
    menu: 'editor/annotation/view',
    item: { command: 'annotate.diffOnHover' },
    group: 'c',
  });
  for (const [id] of COLORS) {
    menus.contribute({
      menu: 'editor/annotation/colors',
      item: { command: `annotate.colors.${id}` },
    });
  }
  for (const [id] of NAMES) {
    menus.contribute({
      menu: 'editor/annotation/names',
      item: { command: `annotate.names.${id}` },
    });
  }
}
