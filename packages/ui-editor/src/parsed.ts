// A state with its syntax tree finished, for the commands that go by the tree.

import { ensureSyntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';

/** How long a command waits for the rest of the tree, in ms. */
const LIMIT = 200;

/**
 * `state` with its text parsed up to `upto`, or as far as `LIMIT` lets it. CodeMirror gives a
 * state's parse 20 ms and leaves the rest for later, so its tree can end part way, a block without
 * its `}` (measured). `ensureSyntaxTree` parses on, but `state` keeps the tree it had: the state
 * after it has the whole one.
 */
export function parsed(state: EditorState, upto = state.doc.length): EditorState {
  ensureSyntaxTree(state, upto, LIMIT);
  return state.update({}).state;
}
