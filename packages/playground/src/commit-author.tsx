// Who a commit is by, when it isn't the user git commits as: the commit options' Author, as WebStorm's
// (from memory, a claim). For a colleague's work, or an agent's under a name of its own.

import { signal, type Signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { Host } from './environments.js';
import { branchField } from './git-options.js';
import type { Author } from './log-users.js';

const written = ({ name, email }: Author) => `${name} <${email}>`;

/**
 * Asks who the commit is by, the repository's authors suggested as it's typed; `author` is empty for
 * the user git commits as. A name alone is git's to find among the authors.
 */
export async function chooseAuthor(
  host: Host,
  worktree: string,
  author: Signal<string>,
): Promise<void> {
  const typed = signal(author.peek());
  const authors = signal<readonly string[]>([]);
  const me = signal('');
  // Suggested once read: a long history takes a while.
  (host.request('git.authors', { worktree }) as Promise<{ authors: Author[]; me?: Author }>)
    .then((read) => {
      authors.set(read.authors.map(written).sort((a, b) => a.localeCompare(b)));
      if (read.me) me.set(written(read.me));
    })
    .catch((error: unknown) => {
      console.error('Reading the authors failed', error);
    });
  const chosen = await openDialog<string>({
    title: 'Commit Author',
    width: 420,
    ok: { label: 'OK', accept: () => typed.peek() },
    content: () => (
      <label class="cerebro-dialog-field">
        <span class="cerebro-dialog-field__label">Author, or empty for yourself:</span>
        {branchField(typed, () => authors.get(), {
          label: 'Author',
          placeholder: () => me.get() || 'Name <email>',
          anyCase: true,
        })}
      </label>
    ),
  }).result;
  if (chosen !== undefined) author.set(chosen === me.peek() ? '' : chosen);
}
