// The host's methods, on a connection to the UI.

import { createHash } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { Connection, ErrorCodes, LineReader, ResponseError } from '@cerebro-ide/protocol';
import { TimedConnection } from './slow.js';
import { spawn as spawnPty } from 'node-pty';
import { Terminals, type SpawnPty } from './terminals.js';
import {
  HOOK_COMMAND,
  hookSettings,
  listenForHooks,
  socketPath,
  watchTitle,
  type AgentStatus,
} from './agents.js';
import { claudeVersion, findClaude } from './claude.js';
import { AskPass, listenForAskPass, writeAskPassScripts, type Answer } from './askpass.js';
import { projectAt, SessionHistory, titlesIn } from './session-history.js';
import { isCard, SessionStore } from './sessions.js';
import { TestReports } from './test-reports.js';
import { Transcripts, TranscriptWatch, type Asked } from './transcripts.js';
import { sessionChanges, SESSIONS } from './session-changes.js';
import { lineWriters } from './line-writers.js';
import { listTurns, TurnRecorder, worktreeAt } from './turns.js';
import {
  fileHistory,
  folderChanges,
  record as recordHistory,
  recordSave,
  recording,
  revert,
  revertFolder,
  recentChanges,
  searchHistory,
  textIn,
} from './history.js';
import {
  clearStashes,
  deleteShelf,
  renameShelf,
  restoreShelf,
  dropStash,
  listAllShelves,
  listStashes,
  shelve,
  stash,
  unshelve,
  unshelved,
  unstash,
} from './shelf.js';
import { packagesLacking } from './npm-packages.js';
import { indexHere, IndexThread, type StartIndex } from './index-thread.js';
import { isOf, rulesIn, styleCompletions, styleNameAt } from './style-names.js';
import { bytesIfThere, differingFiles, foldersIn } from './folder-changes.js';
import { folderFiles, otherFiles } from './folder-files.js';
import { mappedPlaces, sourceMaps } from './source-maps.js';
import {
  createEntry,
  createScratch,
  exists,
  kindOf,
  listFolder,
  shownName,
  fileStamp,
  readFileBytes,
  linesOf,
  readEncodedFile,
  textAsWritten,
  copyEntry,
  renameEntry,
  UnreadableFile,
  writeTextFile,
} from './files.js';
import { base64, decodeFile, encodeFile, isBinary, isEncoding } from './encoding.js';
import { BadQuery, searchText, todoFiles } from './search.js';
import { LanguageServers } from './lsp.js';
import { editorConfigOf } from './editorconfig.js';
import { Linters } from './linters.js';
import { formatWithPrettier } from './prettier.js';
import {
  continueUpdate,
  preserving,
  restore,
  saveLocal,
  resetToUpstream,
  update,
  type Resume,
  type SaveChanges,
  type Saved,
  type UpdateFrom,
  type UpdateMethod,
} from './update.js';
import { blame, lastCommitOf, MOVEMENTS, type BlameOptions } from './blame.js';
import {
  fetchAll,
  merge,
  MERGE_OPTIONS,
  pull,
  PULL_OPTIONS,
  unmerged,
  updateBranch,
} from './pull.js';
import {
  checkout,
  checkoutDetached,
  getFrom,
  hasCommitsNotIn,
  createBranch,
  deleteBranch,
  deleteRemoteBranch,
  mergeBranch,
  rebase,
  rebaseOnto,
  REBASE_OPTIONS,
  renameBranch,
  restoreBranch,
  type NewBranch,
  type RebaseParams,
} from './branches.js';
import {
  createTag,
  deleteRemoteTag,
  deleteTag,
  listTags,
  pushTag,
  resolveRevision,
  restoreTag,
  validRevision,
  type NewTag,
} from './tags.js';
import {
  applyChanges,
  applyCommit,
  continueApplying,
  getVersion,
  rollBackTurn,
} from './apply-changes.js';
import { createPatch, writePatch, zippedRange } from './patch.js';
import { protectedBranchHolding } from './protected-branches.js';
import { resetHead, undoCommit } from './reset.js';
import { drop, editCheck, reword, squash, undoEdit, type Editing } from './commit-editing.js';
import { smartCompletions } from './smart-completion.js';
import { classAt, generate, inheritedMembers, type Generating } from './generate.js';
import {
  autoSquashes,
  interactiveRebase,
  rebaseCommits,
  type RebaseEntry,
  type RebaseFrom,
} from './interactive-rebase.js';
import {
  abortOperation,
  acceptSide,
  continueOperation,
  listConflicts,
  mergeRevisions,
  repositoryState,
  resolveWith,
  skipCommit,
} from './conflicts.js';
import {
  addWorktree,
  commit,
  git as runGit,
  gitBytes as runGitBytes,
  type GitBytes,
  bytesAt,
  committedText,
  listChanges,
  trackedFiles,
  listChangesBetween,
  listMergedChanges,
  reversed,
  listIgnored,
  lastMessage,
  listBranches,
  recentCheckouts,
  addRemote,
  changeRemote,
  checkRemote,
  listRemotes,
  removeRemote,
  divergence,
  fetchTarget,
  outgoing,
  push,
  tracking,
  exclusiveAuthors,
  notPicked,
  followed,
  listAuthors,
  log,
  logGraph,
  logCommits,
  rollback,
  addFiles,
  excludeFile,
  listWorktrees,
  removeWorktree,
  type Git,
  type LogFilter,
  type LogGraph,
  type PushTags,
  type TextFilter,
  ignoredAmong,
  EMPTY_TREE,
} from './git.js';

/** The protocol's version: the UI checks it on connecting. */
export const PROTOCOL_VERSION = 1;

/**
 * How long a host that's told to stop waits for what's under way (a turn's snapshot, a save's
 * record) before it shuts down regardless, in ms. A claim: a snapshot is a dozen git processes,
 * over a second on Windows; ten is room for a few, and stops a git that hangs keeping it running.
 */
export const STOP_WITHIN = 10_000;

/** A text's SHA-256, hex, of its UTF-8: how a save names what it expects on disk. */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface HostOptions {
  /** The repository opened when a request names none. */
  repo: string;
  git?: Git;
  /** Git giving bytes: a file at a commit, for its diff. */
  gitBytes?: GitBytes;
  pty?: SpawnPty;
  /** Runs projects' ESLints and Stylelints. */
  linters?: Linters;
  /** The command an agent's hooks run, the hook's name after it. Default: this host's entry. */
  hookCommand?: string;
  /** Claude Code's version, for the hooks it has. Default: what `claude --version` says. */
  claudeVersion?: () => Promise<string | undefined>;
  /**
   * The command git runs as its editors in an interactive rebase, `sequence` or `message` and a file
   * after it. Default: this host's entry, as `rebase-editor`.
   */
  rebaseEditorCommand?: string;
  /** The program and arguments git's askpass scripts run, `askpass` and more after them. */
  askPassCommand?: readonly string[];
  /** The language servers. Default: Cerebro's own, started as needed. */
  languageServers?: LanguageServers;
  /** ripgrep, for Find in Files. Default: @vscode/ripgrep's. */
  rg?: string;
  /** A folder to keep the index in between runs, a file per repository; without it, none is kept. */
  indexCache?: string;
  /** Starts the index's thread; without it, the index is in this one (the tests). */
  startIndex?: StartIndex;
  /** The folder of the scratch files, the app's rather than a repository's, as IntelliJ's. */
  scratches?: string;
  /** A folder to keep the agents' sessions in, a file per repository; without it, none is kept. */
  sessions?: string;
  /** The folder of Claude Code's transcripts. Default: its own. */
  transcripts?: string;
}

/** Whether a request's `filter` is a log filter: its text, authors and dates, as given. */
function isLogFilter(filter: Partial<Record<keyof LogFilter, unknown>>): boolean {
  const { text, authors, after, before, paths, noMerges, follow } = filter as {
    text?: Partial<Record<keyof TextFilter, unknown>>;
    authors?: unknown;
    after?: unknown;
    before?: unknown;
    paths?: unknown;
    noMerges?: unknown;
    follow?: unknown;
  };
  const time = (value: unknown) => value === undefined || Number.isInteger(value);
  const strings = (value: unknown) =>
    value === undefined ||
    (Array.isArray(value) && value.every((v) => typeof v === 'string' && v !== ''));
  return (
    (text === undefined ||
      (typeof text.text === 'string' &&
        text.text.trim() !== '' &&
        typeof text.regex === 'boolean' &&
        typeof text.matchCase === 'boolean')) &&
    strings(authors) &&
    time(after) &&
    time(before) &&
    strings(paths) &&
    (noMerges === undefined || typeof noMerges === 'boolean') &&
    (follow === undefined || typeof follow === 'boolean')
  );
}

/** A repository's file in a folder of the app's (the index's, the sessions'): named by a hash of its path. */
export function repoFile(folder: string, repo: string): string {
  return join(folder, `${createHash('sha256').update(repo).digest('hex').slice(0, 16)}.json`);
}

/** A word for a POSIX shell: quoted, as it is. */
export function shellWord(word: string): string {
  return `'${word.replaceAll("'", "'\\''")}'`;
}

/** Git's editors in an interactive rebase: this host's own entry point, run as Node. */
export function defaultRebaseEditorCommand(
  execPath = process.execPath,
  entry = process.argv[1] ?? '',
): string {
  return `ELECTRON_RUN_AS_NODE=1 ${shellWord(execPath)} ${shellWord(entry)} rebase-editor`;
}

/** The hooks' command: this host's own entry point, run as Node, as a hook client. */
export function defaultHookCommand(
  execPath = process.execPath,
  entry = process.argv[1] ?? '',
  platform: NodeJS.Platform = process.platform,
): string {
  // For cmd.exe (`hookSettings`). A path there has no quotes in it.
  if (platform === 'win32') return `set "ELECTRON_RUN_AS_NODE=1"&& "${execPath}" "${entry}" hook`;
  return `ELECTRON_RUN_AS_NODE=1 ${shellWord(execPath)} ${shellWord(entry)} hook`;
}

/**
 * Makes node-pty's macOS helper executable. node-pty 1.1.0 publishes it without the execute bit
 * (mode 0644 in the package's file list), and spawns through it from its prebuilds, so every spawn
 * fails with "posix_spawnp failed" until the bit is set.
 */
export function makeSpawnHelperExecutable(platform = process.platform, arch = process.arch): void {
  if (platform !== 'darwin') return;
  const root = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  try {
    chmodSync(join(root, 'prebuilds', `darwin-${arch}`, 'spawn-helper'), 0o755);
  } catch {
    // No prebuild for this architecture: node-pty built its own, which is executable.
  }
}

/** node-pty's spawn, as terminals use it. */
export const nodePty: SpawnPty = (file, args, options) => {
  makeSpawnHelperExecutable();
  return spawnPty(file, args, { name: 'xterm-256color', ...options });
};

