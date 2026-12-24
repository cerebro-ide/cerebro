// What a commit or a recorded change did in some files, applied to them as they are or undone: the
// Log's Cherry-Pick and Revert Selected Changes, Recent Changes' Undo This Change Only. The host
// merges what doesn't apply, and the Conflicts dialog resolves what conflicts.

import { resolveConflicts } from './conflicts.js';
import type { Host } from './environments.js';
import { notificationsOf } from './notifications.js';

const notifications = notificationsOf('files');

/**
 * Applies what `from..to` changed in `files` (a rename's both paths), or undoes it. False when
 * conflicts are left, which is said.
 */
export async function applyFiles(
  host: Host,
  worktree: string,
  changes: { from: string; to: string; files: readonly string[]; reverse: boolean },
): Promise<boolean> {
  const went = await host.request('git.applyChanges', { path: worktree, ...changes });
  if (went !== 'conflicts') return true;
  const [title, doing] = changes.reverse ? ['Reverted', 'Undoing'] : ['Applied', 'Applying'];
  if (await resolveConflicts(worktree, `${doing} the changes conflicts with the files:`)) {
    return true;
  }
  notifications.notify({
    title: `${title} with conflicts`,
    content: 'There are pending unresolved conflicts.',
    type: 'warning',
  });
  return false;
}
