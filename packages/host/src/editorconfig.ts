// What the `.editorconfig` files above a file say of it, by the EditorConfig specification (0.17.2,
// spec.editorconfig.org): the files from the file's folder up to one with `root = true`, the closer
// ones over the farther, and in each the sections whose glob matches the file, the later over the
// earlier. Read here, without the `editorconfig` package: it brings four more packages, a WebAssembly
// parser among them, for what's below.

import { readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';

/** What's said of a file, as far as Cerebro uses it: nothing said, or not a value it knows, left out. */
export interface EditorConfig {
  /** The closest `.editorconfig` that says something of the file. */
  file: string;
  indentStyle?: 'tab' | 'space';
  /** `tab`: as wide as a tab. */
  indentSize?: number | 'tab';
  tabWidth?: number;
  endOfLine?: 'lf' | 'crlf' | 'cr';
  trimTrailingWhitespace?: boolean;
  insertFinalNewline?: boolean;
}

/** A section's glob, and its pairs in order, their keys in lower case. */
interface Section {
  glob: string;
  pairs: [string, string][];
}

/** An `.editorconfig`'s text, as its sections; anything that's no header, pair or comment is passed over. */
function parse(text: string): { root: boolean; sections: Section[] } {
  const sections: Section[] = [];
  let root = false;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      sections.push({ glob: line.slice(1, -1), pairs: [] });
      continue;
    }
    const equals = line.indexOf('=');
    if (equals < 0) continue;
    const key = line.slice(0, equals).trim().toLowerCase();
    const value = line.slice(equals + 1).trim();
    const section = sections.at(-1);
    if (section) section.pairs.push([key, value]);
    else if (key === 'root') root = value.toLowerCase() === 'true';
  }
  return { root, sections };
}

const literal = (char: string) => char.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

/** Where the brace opened at `start` closes, and the commas of its own; undefined if it doesn't. */
function braces(glob: string, start: number): { end: number; commas: number[] } | undefined {
  const commas: number[] = [];
  let depth = 0;
  for (let i = start; i < glob.length; i++) {
    const char = glob[i];
    if (char === '\\') i++;
    else if (char === '{') depth++;
    else if (char === ',' && depth === 1) commas.push(i);
    else if (char === '}' && --depth === 0) return { end: i, commas };
  }
  return undefined;
}

/** A glob as a regular expression's source; each `{1..3}` a group, its range added to `ranges`. */
function translate(glob: string, ranges: [number, number][]): string {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i] as string;
    if (char === '\\' && i + 1 < glob.length) {
      source += literal(glob[++i] as string);
    } else if (char === '*') {
      const any = glob[i + 1] === '*';
      while (glob[i + 1] === '*') i++;
      source += any ? '.*' : '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '[' && glob.includes(']', i + 1)) {
      const end = glob.indexOf(']', i + 1);
      const negated = glob[i + 1] === '!';
      // A `-` is a range's, as in the EditorConfig cores, though the specification doesn't say.
      const seq = glob.slice(i + (negated ? 2 : 1), end).replace(/[\\^[]/g, '\\$&');
      source += `[${negated ? '^' : ''}${seq}]`;
      i = end;
    } else if (char === '{') {
      const found = braces(glob, i);
      if (!found) {
        source += '\\{';
        continue;
      }
      const inner = glob.slice(i + 1, found.end);
      const range = /^([+-]?\d+)\.\.([+-]?\d+)$/.exec(inner);
      if (range) {
        ranges.push([Number(range[1]), Number(range[2])]);
        source += '([+-]?\\d+)';
      } else if (found.commas.length === 0) {
        source += `\\{${translate(inner, ranges)}\\}`;
      } else {
        const cuts = [i, ...found.commas, found.end];
        const choices = cuts
          .slice(1)
          .map((cut, n) => translate(glob.slice((cuts[n] as number) + 1, cut), ranges));
        source += `(?:${choices.join('|')})`;
      }
      i = found.end;
    } else {
      source += literal(char);
    }
  }
  return source;
}

/** Whether a section's glob matches the file at `path`, from the `.editorconfig`'s folder, by `/`. */
export function globMatches(glob: string, path: string): boolean {
  // One with a slash, but in brackets, is from the folder; one without matches at any depth.
  const anchored = glob.replace(/\[[^\]]*\]/g, '').includes('/');
  const ranges: [number, number][] = [];
  const source = translate(anchored ? glob.replace(/^\//, '') : glob, ranges);
  let expression: RegExp;
  try {
    expression = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}$`, 's');
  } catch {
    // Not a pattern (`[z-a]`): matches nothing.
    return false;
  }
  const match = expression.exec(path);
  return (
    match !== null &&
    ranges.every(([from, to], i) => {
      const number = match[i + 1];
      return number === undefined || (Number(number) >= from && Number(number) <= to);
    })
  );
}

const oneOf = <T extends string>(values: readonly T[], value: string | undefined) =>
  values.find((one) => one === value);

/** A width in columns; undefined for what isn't one, or no sensible one. */
const columns = (value: string | undefined) =>
  value !== undefined && /^[1-9]\d?$/.test(value) ? Number(value) : undefined;

const truth = (value: string | undefined) =>
  value === 'true' ? true : value === 'false' ? false : undefined;

/** What the `.editorconfig` files above the file at `path` say of it; null when they say nothing. */
export async function editorConfigOf(path: string): Promise<EditorConfig | null> {
  const found: { file: string; pairs: [string, string][] }[] = [];
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    const file = join(folder, '.editorconfig');
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text !== undefined) {
      const { root, sections } = parse(text);
      const from = relative(folder, path).split(sep).join('/');
      const pairs = sections
        .filter(({ glob }) => globMatches(glob, from))
        .flatMap((section) => section.pairs);
      if (pairs.length > 0) found.push({ file, pairs });
      if (root) break;
    }
    if (dirname(folder) === folder) break;
  }
  const closest = found[0];
  if (!closest) return null;
  const said = new Map<string, string>();
  for (const { pairs } of found.reverse()) {
    for (const [key, value] of pairs) said.set(key, value.toLowerCase());
  }
  // `unset` is no value of any of them: what an earlier pair said is gone.
  const size = said.get('indent_size');
  const all = {
    indentStyle: oneOf(['tab', 'space'], said.get('indent_style')),
    indentSize: oneOf(['tab'], size) ?? columns(size),
    tabWidth: columns(said.get('tab_width')),
    endOfLine: oneOf(['lf', 'crlf', 'cr'], said.get('end_of_line')),
    trimTrailingWhitespace: truth(said.get('trim_trailing_whitespace')),
    insertFinalNewline: truth(said.get('insert_final_newline')),
  };
  const known = Object.entries(all).filter(([, value]) => value !== undefined);
  return { file: closest.file, ...(Object.fromEntries(known) as Omit<EditorConfig, 'file'>) };
}
