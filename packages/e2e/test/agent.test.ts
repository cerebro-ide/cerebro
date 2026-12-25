// The agent end to end, with a pretend `claude` on the PATH: it runs the hooks the host gave it
// (through --settings) as Claude Code would, writes a file during its turn, and shows the arguments
// it got. On Windows a program runs it (`claude.exe`, as Claude Code's is), compiled here: a script
// can't be run by its #! line.

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffWindow, launch, type Running } from './app.js';

const FAKE_CLAUDE = `#!/usr/bin/env node
const { execFileSync, execSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
// The version with every hook Cerebro gives.
if (args[0] === '--version') {
  console.log('2.1.356 (Claude Code)');
  process.exit();
}
const at = args.indexOf('--settings');
const hooks = JSON.parse(args[at + 1]).hooks;
// The session's id: the one it was started under, or resumes.
const id = args[args.findIndex((arg) => arg === '--session-id' || arg === '--resume') + 1];
// Each hook's end, or its error, shown in its terminal: the test prints that when it fails.
const run = (event, more) => {
  const started = Date.now();
  try {
    const { command, args } = hooks[event][0].hooks[0];
    // As Claude Code's, with the folder it's working in; without a shell when it has arguments.
    const input = JSON.stringify({ session_id: id, prompt: 'Write a file', cwd: process.cwd(), ...more });
    if (args) execFileSync(command, args, { input });
    else execSync(command, { input });
    console.log('hook ' + event + ' ran in ' + (Date.now() - started) + ' ms.');
  } catch (error) {
    console.log('hook ' + event + ' failed: ' + error.message);
  }
};
console.log('pretend claude: ' + args.filter((_, i) => i !== at && i !== at + 1).join(' '));
run('UserPromptSubmit');
writeFileSync('agent.txt', 'written by the agent\\n');
const stopped = new Promise((resolve) => {
  const now = { model: 'pretend-1', effort: { level: 'medium' } };
  setTimeout(() => resolve(run('Stop', now)), 500);
});
// Sent "/model", it takes another at once, as when one's picked from Claude Code's list.
// Sent "ask", once its turn is over, it asks for a permission, its title as Claude Code's; sent anything else, it's answered.
const title = (sign) => process.stdout.write('\\x1b]0;' + sign + ' Pretend\\x07');
process.stdin.on('data', (data) => {
  if (String(data).trim() === '/model') run('PostModelSwitch', { to_model: 'pretend-2' });
  else if (String(data).trim() === 'ask') {
    void stopped.then(() => {
      run('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
      title('✳');
    });
  } else title('◐');
});
`;

/** Windows' claude.exe: runs the script beside it with Node, its arguments as they came. */
const LAUNCHER = `using System; using System.Diagnostics; using System.IO;
class Claude {
  static int Main() {
    string all = Environment.CommandLine;
    string rest = all[0] == '"' ? all.Substring(all.IndexOf('"', 1) + 1) : all.Substring(all.IndexOf(' '));
    string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "claude.js");
    ProcessStartInfo start = new ProcessStartInfo("node.exe", "\\"" + script + "\\"" + rest);
    start.UseShellExecute = false;
    Process node = Process.Start(start);
    node.WaitForExit();
    return node.ExitCode;
  }
}`;

/** Puts the pretend `claude` in a folder for the PATH. */
function installClaude(folder: string): void {
  mkdirSync(folder);
  if (process.platform !== 'win32') {
    writeFileSync(join(folder, 'claude'), FAKE_CLAUDE);
    chmodSync(join(folder, 'claude'), 0o755);
    return;
  }
  writeFileSync(join(folder, 'claude.js'), FAKE_CLAUDE);
  writeFileSync(join(folder, 'claude.cs'), LAUNCHER);
  // The C# compiler that comes with Windows' .NET Framework.
  const compiler = join(
    process.env['SystemRoot'] ?? 'C:\\Windows',
    'Microsoft.NET/Framework64/v4.0.30319/csc.exe',
  );
  execFileSync(compiler, ['/nologo', '/out:claude.exe', 'claude.cs'], { cwd: folder });
}

/** Starts a session, from the Agent Sessions tool window, shown if it isn't. */
async function newSession({ page }: Running): Promise<void> {
  const button = page.locator('button[aria-label="New Session"]');
  if ((await button.count()) === 0) {
    await page.locator('.cerebro-stripe-button[data-id="agentSessions"]').click();
  }
  await button.click();
}

