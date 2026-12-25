import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer } from '../src/ipc.js';
import { DOCK_ICON } from '../src/window.js';

type Listener = (...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const appListeners = new Map<string, Listener>();
  const handlers = new Map<string, Listener>();
  const windows: FakeWindow[] = [];
  let ids = 0;
  class FakeWindow {
    static getAllWindows = () => windows;
    static getFocusedWindow = vi.fn((): FakeWindow | null => null);
    static fromWebContents = (contents: { id: number }) =>
      windows.find((w) => w.webContents.id === contents.id) ?? null;
    options: unknown;
    shown = false;
    loaded: string | undefined;
    minimized = false;
    onceListeners = new Map<string, Listener>();
    listeners = new Map<string, Listener>();
    openHandler: Listener | undefined;
    contentListeners = new Map<string, Listener>();
    focus = vi.fn();
    restore = vi.fn();
    maximize = vi.fn();
    setFullScreen = vi.fn();
    close = vi.fn();
    webContents = {
      id: ++ids,
      setZoomFactor: vi.fn(),
      send: vi.fn(),
      executeJavaScript: vi.fn((): Promise<unknown> => Promise.resolve()),
      setWindowOpenHandler: (handler: Listener) => {
        this.openHandler = handler;
      },
      on: (event: string, listener: Listener) => {
        this.contentListeners.set(event, listener);
      },
      // The page's watchdog (log.ts), started on events these pages never send.
      once: vi.fn(),
    };
    constructor(options: unknown) {
      this.options = options;
      windows.push(this);
    }
    once(event: string, listener: Listener) {
      this.onceListeners.set(event, listener);
    }
    on(event: string, listener: Listener) {
      this.listeners.set(event, listener);
    }
    isMinimized() {
      return this.minimized;
    }
    show() {
      this.shown = true;
    }
    loadURL(url: string) {
      this.loaded = url;
      return Promise.resolve();
    }
    loadFile(path: string, options?: { hash?: string }) {
      this.loaded = options?.hash === undefined ? path : `${path}#${options.hash}`;
      return FakeWindow.failLoad ? Promise.reject(new Error('gone')) : Promise.resolve();
    }
    static failLoad = false;
  }
  const app = {
    on: (event: string, listener: Listener) => {
      appListeners.set(event, listener);
    },
    quit: vi.fn(),
    setPath: vi.fn(),
    getPath: vi.fn(() => '/nowhere'),
    name: 'Cerebro IDE',
    isPackaged: true,
    requestSingleInstanceLock: vi.fn(() => true),
    whenReady: () => Promise.resolve(),
    commandLine: { appendSwitch: vi.fn() },
  };
  const ipcMain = {
    handle: (channel: string, handler: Listener) => {
      handlers.set(channel, handler);
    },
  };
  const dialog = { showOpenDialog: vi.fn() };
  return { app, appListeners, handlers, ipcMain, dialog, windows, BrowserWindow: FakeWindow };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.BrowserWindow,
  ipcMain: electron.ipcMain,
  dialog: electron.dialog,
  screen: { getPrimaryDisplay: () => ({ scaleFactor: 2 }), getAllDisplays: () => ['screens'] },
  session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn() } } },
}));

const system = vi.hoisted(() => ({ installSystemNotifications: vi.fn() }));
vi.mock('../src/system-notifications.js', () => system);

const bounds = vi.hoisted(() => ({
  get: vi.fn((): unknown => undefined),
  keep: vi.fn(),
  made: [] as unknown[][],
}));
vi.mock('../src/bounds.js', async (actual) => ({
  ...(await actual<typeof import('../src/bounds.js')>()),
  WindowStates: class {
    constructor(...args: unknown[]) {
      bounds.made.push(args);
    }
    get = bounds.get;
    keep = bounds.keep;
  },
}));

const display = vi.hoisted(() => ({
  installDisplayScale: vi.fn((): number | undefined => undefined),
  zoomFor: vi.fn((): number | undefined => undefined),
}));
vi.mock('../src/display.js', () => display);

