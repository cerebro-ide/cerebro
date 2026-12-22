// Claude Code itself: where its program is, and its version.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

/**
 * What to run for `claude`. On Windows a program's started by its file alone, `claude.exe`: looked
 * for in the PATH's folders, then where npm puts it, beside its `claude.cmd` (its package's `bin`,
 * read in 2.1.356), as `cmd.exe` would cut a prompt at its first line's end (measured); then where
 * Claude's own installer does, which an app started before it was installed hasn't in its PATH.
 */
export function findClaude(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): string {
  if (platform !== 'win32') return 'claude';
  const program = 'claude.exe';
  const folders = (env['PATH'] ?? '').split(';').filter((folder) => folder !== '');
  const installed = env['USERPROFILE'];
  const places = [
    ...folders.flatMap((folder) => [
      win32.join(folder, program),
      win32.join(folder, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', program),
    ]),
    ...(installed === undefined ? [] : [win32.join(installed, '.local', 'bin', program)]),
  ];
  // Found nowhere, the terminal says so.
  return places.find((place) => exists(place)) ?? program;
}

/** Claude Code's version, as `claude --version` says it ("2.1.356 (Claude Code)"); undefined if it can't. */
export function claudeVersion(command = findClaude()): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(command, ['--version'], { timeout: 3000 }, (_error, stdout) => {
      resolve(/^\d+\.\d+\.\d+/.exec(stdout)?.[0]);
    });
  });
}
