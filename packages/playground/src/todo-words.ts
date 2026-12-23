// The words Settings → Editor → TODO has a TODO comment start with. Apart from the settings, which the
// Welcome screen reads too, with no editor to load.

import { computed } from '@cerebro-ide/reactive';
import { todoPattern } from '@cerebro-ide/ui-editor';
import { globalSettings } from './settings.js';

/** The words a TODO comment starts with: what's between them, commas or anything else, is nothing. */
export const todoWords = computed(
  (): string[] =>
    (globalSettings.get('editor.todoWords') as string).match(
      /[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/gu,
    ) ?? [],
);
const pattern = computed(() => todoPattern(todoWords.get()));
/** What finds them, for the editors: the same one until the words change. */
export const todosFound = (): RegExp => pattern.get();
