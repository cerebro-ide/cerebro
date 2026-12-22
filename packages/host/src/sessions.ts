// The project's agent sessions (Claude Code's), many to a project, each knowing where it's working
// now: from the hooks of the agents the host starts, whose input carries the session's id and
// folder (`cwd`, measured: a session that enters a worktree with Claude Code's EnterWorktree gives
// the worktree from then on). Kept in a file of the project's in the app's data folder, so they
// outlast a restart (decision "Agent sessions").

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AgentState, AgentStatus } from './agents.js';

/** The longest name made from a first prompt, in characters. */
const NAME_LIMIT = 100;

export interface Session {
  /** Claude Code's session id. */
  id: string;
  /** Its first prompt, cut short, until renamed; empty until it has one. */
  name: string;
  /** The folder it's working in now. */
  cwd: string;
  state: AgentState;
  /** When it was last heard from, in milliseconds since the epoch. */
  time: number;
}

function isSession(value: unknown): value is Session {
  const s = value as Partial<Session> | null;
  return (
    typeof s?.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.cwd === 'string' &&
    (s.state === 'working' || s.state === 'waiting' || s.state === 'done') &&
    typeof s.time === 'number'
  );
}

/** A prompt as a name: its first line, cut short. */
export function nameOf(prompt: string): string {
  // Split, a text has a line, if empty.
  const line = prompt.trim().split(/\r?\n/, 1)[0] as string;
  return line.length > NAME_LIMIT ? `${line.slice(0, NAME_LIMIT - 1)}…` : line;
}

export class SessionStore {
  readonly #sessions = new Map<string, Session>();
  /** Saves, one after another, so the last one written is the latest. */
  #saving: Promise<void> = Promise.resolve();

  /** `file`: where they're kept; without one, they're kept while the host runs. */
  private constructor(
    private readonly file: string | undefined,
    private readonly now: () => number,
  ) {}

  /** The sessions kept in `file`, if it can be read; none otherwise. */
  static async open(file: string | undefined, now: () => number = Date.now): Promise<SessionStore> {
    const store = new SessionStore(file, now);
    if (file === undefined) return store;
    try {
      const saved = JSON.parse(await readFile(file, 'utf8')) as unknown;
      for (const session of Array.isArray(saved) ? saved.filter(isSession) : []) {
        store.#sessions.set(session.id, session);
      }
    } catch {
      // None kept yet, or unreadable: none.
    }
    return store;
  }

  /** The sessions, the latest first. */
  list(): Session[] {
    return [...this.#sessions.values()].sort((a, b) => b.time - a.time);
  }

  /**
   * A hook was heard: its session made or updated, and kept. Undefined for a hook without a session
   * or a folder.
   */
  heard(status: AgentStatus): Session | undefined {
    const { sessionId: id, cwd } = status;
    if (id === undefined || cwd === undefined) return undefined;
    const before = this.#sessions.get(id);
    const prompt = status.prompt === undefined ? '' : nameOf(status.prompt);
    const session: Session = {
      id,
      name: before?.name || prompt,
      cwd,
      state: status.state,
      time: this.now(),
    };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** Names a session, as its menu's Rename; undefined for one not kept. */
  rename(id: string, name: string): Session | undefined {
    const before = this.#sessions.get(id);
    if (!before) return undefined;
    const session = { ...before, name };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** Done once what was asked to be kept is written. */
  saved(): Promise<void> {
    return this.#saving;
  }

  #save(): void {
    const file = this.file;
    if (file === undefined) return;
    const text = JSON.stringify(this.list());
    this.#saving = this.#saving.then(async () => {
      try {
        await mkdir(dirname(file), { recursive: true });
        // Whole or not at all: a write cut short leaves the last one.
        await writeFile(`${file}.tmp`, text);
        await rename(`${file}.tmp`, file);
      } catch (error) {
        console.error('Keeping the sessions failed', error);
      }
    });
  }
}
