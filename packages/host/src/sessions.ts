// The project's agent sessions (Claude Code's), many to a project, each knowing where it's working
// now: from the hooks of the agents the host starts, whose input carries the session's id and
// folder (`cwd`, measured: a session that enters a worktree with Claude Code's EnterWorktree gives
// the worktree from then on). Kept in a file of the project's in the app's data folder, so they
// outlast a restart (decision "Agent sessions"). The user's groups are kept with them, in their
// order, each session in one at most; and the board's cards, which the page alone changes.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { AgentState, AgentStatus, Heard } from './agents.js';
import type { PastSession, Titles } from './session-history.js';

/** The longest name made from a first prompt, in characters. */
const NAME_LIMIT = 100;

export interface Session {
  /** Claude Code's session id. */
  id: string;
  /**
   * The name the user gave it, here or in Claude Code; else the one Claude Code made; else its first
   * prompt, cut short; empty until it has one.
   */
  name: string;
  /** The name last given to it in Claude Code (`/rename`). */
  title?: string;
  /** The name given to it here, until Claude Code has it. */
  given?: string;
  /** The folder it's working in now. */
  cwd: string;
  state: AgentState;
  /** When it was last heard from, in milliseconds since the epoch. */
  time: number;
  /** Since when it's in its state, as `time`; undefined for one kept by an earlier version. */
  since?: number;
  /** The last thing heard of it: what it asks, does, or answered. */
  last?: Heard;
  /** The group it's in, if any. */
  group?: string;
  /** Its transcript, once a hook has told it. */
  transcript?: string;
  /** Its background tasks running, by id; none kept from an earlier run, as they end with it. */
  tasks?: string[];
  /** The model it runs, its effort and its context window's size, as its last hook told them. */
  model?: string;
  effort?: string;
  window?: number;
}

/** A group of sessions, the user's own. */
export interface Group {
  id: string;
  name: string;
}

/** A task for an agent, on the project's board (docs/design-board.md): it may have no session yet. */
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

export function isCard(value: unknown): value is Card {
  const c = value as Partial<Card> | null;
  return (
    typeof c?.id === 'string' &&
    typeof c.title === 'string' &&
    typeof c.text === 'string' &&
    (c.session === undefined || typeof c.session === 'string') &&
    (c.done === undefined || typeof c.done === 'number')
  );
}

function isGroup(value: unknown): value is Group {
  const g = value as Partial<Group> | null;
  return typeof g?.id === 'string' && typeof g.name === 'string';
}

function isSession(value: unknown): value is Session {
  const s = value as Partial<Session> | null;
  return (
    typeof s?.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.cwd === 'string' &&
    (s.state === 'working' || s.state === 'waiting' || s.state === 'done') &&
    typeof s.time === 'number' &&
    (s.group === undefined || typeof s.group === 'string') &&
    (s.transcript === undefined || typeof s.transcript === 'string')
  );
}

/** A session in no group. */
function ungrouped(session: Session): Session {
  const copy = { ...session };
  delete copy.group;
  return copy;
}

/** A prompt as a name: its first line, cut short. */
export function nameOf(prompt: string): string {
  // Split, a text has a line, if empty.
  const line = prompt.trim().split(/\r?\n/, 1)[0] as string;
  return line.length > NAME_LIMIT ? `${line.slice(0, NAME_LIMIT - 1)}…` : line;
}

