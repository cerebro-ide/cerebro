import { render } from '@cerebro-ide/jsx';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useProjects, workspace } from '../src/environments.js';
import { agentSessions } from '../src/agents.js';
import { written } from '../src/sessions.js';
import {
  asked,
  ChatView,
  chooseView,
  contextUse,
  readView,
  showChat,
  showTerminal,
  viewOf,
  type ChatEntry,
} from '../src/chat.js';
import type { FilePlace } from '../src/links.js';
import { dialogText, FakeHost, press, project } from './fakes.js';

let chat: ChatEntry[] = [];
let context: number | undefined;
/** What the view said it had, at each reading. */
const has: unknown[] = [];
/** The first entry given: those before it are the view's. */
let from = 0;
/** The first entry the view is given to start with; `earlier` takes two more. */
let first = 0;
/** Whether reading earlier entries fails. */
let failing = false;
const host = new FakeHost({
  'git.files': () => ['src/b.ts'],
  'sessions.chat': (params: { had?: { first: number }; earlier?: true; entry?: string }) => {
    has.push(params.had);
    if (params.earlier && failing) throw new Error('gone');
    const had = params.had?.first ?? first;
    const at = chat.findIndex((e) => e.id === params.entry);
    const start = params.earlier ? Math.max(0, had - 2) : at < 0 ? had : Math.min(had, at);
    const given = Math.max(from, start);
    return {
      of: 'x',
      revision: has.length,
      first: start,
      from: given,
      entries: chat.slice(given),
      context,
    };
  },
});
const broken = new FakeHost({
  'sessions.chat': () => {
    throw new Error('gone');
  },
});
useProjects([project('/r', host), project('/s', broken), project('/t', undefined)]);
workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });

const session = (id: string, project: string, time = 1) =>
  agentSessions.set(id, { id, name: id, cwd: project, state: 'working', time, project });

/** The prompts the view sent. */
let sent: string[] = [];
/** The commands whose lists it opened. */
let picked: string[] = [];
/** The sessions whose question it went to. */
const answering: string[] = [];
/** The files it opened. */
let opened: FilePlace[] = [];
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  first = 0;
  from = 0;
  failing = false;
});

const mount = (id: string) => {
  const box = document.createElement('div');
  // As in the app: only what's marked so can be selected.
  box.className = 'cerebro-editor-area';
  box.style.height = '200px';
  document.body.append(box);
  const handle = render(
    () => (
      <ChatView
        id={id}
        send={(text) => sent.push(text)}
        pick={(command) => picked.push(command)}
        answer={() => answering.push(id)}
        open={(at) => opened.push(at)}
      />
    ),
    box,
  );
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
    // Shown for what's answered there, not chosen: new tabs stay as they were.
    showTerminal('a');
    expect(viewOf('a')).toBe('terminal');
    expect(viewOf('new')).toBe('chat');
    expect(readView()).toBe('chat');
  });
});

