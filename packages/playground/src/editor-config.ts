// What the `.editorconfig` files above each open file say of it (the host reads them), as WebStorm's
// EditorConfig support: over the settings' Code Style, and over the indent detected in the file. Its
// indent and tab size for editing and Reformat Code, its line separator for a file without one, and,
// as it's saved, the ends of its lines and of the file. Asked for as the file shows, as the window
// gets the focus and before each save, so an edit of one takes effect by then.

import { ObservableMap, untracked } from '@cerebro-ide/reactive';
import type { Settings } from '@cerebro-ide/settings';
import { languageName, type Indent } from '@cerebro-ide/ui-editor';
import { onBeforeSave } from './documents.js';
import { hostFor, worktreeHolding, type Host } from './environments.js';
import { codeStyle, settingsFor } from './settings.js';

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

/**
 * What's said of the file at `path`, as last asked; nothing while Settings → Code Style has
 * EditorConfig off. Read reactively.
 */
export const editorConfig = (
  path: string,
  settings: Settings = settingsFor(worktreeHolding(path)),
): EditorConfig | undefined =>
  settings.get('editor.editorConfig') === true ? said.get(path) : undefined;

/** Asks again what's said of the file at `path`: its worktree's host, unless given one. */
export async function askEditorConfig(
  path: string,
  host: Pick<Host, 'request'> | undefined = hostFor(path),
): Promise<EditorConfig | undefined> {
  const answer = (await host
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

/** The indent the settings say for the file's language, or an `.editorconfig` over them. Read reactively. */
export function indentFor(path: string, settings: Settings): Indent {
  const { indentStyle, indentSize } = editorConfig(path, settings) ?? {};
  const language = languageName(path);
  return {
    tabs: indentStyle
      ? indentStyle === 'tab'
      : (codeStyle(settings, 'editor.useTabCharacter', language) as boolean),
    size:
      indentSize === 'tab'
        ? tabSizeFor(path, settings)
        : (indentSize ?? (codeStyle(settings, 'editor.indent', language) as number)),
  };
}

/** How wide a tab is, the indent's size where only that's said (the specification's default). */
export function tabSizeFor(path: string, settings: Settings): number {
  const { tabWidth, indentSize } = editorConfig(path, settings) ?? {};
  return (
    tabWidth ??
    (typeof indentSize === 'number'
      ? indentSize
      : (codeStyle(settings, 'editor.tabSize', languageName(path)) as number))
  );
}

/** How wide a tab is in a view of the file at `path` that isn't its editor, asked for as it shows. */
export function askedTabSize(
  path: string,
  settings: Settings,
  host?: Pick<Host, 'request'>,
): () => number {
  // Not what the view shows by: the worktrees changing isn't a reason to make it again.
  untracked(() => void askEditorConfig(path, host));
  return () => tabSizeFor(path, settings);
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
