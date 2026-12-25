// The Agent Sessions tool window (decision "Agent sessions"): the project's Claude Code sessions,
// the latest first, not grouped by worktree (Ido: "by default every work tree would have only a
// single session, so grouping doesn't make a lot of sense") but in the user's own groups (moved by
// drag and drop, and from menus), each with its status, its name (its first prompt), the
// worktree and branch it's working in now, and when it was last active. The host keeps them, from
// the hooks of the agents it starts (`sessions.list`, `sessions.changed`). A session opens in an
// editor tab of its own, kept open when switching; with Follow Session on, the window shows the
// worktree of the session whose tab shows. A session that needs input or finishes while its tab
// doesn't show says so in a balloon; one finished stays unseen until its tab shows.

import {
  computed,
  effect,
  ObservableMap,
  ObservableSet,
  signal,
  untracked,
} from '@cerebro-ide/reactive';
import { onCleanup } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { TreeModel, TreeView, type TreeDrag } from '@cerebro-ide/ui-tree';
import {
  agentLabels,
  agentSessions,
  sessionGroups,
  type AgentState,
  type Session,
  type SessionGroup,
  SESSION_TAB,
  sessionOf,
} from './agents.js';
import { compareRefs } from './compare-branches.js';
import { formatCommitDate } from './dates.js';
import { comparedName } from './diff-viewer.js';
import {
  active,
  activeProject,
  projectOf,
  projects,
  workspace,
  worktreeHolding,
  type ProjectState,
} from './environments.js';
import { allDiffsOf, diffPath, diffRange, isBlankDiff, isBoard, revisionOf } from './tab-ids.js';

/** A session's tab, named as the session is. */
export function sessionTab(id: string): Tab {
  return { id: `${SESSION_TAB}${id}`, title: agentSessions.get(id)?.name || 'New session' };
}

/** A turn's session's name: once its host no longer knows it, what it was asked first, or this turn. */
export function sessionName(session: string, prompt: string): string {
  const first = prompt.split('\n')[0] as string;
  return agentSessions.has(session) || first === '' ? sessionTab(session).title : first;
}

/**
 * A tab's title as shown: a session's its session's name as it is now, the tab staying the same as
 * it changes (a tab put in its place would have its Chat made again); another's its own.
 */
export function tabTitle(tab: Tab): string {
  const session = sessionOf(tab.id);
  return session === undefined ? tab.title : sessionTab(session).title;
}

/**
 * A tab's tooltip: a session's name and where it works, the path of the file a diff or a repository
 * version is of, or what's compared; a file's own path.
 */
export function tabTip(tab: Tab): string {
  const id = sessionOf(tab.id);
  if (id !== undefined) {
    const session = agentSessions.get(id);
    return session ? `${tabTitle(tab)}\n${placeOf(session)}` : tabTitle(tab);
  }
  const version = revisionOf(tab.id);
  if (version) return `${version.path} (${version.hash})`;
  const path = diffPath(tab.id);
  if (path !== undefined) return comparedName(diffRange(tab.id), path) ?? path;
  return compareRefs(tab.id) || allDiffsOf(tab.id) || isBlankDiff(tab.id) || isBoard(tab.id)
    ? tab.title
    : tab.id;
}

/** The session whose tab shows, if one's does. Read reactively. */
export function sessionShown(): string | undefined {
  const tab = active()?.editor.activeGroup.activeTab;
  return tab && sessionOf(tab.id);
}

/**
 * Whether to type a prompt to a session: asked when it's waiting for the user, as one asking
 * something (a permission) doesn't take it (measured on 2.1.355). It may not be asking: no hook
 * of a Claude Code before 2.1.335 tells an interrupted turn's end. `what` is what wouldn't reach it, in words.
 */
export async function takesPrompt(id: string, what: string): Promise<boolean> {
  if (agentSessions.get(id)?.state !== 'waiting') return true;
  const answer = await openDialog<true>({
    title: 'Claude Is Waiting for You',
    ok: { label: 'Send Anyway', accept: () => true },
    content: () => (
      <div class="playground-question">
        <p>{`If “${sessionTab(id).title}” is asking a question, ${what} won’t reach it: answer it first.`}</p>
      </div>
    ),
  }).result;
  return answer === true;
}