describe('what a tool was asked', () => {
  it('is its command, file, pattern or address; else its input', () => {
    expect(asked({ command: 'ls -la' })).toBe('ls -la');
    expect(asked({ file_path: '/r/a.ts', limit: 3 })).toBe('/r/a.ts');
    expect(asked({ pattern: 'TODO' })).toBe('TODO');
    expect(asked({ questions: [{ question: 'Which?', options: [] }] })).toBe('Which?');
    expect(asked({ questions: [null] })).toBe('{"questions":[null]}');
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
    expect(bash?.querySelector('.playground-chat__tool-input')?.textContent).toBe('ls');
    expect(bash?.querySelector('.playground-chat__tool-result')?.textContent).toBe('a.ts');
    // Its transcript written, the session the same: a reply written after the turn's end.
    chat = [...chat, { kind: 'reply', id: 'r2', text: 'Done.' }];
    written.set('c', 1);
    await expect.poll(() => box.querySelectorAll('.cerebro-markdown-text').length).toBe(2);
  });

  it('opens a reply’s links: a page in the browser, a file at its line', async () => {
    const browsed: string[] = [];
    window.cerebro = {
      shell: { browse: (address: string) => browsed.push(address) },
    } as unknown as NonNullable<Window['cerebro']>;
    opened = [];
    chat = [
      {
        kind: 'reply',
        id: 'r',
        text: 'https://x.y/pull/1, [a.ts](src/a.ts:12) and [mail](mailto:a@b.c)',
      },
    ];
    session('l', '/r');
    const box = mount('l');
    const links = () =>
      box
        .querySelector('.cerebro-markdown-text')
        ?.shadowRoot?.querySelectorAll('.cerebro-doc__link') ?? [];
    await expect.poll(() => links().length).toBe(3);
    for (const link of links()) await userEvent.click(link);
    delete window.cerebro;
    expect(browsed).toEqual(['https://x.y/pull/1']);
    expect(opened).toEqual([{ path: '/r/src/a.ts', line: 11, column: 0 }]);
  });

  it('opens what a tool’s output names, once it’s unfolded', async () => {
    const browsed: string[] = [];
    window.cerebro = {
      shell: { browse: (address: string) => browsed.push(address) },
    } as unknown as NonNullable<Window['cerebro']>;
    opened = [];
    const result = '❯ b.ts:3:2\n❯ none.ts:1\nsee https://x.y/1. b.ts:3:2';
    chat = [
      { kind: 'tool', id: '1', name: 'Bash', input: undefined, result },
      { kind: 'tool', id: '2', name: 'Bash', input: undefined, result: 'none.ts' },
      { kind: 'tool', id: '3', name: 'Bash', input: undefined },
    ];
    session('u', '/r');
    const box = mount('u');
    await expect.poll(() => box.querySelectorAll('details').length).toBe(3);
    const links = () => [...box.querySelectorAll<HTMLElement>('.playground-chat__file')];
    expect(links()).toEqual([]);
    for (const summary of box.querySelectorAll('summary')) await userEvent.click(summary);
    await expect
      .poll(() => links().map((link) => [link.textContent, link.title]))
      .toEqual([
        ['b.ts:3:2', '/r/src/b.ts'],
        ['https://x.y/1', 'https://x.y/1'],
        ['b.ts:3:2', '/r/src/b.ts'],
      ]);
    const outputs = [...box.querySelectorAll('.playground-chat__tool-result')];
    expect(outputs.map((output) => output.textContent)).toEqual([result, 'none.ts']);
    for (const link of links().slice(0, 2)) await userEvent.click(link);
    delete window.cerebro;
    expect(opened).toEqual([{ path: '/r/src/b.ts', line: 2, column: 1 }]);
    expect(browsed).toEqual(['https://x.y/1']);
  });

  it('says that a tool gave no output, rather than showing an empty box', async () => {
    chat = [{ kind: 'tool', id: 'o', name: 'Bash', input: undefined, result: '\n' }];
    session('o', '/r');
    const box = mount('o');
    const parts = () => [...(box.querySelector('details')?.children ?? [])];
    await expect.poll(() => parts().at(-1)?.textContent).toBe('No output');
    expect(box.querySelector('.playground-chat__tool-result')).toBeNull();
  });

  it('shows what Claude asked with its choices', async () => {
    const questions = [
      {
        question: 'Which one?',
        header: 'One',
        multiSelect: false,
        options: [
          { label: 'A', description: 'The first' },
          { label: 'B', preview: 'b()' },
        ],
      },
      { question: 'Sure?', options: [] },
    ];
    chat = [{ kind: 'tool', id: 'q', name: 'AskUserQuestion', input: { questions } }];
    session('q', '/r');
    const box = mount('q');
    const shown = () => [...box.querySelectorAll('.playground-chat__question')];
    await expect
      .poll(() => shown().map((q) => q.firstChild?.textContent))
      .toEqual(['Which one?', 'Sure?']);
    const choices = [...box.querySelectorAll('.playground-chat__question li')];
    expect(choices.map((choice) => choice.textContent)).toEqual(['A: The first', 'Bb()']);
    expect(choices[1]?.querySelector('pre')?.textContent).toBe('b()');
    // Said once: not as JSON too.
    expect(box.querySelector('details')?.children).toHaveLength(2);
  });

  it('says that Claude works, and what it asks when it waits for you, answered in the terminal', async () => {
    chat = [];
    session('w', '/r');
    const box = mount('w');
    const state = () => box.querySelector('.playground-chat__state') as HTMLElement;
    await expect.poll(() => state().textContent).toBe('Working…');
    const was = agentSessions.get('w') as NonNullable<ReturnType<typeof agentSessions.get>>;
    agentSessions.set('w', {
      ...was,
      state: 'waiting',
      last: { tool: 'Bash', text: 'npm test' },
    });
    await expect
      .poll(() => state().querySelector('.playground-chat__asks')?.textContent)
      .toBe('Wants to run: npm test');
    await userEvent.click(state().querySelector('button') as Element);
    expect(answering).toEqual(['w']);
    agentSessions.set('w', { ...was, state: 'done' });
    await expect.poll(() => state().textContent).toBe('');
    // It takes no room.
    await expect.poll(() => state().offsetHeight).toBe(0);
  });

  it('sets apart what happened to it, and an answer that failed', async () => {
    chat = [
      { kind: 'note', id: 'n', text: 'Conversation compacted' },
      { kind: 'reply', id: 'r', text: 'Hello' },
      { kind: 'reply', id: 'e', text: 'Limit reached', error: true },
    ];
    session('e', '/r');
    const box = mount('e');
    const replies = () => [...box.querySelectorAll('.cerebro-markdown-text')];
    await expect.poll(() => replies().length).toBe(2);
    expect(box.querySelector('.playground-chat__note')?.textContent).toBe('Conversation compacted');
    expect(replies().map((r) => r.parentElement?.className === 'playground-chat__error')).toEqual([
      false,
      true,
    ]);
  });

  it('opens a file a reply names in code, at its line', async () => {
    opened = [];
    chat = [{ kind: 'reply', id: 'r', text: 'In `b.ts:12`, `const b` is gone; not in `c.ts`.' }];
    session('n', '/r');
    const box = mount('n');
    const links = () =>
      [
        ...(box
          .querySelector('.cerebro-markdown-text')
          ?.shadowRoot?.querySelectorAll<HTMLElement>('.cerebro-doc__link') ?? []),
      ].map((link) => [link.textContent, link.title]);
    await expect.poll(links).toEqual([['b.ts:12', '/r/src/b.ts']]);
    const root = box.querySelector('.cerebro-markdown-text')?.shadowRoot;
    await userEvent.click(root?.querySelector('.cerebro-doc__link') as HTMLElement);
    expect(opened).toEqual([{ path: '/r/src/b.ts', line: 11, column: 0 }]);
  });

  it('keeps what’s there as it grows: a tool call unfolded, text selected', async () => {
    const tool = (result?: string): ChatEntry => ({
      kind: 'tool',
      id: 't',
      name: 'Bash',
      input: { command: 'npm test' },
      ...(result === undefined ? {} : { result }),
    });
    const prompt: ChatEntry = { kind: 'prompt', id: 'p', text: 'Fix the bug', time: 1 };
    chat = [prompt, tool()];
    session('k', '/r');
    const box = mount('k');
    const details = () => box.querySelector('details') as HTMLDetailsElement;
    await expect.poll(details).not.toBeNull();
    details().open = true;
    const asked = box.querySelector('.playground-chat__prompt') as HTMLElement;
    getSelection()?.selectAllChildren(asked);
    // Its result arrives, then a reply.
    chat = [prompt, tool('passed')];
    written.set('k', 1);
    await expect
      .poll(() => box.querySelector('.playground-chat__tool-result')?.textContent)
      .toBe('passed');
    expect(details().open).toBe(true);
    const shown = details();
    chat = [...chat, { kind: 'reply', id: 'r', text: 'Done.' }];
    written.set('k', 2);
    await expect.poll(() => box.querySelector('.cerebro-markdown-text')).not.toBeNull();
    expect(details()).toBe(shown);
    expect(box.querySelector('.playground-chat__prompt')).toBe(asked);
    expect(String(getSelection())).toBe('Fix the bug');
    // Fewer (compacted, or another transcript): those left out go.
    chat = [prompt];
    written.set('k', 3);
    await expect.poll(() => box.querySelector('details')).toBeNull();
    expect(box.querySelector('.cerebro-markdown-text')).toBeNull();
    expect(box.querySelector('.playground-chat__prompt')).toBe(asked);
  });

  it('asks for what changed since, and draws it after what it has', async () => {
    const prompt = (id: string): ChatEntry => ({ kind: 'prompt', id, text: id, time: 1 });
    has.length = 0;
    chat = [prompt('a'), prompt('b')];
    session('d', '/r');
    const box = mount('d');
    const shown = () =>
      [...box.querySelectorAll('.playground-chat__prompt')].map((p) => p.textContent);
    await expect.poll(shown).toEqual(['a', 'b']);
    from = 1;
    chat = [prompt('a'), prompt('c'), prompt('d')];
    written.set('d', 1);
    await expect.poll(shown).toEqual(['a', 'c', 'd']);
    // Nothing new.
    from = 3;
    written.set('d', 2);
    await expect.poll(() => has.length).toBe(3);
    expect(shown()).toEqual(['a', 'c', 'd']);
    expect(has).toEqual([
      undefined,
      { of: 'x', revision: 1, first: 0 },
      { of: 'x', revision: 2, first: 0 },
    ]);
  });

  it('starts with its last entries, and has those before as it’s scrolled up', async () => {
    chat = Array.from({ length: 40 }, (_, i) => ({
      kind: 'prompt',
      id: `p${String(i)}`,
      text: `${String(i)}\nx`,
      time: i,
    }));
    first = 28;
    session('e', '/r');
    const box = mount('e');
    const list = () => box.querySelector('.playground-chat__list') as HTMLElement;
    const shown = () =>
      [...box.querySelectorAll('.playground-chat__prompt')].map((p) => p.getAttribute('data-id'));
    const ids = (from: number) => chat.slice(from).map((e) => e.id);
    await expect.poll(shown).toEqual(ids(28));
    await expect
      .poll(() => list().scrollTop + list().clientHeight)
      .toBeGreaterThan(list().scrollHeight - 4);
    const had = shown();
    // Scrolled up: more above, and what shows stays where it is.
    const kept = box.querySelector(`[data-id="${String(had[1])}"]`) as HTMLElement;
    list().scrollTop = 40;
    const top = kept.getBoundingClientRect().top;
    await expect.poll(() => shown().length).toBeGreaterThan(had.length);
    await expect.poll(() => list().scrollTop).toBeGreaterThan(list().clientHeight);
    expect(kept.getBoundingClientRect().top).toBeCloseTo(top, 0);
    expect(shown()).toEqual(ids(40 - shown().length));
    // A prompt before them, opened from the tool window; one that's in no entry is asked for once.
    showChat('e', 'p3');
    await expect.poll(() => shown()[0]).toBe('p1');
    const prompt = box.querySelector('[data-id="p3"]') as HTMLElement;
    expect(prompt.getBoundingClientRect().top - list().getBoundingClientRect().top).toBeCloseTo(
      16,
      0,
    );
    const asked = has.length;
    showChat('e', 'none');
    await expect.poll(() => has.length).toBe(asked + 1);
  });

  it('has more than its last entries at once when they don’t fill it', async () => {
    chat = Array.from({ length: 9 }, (_, i) => ({
      kind: 'prompt',
      id: `p${String(i)}`,
      text: 'x',
      time: i,
    }));
    first = 8;
    session('q', '/r');
    const box = mount('q');
    const prompts = () => box.querySelectorAll('.playground-chat__prompt').length;
    await expect.poll(prompts).toBeGreaterThan(1);
  });

  it('shows what a tool was asked as what it is: a command, an edit’s lines, a file’s text', async () => {
    opened = [];
    const tool = (id: string, name: string, input: unknown): ChatEntry => ({
      kind: 'tool',
      id,
      name,
      input,
    });
    chat = [
      tool('1', 'Bash', { command: 'cd a\nls "b"', description: 'List b', timeout: 5000 }),
      tool('2', 'Edit', {
        file_path: '/r/a.ts',
        old_string: 'one\ntwo',
        new_string: 'one\n2',
        replace_all: false,
      }),
      tool('3', 'Write', { file_path: '/elsewhere/b.ts', content: 'b\nc' }),
      tool('4', 'Read', { file_path: '/r/a.ts', offset: 12 }),
      tool('5', 'Ask', ['x']),
      tool('6', 'Stop', undefined),
      tool('7', 'Wait', {}),
    ];
    session('i', '/r');
    const box = mount('i');
    await expect.poll(() => box.querySelectorAll('details').length).toBe(7);
    const calls = [...box.querySelectorAll('details')];
    const parts = calls.map((call) =>
      [...call.children]
        .slice(1)
        .map((part) =>
          [...part.children].length > 0
            ? [...part.children].map((line) => line.textContent)
            : part.textContent,
        ),
    );
    expect(parts).toEqual([
      [['description: List b', 'timeout: 5000'], 'cd a\nls "b"'],
      [
        ['file_path: /r/a.ts', 'replace_all: false'],
        ['  one', '- two', '+ 2'],
      ],
      [['file_path: /elsewhere/b.ts'], 'b\nc'],
      [['file_path: /r/a.ts', 'offset: 12']],
      [JSON.stringify(['x'], null, 2)],
      [],
      [],
    ]);
    const lines = [...(calls[1] as Element).querySelectorAll('.playground-chat__line')];
    expect(lines.map((line) => line.className.replace(/^.*--/, ''))).toEqual([
      'kept',
      'deleted',
      'inserted',
    ]);
    // A file opens, if it's in an open project: where it was read from.
    expect(box.querySelectorAll('.playground-chat__file')).toHaveLength(2);
    for (const call of [calls[1], calls[3]]) {
      await userEvent.click(call?.querySelector('summary') as Element);
      await userEvent.click(call?.querySelector('.playground-chat__file') as Element);
    }
    expect(opened).toEqual([
      { path: '/r/a.ts', line: 0, column: 0 },
      { path: '/r/a.ts', line: 11, column: 0 },
    ]);
  });

  it('numbers an edit’s lines as the file’s when it’s known where it went, and opens it there', async () => {
    opened = [];
    const edit = (id: string, was: string, now: string, line?: number) => ({
      kind: 'tool' as const,
      id,
      name: 'Edit',
      input: { file_path: '/r/a.ts', old_string: was, new_string: now },
      ...(line === undefined ? {} : { line }),
    });
    chat = [
      edit('1', 'a\nb\nc\nd', 'a\nx\ny\nd', 41),
      edit('2', 'a', 'a\nb', 8),
      edit('3', 'a\nb', 'a'),
    ];
    session('nu', '/r');
    const box = mount('nu');
    await expect.poll(() => box.querySelectorAll('details').length).toBe(3);
    const numbered = [...box.querySelectorAll('details')].map((call) =>
      [...call.querySelectorAll<HTMLElement>('.playground-chat__line')].map(
        (line) => `${String(line.dataset['line'])}|${line.textContent}`,
      ),
    );
    expect(numbered).toEqual([
      ['40|  a', '41|- b', '42|- c', '41|+ x', '42|+ y', '43|  d'],
      ['7|  a', '8|+ b'],
      ['undefined|  a', 'undefined|- b'],
    ]);
    await userEvent.click(box.querySelector('summary') as Element);
    await userEvent.click(box.querySelector('.playground-chat__file') as Element);
    expect(opened).toEqual([{ path: '/r/a.ts', line: 40, column: 0 }]);
  });

  it('colours the code of an edit and a written file once it’s unfolded', async () => {
    const tool = (id: string, name: string, input: unknown) => ({
      kind: 'tool' as const,
      id,
      name,
      input,
    });
    chat = [
      tool('1', 'Edit', {
        file_path: '/r/a.ts',
        old_string: 'const a = 1;\nlet b;\nreturn;',
        new_string: 'const a = 1;\nvar c;\nvar d;\nreturn;',
      }),
      tool('2', 'Write', { file_path: '/r/b.ts', content: 'const b = 1;\n\nlet c;\n' }),
      tool('3', 'Write', { file_path: '/r/notes', content: 'const b' }),
      tool('4', 'Bash', { command: 'const b' }),
      tool('5', 'Stop', undefined),
      tool('6', 'NotebookEdit', { file_path: '/r/c.ts', cell: 1 }),
    ];
    session('co', '/r');
    const box = mount('co');
    await expect.poll(() => box.querySelectorAll('details').length).toBe(6);
    const calls = [...box.querySelectorAll('details')];
    const text = calls.map((call) => call.textContent);
    const coloured = (call: Element | undefined) =>
      [...(call as Element).querySelectorAll('pre span')].map((span) => span.textContent);
    expect(calls.flatMap(coloured)).toEqual([]);
    for (const call of calls) call.open = true;
    await expect.poll(() => coloured(calls[0])).toContain('const');
    // Each line as it was, its words now coloured, each side's by its own text.
    expect(coloured(calls[0]).filter((word) => /^[a-z]{3,}$/.test(word))).toEqual([
      'const',
      'let',
      'var',
      'var',
      'return',
    ]);
    await expect.poll(() => coloured(calls[1])).toContain('let');
    expect(calls.map((call) => call.textContent)).toEqual(text);
    expect(calls.slice(2).flatMap(coloured)).toEqual([]);
  });

  it('doesn’t go on asking for earlier entries when that fails', async () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    chat = ['a', 'b'].map((id) => ({ kind: 'prompt', id, text: id, time: 1 }));
    first = 1;
    failing = true;
    has.length = 0;
    session('w', '/r');
    const box = mount('w');
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalled();
    });
    // Again as it's scrolled, at most: it was, to its end.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(has.length).toBeLessThan(4);
    expect(box.querySelectorAll('.playground-chat__prompt')).toHaveLength(1);
    failed.mockRestore();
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
    const view = box.querySelector('.playground-chat__list') as HTMLElement;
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
    const unread = mount('s1').querySelector('.playground-chat__entries');
    expect(unread?.textContent).toBe('Loading…');
    await vi.waitFor(() => {
      expect(failed).toHaveBeenCalledWith('Reading the conversation failed', expect.anything());
    });
    expect(unread?.textContent).toBe('No conversation yet');
    failed.mockRestore();
    dispose?.();
    session('t1', '/t');
    const box = mount('t1');
    await expect
      .poll(() => box.querySelector('.playground-code__note')?.textContent)
      .toBe('No conversation yet');
  });
});

