// The CSS inside an HTML file: its `<style>` elements and `style` attributes, as a style sheet of
// the file's own shape, so the CSS service's answers are at the file's own places. As VS Code's HTML
// server does it (`embeddedSupport`): everything else is blank, and an attribute's a rule of its own.

import type { LanguageService as HTMLService } from 'vscode-html-languageservice';
// From its own file: Node doesn't find it among the package's names, which pass it on.
import { TokenType } from 'vscode-html-languageservice/lib/umd/htmlLanguageTypes.js';
import { TextDocument, type Position } from 'vscode-languageserver-textdocument';

/** What starts and ends the rule an attribute's declarations are in, over its name and its quote. */
const RULE = '__{';
const END = '}';

/** A template's marks: what's written isn't the CSS there'll be. */
const TEMPLATE = /\{\{|\{%|<[%?]|\$\{/;

interface Region {
  start: number;
  end: number;
  attribute: boolean;
}

export interface Styles {
  /** The CSS, in the file's places. */
  sheet: TextDocument;
  /** Whether a place in the file is in its CSS. */
  has: (position: Position) => boolean;
}

/** Where the CSS is in an HTML file's text. */
function regionsOf(html: HTMLService, text: string): Region[] {
  const regions: Region[] = [];
  const scanner = html.createScanner(text);
  let attribute = '';
  // A `<style type="text/less">` isn't CSS.
  let css = true;
  for (let token = scanner.scan(); token !== TokenType.EOS; token = scanner.scan()) {
    const start = scanner.getTokenOffset();
    const end = scanner.getTokenEnd();
    if (token === TokenType.StartTag) {
      css = true;
      attribute = '';
    } else if (token === TokenType.AttributeName) attribute = scanner.getTokenText().toLowerCase();
    else if (token === TokenType.AttributeValue) {
      const value = scanner.getTokenText();
      const quoted = /^(["'])[^]*\1$/.test(value) && value.length > 1;
      const inner = quoted ? value.slice(1, -1) : value;
      if (attribute === 'type' || attribute === 'lang') css = /^(text\/)?css$/i.test(inner);
      // One with an entity is read as text, its places not the text's.
      if (attribute === 'style' && quoted && !inner.includes('&')) {
        regions.push({ start: start + 1, end: end - 1, attribute: true });
      }
    } else if (token === TokenType.Styles && css) regions.push({ start, end, attribute: false });
  }
  return regions.filter(({ start, end }) => !TEMPLATE.test(text.slice(start, end)));
}

/** An HTML file's CSS; undefined when it has none. */
export function stylesIn(html: HTMLService, document: TextDocument): Styles | undefined {
  const text = document.getText();
  const regions = regionsOf(html, text);
  if (regions.length === 0) return undefined;
  let sheet = '';
  for (const { start, end, attribute } of regions) {
    const before = text.slice(sheet.length, start).replace(/[^\r\n]/g, ' ');
    sheet += attribute ? before.slice(0, -RULE.length) + RULE : before;
    sheet += text.slice(start, end) + (attribute ? END : '');
  }
  return {
    sheet: TextDocument.create(document.uri, 'css', document.version, sheet),
    has: (position) => {
      const offset = document.offsetAt(position);
      return regions.some(({ start, end }) => start <= offset && offset <= end);
    },
  };
}
