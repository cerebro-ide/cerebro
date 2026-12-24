// The CSS inside an HTML file: its `<style>` elements and `style` attributes, as a style sheet of
// the file's own shape (html-regions.ts), an attribute's declarations a rule of their own.

import type { LanguageService as HTMLService } from 'vscode-html-languageservice';
import { TokenType } from 'vscode-html-languageservice/lib/umd/htmlLanguageTypes.js';
import { TextDocument, type Position } from 'vscode-languageserver-textdocument';
import { blanked, regionsIn } from './html-regions.js';

export interface Styles {
  /** The CSS, in the file's places. */
  sheet: TextDocument;
  /** Whether a place in the file is in its CSS. */
  has: (position: Position) => boolean;
}

/** An HTML file's CSS; undefined when it has none. */
export function stylesIn(html: HTMLService, document: TextDocument): Styles | undefined {
  const text = document.getText();
  const regions = regionsIn(html, text, {
    // A `<style type="text/less">` isn't CSS.
    element: { text: TokenType.Styles, types: /^(text\/)?css$/i },
    attributes: /^style$/,
  });
  if (regions.length === 0) return undefined;
  // What starts and ends an attribute's rule goes over its name and its quote.
  const sheet = blanked(text, regions, ({ attribute }) =>
    attribute === undefined ? { before: '', after: '' } : { before: '__{', after: '}' },
  );
  return {
    sheet: TextDocument.create(document.uri, 'css', document.version, sheet),
    has: (position) => {
      const offset = document.offsetAt(position);
      return regions.some(({ start, end }) => start <= offset && offset <= end);
    },
  };
}
