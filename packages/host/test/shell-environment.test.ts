import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { shellEnvironment } from '../src/index.js';

// The shells here are scripts.
describe.skipIf(process.platform === 'win32')('the environment of the user’s shell', () => {
  const root = mkdtempSync(join(tmpdir(), 'cerebro-shell-environment-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  let shells = 0;
  /** A shell that runs `startup`, its startup files, then the command it's given. */
  const shell = (startup: string, command = 'eval "$4"') => {
    const path = join(root, `shell${String(++shells)}`);
    writeFileSync(path, `#!/bin/sh\n${startup}\n${command}\n`);
    chmodSync(path, 0o755);
    return path;
  };
  const PATH = '/usr/bin:/bin';

  it('is what its startup files set, whatever they print', async () => {
    const SHELL = shell(
      'echo "Welcome {you}"; [ "$1$2$3" = -i-l-c ] && export PATH="/opt/bin:$PATH" KEY="a\n\'b\'" SHLVL=7',
      'eval "$4"; echo Bye',
    );
    expect(await shellEnvironment({ SHELL, PATH, HOME: '/h' })).toEqual({
      PATH: `/opt/bin:${PATH}`,
      KEY: "a\n'b'",
    });
  });

  it('isn’t asked for from a terminal, on Windows, or without a shell', async () => {
    const SHELL = shell('export KEY=a');
    expect(await shellEnvironment({ SHELL, PATH, TERM: 'xterm' })).toEqual({});
    expect(await shellEnvironment({ SHELL, PATH }, 'win32')).toEqual({});
    expect(await shellEnvironment({ PATH })).toEqual({});
  });

  it('is left as it was, logged, when the shell fails, isn’t there, or takes too long', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const why = () => String(error.mock.lastCall?.[1]);
    expect(await shellEnvironment({ SHELL: shell('exit 3'), PATH })).toEqual({});
    expect(why()).toContain('It ended with 3');
    expect(await shellEnvironment({ SHELL: join(root, 'none'), PATH })).toEqual({});
    expect(why()).toContain('ENOENT');
    expect(await shellEnvironment({ SHELL: shell('sleep 30'), PATH }, 'linux', 100)).toEqual({});
    expect(why()).toContain('No answer in 100 ms');
  });
});