describe('a session’s model, effort and context', () => {
  it('are in words: the context’s tokens of its window’s, and the share rounded', () => {
    expect(contextUse(26507, 1000000)).toBe('26,507 of 1,000,000 tokens used (3%)');
    expect(contextUse(1000, 200000)).toBe('1,000 of 200,000 tokens used (1%)');
  });

  it('show below the field, as its last hook told them, the context as a ring once answered', async () => {
    chat = [];
    context = undefined;
    agentSessions.set('m1', {
      id: 'm1',
      name: 'm1',
      cwd: '/r',
      state: 'working',
      time: 1,
      project: '/r',
      model: 'claude-haiku-5-5',
      effort: 'medium',
      window: 1000000,
    });
    const box = mount('m1');
    const text = (selector: string) => box.querySelector(selector)?.textContent;
    const ring = () => box.querySelector('.playground-chat__context');
    await expect.poll(() => text('.playground-chat__model')).toBe('claude-haiku-5-5');
    expect(text('.playground-chat__effort')).toBe('medium');
    // Not answered yet: no context to show.
    expect(ring()).toBeNull();
    context = 250000;
    written.set('m1', 1);
    await expect
      .poll(() => ring()?.getAttribute('aria-label'))
      .toBe('Context: 250,000 of 1,000,000 tokens used (25%)');
    // Its words in its tooltip too.
    await userEvent.hover(ring() as Element);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent, { timeout: 2000 })
      .toBe('Context: 250,000 of 1,000,000 tokens used (25%)');
    await userEvent.unhover(ring() as Element);
    // A quarter of the ring.
    const used = box.querySelector('.playground-chat__context-used') as SVGCircleElement;
    const [filled, around] = (used.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
    expect((filled as number) / (around as number)).toBeCloseTo(0.25);
    // A session whose hooks haven't told them: none.
    agentSessions.set('m1', {
      id: 'm1',
      name: 'm1',
      cwd: '/r',
      state: 'working',
      time: 2,
      project: '/r',
    });
    await expect.poll(ring).toBeNull();
    expect(box.querySelector('.playground-chat__model')).toBeNull();
    expect(box.querySelector('.playground-chat__effort')).toBeNull();
    agentSessions.delete('m1');
    context = undefined;
  });
});

