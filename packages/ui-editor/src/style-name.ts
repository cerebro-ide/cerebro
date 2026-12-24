// The class or id a JSX attribute names, whole: `btn-main`, not a word between its hyphens, as
// Go to Declaration takes it; and a CSS module's, taken by a string (`styles['btn-main']`). In HTML and CSS the languages' own words are whole already.

import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

const TEXTS = ['JSXAttributeValue', 'String', 'TemplateString'];

/**
 * The class or id at a place in JSX's `class`, `className` or `id`, a string within braces too; or
 * what a string takes from an object.
 */
function styleNameAt(state: EditorState, pos: number): { from: number; to: number } | undefined {
  const text = syntaxTree(state).resolveInner(pos, 1);
  if (!TEXTS.includes(text.name)) return undefined;
  if (text.parent?.name !== 'MemberExpression') {
    let attribute = text.parent;
    while (attribute && attribute.name !== 'JSXAttribute') attribute = attribute.parent;
    const name = attribute?.getChild('JSXIdentifier');
    if (!name || !/^(class(Name)?|id)$/.test(state.sliceDoc(name.from, name.to))) return undefined;
  }
  const line = state.doc.lineAt(pos);
  for (const found of line.text.matchAll(/[\w-]+/g)) {
    const from = line.from + found.index;
    const to = from + found[0].length;
    if (from <= pos && pos <= to) return { from, to };
  }
  return undefined;
}

/** What a symbol at a place is called by: a style's name whole, or the word. */
export const symbolAt = (
  state: EditorState,
  pos: number,
): { from: number; to: number } | undefined =>
  styleNameAt(state, pos) ?? state.wordAt(pos) ?? undefined;
