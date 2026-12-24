// Find in Files: ripgrep over a folder, as IntelliJ's options have it (match case, words, regular
// expression). Like IntelliJ, it searches hidden files too, but not what .gitignore leaves out or
// git's own folder. ripgrep comes from @vscode/ripgrep, which ships its binary as a package per
// platform.

import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { rgPath } from '@vscode/ripgrep';
import { decodeFile } from './encoding.js';
import { MAX_FILE_SIZE, readTextFile, toSlashes } from './files.js';

export interface TextSearch {
  query: string;
  /** Default: off, as IntelliJ's. */
  matchCase?: boolean;
  /** Only whole words. Default: off. */
  words?: boolean;
  /** The query is a regular expression (ripgrep's syntax). Default: off. */
  regex?: boolean;
  /**
   * Only files these masks match, as IntelliJ's File mask: `*.ts`; one that starts with `!` leaves
   * files out. gitignore's syntax: a mask without `/` matches a file's name in any folder.
   */
  masks?: readonly string[];
  /**
   * What each match would be replaced with, for Replace in Files: ripgrep's `--replace`, so with a
   * regular expression `$1` is its first group (literal otherwise). Lines are then given whole, not
   * cut, so every match on them is there to replace.
   */
  replace?: string;
  /** The most lines found before the search stops. Default: LIMIT. */
  limit?: number;
}

/** A line with matches. */
export interface TextMatch {
  /** The file's path, the folder's and the file's within it with `/`, as git writes paths. */
  path: string;
  /** Zero-based. */
  line: number;
  /** The line's text, without its line break; long lines are cut. */
  text: string;
  /** Each match, as UTF-16 offsets into the text: from, to. */
  ranges: [number, number][];
  /** What each match would be replaced with, in the same order; only when asked (`replace`). */
  replacements?: string[];
}

export interface TextResults {
  matches: TextMatch[];
  /** Whether the search stopped at its limit, with more to find. */
  limited: boolean;
}

/** The most lines a search finds by default: more is of no use in a list. */
export const LIMIT = 1000;

/** Lines longer than this, in bytes, are cut (minified files). */
const MAX_COLUMNS = 1000;

/** A bad query: ripgrep couldn't read the pattern. */
export class BadQuery extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadQuery';
  }
}

/** What ripgrep gives of a file: its text, or its bytes, in base64, where they aren't UTF-8. */
interface RgText {
  text?: string;
  bytes?: string;
}

interface RgMatch {
  type: string;
  data: {
    path: RgText;
    lines: RgText;
    line_number: number;
    submatches: { start: number; end: number; replacement?: RgText }[];
  };
}

/** What ripgrep gives, as text: its bytes read as the editor reads the file's. */
const textOf = ({ text, bytes = '' }: RgText): string =>
  text ?? decodeFile(Buffer.from(bytes, 'base64')).text;

/** ripgrep's arguments for a search. */
export function rgArguments(search: TextSearch): string[] {
  return [
    '--json',
    '--no-config',
    '--hidden',
    '--glob=!.git',
    ...(search.masks ?? []).map((mask) => `--glob=${mask}`),
    `--max-filesize=${String(MAX_FILE_SIZE)}`,
    ...(search.replace === undefined
      ? [`--max-columns=${String(MAX_COLUMNS)}`, '--max-columns-preview']
      : // Without a regular expression, `$` is no group: written as ripgrep's `$$`.
        [`--replace=${search.regex ? search.replace : search.replace.replaceAll('$', '$$$$')}`]),
    ...(search.regex ? [] : ['--fixed-strings']),
    search.matchCase ? '--case-sensitive' : '--ignore-case',
    ...(search.words ? ['--word-regexp'] : []),
    '--',
    search.query,
  ];
}

