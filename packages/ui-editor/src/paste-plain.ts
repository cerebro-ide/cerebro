// Paste as Plain Text, as IntelliJ's `EditorPasteSimple`: the text goes in as it is, at every caret,
// and nothing that follows a paste (formatting it, say) changes it.

import { changeableView } from './duplicate.js';

/** Puts `text` at the carets of the editor `element` is in; returns whether it's in one. */
export function editorPastePlain(element: Element, text: string): boolean {
  const view = changeableView(element);
  if (!view) return false;
  view.dispatch({
    ...view.state.replaceSelection(text),
    scrollIntoView: true,
    // Not `input.paste`, which is what follows a paste by.
    userEvent: 'input.plainPaste',
  });
  return true;
}
