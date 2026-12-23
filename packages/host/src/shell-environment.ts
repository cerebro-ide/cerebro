// The user's environment, as their shell sets it. An app started from the desktop hasn't been through
// the shell's startup files, so its PATH is the system's alone (on macOS above all): neither
// `claude` nor what a language server or a hook runs is found there, nor a key exported in them.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

/**
 * Not the user's: the shell's own (IntelliJ's `EnvironmentUtil.parseEnv` leaves them out too), and
 * what it's asked with.
 */
const NOT_THEIRS = ['_', 'PWD', 'OLDPWD', 'SHLVL', 'ELECTRON_RUN_AS_NODE'];

/** How long the shell has to answer, in ms: VS Code's limit (its `shellEnv.ts`). */
export const SHELL_PATIENCE = 10_000;

/**
 * What the user's shell adds to `env` or changes in it, asked of a login, interactive one, so all its
 * startup files are read. Nothing where `env` came through a shell already (a terminal's has TERM),
 * on Windows, whose environment is the same everywhere, or if the shell fails, which is logged.
 */
export async function shellEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  patience = SHELL_PATIENCE,
): Promise<Record<string, string>> {
  const shell = env['SHELL'];
  if (platform === 'win32' || env['TERM'] || !shell) return {};
  try {
    const said = await ask(shell, env, patience);
    return Object.fromEntries(
      Object.entries(said).filter(
        ([name, value]) => !NOT_THEIRS.includes(name) && value !== env[name],
      ),
    );
  } catch (error) {
    console.error(`The environment of ${shell} couldn’t be read; the app’s own is used:`, error);
    return {};
  }
}

/** The environment a program started by `shell` has: this one's, run as Node, prints its own. */
function ask(
  shell: string,
  env: NodeJS.ProcessEnv,
  patience: number,
): Promise<Record<string, string>> {
  // Around it, as startup files may print too.
  const mark = randomUUID();
  const print = `'${process.execPath.replaceAll("'", "'\\''")}' -p '"${mark}" + JSON.stringify(process.env) + "${mark}"'`;
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-i', '-l', '-c', print], {
      // A session of its own, so an interactive shell doesn't take the terminal, if there's one.
      detached: true,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const late = setTimeout(() => {
      // With whatever its startup files started.
      process.kill(-(child.pid as number), 'SIGKILL');
      reject(new Error(`No answer in ${String(patience)} ms`));
    }, patience);
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(late);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(late);
      const said = output.split(mark)[1];
      if (said === undefined) reject(new Error(`It ended with ${String(code)}, saying nothing`));
      else resolve(JSON.parse(said) as Record<string, string>);
    });
  });
}
