// Agents' status, from Claude Code's hooks. The host starts `claude` with hooks (through
// `--settings`) that run the host's own entry point as a small client: it reads the hook's input
// and tells the host, over a local socket, which agent did what. The host turns that into a state
// for the UI: working on a turn, waiting for the user (a permission prompt, say), or done with it.

import { createConnection, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listenForLines } from './line-socket.js';

export type AgentState = 'working' | 'waiting' | 'done';

/**
 * The hooks Cerebro listens to, and the state each means. A turn ends with Stop, or with
 * StopFailure when an API error ended it, or with SessionEnd; none runs after an interrupt
 * (Claude Code's hooks reference, read 2026-11-15).
 */
export const HOOK_STATES: Readonly<Record<string, AgentState>> = {
  UserPromptSubmit: 'working',
  PostToolUse: 'working',
  // As it asks leave; its notification comes some six seconds after (measured, 2.1.355).
  PermissionRequest: 'waiting',
  Notification: 'waiting',
  Stop: 'done',
  StopFailure: 'done',
  SessionEnd: 'done',
};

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
    tool_response?: unknown;
    model?: unknown;
    effort?: unknown;
    context_window?: unknown;
    background_tasks?: unknown;
    agent_id?: unknown;
  };
}

/** A background task's end, as Claude Code tells it to the session: as a prompt (measured, 2.1.354). */
const NOTIFIED = /^<task-notification>\s*<task-id>([^<]+)<\/task-id>/;

/** An agent's status, as the UI hears it. */
export interface AgentStatus {
  key: string;
  state: AgentState;
  sessionId: string | undefined;
  /** The folder the session is working in (Claude Code's `cwd`). */
  cwd?: string;
  /** The hook that told it. */
  event: string;
  /** For a prompt sent: the prompt. */
  prompt?: string;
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

/** `--settings` for `claude`: each hook runs `command` with the hook's name after it. */
export function hookSettings(command: string): string {
  const hooks = Object.fromEntries(
    Object.keys(HOOK_STATES).map((event) => [
      event,
      [{ hooks: [{ type: 'command', command: `${command} ${event}` }] }],
    ]),
  );
  return JSON.stringify({ hooks });
}

/**
 * Listens for hook messages on `path`, each a line; a message for an unknown hook, or garbled, is
 * ignored. The hook client waits until `notify` is done with its message, so the agent goes on after
 * it.
 */
export function listenForHooks(
  path: string,
  notify: (status: AgentStatus) => void | Promise<void>,
  platform: NodeJS.Platform = process.platform,
): Server {
  const handle = async (text: string) => {
    let message: HookMessage;
    try {
      message = JSON.parse(text) as HookMessage;
    } catch {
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
    const ended = typeof prompt === 'string' ? NOTIFIED.exec(prompt)?.[1] : stopped;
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
      ...(typeof prompt === 'string' ? { prompt } : {}),
      ...(own ? {} : { subagent: true as const }),
      ...(own && typeof cwd === 'string' ? { cwd } : {}),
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
