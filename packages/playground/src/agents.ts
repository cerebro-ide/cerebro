// Claude Code's sessions, as the projects' hosts keep them (decision "Agent sessions"): what's known
// of each, their groups, and their states in words.

import { ObservableMap } from '@cerebro-ide/reactive';

export type AgentState = 'working' | 'waiting' | 'done';

/** A session, as the host keeps it. */
export interface Session {
  id: string;
  /**
   * The name the user gave it, or Claude Code; else its first prompt, cut short; empty until it has
   * one.
   */
  name: string;
  /** The name given to it here, until Claude Code has it. */
  given?: string;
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

/** A session's tab's id starts with it; the session's own follows. */
export const SESSION_TAB = 'session:';

/** The session a tab shows; undefined for another tab. */
export function sessionOf(tabId: string): string | undefined {
  return tabId.startsWith(SESSION_TAB) ? tabId.slice(SESSION_TAB.length) : undefined;
}
