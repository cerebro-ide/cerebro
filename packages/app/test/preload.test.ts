import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { SET_COLOURS, SET_TOOLBAR_HEIGHT } from '../src/colours.js';
import { FULL_SCREEN, FULL_SCREEN_CHANGED } from '../src/full-screen.js';
import { SET_SCALE } from '../src/display.js';
import {
  DIFF_DOCUMENT,
  DIFF_DOCUMENT_ASKED,
  DIFF_DOCUMENT_SHOWN,
  DIFF_DOCUMENT_TEXT,
  DIFF_ANNOTATION,
  DIFF_ANNOTATION_ASKED,
  DIFF_JUMP,
  DIFF_JUMPED,
  DIFF_MOVE,
  DIFF_OPEN,
  DIFF_TAB,
  DIFF_TABBED,
} from '../src/diff-windows.js';
import { HOST_NOTIFICATION, HOST_REQUEST } from '../src/host.js';
import type { Answer } from '../src/ipc.js';
import {
  PROJECT_CLOSE,
  PROJECT_CURRENT,
  PROJECT_FORGET,
  PROJECT_OPEN,
  PROJECT_PICK,
  PROJECT_RECENT,
  SESSIONS_SHOW,
  SESSIONS_TELL,
} from '../src/main.js';
import { EDIT, MENU_COMMAND, SET_MENU } from '../src/menu.js';
import { PROJECT_ADDED, PROJECT_SHOW, SESSIONS_OTHERS, SESSIONS_SHOWN } from '../src/projects.js';
import { SESSIONS_NOTIFY } from '../src/system-notifications.js';
import { PASSWORD_GET, PASSWORD_SET } from '../src/passwords.js';
import { PLUGINS_INSTALL, PLUGINS_LIST, PLUGINS_READ, PLUGINS_UNINSTALL } from '../src/plugins.js';
import { SCROLLBARS_JUMP } from '../src/scrollbars.js';
import { BROWSE, REVEAL, TRASH } from '../src/shell.js';

// The preload, which a sandboxed window runs as CommonJS, can't import the modules whose channels
// it uses: what it sends and listens on is checked against theirs here.

vi.mock('electron', () => ({}));

