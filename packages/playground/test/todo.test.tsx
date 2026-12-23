import { render } from '@cerebro-ide/jsx';
import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { signal } from '@cerebro-ide/reactive';
import { visibleEntries } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { documentFor } from '../src/documents.js';
import { useProjects, workspace } from '../src/environments.js';
import { preview } from '../src/find-window.js';
import { globalSettings } from '../src/settings.js';
import { setupTodos, TODO_FILTER, TODO_SETTLE, TodoTabs, TodoView } from '../src/todo.js';
import { FakeHost, project } from './fakes.js';

const A = '// TODO one\nf(); // fixme two\n';
let files: { path: string; text: string }[] = [];
const host = new FakeHost({
  'search.todos': () => ({ files, limited: false }),
  'git.changes': () => [{ path: 'src/b.ts', status: 'modified' }],
  'fs.read': ({ path }: { path: string }) => {
    if (path === '/r/gone.ts') throw new Error('gone');
    return { text: '// TODO here\n' };
  },
});

const file = signal<string | undefined>(undefined);
const open = vi.fn();
let dispose: (() => void) | undefined;

beforeAll(() => {
  if (preview.on()) preview.toggle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  file.set(undefined);
});

function mount(state = project('/r', host)) {
  useProjects([state]);
  workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
  const box = document.createElement('div');
  document.body.append(box);
  const handle = render(
    () => [<TodoTabs />, <TodoView file={() => file.get()} open={open} />],
    box,
  );
  dispose = () => {
    handle.dispose();
    box.remove();
  };
  const tabs = () => [...box.querySelectorAll('.cerebro-tool-tab')].map((t) => t.textContent);
  return {
    box,
    tabs,
    tab: (title: string) =>
      userEvent.click(
        [...box.querySelectorAll('.cerebro-tool-tab')].find(
          (t) => t.textContent === title,
        ) as Element,
      ),
    rows: () => [...box.querySelectorAll('.cerebro-tree-row')].map((row) => row.textContent),
    title: () => box.querySelector('.playground-occurrences__title')?.textContent,
    note: () => box.querySelector('.playground-project__empty')?.textContent,
  };
}

