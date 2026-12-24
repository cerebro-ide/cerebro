// Typing a bracket or a quote puts in the one that closes it, as IntelliJ's Insert paired brackets and
// Insert pair quote: CodeMirror's `closeBrackets`, by each language's own pairs. The closing one is
// typed over, Backspace takes both of an empty pair, and with a selection the pair goes around it.

import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

/** What's put in with its closing one. */
export interface Pairs {
  brackets: boolean;
  quotes: boolean;
}

const QUOTE = /^["'`]+$/;

/** Puts in the closing one of `pairs` as it's opened. */
export function pairing({ brackets, quotes }: Pairs): Extension {
  if (!brackets && !quotes) return [];
  return [
    // One not paired is put in as anything else typed, before `closeBrackets` sees it.
    EditorView.inputHandler.of((view, _from, _to, text, insert) => {
      if (QUOTE.test(text) ? quotes : brackets) return false;
      view.dispatch(insert());
      return true;
    }),
    closeBrackets(),
    // Before the standard Backspace.
    Prec.high(keymap.of(closeBracketsKeymap)),
  ];
}
