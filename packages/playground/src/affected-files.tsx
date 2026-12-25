// Show All Affected Files, as IntelliJ's (`ShowAllAffectedGenericAction`): every file a commit
// changed, from a file's history or a selection's, where its change to that file alone shows. In a
// dialog here (IntelliJ's window is one of its own), each file's diff opening over it.

import type { Tab } from '@cerebro-ide/layout';
import { openDialog } from '@cerebro-ide/ui-dialog';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { Host } from './environments.js';
import { HISTORY_MENU } from './file-history.js';
import {
  CommitDetails,
  CommitFiles,
  mergeParents,
  rangeOf,
  type FileTarget,
  type LogCommit,
} from './git-log.js';
import { SELECTION_HISTORY_MENU } from './selection-history.js';

/** What both menus act on: the commit right-clicked, and the file whose history it is. */
interface HistoryRow {
  commit: LogCommit;
  worktree: string;
  host: Host;
  /** A selection's history's: the file's name in the commit. */
  path?: string;
  /** A file's history's: the commit's change to it. */
  files?: FileTarget;
}

/** The command and its place in both menus; `openDiff` opens a diff over the dialog. */
export function setupAffectedFiles(
  services: MenuServices,
  openDiff: (tab: Tab, chain?: readonly string[]) => void,
): void {
  services.commands.register<HistoryRow | undefined>({
    id: 'log.history.showAllAffected',
    label: 'Show All Affected Files',
    // Off on a selection's Local Changes, which has no commit.
    enabled: (c) => c?.commit !== undefined,
    run: async (c) => {
      const { commit, worktree, host, path, files } = c as HistoryRow;
      await openDialog({
        title: `Paths Affected in Revision ${commit.hash.slice(0, 8)}`,
        width: 700,
        cancelLabel: '&Close',
        content: () => (
          <div class="playground-affected">
            <CommitFiles
              services={services}
              host={host}
              worktree={worktree}
              range={rangeOf(commit)}
              parents={mergeParents(commit, () => undefined)}
              label={`${commit.subject} changes`}
              openDiff={openDiff}
              selected={path ?? files?.selected()?.path}
            />
            <CommitDetails commits={[commit]} />
          </div>
        ),
      }).result;
    },
  });
  const item = { command: 'log.history.showAllAffected' };
  // After the file's own actions (its place among IntelliJ's is a claim).
  services.menus.contribute({ menu: HISTORY_MENU, item, group: 'b' });
  services.menus.contribute({ menu: SELECTION_HISTORY_MENU, item });
}
