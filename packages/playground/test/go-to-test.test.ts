import { CommandRegistry, displayText, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { counterparts, isTest, setupGoToTest } from '../src/go-to-test.js';
import { notifications } from '../src/notifications.js';
import { closeAll, FakeHost, popupItems, project } from './fakes.js';

describe('a file’s tests, and what a test tests', () => {
  it('are told by name', () => {
    const tests = [
      'a.test.ts',
      'a.spec.jsx',
      'a-test.js',
      'a_test.go',
      'test_a.py',
      'src/__tests__/a.ts',
    ];
    expect(tests.filter(isTest)).toEqual(tests);
    for (const not of ['a.ts', 'test.ts', 'latest.ts', 'test_.py', '.test', 'tests/helper.ts']) {
      expect(isTest(not)).toBe(false);
    }
  });

  it('are the files of the same name and language, the nearest first', () => {
    const paths = [
      'other/test/a.test.ts',
      'lib/a.ts',
      'lib/a.py',
      'lib/a.css',
      'lib/b.test.ts',
      'lib/test/a.spec.tsx',
      'lib/test/a.test.ts',
      'lib/__tests__/a.ts',
      'lib/test_a.py',
    ];
    expect(counterparts('lib/a.ts', paths)).toEqual([
      'lib/__tests__/a.ts',
      'lib/test/a.spec.tsx',
      'lib/test/a.test.ts',
      'other/test/a.test.ts',
    ]);
    expect(counterparts('lib/a.py', paths)).toEqual(['lib/test_a.py']);
    expect(counterparts('other/test/a.test.ts', paths)).toEqual(['lib/a.ts']);
    expect(counterparts('lib/a.css', paths)).toEqual([]);
  });
});

describe('Go to Test', () => {
  const services = {
    commands: new CommandRegistry(),
    menus: new MenuRegistry(),
    keymap: new Keymap('other'),
  };
  const { commands } = services;
  let file: string | undefined;
  let paths: string[] = [];
  const host = new FakeHost({
    'git.files': () => {
      if (paths.length === 0) throw new Error('not a repository');
      return paths;
    },
  });
  const open = vi.fn();
  const label = () => {
    const command = commands.get('navigate.test');
    return displayText(command?.text?.(undefined) ?? '');
  };

  beforeAll(() => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    setupGoToTest(services, { activeFile: () => file, open });
  });

  afterEach(async () => {
    await closeAll();
    open.mockClear();
  });

  it('is for a file of the worktree, named by where it goes', () => {
    file = undefined;
    expect(commands.isEnabled('navigate.test')).toBe(false);
    file = '/elsewhere/a.ts';
    expect(commands.isEnabled('navigate.test')).toBe(false);
    file = '/r/a.ts';
    expect(commands.isEnabled('navigate.test')).toBe(true);
    expect(label()).toBe('Test');
    file = '/r/a.test.ts';
    expect(label()).toBe('Test Subject');
  });

  it('opens the only one, and lists several to choose from', async () => {
    paths = ['a.ts', 'a.test.ts', 'src/b.ts', 'src/b.test.ts', 'test/b.test.ts'];
    file = '/r/a.test.ts';
    commands.execute('navigate.test');
    await expect.poll(() => open.mock.calls).toEqual([['/r/a.ts']]);
    file = '/r/src/b.ts';
    commands.execute('navigate.test');
    expect(await popupItems()).toHaveLength(2);
    expect(document.querySelector('.playground-popup__title')?.textContent).toBe('Tests of b.ts');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await expect.poll(() => open.mock.calls.at(-1)).toEqual(['/r/test/b.test.ts']);
    // From a test, to files of its subject's name; closed, nothing's opened.
    paths = ['c.ts', 'lib/c.ts', 'c.test.ts'];
    file = '/r/c.test.ts';
    commands.execute('navigate.test');
    expect(await popupItems()).toHaveLength(2);
    expect(document.querySelector('.playground-popup__title')?.textContent).toBe(
      'What c.test.ts Tests',
    );
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('says there’s none, or why it can’t tell', async () => {
    const said = () => notifications.all.get(0)?.title;
    paths = ['x.ts', 'y.test.ts'];
    file = '/r/x.ts';
    commands.execute('navigate.test');
    await expect.poll(said).toBe('No Tests Found');
    file = '/r/y.test.ts';
    commands.execute('navigate.test');
    await expect.poll(said).toBe('No Test Subject Found');
    paths = [];
    commands.execute('navigate.test');
    await expect.poll(said).toBe('Cannot Go to Test');
    expect(open).not.toHaveBeenCalled();
  });
});
