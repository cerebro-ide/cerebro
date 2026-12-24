// The class or id a place names, in markup or in a style sheet's selector: what its styles, and its
// uses, are found by in the index.

import {
  languageOf,
  selectorsIn,
  selectorsInPage,
  styleNamesIn,
  styleWrittenAt,
  type Selector,
} from '@cerebro-ide/index';
import type { Completion, OpenFile } from './lsp.js';

/** Whether a file can have markup in it. */
const hasMarkup = (path: string): boolean =>
  ['html', 'tsx', 'javascript'].includes(languageOf(path) ?? '');

interface At {
  line: number;
  column: number;
}

/** A place as an offset in a text. */
const offsetOf = (text: string, { line, column }: At): number =>
  text.split('\n', line).reduce((sum, each) => sum + each.length + 1, 0) + column;

/** The classes and ids a style sheet's, or a page's styles', selectors name; none in other files. */
export function rulesIn({ path, text }: OpenFile): Selector[] {
  const language = languageOf(path);
  if (language === 'css') return selectorsIn(text);
  return language === 'html' ? selectorsInPage(text) : [];
}

/** Its name, as a selector has it (`.button`, `#main`); with its rule there, if it's one's. */
export function styleNameAt(file: OpenFile, at: At): { name: string; rule?: Selector } | undefined {
  const { path, text } = file;
  const { line, column } = at;
  const rule = rulesIn(file).find(
    (each) => each.line === line && each.column <= column && column <= each.column + each.length,
  );
  if (rule) return { name: rule.name, rule };
  if (!hasMarkup(path)) return undefined;
  const offset = offsetOf(text, at);
  for (const { name, from, to } of styleNamesIn(text)) {
    if (from <= offset && offset <= to) return { name };
  }
  return undefined;
}

/**
 * The classes, or ids, that can go at a place where markup names one, of those `names` gives for its
 * mark: each with the first of the files that style it. None elsewhere.
 */
export async function styleCompletions(
  { path, text }: OpenFile,
  at: At,
  names: (mark: '.' | '#') => Promise<ReadonlyMap<string, readonly string[]>>,
): Promise<Completion[]> {
  const written = hasMarkup(path) ? styleWrittenAt(text, offsetOf(text, at)) : undefined;
  if (!written) return [];
  const from = { line: at.line, column: at.column - (offsetOf(text, at) - written.from) };
  return [...(await names(written.mark))].map(([name, files]) => {
    const label = name.slice(1);
    const [first] = files as [string];
    const more = files.length > 1 ? ` and ${String(files.length - 1)} more` : '';
    return {
      label,
      detail: `${first.slice(first.lastIndexOf('/') + 1)}${more}`,
      edit: { from, to: at, text: label },
    };
  });
}