const host = vi.hoisted(() => {
  const hosts = { attach: vi.fn(), detach: vi.fn() };
  return { hosts, installHosts: vi.fn(() => hosts) };
});
vi.mock('../src/host.js', () => host);

const dumps = vi.hoisted(() => ({ keepDumps: vi.fn() }));
vi.mock('../src/dumps.js', async (actual) => ({
  ...(await actual<typeof import('../src/dumps.js')>()),
  ...dumps,
}));

const data = vi.hoisted(() => ({ moveEarlierData: vi.fn(), useDevData: vi.fn() }));
vi.mock('../src/data.js', () => data);

const menu = vi.hoisted(() => ({ installMenu: vi.fn() }));
vi.mock('../src/menu.js', () => menu);
vi.mock('../src/colours.js', () => ({ installWindowColours: vi.fn() }));
vi.mock('../src/shell.js', () => ({ installShell: vi.fn() }));
vi.mock('../src/scrollbars.js', () => ({ installScrollbars: vi.fn() }));
vi.mock('../src/spelling.js', () => ({ installSpelling: vi.fn() }));
const passwords = vi.hoisted(() => ({
  installPasswords: vi.fn(),
  PasswordStore: vi.fn(function (this: { file: string }, file: string) {
    this.file = file;
  }),
}));
vi.mock('../src/passwords.js', () => passwords);
vi.mock('../src/fullscreen.js', () => ({ installFullScreen: vi.fn() }));
vi.mock('../src/full-screen.js', () => ({ installFullScreenMode: vi.fn() }));

const {
  createWindow,
  diffWindow,
  DIFF_SIZE,
  installProjects,
  projectWindow,
  saveFiles,
  start,
  PROJECT_CLOSE,
  PROJECT_CURRENT,
  PROJECT_FORGET,
  PROJECT_OPEN,
  PROJECT_PICK,
  PROJECT_RECENT,
  SESSIONS_SHOW,
  SESSIONS_TELL,
} = await import('../src/main.js');
const { ProjectStore, SESSIONS_OTHERS, SESSIONS_SHOWN } = await import('../src/projects.js');

type FakeWindow = (typeof electron.windows)[number];

/** Whether navigating to `url` is let through. */
function navigates(window: FakeWindow, url: string) {
  const event = { preventDefault: vi.fn() };
  (window.contentListeners.get('will-navigate') as Listener)(event, url);
  return event.preventDefault.mock.calls.length === 0;
}

const folder = () => mkdtempSync(join(tmpdir(), 'cerebro-main-'));

/** Calls an IPC handler as `window`'s page would: its result, or its error thrown again. */
const ask = async (channel: string, window: FakeWindow | undefined, ...args: unknown[]) => {
  const answer = (await (electron.handlers.get(channel) as Listener)(
    { sender: { id: window?.webContents.id ?? -1 } },
    ...args,
  )) as Answer;
  if ('error' in answer) throw new Error(answer.error);
  return answer.result;
};

beforeEach(() => {
  electron.windows.length = 0;
  electron.appListeners.clear();
  electron.handlers.clear();
  electron.app.quit.mockClear();
  electron.BrowserWindow.failLoad = false;
});

