// For the end-to-end tests: a page that stops answering while it runs no script is held up in
// Chromium's own code, as the tests' pages have been on Windows in CI (the backlog), and only a
// native stack says where. Given a folder in `CEREBRO_DUMPS`, the app ends such a page with a crash
// dump of it, its threads' stacks, kept there. Never otherwise: a dump holds what the page had in
// memory, and a page only slow would be lost.

import { app, crashReporter, type WebContents } from 'electron';

/**
 * How long a page doesn't answer before it's taken for stuck: shorter than the tests' waits of 15 s, after
 * which they close the app, and no dump is made (measured in CI, #612).
 */
export const STUCK_MS = 10_000;

/** Keeps the crash dumps of the app's processes in `folder`; sent nowhere. Before the app is ready. */
export function keepDumps(folder: string): void {
  app.setPath('crashDumps', folder);
  crashReporter.start({ uploadToServer: false });
}

/** What the app's processes took of the processor since this was last asked: busy, or waiting. */
export function processes(): string {
  return app
    .getAppMetrics()
    .map((p) => `${p.type} ${String(p.pid)} ${p.cpu.percentCPUUsage.toFixed(1)}%`)
    .join(', ');
}

/** Ends a stuck page with a dump, saying first which process it is, and what each was doing. */
export function dumpStuck(contents: WebContents, log: (text: string) => void): void {
  log(`stuck, ended with a dump: process ${String(contents.getOSProcessId())}; ${processes()}`);
  contents.forcefullyCrashRenderer();
}
