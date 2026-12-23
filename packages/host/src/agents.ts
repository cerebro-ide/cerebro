// Agents' status, from Claude Code's hooks. The host starts `claude` with hooks (through
// `--settings`) that run the host's own entry point as a small client: it reads the hook's input
// and tells the host, over a local socket, which agent did what. The host turns that into a state
// for the UI: working on a turn, waiting for the user (a permission prompt, say), or done with it.

import { createConnection, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSlashes } from './files.js';
import { listenForLines } from './line-socket.js';

export type AgentState = 'working' | 'waiting' | 'done';

/**
 * The hooks Cerebro listens to, and the state each means. A turn ends with Stop, or with
 * StopFailure when an API error ended it, Interrupt when the user did, or SessionEnd. A permission
 * is asked with PermissionRequest at once, and with a Notification once it's waited six seconds
 * (Claude Code's hooks reference; measured on 2.1.356).
 */
export const HOOK_STATES: Readonly<Record<string, AgentState>> = {
  UserPromptSubmit: 'working',
  PostToolUse: 'working',
  PostToolUseFailure: 'working',
  // As it asks leave; its notification comes some six seconds after (measured, 2.1.355).
  PermissionRequest: 'waiting',
  Notification: 'waiting',
  Stop: 'done',
  StopFailure: 'done',
  Interrupt: 'done',
  SessionEnd: 'done',
};

/**
 * The hook that tells a session's model once it's changed, in its picker or by Claude Code itself
 * (Claude Code's hooks reference; measured on 2.1.356): it says nothing of what the session's doing.
 */
export const MODEL_HOOK = 'PostModelSwitch';

/**
 * The first Claude Code with each hook that not every one has: one before it warns of a hook it
 * doesn't know.
 */
const SINCE: Readonly<Record<string, readonly [number, number, number]>> = {
  Interrupt: [2, 1, 335],
  [MODEL_HOOK]: [2, 1, 251],
};

/** Whether a Claude Code of `version` has a hook; one of a version not known has those all have. */
function hasHook(event: string, version = ''): boolean {
  const since = SINCE[event];
  if (since === undefined) return true;
  const numbers = version.split('.').map(Number);
  const at = since.findIndex((n, i) => numbers[i] !== n);
  return at < 0 || (numbers[at] ?? 0) > (since[at] as number);
}

/**
 * The notifications that tell of something else than a question: a turn ended a minute ago, say, or
 * an answer given (Claude Code's hooks reference, read 2026-12-22). One of a type not known is taken
 * for a question.
 */
const NO_QUESTION = new Set([
  'idle_prompt',
  'auth_success',
  'auth_storage_failure',
  'elicitation_complete',
  'elicitation_response',
  'agent_completed',
  'quota_auto_resume_fired',
  'quota_auto_resume_stale',
  'quota_auto_resume_disabled',
  'plugin_notification',
]);

/** What the hook client sends: the agent's terminal key, the hook, and Claude Code's input. */
export interface HookMessage {
  key: string;
  event: string;
  input: {
    session_id?: unknown;
    prompt?: unknown;
    notification_type?: unknown;
    cwd?: unknown;
    transcript_path?: unknown;
    tool_name?: unknown;
    tool_input?: unknown;
    tool_response?: unknown;
    model?: unknown;
    to_model?: unknown;
    effort?: unknown;
    context_window?: unknown;
    background_tasks?: unknown;
    agent_id?: unknown;
    message?: unknown;
    last_assistant_message?: unknown;
  };
}

/**
 * The last thing heard of a session, in a line: the tool it asks to use or used last, and what for
 * (its command, its file); or, without a tool, the prompt it was sent, its answer's start, or what a
 * notification says.
 */
export interface Heard {
  tool?: string;
  text: string;
}

/**
 * What Claude Code tells the session of a background task: as a prompt, its end with a `<status>`, a
 * monitor's event without one (measured, 2.1.356).
 */
const NOTIFIED = /^<task-notification>\s*<task-id>([^<]+)<\/task-id>/;

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"' };

/**
 * A prompt in words: what's told of a background task by its summary (`Background command "…"
 * completed (exit code 0)`), which every one of 826 had (measured, 2.1.356), its characters escaped
 * as XML's.
 */
function inWords(prompt: string): string {
  const summary = NOTIFIED.test(prompt) && /<summary>(.*?)<\/summary>/s.exec(prompt)?.[1];
  if (!summary) return prompt;
  return summary.replace(/&(amp|lt|gt|quot);/g, (_, name: string) => ENTITIES[name] as string);
}

