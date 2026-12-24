// The JavaScript inside an HTML file: its `<script>` elements and event handlers (`onclick`), as a
// script of the file's own shape (html-regions.ts), which TypeScript's server takes under the
// file's own name (measured, 7.0.2).

import { posix as paths } from 'node:path';
import { getLanguageService } from 'vscode-html-languageservice';
import { TokenType } from 'vscode-html-languageservice/lib/umd/htmlLanguageTypes.js';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { isFile, pathOf } from './addresses.js';
import type { Embedded } from './index.js';
import { blanked, regionsIn } from './html-regions.js';
import { linked, pageLinks } from './web-links.js';

const html = getLanguageService();

/** "A 'return' statement can only be used within a function body." */
const RETURN_OUTSIDE = '1108';

/**
 * The scripts a page loads (`<script src>`), as imports from it: those there, by a path from the page
 * or from its root (`linked`).
 */
export async function scriptsOf(path: string, text: string): Promise<string[]> {
  const uri = URI.file(path);
  const document = TextDocument.create(uri.toString(), 'html', 1, text);
  const page = html.parseHTMLDocument(document);
  const from = pathOf(document.uri);
  const found = await Promise.all(
    pageLinks(html, document)
      .filter(({ range }) => page.findNodeAt(document.offsetAt(range.start)).tag === 'script')
      .map((link) => linked(link.path, from, '/', isFile)),
  );
  return found
    .filter((script) => script !== undefined)
    .map(({ target }) => `./${paths.relative(paths.dirname(from), target)}`);
}

/**
 * An HTML file's JavaScript; undefined when it has none. `loaded` are the scripts it loads, whose
 * names it may use.
 */
export function scriptsIn(text: string, loaded: readonly string[] = []): Embedded | undefined {
  const regions = regionsIn(html, text, {
    element: {
      text: TokenType.Script,
      // Not JSON, a template's or an import map.
      types: /^(|module|(text|application)\/(x-)?(java|ecma)script)$/i,
    },
    attributes: /^on[a-z]+$/,
    // Hidden from browsers that knew no scripts: a comment that's none to TypeScript.
    not: /^\s*<!--/,
  });
  if (regions.length === 0) return undefined;
  // For its offsets alone.
  const document = TextDocument.create('', 'html', 1, text);
  const regionAt = ({ line, column }: { line: number; column: number }) => {
    const offset = document.offsetAt({ line, character: column });
    return regions.find(({ start, end }) => start <= offset && offset <= end);
  };
  // What a classic script declares, another may use.
  const classic = !regions.some(({ type }) => type?.toLowerCase() === 'module');
  return {
    // A handler is a block of its own, over its attribute's `="` and quote. Each script ends its
    // last statement. A module, so another page's names aren't this one's: TypeScript's server has
    // the pages open in one project, where a name in both had two definitions (measured). What it
    // loads is imported after it, so no place moves: a classic script's names are then known
    // (measured), and none is taken from a module, as in a browser.
    text: `${blanked(text, regions, ({ attribute }) =>
      attribute === undefined ? { before: '', after: ';' } : { before: ';{', after: '}' },
    )}\nexport{}${loaded.map((script) => `;import ${JSON.stringify(script)}`).join('')}`,
    has: (place) => regionAt(place) !== undefined,
    shows: ({ from, to, code, unused, deprecated }) => {
      const region = regionAt(from);
      if (!region || (unused && classic)) return false;
      if (region.attribute === undefined) return true;
      // A handler is a function's body, given its event.
      const event =
        text.slice(
          document.offsetAt({ line: from.line, character: from.column }),
          document.offsetAt({ line: to.line, character: to.column }),
        ) === 'event';
      return code !== RETURN_OUTSIDE && !(deprecated && event);
    },
  };
}
