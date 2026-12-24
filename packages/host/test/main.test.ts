import { expect, it, vi } from 'vitest';
import { indexThread } from '../src/index-thread.js';

// A host whose stop never ends, unless a test gives its own: SIGTERM reaches every import's.
const host = vi.hoisted(() => ({
  serve: vi.fn(() => ({ stop: () => new Promise<void>(() => undefined) })),
}));
vi.mock('../src/host.js', () => host);
const agents = vi.hoisted(() => ({
  sendHook: vi.fn(() => Promise.resolve()),
  parseHookInput: (text: string) => JSON.parse(text) as unknown,
}));
vi.mock('../src/agents.js', () => agents);
const askpass = vi.hoisted(() => ({ askPassClient: vi.fn(() => Promise.resolve(3)) }));
vi.mock('../src/askpass.js', () => askpass);
const editor = vi.hoisted(() => ({ rebaseEditor: vi.fn(() => 1) }));
vi.mock('../src/rebase-editor.js', () => editor);
// The language servers it's given: their ids.
const lsp = vi.hoisted(() => ({
  LanguageServers: vi.fn(function (this: { ids: string[] }, specs: { id: string }[]) {
    this.ids = specs.map((spec) => spec.id);
  }),
}));
vi.mock('../src/lsp.js', () => lsp);
const linter = vi.hoisted(() => ({ serveLinter: vi.fn() }));
vi.mock('../src/lint-worker.js', () => linter);
const slow = vi.hoisted(() => ({ watchEventLoop: vi.fn() }));
vi.mock('../src/slow.js', () => slow);
const shell = vi.hoisted(() => ({ shellEnvironment: vi.fn(() => Promise.resolve({})) }));
vi.mock('../src/shell-environment.js', () => shell);

it('serves over stdio, for CEREBRO_REPO or the folder it started in', async () => {
  vi.stubEnv('CEREBRO_REPO', '/chosen');
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenCalledWith(process.stdin, process.stdout, {
    repo: '/chosen',
    languageServers: { ids: ['typescript', 'python', 'bash', 'yaml', 'web', 'markdown'] },
    startIndex: indexThread,
  });
  // Saying on its standard error when its event loop is held up.
  expect(slow.watchEventLoop).toHaveBeenCalled();
  vi.resetModules();
  vi.stubEnv('CEREBRO_REPO', undefined);
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenLastCalledWith(
    process.stdin,
    process.stdout,
    expect.objectContaining({ repo: process.cwd() }),
  );
});

it('has the environment of the user’s shell before it serves', async () => {
  vi.resetModules();
  vi.stubEnv('CEREBRO_TEST_KEY', 'the app’s');
  shell.shellEnvironment.mockResolvedValueOnce({ CEREBRO_TEST_KEY: 'the shell’s' });
  let served: string | undefined;
  host.serve.mockImplementationOnce(() => {
    served = process.env['CEREBRO_TEST_KEY'];
    return { stop: () => new Promise<void>(() => undefined) };
  });
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(served).toBe('the shell’s');
});

it('stops on SIGTERM as when its input ends, then exits', async () => {
  vi.resetModules();
  const stop = vi.fn(() => Promise.resolve());
  host.serve.mockReturnValueOnce({ stop });
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  await import('../src/main.js');
  process.emit('SIGTERM');
  expect(stop).toHaveBeenCalled();
  await vi.waitFor(() => {
    expect(exit).toHaveBeenCalled();
  });
  exit.mockRestore();
});

it('runs only the language servers CEREBRO_LANGUAGE_SERVERS names, when it’s set', async () => {
  vi.resetModules();
  vi.stubEnv('CEREBRO_LANGUAGE_SERVERS', '');
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenLastCalledWith(
    process.stdin,
    process.stdout,
    expect.objectContaining({ languageServers: { ids: [] } }),
  );
});

it('keeps the index in the folder CEREBRO_INDEX_CACHE names', async () => {
  vi.resetModules();
  vi.stubEnv('CEREBRO_INDEX_CACHE', '/cache');
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenLastCalledWith(
    process.stdin,
    process.stdout,
    expect.objectContaining({ indexCache: '/cache' }),
  );
});