/** An agent's status, as the UI hears it. */
export interface AgentStatus {
  key: string;
  state: AgentState;
  sessionId: string | undefined;
  /** The folder the session is working in (Claude Code's `cwd`), with `/`, as worktrees' paths. */
  cwd?: string;
  /** The hook that told it. */
  event: string;
  /** For a prompt sent: the prompt; for what's told of a background task, its summary. */
  prompt?: string;
  /** What it tells, in a line, if anything. */
  last?: Heard;
  /** The session's transcript (Claude Code's `transcript_path`). */
  transcript?: string;
  /** A background task it started: a tool's result has its id (`backgroundTaskId`). */
  started?: string;
  /**
   * A background task that ended: told to the session as a `<task-notification>` prompt, or
   * stopped with TaskStop, which tells none (measured, 2.1.354).
   */
  ended?: string;
  /**
   * The background tasks running as a turn ends, by id: every kind, subagents and monitors too (the
   * Stop hook's `background_tasks`: Claude Code's hooks reference).
   */
  running?: string[];
  /**
   * Whether a subagent's hook told it (its input has an `agent_id`: Claude Code's hooks reference).
   * The model, the effort and the folder are then the subagent's, and aren't given.
   */
  subagent?: true;
  /**
   * The model, its effort and its context window's size in tokens, as the session runs now: in
   * every hook's input but the prompt's (measured, 2.1.353: `model` is its id, `effort.level`,
   * `context_window.context_window_size`).
   */
  model?: string;
  effort?: string;
  window?: number;
}

let sockets = 0;

/** A socket path for this host: a named pipe on Windows, else a file in the temporary folder. */
export function socketPath(platform: NodeJS.Platform = process.platform): string {
  const name = `cerebro-${String(process.pid)}-${String(++sockets)}`;
  return platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
}

/** The variable of an agent's environment with its hooks' command, for Windows' (`hookSettings`). */
export const HOOK_COMMAND = 'CEREBRO_HOOK';

/**
 * `--settings` for `claude`: each hook runs `command` with the hook's name after it. `version` is
 * Claude Code's: a hook it doesn't have (`SINCE`) is left out.
 *
 * On Windows Claude Code would run it in Git Bash, or in PowerShell where that isn't installed: it's
 * run by `cmd.exe` in either case, started without a shell (`args`: Claude Code's hooks reference).
 * The command is in HOOK_COMMAND, so its quotes meet no quoting on the way: `cmd.exe` puts a
 * variable's text in place before it reads the line.
 */
export function hookSettings(
  command: string,
  version?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const run = (event: string) =>
    platform === 'win32'
      ? {
          command: process.env['ComSpec'] ?? 'cmd.exe',
          args: ['/d', '/c', `%${HOOK_COMMAND}%`, event],
        }
      : { command: `${command} ${event}` };
  const hooks = Object.fromEntries(
    [...Object.keys(HOOK_STATES), MODEL_HOOK]
      .filter((event) => hasHook(event, version))
      .map((event) => [event, [{ hooks: [{ type: 'command', ...run(event) }] }]]),
  );
  return JSON.stringify({ hooks });
}

/** How much of a line is kept of what a session said or was asked, in characters. */
const LINE_LIMIT = 200;

/** A text's first line with anything in it, cut short; undefined if there's none. */
function lineOf(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  const line = text.trim().split(/\r?\n/, 1)[0] as string;
  if (line === '') return undefined;
  return line.length > LINE_LIMIT ? `${line.slice(0, LINE_LIMIT - 1)}…` : line;
}

/** What a tool's used for, in a line: its command, file, pattern or address, or its question. */
function usedFor(input: unknown): string {
  const fields = (input ?? {}) as Record<string, unknown>;
  const [question] = Array.isArray(fields['questions']) ? (fields['questions'] as unknown[]) : [];
  for (const value of [
    (question as { question?: unknown } | null | undefined)?.question,
    ...['command', 'file_path', 'pattern', 'url', 'description', 'query'].map((k) => fields[k]),
  ]) {
    const line = lineOf(value);
    if (line !== undefined) return line;
  }
  return '';
}

/** What a hook tells of its session, in a line, if anything. */
function lastOf(input: HookMessage['input'], prompt: string | undefined): Heard | undefined {
  if (typeof input.tool_name === 'string') {
    return { tool: input.tool_name, text: usedFor(input.tool_input) };
  }
  const text = lineOf(prompt ?? input.last_assistant_message ?? input.message);
  return text === undefined ? undefined : { text };
}

const ESC = '\u001b';

/**
 * Follows an agent's terminal for a question's answer, which no hook tells: a command given leave
 * tells of itself only once it's done. Claude Code's title starts with ✳ while it asks (and when its
 * turn is over), and with ◐ or ◑, in turn, while it works (measured on 2.1.356: ◐ back within 80 ms
 * of the answer). Gives what to call with its output; `resumed` is called as it goes from ✳ to work.
 */
