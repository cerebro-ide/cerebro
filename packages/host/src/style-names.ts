// The class or id a place names, in markup or in a style sheet's selector: what its styles, and its
// uses, are found by in the index.

import {
  languageOf,
  selectorsIn,
  selectorsInPage,
  styleNamesIn,
  type Selector,
} from '@cerebro-ide/index';
import type { OpenFile } from './lsp.js';

/** The classes and ids a style sheet's, or a page's styles', selectors name; none in other files. */
export function rulesIn({ path, text }: OpenFile): Selector[] {
  const language = languageOf(path);
  if (language === 'css') return selectorsIn(text);
  return language === 'html' ? selectorsInPage(text) : [];
}

/** Its name, as a selector has it (`.button`, `#main`); with its rule there, if it's one's. */
export function styleNameAt(
  file: OpenFile,
  { line, column }: { line: number; column: number },
): { name: string; rule?: Selector } | undefined {
  const { path, text } = file;
  const rule = rulesIn(file).find(
    (each) => each.line === line && each.column <= column && column <= each.column + each.length,
  );
  if (rule) return { name: rule.name, rule };
  const language = languageOf(path);
  if (language !== 'html' && language !== 'tsx' && language !== 'javascript') return undefined;
  const offset = text.split('\n', line).reduce((sum, each) => sum + each.length + 1, 0) + column;
  for (const { name, from, to } of styleNamesIn(text)) {
    if (from <= offset && offset <= to) return { name };
  }
  return undefined;
}
