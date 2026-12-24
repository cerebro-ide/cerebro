// The class or id a place names, in markup or in a style sheet's selector: what its styles, and its
// uses, are found by in the index.

import { posix } from 'node:path';
import {
  isModule,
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

/** A class or an id at a place. */
export interface StyleAt {
  /** As a selector has it: `.button`, `#main`. */
  name: string;
  /** Its rule there, if it's one's. */
  rule?: Selector;
  /** The sheet it's of: its rule's, or the CSS module it's taken from (`moduleOf`). */
  sheet?: string;
}

/**
 * The CSS module a file imports by a path: whole, from the file's folder, or its file's name by a path
 * that only a bundler's settings resolve (`@/card.module.css`).
 */
const moduleOf = (path: string, imported: string): string =>
  imported.startsWith('.') ? posix.join(posix.dirname(path), imported) : posix.basename(imported);

/** Whether a class or an id can be of a sheet: of its own, or in markup, of any but a CSS module. */
export const isOf = (path: string, sheet: string | undefined): boolean =>
  sheet === undefined ? !isModule(path) : path === sheet || path.endsWith(`/${sheet}`);

/** The class or the id a place names, if it names one. */
export function styleNameAt(file: OpenFile, at: At): StyleAt | undefined {
  const { path, text } = file;
  const { line, column } = at;
  const rule = rulesIn(file).find(
    (each) => each.line === line && each.column <= column && column <= each.column + each.length,
  );
  if (rule) return { name: rule.name, rule, sheet: path };
  if (!hasMarkup(path)) return undefined;
  const offset = offsetOf(text, at);
  const found = styleNamesIn(text).find(({ from, to }) => from <= offset && offset <= to);
  if (!found) return undefined;
  const { name, sheet } = found;
  return sheet === undefined ? { name } : { name, sheet: moduleOf(path, sheet) };
}

/**
 * The classes, or ids, that can go at a place where markup names one, of those `names` gives for its
 * mark: each with the first of the files that style it. Those of a CSS module alone where code takes one
 * from it. None elsewhere.
 */
export async function styleCompletions(
  { path, text }: OpenFile,
  at: At,
  names: (mark: '.' | '#') => Promise<ReadonlyMap<string, readonly string[]>>,
): Promise<Completion[]> {
  const written = hasMarkup(path) ? styleWrittenAt(text, offsetOf(text, at)) : undefined;
  if (!written) return [];
  const from = { line: at.line, column: at.column - (offsetOf(text, at) - written.from) };
  const { mark, module } = written;
  const sheet = module && moduleOf(path, module.sheet);
  return [...(await names(mark))].flatMap(([name, styling]) => {
    const label = name.slice(1);
    const files = styling.filter((file) => isOf(file, sheet));
    const [first] = files;
    if (first === undefined || (module?.property && !/^[\w$]+$/.test(label))) return [];
    const more = files.length > 1 ? ` and ${String(files.length - 1)} more` : '';
    return {
      label,
      detail: `${first.slice(first.lastIndexOf('/') + 1)}${more}`,
      edit: { from, to: at, text: label },
    };
  });
}
