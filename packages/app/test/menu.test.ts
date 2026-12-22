import type { MenuItemConstructorOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => unknown;

const electron = vi.hoisted(() => {
  const ipc = new Map<string, Listener>();
  const appListeners = new Map<string, Listener>();
  return {
    ipc,
    appListeners,
    app: {
      on: (event: string, listener: Listener) => {
        appListeners.set(event, listener);
      },
    },
    BrowserWindow: {
      getFocusedWindow: vi.fn((): { webContents: unknown } | null => null),
    },
    ipcMain: {
      on: (channel: string, listener: Listener) => {
        ipc.set(channel, listener);
      },
    },
    Menu: {
      buildFromTemplate: (items: unknown) => ({ items }),
      setApplicationMenu: vi.fn(),
    },
  };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.BrowserWindow,
  ipcMain: electron.ipcMain,
  Menu: electron.Menu,
}));

const { applicationMenu, EDIT, installMenu, MENU_COMMAND, SET_MENU, template } =
  await import('../src/menu.js');

/** Clicks a built item, by the mouse or through its accelerator. */
function click(item: MenuItemConstructorOptions | undefined, triggeredByAccelerator = false) {
  (item?.click as Listener)({}, undefined, { triggeredByAccelerator });
}

beforeEach(() => {
  electron.ipc.clear();
  electron.appListeners.clear();
  electron.Menu.setApplicationMenu.mockClear();
});

describe('template', () => {
  it('builds commands, toggles, shortcuts, separators and submenus', () => {
    const items = template(
      [
        {
          label: 'File',
          submenu: [
            { label: 'Open…', command: 'open', enabled: true, accelerator: 'Command+O' },
            { separator: true },
            { label: 'Save', command: 'save', enabled: false },
            { label: 'Wrap', command: 'wrap', enabled: true, checked: true },
          ],
        },
      ],
      () => undefined,
    );
    const file = items[0]?.submenu as MenuItemConstructorOptions[];
    expect(items[0]?.label).toBe('File');
    expect(file[0]).toEqual(
      expect.objectContaining({ label: 'Open…', enabled: true, accelerator: 'Command+O' }),
    );
    expect(file[1]).toEqual({ type: 'separator' });
    expect(file[2]).toEqual(expect.objectContaining({ enabled: false }));
    expect(file[3]).toEqual(expect.objectContaining({ type: 'checkbox', checked: true }));
  });

  it('runs a clicked command, but not one its shortcut triggered', () => {
    const run = vi.fn();
    const [item] = template([{ label: 'Open', command: 'open' }], run);
    click(item, true);
    expect(run).not.toHaveBeenCalled();
    click(item);
    expect(run).toHaveBeenCalledWith('open');
  });

  it('takes only known fields from the page', () => {
    const run = vi.fn();
    expect(template('nonsense', run)).toEqual([]);
    const items = template([null, 3, { role: 'quit', label: 7 }, { submenu: 'no' }], run);
    expect(items).toHaveLength(2);
    expect(items[0]).not.toHaveProperty('role');
    expect(items[0]).toEqual(expect.objectContaining({ label: '', enabled: false }));
    click(items[0]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('applicationMenu', () => {
  it('frames the page’s menus with the app and Window menus, sending clicks back', () => {
    const sender = { send: vi.fn() };
    const menu = applicationMenu(
      [{ label: 'File', submenu: [{ label: 'Open', command: 'open' }] }],
      sender as never,
    ) as unknown as { items: MenuItemConstructorOptions[] };
    expect(menu.items.map((i) => i.role ?? i.label)).toEqual(['appMenu', 'File', 'windowMenu']);
    click((menu.items[1]?.submenu as MenuItemConstructorOptions[])[0]);
    expect(sender.send).toHaveBeenCalledWith(MENU_COMMAND, 'open');
  });
});

describe('installMenu', () => {
  it('sets the application menu from the page on macOS', () => {
    installMenu('darwin');
    (electron.ipc.get(SET_MENU) as Listener)({ sender: { send: vi.fn() } }, []);
    expect(electron.Menu.setApplicationMenu).toHaveBeenCalledOnce();
  });

  it('shows the focused window’s menu, not the last one sent, on macOS', () => {
    installMenu('darwin');
    const send = electron.ipc.get(SET_MENU) as Listener;
    const focus = electron.appListeners.get('browser-window-focus') as Listener;
    const a = { webContents: { send: vi.fn() } };
    const b = { webContents: { send: vi.fn() } };
    /** The label shown, and the window its command goes to. */
    const shown = () => {
      const menu = electron.Menu.setApplicationMenu.mock.lastCall?.[0] as {
        items: MenuItemConstructorOptions[];
      };
      click((menu.items[1]?.submenu as MenuItemConstructorOptions[])[0]);
      return menu.items[1]?.label;
    };
    const items = (label: string) => [{ label, submenu: [{ label: 'Open', command: 'open' }] }];
    electron.BrowserWindow.getFocusedWindow.mockReturnValue(a);
    send({ sender: a.webContents }, items('A'));
    // Another window's, sent behind it: kept for when it's focused.
    send({ sender: b.webContents }, items('B'));
    expect(shown()).toBe('A');
    expect(b.webContents.send).not.toHaveBeenCalled();
    focus({}, b);
    expect(shown()).toBe('B');
    expect(b.webContents.send).toHaveBeenCalledWith(MENU_COMMAND, 'open');
    // A window that sent none leaves the menu as it is.
    electron.Menu.setApplicationMenu.mockClear();
    focus({}, { webContents: {} });
    expect(electron.Menu.setApplicationMenu).not.toHaveBeenCalled();
    electron.BrowserWindow.getFocusedWindow.mockReturnValue(null);
  });

  it('removes Electron’s default menu elsewhere, listening only for edit actions', () => {
    installMenu('win32');
    expect(electron.Menu.setApplicationMenu).toHaveBeenCalledWith(null);
    installMenu();
    expect([...electron.ipc.keys()]).toEqual([EDIT]);
  });

  it('runs the edit actions a page asks for, and nothing else', () => {
    installMenu('linux');
    const sender = { undo: vi.fn(), redo: vi.fn(), cut: vi.fn(), copy: vi.fn(), paste: vi.fn() };
    const edit = electron.ipc.get(EDIT) as Listener;
    edit({ sender }, 'paste');
    edit({ sender }, 'undo');
    edit({ sender }, 'reload');
    edit({ sender }, 3);
    expect(sender.paste).toHaveBeenCalledOnce();
    expect(sender.undo).toHaveBeenCalledOnce();
    expect([sender.redo, sender.cut, sender.copy].every((f) => f.mock.calls.length === 0)).toBe(
      true,
    );
  });
});
