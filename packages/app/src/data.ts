// The app's data folder: its projects, windows, passwords, settings and the page's storage. Electron
// names it after the app (`productName`, preferred over `name`: Electron's docs, `app.getName`), in
// the system's folder for applications' data. Renamed "Cerebro IDE" (Ido, 2026-11-23), the app
// moves its folder from the earlier name, once (Ido, 2026-12-22: "Move.").

import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { app } from 'electron';

/** The app's earlier name, its data folder's before. */
export const EARLIER_NAME = 'Cerebro';

/**
 * Moves the data folder `from` to `to`, if there's one at `from` and no data at `to` yet: once, and
 * never over the data there. An empty folder at `to` has none: Electron makes the app's before its
 * main script runs (measured on Linux and Windows, Electron 44: there, empty, at the script's
 * start). One that can't be moved stays where it is, and says why.
 */
export function moveData(from: string, to: string): void {
  if (!existsSync(from) || (existsSync(to) && readdirSync(to).length > 0)) return;
  try {
    if (existsSync(to)) rmdirSync(to);
    renameSync(from, to);
  } catch (error) {
    console.error(`The app's data couldn't be moved from ${from} to ${to}`, error);
  }
}

/** Moves the data folder from the earlier name's to this one's. Before anything reads it. */
export function moveEarlierData(): void {
  moveData(join(app.getPath('appData'), EARLIER_NAME), app.getPath('userData'));
}