/** Registers the host's methods on `connection`; the function returned ends what they started. */
export function serveOn(connection: Connection, options: HostOptions): () => Promise<void> {
  const git = options.git ?? runGit;
  const rebaseEditor = options.rebaseEditorCommand ?? defaultRebaseEditorCommand();
  const gitBytes = options.gitBytes ?? runGitBytes;
  connection.onRequest('host.ping', () => ({ version: PROTOCOL_VERSION }));
  /** The repository a request names, else the host's own. */
  const repoOf = (params: unknown): string => {
    const repo = (params as { repo?: unknown } | null)?.repo ?? options.repo;
    if (typeof repo !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'repo must be a path');
    }
    return repo;
  };
  const text = (params: unknown, key: string): string => {
    const value = (params as Record<string, unknown> | null)?.[key];
    if (typeof value !== 'string' || value === '') {
      throw new ResponseError(ErrorCodes.InvalidParams, `${key} must be a non-empty string`);
    }
    return value;
  };
  /** What `git.log` and `git.graph` are asked for, beyond a page: the worktree, branches, filter and graph. */
  const logParams = (
    params: unknown,
  ): {
    worktree: string;
    branches: string[] | undefined;
    filter: LogFilter | undefined;
    graph: LogGraph | undefined;
  } => {
    const { branches, filter, graph } = params as {
      branches?: unknown;
      filter?: Partial<Record<keyof LogFilter, unknown>>;
      graph?: unknown;
    };
    if (
      branches !== undefined &&
      !(Array.isArray(branches) && branches.every((b) => typeof b === 'string' && b !== ''))
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'branches must be names');
    }
    if (filter !== undefined && !isLogFilter(filter)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'filter must be a log filter');
    }
    if (
      graph !== undefined &&
      !(graph === 'date' || graph === 'topological' || graph === 'firstParent')
    ) {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'graph must be date, topological or firstParent',
      );
    }
    return {
      worktree: text(params, 'worktree'),
      branches: branches as string[] | undefined,
      filter: filter as LogFilter | undefined,
      graph,
    };
  };
  /** A folder in the worktree, `/`-separated; its top is "". */
  const folderOf = (params: unknown): string => {
    const folder = (params as Record<string, unknown> | null)?.['folder'];
    if (typeof folder !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'folder must be a path');
    }
    return folder;
  };
  connection.onRequest('git.worktrees', (params) => listWorktrees(repoOf(params), git));
  // A folder's entries; those git ignores say so, for the Project tree to show them dimmed.
  connection.onRequest('fs.list', async (params) => {
    const folder = text(params, 'path');
    const { details, compact } = params as { details?: unknown; compact?: unknown };
    const entries = await listFolder(folder, {
      details: details === true,
      compact: compact === true,
    });
    const ignored = await ignoredAmong(folder, entries.map(shownName), git);
    return entries.map((e) => (ignored.has(shownName(e)) ? { ...e, ignored: true } : e));
  });
  const index = new IndexThread(
    options.startIndex ?? indexHere,
    {
      cache:
        options.indexCache === undefined ? undefined : repoFile(options.indexCache, options.repo),
      rg: options.rg,
    },
    (worktree, done, total) => {
      connection.notify('index.progress', { worktree, done, total });
    },
  );
  connection.onRequest('index.warm', (params) => {
    // One that fails is tried again by the first search.
    void index.ask('warm', text(params, 'worktree')).catch(() => undefined);
    return null;
  });
  connection.onRequest('index.symbols', (params) => {
    const strings = (name: 'kinds' | 'without') => {
      const given = (params as Record<string, unknown>)[name];
      if (given === undefined) return undefined;
      if (Array.isArray(given) && given.every((one) => typeof one === 'string')) return given;
      throw new ResponseError(ErrorCodes.InvalidParams, `${name} must be strings`);
    };
    return index.ask('symbols', text(params, 'worktree'), text(params, 'query'), {
      kinds: strings('kinds'),
      without: strings('without'),
    });
  });
  connection.onRequest('index.definitions', (params) =>
    index.ask('definitions', text(params, 'worktree'), text(params, 'name')),
  );
  connection.onRequest('index.usages', (params) =>
    index.ask('usages', text(params, 'worktree'), text(params, 'name')),
  );
  // Language servers: precise navigation, given the file as the UI has it, and a place in it.
  // null when no server answers (none for the language, or still loading): the UI falls back to
  // the index's name matches.
  const servers = options.languageServers ?? new LanguageServers();
  servers.told = (worktree) => {
    connection.notify('lsp.changed', { worktree });
  };
  const fileOf = (params: unknown) => {
    const value = (params as { text?: unknown } | null)?.text;
    if (typeof value !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'text must be a string');
    }
    return { path: text(params, 'path'), text: value };
  };
  const placeOf = (params: unknown) => {
    const { line, column } = params as { line?: unknown; column?: unknown };
    if (!Number.isInteger(line) || !Number.isInteger(column)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'line and column must be integers');
    }
    return { path: '', line: line as number, column: column as number };
  };
  /** How to format, and the part to: all of it unless `from` and `to` are given. */
  const formatOf = (params: unknown) => {
    const { tabSize, insertSpaces, from, to } = params as Record<string, unknown>;
    if (!Number.isInteger(tabSize) || typeof insertSpaces !== 'boolean') {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'tabSize must be an integer, insertSpaces a boolean',
      );
    }
    const options = { tabSize: tabSize as number, insertSpaces };
    if (from === undefined && to === undefined) return { options };
    // Both, or neither.
    const [start, end] = [placeOf(from ?? {}), placeOf(to ?? {})];
    return {
      options,
      range: {
        from: { line: start.line, column: start.column },
        to: { line: end.line, column: end.column },
      },
    };
  };
  connection.onRequest('lsp.open', (params) => {
    servers.open(text(params, 'worktree'), fileOf(params));
    return null;
  });
  /** What a place's class or id is, in markup or in a style sheet's selector, by the index. */
  const styleAt = (params: unknown) => styleNameAt(fileOf(params), placeOf(params));
  /**
   * The rules a class or an id there goes to: its own in a style sheet, all that name it in markup, and
   * a CSS module's where it's taken from one.
   */
  const rulesAt = async (params: unknown) => {
    const style = styleAt(params);
    if (!style) return [];
    if (style.rule) return [{ path: fileOf(params).path, ...style.rule, name: style.name }];
    const found = await index
      .ask('selectors', text(params, 'worktree'), style.name)
      .catch(() => []);
    return found.filter(({ path }) => isOf(path, style.sheet));
  };
  connection.onRequest('lsp.definitions', async (params) => {
    const rules = await rulesAt(params);
    if (rules.length > 0) {
      return rules.map(({ path, line, column, length, name }) => ({
        path,
        line,
        column,
        length,
        name,
      }));
    }
    return servers.definitions(text(params, 'worktree'), fileOf(params), placeOf(params));
  });
  connection.onRequest('lsp.definitionSpans', async (params) => {
    const rules = await rulesAt(params);
    if (rules.length > 0) {
      return rules.map(({ path, line, column, last }) => ({
        path,
        line,
        column,
        first: line,
        last,
      }));
    }
    return servers.definitionSpans(text(params, 'worktree'), fileOf(params), placeOf(params));
  });
  connection.onRequest('lsp.implementations', (params) =>
    servers.implementations(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.typeDefinitions', (params) =>
    servers.typeDefinitions(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.usages', async (params) => {
    const worktree = text(params, 'worktree');
    const style = styleAt(params);
    if (style) {
      // A CSS module's sheet by where its rules are, when only its file's name is known.
      const sheet = style.sheet && ((await rulesAt(params))[0]?.path ?? style.sheet);
      const used = await index.ask('styled', worktree, style.name, sheet).catch(() => undefined);
      if (used) return used;
    }
    return servers.usages(worktree, fileOf(params), placeOf(params));
  });
  connection.onRequest('lsp.highlights', (params) =>
    servers.highlights(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.problems', (params) =>
    servers.problems(
      text(params, 'worktree'),
      fileOf(params),
      (params as { once?: unknown }).once === true,
    ),
  );
  connection.onRequest('lsp.hover', (params) =>
    servers.hover(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.signatures', (params) =>
    servers.signatures(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.renaming', (params) =>
    servers.renaming(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.rename', (params) =>
    servers.rename(text(params, 'worktree'), fileOf(params), placeOf(params), text(params, 'name')),
  );
  connection.onRequest('lsp.willRename', (params) =>
    servers.willRename(text(params, 'worktree'), text(params, 'path'), text(params, 'to')),
  );
  connection.onRequest('lsp.fileUsages', (params) =>
    servers.fileUsages(text(params, 'worktree'), text(params, 'path')),
  );
  connection.onRequest('lsp.format', (params) => {
    const { options, range } = formatOf(params);
    return servers.format(text(params, 'worktree'), fileOf(params), options, range);
  });
  connection.onRequest('lsp.completions', async (params) => {
    const worktree = text(params, 'worktree');
    const [file, { path, ...at }] = [fileOf(params), placeOf(params)];
    const [found, styles] = await Promise.all([
      servers.completions(worktree, file, { path, ...at }),
      styleCompletions(file, at, (mark) => index.ask('styleNames', worktree, mark)).catch(() => []),
    ]);
    if (styles.length === 0) return found;
    return {
      incomplete: found?.incomplete ?? false,
      items: [...styles, ...(found?.items ?? [])],
    };
  });
  // The item as the server gave it, kept by the UI: only the server reads it.
  connection.onRequest('lsp.prepareCalls', (params) =>
    servers.prepareCalls(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.incomingCalls', (params) =>
    servers.incomingCalls(
      text(params, 'worktree'),
      text(params, 'path'),
      (params as { item?: unknown }).item,
    ),
  );
  connection.onRequest('lsp.outgoingCalls', (params) =>
    servers.outgoingCalls(
      text(params, 'worktree'),
      text(params, 'path'),
      (params as { item?: unknown }).item,
    ),
  );
  connection.onRequest('lsp.completionDetails', (params) =>
    servers.completionDetails(
      text(params, 'worktree'),
      text(params, 'path'),
      (params as { item?: unknown }).item,
    ),
  );
  connection.onRequest('lsp.contextActions', (params) =>
    servers.contextActions(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  // Null where the type expected can't be told, for which there's `lsp.completions`.
  connection.onRequest('lsp.smartCompletions', (params) =>
    servers.trying(text(params, 'worktree'), fileOf(params), (asked) =>
      smartCompletions(asked, placeOf(params)),
    ),
  );
  // Code → Generate…: the class at a place, what it inherits, and the text with what's chosen in it.
  connection.onRequest('lsp.class', (params) =>
    servers.trying(text(params, 'worktree'), fileOf(params), (asked) =>
      classAt(asked, placeOf(params)),
    ),
  );
  connection.onRequest('lsp.inheritedMembers', (params) =>
    servers.trying(text(params, 'worktree'), fileOf(params), (asked) =>
      inheritedMembers(asked, placeOf(params)),
    ),
  );
  connection.onRequest('lsp.generate', (params) => {
    const { what, names } = params as { what?: unknown; names?: unknown };
    const kinds: readonly unknown[] = ['constructor', 'getters', 'setters', 'accessors', 'members'];
    if (!kinds.includes(what)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'what must be something to generate');
    }
    if (!Array.isArray(names) || !names.every((name) => typeof name === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'names must be a list of names');
    }
    const generating = { what: what as Generating['what'], names, indent: text(params, 'indent') };
    return servers.trying(text(params, 'worktree'), fileOf(params), (asked) =>
      generate(asked, placeOf(params), generating),
    );
  });
  connection.onRequest('lsp.organizeImports', (params) =>
    servers.organizeImports(text(params, 'worktree'), fileOf(params)),
  );
  connection.onRequest('lsp.structure', (params) =>
    servers.structure(text(params, 'worktree'), fileOf(params)),
  );
  connection.onRequest('lsp.inherited', (params) =>
    servers.inherited(text(params, 'worktree'), fileOf(params)),
  );
  connection.onRequest('lsp.folds', (params) =>
    servers.folds(text(params, 'worktree'), fileOf(params)),
  );
  // Prettier, for its plugin: the file as the UI has it, or the part from `from` to `to` (offsets).
  connection.onRequest('prettier.format', (params) => {
    const { from, to, package: folder } = params as Record<string, unknown>;
    const range = from === undefined && to === undefined ? undefined : { from, to };
    if (range && !(Number.isInteger(range.from) && Number.isInteger(range.to))) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'from and to must be integers');
    }
    if (folder !== undefined && typeof folder !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'package must be a path');
    }
    return formatWithPrettier({
      ...fileOf(params),
      ...(range ? { range: range as { from: number; to: number } } : {}),
      ...(folder ? { package: folder } : {}),
    });
  });
  // ESLint and Stylelint: whether a file's project has it, which runs nothing; and its problems in a text, or the
  // text `fix`ed. The page asks the user before the first of those.
  const linters = options.linters ?? new Linters();
  for (const tool of ['eslint', 'stylelint'] as const) {
    connection.onRequest(`${tool}.has`, (params) => linters.has(tool, text(params, 'path')));
    connection.onRequest(`${tool}.lint`, (params) => {
      const file = fileOf(params);
      return linters.lint(tool, file.path, file.text, (params as { fix?: unknown }).fix === true);
    });
  }
  connection.onRequest('lsp.markers', (params) =>
    servers.markers(text(params, 'worktree'), fileOf(params)),
  );
  connection.onRequest('lsp.inlays', (params) =>
    servers.inlays(text(params, 'worktree'), fileOf(params)),
  );
  connection.onRequest('lsp.codeVision', async (params) => {
    const worktree = text(params, 'worktree');
    const file = fileOf(params);
    const counted = (params as { usages?: unknown }).usages === true;
    const found = await servers.codeVision(worktree, file, counted);
    const rules = counted ? rulesIn(file) : [];
    if (!found || rules.length === 0) return found;
    // A rule's by the markup that names it, as its usages show: its server counts its own file's.
    const at = ({ line, column }: { line: number; column: number }) =>
      `${String(line)}:${String(column)}`;
    const names = new Map(rules.map((rule) => [at(rule), rule.name]));
    const counts = await index
      .ask('styledCounts', worktree, file.path, new Set(names.values()))
      .catch(() => new Map<string, number>());
    return found.map((definition) => {
      const usages = counts.get(names.get(at(definition)) ?? '');
      return usages === undefined ? definition : { ...definition, usages };
    });
  });
  connection.onRequest('lsp.prepareTypes', (params) =>
    servers.prepareTypes(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  for (const [request, of] of [
    ['lsp.supertypes', 'supertypes'],
    ['lsp.subtypes', 'subtypes'],
  ] as const) {
    connection.onRequest(request, (params) =>
      servers[of](text(params, 'worktree'), { ...placeOf(params), path: text(params, 'path') }),
    );
  }
  connection.onRequest('lsp.prepareMethod', (params) =>
    servers.prepareMethod(text(params, 'worktree'), fileOf(params), placeOf(params)),
  );
  connection.onRequest('lsp.methodSubtypes', (params) =>
    servers.methodSubtypes(
      text(params, 'worktree'),
      { ...placeOf(params), path: text(params, 'path') },
      text(params, 'method'),
    ),
  );
  connection.onRequest('git.files', (params) => folderFiles(text(params, 'path'), git, options.rg));
  connection.onRequest('files.others', (params) =>
    otherFiles(text(params, 'path'), git, options.rg),
  );
  connection.onRequest('sourceMaps.files', (params) =>
    sourceMaps(text(params, 'path'), options.rg),
  );
  connection.onRequest('sourceMaps.places', (params) => {
    const { places } = params as { places?: unknown };
    const isPlace = (place: unknown): place is { line: number; column: number } => {
      const { line, column } = (place ?? {}) as Record<string, unknown>;
      return Number.isInteger(line) && Number.isInteger(column);
    };
    if (!Array.isArray(places) || !places.every(isPlace)) throw new Error('Not places');
    return mappedPlaces(text(params, 'path'), places);
  });
  /** A file's text or bytes; binary (for text) and oversized files are refused with the reason. */
  const refusing = async <T>(reading: Promise<T>): Promise<T> => {
    try {
      return await reading;
    } catch (error) {
      if (error instanceof UnreadableFile) {
        throw new ResponseError(ErrorCodes.InvalidParams, error.message, { reason: error.reason });
      }
      throw error;
    }
  };
  /** An encoding a request names, if it does: `chosen`, the one chosen for the file it's about. */
  const encodingOf = (params: unknown, name: string): string | undefined => {
    const encoding = (params as Record<string, unknown>)[name];
    if (encoding === undefined) return undefined;
    if (typeof encoding !== 'string' || !isEncoding(encoding)) {
      throw new ResponseError(ErrorCodes.InvalidParams, `${name} must be an encoding's name`);
    }
    return encoding;
  };
  // Its text and the encoding it's in: the one `chosen` for the file, if it isn't Unicode.
  connection.onRequest('fs.read', (params) =>
    refusing(readEncodedFile(text(params, 'path'), encodingOf(params, 'chosen'))),
  );
  // Lines of several files, for a list of places in them; empty where there's none to read.
  connection.onRequest('fs.lines', (params) => {
    const { files } = params as { files?: unknown };
    const asked = (value: unknown): value is { path: string; lines: number[] } => {
      const { path, lines } = value as { path?: unknown; lines?: unknown };
      return typeof path === 'string' && Array.isArray(lines) && lines.every(Number.isInteger);
    };
    if (!Array.isArray(files) || !files.every(asked)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be paths, each with its lines');
    }
    return linesOf(files);
  });
  // An image's bytes, in base64: JSON carries no bytes. With the file's stamp, taken before it's
  // read, so what's written meanwhile is read next time; null when it's still the one in `unless`.
  connection.onRequest('fs.readBytes', async (params) => {
    const path = text(params, 'path');
    const stamp = await fileStamp(path);
    if ((params as { unless?: unknown }).unless === stamp) return null;
    const bytes = await refusing(readFileBytes(path));
    return { data: Buffer.from(bytes).toString('base64'), stamp };
  });
  // Whether a file that couldn't be read was deleted: the page closes its tabs, as IntelliJ.
  connection.onRequest('fs.exists', (params) => exists(text(params, 'path')));
  connection.onRequest('fs.kind', (params) => kindOf(text(params, 'path')));
  // What an install would bring of a folder's npm packages.
  connection.onRequest('npm.lacking', (params) => packagesLacking(text(params, 'path')));
  // What the .editorconfig files above a file say of it, for its editor and as it's saved.
  connection.onRequest('editorconfig.of', (params) => editorConfigOf(text(params, 'path')));
  // Rename and Move in the Project view: a file or folder, over a file only when asked.
  connection.onRequest('fs.rename', (params) =>
    renameEntry(
      text(params, 'path'),
      text(params, 'to'),
      (params as { over?: unknown }).over === true,
    ),
  );
  // Copy and Paste: over what's there only when asked (`over: true`).
  connection.onRequest('fs.copy', (params) =>
    copyEntry(
      text(params, 'path'),
      text(params, 'to'),
      (params as { over?: unknown }).over === true,
    ),
  );
  // New File and New Directory: an empty file, or a folder (`directory: true`).
  // Scratch files: their folder, made if it isn't there (null without one), and a new one in it.
  connection.onRequest('scratches.folder', async () => {
    if (options.scratches === undefined) return null;
    await mkdir(options.scratches, { recursive: true });
    return options.scratches;
  });
  connection.onRequest('scratches.create', (params) => {
    if (options.scratches === undefined) throw new Error('No folder for scratch files');
    const extension = text(params, 'extension');
    const { text: content } = params as { text?: unknown };
    if (content !== undefined && typeof content !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'text must be a string');
    }
    return createScratch(options.scratches, extension, content);
  });
  connection.onRequest('fs.create', (params) =>
    createEntry(
      text(params, 'path'),
      (params as { directory?: unknown }).directory === true ? 'directory' : 'file',
    ),
  );
  // Only the latest search's answer is used (the page searches as the user types): a new one stops
  // the one still running.
  let searching: AbortController | undefined;

  /** Saves under way and their records, made after their answers, one after another. */
  let saves: Promise<void> = Promise.resolve();
  const recordSaved = async (
    path: string,
    texts: { before: Uint8Array; after: Uint8Array },
    label: string,
  ) => {
    try {
      const worktree = (await git(dirname(path), ['rev-parse', '--show-toplevel'])).trim();
      const file = relative(worktree, path).split(sep).join('/');
      await recordSave(worktree, file, texts, label, git);
    } catch {
      // Not in a git repository, or the record failed: the file's saved all the same.
    }
  };
  connection.onRequest('search.text', async (params) => {
    const p = params as {
      matchCase?: unknown;
      words?: unknown;
      regex?: unknown;
      masks?: unknown;
      replace?: unknown;
      limit?: unknown;
    };
    if (p.replace !== undefined && typeof p.replace !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'replace must be a string');
    }
    if (p.limit !== undefined && !(Number.isInteger(p.limit) && (p.limit as number) > 0)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'limit must be a positive integer');
    }
    const masks = p.masks ?? [];
    if (!Array.isArray(masks) || masks.some((mask) => typeof mask !== 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'masks must be strings');
    }
    searching?.abort();
    const controller = new AbortController();
    searching = controller;
    try {
      return await searchText(
        text(params, 'path'),
        {
          query: text(params, 'query'),
          matchCase: p.matchCase === true,
          words: p.words === true,
          regex: p.regex === true,
          masks: masks as string[],
          ...(p.replace === undefined ? {} : { replace: p.replace }),
          ...(p.limit === undefined ? {} : { limit: p.limit as number }),
        },
        options.rg,
        controller.signal,
      );
    } catch (error) {
      if (error instanceof BadQuery)
        throw new ResponseError(ErrorCodes.InvalidParams, error.message);
      throw error;
    }
  });
  // The TODO tool window's: apart from Find in Files' search, which a new one stops.
  connection.onRequest('search.todos', (params) => {
    const { words } = params as { words?: unknown };
    if (!Array.isArray(words) || !words.every((word) => typeof word === 'string' && word !== '')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'words must be a list of words');
    }
    return todoFiles(text(params, 'path'), words as string[], options.rg);
  });
  connection.onRequest('fs.write', async (params) => {
    const content = (params as { text?: unknown }).text;
    if (typeof content !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'text must be a string');
    }
    const path = text(params, 'path');
    // What made the change, for the Local History: Replace in Files; a plain save has none.
    const label = (params as { label?: unknown }).label;
    if (label !== undefined && typeof label !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'label must be a string');
    }
    // What the writer believes is on disk (its SHA-256, hex): a file that holds something else
    // isn't written over, and the answer gives what it holds, for the writer to resolve. Checked
    // here, just before the write, so nothing written between a check and the write is lost.
    const expected = (params as { expected?: unknown }).expected;
    if (expected !== undefined && typeof expected !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'expected must be a string');
    }
    // How it's written, UTF-8 unless said; and the encoding chosen for it, as `fs.read` takes it.
    const after = encodeFile(content, encodingOf(params, 'encoding') ?? 'utf-8');
    const chosen = encodingOf(params, 'chosen');
    const write = (async () => {
      const before = await readFile(path);
      if (expected !== undefined) {
        const there = decodeFile(before, chosen).text;
        if (sha256(there) !== expected) return { changed: there };
      }
      await writeTextFile(path, after);
      return { before };
    })();
    // Recorded after the answer: a record of the whole worktree takes a dozen git processes, over
    // a second for a save on Windows (CI). Records wait for the write too: git reading a file as
    // it's written over fails ("mmap failed", measured on Windows).
    saves = saves.then(() =>
      write.then(
        (done) =>
          'before' in done
            ? recordSaved(path, { before: done.before, after }, label ?? '')
            : undefined,
        () => undefined,
      ),
    );
    const done = await write;
    return 'changed' in done ? { changed: done.changed } : null;
  });
  /**
   * A request's commits to compare (a turn's snapshots), if it names them; or a commit, a branch
   * or a tag alone, to compare with the files as they are (Compare with Branch or Tag). With
   * `swapped`, the sides change places: `from` is the right one (Swap Branches).
   */
  const range = (
    params: unknown,
  ): { from: string; to: string | undefined; swapped: boolean } | undefined => {
    const p = params as { from?: unknown; to?: unknown; swapped?: unknown };
    if (typeof p.from !== 'string') return undefined;
    const to = typeof p.to === 'string' ? p.to : undefined;
    return { from: p.from, to, swapped: p.swapped === true };
  };
  // A worktree's changes since its last commit, or from one commit to another.
  // The Git tool window's Log: a page of commits, `max` after the first `skip`; of the branches
  // given, or of all; those a filter matches, if it's given.
  connection.onRequest('git.log', (params) => {
    const { skip, max } = params as { skip?: unknown; max?: unknown };
    if (!Number.isInteger(skip) || !Number.isInteger(max)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'skip and max must be integers');
    }
    const { worktree, branches, filter, graph } = logParams(params);
    return log(worktree, skip as number, max as number, git, branches, filter, graph);
  });
  // The Log's whole graph, for laying it out: as git.log's, without pages.
  connection.onRequest('git.graph', (params) => {
    const { worktree, branches, filter, graph } = logParams(params);
    return logGraph(worktree, git, branches, filter, graph);
  });
  // Commits by their hashes, in the order given: a page of the Log's rows, from its graph.
  connection.onRequest('git.commits', (params) => {
    const { hashes } = params as { hashes?: unknown };
    if (
      !Array.isArray(hashes) ||
      !hashes.every((h) => typeof h === 'string' && /^[0-9a-f]+$/.test(h))
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'hashes must be commits’ hashes');
    }
    return logCommits(text(params, 'worktree'), hashes as string[], git);
  });
  // A file's names through its renames, the latest first, from a revision: Show History's, whose
  // Show Only Affected Changes keeps to them.
  connection.onRequest('git.fileNames', async (params) => {
    const revision = text(params, 'revision');
    const { names } = await followed(
      text(params, 'worktree'),
      ['--end-of-options', revision],
      text(params, 'path'),
      git,
    );
    return names;
  });
  // The User filter's choices: the commits' authors, and who "me" is.
  connection.onRequest('git.authors', (params) => listAuthors(text(params, 'worktree'), git));
  // Show My Branches': each branch's exclusive commits' authors, and who "me" is.
  connection.onRequest('git.exclusiveAuthors', (params) =>
    exclusiveAuthors(text(params, 'path'), git),
  );
  // Not Cherry-Picked Commits': those of the Log's branches the one checked out hasn't.
  connection.onRequest('git.notPicked', (params) => {
    const { branches } = params as { branches?: unknown };
    if (!Array.isArray(branches) || !branches.every((b) => typeof b === 'string' && b !== '')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'branches must be a list of refs');
    }
    return notPicked(text(params, 'path'), branches as string[], git);
  });
  // The Log's branches pane: the local and remote branches.
  connection.onRequest('git.branches', (params) => listBranches(text(params, 'worktree'), git));
  connection.onRequest('git.recentCheckouts', (params) =>
    recentCheckouts(text(params, 'path'), git),
  );
  /** Where a request's push goes, if it says: a remote and a branch there. */
  const destination = (params: unknown) => {
    const p = params as { remote?: unknown; target?: unknown };
    return typeof p.remote === 'string' && typeof p.target === 'string'
      ? { remote: p.remote, target: p.target }
      : undefined;
  };
  // Credentials for git's remote commands: asked of the page, which answers with `askpass.answer`.
  const askSocket = socketPath();
  const scripts = writeAskPassScripts(
    options.askPassCommand ?? [process.execPath, process.argv[1] ?? ''],
  );
  const answers = new Map<string, (answer: Answer) => void>();
  let asked = 0;
  const askPass = new AskPass({
    socket: askSocket,
    scripts,
    display: process.env['DISPLAY'],
    prompt: (prompt) =>
      new Promise((resolve) => {
        const id = String(++asked);
        answers.set(id, resolve);
        connection.notify('askpass.prompt', { id, ...prompt });
      }),
    done: (session, failed) => {
      connection.notify('askpass.done', { session, failed });
    },
  });
  const askServer = listenForAskPass(askSocket, (message) => askPass.ask(message, git));
  connection.onRequest('askpass.answer', (params) => {
    const p = params as { answer?: unknown; useCredentialHelper?: unknown };
    const id = text(params, 'id');
    if (p.answer !== null && typeof p.answer !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'answer must be a string or null');
    }
    answers.get(id)?.({ answer: p.answer, useCredentialHelper: p.useCredentialHelper === true });
    answers.delete(id);
    return null;
  });
  // IntelliJ's "Use credential helper", as the page keeps it.
  connection.onRequest('askpass.configure', (params) => {
    askPass.useCredentialHelper =
      (params as { useCredentialHelper?: unknown }).useCredentialHelper === true;
    return null;
  });
  /** Git for remote commands, asking for credentials; silently, only what the page keeps. */
  const remote = askPass.git(git);
  const silentRemote = askPass.git(git, true);
  // What a push would send, and the push, of the checked-out branch: where it says, or by default.
  /** The commit Push All up to Here… pushes up to, as `upTo`; HEAD, without it. */
  const upToOf = (params: unknown) => {
    const upTo = (params as { upTo?: unknown }).upTo;
    if (upTo !== undefined && (typeof upTo !== 'string' || !/^[0-9a-f]{4,64}$/i.test(upTo))) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'upTo must be a commit hash');
    }
    return upTo;
  };
  /** The local branch a push sends, if not the one checked out. */
  const sourceOf = (params: unknown) => {
    const source = (params as { source?: unknown }).source;
    if (source !== undefined && (typeof source !== 'string' || source.startsWith('-'))) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'source must be a branch name');
    }
    return source;
  };
  connection.onRequest('git.outgoing', (params) =>
    outgoing(text(params, 'path'), git, destination(params), upToOf(params), sourceOf(params)),
  );
  connection.onRequest('git.push', (params) => {
    const to = destination(params);
    const p = params as { setUpstream?: unknown; tags?: unknown; force?: unknown; lease?: unknown };
    const setUpstream = p.setUpstream === true;
    if (p.tags !== undefined && p.tags !== 'all' && p.tags !== 'follow') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'tags must be all or follow');
    }
    const tags: { tags?: PushTags } = p.tags === undefined ? {} : { tags: p.tags };
    // A force push, expecting the remote's branch at `lease` when given.
    const force =
      p.force === true ? { force: typeof p.lease === 'string' ? { lease: p.lease } : {} } : {};
    return push(
      text(params, 'path'),
      remote,
      to && { ...to, setUpstream, ...tags, ...force },
      upToOf(params),
      sourceOf(params),
    );
  });
  // IntelliJ's check for a diverged remote, and its Fetch of the target to count what it has.
  connection.onRequest('git.divergence', (params) =>
    divergence(
      text(params, 'path'),
      { remote: text(params, 'remote'), target: text(params, 'target') },
      (params as { checkRemote?: unknown }).checkRemote === true,
      // As IntelliJ's check of the remote: without asking (`AuthenticationMode.SILENT`).
      silentRemote,
    ),
  );
  connection.onRequest('git.fetchTarget', (params) =>
    fetchTarget(
      text(params, 'path'),
      { remote: text(params, 'remote'), target: text(params, 'target') },
      remote,
    ),
  );
  // Git → Fetch: every remote, pruned.
  // Every remote; or one, the Pull dialog's.
  connection.onRequest('git.fetch', (params) => {
    const only = (params as { remote?: unknown }).remote;
    return fetchAll(text(params, 'path'), git, remote, typeof only === 'string' ? only : undefined);
  });
  // The Log branches pane's Update Selected, for a branch not checked out here.
  connection.onRequest('git.updateBranch', (params) =>
    updateBranch(text(params, 'path'), text(params, 'branch'), git, remote),
  );
  // Where a pull comes from: the branch, the remotes and the upstream.
  connection.onRequest('git.tracking', (params) => tracking(text(params, 'path'), git));
  /** A dialog's options, each among those it has. */
  const chosen = (params: unknown, known: readonly string[]): string[] => {
    const options = (params as { options?: unknown }).options ?? [];
    if (
      !Array.isArray(options) ||
      !options.every((o) => typeof o === 'string' && known.includes(o))
    ) {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        `options must be among ${known.join(', ')}`,
      );
    }
    return options as string[];
  };
  // Git → Pull…: a remote's branch merged, with the dialog's options.
  connection.onRequest('git.pull', (params) => {
    const worktree = text(params, 'path');
    const from = {
      remote: text(params, 'remote'),
      branch: text(params, 'branch'),
      options: chosen(params, PULL_OPTIONS),
    };
    return recording(worktree, 'Pull', git, () => pull(worktree, from, git, remote));
  });
  // Git → Merge…: a branch merged, with the dialog's options and its commit's message, if any.
  connection.onRequest('git.merge', (params) => {
    const worktree = text(params, 'path');
    const message = (params as { message?: unknown }).message;
    if (message !== undefined && typeof message !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'message must be a string');
    }
    const what = {
      branch: text(params, 'branch'),
      options: chosen(params, MERGE_OPTIONS),
      ...(message === undefined ? {} : { message }),
    };
    return recording(worktree, `Merge ${what.branch}`, git, () => merge(worktree, what, git));
  });
  // The branches not merged yet: the Merge dialog's.
  connection.onRequest('git.unmerged', (params) => unmerged(text(params, 'path'), git));
  // Update Project: the branch from its upstream, merged or rebased, local changes in the way saved
  // meanwhile (shelved or stashed).
  /** The remote branch an update is from, if not the upstream: Pull's with --rebase, or one chosen. */
  const updateFrom = (params: unknown): { from?: UpdateFrom } => {
    const from = (params as { from?: unknown }).from as Partial<UpdateFrom> | undefined;
    if (from === undefined) return {};
    if (typeof from.remote !== 'string' || typeof from.branch !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'from must name a remote and a branch');
    }
    return { from: { remote: from.remote, branch: from.branch, track: from.track === true } };
  };
  connection.onRequest('git.update', (params) => {
    const worktree = text(params, 'path');
    const p = params as { method?: unknown; save?: unknown };
    if (p.method !== 'merge' && p.method !== 'rebase' && p.method !== 'branchDefault') {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'method must be merge, rebase or branchDefault',
      );
    }
    if (p.save !== 'shelve' && p.save !== 'stash') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'save must be shelve or stash');
    }
    const method: UpdateMethod | 'branchDefault' = p.method;
    const save: SaveChanges = p.save;
    const options = { method, save, ...updateFrom(params) };
    return recording(worktree, options.from ? 'Pull' : 'Update Project', git, () =>
      update(worktree, options, git, remote),
    );
  });
  // Update Project's Reset to the Remote Branch; `losing`: the HEAD whose commits are agreed to be lost.
  connection.onRequest('git.resetToUpstream', (params) => {
    const worktree = text(params, 'path');
    const { save, losing } = params as { save?: unknown; losing?: unknown };
    if (save !== 'shelve' && save !== 'stash') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'save must be shelve or stash');
    }
    const options = {
      save,
      ...(typeof losing === 'string' ? { losing } : {}),
      ...updateFrom(params),
    } as const;
    return recording(worktree, 'Git reset', git, () =>
      resetToUpstream(worktree, options, git, remote),
    );
  });
  // Carries on with an update stopped at conflicts, once they're resolved: given back what it gave.
  connection.onRequest('git.continueUpdate', (params) => {
    const worktree = text(params, 'path');
    const resume = (params as { resume?: unknown }).resume as Partial<Resume> | undefined;
    const saved = resume?.saved as { how?: unknown; id?: unknown } | undefined;
    if (
      (resume?.method !== 'merge' && resume?.method !== 'rebase') ||
      typeof resume.before !== 'string' ||
      !COMMIT.test(resume.before) ||
      !Number.isInteger(resume.commits) ||
      (saved !== undefined &&
        saved.how !== 'stash' &&
        !(saved.how === 'shelve' && typeof saved.id === 'string' && SHELF_ID.test(saved.id)))
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'resume must be what the update gave');
    }
    const given = resume as Resume;
    return recording(worktree, 'Update Project', git, () => continueUpdate(worktree, given, git));
  });
  // Merge conflicts: the files, their versions, resolving them, and carrying on after.
  /** IntelliJ's Options on an annotation; its defaults when not given. */
  const blameOptions = (params: unknown): BlameOptions => {
    const { ignoreWhitespace = true, movements = 'none' } = params as {
      ignoreWhitespace?: unknown;
      movements?: unknown;
    };
    if (
      typeof ignoreWhitespace !== 'boolean' ||
      !MOVEMENTS.includes(movements as BlameOptions['movements'])
    ) {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        `ignoreWhitespace must be a boolean, movements among ${MOVEMENTS.join(', ')}`,
      );
    }
    return { ignoreWhitespace, movements: movements as BlameOptions['movements'] };
  };
  // A file as last committed, which its editor marks the changed lines against.
  connection.onRequest('git.committed', (params) =>
    committedText(
      text(params, 'path'),
      text(params, 'file'),
      git,
      gitBytes,
      encodingOf(params, 'chosen'),
    ),
  );
  // Who last changed each line of a file, given its text as the editor has it: IntelliJ's Annotate.
  // An annotation's base: the file's last commit on HEAD.
  connection.onRequest('git.lastCommit', (params) =>
    lastCommitOf(text(params, 'path'), text(params, 'file'), git),
  );
  // The editor's text (`contents`), or the file at a commit (`hash`: a hash, HEAD, or a branch or tag
  // in full): one of them.
  connection.onRequest('git.blame', async (params) => {
    const { contents, hash } = params as { contents?: unknown; hash?: unknown };
    if ((contents === undefined) === (hash === undefined)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'contents or hash must be given, not both');
    }
    if (contents !== undefined && typeof contents !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'contents must be a string');
    }
    const worktree = text(params, 'path');
    const file = text(params, 'file');
    const options = blameOptions(params);
    const blamed =
      typeof contents === 'string'
        ? {
            text: await textAsWritten(join(worktree, file), contents, encodingOf(params, 'chosen')),
          }
        : { revision: revisionOf(params) };
    return blame(worktree, file, blamed, git, options);
  });
  connection.onRequest('git.conflicts', (params) => listConflicts(text(params, 'path'), git));
  connection.onRequest('git.state', (params) => repositoryState(text(params, 'path'), git));
  // The Git menu's, during a merge or a rebase: Commit Merge and Continue Rebase, Skip Commit,
  // Abort Merge and Abort Rebase.
  connection.onRequest('git.continue', (params) => {
    const worktree = text(params, 'path');
    return recording(worktree, 'Continue', git, () =>
      continueOperation(worktree, git, rebaseEditor),
    );
  });
  connection.onRequest('git.skipCommit', (params) => {
    const worktree = text(params, 'path');
    return recording(worktree, 'Skip Commit', git, () => skipCommit(worktree, git, rebaseEditor));
  });
  connection.onRequest('git.abort', async (params) => {
    const worktree = text(params, 'path');
    const op = (params as { operation?: unknown }).operation;
    const named = {
      merge: 'Abort Merge',
      rebase: 'Abort Rebase',
      'cherry-pick': 'Abort Cherry-Pick',
      revert: 'Abort Revert',
    };
    if (op !== 'merge' && op !== 'rebase' && op !== 'cherry-pick' && op !== 'revert') {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'operation must be merge, rebase, cherry-pick or revert',
      );
    }
    await recording(worktree, named[op], git, () => abortOperation(worktree, op, git));
    return null;
  });
  /** A commit's hash, as the Log gives it: never an option. */
  const hashOf = (params: unknown, key = 'hash') => {
    const hash = text(params, key);
    if (!/^[0-9a-f]{4,64}$/i.test(hash)) {
      throw new ResponseError(ErrorCodes.InvalidParams, `${key} must be a commit hash`);
    }
    return hash;
  };
  /** A commit by its hash, a branch's or tag's full name, or HEAD: never an option. */
  const revisionOf = (params: unknown) => {
    const { hash } = params as { hash?: unknown };
    return hash === 'HEAD' || (typeof hash === 'string' && /^refs\/[^\s:]+$/.test(hash))
      ? hash
      : hashOf(params);
  };
  /** Commits' hashes, as the Log gives them: at least one, never an option. */
  const hashesOf = (params: unknown, key: string) => {
    const list = (params as Record<string, unknown> | undefined)?.[key];
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      !list.every((hash) => typeof hash === 'string' && /^[0-9a-f]{4,64}$/i.test(hash))
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, `${key} must be a list of commit hashes`);
    }
    return list as string[];
  };
  /** The branches whose name on a remote makes a commit there published: `protected`. */
  const protectedOf = (params: unknown) => {
    const named = (params as { protected?: unknown }).protected;
    if (!Array.isArray(named) || !named.every((n) => typeof n === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'protected must be a list of names');
    }
    return (name: string) => named.includes(name);
  };
  // The Log's Undo Commit…: the branch on a remote it's published on, if it is, nothing done.
  connection.onRequest('git.undoCommit', async (params) => {
    const worktree = text(params, 'path');
    const hash = hashOf(params);
    const named = protectedOf(params);
    return recording(worktree, 'Git undo commit', git, () =>
      undoCommit(worktree, hash, named, git),
    );
  });
  // The Log's Edit Commit Message…, Drop Commit and the others (Fixup…, Squash Into…, Interactively
  // Rebase from Here…): first whether it can be done (HEAD's commit, or
  // why not), then done, if HEAD is still there. Rewording touches no file, so nothing's recorded.
  connection.onRequest('git.editCheck', (params) => {
    const editing = (params as { editing?: unknown }).editing;
    const kinds: readonly unknown[] = [
      'reword',
      'drop',
      'fixup',
      'squash',
      'squashCommits',
      'rebase',
    ];
    if (!kinds.includes(editing)) {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'editing must be reword, drop, fixup, squash, squashCommits or rebase',
      );
    }
    return editCheck(
      text(params, 'path'),
      hashOf(params),
      editing as Editing,
      protectedOf(params),
      git,
    );
  });
  connection.onRequest('git.reword', (params) =>
    reword(
      text(params, 'path'),
      hashOf(params),
      text(params, 'message'),
      hashOf(params, 'head'),
      git,
    ),
  );
  connection.onRequest('git.drop', (params) => {
    const worktree = text(params, 'path');
    const hashes = hashesOf(params, 'hashes');
    const head = hashOf(params, 'head');
    return recording(worktree, 'Drop Commit', git, () => drop(worktree, hashes, head, git));
  });
  connection.onRequest('git.squash', (params) => {
    const worktree = text(params, 'path');
    const hashes = hashesOf(params, 'hashes');
    const message = text(params, 'message');
    const head = hashOf(params, 'head');
    return recording(worktree, 'Squash Commits', git, () =>
      squash(worktree, hashes, message, head, git),
    );
  });
  /** What Git → Rebase… chose. */
  const rebaseParamsOf = (params: unknown): RebaseParams => {
    const p = params as { onto?: unknown; upstream?: unknown; branch?: unknown };
    const given = (value: unknown) =>
      typeof value === 'string' && value !== '' ? value : undefined;
    const onto = given(p.onto);
    const upstream = given(p.upstream);
    const branch = given(p.branch);
    return {
      options: chosen(params, REBASE_OPTIONS) as RebaseParams['options'],
      ...(onto === undefined ? {} : { onto }),
      ...(upstream === undefined ? {} : { upstream }),
      ...(branch === undefined ? {} : { branch }),
    };
  };
  /** What an interactive rebase takes: from the Log's commit, or what Git → Rebase… chose. */
  const rebaseFrom = (params: unknown): RebaseFrom =>
    (params as { hash?: unknown }).hash === undefined ? rebaseParamsOf(params) : hashOf(params);
  // The Log's Interactive Rebase from Here… and Git → Rebase…'s --interactive: the commits for
  // their dialog, then the rebase.
  connection.onRequest('git.rebaseCommits', (params) =>
    rebaseCommits(text(params, 'path'), rebaseFrom(params), git),
  );
  connection.onRequest('git.autoSquashes', (params) => autoSquashes(text(params, 'path'), git));
  connection.onRequest('git.interactiveRebase', (params) => {
    const worktree = text(params, 'path');
    const from = rebaseFrom(params);
    const p = params as { expected?: unknown; entries?: unknown };
    const hashes = (list: unknown) =>
      Array.isArray(list) &&
      list.every((h) => typeof h === 'string' && /^[0-9a-f]{4,64}$/i.test(h));
    if (!hashes(p.expected)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'expected must be a list of commit hashes');
    }
    const entries = p.entries;
    const actions: readonly unknown[] = ['pick', 'edit', 'reword', 'fixup', 'drop'];
    if (
      !Array.isArray(entries) ||
      !entries.every((e: Partial<Record<keyof RebaseEntry, unknown>> | null) => {
        if (typeof e !== 'object' || e === null) return false;
        return (
          actions.includes(e.action) &&
          hashes([e.hash]) &&
          (e.message === undefined || typeof e.message === 'string')
        );
      })
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'entries must be rebase entries');
    }
    return recording(worktree, 'Interactive Rebase', git, () =>
      interactiveRebase(
        worktree,
        from,
        p.expected as string[],
        entries as RebaseEntry[],
        rebaseEditor,
        git,
      ),
    );
  });
  // Their notification's Undo: HEAD back where it was before, unless it has moved since.
  connection.onRequest('git.undoEdit', (params) => {
    const worktree = text(params, 'path');
    return undoEdit(
      worktree,
      hashOf(params, 'before'),
      hashOf(params, 'after'),
      protectedOf(params),
      git,
    );
  });
  // The Log's Cherry-Pick: `protected` names the branches on a remote that make a commit
  // published, its message then saying where it's from.
  connection.onRequest('git.cherryPick', async (params) => {
    const worktree = text(params, 'path');
    const hash = hashOf(params);
    const named = protectedOf(params);
    const published = await protectedBranchHolding(worktree, hash, named, git);
    return recording(worktree, 'Cherry-Pick', git, () =>
      applyCommit(worktree, 'cherry-pick', hash, published !== undefined, git),
    );
  });
  // The Log's Revert Commit.
  connection.onRequest('git.revert', (params) => {
    const worktree = text(params, 'path');
    const hash = hashOf(params);
    return recording(worktree, 'Revert', git, () =>
      applyCommit(worktree, 'revert', hash, false, git),
    );
  });
  // Continue Cherry-Pick, and either carried on once its conflicts are resolved.
  connection.onRequest('git.continueApplying', (params) => {
    const worktree = text(params, 'path');
    const how = (params as { operation?: unknown }).operation;
    if (how !== 'cherry-pick' && how !== 'revert') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'operation must be cherry-pick or revert');
    }
    return recording(worktree, how === 'revert' ? 'Revert' : 'Continue Cherry-Pick', git, () =>
      continueApplying(worktree, how, git),
    );
  });
  // The branches popup's, as IntelliJ's: each that changes files recorded in the Local History.
  /**
   * A checkout or reset, recorded in the Local History as `label`, as the answer to IntelliJ's smart
   * operation dialog asks about local changes in its way: `force` overwrites them; `save` ('stash'
   * or 'shelve') saves them, by the operation's name, and puts them back after, and answers whether
   * they went back.
   */
  const smartly = async (
    params: unknown,
    label: string,
    operation: 'Checkout' | 'Reset',
    run: (force: boolean) => Promise<void>,
  ): Promise<{ restored: boolean } | null> => {
    const worktree = text(params, 'path');
    const p = params as { force?: unknown; save?: unknown };
    if (p.save === 'stash' || p.save === 'shelve') {
      const how = p.save;
      const restored = await recording(worktree, label, git, () =>
        preserving(worktree, how, operation, new Date(), git, () => run(false)),
      );
      return { restored };
    }
    await recording(worktree, label, git, () => run(p.force === true));
    return null;
  };
  connection.onRequest('git.checkout', async (params) => {
    const worktree = text(params, 'path');
    const branch = text(params, 'branch');
    const remote = (params as { remote?: unknown }).remote === true;
    return smartly(params, `Checkout ${branch}`, 'Checkout', (force) =>
      checkout(worktree, branch, remote, git, force),
    );
  });
  // The branches popup's Checkout of a remote branch whose local branch exists.
  connection.onRequest('git.hasCommitsNotIn', (params) =>
    hasCommitsNotIn(text(params, 'path'), text(params, 'branch'), text(params, 'of'), git),
  );
  // Show Diff with Working Tree's Get from Branch, recorded in the Local History as IntelliJ's.
  connection.onRequest('git.getFrom', async (params) => {
    const worktree = text(params, 'path');
    const ref = text(params, 'ref');
    const [checkout, remove] = [files(params, 'checkout'), files(params, 'remove')];
    await recording(worktree, `Get from ${ref}`, git, () =>
      getFrom(worktree, ref, [...checkout], [...remove], git),
    );
    return null;
  });
  connection.onRequest('git.checkoutRevision', async (params) => {
    const worktree = text(params, 'path');
    const reference = text(params, 'reference');
    return smartly(params, `Checkout ${reference}`, 'Checkout', (force) =>
      checkoutDetached(worktree, reference, git, force),
    );
  });
  connection.onRequest('git.createBranch', async (params) => {
    const worktree = text(params, 'path');
    const p = params as { from?: unknown; checkout?: unknown; overwrite?: unknown };
    const branch: NewBranch = {
      name: text(params, 'name'),
      ...(typeof p.from === 'string' ? { from: p.from } : {}),
      checkout: p.checkout === true,
      overwrite: p.overwrite === true,
    };
    return smartly(params, `New Branch ${branch.name}`, 'Checkout', (force) =>
      createBranch(worktree, branch, git, force),
    );
  });
  // Git → New Tag…'s.
  connection.onRequest('git.tags', (params) => listTags(text(params, 'path'), git));
  connection.onRequest(
    'git.resolveRevision',
    async (params) =>
      (await resolveRevision(text(params, 'path'), text(params, 'revision'), git)) ?? null,
  );
  connection.onRequest('git.validRevision', (params) =>
    validRevision(text(params, 'path'), text(params, 'revision'), git),
  );
  connection.onRequest('git.createTag', async (params) => {
    const p = params as { commit?: unknown; message?: unknown; force?: unknown };
    const tag: NewTag = {
      name: text(params, 'name'),
      ...(typeof p.commit === 'string' ? { commit: p.commit } : {}),
      ...(typeof p.message === 'string' ? { message: p.message } : {}),
      force: p.force === true,
    };
    await createTag(text(params, 'path'), tag, git);
    return null;
  });
  // The Log's branches pane's Delete, on a tag, and its Restore.
  connection.onRequest('git.deleteTag', (params) =>
    deleteTag(text(params, 'path'), text(params, 'name'), git),
  );
  connection.onRequest('git.deleteRemoteTag', (params) =>
    deleteRemoteTag(text(params, 'path'), text(params, 'name'), text(params, 'hash'), git, remote),
  );
  // The branches popup's Push to, on a tag.
  connection.onRequest('git.pushTag', (params) =>
    pushTag(text(params, 'path'), text(params, 'name'), text(params, 'remote'), remote),
  );
  connection.onRequest('git.restoreTag', async (params) => {
    await restoreTag(text(params, 'path'), text(params, 'name'), text(params, 'hash'), git);
    return null;
  });
  // Git → Reset HEAD…'s and the Log's reset, recorded in Local History as IntelliJ's ("Git reset");
  // with `save`, a Smart Reset.
  connection.onRequest('git.reset', async (params) => {
    const worktree = text(params, 'path');
    const p = params as { mode?: unknown; commit?: unknown };
    if (p.mode !== 'mixed' && p.mode !== 'soft' && p.mode !== 'hard' && p.mode !== 'keep') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'mode must be mixed, soft, hard or keep');
    }
    const mode = p.mode;
    const commit = typeof p.commit === 'string' ? p.commit : undefined;
    return smartly(params, 'Git reset', 'Reset', () => resetHead(worktree, mode, commit, git));
  });
  connection.onRequest('git.renameBranch', async (params) => {
    await renameBranch(text(params, 'path'), text(params, 'from'), text(params, 'to'), git);
    return null;
  });
  connection.onRequest('git.deleteBranch', (params) =>
    deleteBranch(text(params, 'path'), text(params, 'name'), git),
  );
  connection.onRequest('git.deleteRemoteBranch', async (params) => {
    const name = text(params, 'name');
    if (!/^[^/]+\/./.test(name)) {
      throw new ResponseError(
        ErrorCodes.InvalidParams,
        'name must be a remote branch: remote/branch',
      );
    }
    await deleteRemoteBranch(text(params, 'path'), name, remote);
    return null;
  });
  connection.onRequest('git.restoreBranch', async (params) => {
    await restoreBranch(text(params, 'path'), text(params, 'name'), text(params, 'hash'), git);
    return null;
  });
  connection.onRequest('git.mergeBranch', (params) => {
    const worktree = text(params, 'path');
    const branch = text(params, 'branch');
    const how = (params as { save?: unknown }).save;
    if (how !== 'stash' && how !== 'shelve') {
      return recording(worktree, `Merge ${branch}`, git, () => mergeBranch(worktree, branch, git));
    }
    // Smart Merge: local changes in the way saved first, and put back after; at conflicts, kept
    // saved and given back, for `git.restoreSaved` once the merge is committed.
    return recording(worktree, `Merge ${branch}`, git, async () => {
      const saved = await saveLocal(worktree, how, 'Merge', new Date(), git);
      let result: Awaited<ReturnType<typeof mergeBranch>>;
      try {
        result = await mergeBranch(worktree, branch, git);
      } catch (error) {
        if (saved) await restore(worktree, saved, git);
        throw error;
      }
      if (result === 'conflicts' && saved) return { result, saved };
      return { result, restored: saved ? await restore(worktree, saved, git) : true };
    });
  });
  // Smart Merge's changes, put back once its conflicts are resolved: whether they went back.
  connection.onRequest('git.restoreSaved', (params) => {
    const saved = (params as { saved?: { how?: unknown; id?: unknown } }).saved;
    const valid =
      saved?.how === 'stash' || (saved?.how === 'shelve' && typeof saved.id === 'string');
    if (!valid) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'saved must be where changes were saved');
    }
    return restore(text(params, 'path'), saved as Saved, git);
  });
  connection.onRequest('git.rebaseOnto', (params) => {
    const worktree = text(params, 'path');
    const onto = text(params, 'onto');
    return recording(worktree, `Rebase onto ${onto}`, git, () => rebaseOnto(worktree, onto, git));
  });
  // Git → Rebase…, recorded as IntelliJ's Rebase onto.
  connection.onRequest('git.rebase', (params) => {
    const worktree = text(params, 'path');
    const rebaseParams = rebaseParamsOf(params);
    const base = rebaseParams.onto ?? rebaseParams.upstream ?? 'its root';
    return recording(worktree, `Rebase onto ${base}`, git, () =>
      rebase(worktree, rebaseParams, git),
    );
  });
  connection.onRequest('git.mergeRevisions', (params) =>
    mergeRevisions(
      text(params, 'path'),
      text(params, 'file'),
      git,
      gitBytes,
      encodingOf(params, 'chosen'),
    ),
  );
  connection.onRequest('git.acceptSide', async (params) => {
    const worktree = text(params, 'path');
    const side = (params as { side?: unknown }).side;
    if (side !== 'yours' && side !== 'theirs') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'side must be yours or theirs');
    }
    const named = [...files(params)];
    await recording(worktree, side === 'yours' ? 'Accept Yours' : 'Accept Theirs', git, () =>
      acceptSide(worktree, named, side, git),
    );
    return null;
  });
  connection.onRequest('git.resolve', async (params) => {
    const worktree = text(params, 'path');
    const file = text(params, 'file');
    const merged = (params as { text?: unknown }).text;
    if (typeof merged !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'text must be a string');
    }
    const chosen = encodingOf(params, 'chosen');
    await recording(worktree, 'Merge', git, () =>
      resolveWith(worktree, file, merged, git, gitBytes, chosen),
    );
    return null;
  });
  // Define Remote: whether its URL answers, and adding it.
  connection.onRequest('git.checkRemote', (params) =>
    checkRemote(text(params, 'path'), text(params, 'url'), remote),
  );
  connection.onRequest('git.addRemote', (params) =>
    addRemote(
      text(params, 'path'),
      {
        name: text(params, 'name'),
        url: text(params, 'url'),
        fetch: (params as { fetch?: unknown }).fetch === true,
      },
      remote,
    ),
  );
  // Manage Remotes: the remotes, removing one, and changing one's name or URL.
  connection.onRequest('git.remotes', (params) => listRemotes(text(params, 'path'), git));
  connection.onRequest('git.removeRemote', async (params) => {
    await removeRemote(text(params, 'path'), text(params, 'name'), git);
    return null;
  });
  connection.onRequest('git.changeRemote', async (params) => {
    await changeRemote(
      text(params, 'path'),
      { name: text(params, 'fromName'), url: text(params, 'fromUrl') },
      {
        name: text(params, 'name'),
        url: text(params, 'url'),
        fetch: (params as { fetch?: unknown }).fetch === true,
      },
      remote,
    );
    return null;
  });
  connection.onRequest('git.tracked', (params) => {
    const files = (params as { files?: unknown }).files;
    if (!Array.isArray(files) || !files.every((f) => typeof f === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    return trackedFiles(text(params, 'path'), files, git);
  });
  // With `merged`, a merge's other parents: its changes against all of them, as IntelliJ's.
  connection.onRequest('git.changes', async (params) => {
    const worktree = text(params, 'path');
    const between = range(params);
    const merged = (params as { merged?: unknown }).merged;
    if (merged !== undefined) {
      if (
        !between?.to ||
        !Array.isArray(merged) ||
        !merged.every((p): p is string => typeof p === 'string' && /^[0-9a-f]{4,64}$/i.test(p))
      ) {
        throw new ResponseError(
          ErrorCodes.InvalidParams,
          'merged must be commit hashes, with from and to',
        );
      }
      return listMergedChanges(worktree, [between.from, ...merged], between.to, git);
    }
    if (!between) return listChanges(worktree, git);
    const folders = foldersIn(between.from);
    const changes = await (folders
      ? differingFiles(worktree, folders, (folder) => folderFiles(folder, git, options.rg))
      : listChangesBetween(worktree, between.from, between.to, git));
    return between.swapped ? changes.map(reversed) : changes;
  });
  /** Before a path, in place of a revision: no ref's name has a `:`. */
  const FILE = 'file:';
  // A file's two sides for its diff: as last committed (where it was, if renamed), and as it is;
  // or at one commit and another; or another file (`from` is `file:` and its path) and it, or the
  // one of its name in another folder (`foldersIn`), both as they are. Binary, if either side is, in base64: JSON carries no bytes.
  connection.onRequest('git.diff', async (params) => {
    const worktree = text(params, 'path');
    const file = text(params, 'file');
    const chosen = encodingOf(params, 'chosen');
    const between = range(params);
    const folders = between && foldersIn(between.from);
    let sides: (Uint8Array | undefined)[];
    /** The file's path on the other side, where it was renamed since. */
    let renamed: string | undefined;
    if (folders) {
      const left = join(folders.left, file.slice(folders.right.length));
      sides = await Promise.all(
        [left, join(worktree, file)].map((path) => refusing(bytesIfThere(path))),
      );
    } else if (between?.from.startsWith(FILE)) {
      sides = await Promise.all(
        [between.from.slice(FILE.length), join(worktree, file)].map((path) =>
          refusing(readFileBytes(path)),
        ),
      );
    } else if (between) {
      const { from, to } = between;
      // From before a session: with the files git doesn't track, which it may have changed too.
      const listed = from.startsWith(SESSIONS)
        ? sessionChanges(worktree, from.slice(SESSIONS.length), git)
        : listChangesBetween(worktree, from, to, git);
      const change = (await listed).find((c) => c.path === file);
      renamed = change?.from;
      sides = await Promise.all([
        bytesAt(worktree, from, change?.from ?? file, gitBytes),
        to !== undefined
          ? bytesAt(worktree, to, file, gitBytes)
          : change?.status === 'deleted'
            ? undefined
            : refusing(readFileBytes(join(worktree, file))),
      ]);
      // Not in it, and not changed since (untracked): said, in IntelliJ's words
      // (`GitCompareWithRefAction`), of a branch or a tag named in full.
      if (to === undefined && change === undefined && sides[0] === undefined) {
        const tag = from.startsWith('refs/tags/');
        const name = from.replace(/^refs\/(heads|remotes|tags)\//, '');
        throw new ResponseError(
          ErrorCodes.InvalidParams,
          `File ${file} doesn't exist in ${tag ? 'tag' : 'branch'} '${name}'`,
        );
      }
    } else {
      const change = (await listChanges(worktree, git)).find((c) => c.path === file);
      renamed = change?.from;
      sides = await Promise.all([
        bytesAt(worktree, 'HEAD', change?.from ?? file, gitBytes),
        change?.status === 'deleted' ? undefined : refusing(readFileBytes(join(worktree, file))),
      ]);
    }
    const [original, current] = between?.swapped ? sides.reverse() : sides;
    if (sides.some((side) => side !== undefined && isBinary(side))) {
      return { binary: true, original: base64(original), text: base64(current) };
    }
    const decode = (side: Uint8Array | undefined) =>
      side === undefined ? '' : decodeFile(side, chosen).text;
    return {
      original: decode(original),
      text: decode(current),
      ...(renamed === undefined ? {} : { from: renamed }),
    };
  });
  // A file as it was at a commit, for Open Repository Version: its text, or that it's binary; or
  // its bytes, in base64, when asked (`bytes: true`, an image); null where the commit hasn't it.
  connection.onRequest('git.fileAt', async (params) => {
    const chosen = encodingOf(params, 'chosen');
    const bytes = await bytesAt(
      text(params, 'path'),
      hashOf(params),
      text(params, 'file'),
      gitBytes,
    );
    if (bytes === undefined) return null;
    if ((params as { bytes?: unknown }).bytes === true) {
      return { data: Buffer.from(bytes).toString('base64') };
    }
    return isBinary(bytes) ? { binary: true } : { text: decodeFile(bytes, chosen).text };
  });
  connection.onRequest('git.ignored', (params) => listIgnored(text(params, 'path'), git));
  // Rolls back the files named, as they're changed now; gives the changes left.
  // Of the files named, those git has as untracked: what's tracked isn't staged (IntelliJ's Add
  // takes a folder's unversioned files alone, `getUnversionedDescendantsRecursively`).
  connection.onRequest('git.excludeFile', (params) => excludeFile(text(params, 'path'), git));
  connection.onRequest('git.add', async (params) => {
    const worktree = text(params, 'path');
    const p = params as { files?: unknown };
    if (!Array.isArray(p.files) || !p.files.every((f) => typeof f === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    const files = new Set(p.files);
    const untracked = (await listChanges(worktree, git))
      .filter((c) => c.status === 'untracked' && files.has(c.path))
      .map((c) => c.path);
    await addFiles(worktree, untracked, git);
    return null;
  });
  connection.onRequest('git.rollback', async (params) => {
    const worktree = text(params, 'path');
    const p = params as { files?: unknown; deleteAdded?: unknown };
    if (!Array.isArray(p.files) || !p.files.every((f) => typeof f === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    const files = new Set(p.files);
    const changes = (await listChanges(worktree, git)).filter((c) => files.has(c.path));
    await recording(worktree, 'Rollback', git, () =>
      rollback(worktree, changes, p.deleteAdded === true, git),
    );
    return listChanges(worktree, git);
  });
  // Commits the files named, as changed now, with the message given; gives the changes left. Of a
  // file in `parts`, the text given, in the encoding it's in (`chosen` for it).
  connection.onRequest('git.commit', async (params) => {
    const worktree = text(params, 'path');
    const message = text(params, 'message');
    const p = params as Partial<
      Record<'files' | 'amend' | 'signOff' | 'author' | 'parts', unknown>
    >;
    if (!Array.isArray(p.files) || !p.files.every((f) => typeof f === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    const files = new Set(p.files);
    const changes = (await listChanges(worktree, git)).filter((c) => files.has(c.path));
    const { parts = [] } = p;
    if (!Array.isArray(parts)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'parts must be a list');
    }
    const options = {
      amend: p.amend === true,
      signOff: p.signOff === true,
      parts: await Promise.all(
        parts.map(async (part: unknown) => {
          const path = text(part, 'path');
          const written = (part as { text?: unknown }).text;
          // Only of a file that's committed; it may be left empty.
          if (typeof written !== 'string' || !files.has(path)) {
            throw new ResponseError(ErrorCodes.InvalidParams, 'parts must be texts of the files');
          }
          const chosen = encodingOf(part, 'chosen');
          return { path, contents: await textAsWritten(join(worktree, path), written, chosen) };
        }),
      ),
      ...(p.author === undefined ? {} : { author: text(params, 'author') }),
    };
    await commit(worktree, changes, message, options, git);
    return listChanges(worktree, git);
  });
  /** A request's list of files, by path: its `files`, or another `key`. */
  const files = (params: unknown, key = 'files'): Set<string> => {
    const list = (params as Record<string, unknown>)[key];
    if (!Array.isArray(list) || !list.every((f) => typeof f === 'string')) {
      throw new ResponseError(ErrorCodes.InvalidParams, `${key} must be a list of paths`);
    }
    return new Set(list);
  };
  /** A request's shelved list, stash or record, as the lists name them. */
  const named = (params: unknown, key: 'id' | 'ref' | 'commit', pattern: RegExp): string => {
    const value = text(params, key);
    if (!pattern.test(value)) throw new ResponseError(ErrorCodes.InvalidParams, `bad ${key}`);
    return value;
  };
  const SHELF_ID = /^\d+-\d+$/;
  /** A commit's full hash: the Local History's records. */
  const COMMIT = /^[0-9a-f]{40,64}$/;
  const STASH_REF = /^stash@\{\d+\}$/;
  const flag = (params: unknown, key: string) => (params as Record<string, unknown>)[key] === true;
  // Shelves the files named, as changed now, under the message given; gives the changes left.
  connection.onRequest('git.shelve', async (params) => {
    const worktree = text(params, 'path');
    const message = text(params, 'message');
    const named = files(params);
    const changes = (await listChanges(worktree, git)).filter((c) => named.has(c.path));
    await recording(worktree, 'Shelve Changes', git, () => shelve(worktree, changes, message, git));
    return listChanges(worktree, git);
  });
  connection.onRequest('git.shelves', (params) => listAllShelves(text(params, 'path'), git));
  /** A shelved list's id, and some of its files, if given. */
  const shelvedOf = (params: unknown) => {
    const id = named(params, 'id', SHELF_ID);
    const some =
      (params as { files?: unknown }).files === undefined ? undefined : [...files(params)];
    if (some?.length === 0) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    return { id, some };
  };
  // 'conflicts' leaves the list on the shelf: `git.unshelved` takes it off, once they're resolved.
  connection.onRequest('git.unshelve', (params) => {
    const worktree = text(params, 'path');
    const { id, some } = shelvedOf(params);
    const keep = (params as { keep?: unknown }).keep === true;
    return recording(worktree, 'Unshelve', git, () => unshelve(worktree, id, git, some, keep));
  });
  connection.onRequest('git.unshelved', async (params) => {
    const { id, some } = shelvedOf(params);
    await unshelved(text(params, 'path'), id, git, some);
    return null;
  });
  // A commit's files' Cherry-Pick or Revert Selected Changes, recorded as IntelliJ's activities are
  // named.
  connection.onRequest('git.applyChanges', (params) => {
    const worktree = text(params, 'path');
    const from = hashOf(params, 'from');
    const to = hashOf(params, 'to');
    const paths = [...files(params)];
    // None would be all of them.
    if (paths.length === 0) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'files must be a list of paths');
    }
    const { reverse } = params as { reverse?: unknown };
    if (typeof reverse !== 'boolean') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'reverse must be true or false');
    }
    return recording(worktree, reverse ? 'Rollback' : 'Apply patch', git, () =>
      applyChanges(worktree, { from, to }, paths, reverse, git),
    );
  });
  // Undoes what an agent's turn changed in `files`; gives those with later changes in the way, and
  // then nothing's changed.
  connection.onRequest('agent.rollBack', (params) => {
    const worktree = text(params, 'path');
    const turn = { from: hashOf(params, 'from'), to: hashOf(params, 'to') };
    const chosen = files(params);
    return recording(worktree, 'Roll back a turn', git, () =>
      rollBackTurn(worktree, turn, chosen, git),
    );
  });
  // What several commits changed together (`hashes`, oldest first): the two trees it's between.
  connection.onRequest('git.zippedRange', (params) =>
    zippedRange(text(params, 'path'), hashesOf(params, 'hashes'), git),
  );
  // Create Patch…: what a commit changed in `files` (all, if none), or several commits' changes
  // zipped (`hashes`, oldest first), or without `to`, the working tree's changes (`untracked` files
  // among them), written to `file`, or answered for the clipboard.
  connection.onRequest('git.createPatch', async (params) => {
    const worktree = text(params, 'path');
    const p = params as {
      to?: unknown;
      files?: unknown;
      untracked?: unknown;
      reverse?: unknown;
      message?: unknown;
      file?: unknown;
    };
    // The working tree's changes are since HEAD, or before the first commit, since nothing.
    const head = () =>
      git(worktree, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
        () => 'HEAD',
        () => EMPTY_TREE,
      );
    const range =
      (params as { hashes?: unknown }).hashes !== undefined
        ? await zippedRange(worktree, hashesOf(params, 'hashes'), git)
        : p.to === undefined && (params as { from?: unknown }).from === undefined
          ? { from: await head() }
          : {
              from: hashOf(params, 'from'),
              to: p.to === undefined ? undefined : hashOf(params, 'to'),
            };
    const paths = p.files === undefined ? [] : [...files(params)];
    if (typeof p.reverse !== 'boolean') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'reverse must be true or false');
    }
    if (p.message !== undefined && typeof p.message !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'message must be a string');
    }
    const patch = await createPatch(
      worktree,
      range,
      paths,
      {
        base: text(params, 'base'),
        reverse: p.reverse,
        ...(p.untracked === undefined ? {} : { untracked: [...files(params, 'untracked')] }),
        ...(p.message === undefined ? {} : { message: p.message }),
      },
      git,
    );
    if (p.file === undefined) return { text: decodeFile(patch).text };
    await writePatch(text(params, 'file'), patch);
    return null;
  });
  // Get from Revision: the file as the commit has it, in the Local History as IntelliJ's activity.
  connection.onRequest('git.getVersion', async (params) => {
    const worktree = text(params, 'path');
    // A commit's hash, or a branch or tag in full (`refs/heads/main`), which is never an option.
    const ref = (params as { ref?: unknown }).ref;
    const hash = typeof ref === 'string' && /^refs\/[^\s:]+$/.test(ref) ? ref : hashOf(params);
    const file = text(params, 'file');
    // Where the commit has it, if not there (renamed since).
    const source =
      (params as { source?: unknown }).source === undefined ? file : text(params, 'source');
    await recording(worktree, 'Get from VCS', git, () =>
      getVersion(worktree, hash, file, git, gitBytes, source),
    );
    return null;
  });
  connection.onRequest('git.renameShelf', (params) => {
    const message = (params as { message?: unknown }).message;
    // Any text, a blank one too, as IntelliJ's.
    if (typeof message !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'message must be a string');
    }
    return renameShelf(text(params, 'path'), named(params, 'id', SHELF_ID), message, git).then(
      () => null,
    );
  });
  connection.onRequest('git.restoreShelf', (params) =>
    restoreShelf(text(params, 'path'), named(params, 'id', SHELF_ID), git).then(() => null),
  );
  connection.onRequest('git.deleteShelf', (params) =>
    deleteShelf(text(params, 'path'), named(params, 'id', SHELF_ID), git).then(() => null),
  );
  connection.onRequest('git.stashes', (params) => listStashes(text(params, 'path'), git));
  connection.onRequest('git.stash', (params) =>
    recording(text(params, 'path'), 'Stash Changes', git, () =>
      stash(
        text(params, 'path'),
        // A stash may have no message: git names it after the last commit.
        typeof (params as { message?: unknown }).message === 'string'
          ? (params as { message: string }).message
          : '',
        {
          keepIndex: flag(params, 'keepIndex'),
          includeUntracked: flag(params, 'includeUntracked'),
        },
        git,
      ),
    ).then(() => null),
  );
  connection.onRequest('git.unstash', (params) => {
    const worktree = text(params, 'path');
    const ref = named(params, 'ref', STASH_REF);
    const options = {
      pop: flag(params, 'pop'),
      reinstateIndex: flag(params, 'reinstateIndex'),
      // As a new branch, if named.
      ...((params as { branch?: unknown }).branch === undefined
        ? {}
        : { branch: text(params, 'branch') }),
    };
    return recording(worktree, 'Unstash Changes', git, () => unstash(worktree, ref, options, git));
  });
  // Local History: a worktree's records, a file's versions in them, and reverting to one.
  // After the saves' records: in the order they were asked for.
  connection.onRequest('history.record', async (params) => {
    await saves;
    await recordHistory(text(params, 'path'), 'External change', git);
    return null;
  });
  connection.onRequest('history.label', async (params) => {
    await saves;
    await recordHistory(text(params, 'path'), text(params, 'label'), git, { always: true });
    return null;
  });
  connection.onRequest('history.file', async (params) => {
    await saves;
    return fileHistory(text(params, 'path'), text(params, 'file'), git);
  });
  connection.onRequest('history.recent', async (params) => {
    await saves;
    return recentChanges(text(params, 'path'), git);
  });
  connection.onRequest('history.search', async (params) => {
    await saves;
    return searchHistory(text(params, 'path'), text(params, 'file'), text(params, 'query'), git);
  });
  connection.onRequest('history.text', async (params) => ({
    text:
      (await textIn(
        text(params, 'path'),
        named(params, 'commit', COMMIT),
        text(params, 'file'),
        gitBytes,
        encodingOf(params, 'chosen'),
      )) ?? null,
  }));
  connection.onRequest('history.revert', async (params) => {
    const worktree = text(params, 'path');
    const file = text(params, 'file');
    const commit = named(params, 'commit', COMMIT);
    await saves;
    await recording(worktree, 'Revert', git, () => revert(worktree, file, commit, git));
    return null;
  });
  // A folder's: its files changed since a record, and reverting them all to it.
  connection.onRequest('history.folderChanges', async (params) => {
    const worktree = text(params, 'path');
    await saves;
    return folderChanges(worktree, folderOf(params), named(params, 'commit', COMMIT), git);
  });
  connection.onRequest('history.revertFolder', async (params) => {
    const worktree = text(params, 'path');
    const folder = folderOf(params);
    const commit = named(params, 'commit', COMMIT);
    await saves;
    await recording(worktree, 'Revert', git, () => revertFolder(worktree, folder, commit, git));
    return null;
  });
  connection.onRequest('git.dropStash', (params) =>
    dropStash(text(params, 'path'), named(params, 'ref', STASH_REF), git).then(() => null),
  );
  connection.onRequest('git.clearStashes', (params) =>
    clearStashes(text(params, 'path'), git).then(() => null),
  );
  connection.onRequest('git.lastMessage', (params) => lastMessage(text(params, 'path'), git));
  connection.onRequest('agent.turns', (params) => listTurns(text(params, 'path'), git));
  // Which turn wrote each line of a file, given its text, as it is or in a turn's snapshot (`at`):
  // null where there have been none, or `at` is another commit.
  connection.onRequest('agent.writers', async (params) => {
    const worktree = text(params, 'path');
    const { path: file, text: contents } = fileOf({
      ...(params as object),
      path: (params as { file?: unknown }).file,
    });
    const underWay = await turns.underWay(worktree);
    const { at } = params as { at?: unknown };
    return lineWriters(
      worktree,
      file,
      await textAsWritten(join(worktree, file), contents, encodingOf(params, 'chosen')),
      underWay,
      git,
      blameOptions(params),
      Date.now(),
      at === undefined ? undefined : hashOf(params, 'at'),
    );
  });
  // What a session changed in the worktree, from before it to the files as they are.
  connection.onRequest('agent.changes', (params) =>
    sessionChanges(text(params, 'path'), text(params, 'session'), git),
  );
  connection.onRequest('git.addWorktree', (params) => {
    const p = params as { create?: unknown; from?: unknown } | null;
    return addWorktree(
      repoOf(params),
      {
        path: text(params, 'path'),
        branch: text(params, 'branch'),
        create: p?.create === true,
        ...(typeof p?.from === 'string' ? { from: p.from } : {}),
      },
      git,
    );
  });
  connection.onRequest('git.removeWorktree', (params) =>
    removeWorktree(
      repoOf(params),
      text(params, 'path'),
      (params as { force?: unknown }).force === true,
      git,
    ),
  );
  const terminals = new Terminals(options.pty ?? nodePty, (method, params) => {
    connection.notify(method, params);
  });
  const id = (params: unknown): number => {
    const value = (params as { id?: unknown } | null)?.id;
    if (typeof value !== 'number') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'id must be a number');
    }
    return value;
  };
  const size = (params: unknown, key: 'cols' | 'rows'): number => {
    const value = (params as Record<string, unknown>)[key];
    return typeof value === 'number' && value > 0 ? Math.floor(value) : key === 'cols' ? 80 : 24;
  };
  // Agents report their status through hooks, to a socket of this host's.
  const hooks = socketPath();
  // Each agent's folder, and its turns' snapshots.
  const agents = new Map<string, string>();
  const turns = new TurnRecorder(git);
  /** The worktree an agent opened in one folder is in, working in another: asked of git once. */
  const places = new Map<string, Promise<string | undefined>>();
  const workingIn = async (folder: string | undefined, opened: string | undefined) => {
    if (folder === undefined || opened === undefined) return undefined;
    const key = JSON.stringify([folder, opened]);
    const known = places.get(key) ?? worktreeAt(folder, opened, git);
    places.set(key, known);
    return known;
  };
  const record = (snapshot: Promise<void>) =>
    snapshot.catch((error: unknown) => {
      console.error('A turn’s snapshot failed', error);
    });
  const sessions = SessionStore.open(
    options.sessions === undefined ? undefined : repoFile(options.sessions, options.repo),
  );
  connection.onRequest('sessions.list', async () => (await sessions).list());
  connection.onRequest('sessions.rename', async (params) => {
    const session = (await sessions).rename(text(params, 'id'), text(params, 'name'));
    if (session) connection.notify('sessions.changed', session);
    return session ?? null;
  });
  // Every session there has been, in Cerebro or not: those with a text in their name or in what was
  // said, all without one; and one of them joining the project's own.
  const history = new SessionHistory(options.transcripts, options.rg);
  connection.onRequest('sessions.history', (params) => {
    const { query, within } = params as { query?: unknown; within?: unknown };
    // Empty, it's every session.
    if (typeof query !== 'string') {
      throw new ResponseError(ErrorCodes.InvalidParams, 'query must be a string');
    }
    if (
      within !== undefined &&
      !(Array.isArray(within) && within.every((w) => typeof w === 'string'))
    ) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'within must be strings');
    }
    return history.find(query, within);
  });
  connection.onRequest('sessions.adopt', async (params) => {
    const past = await history.get(text(params, 'id'));
    if (!past) return null;
    const session = (await sessions).adopt(past);
    connection.notify('sessions.changed', session);
    return session;
  });
  // The project a session's folder is in, to open it: none once the folder's gone.
  connection.onRequest(
    'sessions.project',
    async (params) => (await projectAt(text(params, 'folder'), git)) ?? null,
  );
  const transcripts = new Transcripts();
  // A session's prompts, from its transcript: none for one not kept, or not yet told its transcript.
  connection.onRequest('sessions.prompts', async (params) => {
    const transcript = (await sessions).get(text(params, 'id'))?.transcript;
    return transcript === undefined ? [] : transcripts.of(transcript).prompts();
  });
  // A session's conversation, for its Chat view, from its transcript: none until it has one. Its
  // transcript is watched, from here or from its first hook that has it, each change told.
  const watched = new TranscriptWatch((id) => {
    connection.notify('sessions.transcript', { id });
    void takeNames(id);
  });
  /**
   * A session named by Claude Code, or renamed there (`/rename`), neither of which runs a hook, has
   * that name here too.
   */
  const takeNames = async (id: string) => {
    const store = await sessions;
    // Asked of one whose transcript is known.
    const { transcript } = store.get(id) as { transcript: string };
    const session = store.titled(id, await titlesIn(transcript));
    if (session) connection.notify('sessions.changed', session);
  };
  // Those kept from before: named since, outside Cerebro, or kept by a version that didn't look.
  void sessions.then((store) =>
    Promise.all(
      store
        .list()
        .flatMap(({ id, transcript }) => (transcript === undefined ? [] : [takeNames(id)])),
    ),
  );
  connection.onRequest('sessions.chat', async (params) => {
    const id = text(params, 'id');
    const transcript = (await sessions).get(id)?.transcript;
    if (transcript === undefined) return null;
    watched.watch(id, transcript);
    return transcripts.of(transcript).chat(params as Asked);
  });
  // The user's groups: each change told as the whole list, in order.
  const groupsChanged = async () => {
    connection.notify('groups.changed', (await sessions).groups());
  };
  connection.onRequest('groups.list', async () => (await sessions).groups());
  connection.onRequest('groups.add', async (params) => {
    const group = (await sessions).addGroup(text(params, 'name'));
    await groupsChanged();
    return group;
  });
  connection.onRequest('groups.rename', async (params) => {
    if ((await sessions).renameGroup(text(params, 'id'), text(params, 'name')))
      await groupsChanged();
    return null;
  });
  connection.onRequest('groups.move', async (params) => {
    const index = (params as { index?: unknown } | null)?.index;
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'index must be an integer');
    }
    if ((await sessions).moveGroup(text(params, 'id'), index)) await groupsChanged();
    return null;
  });
  connection.onRequest('groups.remove', async (params) => {
    const freed = (await sessions).removeGroup(text(params, 'id'));
    await groupsChanged();
    for (const session of freed) connection.notify('sessions.changed', session);
    return null;
  });
  // The board's cards: the project's one window keeps them, whole, as they change.
  connection.onRequest('cards.list', async () => (await sessions).cards());
  connection.onRequest('cards.keep', async (params) => {
    const cards = (params as { cards?: unknown } | null)?.cards;
    if (!Array.isArray(cards) || !cards.every(isCard)) {
      throw new ResponseError(ErrorCodes.InvalidParams, 'cards must be cards');
    }
    (await sessions).keepCards(cards);
    return null;
  });
  // A session into a group, or none (`group` null).
  connection.onRequest('sessions.group', async (params) => {
    const group = (params as { group?: unknown } | null)?.group;
    const session = (await sessions).setGroup(
      text(params, 'id'),
      group === null ? undefined : text(params, 'group'),
    );
    if (session) connection.notify('sessions.changed', session);
    return session ?? null;
  });
  /** The last heard of each agent, by its key. */
  const latest = new Map<string, AgentStatus>();
  const heard = async (status: AgentStatus) => {
    latest.set(status.key, status);
    const session = (await sessions).heard(status);
    if (session) connection.notify('sessions.changed', session);
    if (session?.transcript !== undefined) {
      watched.watch(session.id, session.transcript);
      void takeNames(session.id);
    }
    const opened = agents.get(status.key);
    // The worktree it's working in now: a session may have entered one of its own.
    const place = await workingIn(status.cwd, opened);
    // The agent waits for the snapshot before its turn, so the turn's changes come after it; and,
    // in another worktree, for the one before what it changes there.
    if (status.event === 'UserPromptSubmit' && opened !== undefined) {
      return record(
        turns.started(status.key, place ?? opened, status.prompt ?? '', status.sessionId),
      );
    }
    if (status.state === 'working' && place !== undefined) {
      return record(turns.moved(status.key, place));
    }
    // Not waited for: SessionEnd's hooks have 1.5 s between them (Claude Code's hooks reference).
    if (status.state === 'done') {
      void record(turns.ended(status.key)).then(() => {
        // Its session was told done before this: only now is what the turn changed known.
        if (session) connection.notify('sessions.turned', { id: session.id });
      });
    }
    return undefined;
  };
  const hookServer = listenForHooks(hooks, heard, async (id, model) => {
    const session = (await sessions).switched(id, model);
    if (session) connection.notify('sessions.changed', session);
  });
  /** An agent works again: if it was asking, it was answered. */
  const resumed = (key: string) => {
    const asked = latest.get(key);
    if (asked?.state === 'waiting') void heard({ ...asked, state: 'working', event: 'Answered' });
  };
  /**
   * An agent's process ended. One killed or crashed runs no hook (as on Windows when
   * its terminal's closed, a claim): its session would go on working, or asking, for good.
   */
  const gone = (key: string) => {
    const { state, sessionId } = latest.get(key) ?? {};
    latest.delete(key);
    if (state === undefined || state === 'done') return;
    void heard({ key, state: 'done', sessionId, event: 'SessionEnd' });
  };
  const hookCommand = options.hookCommand ?? defaultHookCommand();
  let version: Promise<string | undefined> | undefined;
  connection.onRequest('terminal.open', async (params) => {
    const p = params as { command?: unknown; args?: unknown; agent?: unknown };
    const key = text(params, 'key');
    const cwd = text(params, 'cwd');
    const args = Array.isArray(p.args) ? p.args.map(String) : [];
    if (p.agent === true) {
      agents.set(key, cwd);
      version ??= (options.claudeVersion ?? claudeVersion)();
    }
    // An agent (Claude Code) runs with Cerebro's hooks, which say which agent they're from.
    const agent =
      p.agent === true
        ? {
            args: ['--settings', hookSettings(hookCommand, await version), ...args],
            env: {
              CEREBRO_HOOK_SOCKET: hooks,
              CEREBRO_AGENT_KEY: key,
              [HOOK_COMMAND]: hookCommand,
            },
            onData: watchTitle(() => {
              resumed(key);
            }),
            onExit: () => {
              gone(key);
            },
          }
        : Array.isArray(p.args)
          ? { args }
          : {};
    return terminals.open({
      key,
      cwd,
      ...(typeof p.command === 'string'
        ? { command: p.command === 'claude' ? findClaude() : p.command }
        : {}),
      ...agent,
      cols: size(params, 'cols'),
      rows: size(params, 'rows'),
    });
  });
  connection.onRequest('terminal.write', (params) => {
    terminals.write(id(params), text(params, 'data'));
    return null;
  });
  connection.onRequest('terminal.resize', (params) => {
    terminals.resize(id(params), size(params, 'cols'), size(params, 'rows'));
    return null;
  });
  connection.onRequest('terminal.close', (params) => {
    terminals.close(id(params));
    return null;
  });
  // Where a test run writes its report, told of once it has (`tests.reported`), and with `coverage`
  // the lines it ran (`tests.covered`).
  const reports = new TestReports(
    (report) => {
      connection.notify('tests.reported', report);
    },
    (coverage) => {
      connection.notify('tests.covered', coverage);
    },
  );
  connection.onRequest('tests.report', (params) =>
    reports.next(params as Parameters<TestReports['next']>[0]),
  );
  return async () => {
    // What's under way is finished first: the saves' records and the turns' snapshots, made after
    // their answers, and the turns the agents are in, kept as they're cut short. Within a limit,
    // so a git that hangs doesn't keep the host running.
    let late: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all([saves, turns.endAll(), sessions.then((s) => s.saved())]),
      new Promise((resolve) => (late = setTimeout(resolve, STOP_WITHIN))),
    ]);
    clearTimeout(late);
    terminals.closeAll();
    watched.closeAll();
    reports.close();
    linters.close();
    hookServer.close();
    askServer.close();
    rmSync(scripts.folder, { recursive: true, force: true });
    await servers.dispose();
  };
}

/**
 * Serves the host over a pair of streams, as the UI's child process does over stdio. It stops when
 * its input ends, or when `stop` is called: it says nothing more, finishes what's under way, and
 * shuts down; `stop`'s promise is settled once it has.
 */
export function serve(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  options: HostOptions,
): { connection: Connection; stop: () => Promise<void> } {
  // Each request that's slow reported (`slow.ts`).
  const connection = new TimedConnection((line) => {
    output.write(`${line}\n`);
  });
  const shutdown = serveOn(connection, options);
  let stopping: Promise<void> | undefined;
  const stop = () => {
    if (!stopping) {
      connection.close();
      stopping = shutdown();
    }
    return stopping;
  };
  const reader = new LineReader((line) => {
    connection.receive(line);
  });
  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    reader.push(chunk);
  });
  input.on('end', () => {
    void stop();
  });
  return { connection, stop };
}