describe('diffWindow', () => {
  it('loads the page with the diff named in its hash, at its own size; on the dev server too', async () => {
    vi.stubEnv('CEREBRO_DEV_URL', '');
    const spec = { project: '/repo', env: '/repo', path: 'a.ts' };
    const window = diffWindow(spec);
    const fake = electron.windows[0] as FakeWindow;
    expect(window.id).toBe(fake.webContents.id);
    expect(fake.options).toEqual(expect.objectContaining(DIFF_SIZE));
    await vi.waitFor(() => {
      expect(fake.loaded).toMatch(/index\.html#diff=%7B%22project%22/);
    });
    vi.stubEnv('CEREBRO_DEV_URL', 'http://localhost:5173/');
    diffWindow(spec);
    vi.unstubAllEnvs();
    await vi.waitFor(() => {
      expect(electron.windows[1]?.loaded).toMatch(/^http:\/\/localhost:5173\/#diff=/);
    });
  });

  it('opens as its project’s diff window was left, and is kept so', () => {
    bounds.get.mockReturnValueOnce({
      x: 5,
      y: 6,
      width: 700,
      height: 500,
      maximized: true,
      fullScreen: false,
    });
    diffWindow({ project: '/repo', env: '/repo', path: 'a.ts' });
    const fake = electron.windows[0] as FakeWindow;
    expect(bounds.get).toHaveBeenCalledWith('diff:/repo');
    expect(fake.options).toEqual(expect.objectContaining({ x: 5, y: 6, width: 700, height: 500 }));
    expect(bounds.keep).toHaveBeenCalledWith('diff:/repo', fake);
    // Maximized as it shows, which shows it.
    (fake.onceListeners.get('ready-to-show') as Listener)();
    expect(fake.maximize).toHaveBeenCalled();
    expect(fake.shown).toBe(false);
    // Kept in the app's data folder, for the screens there are.
    const [file, displays] = bounds.made[0] as [string, () => unknown];
    expect(file).toBe(join('/nowhere', 'windows.json'));
    expect(displays()).toEqual(['screens']);
  });

  it('says when its page can’t load', async () => {
    vi.stubEnv('CEREBRO_DEV_URL', '');
    electron.BrowserWindow.failLoad = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    diffWindow({ project: '/repo', env: '/repo', path: 'a.ts' });
    vi.unstubAllEnvs();
    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith('The diff window could not load', expect.any(Error));
    });
  });
});

describe('createWindow', () => {
  it('loads the dev server, staying on its origin', async () => {
    await createWindow(false, 'http://localhost:5173/').loaded;
    const window = electron.windows[0] as FakeWindow;
    expect(window.loaded).toBe('http://localhost:5173/');
    expect(window.options).toEqual(
      expect.objectContaining({
        width: 1440,
        webPreferences: expect.objectContaining({
          preload: expect.stringMatching(/preload\.cjs$/) as unknown,
        }) as unknown,
      }),
    );
    expect(navigates(window, 'http://localhost:5173/other')).toBe(true);
    expect(navigates(window, 'https://example.com/')).toBe(false);
    expect((window.openHandler as Listener)()).toEqual({ action: 'deny' });
    expect(window.shown).toBe(false);
    (window.onceListeners.get('ready-to-show') as Listener)();
    expect(window.shown).toBe(true);
  });

  it('loads the built page without one, staying on files; the Welcome window is smaller', async () => {
    vi.stubEnv('CEREBRO_DEV_URL', '');
    await createWindow(true).loaded;
    vi.unstubAllEnvs();
    const window = electron.windows[0] as FakeWindow;
    expect(window.loaded).toMatch(/playground[/\\]dist[/\\]index\.html$/);
    expect(window.options).toEqual(expect.objectContaining({ width: 800, height: 650 }));
    expect(navigates(window, 'file:///elsewhere/index.html')).toBe(true);
    expect(navigates(window, 'https://example.com/')).toBe(false);
  });

  it('starts a project window at the size the tests ask for, not the Welcome window', () => {
    vi.stubEnv('CEREBRO_WINDOW_SIZE', '1024x768');
    createWindow(false, 'http://localhost/');
    createWindow(true, 'http://localhost/');
    vi.unstubAllEnvs();
    const [project, welcome] = electron.windows as [FakeWindow, FakeWindow];
    expect(project.options).toEqual(expect.objectContaining({ width: 1024, height: 768 }));
    expect(welcome.options).toEqual(expect.objectContaining({ width: 800, height: 650 }));
  });
});

describe('saveFiles', () => {
  const contents = (result: Promise<unknown>) =>
    ({ executeJavaScript: () => result }) as unknown as Parameters<typeof saveFiles>[0];

  it('waits for the page to save, and carries on when it fails or takes too long', async () => {
    await expect(saveFiles(contents(Promise.resolve(3)))).resolves.toBeUndefined();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await saveFiles(contents(Promise.reject(new Error('no'))));
    expect(error).toHaveBeenCalledWith('The page could not save its files', expect.any(Error));
    await saveFiles(contents(new Promise(() => undefined)), 1);
    expect(error).toHaveBeenCalledWith('The page took too long to save its files');
    error.mockRestore();
  });
});

