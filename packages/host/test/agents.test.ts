import { writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  HOOK_COMMAND,
  HOOK_STATES,
  MODEL_HOOK,
  hookSettings,
  listenForHooks,
  parseHookInput,
  sendHook,
  socketPath,
  watchTitle,
  type AgentStatus,
} from '../src/index.js';

/**
 * Sends a line of raw text to the socket, as a client that isn't the hook client would, its side
 * left open (as a named pipe on Windows can't be closed one way), until the host ends it.
 */
const sendRaw = (path: string, text: string) =>
  new Promise<void>((resolve) => {
    const socket = createConnection(path, () => {
      socket.write(`${text}\n`);
    });
    socket.resume();
    socket.on('end', () => {
      socket.end();
      resolve();
    });
  });

/** Listens for all the hooks tell but a model's switch. */
const listen = (
  path: string,
  notify: Parameters<typeof listenForHooks>[1],
  platform?: NodeJS.Platform,
) => listenForHooks(path, notify, () => undefined, platform);

describe('agents’ hooks', () => {
  it('turns hook messages into agents’ states, ignoring ones it doesn’t know', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    await sendHook(path, {
      key: 'claude:/w',
      event: 'UserPromptSubmit',
      input: { session_id: 's1', prompt: 'Fix it', transcript_path: '/t/s1.jsonl' },
    });
    await sendHook(path, { key: 'claude:/w', event: 'Stop', input: {} });
    await sendHook(path, { key: 'claude:/w', event: 'PreCompact', input: {} });
    await sendRaw(path, 'not json');
    await sendRaw(path, JSON.stringify({ key: 3, event: 'Stop', input: {} }));
    await vi.waitFor(() => {
      expect(statuses).toHaveLength(2);
    });
    expect(statuses).toEqual([
      {
        key: 'claude:/w',
        state: 'working',
        sessionId: 's1',
        event: 'UserPromptSubmit',
        prompt: 'Fix it',
        last: { text: 'Fix it' },
        transcript: '/t/s1.jsonl',
      },
      { key: 'claude:/w', state: 'done', sessionId: undefined, event: 'Stop' },
    ]);
    server.close();
  });

  it('tells what the session asks, does or answered, in a line', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    const send = async (event: string, input: object) => {
      statuses.length = 0;
      await sendHook(path, { key: 'k', event, input: { session_id: 's', ...input } });
      return statuses.map(({ state, last }) => [state, last]);
    };
    const bash = { tool_name: 'Bash', tool_input: { command: 'npm test\nnpm run e2e' } };
    expect(await send('PermissionRequest', bash)).toEqual([
      ['waiting', { tool: 'Bash', text: 'npm test' }],
    ]);
    const questions = [{ question: 'Red or blue?' }];
    const ask = { tool_name: 'AskUserQuestion', tool_input: { questions } };
    expect(await send('PermissionRequest', ask)).toEqual([
      ['waiting', { tool: 'AskUserQuestion', text: 'Red or blue?' }],
    ]);
    expect(await send('PostToolUseFailure', { tool_name: 'Other' })).toEqual([
      ['working', { tool: 'Other', text: '' }],
    ]);
    expect(await send('Stop', { last_assistant_message: `\n${'x'.repeat(300)}` })).toEqual([
      ['done', { text: `${'x'.repeat(199)}…` }],
    ]);
    expect(await send('Interrupt', { source: 'user' })).toEqual([['done', undefined]]);
    expect(await send('Stop', { last_assistant_message: ' ' })).toEqual([['done', undefined]]);
    // A question's six-second notification; not one that Claude has nothing to do.
    const asks = {
      notification_type: 'permission_prompt',
      message: 'Claude needs your permission',
    };
    expect(await send('Notification', asks)).toEqual([
      ['waiting', { text: 'Claude needs your permission' }],
    ]);
    expect(await send('Notification', { notification_type: 'idle_prompt' })).toEqual([]);
    server.close();
  });

  it('are the ones its Claude Code has: Interrupt from 2.1.335, the model’s from 2.1.251', () => {
    const interrupts = (version?: string) =>
      (JSON.parse(hookSettings('h', version)) as { hooks: object }).hooks;
    for (const version of ['2.1.335', '2.1.356', '2.2.0', '3.0.0']) {
      expect(interrupts(version)).toHaveProperty('Interrupt');
    }
    for (const version of [undefined, '2.1.334', '2.0.400', '1.9.900', '2.1']) {
      expect(interrupts(version)).not.toHaveProperty('Interrupt');
    }
    expect(interrupts('2.1.251')).toHaveProperty(MODEL_HOOK);
    for (const version of [undefined, '2.1.250']) {
      expect(interrupts(version)).not.toHaveProperty(MODEL_HOOK);
    }
  });

  it('tell a session’s new model, and nothing of what it’s doing', async () => {
    const path = socketPath();
    const notify = vi.fn();
    const switched = vi.fn();
    const server = listenForHooks(path, notify, switched);
    const send = (input: object) => sendHook(path, { key: 'k', event: MODEL_HOOK, input });
    // As measured on 2.1.356, a model picked with /model.
    await send({ session_id: 's', from_model: 'claude-haiku-5-5', to_model: 'claude-sonnet-5-6' });
    await send({ session_id: 's' });
    await send({ to_model: 'claude-sonnet-5-6' });
    expect(switched.mock.calls).toEqual([['s', 'claude-sonnet-5-6']]);
    expect(notify).not.toHaveBeenCalled();
    server.close();
  });

  it('are followed by the terminal’s title: an answer has Claude work again', () => {
    const resumed = vi.fn();
    const read = watchTitle(resumed);
    // Working, a question shown, answered (measured on 2.1.356).
    read('\x1b]0;◐ Fix it\x07text\x1b]0;◑ Fix it\x07');
    expect(resumed).not.toHaveBeenCalled();
    read('\x1b]0;✳ Fix it\x07');
    read('◐ no title');
    expect(resumed).not.toHaveBeenCalled();
    // In pieces.
    for (const piece of ['a\x1b', ']', '0', ';', '◐ Fix', ' it\x07']) read(piece);
    expect(resumed).toHaveBeenCalledTimes(1);
    read('\x1b]2;◑ Fix it\x07');
    expect(resumed).toHaveBeenCalledTimes(1);
    // Either sign first.
    read('\x1b]2;✳ Fix it\x07\x1b]2;◑ Fix it\x07');
    expect(resumed).toHaveBeenCalledTimes(2);
  });

  it('tells an agent asks at once, and not by a notification that isn’t a question', async () => {
    const path = socketPath();
    const heard: string[] = [];
    const server = listen(path, ({ event, state }) => {
      heard.push(`${event} ${state}`);
    });
    const notify = (type?: string) =>
      sendHook(path, { key: 'k', event: 'Notification', input: { notification_type: type } });
    await sendHook(path, { key: 'k', event: 'PermissionRequest', input: {} });
    await notify('idle_prompt');
    await notify('elicitation_response');
    expect(heard).toEqual(['PermissionRequest waiting']);
    // One of a type not known, or that doesn't say, may be.
    await notify('permission_prompt');
    await notify();
    expect(heard).toHaveLength(3);
    server.close();
  });

  it('tells of background tasks started and ended, from the hooks’ fields (measured, 2.1.354)', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    const send = (event: string, input: object) =>
      sendHook(path, { key: 'k', event, input: { session_id: 's', ...input } });
    // Started: a tool's result with its id.
    await send('PostToolUse', {
      tool_name: 'Bash',
      tool_response: { stdout: '', backgroundTaskId: 'b1', backgroundOutputPath: '/t/b1.output' },
    });
    // Ended: told to the session as a prompt, which its summary stands for, or stopped.
    const ended = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>';
    await send('UserPromptSubmit', {
      prompt: `${ended}\n<summary>Background command "a &amp;&amp; b" completed (exit code 0)</summary>`,
    });
    await send('UserPromptSubmit', { prompt: ended });
    // A monitor's event: it goes on.
    await send('UserPromptSubmit', {
      prompt:
        '<task-notification>\n<task-id>m1</task-id>\n<summary>Monitor event: "CI"</summary>\n<event>1</event>',
    });
    await send('PostToolUse', {
      tool_name: 'TaskStop',
      tool_response: { message: 'Successfully stopped task: b2', task_id: 'b2' },
    });
    // Neither: a prompt, another tool's result, none, and a result that isn't an object.
    await send('UserPromptSubmit', { prompt: 'Fix it' });
    await send('PostToolUse', { tool_name: 'Read', tool_response: { task_id: 'b3' } });
    await send('PostToolUse', { tool_name: 'Bash' });
    await send('PostToolUse', { tool_name: 'Bash', tool_response: 'text' });
    await vi.waitFor(() => {
      expect(statuses).toHaveLength(9);
    });
    expect(statuses.map((s) => [s.started, s.ended])).toEqual([
      ['b1', undefined],
      [undefined, 'b1'],
      [undefined, 'b1'],
      [undefined, undefined],
      [undefined, 'b2'],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(statuses[0]).not.toHaveProperty('ended');
    expect(statuses.flatMap((s) => s.prompt ?? [])).toEqual([
      'Background command "a && b" completed (exit code 0)',
      ended,
      'Monitor event: "CI"',
      'Fix it',
    ]);
    // Only the user's prompt is the last heard of a session.
    expect(statuses.filter((s) => s.prompt).map((s) => s.last?.text)).toEqual([
      undefined,
      undefined,
      undefined,
      'Fix it',
    ]);
    server.close();
  });

  it('tells the tasks still running as a turn ends, subagents and monitors too', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    const send = (input: object) =>
      sendHook(path, { key: 'k', event: 'Stop', input: { session_id: 's', ...input } });
    // As Claude Code's hooks reference has them.
    await send({
      background_tasks: [
        { id: 'b1', type: 'shell', status: 'running', command: 'sleep 9' },
        { id: 'a1', type: 'subagent', status: 'running', agent_type: 'Explore' },
        { id: 'm1', type: 'monitor', status: 'running' },
        { type: 'shell' },
        null,
      ],
    });
    await send({ background_tasks: [] });
    // Not told: an older Claude Code, or its registry out of reach.
    await send({});
    expect(statuses.map((status) => status.running)).toEqual([['b1', 'a1', 'm1'], [], undefined]);
    server.close();
  });

  it('gives the folder on Windows with slashes, as git gives worktrees', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(
      path,
      (status) => {
        statuses.push(status);
      },
      'win32',
    );
    await sendHook(path, { key: 'k', event: 'Stop', input: { cwd: 'C:\\r\\x' } });
    expect(statuses.map((status) => status.cwd)).toEqual(['C:/r/x']);
    server.close();
  });

  it('tells a hook inside a subagent apart, without its own folder and model', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    const input = {
      session_id: 's',
      cwd: '/r/.claude/worktrees/x',
      model: 'claude-haiku-5-5',
      effort: { level: 'low' },
      context_window: { context_window_size: 200000 },
      tool_response: { backgroundTaskId: 'b1' },
    };
    await sendHook(path, { key: 'k', event: 'PostToolUse', input: { ...input, agent_id: 'a1' } });
    expect(statuses).toEqual([
      {
        key: 'k',
        state: 'working',
        sessionId: 's',
        event: 'PostToolUse',
        subagent: true,
        started: 'b1',
      },
    ]);
    server.close();
  });

  it('tells the model, its effort and its window, from the hooks’ fields (measured, 2.1.353)', async () => {
    const path = socketPath();
    const statuses: AgentStatus[] = [];
    const server = listen(path, (status) => {
      statuses.push(status);
    });
    const send = (input: object) =>
      sendHook(path, { key: 'k', event: 'Stop', input: { session_id: 's', ...input } });
    await send({
      model: 'claude-haiku-5-5',
      effort: { level: 'medium' },
      context_window: { context_window_size: 1000000 },
    });
    // None (the prompt's hook), and garbled.
    await send({});
    await send({ model: 5, effort: null, context_window: { context_window_size: '1M' } });
    await vi.waitFor(() => {
      expect(statuses).toHaveLength(3);
    });
    expect(statuses[0]).toMatchObject({
      model: 'claude-haiku-5-5',
      effort: 'medium',
      window: 1000000,
    });
    for (const status of statuses.slice(1)) {
      expect(status).not.toHaveProperty('model');
      expect(status).not.toHaveProperty('effort');
      expect(status).not.toHaveProperty('window');
    }
    server.close();
  });

  it('answers a hook sent as a line once done with it, the client’s side left open', async () => {
    // On Windows a named pipe closed for writing is closed both ways, so the host can't wait for
    // the client's end (measured: the hook client went on 60 ms in, the host done at 570 ms).
    const path = socketPath();
    let done = false;
    const server = listen(path, async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      done = true;
    });
    // In two pieces, as a pipe may give it.
    await new Promise<void>((resolve) => {
      const socket = createConnection(path, () => {
        socket.write('{"key":"k","event":');
        setTimeout(() => socket.write('"Stop","input":{}}\n'), 20);
      });
      socket.resume();
      socket.on('end', () => {
        socket.end();
        resolve();
      });
    });
    expect(done).toBe(true);
    server.close();
  });

  it('has the hook client wait until the host is done with its message', async () => {
    const path = socketPath();
    let done = false;
    const server = listen(path, async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      done = true;
    });
    await sendHook(path, { key: 'k', event: 'Stop', input: {} });
    expect(done).toBe(true);
    server.close();
  });

  it('replaces a socket file left behind, except on Windows, whose pipes need none', async () => {
    const path = socketPath('linux');
    writeFileSync(path, '');
    const server = listen(path, () => undefined);
    await vi.waitFor(() => {
      expect(server.listening).toBe(true);
    });
    server.close();
    const other = listen(socketPath('linux'), () => undefined, 'win32');
    await vi.waitFor(() => {
      expect(other.listening).toBe(true);
    });
    other.close();
  });

  it('never fails the agent: a host that’s gone is ignored', async () => {
    await expect(
      sendHook(socketPath(), { key: 'k', event: 'Stop', input: {} }),
    ).resolves.toBeUndefined();
  });

  it('uses a named pipe on Windows, a new one each time', () => {
    const a = socketPath('win32');
    expect(a).toMatch(/^\\\\\.\\pipe\\cerebro-\d+-\d+$/);
    expect(socketPath('win32')).not.toBe(a);
    expect(socketPath('linux')).toMatch(/cerebro-\d+-\d+\.sock$/);
  });

  it('gives Claude Code its hooks, each running the command with its name', () => {
    const settings = JSON.parse(hookSettings('run hook', '2.1.335')) as {
      hooks: Record<string, [{ hooks: [{ type: string; command: string }] }]>;
    };
    expect(Object.keys(settings.hooks)).toEqual([...Object.keys(HOOK_STATES), MODEL_HOOK]);
    expect(settings.hooks['Stop']?.[0].hooks).toEqual([
      { type: 'command', command: 'run hook Stop' },
    ]);
  });

  it('has cmd.exe run them on Windows, without a shell, the command in the environment', () => {
    const settings = JSON.parse(hookSettings('run hook', '2.1.335', 'win32')) as {
      hooks: Record<string, [{ hooks: [unknown] }]>;
    };
    expect(Object.keys(settings.hooks)).toEqual([...Object.keys(HOOK_STATES), MODEL_HOOK]);
    const stop = { type: 'command', args: ['/d', '/c', `%${HOOK_COMMAND}%`, 'Stop'] };
    expect(settings.hooks['Stop']?.[0].hooks).toEqual([{ ...stop, command: 'cmd.exe' }]);
    // Windows' own, where it says.
    vi.stubEnv('ComSpec', 'C:\\Windows\\cmd.exe');
    expect(hookSettings('run hook', '2.1.335', 'win32')).toContain('Windows');
    vi.unstubAllEnvs();
  });

  it('reads the hook’s input, if it’s a JSON object', () => {
    expect(parseHookInput('{"session_id":"s"}')).toEqual({ session_id: 's' });
    expect(parseHookInput('null')).toEqual({});
    expect(parseHookInput('')).toEqual({});
  });
});
