// How a comment can be put on a line of its own in JavaScript, TypeScript or a style sheet, by the
// file's tree: a line within an element's children takes one in braces, and one within a string none.

import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { languageFor } from './languages.js';
import { parsed } from './parsed.js';

/** What says how a place reads, the innermost first. */
const PLACES: Readonly<Record<string, 'code' | 'jsx' | 'text'>> = {
  JSXEscape: 'code',
  Interpolation: 'code',
  JSXOpenTag: 'code',
  JSXSelfClosingTag: 'code',
  JSXCloseTag: 'code',
  JSXElement: 'jsx',
  JSXAttributeValue: 'text',
  TemplateString: 'text',
  String: 'text',
  BlockComment: 'text',
  // A style sheet's.
  Comment: 'text',
  StringLiteral: 'text',
};

/**
 * How a comment is put before the line that starts at `pos`: as code's (`// …`), or in braces among
 * an element's children (`{/* … *\/}`), or a style sheet's (`/* … *\/`). None where it would be part of a text or of a comment, or in
 * another language.
 */
export function commentPlace(
  path: string,
  text: string,
  pos: number,
): 'code' | 'jsx' | 'style' | undefined {
  const language = languageFor(path);
  if (!language) return undefined;
  const tree = syntaxTree(parsed(EditorState.create({ doc: text, extensions: [language] })));
  const within = { Script: 'code', StyleSheet: 'style' } as const;
  const { name } = tree.topNode;
  if (!(name in within)) return undefined;
  for (let node = tree.resolveInner(pos, 0); node.parent; node = node.parent) {
    const place = PLACES[node.name];
    if (place) return place === 'text' ? undefined : place;
  }
  return within[name as keyof typeof within];
}
