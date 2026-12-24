import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { useProjects, workspace } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { filesNamed, relatedFiles, setupRelatedFiles } from '../src/related-files.js';
import { closeAll, FakeHost, popupItems, project } from './fakes.js';

describe('the files related to one', () => {
  it('are named in quotes or brackets, from its folder or the top', () => {
    const text = [
      `import '../a.css'; import x from "./b.js"; import 'react';`,
      `background: url(img/c.png?v=1#x) url('/d.svg'); [guide](e%20f.md)`,
      `<a href="https://a.dev/a.css"> '%zz' "" '#part' 'two words'`,
    ].join('\n');
    expect(filesNamed('src/x/page.html', text)).toEqual([
      'src/a.css',
      'src/x/b.js',
      'src/x/react',
      'src/x/img/c.png',
      'd.svg',
      'src/x/e f.md',
    ]);
  });

  it('are its tests, those of its name beside it, those it names, and those that name it, once', () => {
    const paths = [
      'app/card.tsx',
      'app/card.module.css',
      'app/card.stories.tsx',
      'app/card.test.tsx',
      'app/cards.tsx',
      'app/theme.css',
      'app/util.ts',
      'lib/card.css',
      'index.html',
      'main.ts',
    ];
    const text = `import './card.module.css'; import './theme.css'; import './util.ts'; import './gone.css';`;
    expect(relatedFiles('app/card.tsx', text, paths, ['index.html', 'main.ts'])).toEqual([
      { path: 'app/card.test.tsx', group: 'Tests' },
      { path: 'app/card.module.css', group: 'Same Name' },
      { path: 'app/card.stories.tsx', group: 'Same Name' },
      { path: 'app/theme.css', group: 'Files It Names' },
      { path: 'index.html', group: 'Files That Name It' },
    ]);
    expect(relatedFiles('app/card.test.tsx', '', paths, [])[0]).toEqual({
      path: 'app/card.tsx',
      group: 'Test Subject',
    });
    // A page's scripts are.
    expect(relatedFiles('index.html', '<script src="main.ts">', paths, [])).toEqual([
      { path: 'main.ts', group: 'Files It Names' },
    ]);
  });
});

describe('Related Files', () => {
  const services = {
    commands: new CommandRegistry(),
    menus: new MenuRegistry(),
    keymap: new Keymap('other'),
  };
  const { commands } = services;
  let file: string | undefined;
  let text: string | undefined;
  let paths: string[] = [];
  const search = vi.fn(() => ({
    matches: [
      { path: '/r/app.tsx', line: 0, text: `import './a.css';`, ranges: [] },
      { path: '/r/lib/b.tsx', line: 0, text: `import './a.css';`, ranges: [] },
    ],
  }));
  const host = new FakeHost({
    'git.files': () => {
      if (paths.length === 0) throw new Error('not a repository');
      return paths;
    },
    'search.text': search,
  });
  const open = vi.fn();

  beforeAll(() => {
    useProjects([project('/r', host)]);
    workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
    setupRelatedFiles(services, {
      activeFile: () => file,
      read: () => Promise.resolve(text === undefined ? undefined : { text }),
      open,
    });
  });

  afterEach(async () => {
    await closeAll();
    open.mockClear();
  });

  it('opens the only one, and lists several by how they’re related', async () => {
    expect(commands.isEnabled('navigate.related')).toBe(false);
    file = '/r/a.css';
    paths = ['a.css', 'app.tsx', 'b.css'];
    commands.execute('navigate.related');
    await expect.poll(() => open.mock.calls).toEqual([['/r/app.tsx']]);
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: '/r', query: 'a.css', matchCase: true }),
    );
    text = `@import 'b.css';`;
    commands.execute('navigate.related');
    expect(await popupItems()).toHaveLength(2);
    expect(document.querySelector('.playground-popup__title')?.textContent).toBe(
      'Files Related to a.css',
    );
    expect(document.querySelector('.cerebro-popup')?.textContent).toContain('Files That Name It');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => open.mock.calls.at(-1)).toEqual(['/r/b.css']);
    commands.execute('navigate.related');
    await popupItems();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => document.querySelector('.cerebro-popup')).toBeNull();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('says there’s none, or why it can’t tell', async () => {
    const said = () => notifications.all.get(0)?.title;
    text = undefined;
    file = '/r/z.md';
    paths = ['z.md'];
    commands.execute('navigate.related');
    await expect.poll(said).toBe('No Related Files Found');
    paths = [];
    commands.execute('navigate.related');
    await expect.poll(said).toBe('Cannot Find Related Files');
    expect(open).not.toHaveBeenCalled();
  });
});
