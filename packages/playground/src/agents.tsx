// Each worktree's agent (the Claude tool window's `claude`): its status, from the host's
// `agent.status` notifications (Claude Code's hooks), shown on the environment tabs and in the
// status bar; and its session, kept so the agent resumes it after the app restarts. And the
// projects' sessions, as their hosts keep them (decision "Agent sessions").

import { ObservableMap } from '@cerebro-ide/reactive';

export type AgentState = 'working' | 'waiting' | 'done';

/** The agent's terminal key for a worktree. */
export const agentKey = (worktree: string) => `claude:${worktree}`;

/** Each worktree's agent's state, while it has one. */
export const agentStates = new ObservableMap<string, AgentState>();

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
  /** Since when it's in its state, as `time`, if known. */
  since?: number;
  /**
   * The last thing heard of it, in a line: the tool it asks to use or used last, and what for; or,
   * without a tool, the prompt it was sent, or its answer's start.
   */
  last?: { tool?: string; text: string };
  /** The user's group it's in, if any. */
  group?: string;
  /** Its background tasks running, by id, if any. */
  tasks?: string[];
  /** The model it runs, its effort and its context window's size, as its last hook told them. */
  model?: string;
  effort?: string;
  window?: number;
}

/** The sessions, by id, each with the project whose host keeps it. */
export const agentSessions = new ObservableMap<string, Session & { project: string }>();

/** A group of sessions, the user's own. */
export interface SessionGroup {
  id: string;
  name: string;
}

/** Each project's groups of sessions, in their order. */
export const sessionGroups = new ObservableMap<string, readonly SessionGroup[]>();

/** Each state in words. */
export const agentLabels: Record<AgentState, string> = {
  working: 'Claude is working',
  waiting: 'Claude is waiting for you',
  done: 'Claude is done',
};

/** Where each worktree's agent session is kept, for resuming. */
const SESSIONS = 'cerebro.agentSessions';

function sessions(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function saveSession(worktree: string, id: string | undefined): void {
  const all = Object.entries(sessions()).filter(([w]) => w !== worktree);
  if (id !== undefined) all.push([worktree, id]);
  localStorage.setItem(SESSIONS, JSON.stringify(Object.fromEntries(all)));
}

/** Listens to the host's agent statuses. */
export function setupAgents(
  onNotification: (listener: (method: string, params: unknown) => void) => () => void,
): void {
  onNotification((method, params) => {
    if (method !== 'agent.status') return;
    const { key, state, sessionId, subagent } = params as {
      key: string;
      state: AgentState;
      sessionId?: string;
      subagent?: boolean;
    };
    if (!key.startsWith('claude:')) return;
    const worktree = key.slice('claude:'.length);
    // A subagent's work leaves its agent as it is, but for the leave it waits for, or waited for.
    const asking = [state, agentStates.get(worktree)].includes('waiting');
    if (!subagent || asking) agentStates.set(worktree, state);
    if (sessionId !== undefined) saveSession(worktree, sessionId);
  });
}

/** The session of the worktree's agent: running, or its last. */
export function agentSession(worktree: string): string | undefined {
  return sessions()[worktree];
}

/** The agent's arguments: resuming its last session, if it had one. */
export function agentArgs(worktree: string): string[] {
  const id = agentSession(worktree);
  return id === undefined ? [] : ['--resume', id];
}

/**
 * The agent's process ended: it has no state. If it failed (say, its session was gone), it starts
 * a new session next time rather than failing again.
 */
export function agentEnded(worktree: string, exitCode: number): void {
  agentStates.delete(worktree);
  if (exitCode !== 0) saveSession(worktree, undefined);
}

/** A dot for the worktree's agent's state, on its environment tab; nothing without one. */
export function AgentBadge(props: { worktree: string }): () => Node | null {
  return () => {
    const state = agentStates.get(props.worktree);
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

/** The active worktree's agent's state, in words, for the status bar. */
export function agentText(worktree: string | undefined): string {
  const state = worktree === undefined ? undefined : agentStates.get(worktree);
  return state === undefined ? 'Claude' : agentLabels[state];
}
