// Which lines each worktree's last run with coverage ran, as the host tells of it: marked in the
// editors, and as a share of each file's and folder's in the Project view, until it's hidden or
// another such run ends. Kept while the window's open; a diff's own window asks it for a file's.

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

/** What the app's windows say to each other, on a channel all of them hear. */
type Said =
  | { kind: 'ask'; worktree: string; path: string }
  | { kind: 'told'; path: string; lines: LineCoverage }
  /** A worktree's is another now, or hidden. */
  | { kind: 'changed'; worktree: string };
const CHANNEL = 'cerebro.coverage';

/** In a diff's window: asks the others for a file's lines, and what they told. */
let elsewhere:
  | { ask: (worktree: string, path: string) => void; told: ObservableMap<string, LineCoverage> }
  | undefined;

/** A file's lines, once a run with coverage has told of them. Read reactively. */
export function coverageOf(worktree: string, path: string): LineCoverage | undefined {
  if (!elsewhere) return coverages.get(worktree)?.files.get(path);
  elsewhere.ask(worktree, path);
  return elsewhere.told.get(path);
}

/** Has a diff's window show the coverage of the one with its worktree. */
export function followCoverage(): void {
  const channel = new BroadcastChannel(CHANNEL);
  const told = new ObservableMap<string, LineCoverage>();
  /** The files asked about, by path, and their worktrees. */
  const asked = new Map<string, string>();
  const say = (said: Said) => {
    channel.postMessage(said);
  };
  channel.onmessage = ({ data }: MessageEvent<Said>) => {
    if (data.kind === 'told') told.set(data.path, data.lines);
    if (data.kind !== 'changed') return;
    for (const [path, worktree] of asked) {
      if (worktree !== data.worktree) continue;
      told.delete(path);
      say({ kind: 'ask', worktree, path });
    }
  };
  elsewhere = {
    told,
    ask: (worktree, path) => {
      if (asked.has(path)) return;
      asked.set(path, worktree);
      say({ kind: 'ask', worktree, path });
    },
  };
}

/** What the Project view says of a file or folder: nothing where there's no code. Read reactively. */
export function coverageShare(worktree: string, path: string): string | undefined {
  const share = coverages.get(worktree)?.shares.get(path);
  if (!share) return undefined;
  // Rounded down: all of them is every line.
  return `${String(Math.floor((100 * share.ran) / share.of))}% lines covered`;
}

/** Keeps what a run with coverage ran, and says whose it is: none, if it wasn't this window's. */
function covered({ report, files }: CoverageReport): string | undefined {
  const worktree = awaited.get(report);
  if (worktree === undefined) return undefined;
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
  return worktree;
}

/** Listens to the hosts for the coverage of the runs asked for it, and registers what hides it. */
export function setupTestCoverage(
  commands: CommandRegistry,
  onNotification: (listener: (method: string, params: unknown) => void) => unknown,
): void {
  const channel = new BroadcastChannel(CHANNEL);
  const changed = (worktree: string) => {
    channel.postMessage({ kind: 'changed', worktree } satisfies Said);
  };
  channel.onmessage = ({ data }: MessageEvent<Said>) => {
    // Another project's window has the worktrees this one doesn't.
    if (data.kind !== 'ask') return;
    const { worktree, path } = data;
    // Another project's window has the worktrees this one doesn't.
    const lines = coverages.get(worktree)?.files.get(path);
    if (lines) channel.postMessage({ kind: 'told', path, lines } satisfies Said);
  };
  onNotification((method, params) => {
    const worktree = method === 'tests.covered' ? covered(params as CoverageReport) : undefined;
    if (worktree !== undefined) changed(worktree);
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
      const worktree = shown() as string;
      coverages.delete(worktree);
      changed(worktree);
    },
  });
}
