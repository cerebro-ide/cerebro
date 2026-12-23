// The window's full screen, for the page's Enter and Exit Full Screen: asked for and read by the page,
// and told to it as it changes, by the system's own controls too.

import { app, BrowserWindow } from 'electron';
import { handle } from './ipc.js';

export const FULL_SCREEN = 'cerebro:window:fullScreen';
export const FULL_SCREEN_CHANGED = 'cerebro:window:fullScreenChanged';

/** Lets pages fill the screen with their window, or stop; and tells them when it does or stops. */
export function installFullScreenMode(): void {
  // Without `on`, only read.
  handle(FULL_SCREEN, (event, on: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (typeof on === 'boolean') window?.setFullScreen(on);
    return window?.isFullScreen() ?? false;
  });
  app.on('browser-window-created', (_event, window) => {
    window.on('enter-full-screen', () => {
      window.webContents.send(FULL_SCREEN_CHANGED, true);
    });
    window.on('leave-full-screen', () => {
      window.webContents.send(FULL_SCREEN_CHANGED, false);
    });
  });
}