type Listener = (event: unknown, ...args: unknown[]) => void;
const sent: unknown[][] = [];
/** What the main process answers an `invoke`. */
let answer: Answer = { result: undefined };
const listeners = new Map<string, Listener>();
const ipcRenderer = {
  send: (...args: unknown[]) => void sent.push(['send', ...args]),
  invoke: (...args: unknown[]) => {
    sent.push(['invoke', ...args]);
    return Promise.resolve(answer);
  },
  on: (channel: string, listener: Listener) => void listeners.set(channel, listener),
  off: (channel: string) => void listeners.delete(channel),
};
const exposed: Record<string, unknown> = {};
const contextBridge = {
  exposeInMainWorld: (key: string, api: unknown) => {
    exposed[key] = api;
  },
};
const source = readFileSync(new URL('../src/preload.cts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
// The preload, as the window runs it: with electron's modules, and the process's platform.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const run = new Function('require', 'process', 'exports', outputText) as (
  require: () => unknown,
  process: { platform: string },
  exports: object,
) => void;
const webFrame = {
  isWordMisspelled: (word: string) => word === 'helo',
  getWordSuggestions: (word: string) => [`${word}!`],
};
run(() => ({ ipcRenderer, contextBridge, webFrame }), { platform: 'linux' }, {});

type Api = Record<string, Record<string, (...args: unknown[]) => unknown>>;
const api = exposed['cerebro'] as Api & { app: boolean; platform: string };
/** The message a bridge function sends. */
const call = (part: string, fn: string, ...args: unknown[]) => {
  sent.length = 0;
  void (api[part]?.[fn] as (...a: unknown[]) => unknown)(...args);
  return sent[0];
};

describe('the preload', () => {
  it('tells the page it runs in the app, and on which platform', () => {
    expect(api.app).toBe(true);
    expect(api.platform).toBe('linux');
  });

  it('asks the page’s spell checker', () => {
    const { misspelled, suggestions } = api['spelling'] as Api[string];
    expect(misspelled?.(['hello', 'helo'])).toEqual(['helo']);
    expect(suggestions?.('helo')).toEqual(['helo!']);
  });

  it('sends on the channels the main process listens on', () => {
    expect(call('display', 'setScale', '1.5')).toEqual(['send', SET_SCALE, '1.5']);
    expect(call('shell', 'reveal', '/r/a')).toEqual(['send', REVEAL, '/r/a']);
    expect(call('shell', 'trash', '/r/a')).toEqual(['invoke', TRASH, '/r/a']);
    expect(call('scrollbars', 'jumpToSpot')).toEqual(['invoke', SCROLLBARS_JUMP]);
    expect(call('shell', 'browse', 'https://a.b')).toEqual(['send', BROWSE, 'https://a.b']);
    expect(call('window', 'setColours', 'f', 't', 'b')).toEqual([
      'send',
      SET_COLOURS,
      'f',
      't',
      'b',
    ]);
    expect(call('window', 'setToolbarHeight', 35)).toEqual(['send', SET_TOOLBAR_HEIGHT, 35]);
    expect(call('window', 'fullScreen', true)).toEqual(['invoke', FULL_SCREEN, true]);
    expect(call('menu', 'set', [])).toEqual(['send', SET_MENU, []]);
    expect(call('menu', 'edit', 'undo')).toEqual(['send', EDIT, 'undo']);
    expect(call('project', 'current')).toEqual(['invoke', PROJECT_CURRENT]);
    expect(call('project', 'recent')).toEqual(['invoke', PROJECT_RECENT]);
    expect(call('project', 'pick')).toEqual(['invoke', PROJECT_PICK, undefined]);
    expect(call('project', 'pick', true)).toEqual(['invoke', PROJECT_PICK, true]);
    expect(call('project', 'open', '/r', 'this', '/q')).toEqual([
      'invoke',
      PROJECT_OPEN,
      '/r',
      'this',
      '/q',
    ]);
    expect(call('project', 'close', '/r')).toEqual(['invoke', PROJECT_CLOSE, '/r']);
    expect(call('project', 'forget', '/r')).toEqual(['invoke', PROJECT_FORGET, '/r']);
    expect(call('sessions', 'tell', [])).toEqual(['invoke', SESSIONS_TELL, []]);
    expect(call('sessions', 'show', '/r', 's', {})).toEqual([
      'invoke',
      SESSIONS_SHOW,
      '/r',
      's',
      {},
    ]);
    expect(call('sessions', 'notify', '/r', 's', 'Fix it', 'Fixed.')).toEqual([
      'invoke',
      SESSIONS_NOTIFY,
      '/r',
      's',
      'Fix it',
      'Fixed.',
    ]);
    expect(call('diff', 'open', { path: 'a' })).toEqual(['invoke', DIFF_OPEN, { path: 'a' }]);
    expect(call('diff', 'jump', { line: 1 })).toEqual(['invoke', DIFF_JUMP, { line: 1 }]);
    expect(call('diff', 'annotation', { env: '/r' }, true)).toEqual([
      'invoke',
      DIFF_ANNOTATION,
      { env: '/r' },
      true,
    ]);
    expect(call('diff', 'toTab', { path: 'a' })).toEqual([
      'invoke',
      DIFF_TAB,
      { path: 'a' },
      false,
    ]);
    expect(call('diff', 'toTab', { path: 'a' }, true)).toEqual([
      'invoke',
      DIFF_TAB,
      { path: 'a' },
      true,
    ]);
    expect(call('diff', 'document', '/a', null)).toEqual(['invoke', DIFF_DOCUMENT, '/a', null]);
    expect(call('diff', 'documentText', '/a', 't')).toEqual([
      'invoke',
      DIFF_DOCUMENT_TEXT,
      '/a',
      't',
    ]);
    expect(call('passwords', 'get', 'k')).toEqual(['invoke', PASSWORD_GET, 'k']);
    expect(call('passwords', 'set', 'k', 'p')).toEqual(['invoke', PASSWORD_SET, 'k', 'p']);
    expect(call('plugins', 'list')).toEqual(['invoke', PLUGINS_LIST]);
    expect(call('plugins', 'read', '/p')).toEqual(['invoke', PLUGINS_READ, '/p']);
    expect(call('plugins', 'install', '/p')).toEqual(['invoke', PLUGINS_INSTALL, '/p']);
    expect(call('plugins', 'uninstall', 'a.b')).toEqual(['invoke', PLUGINS_UNINSTALL, 'a.b']);
    expect(call('host', 'request', '/r', 'fs.read', { path: 'a' })).toEqual([
      'invoke',
      HOST_REQUEST,
      '/r',
      'fs.read',
      { path: 'a' },
    ]);
  });

  it('gives the page a request’s result, or its error with only its message', async () => {
    answer = { result: { version: 1 } };
    expect(await api.host?.request?.('/r', 'host.ping')).toEqual({ version: 1 });
    answer = { error: 'fatal: no such remote' };
    const failed = api.project?.open?.('/r', 'new') as Promise<unknown>;
    await expect(failed).rejects.toThrow(new Error('fatal: no such remote'));
    answer = { result: undefined };
  });

  it('listens on the channels the main process sends on, until stopped', () => {
    const heard: unknown[][] = [];
    const stops = [
      api['project']?.['onAdded']?.((p: unknown) => void heard.push(['added', p])),
      api['project']?.['onShow']?.((p: unknown) => void heard.push(['show', p])),
      api['sessions']?.['onOthers']?.((s: unknown) => void heard.push(['others', s])),
      api['sessions']?.['onShow']?.((id: unknown) => void heard.push(['session', id])),
      api['menu']?.['onCommand']?.((c: unknown) => void heard.push(['command', c])),
      api['window']?.['onFullScreen']?.((on: unknown) => void heard.push(['full', on])),
      api['diff']?.['onJump']?.((at: unknown) => void heard.push(['jump', at])),
      api['diff']?.['onAnnotation']?.((d: unknown) => void heard.push(['annotation', d])),
      api['diff']?.['onTab']?.((spec: unknown) => void heard.push(['tab', spec])),
      api['diff']?.['onMove']?.(() => void heard.push(['move'])),
      api['diff']?.['onDocument']?.((...d: unknown[]) => void heard.push(['document', ...d])),
      api['diff']?.['onDocumentAsked']?.((...d: unknown[]) => void heard.push(['asked', ...d])),
      api['host']?.['onNotification']?.(
        (...n: unknown[]) => void heard.push(['notification', ...n]),
      ),
    ] as (() => void)[];
    const emit = (channel: string, ...args: unknown[]) => listeners.get(channel)?.({}, ...args);
    emit(PROJECT_ADDED, { path: '/r' });
    emit(PROJECT_SHOW, '/r');
    emit(SESSIONS_OTHERS, ['s']);
    emit(SESSIONS_SHOWN, 's');
    emit(MENU_COMMAND, 'file.open');
    emit(FULL_SCREEN_CHANGED, true);
    emit(DIFF_JUMPED, { line: 1 });
    emit(DIFF_ANNOTATION_ASKED, { env: '/r' });
    emit(DIFF_TABBED, { path: 'a' });
    emit(DIFF_MOVE);
    emit(DIFF_DOCUMENT_SHOWN, '/a', 't');
    emit(DIFF_DOCUMENT_ASKED, '/a', null);
    // What isn't a command, or a notification from a project's host, is dropped.
    emit(MENU_COMMAND, 1);
    emit(HOST_NOTIFICATION, '/r', 'index.progress', { done: 1 });
    emit(HOST_NOTIFICATION, 1, 'index.progress');
    expect(heard).toEqual([
      ['added', { path: '/r' }],
      ['show', '/r'],
      ['others', ['s']],
      ['session', 's'],
      ['command', 'file.open'],
      ['full', true],
      ['jump', { line: 1 }],
      ['annotation', { env: '/r' }],
      ['tab', { path: 'a' }],
      ['move'],
      ['document', '/a', 't'],
      ['asked', '/a', null],
      ['notification', '/r', 'index.progress', { done: 1 }],
    ]);
    for (const stop of stops) stop();
    expect(listeners.size).toBe(0);
  });
});
