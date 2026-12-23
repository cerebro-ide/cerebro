// The editor's highlight style as classes and the rules that colour them, for code drawn outside an
// editor (whose classes live in its shadow root): Markdown's code blocks, Recent Locations' lines.

import { tagHighlighter, type Highlighter } from '@lezer/highlight';
import { highlight } from './editor.js';

/** A rule of an editor's theme as a style sheet has it: its properties are in camel case there. */
export function cssRule(selector: string, style: object): string {
  const declarations = Object.entries(style).map(
    ([key, value]) => `${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${String(value)};`,
  );
  return `${selector} { ${declarations.join(' ')} }`;
}

/** The editor's highlight style, as classes and the rules that colour them. */
export function codeColours(): { highlighter: Highlighter; rules: string } {
  const rules: string[] = [];
  const highlighter = tagHighlighter(
    highlight.specs.map(({ tag, ...style }, index) => {
      const name = `cerebro-code-${String(index)}`;
      // Its rules are a colour and a weight.
      rules.push(cssRule(`.${name}`, style));
      return { tag, class: name };
    }),
  );
  return { highlighter, rules: rules.join('\n') };
}