describe('projectWindow', () => {
  it('opens as its project’s window was left, and is kept so; the Welcome window isn’t', () => {
    bounds.get.mockClear();
    bounds.keep.mockClear();
    projectWindow(false, '/repo');
    expect(bounds.get).toHaveBeenCalledWith('project:/repo');
    expect(bounds.keep).toHaveBeenCalledWith('project:/repo', electron.windows[0]);
    projectWindow(true);
    expect(bounds.keep).toHaveBeenCalledOnce();
  });

  it('acts on its window until it closes, then does nothing', () => {
    vi.stubEnv('CEREBRO_DEV_URL', '');
    const window = projectWindow(false);
    vi.unstubAllEnvs();
    const fake = electron.windows[0] as FakeWindow;
    expect(window.id).toBe(fake.webContents.id);
    const closed = vi.fn();
    window.onClosed(closed);
    window.send('channel', 1);
    expect(fake.webContents.send).toHaveBeenCalledWith('channel', 1);
    window.focus();
    expect(fake.restore).not.toHaveBeenCalled();
    fake.minimized = true;
    window.focus();
    expect(fake.restore).toHaveBeenCalled();
    expect(fake.focus).toHaveBeenCalledTimes(2);
    window.close();
    expect(fake.close).toHaveBeenCalledOnce();
    (fake.listeners.get('closed') as Listener)();
    expect(closed).toHaveBeenCalled();
    window.send('channel', 2);
    window.focus();
    window.close();
    expect(fake.webContents.send).toHaveBeenCalledOnce();
    expect(fake.focus).toHaveBeenCalledTimes(2);
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it('has its page save its files before it closes, then quits again if the app was quitting', async () => {
    vi.stubEnv('CEREBRO_DEV_URL', '');
    installProjects(host.hosts as never, new ProjectStore(join(folder(), 'projects.json')));
    projectWindow(false);
    vi.unstubAllEnvs();
    const fake = electron.windows[0] as FakeWindow;
    const close = fake.listeners.get('close') as Listener;
    const event = { preventDefault: vi.fn() };
    close(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(fake.webContents.executeJavaScript).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(fake.close).toHaveBeenCalledOnce();
    });
    // Saved: the close goes ahead.
    const again = { preventDefault: vi.fn() };
    close(again);
    expect(again.preventDefault).not.toHaveBeenCalled();
    // While quitting, the app quits again once the page has saved.
    (electron.appListeners.get('before-quit') as Listener)();
    projectWindow(false);
    const other = electron.windows[1] as FakeWindow;
    (other.listeners.get('close') as Listener)({ preventDefault: vi.fn() });
    await vi.waitFor(() => {
      expect(electron.app.quit).toHaveBeenCalled();
    });
    expect(other.close).not.toHaveBeenCalled();
  });

  it('says when its page can’t load, and logs it in the app’s data folder', async () => {
    const data = folder();
    electron.app.getPath.mockReturnValueOnce(data);
    vi.stubEnv('CEREBRO_DEV_URL', '');
    electron.BrowserWindow.failLoad = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    projectWindow(true);
    vi.unstubAllEnvs();
    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith('The window could not load', expect.any(Error));
    });
    expect(readFileSync(join(data, 'pages.log'), 'utf8')).toMatch(/could not load: Error: gone\n$/);
    error.mockRestore();
  });

  it('logs what goes wrong in its page', () => {
    const data = folder();
    electron.app.getPath.mockReturnValueOnce(data);
    projectWindow(false);
    const fake = electron.windows[0] as FakeWindow;
    (fake.contentListeners.get('render-process-gone') as Listener)(
      {},
      { reason: 'crashed', exitCode: 1 },
    );
    expect(readFileSync(join(data, 'pages.log'), 'utf8')).toMatch(/page gone: crashed/);
  });
});

