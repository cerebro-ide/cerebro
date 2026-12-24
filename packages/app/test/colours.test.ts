import { describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const ipc = new Map<string, Listener>();
  const window = {
    setBackgroundColor: vi.fn(),
    setTitleBarOverlay: vi.fn(),
    setWindowButtonPosition: vi.fn(),
  };
  return {
    ipc,
    window,
    BrowserWindow: {
      fromWebContents: (contents: { id: number }) => (contents.id === 1 ? window : null),
    },
    ipcMain: {
      on: (channel: string, listener: Listener) => {
        ipc.set(channel, listener);
      },
    },
  };
});

vi.mock('electron', () => ({ BrowserWindow: electron.BrowserWindow, ipcMain: electron.ipcMain }));
const greyFullScreenButtons = vi.hoisted(() => vi.fn());
vi.mock('../src/fullscreen.js', () => ({ greyFullScreenButtons }));

const { installWindowColours, SET_COLOURS, SET_TOOLBAR_HEIGHT } = await import('../src/colours.js');

const send = (id: number, ...args: unknown[]) =>
  (electron.ipc.get(SET_COLOURS) as Listener)({ sender: { id } }, ...args);

describe('installWindowColours', () => {
  it('colours the window and its controls as the page’s theme, ignoring what isn’t a colour', () => {
    installWindowColours('win32');
    send(1, '#ebecf0', '#1e1f22');
    expect(electron.window.setBackgroundColor).toHaveBeenCalledWith('#ebecf0');
    expect(electron.window.setTitleBarOverlay).toHaveBeenCalledWith({
      color: '#ebecf0',
      symbolColor: '#1e1f22',
    });
    vi.clearAllMocks();
    send(1, 'red', '#1e1f22');
    send(1, '#ebecf0', 3);
    send(2, '#ebecf0', '#1e1f22');
    expect(electron.window.setBackgroundColor).not.toHaveBeenCalled();
  });

  it('leaves macOS’s traffic lights alone, but greys its full-screen buttons as the theme', () => {
    installWindowColours('darwin');
    vi.clearAllMocks();
    send(1, '#ebecf0', '#1e1f22', '#7a7b80');
    expect(electron.window.setBackgroundColor).toHaveBeenCalled();
    expect(electron.window.setTitleBarOverlay).not.toHaveBeenCalled();
    expect(greyFullScreenButtons).toHaveBeenCalledWith(electron.window, '#7a7b80');
    vi.clearAllMocks();
    send(1, '#ebecf0', '#1e1f22', 'grey');
    send(1, '#ebecf0', '#1e1f22');
    expect(greyFullScreenButtons).not.toHaveBeenCalled();
  });

  it('has the window’s controls as high as the page’s toolbar', () => {
    const height = (id: number, value: unknown) =>
      (electron.ipc.get(SET_TOOLBAR_HEIGHT) as Listener)({ sender: { id } }, value);
    installWindowColours('win32');
    vi.clearAllMocks();
    height(1, 35);
    expect(electron.window.setTitleBarOverlay.mock.calls).toEqual([[{ height: 35 }]]);
    height(1, 'tall');
    height(2, 35);
    expect(electron.window.setTitleBarOverlay).toHaveBeenCalledTimes(1);
    installWindowColours('darwin');
    height(1, 35);
    height(1, 43);
    expect(electron.window.setWindowButtonPosition.mock.calls).toEqual([
      [{ x: 14, y: 9 }],
      [{ x: 14, y: 13 }],
    ]);
    expect(electron.window.setTitleBarOverlay).toHaveBeenCalledTimes(1);
  });
});
