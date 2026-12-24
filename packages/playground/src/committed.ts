// A file as last committed, for its editor to mark the lines changed since (`ui-editor`'s
// `changed-lines.ts`): read from git as the file opens, and again as the repository's refs change (a
// commit, a checkout, whoever made it), as the Log reads itself again.

import { computed, effect, signal } from '@cerebro-ide/reactive';
import type { Settings } from '@cerebro-ide/settings';
import type { Committed } from '@cerebro-ide/ui-editor';
import { inChosen } from './chosen-encodings.js';
import { hostFor, type Host } from './environments.js';
import { stateOf } from './repository-state.js';

/** The text of the file at `path`, from the worktree's top, as last committed; null where it isn't. */
export async function askCommitted(
  host: Host,
  worktree: string,
  path: string,
): Promise<string | null> {
  return (await host.request('git.committed', {
    path: worktree,
    file: path,
    ...inChosen(`${worktree}/${path}`),
  })) as string | null;
}

/**
 * The text of the file at `path`, from the worktree's top, as last committed: undefined until it's
 * read, and where the last commit hasn't the file. `dispose` once it's not needed.
 */
export function committedText(
  worktree: string,
  path: string,
): { text: () => string | undefined; dispose: () => void } {
  const text = signal<string | undefined>(undefined);
  const refs = computed(() => stateOf(worktree).refs);
  let asked = 0;
  const reading = effect(() => {
    // Not read yet, or no git repository.
    if (refs.get() === undefined) return undefined;
    const mine = ++asked;
    const host = hostFor(worktree);
    if (!host) return undefined;
    askCommitted(host, worktree, path).then(
      (found) => {
        if (mine === asked) text.set(found ?? undefined);
      },
      (error: unknown) => {
        console.error('Reading the file as last committed failed', error);
      },
    );
    return undefined;
  });
  return {
    text: () => text.get(),
    dispose: () => {
      asked++;
      reading.dispose();
    },
  };
}

/** What the file's editor marks its lines against, as the settings say: none with the marks off. */
export function committedOf(
  worktree: string,
  path: string,
  settings: Settings,
): { committed: () => Committed | undefined; dispose: () => void } {
  const { text, dispose } = committedText(worktree, path);
  const committed = computed((): Committed | undefined => {
    const found = text();
    if (found === undefined || !settings.get('vcs.gutterMarkers')) return undefined;
    return {
      text: found,
      stripe: settings.get('vcs.stripeMarkers') as boolean,
      whitespace: settings.get('vcs.whitespaceMarkers') as boolean,
    };
  });
  return { committed: () => committed.get(), dispose };
}
