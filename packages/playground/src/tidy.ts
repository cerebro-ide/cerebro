// Reformat Code and Optimize Imports without an editor: as files are saved, as WebStorm's Actions on
// Save (Settings → Tools → Actions on Save), and before a commit, as its commit options'. Both ask
// the file's language server what the editor's actions ask it, the imports first, and leave a file
// whose server doesn't answer as it is.

import type { Settings } from '@cerebro-ide/settings';
import type { FormatEdit } from '@cerebro-ide/ui-editor';
import { documentFor, onBeforeSave } from './documents.js';
import { askEditorConfig, indentFor, tabSizeFor } from './editor-config.js';
import { hostFor, worktreeHolding } from './environments.js';
import { settingsFor } from './settings.js';

/** What's done to a file. */
export interface Tidying {
  imports: boolean;
  format: boolean;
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
    text = withEdits(
      text,
      await ask('lsp.format', {
        // LSP's tabSize is the indent's, in spaces; a tab's with tabs.
        tabSize: indent.tabs ? tabSizeFor(path, settings) : indent.size,
        insertSpaces: !indent.tabs,
      }),
    );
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
  };
  return what.imports || what.format ? what : undefined;
}

/**
 * Tidies files in their documents, for undo to take back; not saved. One typed into meanwhile, or
 * that fails, stays as it is, as do all still being asked about once `going` says no.
 */
export async function tidyFiles(
  paths: readonly string[],
  what: Tidying,
  going: () => boolean,
): Promise<void> {
  await Promise.all(
    paths.map(async (path) => {
      const doc = await documentFor(path);
      if ('error' in doc) return;
      const asked = doc.text.peek();
      try {
        const text = await tidied(path, asked.toString(), what);
        if (going() && doc.text.peek() === asked) doc.replace(text, nameOf(what));
      } catch (error) {
        console.error(`Tidying ${path} failed`, error);
      }
    }),
  );
}

/** Tidies each file as it's saved, as the settings say. */
export function setupActionsOnSave(): () => void {
  return onBeforeSave(async ({ path, text }) => {
    const what = tidyingIn(settingsFor(worktreeHolding(path)), 'save');
    if (!what) return undefined;
    let timer: number | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = window.setTimeout(resolve, SAVE_WAITS);
    });
    try {
      const made = await Promise.race([tidied(path, text, what), late]);
      return made === undefined ? undefined : { text: made, name: nameOf(what) };
    } finally {
      clearTimeout(timer);
    }
  });
}
