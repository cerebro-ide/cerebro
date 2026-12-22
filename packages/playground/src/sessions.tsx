// The Agent Sessions tool window (decision "Agent sessions"): the project's Claude Code sessions,
// the latest first, not grouped (Ido: "by default every work tree would have only a single session,
// so grouping doesn't make a lot of sense"), each with its status, its name (its first prompt), the
// worktree and branch it's working in now, and when it was last active. The host keeps them, from
// the hooks of the agents it starts (`sessions.list`, `sessions.changed`). A session opens in an
// editor tab of its own, kept open when switching; with Follow Session on, the window shows the
// worktree of the session whose tab shows. A session that needs input or finishes while its tab
// doesn't show says so in a balloon; one finished stays unseen until its tab shows.

import { computed, effect, ObservableSet, signal, untracked } from '@cerebro-ide/reactive';
import { onCleanup } from '@cerebro-ide/jsx';
import type { Tab } from '@cerebro-ide/layout';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { agentLabels, agentSessions, type Session } from './agents.js';
import { formatCommitDate } from './dates.js';
import {
  activeProject,
  projects,
  workspace,
  worktreeHolding,
  type ProjectState,
} from './environments.js';

const TAB = 'session:';

/** A session's tab, named as the session is. */
export function sessionTab(id: string): Tab {
  return { id: `${TAB}${id}`, title: agentSessions.get(id)?.name || 'New session' };
}

/** The session a tab shows; undefined for another tab. */
export function sessionOf(tabId: string): string | undefined {
  return tabId.startsWith(TAB) ? tabId.slice(TAB.length) : undefined;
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

/** Takes in a project's sessions, once: those heard of since stay as they are. */
async function load(project: ProjectState): Promise<void> {
  if (asked.has(project.path)) return;
  asked.add(project.path);
  try {
    const list = (await project.host?.request('sessions.list')) as Session[] | undefined;
    for (const session of list ?? []) {
      if (!agentSessions.has(session.id)) {
        agentSessions.set(session.id, { ...session, project: project.path });
      }
    }
  } catch (error) {
    console.error('Reading the sessions failed', error);
  }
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
    /** Whether a session runs in a tab of its own. */
    running: (id: string) => boolean;
  },
): void {
  onNotification((project, method, params) => {
    if (method !== 'sessions.changed') return;
    const session = params as Session;
    const before = agentSessions.get(session.id);
    if (before && before.cwd !== session.cwd) setup.moved(project);
    const named = before?.name !== session.name;
    agentSessions.set(session.id, { ...session, project });
    // Its tab takes its name, wherever it's open.
    if (named) {
      const tab = sessionTab(session.id);
      workspace.replaceTab(tab.id, tab);
    }
    // A session in a tab of its own: the Claude tool window's agent says so on its worktree's tab.
    const calling = session.state !== 'working' && session.state !== before?.state;
    if (calling && setup.running(session.id) && !shown(session.id)) {
      if (session.state === 'done') unseen.add(session.id);
      setup.calls(session);
    }
  });
  // Seen once its tab shows.
  effect(() => {
    for (const id of unseen) if (shown(id)) untracked(() => unseen.delete(id));
    return undefined;
  });
}

/** Sessions done since their tab last showed. */
export const unseen = new ObservableSet<string>();

/** Whether a session's tab shows: the tab active in a group of the active environment. */
function shown(id: string): boolean {
  const tab = sessionTab(id).id;
  return workspace.active?.editor.groups.some((g) => g.active === tab) === true;
}

/** The active project's sessions working, needing input, and done unseen, in words; empty if none. */
export function activity(): string {
  const path = activeProject()?.path;
  const mine = [...agentSessions.values()].filter((s) => s.project === path);
  const count = (n: number, words: string) => (n === 0 ? [] : [`${String(n)} ${words}`]);
  return [
    ...count(mine.filter((s) => s.state === 'working').length, 'working'),
    ...count(
      mine.filter((s) => s.state === 'waiting').length,
      mine.filter((s) => s.state === 'waiting').length === 1 ? 'needs input' : 'need input',
    ),
    ...count(mine.filter((s) => unseen.has(s.id)).length, 'done'),
  ].join(' · ');
}

/** Where a session is working: its worktree's name and branch, else its folder's name. */
export function placeOf(session: Session): string {
  const worktree = worktreeHolding(session.cwd);
  const spec = projects
    .get()
    .flatMap((p) => p.worktrees.get())
    .find((w) => w.id === worktree);
  if (!spec) return session.cwd.replace(/^.*[\\/]/, '');
  return spec.branch === '' ? spec.name : `${spec.name} · ${spec.branch}`;
}

/** A session's menu, in the Agent Sessions window. */
export const SESSION_MENU = 'agentSessions/session';

/** Names a session, through the host that keeps it, which tells of it as changed. */
export async function renameSession(id: string, name: string): Promise<void> {
  // Named from the list, so known.
  const session = agentSessions.get(id) as Session & { project: string };
  const host = projects.get().find((p) => p.path === session.project)?.host;
  await host?.request('sessions.rename', { id, name });
}

/** The project's sessions; `open` opens one's tab, `menu` opens one's menu. */
export function AgentSessions(props: {
  open: (id: string) => void;
  menu: (event: MouseEvent, id: string) => void;
}): Node {
  const project = computed(() => activeProject());
  const shown = computed(() => {
    const path = project.get()?.path;
    return [...agentSessions.values()]
      .filter((s) => s.project === path)
      .sort((a, b) => b.time - a.time)
      .map((s) => s.id);
  });
  const model = new TreeModel<string>({
    children: () => shown.get(),
    key: (id) => id,
    isLeaf: () => true,
  });
  const sync = effect(() => {
    // A window always has a project.
    void load(project.get() as ProjectState);
    shown.get();
    // Read again as the list changes; not as part of this effect, which the reading would run again.
    void untracked(() => model.load(undefined, true));
    return undefined;
  });
  onCleanup(() => {
    sync.dispose();
  });
  return (
    <div class="playground-sessions">
      {() =>
        shown.get().length === 0 ? (
          // Its words for none, as the Commit window's.
          <p class="playground-code__note">No sessions yet</p>
        ) : null
      }
      <TreeView
        model={model}
        label="Agent Sessions"
        onOpen={(id) => {
          props.open(id);
        }}
        onContextMenu={(event, id) => {
          props.menu(event, id);
        }}
        row={(id) => () => {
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
            <span class="playground-sessions__place">{placeOf(session)}</span>,
            <span class="playground-sessions__time">{formatCommitDate(session.time)}</span>,
          ];
        }}
      />
    </div>
  );
}
