// The Agent Sessions tool window (decision "Agent sessions"): the project's Claude Code sessions,
// the latest first, not grouped (Ido: "by default every work tree would have only a single session,
// so grouping doesn't make a lot of sense"), each with its status, its name (its first prompt), the
// worktree and branch it's working in now, and when it was last active. The host keeps them, from
// the hooks of the agents it starts (`sessions.list`, `sessions.changed`).

import { computed, effect, ObservableMap, untracked } from '@cerebro-ide/reactive';
import { onCleanup } from '@cerebro-ide/jsx';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { agentLabels, type AgentState } from './agents.js';
import { formatCommitDate } from './dates.js';
import { activeProject, projects, worktreeHolding, type ProjectState } from './environments.js';

/** A session, as the host keeps it. */
export interface Session {
  id: string;
  /** Its first prompt, cut short; empty until it has one. */
  name: string;
  /** The folder it's working in now. */
  cwd: string;
  state: AgentState;
  /** When it was last active, in milliseconds since the epoch. */
  time: number;
}

/** The sessions, by id, each with the project whose host keeps it. */
export const agentSessions = new ObservableMap<string, Session & { project: string }>();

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

/** Listens to the hosts' sessions, each known by its host's project. */
export function setupSessions(
  onNotification: (
    listener: (project: string, method: string, params: unknown) => void,
  ) => () => void,
): void {
  onNotification((project, method, params) => {
    if (method !== 'sessions.changed') return;
    const session = params as Session;
    agentSessions.set(session.id, { ...session, project });
  });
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

export function AgentSessions(): Node {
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
        row={(id) => () => {
          // Shown, so known.
          const session = agentSessions.get(id) as Session;
          return [
            <span
              class={`playground-agent playground-agent--${session.state}`}
              role="img"
              aria-label={agentLabels[session.state]}
            />,
            <span class="playground-sessions__name">{session.name || 'New session'}</span>,
            <span class="playground-sessions__place">{placeOf(session)}</span>,
            <span class="playground-sessions__time">{formatCommitDate(session.time)}</span>,
          ];
        }}
      />
    </div>
  );
}