describe('the TODO tool window', () => {
  it('lists the project’s TODO comments, read again as the window has the focus', async () => {
    files = [
      { path: '/r/a.ts', text: A },
      { path: '/r/src/b.ts', text: "const s = 'TODO no';\n// TODO b\n" },
    ];
    const { box, rows, title, note } = mount();
    expect(note()).toBe('Looking for TODO items…');
    await expect.poll(title).toBe('Found 3 TODO items in 2 files');
    expect(rows()).toEqual([
      'a.ts2 TODO items',
      '1// TODO one',
      '2f(); // fixme two',
      'src1 TODO item',
      'b.ts1 TODO item',
      '2// TODO b',
    ]);
    await userEvent.dblClick(box.querySelector('[data-key="line:/r/a.ts:1"]') as Element);
    expect(open).toHaveBeenCalledWith({ path: '/r/a.ts', line: 1, column: 8 }, true);
    // One more, the one selected still so; a folder closed stays closed.
    const src = () => box.querySelector('[data-key="folder:src"]') as HTMLElement;
    await userEvent.click(src());
    await userEvent.keyboard('{ArrowLeft}');
    await expect.poll(() => rows().length).toBe(4);
    files = [{ path: '/r/a.ts', text: `${A}// TODO three\n` }, ...files.slice(1)];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(title).toBe('Found 4 TODO items in 2 files');
    await expect.poll(() => rows().length).toBe(5);
    expect(src().getAttribute('aria-selected')).toBe('true');
    // None left.
    files = [];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(note).toBe('No TODO items found');
  });

  it('has a TODO’s next lines in its row, all of it one item', async () => {
    files = [
      { path: '/r/a.ts', text: 'f(); /* TODO: split\n *         this\n *         one */\n' },
    ];
    const { box, rows, title } = mount();
    await expect.poll(title).toBe('Found 1 TODO item in 1 file');
    expect(rows().at(-1)).toBe('1f(); /* TODO: split this one');
    expect(box.querySelector('.playground-occurrences__match')?.textContent).toBe(
      'TODO: split this one',
    );
  });

  it('lists those that start with the words Settings → Editor → TODO has, as they change', async () => {
    files = [{ path: '/r/a.ts', text: '// TODO one\n// HACK: two\n' }];
    const { rows } = mount();
    await expect.poll(rows).toEqual(['a.ts1 TODO item', '1// TODO one']);
    globalSettings.layers.global.set('editor.todoWords', ' hack, XXX:;@to-do ');
    try {
      await expect.poll(rows).toEqual(['a.ts1 TODO item', '2// HACK: two']);
      expect(host.params('search.todos').at(-1)).toEqual({
        path: '/r',
        words: ['hack', 'XXX', 'to-do'],
      });
      globalSettings.layers.global.set('editor.todoWords', ' , ');
      await expect.poll(() => host.params('search.todos').at(-1)).toMatchObject({ words: [] });
    } finally {
      globalSettings.layers.global.reset('editor.todoWords');
    }
  });

  it('shows those of one word alone, as Filter TODO Items has it', async () => {
    const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
    setupTodos(services);
    services.commands.register({ id: 'file.settings', label: 'Settings', run: () => undefined });
    const { commands } = services;
    const entries = () =>
      visibleEntries(services, TODO_FILTER).map((entry) =>
        'command' in entry
          ? `${entry.label}${commands.isChecked(entry.command, entry.context) ? ' ✓' : ''}`
          : '-',
      );
    expect(entries()).toEqual(['Show All ✓', 'TODO', 'FIXME', '-', 'Edit Words']);
    // Not one to run without a word, from Find Action.
    expect(commands.isEnabled('todo.filter')).toBe(false);
    files = [{ path: '/r/a.ts', text: `${A}// fixme: a TODO three\n` }];
    const { rows, title, note } = mount();
    await expect.poll(title).toBe('Found 3 TODO items in 1 file');
    commands.execute('todo.filter', { word: 'FIXME' });
    expect(entries()).toEqual(['Show All', 'TODO', 'FIXME ✓', '-', 'Edit Words']);
    await expect.poll(title).toBe('Found 2 FIXME items in 1 file');
    expect(rows()).toEqual(['a.ts2 FIXME items', '2f(); // fixme two', '3// fixme: a TODO three']);
    // One more, and none.
    files = [{ path: '/r/a.ts', text: `${A}// FIXME four\n// FIXME five\n` }];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(title).toBe('Found 3 FIXME items in 1 file');
    files = [{ path: '/r/a.ts', text: '// TODO one\n' }];
    window.dispatchEvent(new Event('focus'));
    await expect.poll(note).toBe('No FIXME items found');
    // No longer one of the words: all of them again.
    globalSettings.layers.global.set('editor.todoWords', 'TODO');
    try {
      await expect.poll(title).toBe('Found 1 TODO item in 1 file');
      expect(entries()).toEqual(['Show All ✓', 'TODO', '-', 'Edit Words']);
    } finally {
      globalSettings.layers.global.reset('editor.todoWords');
      commands.execute('todo.filter', {});
    }
  });

  it('asks once at a time, and says in the console why it can’t', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const answer = host.answers['search.todos'] as () => unknown;
    host.answers['search.todos'] = () => {
      throw new Error('no rg');
    };
    try {
      host.asked.length = 0;
      mount();
      window.dispatchEvent(new Event('focus'));
      expect(host.params('search.todos')).toEqual([{ path: '/r', words: ['TODO', 'FIXME'] }]);
      await expect.poll(() => error.mock.calls.length).toBe(1);
    } finally {
      host.answers['search.todos'] = answer;
      error.mockRestore();
    }
  });

  it('lists the current file’s, as it’s edited', async () => {
    const { tab, rows, note } = mount();
    await tab('Current File');
    expect(note()).toBe('Open a file to see its TODO items');
    file.set('/r/c.ts');
    await expect.poll(rows).toEqual(['c.ts1 TODO item', '1// TODO here']);
    const doc = await documentFor('/r/c.ts');
    if ('error' in doc) throw new Error(doc.error);
    doc.edit([{ from: 0, to: 0, insert: '// FIXME now\n' }]);
    await expect
      .poll(rows, { timeout: TODO_SETTLE + 1000 })
      .toEqual(['c.ts2 TODO items', '1// FIXME now', '2// TODO here']);
    file.set('/r/gone.ts');
    await expect.poll(note).toBe('No TODO items found');
    // Another file before the one's read.
    file.set('/r/late.ts');
    file.set(undefined);
    expect(note()).toBe('Open a file to see its TODO items');
  });

  it('lists the changed files’, where there’s a repository', async () => {
    files = [
      { path: '/r/a.ts', text: A },
      { path: '/r/src/b.ts', text: '// TODO b\n' },
    ];
    const { tab, tabs, rows } = mount();
    expect(tabs()).toEqual(['Project', 'Current File', 'Changes']);
    await tab('Changes');
    await expect.poll(rows).toEqual(['src1 TODO item', 'b.ts1 TODO item', '1// TODO b']);
    dispose?.();
    const plain = mount({ ...project('/r', host), git: false });
    expect(plain.tabs()).toEqual(['Project', 'Current File']);
    await expect.poll(plain.rows).toHaveLength(6);
  });

  it('says it’s the desktop app’s where there’s no host', () => {
    const { note } = mount({ ...project('/r', host), host: undefined });
    expect(note()).toBe('TODO items show in the desktop app.');
  });
});