const FOLLOW = 'cerebro.sessions.follow';

/** Follow Session: on unless turned off (Ido: "it should be enabled by default"). */
export const followSession = signal(localStorage.getItem(FOLLOW) !== 'false');

/** Turns Follow Session on or off, kept for the next run. */
export function toggleFollow(): void {
  followSession.set(!followSession.peek());
  localStorage.setItem(FOLLOW, String(followSession.peek()));
}

/**
 * While Follow Session is on, the session whose tab is chosen takes the window to the worktree it
 * works in (`open` opens or shows it), its tab showing there; and with it when it moves. Off,
 * nothing switches. Switching worktrees doesn't: a worktree whose tab shown is another's session
 * would send the window back there.
 */
export function setupFollow(open: (worktree: string) => void): void {
  /** What was last seen: the environment, the tab shown in it, and the worktree of its session. */
  let seen:
    { env: string | undefined; tab: string | undefined; worktree: string | undefined } | undefined;
  effect(() => {
    if (!followSession.get()) {
      seen = undefined;
      return undefined;
    }
    const tab = workspace.active?.editor.activeGroup.active;
    const session = agentSessions.get(sessionOf(tab ?? '') ?? '');
    // Its folder's worktree: one the session made is known once the worktrees are read again.
    const worktree = session && worktreeHolding(session.cwd);
    const now = { env: workspace.activeId, tab, worktree };
    const was = seen;
    seen = now;
    // Turned on, a tab chosen, or its session moved; not another worktree shown.
    if (was && (was.env !== now.env || (was.tab === now.tab && was.worktree === worktree))) {
      return undefined;
    }
    if (!session || worktree === undefined || worktree === now.env) return undefined;
    untracked(() => {
      open(worktree);
      const tab = sessionTab(session.id);
      const editor = workspace.get(worktree).editor;
      const group = editor.groups.find((g) => g.tabs.some((t) => t.id === tab.id));
      if (group) editor.activate(group.id, tab.id);
      else editor.open(tab);
    });
    return undefined;
  });
}

/** Projects whose sessions were asked for. */
const asked = new Set<string>();
/** Those whose sessions were read, or couldn't be. */
const read = new ObservableSet<string>();

/**
 * Whether the sessions of a worktree's project are known, if it has a host to ask. A session's tab
 * waits for it: one there from the last run would start as a new one, under an id that's taken.
 */
export function sessionsRead(worktree: string): boolean {
  const project = projectOf(worktree);
  return project?.host === undefined || read.has(project.path);
}

/** Takes in a project's sessions, once: those heard of since stay as they are. */
async function load(project: ProjectState): Promise<void> {
  if (asked.has(project.path)) return;
  asked.add(project.path);
  try {
    const [list, groups] = (await Promise.all([
      project.host?.request('sessions.list'),
      project.host?.request('groups.list'),
    ])) as [Session[] | undefined, SessionGroup[] | undefined];
    for (const session of list ?? []) {
      if (!agentSessions.has(session.id)) {
        agentSessions.set(session.id, { ...session, project: project.path });
      }
    }
    if (!sessionGroups.has(project.path)) sessionGroups.set(project.path, groups ?? []);
  } catch (error) {
    console.error('Reading the sessions failed', error);
  }
  read.add(project.path);
}

/**
 * Listens to the hosts' sessions, each known by its host's project. A session that moves has
 * `moved` told its project: it may have made a worktree of its own (Claude Code's EnterWorktree).
 */
