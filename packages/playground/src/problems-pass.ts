// What the language servers, and the linters, say of many files: gone through for Inspect Code, and
// for the Problems window's Project Errors. The status bar says how far it is, and stops it there.

import type { Problem } from '@cerebro-ide/ui-editor';
import { textNow } from './documents.js';
import { goingThrough } from './tidy-files.js';

/** How many files are asked about at once: a guess. */
const AT_ONCE = 8;

/** A file gone through. */
export interface Looked {
  path: string;
  /** As it is now; undefined of one that can't be read: an image, one too large, one gone. */
  text?: string;
  /** None of one that can't be read, nor where nothing here tells any, or it fails. */
  problems: readonly Problem[] | null;
}

/** Asks for files' problems, by `ask`; `looked` are those gone through, in the files' order. */
export async function problemsThrough(
  name: string,
  paths: readonly string[],
  ask: (path: string, text: string) => Promise<readonly Problem[] | null>,
): Promise<{ looked: Looked[]; stopped: boolean }> {
  const { result, stopped } = await goingThrough(name, paths.length, async (going, step) => {
    const all: Looked[] = [];
    let next = 0;
    const some = async () => {
      while (going() && next < paths.length) {
        const at = next++;
        const path = paths[at] as string;
        const text = await textNow(path);
        all[at] =
          typeof text === 'string'
            ? { path, text, problems: await ask(path, text).catch(() => null) }
            : { path, problems: null };
        step();
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, some));
    return all;
  });
  return { looked: result, stopped };
}