describe('a session’s model and effort', () => {
  it('open Claude Code’s own lists when clicked, asking first while it waits for you', async () => {
    const running = {
      id: 'k',
      name: 'k',
      cwd: '/r',
      state: 'working',
      time: 1,
      project: '/r',
      model: 'claude-haiku-5-5',
      effort: 'medium',
    } as const;
    agentSessions.set('k', running);
    chat = [];
    sent = [];
    picked = [];
    const box = mount('k');
    const button = (name: string) => box.querySelector(`.playground-chat__${name}`) as Element;
    await userEvent.hover(button('effort'));
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent, { timeout: 2000 })
      .toBe('Change the effort');
    await userEvent.click(button('model'));
    await userEvent.click(button('effort'));
    await expect.poll(() => picked).toEqual(['/model', '/effort']);
    agentSessions.set('k', { ...running, state: 'waiting' });
    await userEvent.click(button('model'));
    expect(await dialogText()).toContain(
      'If “k” is asking a question, /model won’t reach it: answer it first.',
    );
    await press('Cancel');
    expect(picked).toHaveLength(2);
    expect(sent).toEqual([]);
    agentSessions.delete('k');
  });
});

describe('a prompt shown from the tool window', () => {
  it('is scrolled to once read, and again when shown while the Chat shows', async () => {
    // At the top, below its scroll margin.
    chat = Array.from({ length: 30 }, (_, i) => ({
      kind: 'prompt',
      id: `p${String(i)}`,
      text: `Prompt ${String(i)}`,
      time: i,
    }));
    session('a', '/r');
    showChat('a', 'p5');
    expect(viewOf('a')).toBe('chat');
    const box = mount('a');
    const list = () => box.querySelector('.playground-chat__list') as HTMLElement;
    const top = (id: string) => {
      const prompt = box.querySelector(`[data-id="${id}"]`) as HTMLElement;
      return prompt.getBoundingClientRect().top - list().getBoundingClientRect().top;
    };
    await expect.poll(() => box.querySelector('[data-id="p5"]')).not.toBeNull();
    await expect.poll(() => Math.round(top('p5'))).toBe(16);
    // Not followed to the end as it grows.
    chat = [...chat, { kind: 'reply', id: 'r', text: 'More' }];
    session('a', '/r', 2);
    await expect.poll(() => box.querySelectorAll('.cerebro-markdown-text').length).toBe(1);
    expect(Math.round(top('p5'))).toBe(16);
    showChat('a', 'p20');
    await expect.poll(() => Math.round(top('p20'))).toBe(16);
    // A reply, as Session History finds one; and with no entry, just its Chat.
    showChat('a', 'r');
    await expect
      .poll(() => Math.round(list().scrollHeight - list().scrollTop - list().clientHeight))
      .toBe(0);
    // New ones' view stays as it was chosen.
    chooseView('a', 'terminal');
    showChat('a');
    expect(viewOf('a')).toBe('chat');
    expect(viewOf('new')).toBe('terminal');
  });
});

