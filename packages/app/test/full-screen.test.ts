import { describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const ipc = new Map<string, Listener>();
  const created: Listener[] = [];
  let full = false;
  const window = {
    setFullScreen: (on: boolean) => {
      full = on;
    },
    isFullScreen: () => full,
  };
  return { ipc, created, window };
});

vi.mock('electron', () => ({
  app: { on: (_name: string, listener: Listener) => electron.created.push(listener) },
  BrowserWindow: {
    fromWebContents: ({ id }: { id: number }) => (id === 1 ? electron.window : null),
  },
  ipcMain: { handle: (channel: string, listener: Listener) => electron.ipc.set(channel, listener) },
}));

const { FULL_SCREEN, FULL_SCREEN_CHANGED, installFullScreenMode } =
  await import('../src/full-screen.js');
installFullScreenMode();

describe('a window’s full screen', () => {
  it('is set by its page, or only read', async () => {
    const ask = (id: number, on?: unknown) =>
      (electron.ipc.get(FULL_SCREEN) as Listener)({ sender: { id } }, on) as Promise<unknown>;
    expect(await ask(1)).toEqual({ result: false });
    expect(await ask(1, true)).toEqual({ result: true });
    expect(await ask(1, 'no')).toEqual({ result: true });
    expect(await ask(1, false)).toEqual({ result: false });
    // A window gone meanwhile.
    expect(await ask(2, true)).toEqual({ result: false });
  });

  it('is told to its page as it changes', () => {
    const on = new Map<string, Listener>();
    const send = vi.fn();
    electron.created[0]?.(
      {},
      { on: (name: string, listener: Listener) => on.set(name, listener), webContents: { send } },
    );
    on.get('enter-full-screen')?.();
    on.get('leave-full-screen')?.();
    expect(send.mock.calls).toEqual([
      [FULL_SCREEN_CHANGED, true],
      [FULL_SCREEN_CHANGED, false],
    ]);
  });
});
