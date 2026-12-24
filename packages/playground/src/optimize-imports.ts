// Optimize Imports, as IntelliJ's `OptimizeImports` (Ctrl+Alt+O): the focused editor's file's
// imports organized by its language server (the unused gone, the rest in order), as one change
// undo takes back, with IntelliJ's hint at the caret. Through Reformat Code's `formatIn`. With no
// editor focused, what `elsewhere` does: the Project view's selection's (tidy-files.tsx).

import type { CommandRegistry } from '@cerebro-ide/commands';
import { fileIn, formatIn, type FormatEdit, type FormatWords } from '@cerebro-ide/ui-editor';
import { target } from './edit.js';
import type { Elsewhere } from './editor-actions.js';

/** IntelliJ's words (CodeInsightBundle: `process.optimize.imports`, `hint.text.*`). */
const WORDS: FormatWords = {
  name: 'Optimize Imports',
  formatted: () => 'Imports optimized',
  unchanged: 'No unused imports found',
};

/** Asks for the edits that organize a file's imports, or why it can't be done. */
export type AskOrganize = (path: string) => Promise<readonly FormatEdit[] | { refused: string }>;

export function setupOptimizeImports(
  commands: CommandRegistry,
  organize: AskOrganize,
  elsewhere?: Elsewhere,
): void {
  /** The editor that can be edited with the focus, or that had it before a menu took it. */
  const editor = () => {
    const at = target();
    return at && fileIn(at) !== undefined ? at : undefined;
  };
  commands.register({
    id: 'code.optimizeImports',
    label: 'Optimi&ze Imports',
    enabled: (context) => editor() !== undefined || elsewhere?.enabled(context) === true,
    run: (context) => {
      const at = editor();
      if (at) formatIn(at, () => organize(fileIn(at) as string), WORDS);
      else elsewhere?.run(context);
    },
  });
}
