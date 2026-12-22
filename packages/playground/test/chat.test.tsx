import { render } from '@cerebro-ide/jsx';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useProjects, workspace } from '../src/environments.js';
import { agentSessions } from '../src/agents.js';
import { written } from '../src/sessions.js';
import { asked, ChatView, chooseView, readView, viewOf, type ChatEntry } from '../src/chat.js';
import { FakeHost, project } from './fakes.js';

let chat: ChatEntry[] = [];
const host = new FakeHost({ 'sessions.chat': () => chat });
const broken = new FakeHost({
  'sessions.chat': () => {
    throw new Error('gone');
  },
});
useProjects([project('/r', host), project('/s', broken), project('/t', undefined)]);
workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });

const session = (id: string, project: string, time = 1) =>
  agentSessions.set(id, { id, name: id, cwd: project, state: 'working', time, project });

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

const mount = (id: string) => {
  const box = document.createElement('div');
  box.style.height = '200px';
  document.body.append(box);
  const handle = render(() => <ChatView id={id} />, box);
  dispose = () => {
    handle.dispose();
    box.remove();
  };
  return box;
};

describe('a session’s view', () => {
  it('is the terminal to start with; one chosen is its tab’s, and new tabs take it', () => {
    expect(viewOf('a')).toBe('terminal');
    chooseView('a', 'chat');
    expect(viewOf('a')).toBe('chat');
    expect(viewOf('new')).toBe('chat');
    expect(localStorage.getItem('cerebro.sessions.view')).toBe('chat');
    chooseView('b', 'terminal');
    expect(viewOf('a')).toBe('chat');
    expect(viewOf('new')).toBe('terminal');
    // Kept for the next run.
    expect(readView()).toBe('terminal');
    chooseView('a', 'chat');
    expect(readView()).toBe('chat');
  });
});

describe('what a tool was asked', () => {
  it('is its command, file, pattern or address; else its input', () => {
    expect(asked({ command: 'ls -la' })).toBe('ls -la');
    expect(asked({ file_path: '/r/a.ts', limit: 3 })).toBe('/r/a.ts');
    expect(asked({ pattern: 'TODO' })).toBe('TODO');
    expect(asked({ todos: [1] })).toBe('{"todos":[1]}');
    expect(asked(undefined)).toBe('');
  });
});

describe('the Chat view', () => {
  it('shows the conversation: prompts, replies as Markdown, tool calls folded; read as it changes', async () => {
    chat = [];
    session('c', '/r');
    const box = mount('c');
    await expect
      .poll(() => box.querySelector('.playground-code__note')?.textContent)
      .toBe('No conversation yet');
    chat = [
      { kind: 'prompt', id: 'p', text: 'Fix the bug\nin a.ts', time: 1 },
      { kind: 'reply', id: 'r', text: 'Looking **now**.' },
      { kind: 'tool', id: 't', name: 'Bash', input: { command: 'ls' }, result: 'a.ts' },
      { kind: 'tool', id: 'e', name: 'Read', input: { file_path: '/x' }, error: true },
    ];
    session('c', '/r', 2);
    await expect
      .poll(() => box.querySelector('.playground-chat__prompt')?.textContent)
      .toBe('Fix the bug\nin a.ts');
    const reply = box.querySelector('.cerebro-markdown-text') as HTMLElement;
    expect(reply.shadowRoot?.querySelector('strong')?.textContent).toBe('now');
    const [bash, read] = [...box.querySelectorAll('details')];
    expect(bash?.open).toBe(false);
    expect(bash?.querySelector('summary')?.textContent).toBe('Bashls');
    expect(read?.className).toContain('playground-chat__tool--error');
    expect(read?.querySelector('.playground-chat__tool-result')).toBeNull();
    // Unfolded: what it was given, and what came back.
    await userEvent.click(bash?.querySelector('summary') as Element);
    expect(bash?.open).toBe(true);
    expect(bash?.querySelector('.playground-chat__tool-input')?.textContent).toBe(
      JSON.stringify({ command: 'ls' }, null, 2),
    );
    expect(bash?.querySelector('.playground-chat__tool-result')?.textContent).toBe('a.ts');
    // Its transcript written, the session the same: a reply written after the turn's end.
    chat = [...chat, { kind: 'reply', id: 'r2', text: 'Done.' }];
    written.set('c', 1);
    await expect.poll(() => box.querySelectorAll('.cerebro-markdown-text').length).toBe(2);
  });

  it('stays at its end as it grows, unless scrolled up', async () => {
    const long = (n: number): ChatEntry[] =>
      Array.from({ length: n }, (_, i) => ({
        kind: 'prompt',
        id: `p${String(i)}`,
        text: 'x',
        time: i,
      }));
    chat = long(30);
    session('l', '/r');
    const box = mount('l');
    const view = box.querySelector('.playground-chat') as HTMLElement;
    const atEnd = () => view.scrollTop + view.clientHeight >= view.scrollHeight - 4;
    await expect.poll(() => box.querySelectorAll('.playground-chat__prompt').length).toBe(30);
    await expect.poll(atEnd).toBe(true);
    chat = long(40);
    session('l', '/r', 2);
    await expect.poll(() => box.querySelectorAll('.playground-chat__prompt').length).toBe(40);
    await expect.poll(atEnd).toBe(true);
    // Scrolled up: kept there.
    view.scrollTop = 0;
    view.dispatchEvent(new Event('scroll'));
    chat = long(45);
    session('l', '/r', 3);
    await expect.poll(() => box.querySelectorAll('.playground-chat__prompt').length).toBe(45);
    expect(view.scrollTop).toBe(0);
  });

  it('says why it couldn’t read, and shows none without a host', async () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    session('s1', '/s');
    mount('s1');
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledWith('Reading the conversation failed', expect.anything());
    });
    failed.mockRestore();
    dispose?.();
    session('t1', '/t');
    const box = mount('t1');
    await expect
      .poll(() => box.querySelector('.playground-code__note')?.textContent)
      .toBe('No conversation yet');
  });
});