describe('installProjects', () => {
  it('passes the pages’ sessions at work on, and shows one asked for', async () => {
    const [a, b] = [folder(), folder()];
    const store = new ProjectStore(join(folder(), 'projects.json'));
    store.setOpen([[a], [b]]);
    const from = electron.windows.length;
    installProjects(host.hosts as never, store).start();
    const [first, second] = electron.windows.slice(from) as [FakeWindow, FakeWindow];
    await ask(SESSIONS_TELL, first, [{ id: 's' }]);
    expect(second.webContents.send).toHaveBeenLastCalledWith(SESSIONS_OTHERS, [{ id: 's' }]);
    await expect(ask(SESSIONS_TELL, first, 's')).rejects.toThrow('sessions must be a list');
    await ask(SESSIONS_SHOW, second, a, 's', {});
    expect(first.webContents.send).toHaveBeenLastCalledWith(SESSIONS_SHOWN, 's', a, {});
    await expect(ask(SESSIONS_SHOW, second, a)).rejects.toThrow('id must be');
    // As a click on the system's notification of one does.
    const [show] = system.installSystemNotifications.mock.lastCall as [
      (project: string, id: string) => void,
    ];
    show(b, 't');
    expect(second.webContents.send).toHaveBeenLastCalledWith(SESSIONS_SHOWN, 't', b, undefined);
  });

  it('tells a page its projects, lists the recent ones, and forgets one', async () => {
    const a = folder();
    const store = new ProjectStore(join(folder(), 'projects.json'));
    store.opened('/gone');
    const windows = installProjects(host.hosts as never, store);
    windows.start(a);
    const window = electron.windows[0] as FakeWindow;
    expect(await ask(PROJECT_CURRENT, window)).toEqual([
      { path: a, name: expect.any(String) as unknown },
    ]);
    expect(await ask(PROJECT_CURRENT, undefined)).toEqual([]);
    expect(await ask(PROJECT_RECENT, window)).toEqual([
      expect.objectContaining({ path: a, exists: true }),
      expect.objectContaining({ path: '/gone', exists: false }),
    ]);
    await ask(PROJECT_FORGET, window, '/gone');
    expect(store.recent.map((r) => r.path)).toEqual([a]);
    await expect(ask(PROJECT_FORGET, window, 5)).rejects.toThrow('path must be a path');
  });

  it('asks for a folder with the system’s dialog, over the window asking when there is one', async () => {
    installProjects(host.hosts as never, new ProjectStore(join(folder(), 'projects.json')));
    createWindow(false, 'http://localhost/');
    const window = electron.windows[0] as FakeWindow;
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/x'] });
    expect(await ask(PROJECT_PICK, window)).toBe('/x');
    expect(electron.dialog.showOpenDialog).toHaveBeenLastCalledWith(window, {
      title: 'Open',
      properties: ['openDirectory', 'createDirectory'],
    });
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await ask(PROJECT_PICK, undefined)).toBeNull();
    expect(electron.dialog.showOpenDialog.mock.lastCall).toHaveLength(1);
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/x/a'] });
    expect(await ask(PROJECT_PICK, window, true)).toBe('/x/a');
    expect(electron.dialog.showOpenDialog).toHaveBeenLastCalledWith(window, {
      title: 'Open File',
      properties: ['openFile'],
    });
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] });
    expect(await ask(PROJECT_PICK, window)).toBeNull();
  });

  it('opens a project where asked, closes one, and keeps them open when the app quits', async () => {
    const a = folder();
    const b = folder();
    const store = new ProjectStore(join(folder(), 'projects.json'));
    installProjects(host.hosts as never, store);
    await expect(ask(PROJECT_OPEN, undefined, a, 'elsewhere')).rejects.toThrow('where must be');
    await expect(ask(PROJECT_OPEN, undefined, '', 'new')).rejects.toThrow('path must be a path');
    await ask(PROJECT_OPEN, undefined, a, 'new');
    await ask(PROJECT_OPEN, undefined, b, 'new');
    expect(store.open).toEqual([[a], [b]]);
    expect(host.hosts.attach).toHaveBeenCalledTimes(2);
    // In the place of the window's project.
    const c = folder();
    await expect(ask(PROJECT_OPEN, electron.windows[0], c, 'this', 5)).rejects.toThrow(
      'replacing must be a path',
    );
    await ask(PROJECT_OPEN, electron.windows[0], c, 'this', a);
    expect(store.open).toEqual([[c], [b]]);
    await expect(ask(PROJECT_CLOSE, electron.windows[0])).rejects.toThrow('path must be a path');
    await ask(PROJECT_CLOSE, electron.windows[0], c);
    expect(store.open).toEqual([[b]]);
    (electron.appListeners.get('before-quit') as Listener)();
    (electron.windows[1]?.listeners.get('closed') as Listener)();
    expect(store.open).toEqual([[b]]);
  });
});