it('keeps the scratch files in the folder CEREBRO_SCRATCHES names', async () => {
  vi.resetModules();
  vi.stubEnv('CEREBRO_SCRATCHES', '/scratches');
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenLastCalledWith(
    process.stdin,
    process.stdout,
    expect.objectContaining({ scratches: '/scratches' }),
  );
});

it('keeps the agents’ sessions in the folder CEREBRO_SESSIONS names', async () => {
  vi.resetModules();
  vi.stubEnv('CEREBRO_SESSIONS', '/sessions');
  await import('../src/main.js');
  vi.unstubAllEnvs();
  expect(host.serve).toHaveBeenLastCalledWith(
    process.stdin,
    process.stdout,
    expect.objectContaining({ sessions: '/sessions' }),
  );
});

it('is an agent’s hook when asked: it tells the host what it read', async () => {
  vi.resetModules();
  host.serve.mockClear();
  const argv = process.argv;
  process.argv = [argv[0] as string, 'main.js', 'hook', 'Stop'];
  vi.stubEnv('CEREBRO_HOOK_SOCKET', '/socket');
  vi.stubEnv('CEREBRO_AGENT_KEY', 'claude:/w');
  await import('../src/main.js');
  process.stdin.emit('data', '{"session_id":');
  process.stdin.emit('data', '"s"}');
  process.stdin.emit('end');
  expect(agents.sendHook).toHaveBeenCalledWith('/socket', {
    key: 'claude:/w',
    event: 'Stop',
    input: { session_id: 's' },
  });
  // Without its environment or name: empty, for the host to ignore.
  process.stdin.removeAllListeners('data');
  process.stdin.removeAllListeners('end');
  vi.resetModules();
  vi.stubEnv('CEREBRO_HOOK_SOCKET', undefined);
  vi.stubEnv('CEREBRO_AGENT_KEY', undefined);
  process.argv = [argv[0] as string, 'main.js', 'hook'];
  await import('../src/main.js');
  process.stdin.emit('data', '{}');
  process.stdin.emit('end');
  expect(agents.sendHook).toHaveBeenLastCalledWith('', { key: '', event: '', input: {} });
  process.stdin.removeAllListeners('data');
  process.stdin.removeAllListeners('end');
  process.argv = argv;
  vi.unstubAllEnvs();
  expect(host.serve).not.toHaveBeenCalled();
});

it('is git’s askpass when asked: it asks the host, exiting as the client says', async () => {
  vi.resetModules();
  host.serve.mockClear();
  const argv = process.argv;
  process.argv = [argv[0] as string, 'main.js', 'askpass', 'git', 'Password: '];
  await import('../src/main.js');
  await vi.waitFor(() => {
    expect(process.exitCode).toBe(3);
  });
  expect(askpass.askPassClient).toHaveBeenCalledWith(
    ['git', 'Password: '],
    process.env,
    process.stdout,
    process.stderr,
  );
  process.exitCode = undefined;
  process.argv = argv;
  expect(host.serve).not.toHaveBeenCalled();
});

it('is a project’s linter when asked, until the host that started it has gone', async () => {
  vi.resetModules();
  host.serve.mockClear();
  const argv = process.argv;
  process.argv = [argv[0] as string, 'main.js', 'lint'];
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  const before = process.listeners('disconnect');
  await import('../src/main.js');
  expect(linter.serveLinter).toHaveBeenCalledWith(process);
  const [ends] = process.listeners('disconnect').filter((each) => !before.includes(each));
  ends?.();
  expect(exit).toHaveBeenCalled();
  process.off('disconnect', ends as () => void);
  exit.mockRestore();
  process.argv = argv;
  expect(host.serve).not.toHaveBeenCalled();
});

it('is git’s editor in an interactive rebase when asked, its exit code the editor’s', async () => {
  vi.resetModules();
  host.serve.mockClear();
  const argv = process.argv;
  process.argv = [argv[0] as string, 'main.js', 'rebase-editor', 'sequence', '/todo'];
  await import('../src/main.js');
  expect(editor.rebaseEditor).toHaveBeenCalledWith(
    ['sequence', '/todo'],
    process.env,
    process.stderr,
  );
  expect(process.exitCode).toBe(1);
  expect(host.serve).not.toHaveBeenCalled();
  process.exitCode = 0;
  process.argv = argv;
});
