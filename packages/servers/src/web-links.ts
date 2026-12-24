// The files a page or a style sheet links to: a page's `src`s, `srcset`s and `href`s, and its CSS's
// and a style sheet's `url()`s, imports and what its classes are composed from. Where each goes, and how it's written once files have moved.
//
// Files are named here by their address's path: `/` between folders, on Windows too.

import { posix as paths } from 'node:path';
import type { LanguageService as CSSService } from 'vscode-css-languageservice';
import type { LanguageService as HTMLService } from 'vscode-html-languageservice';
import type { Range, TextEdit } from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { regionsIn } from './html-regions.js';
import { stylesIn } from './html-styles.js';

export interface Link {
  /** Where its path is in the text: without quotes, or what's after a `?` or a `#`. */
  range: Range;
  /** The path as it's written. */
  path: string;
}

/** Sass's and Less's files, which imports may name without the extension. */
const PREPROCESSED = /\.(scss|less)$/;

/** The links to files at these places. */
function linksAt(document: TextDocument, ranges: readonly Range[]): Link[] {
  return ranges.flatMap((range) => {
    const text = document.getText(range);
    const start = /^['"]?/.exec(text)?.[0].length as number;
    // Not one with a scheme (`https:`, `sass:`), another host's, a bundler's module, or one worked
    // out as it's compiled, or by a template.
    const path = /^[^?#'"]*/.exec(text.slice(start))?.[0] as string;
    if (path === '' || /[{}\r\n]/.test(text) || /^([a-z][\w+.-]*:|\/\/|~)/i.test(path)) return [];
    const at = document.offsetAt(range.start) + start;
    return [
      {
        range: { start: document.positionAt(at), end: document.positionAt(at + path.length) },
        path,
      },
    ];
  });
}

/** Where the text between two offsets is. */
const rangeOf = (document: TextDocument, start: number, end: number): Range => ({
  start: document.positionAt(start),
  end: document.positionAt(end),
});

/** An image of a `srcset`, and what it's for (`2x`, `640w`): its commas are its address's own. */
const IMAGE = /[\s,]*(\S*[^\s,])(?:\s[^,]*)?/dg;

/** Where a page's `srcset`s have their images, which the library doesn't look in. */
function srcsets(html: HTMLService, document: TextDocument): Range[] {
  const text = document.getText();
  // As the library's links.
  if (/<base\s[^>]*href/i.test(text)) return [];
  return regionsIn(html, text, { attributes: /^(image)?srcset$/ }).flatMap(({ start, end }) =>
    [...text.slice(start, end).matchAll(IMAGE)].map(({ indices }) => {
      const [from, to] = (indices as RegExpIndicesArray)[1] as [number, number];
      return rangeOf(document, start + from, start + to);
    }),
  );
}

/** The links to files in a page's own tags. */
export const pageLinks = (html: HTMLService, document: TextDocument): Link[] =>
  linksAt(document, [
    ...html
      .findDocumentLinks(document, {
        // Under a `<base>`, a link doesn't go by where the page is.
        resolveReference: (ref, base) => (base === document.uri ? ref : undefined),
      })
      .map(({ range }) => range),
    ...srcsets(html, document),
  ]);

/** What a CSS module's class is composed from: `composes: a b from './c.css'`. */
const COMPOSED = /[\s;{]composes\s*:[^;{}]*\sfrom\s+("[^"\n]*"|'[^'\n]*')/dg;

/** Where a style sheet's classes are composed from other files', which the library doesn't know. */
function composed(sheet: TextDocument): Range[] {
  const text = sheet.getText().replace(/\/\*[^]*?\*\//g, (comment) => ' '.repeat(comment.length));
  return [...text.matchAll(COMPOSED)].map(({ indices }) => {
    const [from, to] = (indices as RegExpIndicesArray)[1] as [number, number];
    return rangeOf(sheet, from, to);
  });
}

/** The links to files in a page, its CSS's too, or, with its language's library, in a style sheet. */
export function linksIn(
  document: TextDocument,
  { html, css, sheet }: { html: HTMLService; css: CSSService; sheet: CSSService | undefined },
): Link[] {
  const inSheet = (service: CSSService, of: TextDocument) =>
    linksAt(document, [
      ...service
        .findDocumentLinks(of, service.parseStylesheet(of), { resolveReference: (ref) => ref })
        .map(({ range }) => range),
      ...composed(of),
    ]);
  if (sheet) return inSheet(sheet, document);
  const styles = stylesIn(html, document);
  return [...pageLinks(html, document), ...(styles ? inSheet(css, styles.sheet) : [])];
}

/** A path as it's written in a link, read. */
const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** A path written in a link: what would end it there, or be read as something else, escaped. */
const encoded = (path: string) =>
  path.replace(
    /[\s%?#"'()<>\\]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  );

/** The files a path in a style sheet may mean, the first there: Sass's partials and folders too. */
function* meant(path: string, from: string): Generator<string> {
  yield path;
  const extension = PREPROCESSED.exec(from)?.[0];
  if (!extension) return;
  yield path + extension;
  if (extension === '.less') return;
  const partial = paths.join(paths.dirname(path), `_${paths.basename(path)}`);
  yield* [partial, partial + extension, `${path}/_index.scss`, `${path}/index.scss`, `${path}.css`];
}

/** The folders a file's in, the nearest first, up to `within`. */
function above(from: string, within: string): string[] {
  const folders = [paths.dirname(from)];
  for (let at = paths.dirname(from); at.length > within.length;) {
    at = paths.dirname(at);
    folders.push(at);
  }
  return folders;
}

/**
 * The file a link goes to, from the file it's in, and the folder it's from; undefined for one to no
 * file there. One from the root (`/`) is from the nearest folder above that has it: which one the
 * site is served from, the files don't say.
 */
export async function linked(
  link: string,
  from: string,
  within: string,
  isFile: (path: string) => Promise<boolean>,
): Promise<{ target: string; root: string } | undefined> {
  const path = decoded(link);
  for (const folder of path.startsWith('/') ? above(from, within) : [paths.dirname(from)]) {
    for (const target of meant(paths.join(folder, path), from)) {
      if (await isFile(target)) return { target, root: folder };
    }
  }
  return undefined;
}

/**
 * Whether a link that goes to no file is a mistake. Not one from the root, which a server may answer
 * from anywhere; nor one without an extension, as an app's route is; nor one into a package that a
 * bundler looks up, or by an alias it has for a folder (`@/a.png`). Sass's and Less's aren't told: theirs are from the style sheet they make.
 */
export async function broken(
  link: string,
  from: string,
  within: string,
  isThere: (path: string) => Promise<boolean>,
): Promise<boolean> {
  if (PREPROCESSED.test(from) || link.startsWith('/') || !/\.[a-z]\w*$/i.test(link)) return false;
  const [first] = decoded(link).split('/') as [string];
  if (first.startsWith('.')) return true;
  if (first.startsWith('@')) return false;
  for (const folder of above(from, within)) {
    if (await isThere(paths.join(folder, 'node_modules', first))) return false;
  }
  return true;
}

/** Where the file a link goes to (from the folder `root`), and the file it's in, are and will be. */
export interface Move {
  target: string;
  root: string;
  toTarget: string;
  from: string;
  toFrom: string;
}

/** How a link is written once the files have moved: as it was, but for where it goes. */
export function relinked(link: string, { target, root, toTarget, from, toFrom }: Move): string {
  const path = decoded(link);
  // What was left out of its file's name, or its folder's `_index.scss`, is left out again.
  let file = toTarget;
  const named = paths.basename(path);
  if (paths.basename(target) !== named) {
    const extension = paths.extname(target);
    const index = /^_?index\.scss$/;
    if (index.test(paths.basename(target)) && !/^_?index/.test(named)) {
      if (index.test(paths.basename(file))) file = paths.dirname(file);
    } else {
      if (!named.endsWith(extension) && file.endsWith(extension)) {
        file = file.slice(0, -extension.length);
      }
      if (!named.startsWith('_') && paths.basename(file).startsWith('_')) {
        file = paths.join(paths.dirname(file), paths.basename(file).slice(1));
      }
    }
  }
  if (path.startsWith('/')) {
    // From the folder it was from, or from that folder's new place, when both moved with it.
    const together = from !== toFrom && file.endsWith(path);
    if (together || !file.startsWith(`${root}/`)) return link;
    const now = file.slice(root.length);
    return now === path ? link : encoded(now);
  }
  const now = paths.relative(paths.dirname(toFrom), file);
  // Nothing changes for one that goes to the same place, however it's written (`a/../b.css`).
  if (now === paths.relative(paths.dirname(from), paths.join(paths.dirname(from), path)))
    return link;
  return encoded(path.startsWith('./') && !now.startsWith('../') ? `./${now}` : now);
}

/** How a file's links change as files move (`moves`, from and to), it among them or not. */
export async function movedLinks(
  links: readonly Link[],
  from: string,
  within: string,
  moves: ReadonlyMap<string, string>,
  isFile: (path: string) => Promise<boolean>,
): Promise<TextEdit[]> {
  const edits: TextEdit[] = [];
  for (const { range, path } of links) {
    const found = await linked(path, from, within, isFile);
    if (!found) continue;
    const toTarget = moves.get(found.target) ?? found.target;
    const toFrom = moves.get(from) ?? from;
    const newText = relinked(path, { ...found, toTarget, from, toFrom });
    if (newText !== path) edits.push({ range, newText });
  }
  return edits;
}
