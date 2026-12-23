// Lines of a file drawn as code, highlighted as the editor highlights them; and with their numbers,
// Recent Locations' rows, as IntelliJ's (`RecentLocationsRenderer`, read from its source).

import { highlightCode, type Highlighter } from '@lezer/highlight';
import { codeColours } from './colours.js';
import { fileLanguage } from './languages.js';

/** The editor's colours as classes, their rules added to the document the first time. */
let colours: Highlighter | undefined;
function highlighter(): Highlighter {
  if (colours) return colours;
  const { highlighter, rules } = codeColours();
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(rules);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  colours = highlighter;
  return highlighter;
}

/**
 * Lines `first` to `last` (zero-based, both in the text, both drawn; all of them, not said) of a
 * file's text as code, its language by its path; plain for one without.
 */
export function codeLines(
  path: string,
  text: string,
  first = 0,
  last = Infinity,
): DocumentFragment[] {
  const lines = text.split('\n').slice(0, last + 1);
  const language = fileLanguage(path);
  if (!language) {
    return lines.slice(first).map((line) => {
      const code = document.createDocumentFragment();
      code.append(line);
      return code;
    });
  }
  const lengthOf = (some: string[]) => some.reduce((at, line) => at + line.length + 1, 0);
  const from = lengthOf(lines.slice(0, first));
  const to = lengthOf(lines) - 1;
  let code = document.createDocumentFragment();
  const drawn = [code];
  highlightCode(
    text,
    language.parser.parse(text),
    highlighter(),
    (part, classes) => {
      if (!classes) {
        code.append(part);
        return;
      }
      const span = document.createElement('span');
      span.textContent = part;
      span.className = classes;
      code.append(span);
    },
    () => {
      code = document.createDocumentFragment();
      drawn.push(code);
    },
    from,
    Math.max(from, to),
  );
  return drawn;
}

/** Lines `first` to `last` of a file's text, as `codeLines` draws them, each with its number. */
export function codeSnippet(path: string, text: string, first: number, last: number): HTMLElement {
  const snippet = document.createElement('div');
  snippet.className = 'cerebro-snippet';
  codeLines(path, text, first, last).forEach((line, index) => {
    const row = document.createElement('div');
    row.className = 'cerebro-snippet__line';
    const gutter = document.createElement('span');
    gutter.className = 'cerebro-snippet__number';
    gutter.textContent = String(first + index + 1);
    const code = document.createElement('span');
    code.className = 'cerebro-snippet__code';
    code.append(line);
    row.append(gutter, code);
    snippet.append(row);
  });
  return snippet;
}
