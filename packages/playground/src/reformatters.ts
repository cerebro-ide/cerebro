// Reformat Code by a plugin's formatter in place of the language server's: the project's Prettier,
// as WebStorm's Run on 'Reformat Code' action. The same wherever Reformat Code is asked for: in an
// editor, on files and folders, as files are saved and before a commit. And what's pasted in an
// editor, by a plugin's formatter for that.

import type { Reformat } from '@cerebro-ide/plugin-api';
import { EditorDocument, type FormatEdit } from '@cerebro-ide/ui-editor';

const reformatters = new Set<Reformat>();

/** Asks `reformat` first for each file Reformat Code formats; returns what stops it. */
export function onReformat(reformat: Reformat): () => void {
  reformatters.add(reformat);
  return () => {
    reformatters.delete(reformat);
  };
}

const pasteFormatters = new Set<{ format: Reformat; name: string }>();

/** Asks `format` for what's pasted, formatted, the change called `name`; returns what stops it. */
export function onPaste(format: Reformat, name: string): () => void {
  const one = { format, name };
  pasteFormatters.add(one);
  return () => {
    pasteFormatters.delete(one);
  };
}

/** A file's text once what's pasted is formatted; undefined where no plugin does, or it can't be. */
export async function formattedPaste(
  file: Parameters<Reformat>[0],
): Promise<{ text: string; name: string } | undefined> {
  for (const { format, name } of pasteFormatters) {
    const answer = await format(file).catch(() => undefined);
    if (answer && 'text' in answer) return { text: answer.text, name };
  }
  return undefined;
}

/** A file, or a part of it, by the first plugin that formats it; undefined where none does. One that fails says why. */
export async function reformatted(
  file: { path: string; text: string },
  range?: { from: FormatEdit['from']; to: FormatEdit['to'] },
): Promise<{ text: string } | { refused: string } | undefined> {
  const offset = ({ line, column }: FormatEdit['from']) =>
    new EditorDocument(file.text).text.peek().line(line + 1).from + column;
  const asked = {
    ...file,
    ...(range ? { range: { from: offset(range.from), to: offset(range.to) } } : {}),
  };
  for (const reformat of reformatters) {
    try {
      const answer = await reformat(asked);
      if (answer) return answer;
    } catch (error) {
      return { refused: (error as Error).message };
    }
  }
  return undefined;
}