export function setupSessions(
  onNotification: (
    listener: (project: string, method: string, params: unknown) => void,
  ) => () => void,
  setup: {
    moved: (project: string) => void;
    /** A session in its tab needs input, or finished, while the tab doesn't show. */
    calls: (session: Session) => void;
    /** A session needs input, or finished, wherever it runs and whatever shows. */
    turned: (session: Session & { project: string }) => void;
    /** Whether a session runs in a tab of its own. */
    running: (id: string) => boolean;
  },
): void {
  onNotification((project, method, params) => {
    if (method === 'groups.changed') sessionGroups.set(project, params as SessionGroup[]);
    if (method === 'sessions.transcript') {
      const { id } = params as { id: string };
      written.set(id, (written.get(id) ?? 0) + 1);
    }
    if (method === 'sessions.turned') {
      const { id } = params as { id: string };
      turnsKept.set(id, (turnsKept.get(id) ?? 0) + 1);
    }
    if (method !== 'sessions.changed') return;
    const session = params as Session;
    const before = agentSessions.get(session.id);
    if (before && before.cwd !== session.cwd) setup.moved(project);
    // Its tab takes its name as it's shown (`tabTitle`).
    agentSessions.set(session.id, { ...session, project });
    const calling = session.state !== 'working' && session.state !== before?.state;
    // Not one first heard of as it ends: it was never at work.
    if (calling && before) setup.turned({ ...session, project });
    if (calling && setup.running(session.id) && !shown(session.id)) {
      if (session.state === 'done') unseen.add(session.id);
      setup.calls(session);
    }
  });
  // Read as their project opens: tabs, their worktrees' dots and the sessions at work are of them too.
  effect(() => {
    for (const project of projects.get()) void untracked(() => load(project));
    return undefined;
  });
  // Seen once its tab shows.
  effect(() => {
    for (const id of unseen) if (shown(id)) untracked(() => unseen.delete(id));
    return undefined;
  });
}

/**
 * How often each session's transcript was told written since its Chat first asked for it: read
 * again on each, as its host watches it from then on.
 */
export const written = new ObservableMap<string, number>();

/** How often a turn of each session was kept, once ended: only then is what it changed all known. */
export const turnsKept = new ObservableMap<string, number>();

/** How many background tasks a session has running, beside it; nothing when none. */
export function TaskCount(props: { id: string }): Node {
  return (
    <>
      {() => {
        const count = agentSessions.get(props.id)?.tasks?.length ?? 0;
        if (count === 0) return null;
        const words = `${String(count)} background ${count === 1 ? 'task' : 'tasks'} running`;
        return (
          <span class="playground-tasks" title={words} aria-label={words}>
            {String(count)}
          </span>
        );
      }}
    </>
  );
}

/** Sessions done since their tab last showed. */
export const unseen = new ObservableSet<string>();

/** Whether a session's tab shows: the tab active in a group of the active environment. */
function shown(id: string): boolean {
  const tab = sessionTab(id).id;
  return workspace.active?.editor.groups.some((g) => g.active === tab) === true;
}

/** The states a worktree's tab tells, the first found: what needs you comes before all else. */
const TOLD: readonly AgentState[] = ['waiting', 'working', 'done'];

/**
 * A dot on a worktree's tab for the sessions working in it: one needs input, else one works, else
 * one is done and not yet seen; nothing otherwise.
 */
export function AgentBadge(props: { worktree: string }): () => Node | null {
  return () => {
    const states = [...agentSessions.values()]
      .filter((s) => s.state !== 'done' || unseen.has(s.id))
      .filter((s) => worktreeHolding(s.cwd) === props.worktree)
      .map((s) => s.state);
    const state = TOLD.find((told) => states.includes(told));
    if (state === undefined) return null;
    return (
      <span
        class={`playground-agent playground-agent--${state}`}
        role="img"
        aria-label={agentLabels[state]}
      />
    );
  };
}

/** The worktree a session works in, and its branch, if it has one; else its folder's name. */
function whereWorks(session: Session): { id?: string; name: string; branch: string } {
  const worktree = worktreeHolding(session.cwd);
  const spec = projects
    .get()
    .flatMap((p) => p.worktrees.get())
    .find((w) => w.id === worktree);
  return spec ?? { name: session.cwd.replace(/^.*[\\/]/, ''), branch: '' };
}

/** Where a session is working: its worktree's name and branch, else its folder's name. */
export function placeOf(session: Session): string {
  const { name, branch } = whereWorks(session);
  return branch === '' ? name : `${name} · ${branch}`;
}

/** What of where its session works a session's tab says after its name (Settings' Editor Tabs). */
export type SessionTabShows = 'elsewhere' | 'worktree' | 'branch' | 'both' | 'none';

/**
 * Where a session works, as its tab in the worktree `at` says it, as `shows`: by default only the
 * name of another worktree than that one, whose own tab is selected above.
 */
