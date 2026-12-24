// IntelliJ's smart operations (`GitSmartOperationDialog`, `GitPreservingProcess`): where local changes
// are in a checkout's, a merge's or a reset's way, they can be saved, and put back after.

import { openDialog } from '@cerebro-ide/ui-dialog';
import { globalSettings } from './settings.js';

/** How Settings' Save changes says local changes are saved, for the smart operations. */
export const savingAs = () => globalSettings.get('git.saveChanges') as 'shelve' | 'stash';

/** Each operation's name, and its button that overwrites the changes, where it has one. */
const OPERATIONS = {
  checkout: { named: 'Checkout', force: 'Force Checkout' },
  // IntelliJ's merge has none (`GitMergeOperation` passes no force button).
  merge: { named: 'Merge', force: undefined },
  reset: { named: 'Reset', force: 'Hard Reset' },
} as const;

/**
 * IntelliJ's `GitSmartOperationDialog`: the files in the way, and Smart Checkout (or Merge, or Reset:
 * saved as `save` says, and put back), Force Checkout (or Hard Reset), or Don't Checkout.
 */
export function smartOperationDialog(
  files: readonly string[],
  save: 'shelve' | 'stash',
  operation: keyof typeof OPERATIONS,
): Promise<'smart' | 'force' | undefined> {
  const [saved, restored] = save === 'shelve' ? ['shelve', 'unshelve'] : ['stash', 'unstash'];
  const { named, force } = OPERATIONS[operation];
  return openDialog<'smart' | 'force'>({
    title: `Git ${named} Problem`,
    width: 520,
    content: () => [
      <p class="cerebro-selectable">
        Your local changes to the following files would be overwritten by {operation}.
        <br />
        Cerebro IDE can {saved} the changes, {operation} and {restored} them after that.
      </p>,
      <ul class="playground-rollback__files">
        {files.map((file) => (
          <li>{file}</li>
        ))}
      </ul>,
    ],
    ok: { label: `Smart ${named}`, accept: () => 'smart' },
    choices: force === undefined ? [] : [{ label: force, accept: () => 'force' }],
    cancelLabel: `Don't ${named}`,
  }).result;
}
