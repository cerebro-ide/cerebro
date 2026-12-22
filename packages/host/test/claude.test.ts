import { describe, expect, it } from 'vitest';
import { claudeVersion, findClaude } from '../src/index.js';

describe('finding Claude Code', () => {
  const env = { PATH: 'C:\\npm;;C:\\bin', USERPROFILE: 'C:\\Users\\me' };
  const found = (files: string[], from: NodeJS.ProcessEnv = env) =>
    findClaude('win32', from, (path) => files.includes(path));

  it('leaves it to the PATH, but on Windows, where it’s the first claude.exe there', () => {
    expect(findClaude('linux')).toBe('claude');
    expect(findClaude()).toMatch(/claude/);
    const own = 'C:\\Users\\me\\.local\\bin\\claude.exe';
    expect(found(['C:\\bin\\claude.exe', own])).toBe('C:\\bin\\claude.exe');
    // npm's: beside its claude.cmd, which isn't run.
    const npm = 'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
    expect(found(['C:\\npm\\claude.cmd', npm, 'C:\\bin\\claude.exe'])).toBe(npm);
    // Its installer's, not in the app's PATH yet.
    expect(found([own])).toBe(own);
    // Nowhere.
    expect(found([])).toBe('claude.exe');
    expect(found([own], {})).toBe('claude.exe');
  });

  it('asks its version, undefined when it doesn’t say one', async () => {
    // Node says "v24.1.0".
    expect(await claudeVersion(process.execPath)).toBeUndefined();
    expect(await claudeVersion('no-such-program')).toBeUndefined();
  });
});