export function placeInTab(
  session: Session,
  shows: SessionTabShows,
  at: string,
): string | undefined {
  if (shows === 'none') return undefined;
  if (shows === 'both') return placeOf(session);
  const { id, name, branch } = whereWorks(session);
  if (shows === 'branch') return branch || name;
  return shows === 'elsewhere' && id === at ? undefined : name;
}

const BY_STATUS = 'cerebro.sessions.byStatus';

/** View Options' Group by Status: off unless turned on (Ido: "some people might like it"). */
export const byStatus = signal(localStorage.getItem(BY_STATUS) === 'true');

/** Turns Group by Status on or off, kept for the next run. */
export function toggleByStatus(): void {
  byStatus.set(!byStatus.peek());
  localStorage.setItem(BY_STATUS, String(byStatus.peek()));
}

/** The Agent Sessions window's View Options. */
export const SESSIONS_VIEW = 'agentSessions/view';

/** The statuses' groups, in order: what needs you first. */
const GROUPS: readonly AgentState[] = ['waiting', 'working', 'done'];
const GROUP_NAMES: Readonly<Record<AgentState, string>> = {
  waiting: 'Needs Input',
  working: 'Working',
  done: 'Done',
};
/** A status's row: `status:<state>`, or `status:<state>:<group>` in a group of the user's. */
const STATUS = 'status:';
/** A group of the user's row: `group:<id>`. */
const GROUP = 'group:';

/** The group of the selected row: a group of the user's, or the one its session or status is in. */
export const selectedGroup = signal<string | undefined>(undefined);

/** The active project's host, which keeps its sessions and groups. */
function activeHost() {
  return activeProject()?.host;
}

/** A new group, last, in the active project. */
export async function addGroup(name: string): Promise<SessionGroup | undefined> {
  return (await activeHost()?.request('groups.add', { name })) as SessionGroup | undefined;
}

/** Names a group of the active project. */
export async function renameGroup(id: string, name: string): Promise<void> {
  await activeHost()?.request('groups.rename', { id, name });
}

/** Moves a group of the active project to a place among the others (its index once taken out). */
export async function moveGroup(id: string, index: number): Promise<void> {
  await activeHost()?.request('groups.move', { id, index });
}

/** Deletes a group of the active project; its sessions are left in none. */
export async function removeGroup(id: string): Promise<void> {
  await activeHost()?.request('groups.remove', { id });
}

/**
 * Puts a session of the active project in a group, or none: a new one, not heard of yet, is in it
 * from its first prompt.
 */
export async function setSessionGroup(id: string, group: string | undefined): Promise<void> {
  await activeHost()?.request('sessions.group', { id, group: group ?? null });
}

/** The active project's groups, in their order: none until read. */
export function activeGroups(): readonly SessionGroup[] {
  // Asked while the window shows, which it does for a project.
  return sessionGroups.get((activeProject() as ProjectState).path) ?? [];
}

/** A group of the active project, by its id. */
export function groupNamed(id: string): SessionGroup | undefined {
  return activeGroups().find((g) => g.id === id);
}

/** A group's menu, in the Agent Sessions window. */
export const GROUP_MENU = 'agentSessions/group';

/** A session's menu, in the Agent Sessions window. */
export const SESSION_MENU = 'agentSessions/session';

/** The host that keeps a session, which is known. */
export function hostOf(id: string) {
  // Unknown while a kept tab's session isn't heard of yet.
  const session = agentSessions.get(id) as (Session & { project: string }) | undefined;
  return projects.get().find((p) => p.path === session?.project)?.host;
}

/** Names a session, through the host that keeps it, which tells of it as changed. */
export async function renameSession(id: string, name: string): Promise<void> {
  // Named from the list, so known.
  await hostOf(id)?.request('sessions.rename', { id, name });
}

/** A prompt sent in a session, as its host reads it from the session's transcript. */
interface Prompt {
  id: string;
  text: string;
  time: number;
}

/** A prompt's row: `prompt:<session>:<id>`. */
const PROMPT = 'prompt:';

/** The session a prompt's row is under. */
function promptSession(key: string): string {
  return key.slice(PROMPT.length, key.indexOf(':', PROMPT.length));
}

/**
 * The project's sessions; `open` opens one's tab (at one of its prompts, from its row), `menu` opens
 * the menu of those selected, `groupMenu` a group's of the user's.
 */