describe('the Chat’s prompt field', () => {
  it('sends with Enter or its button, breaks lines with Shift+Enter, and sends nothing empty', async () => {
    session('f', '/r');
    chat = [];
    sent = [];
    const box = mount('f');
    const field = box.querySelector('textarea') as HTMLTextAreaElement;
    const button = box.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
    expect(field.placeholder).toBe('Reply to Claude…');
    expect(button.disabled).toBe(true);
    await userEvent.click(field);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('  ');
    await userEvent.keyboard('{Enter}');
    expect(sent).toEqual([]);
    await userEvent.keyboard('one{Shift>}{Enter}{/Shift}two');
    expect(field.value).toBe('  one\ntwo');
    expect(button.disabled).toBe(false);
    await userEvent.keyboard('{Enter}');
    expect(sent).toEqual(['one\ntwo']);
    expect(field.value).toBe('');
    expect(button.disabled).toBe(true);
    await userEvent.keyboard('three');
    await userEvent.click(button);
    expect(sent).toEqual(['one\ntwo', 'three']);
    expect(field.value).toBe('');
    // Enter while a word is composed (an IME's) chooses it, sending nothing.
    await userEvent.keyboard('four');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    expect(sent).toHaveLength(2);
  });

  it('asks before sending to a session waiting for you, the prompt kept unless sent', async () => {
    const waiting = {
      id: 'w',
      name: 'w',
      cwd: '/r',
      state: 'waiting',
      time: 1,
      project: '/r',
    } as const;
    agentSessions.set('w', waiting);
    chat = [];
    sent = [];
    const field = mount('w').querySelector('textarea') as HTMLTextAreaElement;
    await userEvent.click(field);
    await userEvent.keyboard('go on{Enter}');
    expect(await dialogText()).toContain(
      'If “w” is asking a question, your prompt won’t reach it: answer it first.',
    );
    await press('Cancel');
    expect(sent).toEqual([]);
    expect(field.value).toBe('go on');
    await userEvent.click(field);
    await userEvent.keyboard('{Enter}');
    await press('Send Anyway');
    await expect.poll(() => sent).toEqual(['go on']);
    expect(field.value).toBe('');
  });
});
