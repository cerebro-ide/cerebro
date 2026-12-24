// What Show Context Actions (Alt+Enter) lists, in an editor and in a diff: what the file's language
// server, ESLint and the spell checker can do at the caret.

import { fuzzyFilter, openPicker } from '@cerebro-ide/ui-popup';
import { icon } from './icons.js';

interface Position {
  line: number;
  column: number;
}

/** One of them: edits to the file, or something else done. */
export type ContextAction =
  | { title: string; edits: { from: Position; to: Position; text: string }[] }
  | { title: string; run: () => void };

/** Lists them below the caret, as IntelliJ's; the one chosen, if one is. */
export async function chooseAction(
  actions: readonly ContextAction[],
  caret: Pick<Element, 'getBoundingClientRect'>,
): Promise<ContextAction | undefined> {
  const items = actions.map((action) => ({
    label: action.title,
    icon: () => icon('bulb'),
    action,
  }));
  const chosen = await openPicker({
    label: 'Context actions',
    placeholder: 'Filter',
    position: { below: caret },
    // IntelliJ's words (LangBundle).
    empty: 'No context actions available at this location',
    items: (query) => fuzzyFilter(items, query),
  }).result;
  return chosen?.action;
}
