// Analyze Stack Trace: a pasted trace, the project's files in it links.

import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { setupStackTrace, StackTraceView } from '../src/stack-trace.js';
import { closeAll, dialog, FakeHost, press, project } from './fakes.js';

const host = new FakeHost({ 'git.files': () => ['src/a.ts'] });
const commands = new CommandRegistry();
const show = vi.fn();
const open = vi.fn();
const COMMAND = 'code.analyzeStackTrace';

beforeAll(() => {
  useProjects([project('/r', host), project('/none', undefined)]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  setupStackTrace({ commands, menus: new MenuRegistry() }, show);
  const handle = render(() => <StackTraceView open={open} />, document.body);
  return () => {
    handle.dispose();
  };
});
afterEach(async () => {
  await closeAll();
  vi.restoreAllMocks();
});
const field = async () => (await dialog()).querySelector('textarea') as HTMLTextAreaElement;
const shown = () => document.querySelector('.playground-trace')?.textContent;

it('takes what was copied, and links the project’s files in it', async () => {
  const copied = vi.spyOn(navigator.clipboard, 'readText');
  copied.mockResolvedValue('Error: no\n  at /ci/work/src/a.ts:3:2\n  at node:internal:1:1');
  commands.execute(COMMAND);
  expect((await field()).value).toContain('Error: no');
  await press('Cancel');
  expect(show).not.toHaveBeenCalled();
  commands.execute(COMMAND);
  await field();
  await press('Analyze');
  await expect.poll(() => show.mock.calls).toHaveLength(1);
  const link = await vi.waitUntil(() => document.querySelector('.playground-trace button'));
  expect(link.textContent).toBe('/ci/work/src/a.ts:3:2');
  expect(shown()).toContain('at node:internal:1:1');
  await userEvent.click(link);
  expect(open.mock.calls).toEqual([[{ path: '/r/src/a.ts', line: 2, column: 1 }]]);
});

it('takes one typed, where the clipboard can’t be read, and shows it where the files can’t', async () => {
  vi.spyOn(navigator.clipboard, 'readText').mockRejectedValue(new Error('denied'));
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  host.answers['git.files'] = () => {
    throw new Error('gone');
  };
  commands.execute(COMMAND);
  const text = await field();
  const analyze = (await dialog()).querySelector<HTMLButtonElement>(
    '.cerebro-dialog__button--primary',
  );
  expect(analyze?.disabled).toBe(true);
  await userEvent.type(text, 'at src/a.ts:1');
  await press('Analyze');
  await expect.poll(shown).toBe('at src/a.ts:1');
  await expect.poll(() => said.mock.calls).toHaveLength(1);
  workspace.openOrActivate({ id: '/none', name: 'none', branch: 'main' });
  await expect.poll(() => document.body.textContent).toContain('show in the desktop app');
  expect(commands.isEnabled(COMMAND)).toBe(false);
});
