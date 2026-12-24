// The parts of an HTML file in another language: an element's text, and attributes' values. As VS
// Code's HTML server does it (`embeddedSupport`), that language's service is given the file with all
// else blank, so its answers are at the file's own places.

import type { LanguageService as HTMLService } from 'vscode-html-languageservice';
// From its own file: Node doesn't find it among the package's names, which pass it on.
import { TokenType } from 'vscode-html-languageservice/lib/umd/htmlLanguageTypes.js';

/** A template's marks: what's written isn't the code there'll be. */
const TEMPLATE = /\{\{|\{%|<[%?]|\$\{/;

export interface Region {
  start: number;
  end: number;
  /** The attribute whose value it is; none for an element's text. */
  attribute?: string;
  /** An element's `type`, or its `lang`; none when it says neither. */
  type?: string;
}

/** What's in the language looked for. */
export interface Wanted {
  /** The token its elements' text is, and the `type`s, and `lang`s, of those that are; if any is. */
  element?: { text: TokenType; types: RegExp };
  /** The attributes whose values are. */
  attributes: RegExp;
  /** What a region with it is left out for, besides a template's marks. */
  not?: RegExp;
}

/** Where an HTML file's text is in another language, in order. */
export function regionsIn(html: HTMLService, text: string, wanted: Wanted): Region[] {
  const regions: Region[] = [];
  const scanner = html.createScanner(text);
  let attribute = '';
  let type: string | undefined;
  for (let token = scanner.scan(); token !== TokenType.EOS; token = scanner.scan()) {
    const start = scanner.getTokenOffset();
    const end = scanner.getTokenEnd();
    if (token === TokenType.StartTag) {
      type = undefined;
      attribute = '';
    } else if (token === TokenType.AttributeName) attribute = scanner.getTokenText().toLowerCase();
    else if (token === TokenType.AttributeValue) {
      const value = scanner.getTokenText();
      const quoted = /^(["'])[^]*\1$/.test(value) && value.length > 1;
      const inner = quoted ? value.slice(1, -1) : value;
      if (attribute === 'type' || attribute === 'lang') type = inner;
      // One with an entity is read as text, its places not the text's.
      if (wanted.attributes.test(attribute) && quoted && !inner.includes('&')) {
        regions.push({ start: start + 1, end: end - 1, attribute });
      }
    } else if (
      token === wanted.element?.text &&
      (type === undefined || wanted.element.types.test(type))
    ) {
      regions.push({ start, end, ...(type === undefined ? {} : { type }) });
    }
  }
  return regions.filter(({ start, end }) => {
    const inner = text.slice(start, end);
    return !TEMPLATE.test(inner) && !wanted.not?.test(inner);
  });
}

/**
 * The regions' text with all else blank, each region after `before` and followed by `after`, which
 * go over what's around it.
 */
export function blanked(
  text: string,
  regions: readonly Region[],
  around: (region: Region) => { before: string; after: string },
): string {
  let shown = '';
  for (const region of regions) {
    const { before, after } = around(region);
    const blank = text.slice(shown.length, region.start).replace(/[^\r\n]/g, ' ');
    shown += blank.slice(0, blank.length - before.length) + before;
    shown += text.slice(region.start, region.end) + after;
  }
  return shown;
}
