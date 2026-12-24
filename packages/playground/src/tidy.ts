// Reformat Code and Optimize Imports without an editor: as files are saved, as WebStorm's Actions on
// Save (Settings → Tools → Actions on Save), and before a commit, as its commit options'. Both ask
// the file's language server what the editor's actions ask it, the imports first (a plugin may format
// in its place, as Prettier does), and leave a file whose server doesn't answer as it is.

import type { Settings } from '@cerebro-ide/settings';
import { changedLines, EditorDocument, type FormatEdit } from '@cerebro-ide/ui-editor';
import { askCommitted } from './committed.js';
import { documentFor, onBeforeSave, textNow, type Text } from './documents.js';
import { askEditorConfig, indentFor, tabSizeFor } from './editor-config.js';
import { hostFor, projectOf, worktreeHolding, type Host } from './environments.js';
import { reformatted } from './reformatters.js';
import { settingsFor } from './settings.js';

/** What's done to a file. */
export interface Tidying {
  imports: boolean;
  format: boolean;
  /** Only the lines changed since the last commit are formatted; every line of a file it hasn't. */
  changedLines?: boolean;
}

/** How long a save waits for a language server, in ms: one may be starting. A guess. */
export const SAVE_WAITS = 2000;

/** A text with a language server's edits made, whichever order they're in. */
export function withEdits(text: string, edits: readonly FormatEdit[]): string {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const offset = ({ line, column }: FormatEdit['from']) =>
    line < starts.length ? (starts[line] as number) + column : text.length;
  let done = 0;
  let made = '';
  for (const { from, to, text: insert } of [...edits].sort(
    (a, b) => offset(a.from) - offset(b.from),
  )) {
    made += text.slice(done, offset(from)) + insert;
    done = offset(to);
  }
  return made + text.slice(done);
}

/** The parts of a file's text changed since the last commit, the last first; undefined for all of it. */
async function changedParts(
  host: Host,
  worktree: string,
  path: string,
  text: string,
): Promise<{ from: FormatEdit['from']; to: FormatEdit['to'] }[] | undefined> {
  if (projectOf(worktree)?.git !== true) return undefined;
  const committed = await askCommitted(host, worktree, path.slice(worktree.length + 1));
  if (committed === null) return undefined;
  const now = new EditorDocument(text).text.peek();
  return changedLines(new EditorDocument(committed).text.peek(), now)
    .filter(({ start2, end2 }) => end2 > start2)
    .map(({ start2, end2 }) => ({
      from: { line: start2, column: 0 },
      to: { line: end2 - 1, column: now.line(end2).length },
    }))
    .reverse();
}

/** A file's text with its imports organized, then formatted, as asked. */
async function tidied(path: string, text: string, what: Tidying): Promise<string> {
  const worktree = worktreeHolding(path);
  const host = hostFor(path);
  if (worktree === undefined || !host) return text;
  /** The edits it answers with; none where there's no server, or it says why it can't. */
  const ask = async (method: string, more: object = {}) => {
    const answer = await host.request(method, { worktree, path, text, ...more });
    return Array.isArray(answer) ? (answer as FormatEdit[]) : [];
  };
  if (what.imports) text = withEdits(text, await ask('lsp.organizeImports'));
  if (what.format) {
    await askEditorConfig(path, host);
    const settings = settingsFor(worktree);
    const indent = indentFor(path, settings);
    const options = {
      // LSP's tabSize is the indent's, in spaces; a tab's with tabs.
      tabSize: indent.tabs ? tabSizeFor(path, settings) : indent.size,
      insertSpaces: !indent.tabs,
    };
    const parts = what.changedLines ? await changedParts(host, worktree, path, text) : undefined;
    // From the last up, so that formatting one leaves the places of those still to be.
    for (const part of parts ?? [undefined]) {
      const own = await reformatted({ path, text }, part);
      if (!own) text = withEdits(text, await ask('lsp.format', { ...options, ...part }));
      else if ('text' in own) text = own.text;
    }
  }
  return text;
}

/** Undo's name for it. */
const nameOf = (what: Tidying) => (what.format ? 'Reformat Code' : 'Optimize Imports');

/** What settings under `page` ask for; undefined for nothing. */
export function tidyingIn(settings: Settings, page: 'save' | 'commit'): Tidying | undefined {
  const what = {
    imports: settings.get(`${page}.optimizeImports`) === true,
    format: settings.get(`${page}.reformatCode`) === true,
    changedLines: settings.get(`${page}.changedLines`) === true,
  };
  return what.imports || what.format ? what : undefined;
}

/** How many files are asked about at once: a folder's may be thousands. A guess. */
const AT_ONCE = 8;

/** A change made in each of several files: its name, for undo, and a file's text with it made. */
export interface Changing {
  name: string;
  change: (path: string, text: string) => Promise<string>;
}

/** What it did. */
export interface Tidied {
  /** The texts before, of those it changed. */
  before: Map<string, Text>;
  /** Those that couldn't be asked about, and why. */
  failed: { path: string; error: string }[];
}

/** Tidying, as a change to several files. */
export const tidying = (what: Tidying): Changing => ({
  name: nameOf(what),
  change: (path, text) => tidied(path, text, what),
});

/** `changeFiles`, tidying them. */
export const tidyFiles = (
  paths: readonly string[],
  what: Tidying,
  going: () => boolean,
  each?: () => void,
): Promise<Tidied> => changeFiles(paths, tidying(what), going, each);

/**
 * Changes files in their documents, for undo to take back; not saved. One typed into meanwhile, or
 * that fails, stays as it is, as do all still being asked about once `going` says no; `each` is
 * called as each is done. One that can't be read (an image, one deleted) isn't changed, nor said.
 */
export async function changeFiles(
  paths: readonly string[],
  { name, change }: Changing,
  going: () => boolean,
  each?: () => void,
): Promise<Tidied> {
  const before = new Map<string, Text>();
  const failed: Tidied['failed'] = [];
  const one = async (path: string) => {
    const asked = await textNow(path);
    if (typeof asked !== 'string') return;
    try {
      const text = await change(path, asked);
      if (text === asked || !going()) return;
      const doc = await documentFor(path);
      if ('error' in doc) return;
      const now = doc.text.peek();
      if (now.toString() !== asked) return;
      doc.replace(text, name);
      before.set(path, now);
    } catch (error) {
      console.error(`${name} in ${path} failed`, error);
      failed.push({ path, error: (error as Error).message });
    }
  };
  const left = paths.values();
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      // Shared by them all: each takes the next.
      for (const path of left) {
        if (!going()) return;
        await one(path);
        each?.();
      }
    }),
  );
  return { before, failed };
}

/** What's made of a file as it's saved; undefined where that takes too long. */
export async function inTime<T>(made: Promise<T>): Promise<T | undefined> {
  let timer: number | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = window.setTimeout(resolve, SAVE_WAITS);
  });
  try {
    return await Promise.race([made, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Tidies each file as it's saved, as the settings say. */
export function setupActionsOnSave(): () => void {
  return onBeforeSave(async ({ path, text }) => {
    const what = tidyingIn(settingsFor(worktreeHolding(path)), 'save');
    if (!what) return undefined;
    const made = await inTime(tidied(path, text, what));
    return made === undefined ? undefined : { text: made, name: nameOf(what) };
  });
}