/** The states of the sessions listed in the Agent Sessions tool window, in words. */
const states = ({ page }: Running) =>
  page
    .locator('.playground-sessions .playground-agent')
    .evaluateAll((dots) => dots.map((dot) => dot.getAttribute('aria-label')));

describe('the agent', () => {
  let running: Running;
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-agent-')));
  const repo = join(root, 'project');
  const bin = join(root, 'bin');

  beforeAll(async () => {
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    installClaude(bin);
    running = await launch({
      CEREBRO_REPO: repo,
      PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}`,
    });
  });

  afterAll(async () => {
    await running.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** The turns' refs the host has written: each id starts with the time the turn was kept. */
  const turnRefs = () =>
    execFileSync('git', ['for-each-ref', '--format=%(refname)', 'refs/worktree/cerebro/turns/'], {
      cwd: repo,
    })
      .toString()
      .trim();
  /** The refs as the first run's "done" showed, just before the restart, and when that was. */
  let refsAtDone = '';

  /** The first session's id. */
  let first = '';

  /** What the terminals show, their lines joined: a narrow one wraps them. */
  const shown = () =>
    running.page.evaluate(() =>
      [...document.querySelectorAll('.cerebro-terminal__row')]
        .map((row) => row.textContent)
        .join(''),
    );

  it('has a session’s status from its hooks, and resumes it after a restart', async () => {
    await newSession(running);
    // Each hook runs the host's entry as Node: slow, in CI more than a poll's second.
    await expect.poll(() => states(running), { timeout: 15_000 }).toEqual(['Claude is done']);
    await expect.poll(shown).toMatch(/pretend claude: --session-id [0-9a-f-]{36}/);
    first = /--session-id ([0-9a-f-]{36})/.exec(await shown())?.[1] as string;
    expect(await shown()).not.toContain('--resume');
    refsAtDone = `${String(Date.now())}: ${turnRefs() || 'none'}`;
    await running.restart();
    await expect.poll(shown, { timeout: 15_000 }).toContain(`pretend claude: --resume ${first}`);
  });

  it('lists its turn in the Agent Changes tool window, with the file it wrote, and shows its diff', async () => {
    const page = running.page;
    // Not in the Commit window, which lists only what's uncommitted, as IntelliJ's.
    await page.locator('.cerebro-stripe-button[data-id="commit"]').click();
    await page.locator('.cerebro-tree-row', { hasText: 'agent.txt' }).first().waitFor();
    expect(await page.locator('.cerebro-tree-row', { hasText: 'Write a file' }).count()).toBe(0);
    await page.locator('.cerebro-stripe-button[data-id="agentChanges"]').click();
    // Both runs' turns: the one after the restart wrote the same file again, changing nothing.
    // Under its session, open.
    const turns = page.locator('.cerebro-tree-row[data-key^="turn:"]', { hasText: 'Write a file' });
    // Each hook runs the host's entry as Node: slow, so this waits longer than most.
    try {
      await expect.poll(() => turns.count(), { timeout: 15_000 }).toBe(2);
    } catch (error) {
      // One turn alone on macOS in CI (#169 and #184, 2026-11-11): what was seen, the hooks' ends
      // among the terminal's lines.
      const rows = await page.locator('.cerebro-tree-row').allTextContents();
      console.log('Rows:', rows);
      console.log('Status bar:', await page.locator('.cerebro-statusbar').innerText());
      console.log('Terminal:', await shown());
      console.log('Standard error:', running.output.join(''));
      // Whether the first run's turn was kept before the restart quit its host: the host says
      // "done" before it takes the turn's last snapshot.
      console.log('Turns when the first run was done:', refsAtDone);
      console.log('Turns now:', turnRefs() || 'none', `(${String(Date.now())})`);
      throw error;
    }
    const file = page.locator('.cerebro-tree-row[data-key^="turn:"][data-key$=":agent.txt"]');
    // Once: it was double-clicked until it expanded, as it sometimes didn't, and 20 runs of 20 under
    // load then did at once (2026-12-22). What the rows are says more if it's back.
    await turns.last().dblclick();
    try {
      await expect.poll(() => file.count(), { timeout: 5000 }).toBe(1);
    } catch (error) {
      const rows = await page
        .locator('.cerebro-tree-row')
        .evaluateAll((all) =>
          all.map((row) => [row.getAttribute('data-key'), row.getAttribute('aria-expanded')]),
        );
      console.log('The rows after a double click on the turn:', JSON.stringify(rows));
      throw error;
    }
    await file.click();
    const diff = await diffWindow(running, () => page.keyboard.press('ControlOrMeta+d'));
    const added = diff.locator('.cerebro-editor-diff .cm-diff-b .cm-diff-line');
    await expect.poll(() => added.allTextContents()).toEqual(['written by the agent']);
    await diff.close();
  });

  it('shows all its session changed as one, from before it, marked as reviewed until it changes', async () => {
    const page = running.page;
    const file = page.locator(`.cerebro-tree-row[data-key="all:${first}:agent.txt"]`);
    const reviewed = file.getByRole('checkbox', { name: 'Reviewed' });
    await reviewed.check();
    await file.click();
    const diff = await diffWindow(running, () => page.keyboard.press('ControlOrMeta+d'));
    // Git doesn't track it: added all the same, and the right side is the file.
    const added = diff.locator('.cerebro-editor-diff .cm-diff-b .cm-diff-line');
    await expect.poll(() => added.allTextContents()).toEqual(['written by the agent']);
    expect(await diff.title()).toContain('Before the session');
    await diff.close();
    expect(await reviewed.isChecked()).toBe(true);
    appendFileSync(join(repo, 'agent.txt'), 'and by you\n');
    await expect.poll(() => reviewed.isChecked(), { timeout: 15_000 }).toBe(false);
    writeFileSync(join(repo, 'agent.txt'), 'written by the agent\n');
    await expect.poll(() => reviewed.isChecked(), { timeout: 15_000 }).toBe(true);
  });

  it('lists its session in the Agent Sessions tool window, where it works, kept after the restart', async () => {
    const page = running.page;
    await page.locator('.cerebro-stripe-button[data-id="agentSessions"]').click();
    const row = page.locator('.playground-sessions .cerebro-tree-row');
    await expect.poll(() => row.allTextContents()).toHaveLength(1);
    expect(await row.locator('.playground-sessions__name').textContent()).toBe('Write a file');
    expect(await row.locator('.playground-sessions__place').textContent()).toBe('project · main');
  });

  it('starts a new session in a tab of its own, named from its first prompt', async () => {
    const page = running.page;
    await page.locator('button[aria-label="New Session"]').click();
    const tab = page.locator('.cerebro-editor-group--active .cerebro-editor-tab--active');
    await expect
      .poll(shown, { timeout: 15_000 })
      .toMatch(/pretend claude: --session-id [0-9a-f-]{36}/);
    const row = page.locator('.playground-sessions .cerebro-tree-row');
    // Each hook runs the host's entry as Node: slow, in CI more than a poll's second.
    await expect.poll(() => row.count(), { timeout: 15_000 }).toBe(2);
    await expect
      .poll(() => tab.locator('.cerebro-editor-tab__title').textContent())
      .toBe('Write a file');
    // Where it works is said only when it's elsewhere.
    expect(await tab.locator('.cerebro-editor-tab__detail').count()).toBe(0);
  });

  it('shows its model in its Chat, and changes it in its terminal, as /model does', async () => {
    const page = running.page;
    const active = page.locator('.cerebro-editor-group--active');
    const view = (name: string) => active.locator(`button[aria-label="${name}"]`);
    const model = active
      .locator('.cerebro-editor-tab-content--active')
      .locator('.playground-chat__model');
    await view('Chat').click();
    await expect.poll(() => model.textContent(), { timeout: 15_000 }).toBe('pretend-1');
    await model.click();
    // Its terminal shows, with the keyboard: Claude Code's list is there.
    const focused = () =>
      active
        .locator('.cerebro-editor-tab-content--active .cerebro-terminal')
        .evaluate((at) => at.contains(document.activeElement));
    await expect.poll(focused).toBe(true);
    await expect.poll(shown, { timeout: 15_000 }).toContain('hook PostModelSwitch ran');
    await view('Chat').click();
    await expect.poll(() => model.textContent(), { timeout: 15_000 }).toBe('pretend-2');
    await view('Terminal').click();
  });

  it('lists what a session asks over the status bar, goes to it, and hears it answered', async () => {
    const page = running.page;
    const active = page.locator('.cerebro-editor-group--active');
    const widget = page.locator('.cerebro-statusbar__item[data-id="sessions"]');
    await active.locator('.cerebro-editor-tab-content--active .cerebro-terminal').click();
    await page.keyboard.type('ask\n');
    await expect.poll(() => widget.textContent(), { timeout: 15_000 }).toContain('1 needs input');
    await active.locator('.cerebro-editor-tab--active .cerebro-editor-tab__close').click();
    await widget.click();
    const popup = page.locator('.cerebro-popup');
    await expect.poll(() => popup.textContent()).toMatch(/Needs You.*Wants to run: npm test/);
    await page.keyboard.press('Enter');
    await expect
      .poll(() => active.locator('.cerebro-editor-tab--active').textContent())
      .toContain('Write a file');
    await active.locator('.cerebro-editor-tab-content--active .cerebro-terminal').click();
    await page.keyboard.type('yes\n');
    await expect.poll(() => widget.textContent(), { timeout: 5000 }).toContain('1 working');
  });

  it('has the system tell what a session asks while another app is in use, a click going to it', async () => {
    const { app, page } = running;
    // No notification reaches this system, whose window can't be left either under a test's display:
    // kept instead of shown, as if no window were in use.
    await app.evaluate(({ BrowserWindow, Notification }) => {
      const kept: Electron.Notification[] = [];
      Object.assign(globalThis, { kept });
      Notification.isSupported = () => true;
      Notification.prototype.show = function (this: Electron.Notification) {
        kept.push(this);
        this.emit('show');
      };
      BrowserWindow.getFocusedWindow = () => null;
    });
    const told = () =>
      app.evaluate(() =>
        (globalThis as unknown as { kept: Electron.Notification[] }).kept.map((n) => [
          n.title,
          n.body,
        ]),
      );
    const active = page.locator('.cerebro-editor-group--active');
    await active.locator('.cerebro-editor-tab-content--active .cerebro-terminal').click();
    await page.keyboard.type('ask\n');
    await expect
      .poll(told, { timeout: 15_000 })
      .toEqual([['Write a file', 'Wants to run: npm test']]);
    await active.locator('.cerebro-editor-tab--active .cerebro-editor-tab__close').click();
    await app.evaluate(() => {
      (globalThis as unknown as { kept: Electron.Notification[] }).kept[0]?.emit('click');
    });
    await expect
      .poll(() => active.locator('.cerebro-editor-tab--active').textContent())
      .toContain('Write a file');
    await active.locator('.cerebro-editor-tab-content--active .cerebro-terminal').click();
    await page.keyboard.type('yes\n');
  });

  it('sends a review note left on its turn’s diff to a new session, as its first prompt', async () => {
    const page = running.page;
    await page.locator('.cerebro-stripe-button[data-id="agentChanges"]').click();
    // The first run's, expanded above: the one that wrote the file.
    await page
      .locator('.cerebro-tree-row[data-key^="turn:"][data-key$=":agent.txt"]')
      .first()
      .click();
    const diff = await diffWindow(running, () => page.keyboard.press('ControlOrMeta+d'));
    await diff.locator('.cm-diff-b .cm-line', { hasText: 'written by the agent' }).hover();
    await diff.locator('.cm-diff-b .cerebro-noteAdd:visible').click();
    await diff.keyboard.type('Say which agent.');
    await diff.keyboard.press('Enter');
    await expect
      .poll(() => diff.locator('.cerebro-note__text').allTextContents())
      .toEqual(['Say which agent.']);
    await diff.close();
    // The project's window has it, from the diff's.
    await page.locator('.cerebro-stripe-button[data-id="review"]').click();
    const review = page.locator('.playground-review');
    await expect
      .poll(() => review.locator('.playground-review__text').allTextContents())
      .toEqual(['Say which agent.']);
    await review.locator('button[aria-label="Session"]').click();
    await page.keyboard.type('New Session');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => review.locator('button[aria-label="Session"]').textContent())
      .toBe('New Session');
    await review.locator('button', { hasText: 'Send 1 Note' }).click();
    await expect
      .poll(shown, { timeout: 15_000 })
      .toMatch(/pretend claude: --session-id [0-9a-f-]{36} .*agent\.txt.*Say which agent\./);
    expect(await review.locator('.playground-review__sent').count()).toBe(1);
  });

  it('starts a card of the board in a session, which moves it as it works, and keeps it', async () => {
    const page = running.page;
    // The session the note went to is done writing first.
    await expect
      .poll(shown, { timeout: 15_000 })
      .toMatch(/Say which agent\.(?:(?!pretend claude).)*hook Stop ran/);
    const open = page.locator('button[aria-label="Board"]');
    if ((await open.count()) === 0) {
      await page.locator('.cerebro-stripe-button[data-id="agentSessions"]').click();
    }
    await open.click();
    await page.locator('.playground-board button[aria-label^="New Card"]').click();
    await page.keyboard.type('Retry on 503');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Three times at most.');
    await page.locator('.cerebro-dialog__button', { hasText: 'Create' }).click();
    const inColumn = (name: string) => page.locator(`[data-column="${name}"] [data-card]`);
    await inColumn('todo').locator('button').click();
    await expect
      .poll(shown, { timeout: 15_000 })
      .toMatch(/--session-id [0-9a-f-]{36} Retry on 503\s*Three times at most\./);
    // Its turn over, it's to review, by itself: nothing changed, as the file was the same before it.
    await page.locator('.cerebro-editor-tab', { hasText: 'Board' }).click();
    await expect
      .poll(() => inColumn('review').textContent(), { timeout: 15_000 })
      .toMatch(/Retry on 503.*0 files/);
    await inColumn('review').locator('button').click();
    await expect.poll(() => inColumn('done').textContent()).toBe('Retry on 503');
    await page.locator('.cerebro-editor-tab--active .cerebro-editor-tab__close').click();
  });

  it('rolls back a turn: the file it wrote is gone', async () => {
    const page = running.page;
    // The session the note went to writes the file too: once it's done, nothing else does.
    await expect
      .poll(shown, { timeout: 15_000 })
      .toMatch(/Say which agent\.(?:(?!pretend claude).)*hook Stop ran/);
    await page.locator('.cerebro-stripe-button[data-id="agentChanges"]').click();
    // The first run's, expanded above: the one that wrote the file.
    const file = page.locator('.cerebro-tree-row[data-key^="turn:"][data-key$=":agent.txt"]');
    await file.first().click({ button: 'right' });
    await page.locator('.cerebro-menu-item', { hasText: 'Roll Back' }).click();
    const button = page.locator('.cerebro-dialog__button', { hasText: 'Roll Back' });
    // With a change since in the way, nothing is.
    appendFileSync(join(repo, 'agent.txt'), 'and by you\n');
    await button.click();
    // Local History's snapshots around it are slow on CI's Windows: 5.8 s in all, in a run where
    // others took up to 7.6 s (measured, #618).
    await page
      .locator('.cerebro-dialog', { hasText: 'Nothing Was Rolled Back' })
      .waitFor({ timeout: 15_000 });
    await page.locator('.cerebro-dialog__button', { hasText: 'OK' }).click();
    expect(existsSync(join(repo, 'agent.txt'))).toBe(true);
    writeFileSync(join(repo, 'agent.txt'), 'written by the agent\n');
    await file.first().click();
    await page.keyboard.press('ControlOrMeta+Alt+z');
    await button.click();
    // Through the host's git: the one refused above took 1.9 s to answer on CI's Windows (measured).
    await expect.poll(() => existsSync(join(repo, 'agent.txt')), { timeout: 15_000 }).toBe(false);
  });
});

// Windows' environment is the same however the app's started.
it.skipIf(process.platform === 'win32')(
  'runs a claude that only the user’s shell finds, in an app started from the desktop',
  async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-e2e-shell-')));
    const repo = join(root, 'project');
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    installClaude(join(root, 'bin'));
    // Its startup files, then the command it's given ("-i -l -c command"), or a terminal's shell.
    const shell = join(root, 'shell');
    writeFileSync(
      shell,
      `#!/bin/sh\nexport PATH="${join(root, 'bin')}:$PATH"\n[ "$3" = -c ] && eval "$4" || exec sh\n`,
    );
    chmodSync(shell, 0o755);
    // Empty is unset: only a terminal sets it.
    const running = await launch({ CEREBRO_REPO: repo, SHELL: shell, TERM: '' });
    try {
      await newSession(running);
      await expect.poll(() => states(running), { timeout: 15_000 }).toEqual(['Claude is done']);
    } finally {
      await running.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);