describe('start', () => {
  it('shows the Welcome window with no project, and again on activation without windows', async () => {
    vi.stubEnv('CEREBRO_REPO', undefined);
    electron.app.getPath.mockReturnValueOnce(folder());
    start();
    vi.unstubAllEnvs();
    await vi.waitFor(() => {
      expect(electron.windows).toHaveLength(1);
    });
    expect(electron.windows[0]?.options).toEqual(expect.objectContaining({ width: 800 }));
    (electron.appListeners.get('activate') as Listener)();
    expect(electron.windows).toHaveLength(1);
    electron.windows.length = 0;
    (electron.appListeners.get('activate') as Listener)();
    expect(electron.windows).toHaveLength(1);
  });

  it('keeps the crash dumps where CEREBRO_DUMPS says, if it does', () => {
    vi.stubEnv('CEREBRO_REPO', undefined);
    vi.stubEnv('CEREBRO_DUMPS', undefined);
    electron.app.getPath.mockReturnValue(folder());
    start();
    expect(dumps.keepDumps).not.toHaveBeenCalled();
    vi.stubEnv('CEREBRO_DUMPS', '/dumps');
    start();
    expect(dumps.keepDumps).toHaveBeenCalledWith('/dumps');
    vi.unstubAllEnvs();
  });

  it('opens CEREBRO_REPO’s project', async () => {
    const repo = folder();
    vi.stubEnv('CEREBRO_REPO', repo);
    electron.app.getPath.mockReturnValueOnce(folder());
    start();
    vi.unstubAllEnvs();
    await vi.waitFor(() => {
      expect(electron.windows).toHaveLength(1);
    });
    expect(host.hosts.attach).toHaveBeenLastCalledWith(expect.anything(), repo);
    // The passwords, in the app's data folder.
    expect(passwords.PasswordStore).toHaveBeenLastCalledWith(
      expect.stringMatching(/passwords\.json$/),
    );
    expect(passwords.installPasswords).toHaveBeenCalled();
  });

  it('sets the Dock’s icon where there’s a Dock, macOS', async () => {
    const dock = { setIcon: vi.fn() };
    const app = electron.app as typeof electron.app & { dock?: typeof dock };
    app.dock = dock;
    try {
      electron.app.getPath.mockReturnValueOnce(folder());
      start();
      await vi.waitFor(() => {
        expect(dock.setIcon).toHaveBeenCalledWith(DOCK_ICON);
      });
    } finally {
      delete app.dock;
    }
  });

  it('does nothing on activation before it’s ready', () => {
    start();
    electron.windows.length = 0;
    const activate = electron.appListeners.get('activate') as Listener;
    electron.appListeners.clear();
    // The listener from a start whose `whenReady` hasn't run: no windows to manage yet.
    expect(() => activate()).not.toThrow();
  });

  it('keeps its data where it’s told to, if told, then applies the display scale', () => {
    start('/tmp/cerebro-test');
    expect(electron.app.setPath).toHaveBeenCalledWith('userData', '/tmp/cerebro-test');
    expect(host.installHosts).toHaveBeenCalled();
    expect(menu.installMenu).toHaveBeenCalled();
    expect(display.installDisplayScale).toHaveBeenCalled();
    expect(electron.app.setPath.mock.invocationCallOrder[0]).toBeLessThan(
      display.installDisplayScale.mock.invocationCallOrder[0] as number,
    );
    // Told where: nothing moved there.
    expect(data.moveEarlierData).not.toHaveBeenCalled();
    electron.app.setPath.mockClear();
    vi.stubEnv('CEREBRO_USER_DATA', '');
    start();
    vi.unstubAllEnvs();
    expect(electron.app.setPath).not.toHaveBeenCalled();
    // Its own: moved from the earlier name's, before the display scale reads it.
    expect(data.moveEarlierData).toHaveBeenCalledOnce();
    expect(data.moveEarlierData.mock.invocationCallOrder[0]).toBeLessThan(
      display.installDisplayScale.mock.invocationCallOrder.at(-1) as number,
    );
  });

  it('has a data folder of its own when it’s run from its sources', () => {
    data.moveEarlierData.mockClear();
    electron.app.isPackaged = false;
    vi.stubEnv('CEREBRO_USER_DATA', '');
    start();
    vi.unstubAllEnvs();
    electron.app.isPackaged = true;
    expect(data.useDevData).toHaveBeenCalledOnce();
    expect(data.moveEarlierData).not.toHaveBeenCalled();
    expect(data.useDevData.mock.invocationCallOrder[0]).toBeLessThan(
      electron.app.requestSingleInstanceLock.mock.invocationCallOrder.at(-1) as number,
    );
  });

  it('quits when another copy runs on its data, whose window shows', () => {
    const said = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    host.installHosts.mockClear();
    electron.app.quit.mockClear();
    electron.app.requestSingleInstanceLock.mockReturnValueOnce(false);
    start('/tmp/cerebro-test');
    expect(electron.app.quit).toHaveBeenCalledOnce();
    expect(host.installHosts).not.toHaveBeenCalled();
    expect(said).toHaveBeenCalledWith(expect.stringContaining('already running'));
    said.mockRestore();
    // The first copy, told of it: its first window, or the one in use, and nothing with none.
    start('/tmp/cerebro-test');
    const second = () => electron.appListeners.get('second-instance')?.();
    electron.windows.length = 0;
    second();
    createWindow(false, undefined);
    createWindow(false, undefined);
    const [first, other] = electron.windows as [
      (typeof electron.windows)[number],
      (typeof electron.windows)[number],
    ];
    first.minimized = true;
    second();
    expect(first.restore).toHaveBeenCalledOnce();
    expect(first.focus).toHaveBeenCalledOnce();
    electron.BrowserWindow.getFocusedWindow.mockReturnValueOnce(other);
    second();
    expect(other.focus).toHaveBeenCalledOnce();
    expect(other.restore).not.toHaveBeenCalled();
  });

  it('zooms its windows as the display scale forced asks', async () => {
    display.installDisplayScale.mockReturnValueOnce(1.25);
    display.zoomFor.mockReturnValueOnce(0.625);
    electron.app.getPath.mockReturnValueOnce(folder());
    start();
    await vi.waitFor(() => {
      expect(electron.windows).toHaveLength(1);
    });
    expect(display.zoomFor).toHaveBeenLastCalledWith(1.25, process.platform, 2);
    expect(electron.windows[0]?.options).toEqual(
      expect.objectContaining({
        webPreferences: expect.objectContaining({ zoomFactor: 0.625 }) as unknown,
      }),
    );
    await vi.waitFor(() => {
      expect(electron.windows[0]?.webContents.setZoomFactor).toHaveBeenCalledWith(0.625);
    });
  });

  it('quits when the last window closes, on macOS too, as IntelliJ', () => {
    start();
    // With what a page that stops answering was running collected (log.ts).
    expect(electron.app.commandLine.appendSwitch).toHaveBeenCalledWith(
      'enable-features',
      'DocumentPolicyIncludeJSCallStacksInCrashReports',
    );
    const closed = electron.appListeners.get('window-all-closed') as Listener;
    const platform = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor;
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      closed();
      expect(electron.app.quit).toHaveBeenCalledOnce();
      Object.defineProperty(process, 'platform', { value: 'linux' });
      closed();
      expect(electron.app.quit).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });
});