export class SessionStore {
  readonly #sessions = new Map<string, Session>();
  /** The groups, in the order shown. */
  #groups: Group[] = [];
  /** The board's cards, in the order shown in each of its columns. */
  #cards: readonly Card[] = [];
  /** The groups of sessions not heard of yet: one started in a group is in it from its first hook. */
  readonly #pending = new Map<string, string>();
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
      const saved = JSON.parse(await readFile(file, 'utf8')) as {
        sessions?: unknown;
        groups?: unknown;
        cards?: unknown;
      } | null;
      const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
      store.#groups = list(saved?.groups).filter(isGroup);
      store.#cards = list(saved?.cards).filter(isCard);
      for (const session of list(saved?.sessions).filter(isSession)) {
        // Its agent ended with the last run, and its tasks with it (a claim), whatever it was at.
        delete session.tasks;
        session.state = 'done';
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
   * A hook was heard: its session made or updated, and kept. Undefined for a hook without a session,
   * or one not known without a folder. A subagent's says little of its session: it's as its own agent left it, but for the
   * leave the subagent waits for, or waited for, and what it started.
   */
  heard(status: AgentStatus): Session | undefined {
    const { sessionId: id } = status;
    const before = id === undefined ? undefined : this.#sessions.get(id);
    const cwd = status.cwd ?? before?.cwd;
    if (id === undefined || cwd === undefined) return undefined;
    const asking = [status.state, before?.state].includes('waiting');
    const kept = status.subagent && !asking ? before?.state : undefined;
    const prompt = status.prompt === undefined ? '' : nameOf(status.prompt);
    const state = kept ?? status.state;
    const now = this.now();
    const since = before?.state === state ? before.since : now;
    // As it was while a subagent works, and through a hook that tells nothing of it; a permission's
    // notification, after its request, only says there's one.
    const told =
      kept === undefined && !(status.event === 'Notification' && before?.state === state);
    const last = (told ? status.last : undefined) ?? before?.last;
    const group = before ? before.group : this.#pending.get(id);
    const transcript = status.transcript ?? before?.transcript;
    // Its tasks end with it.
    const tasks = new Set(status.event === 'SessionEnd' ? [] : (status.running ?? before?.tasks));
    if (status.started !== undefined) tasks.add(status.started);
    if (status.ended !== undefined) tasks.delete(status.ended);
    this.#pending.delete(id);
    // The prompt's hook doesn't tell them: kept from before.
    const model = status.model ?? before?.model;
    const effort = status.effort ?? before?.effort;
    const window = status.window ?? before?.window;
    const { title, given } = before ?? {};
    const session: Session = {
      id,
      name: before?.name || prompt,
      ...(title === undefined ? {} : { title }),
      ...(given === undefined ? {} : { given }),
      cwd,
      state,
      time: now,
      ...(since === undefined ? {} : { since }),
      ...(last ? { last } : {}),
      ...(group === undefined ? {} : { group }),
      ...(transcript === undefined ? {} : { transcript }),
      ...(tasks.size === 0 ? {} : { tasks: [...tasks] }),
      ...(model === undefined ? {} : { model }),
      ...(effort === undefined ? {} : { effort }),
      ...(window === undefined ? {} : { window }),
    };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** A session, if kept. */
  get(id: string): Session | undefined {
    return this.#sessions.get(id);
  }

  /** A session there was joins the project's, done; one already kept stays as it is. */
  adopt({ id, name, cwd, time, transcript, title }: PastSession): Session {
    const session = this.#sessions.get(id) ?? {
      id,
      name,
      cwd,
      state: 'done' as const,
      time,
      transcript,
      ...(title === undefined ? {} : { title }),
    };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** A session's model changed; undefined for one not kept. The rest is as it was. */
  switched(id: string, model: string): Session | undefined {
    return this.#change(id, { model });
  }

  /**
   * Names a session, as its menu's Rename: `given` until Claude Code has the name too. Undefined for
   * one not kept.
   */
  rename(id: string, name: string): Session | undefined {
    const had = this.#sessions.get(id)?.title === name;
    return this.#change(id, { name, given: had ? undefined : name });
  }

  /**
   * The names a session has in Claude Code. One given there (`/rename`) is its name here too, once:
   * Claude Code writes it again as the session goes on, so one had already says nothing new, and a
   * name given here since stays. The one Claude Code made is its name while the user gave none.
   * Undefined where nothing changed.
   */
  titled(id: string, { title, summary }: Titles): Session | undefined {
    const before = this.#sessions.get(id);
    if (title !== undefined && title !== before?.title) {
      return this.#change(id, { title, name: nameOf(title), given: undefined });
    }
    const named = before?.title !== undefined || before?.given !== undefined;
    if (named || summary === undefined || nameOf(summary) === before?.name) return undefined;
    return this.#change(id, { name: nameOf(summary) });
  }

  /** Changes some of a session, `given` undefined taking it away. */
  #change(
    id: string,
    to: Partial<Omit<Session, 'given'>> & { given?: string | undefined },
  ): Session | undefined {
    const before = this.#sessions.get(id);
    if (!before) return undefined;
    const { given, ...rest } = { ...before, ...to };
    const session = given === undefined ? rest : { ...rest, given };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** The groups, in their order. */
  groups(): Group[] {
    return [...this.#groups];
  }

  /** A new group, last. */
  addGroup(name: string): Group {
    const group = { id: randomUUID(), name };
    this.#groups.push(group);
    this.#save();
    return group;
  }

  /** Names a group; false for one not kept. */
  renameGroup(id: string, name: string): boolean {
    const at = this.#groups.findIndex((g) => g.id === id);
    if (at < 0) return false;
    this.#groups[at] = { id, name };
    this.#save();
    return true;
  }

  /** Moves a group to a place among the others (its index once taken out); false for one not kept. */
  moveGroup(id: string, index: number): boolean {
    const group = this.#groups.find((g) => g.id === id);
    if (!group) return false;
    const others = this.#groups.filter((g) => g !== group);
    others.splice(Math.max(0, Math.min(index, others.length)), 0, group);
    this.#groups = others;
    this.#save();
    return true;
  }

  /** Deletes a group, its sessions left in none; those sessions, as they are now. */
  removeGroup(id: string): Session[] {
    this.#groups = this.#groups.filter((g) => g.id !== id);
    const freed = [...this.#sessions.values()].filter((s) => s.group === id).map(ungrouped);
    for (const session of freed) this.#sessions.set(session.id, session);
    this.#save();
    return freed;
  }

  /**
   * Puts a session in a group, or in none (`group` undefined); a group not kept is none. A session
   * not heard of yet is in it from its first hook: undefined until then.
   */
  setGroup(id: string, group: string | undefined): Session | undefined {
    const known =
      group !== undefined && this.#groups.some((g) => g.id === group) ? group : undefined;
    const before = this.#sessions.get(id);
    if (!before) {
      if (known === undefined) this.#pending.delete(id);
      else this.#pending.set(id, known);
      return undefined;
    }
    const session = known === undefined ? ungrouped(before) : { ...before, group: known };
    this.#sessions.set(id, session);
    this.#save();
    return session;
  }

  /** The board's cards, in their order. */
  cards(): readonly Card[] {
    return this.#cards;
  }

  /** Keeps the board's cards, as they are now: all of them, in their order. */
  keepCards(cards: readonly Card[]): void {
    this.#cards = cards;
    this.#save();
  }

  /** Done once what was asked to be kept is written. */
  saved(): Promise<void> {
    return this.#saving;
  }

  #save(): void {
    const file = this.file;
    if (file === undefined) return;
    const text = JSON.stringify({
      sessions: this.list(),
      groups: this.#groups,
      cards: this.#cards,
    });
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
