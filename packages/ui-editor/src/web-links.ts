// Web addresses in the text (a comment's, a string's, a Markdown link's): Go to Declaration opens
// one, as WebStorm's, and it shows as a link with the click's modifiers held (`usages.ts`).

import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { OpenLink } from './documentation.js';

/** One as far as it's written: not into what's put in a template (`https://a.dev/${page}`). */
const ADDRESS = /https?:\/\/(?:(?!\$\{)[^\s"'`<>{}])+/gi;

/** Without the sentence's punctuation after it, or a bracket opened before it. */
function trimmed(address: string): string {
  const bare = address.replace(/[.,;:!?*]+$/, '');
  return /[)\]]$/.test(bare) && !/[([]/.test(bare) ? trimmed(bare.slice(0, -1)) : bare;
}

/** The web address at a place in the text, and where it is. */
export function addressAt(
  state: EditorState,
  pos: number,
): { from: number; to: number; text: string } | undefined {
  const line = state.doc.lineAt(pos);
  for (const found of line.text.matchAll(ADDRESS)) {
    const text = trimmed(found[0]);
    const from = line.from + found.index;
    if (from <= pos && pos <= from + text.length) return { from, to: from + text.length, text };
  }
  return undefined;
}

/** Opens the web address the caret is in; returns whether it's in one. */
export function openAddress(view: EditorView, open: OpenLink | undefined): boolean {
  const address = addressAt(view.state, view.state.selection.main.head);
  if (!address || !open) return false;
  void open(address.text);
  return true;
}