export function AgentSessions(props: {
  open: (id: string, prompt?: string) => void;
  /** The menu of a session's row, for every session selected. */
  menu: (event: MouseEvent, ids: readonly string[]) => void;
  groupMenu: (event: MouseEvent, group: string) => void;
}): Node {
  const project = computed(() => activeProject());
  const shown = computed(() => {
    const path = project.get()?.path;
    return [...agentSessions.values()]
      .filter((s) => s.project === path)
      .sort((a, b) => b.time - a.time)
      .map((s) => s.id);
  });
  const groups = computed(activeGroups);
  /** The sessions in a group of the user's, or in none (''), in the order shown. */
  const inGroup = (group: string) =>
    shown.get().filter((id) => (agentSessions.get(id)?.group ?? '') === group);
  /** Of those, a status's. */
  const inStatus = (state: string, group: string) =>
    inGroup(group).filter((id) => agentSessions.get(id)?.state === state);
  /** A level's rows: its sessions, or grouped by status, the statuses that have sessions. */
  const level = (group: string): string[] =>
    byStatus.get()
      ? GROUPS.filter((state) => inStatus(state, group).length > 0).map((state) =>
          group === '' ? `${STATUS}${state}` : `${STATUS}${state}:${group}`,
        )
      : inGroup(group);
  /** A status row's state and group. */
  const statusOf = (key: string): [AgentState, string] => {
    const [state, group = ''] = key.slice(STATUS.length).split(':') as [AgentState, string?];
    return [state, group];
  };
  /** The prompts read, by their rows' keys. */
  const prompts = new Map<string, Prompt>();
  /** A session's prompts, from its host, read as it's expanded and again as it changes. */
  const promptsOf = async (id: string): Promise<string[]> => {
    const list = ((await hostOf(id)?.request('sessions.prompts', { id })) ?? []) as Prompt[];
    return list.map((prompt) => {
      const key = `${PROMPT}${id}:${prompt.id}`;
      prompts.set(key, prompt);
      return key;
    });
  };
  /** Whether a row is a session's. */
  const isSession = (key: string) =>
    !key.startsWith(GROUP) && !key.startsWith(STATUS) && !key.startsWith(PROMPT);
  // The user's groups first, in their order, then the sessions in none, as IntelliJ's changelists
  // over the changes Group By sorts; each session's prompts under it.
  const model = new TreeModel<string>({
    children: (node) => {
      if (node === undefined) return [...groups.get().map((g) => `${GROUP}${g.id}`), ...level('')];
      if (node.startsWith(GROUP)) return level(node.slice(GROUP.length));
      if (isSession(node)) return promptsOf(node);
      const [state, group] = statusOf(node);
      return inStatus(state, group);
    },
    key: (node) => node,
    isLeaf: (node) => node.startsWith(PROMPT),
  });
  /** Groups seen: each is expanded when first seen, and stays as the user leaves it. */
  const seen = new Set<string>();
  const sync = effect(() => {
    shown.get();
    byStatus.get();
    const keys = groups.get().map((g) => g.id);
    for (const group of ['', ...keys]) {
      const statuses = GROUPS.map((state) =>
        group === '' ? `${STATUS}${state}` : `${STATUS}${state}:${group}`,
      );
      for (const key of [...(group === '' ? [] : [`${GROUP}${group}`]), ...statuses]) {
        if (seen.has(key)) continue;
        seen.add(key);
        untracked(() => model.expanded.add(key));
      }
    }
    // Read again as the list changes; not as part of this effect, which the reading would run again.
    void untracked(() => model.refresh());
    return undefined;
  });
  /** The group a row is, or is in: a group of the user's, a session's, a status's; else none. */
  const groupFor = (key: string | undefined): string | undefined =>
    key === undefined
      ? undefined
      : key.startsWith(GROUP)
        ? key.slice(GROUP.length)
        : key.startsWith(STATUS)
          ? statusOf(key)[1] || undefined
          : agentSessions.get(key.startsWith(PROMPT) ? promptSession(key) : key)?.group;
  /**
   * Dragged: sessions into a group, or out of all (onto those in none, or below the rows), to the
   * group they're dropped on or in; a group before or after another, to reorder them.
   */
  const drag: TreeDrag<string> = {
    canDrag: (key) => key.startsWith(GROUP) || isSession(key),
    target: (dragged, over, position) => {
      const [first] = dragged;
      if (first?.startsWith(GROUP)) {
        // One group at a time, moved beside another.
        if (dragged.length > 1 || position === 'into' || !over?.startsWith(GROUP)) return undefined;
        return over === first ? undefined : { key: over, position };
      }
      if (dragged.some((key) => key.startsWith(GROUP))) return undefined;
      const group = groupFor(over);
      // Somewhere they aren't all already.
      if (dragged.every((id) => agentSessions.get(id)?.group === group)) return undefined;
      return { key: group === undefined ? undefined : `${GROUP}${group}`, position: 'into' };
    },
    drop: (dragged, target) => {
      const [first] = dragged as [string];
      if (first.startsWith(GROUP)) {
        const others = groups.get().filter((g) => `${GROUP}${g.id}` !== first);
        const at = others.findIndex((g) => `${GROUP}${g.id}` === target.key);
        void moveGroup(first.slice(GROUP.length), target.position === 'after' ? at + 1 : at);
        return;
      }
      const group = target.key?.slice(GROUP.length);
      for (const id of dragged) void setSessionGroup(id, group);
    },
  };
  // The group New Session starts in.
  const chosen = effect(() => {
    const key = [...model.selection].find((k) => k === model.selected);
    const group = groupFor(key);
    untracked(() => {
      selectedGroup.set(group);
    });
    return undefined;
  });
  onCleanup(() => {
    sync.dispose();
    chosen.dispose();
    selectedGroup.set(undefined);
  });
  return (
    <div class="playground-sessions">
      {() =>
        shown.get().length === 0 && groups.get().length === 0 ? (
          // Its words for none, as the Commit window's.
          <p class="playground-code__note">No sessions yet</p>
        ) : null
      }
      <TreeView
        model={model}
        label="Agent Sessions"
        drag={drag}
        // A session opens on a double click, as a file does; a group expands.
        openParents={isSession}
        onOpen={(id) => {
          // A prompt opens its session, there.
          if (!id.startsWith(PROMPT)) props.open(id);
          else {
            const session = promptSession(id);
            props.open(session, id.slice(PROMPT.length + session.length + 1));
          }
        }}
        onContextMenu={(event, id) => {
          // A status and a prompt have none.
          if (id.startsWith(GROUP)) props.groupMenu(event, id.slice(GROUP.length));
          else if (isSession(id)) props.menu(event, model.selectedNodes.filter(isSession));
        }}
        row={(id) => () => {
          if (id.startsWith(GROUP)) {
            const group = id.slice(GROUP.length);
            return [
              <span class="playground-sessions__group">
                {groups.get().find((g) => g.id === group)?.name}
              </span>,
              <span class="playground-sessions__count">{String(inGroup(group).length)}</span>,
            ];
          }
          if (id.startsWith(PROMPT)) {
            // Shown once read.
            const prompt = prompts.get(id) as Prompt;
            return [
              <span class="playground-sessions__prompt">{prompt.text.split('\n', 1)[0]}</span>,
              <span class="playground-sessions__time">{formatCommitDate(prompt.time)}</span>,
            ];
          }
          if (id.startsWith(STATUS)) {
            const [state, group] = statusOf(id);
            return [
              <span class="playground-sessions__group">{GROUP_NAMES[state]}</span>,
              <span class="playground-sessions__count">
                {String(inStatus(state, group).length)}
              </span>,
            ];
          }
          // Shown, so known.
          const session = agentSessions.get(id) as Session;
          return [
            <span
              class={`playground-agent playground-agent--${session.state}`}
              role="img"
              aria-label={agentLabels[session.state]}
            />,
            <span
              class={() =>
                unseen.has(id)
                  ? 'playground-sessions__name playground-sessions__name--unseen'
                  : 'playground-sessions__name'
              }
            >
              {session.name || 'New session'}
            </span>,
            <TaskCount id={id} />,
            <span class="playground-sessions__place">{placeOf(session)}</span>,
            <span class="playground-sessions__time">{formatCommitDate(session.time)}</span>,
          ];
        }}
      />
    </div>
  );
}
