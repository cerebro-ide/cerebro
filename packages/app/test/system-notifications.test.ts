import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const ipc = new Map<string, Listener>();
  const shown: { options: unknown; emit: (event: string, ...args: unknown[]) => void }[] = [];
  const close = vi.fn();
  /** What the system does with a notification: shows it, or fails it, saying why. */
  const system: { supported: boolean; error?: string } = { supported: true };
  class Notification {
    static isSupported = () => system.supported;
    private readonly listeners = new Map<string, Listener>();
    close = close;
    constructor(private readonly options: unknown) {}
    on(event: string, listener: Listener) {
      this.listeners.set(event, listener);
    }
    show() {
      const emit = (event: string, ...args: unknown[]) => this.listeners.get(event)?.({}, ...args);
      shown.push({ options: this.options, emit });
      if (system.error === undefined) emit('show');
      else emit('failed', system.error);
    }
  }
  return {
    ipc,
    shown,
    close,
    system,
    Notification,
    app: { isPackaged: false, setAppUserModelId: vi.fn() },
    BrowserWindow: { getFocusedWindow: vi.fn((): unknown => null) },
    ipcMain: {
      handle: (channel: string, listener: Listener) => {
        ipc.set(channel, listener);
      },
    },
  };
});

vi.mock('electron', () => electron);

const { installSystemNotifications, SESSIONS_NOTIFY } =
  await import('../src/system-notifications.js');

const show = vi.fn();
const notify = (...args: unknown[]) => (electron.ipc.get(SESSIONS_NOTIFY) as Listener)({}, ...args);

beforeEach(() => {
  electron.shown.length = 0;
  electron.system.supported = true;
  delete electron.system.error;
  vi.clearAllMocks();
});

describe('installSystemNotifications', () => {
  it('shows a session’s notification, a click going to it, the next in its place', async () => {
    installSystemNotifications(show);
    expect(electron.app.setAppUserModelId).not.toHaveBeenCalled();
    expect(await notify('/r', 's', 'Fix it', 'Wants to run: npm test')).toEqual({
      result: undefined,
    });
    expect(electron.shown.map((n) => n.options)).toEqual([
      { title: 'Fix it', body: 'Wants to run: npm test' },
    ]);
    electron.shown[0]?.emit('click');
    expect(show).toHaveBeenCalledWith('/r', 's');
    await notify('/r', 'other', 'Other', 'Done.');
    expect(electron.close).not.toHaveBeenCalled();
    await notify('/r', 's', 'Fix it', 'Fixed.');
    expect(electron.close).toHaveBeenCalledTimes(1);
    expect(electron.shown).toHaveLength(3);
  });

  it('shows none while a window of the app is in use', async () => {
    installSystemNotifications(show);
    electron.BrowserWindow.getFocusedWindow.mockReturnValueOnce({});
    await notify('/r', 's', 'Fix it', 'Fixed.');
    expect(electron.shown).toEqual([]);
  });

  it('says why one can’t be shown', async () => {
    installSystemNotifications(show);
    electron.system.error = 'not signed';
    expect(await notify('/r', 's', 'Fix it', 'Fixed.')).toEqual({ error: 'not signed' });
    electron.system.supported = false;
    expect(await notify('/r', 's', 'Fix it', 'Fixed.')).toEqual({
      error: 'This system shows no notifications.',
    });
    expect(await notify('/r', 5, 'Fix it', 'Fixed.')).toEqual({ error: 'A notification is text' });
  });

  it('has the installed app’s id, its shortcut’s, on Windows', () => {
    electron.app.isPackaged = true;
    installSystemNotifications(show);
    expect(electron.app.setAppUserModelId).toHaveBeenCalledWith('io.github.cerebro-ide');
    electron.app.isPackaged = false;
  });
});
