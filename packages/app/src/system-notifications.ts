// The system's notifications, for the page: that an agent session needs the user, or finished, while
// no window of the app is in use (docs/design-needs-you.md). A click brings the session's window to
// the front, on its tab.

import { app, BrowserWindow, Notification } from 'electron';
import { handle } from './ipc.js';

export const SESSIONS_NOTIFY = 'cerebro:sessions:notify';

/**
 * The app's id on Windows, as the installer's shortcut has it (electron-builder.yml's `appId`):
 * notifications show under the shortcut of their app's id.
 */
const APP_ID = 'io.github.cerebro-ide';

/**
 * Lets pages notify of a session, by its project and id; `show` goes to it. Nothing while a window of
 * the app is in use. Fails, saying why, when the system can't show it: macOS only shows a signed
 * app's (Electron's documentation).
 */
export function installSystemNotifications(show: (project: string, id: string) => void): void {
  // Not installed, Electron's own, which it makes a shortcut for (measured on 44.9.3).
  if (app.isPackaged) app.setAppUserModelId(APP_ID);
  /** Each session's last, kept so it isn't collected with its click unheard, and to replace it. */
  const last = new Map<string, Notification>();
  handle(SESSIONS_NOTIFY, async (_event, ...args: unknown[]) => {
    if (!args.every((arg) => typeof arg === 'string')) throw new Error('A notification is text');
    const [project, id, title, body] = args as [string, string, string, string];
    if (BrowserWindow.getFocusedWindow()) return;
    if (!Notification.isSupported()) throw new Error('This system shows no notifications.');
    last.get(id)?.close();
    const notification = new Notification({ title, body });
    last.set(id, notification);
    notification.on('click', () => {
      show(project, id);
    });
    await new Promise<void>((resolve, reject) => {
      notification.on('show', () => {
        resolve();
      });
      notification.on('failed', (_failed, error) => {
        reject(new Error(error));
      });
      notification.show();
    });
  });
}
