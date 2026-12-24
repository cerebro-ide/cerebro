// Which lines each worktree's last run with coverage ran, as the host tells of it: marked in the
// editors, and as a share of each file's and folder's in the Project view, until it's hidden or
// another such run ends. Kept while the window's open.

import type { CommandRegistry } from '@cerebro-ide/commands';
import { ObservableMap } from '@cerebro-ide/reactive';
import type { LineCoverage } from '@cerebro-ide/ui-editor';
import { active } from './environments.js';

/** A run's lines as the host tells of them. */
interface CoverageReport {
  report: string;
  files: readonly (LineCoverage & { path: string })[];
}

interface Coverage {
  files: ReadonlyMap<string, LineCoverage>;
  /** How many lines with code each file and folder has, and how many of them ran. */
  shares: ReadonlyMap<string, { ran: number; of: number }>;
}

/** Each worktree's last. */
const coverages = new ObservableMap<string, Coverage>();
/** The runs' worktrees, by the report each was asked to write. */
const awaited = new Map<string, string>();

/** Has a report's coverage be this worktree's, once it's written. */
export function awaitCoverage(report: string, worktree: string): void {
  awaited.set(report, worktree);
}

/** A file's lines, once a run with coverage has told of them. Read reactively. */
export const coverageOf = (worktree: string, path: string): LineCoverage | undefined =>
  coverages.get(worktree)?.files.get(path);

/** What the Project view says of a file or folder: nothing where there's no code. Read reactively. */
export function coverageShare(worktree: string, path: string): string | undefined {
  const share = coverages.get(worktree)?.shares.get(path);
  if (!share) return undefined;
  // Rounded down: all of them is every line.
  return `${String(Math.floor((100 * share.ran) / share.of))}% lines covered`;
}

function covered({ report, files }: CoverageReport): void {
  const worktree = awaited.get(report);
  if (worktree === undefined) return;
  awaited.delete(report);
  const byPath = new Map(
    files.map(({ path, ...lines }) => [path.replaceAll('\\', '/'), lines] as const),
  );
  const shares = new Map<string, { ran: number; of: number }>();
  for (const [path, { covered, partial, missed }] of byPath) {
    const ran = covered.length + partial.length;
    const of = ran + missed.length;
    // The file, then each folder up to the worktree's.
    for (let at = path; of > 0 && `${at}/`.startsWith(`${worktree}/`);) {
      const share = shares.get(at) ?? { ran: 0, of: 0 };
      shares.set(at, { ran: share.ran + ran, of: share.of + of });
      at = at.slice(0, at.lastIndexOf('/'));
    }
  }
  coverages.set(worktree, { files: byPath, shares });
}

/** Listens to the hosts for the coverage of the runs asked for it, and registers what hides it. */
export function setupTestCoverage(
  commands: CommandRegistry,
  onNotification: (listener: (method: string, params: unknown) => void) => unknown,
): void {
  onNotification((method, params) => {
    if (method === 'tests.covered') covered(params as CoverageReport);
  });
  const shown = () => {
    const env = active();
    return env && coverages.has(env.id) ? env.id : undefined;
  };
  commands.register({
    id: 'tests.hideCoverage',
    label: 'Hide Coverage Data',
    enabled: () => shown() !== undefined,
    run: () => {
      coverages.delete(shown() as string);
    },
  });
}