export function watchTitle(resumed: () => void): (data: string) => void {
  const titles = new RegExp(`${ESC}\\][02];(.)`, 'gu');
  // Output comes in pieces of any length: a title's start is kept for the next.
  const cut = new RegExp(`${ESC}(?:\\](?:[02];?)?)?$`);
  let rest = '';
  let still = false;
  return (data) => {
    const text = rest + data;
    for (const [, mark] of text.matchAll(titles)) {
      if (still && (mark === '◐' || mark === '◑')) resumed();
      still = mark === '✳';
    }
    rest = cut.exec(text)?.[0] ?? '';
  };
}

/**
 * Listens for hook messages on `path`, each a line; a message for an unknown hook, or garbled, is
 * ignored. The hook client waits until `notify` is done with its message, so the agent goes on after
 * it. `switched` is told a session's new model.
 */
export function listenForHooks(
  path: string,
  notify: (status: AgentStatus) => void | Promise<void>,
  switched: (sessionId: string, model: string) => void | Promise<void>,
  platform: NodeJS.Platform = process.platform,
): Server {
  const handle = async (text: string) => {
    let message: HookMessage;
    try {
      message = JSON.parse(text) as HookMessage;
    } catch {
      return '';
    }
    if (message.event === MODEL_HOOK) {
      const { session_id: id, to_model: model } = message.input;
      if (typeof id === 'string' && typeof model === 'string') await switched(id, model);
      return '';
    }
    const state = HOOK_STATES[message.event];
    if (state === undefined || typeof message.key !== 'string') return '';
    if (NO_QUESTION.has(message.input.notification_type as string)) return '';
    const { session_id: id, prompt, cwd, transcript_path: transcript } = message.input;
    const result = (message.input.tool_response ?? {}) as {
      backgroundTaskId?: unknown;
      task_id?: unknown;
    };
    const started = result.backgroundTaskId;
    const stopped = message.input.tool_name === 'TaskStop' ? result.task_id : undefined;
    const task = typeof prompt === 'string' ? NOTIFIED.exec(prompt)?.[1] : undefined;
    const over = task !== undefined && (prompt as string).includes('<status>');
    const ended = over ? task : stopped;
    // What's told of a task isn't the user's prompt.
    const said = typeof prompt === 'string' && task === undefined ? prompt : undefined;
    const last = lastOf(message.input, said);
    const { model, background_tasks: tasks } = message.input;
    const own = typeof message.input.agent_id !== 'string';
    const running = Array.isArray(tasks)
      ? (tasks as ({ id?: unknown } | null)[]).flatMap((task) =>
          typeof task?.id === 'string' ? [task.id] : [],
        )
      : undefined;
    const effort = (message.input.effort as { level?: unknown } | null | undefined)?.level;
    const window = (
      message.input.context_window as { context_window_size?: unknown } | null | undefined
    )?.context_window_size;
    await notify({
      key: message.key,
      state,
      sessionId: typeof id === 'string' ? id : undefined,
      event: message.event,
      ...(typeof prompt === 'string' ? { prompt: inWords(prompt) } : {}),
      ...(last ? { last } : {}),
      ...(own ? {} : { subagent: true as const }),
      ...(own && typeof cwd === 'string' ? { cwd: toSlashes(cwd, platform) } : {}),
      ...(typeof transcript === 'string' ? { transcript } : {}),
      ...(typeof started === 'string' ? { started } : {}),
      ...(typeof ended === 'string' ? { ended } : {}),
      ...(running ? { running } : {}),
      ...(own && typeof model === 'string' ? { model } : {}),
      ...(own && typeof effort === 'string' ? { effort } : {}),
      ...(own && typeof window === 'number' ? { window } : {}),
    });
    return '';
  };
  return listenForLines(path, handle, platform);
}

/**
 * The hook client: sends a hook's message to the host at `path`, as a line, and waits for the host
 * to end the connection, done with it. Never fails, so a host that's gone can't hold up the agent:
 * it resolves either way.
 */
export function sendHook(path: string, message: HookMessage): Promise<void> {
  return new Promise((resolve) => {
    const socket = createConnection(path, () => {
      socket.write(`${JSON.stringify(message)}\n`);
    });
    // Its end read, so the connection closes.
    socket.resume();
    socket.on('close', () => {
      resolve();
    });
    socket.on('error', () => {
      resolve();
    });
  });
}

/** The hook client's input: Claude Code's JSON on stdin, or nothing if it isn't JSON. */
export function parseHookInput(text: string): HookMessage['input'] {
  try {
    const input: unknown = JSON.parse(text);
    return typeof input === 'object' && input !== null ? input : {};
  } catch {
    return {};
  }
}
