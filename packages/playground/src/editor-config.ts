// What the `.editorconfig` files above each open file say of it (the host reads them), as WebStorm's
// EditorConfig support: over the settings' Code Style, and over the indent detected in the file. Its
// indent and tab size for editing and Reformat Code, its line separator for a file without one, and,
// as it's saved, the ends of its lines and of the file. Asked for as the file shows, as the window
// gets the focus and before each save, so an edit of one takes effect by then.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { Settings } from '@cerebro-ide/settings';
import type { Indent } from '@cerebro-ide/ui-editor';
import { onBeforeSave } from './documents.js';
import { hostFor, worktreeHolding } from './environments.js';
import { settingsFor } from './settings.js';

/** The host's `editorconfig.of`: what's said of a file, and by the closest file that says any of it. */
export interface EditorConfig {
  file: string;
  indentStyle?: 'tab' | 'space';
  indentSize?: number | 'tab';
  tabWidth?: number;
  endOfLine?: 'lf' | 'crlf' | 'cr';
  trimTrailingWhitespace?: boolean;
  insertFinalNewline?: boolean;
}

/** What's said of each file, as last asked. */
const said = new ObservableMap<string, EditorConfig>();

/** Whether Settings → Code Style has EditorConfig on for the file at `path`. */
const enabled = (path: string) =>
  settingsFor(worktreeHolding(path)).get('editor.editorConfig') === true;

/** What's said of the file at `path`, as last asked; nothing while it's turned off. Read reactively. */
export const editorConfig = (path: string): EditorConfig | undefined =>
  enabled(path) ? said.get(path) : undefined;

/** Asks again what's said of the file at `path`. */
export async function askEditorConfig(path: string): Promise<EditorConfig | undefined> {
  const answer = (await hostFor(path)
    ?.request('editorconfig.of', { path })
    // Nothing said: the file still opens, and is still saved.
    .catch((error: unknown) => {
      console.error(error);
    })) as EditorConfig | null | undefined;
  if (!answer) said.delete(path);
  // The same as before is no news to what reads it.
  else if (JSON.stringify(answer) !== JSON.stringify(said.get(path))) said.set(path, answer);
  return editorConfig(path);
}

/** The indent the settings say, or an `.editorconfig` over them. Read reactively. */
export function indentFor(path: string, settings: Settings): Indent {
  const { indentStyle, indentSize } = editorConfig(path) ?? {};
  return {
    tabs: indentStyle ? indentStyle === 'tab' : (settings.get('editor.useTabCharacter') as boolean),
    size:
      indentSize === 'tab'
        ? tabSizeFor(path, settings)
        : (indentSize ?? (settings.get('editor.indent') as number)),
  };
}

/** How wide a tab is, the indent's size where only that's said (the specification's default). */
export function tabSizeFor(path: string, settings: Settings): number {
  const { tabWidth, indentSize } = editorConfig(path) ?? {};
  return (
    tabWidth ??
    (typeof indentSize === 'number' ? indentSize : (settings.get('editor.tabSize') as number))
  );
}

/** Whether an `.editorconfig` says how the file's indented, so that it isn't detected. */
export function indentSaid(path: string): boolean {
  const { indentStyle, indentSize } = editorConfig(path) ?? {};
  return indentStyle !== undefined || indentSize !== undefined;
}

/**
 * Changes files as they're saved as their `.editorconfig` says: the space at the ends of lines gone,
 * but on the line being typed in (`typing`, from 0), and a line break at the end of the file, not
 * added to an empty one.
 */
export function setupEditorConfig(typing: (path: string) => number | undefined): void {
  onBeforeSave(async ({ path, text }) => {
    const { trimTrailingWhitespace, insertFinalNewline } = (await askEditorConfig(path)) ?? {};
    let next = text;
    if (trimTrailingWhitespace) {
      const kept = typing(path);
      next = text
        .split('\n')
        .map((line, n) => (n === kept ? line : line.trimEnd()))
        .join('\n');
    }
    if (insertFinalNewline && next !== '' && !next.endsWith('\n')) next += '\n';
    return next === text ? undefined : { text: next, name: 'EditorConfig' };
  });
}