/** A match ripgrep printed, as a line with its ranges; undefined in a file whose path isn't UTF-8. */
export function toMatch(folder: string, data: RgMatch['data']): TextMatch | undefined {
  const { path, lines } = data;
  if (path.text === undefined) return undefined;
  const text = textOf(lines).replace(/\r?\n$/, '');
  // ripgrep's offsets are in bytes: a line that isn't UTF-8 has one for each character.
  const as = lines.text === undefined ? 'latin1' : 'utf8';
  const bytes = Buffer.from(text, as);
  const utf16 = (offset: number) => bytes.subarray(0, offset).toString(as).length;
  const submatches = data.submatches.filter((s) => s.start <= bytes.length);
  const replaced = submatches.map((s) => s.replacement && textOf(s.replacement));
  return {
    path: `${toSlashes(folder).replace(/\/+$/, '')}/${toSlashes(path.text)}`,
    line: data.line_number - 1,
    text,
    ranges: submatches.map((s): [number, number] => [utf16(s.start), utf16(s.end)]),
    ...(replaced[0] === undefined ? {} : { replacements: replaced as string[] }),
  };
}

/** Orders lines found by path, then line. */
export function byPlace(a: TextMatch, b: TextMatch): number {
  if (a.path === b.path) return a.line - b.line;
  return a.path < b.path ? -1 : 1;
}

/**
 * Searches the files in `folder` for a text; the lines found, sorted by path and line. Aborted
 * (`signal`), it stops ripgrep and answers with what it found so far, as stopped early. A folder
 * that isn't there is a bad query: Find in Files' Directory is typed.
 */
export async function searchText(
  folder: string,
  search: TextSearch,
  rg = rgPath,
  signal?: AbortSignal,
): Promise<TextResults> {
  const limit = search.limit ?? LIMIT;
  const found = await stat(folder).catch(() => undefined);
  if (!found?.isDirectory()) throw new BadQuery(`No such folder: ${folder}`);
  // Aborted while the folder was looked at: nothing searched.
  if (signal?.aborted) return { matches: [], limited: true };
  return new Promise((resolve, reject) => {
    const child = spawn(rg, rgArguments(search), {
      cwd: folder,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const matches: TextMatch[] = [];
    let limited = false;
    let errors = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      errors += chunk;
    });
    const lines = createInterface({ input: child.stdout });
    const onLine = (line: string) => {
      const message = JSON.parse(line) as RgMatch;
      if (message.type !== 'match') return;
      const match = toMatch(folder, message.data);
      if (!match) return;
      if (matches.length === limit) {
        limited = true;
        // Lines already read may still come, as many as ripgrep's output happened to hold.
        lines.off('line', onLine);
        child.kill();
        return;
      }
      matches.push(match);
    };
    lines.on('line', onLine);
    signal?.addEventListener(
      'abort',
      () => {
        limited = true;
        lines.off('line', onLine);
        child.kill();
      },
      { once: true },
    );
    child.on('error', reject);
    // Done once ripgrep has exited and every line it printed was read, in either order.
    const exited = new Promise<number | null>((done) => {
      child.on('exit', done);
    });
    const read = new Promise<void>((done) => {
      lines.on('close', done);
    });
    void Promise.all([exited, read]).then(([code]) => {
      // 0: found; 1: nothing found; 2: an error, which may come with what was found (an unreadable
      // file among others). Killed at the limit, or aborted: no code.
      if (code === 2 && matches.length === 0) {
        reject(new BadQuery(errors.trim() || 'The search failed'));
        return;
      }
      matches.sort(byPlace);
      resolve({ matches, limited });
    });
  });
}

/** The files that may have TODOs, with their texts. */
export interface TodoFiles {
  files: { path: string; text: string }[];
  /** Whether the search stopped at its limit, with more to find. */
  limited: boolean;
}

/** The most lines with a TODO's word looked for: more is of no use in a list. */
const TODO_LIMIT = 10_000;

/**
 * The files in a folder with any of `words` in them, in either case, by path, for the UI to find
 * which are in comments: it has the languages' parsers.
 */
export async function todoFiles(
  folder: string,
  words: readonly string[],
  rg?: string,
): Promise<TodoFiles> {
  if (words.length === 0) return { files: [], limited: false };
  const any = words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|');
  const { matches, limited } = await searchText(
    folder,
    { query: `\\b(${any})\\b`, regex: true, limit: TODO_LIMIT },
    rg,
  );
  const files: TodoFiles['files'] = [];
  for (const path of new Set(matches.map((match) => match.path))) {
    try {
      files.push({ path, text: await readTextFile(path) });
    } catch {
      // Gone since, or binary.
    }
  }
  return { files, limited };
}
