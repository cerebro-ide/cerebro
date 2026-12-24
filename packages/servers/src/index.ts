// The language servers Cerebro runs, by language, and how each is started: the precise half of
// navigation (the index's name matches are the other). Each server is a dependency of this
// package, so it comes installed with Cerebro. Two formatters aren't npm packages: they're in this
// package's `tools`, in an installed app, or once `npm run tools` has put them there.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A program to run, speaking LSP on its stdin and stdout. */
export interface ServerCommand {
  command: string;
  args: string[];
  /** Variables to set, over the host's own. */
  env?: Record<string, string>;
}

/** A place in a file: its line and column, from 0. */
interface Place {
  line: number;
  column: number;
}

/** What's in a file of another language, for that language's server. */
export interface Embedded {
  /** It alone, at its places in the file: all else is blank. */
  text: string;
  /** Whether a place is in it. */
  has: (place: Place) => boolean;
  /** Whether a problem its server finds is one in the file: not one of how it's given. */
  shows: (problem: {
    from: Place;
    to: Place;
    code?: string;
    unused: boolean;
    deprecated: boolean;
  }) => boolean;
}

export interface ServerSpec {
  /** Names the server: one runs per worktree and server. */
  id: string;
  /** The LSP language id for a file it serves, or undefined for one it doesn't. */
  languageOf(path: string): string | undefined;
  /** How to start it. */
  command(): ServerCommand;
  /**
   * Files that make a project it sees whole, one of which must be in a file's folder or above
   * (within the worktree) for it to be asked: without one, it sees only the files it's shown. A file
   * outside the worktree (a scratch file) is asked about all the same: it's of no project.
   */
  projectFiles?: readonly string[];
  /** Its problems, by code, that a file of no project has for having no packages: not told there. */
  unpackaged?: readonly string[];
  /**
   * A line it logs once it's read the project (`window/logMessage`), before which its answers miss
   * files: questions wait for it.
   */
  readyWhen?: RegExp;
  /** Its settings, by section, for when it asks (`workspace/configuration`); none otherwise. */
  settings?: Readonly<Record<string, unknown>>;
  /** What another server (its id) answers for in this one's files: the scripts in a page. */
  embeds?: {
    server: string;
    languageId: string;
    in: (path: string, text: string) => Promise<Embedded | undefined>;
  };
  /** Whether its files link to files of any kind, so it's asked of each one renamed. */
  links?: boolean;
  /** The server that formats its files, when it doesn't. */
  formatter?: ServerSpec | undefined;
}

/** Resolves a module, as Node would: what tests replace. */
export type Resolve = (id: string) => string;

/** Resolves from TypeScript's own folder, where its platform packages are found. */
const fromTypescript: Resolve = (id) =>
  createRequire(createRequire(import.meta.url).resolve('typescript/package.json')).resolve(id);

const extension = (path: string) => /\.[^./\\]+$/.exec(path)?.[0].toLowerCase();

const TYPESCRIPT: Readonly<Record<string, string>> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'typescriptreact',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascriptreact',
};

const TYPESCRIPT_SETTINGS = {
  // Rename renames what's renamed, everywhere, as IntelliJ's does: without it, renaming an imported
  // name at a usage gives the import an alias (`tally as count`), as VS Code's default (measured).
  preferences: { useAliasesForRenames: false },
  // Every inlay hint, none of which it gives unasked; the app shows those its settings say. A
  // parameter's name for a literal or a function only, as WebStorm's to start with (its
  // documentation), and nothing that repeats a name.
  inlayHints: {
    parameterNames: { enabled: 'literals', suppressWhenArgumentMatchesName: true },
    parameterTypes: { enabled: true },
    variableTypes: { enabled: true, suppressWhenTypeMatchesName: true },
    propertyDeclarationTypes: { enabled: true },
    functionLikeReturnTypes: { enabled: true },
    enumMemberValues: { enabled: true },
  },
};

/**
 * TypeScript 7's own language server (`tsc --lsp --stdio`): the native compiler, which serves
 * JavaScript too. Its executable comes in a package per platform, found as TypeScript's own
 * launcher finds it (lib/getExePath.js).
 */
export function typescriptServer(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  resolve: Resolve = fromTypescript,
): ServerSpec {
  return {
    id: 'typescript',
    languageOf: (path) => {
      const ext = extension(path);
      return ext === undefined ? undefined : TYPESCRIPT[ext];
    },
    // Without one, TypeScript's server makes a project of the open files alone: no usages in the
    // others (measured: "No usages" where main.ts calls lib.ts's run, main.ts not open).
    projectFiles: ['tsconfig.json', 'jsconfig.json'],
    // A module not found, its types not found, and Node's names without its types (measured, of a
    // scratch file importing `node:fs`).
    unpackaged: ['2307', '2580', '2591', '7016'],
    settings: Object.fromEntries(
      ['typescript', 'javascript'].map((section) => [section, TYPESCRIPT_SETTINGS]),
    ),
    command: () => {
      const platformPackage = resolve(`@typescript/typescript-${platform}-${arch}/package.json`);
      const exe = join(dirname(platformPackage), 'lib', platform === 'win32' ? 'tsc.exe' : 'tsc');
      return { command: exe, args: ['--lsp', '--stdio'] };
    },
  };
}

/** Where the formatters that aren't npm packages are (`scripts/tools.mjs`), beside `src` or `dist`. */
const TOOLS = fileURLToPath(new URL('../tools/', import.meta.url));

/** Resolves from this package, where the servers written in JavaScript are installed. */
const fromHere: Resolve = (id) => createRequire(import.meta.url).resolve(id);

const pythonOf = (path: string) => {
  const ext = extension(path);
  return ext === '.py' || ext === '.pyi' ? 'python' : undefined;
};

/**
 * Ruff's own server, which formats Python: whole files and ranges, as the project's Ruff settings
 * say. Undefined where Ruff isn't.
 */
export function ruffServer(
  tools: string = TOOLS,
  platform: NodeJS.Platform = process.platform,
): ServerSpec | undefined {
  const command = join(tools, platform === 'win32' ? 'ruff.exe' : 'ruff');
  if (!existsSync(command)) return undefined;
  return { id: 'ruff', languageOf: pythonOf, command: () => ({ command, args: ['server'] }) };
}

/**
 * basedpyright's language server, for Python: pyright's, with its fixes. JavaScript, run by the
 * Node the host runs in (Electron's own binary, as Node, in the app). It doesn't format: Ruff does.
 */
export function pythonServer(
  node: string = process.execPath,
  resolve: Resolve = fromHere,
  formatter: ServerSpec | undefined = ruffServer(),
): ServerSpec {
  return {
    id: 'python',
    languageOf: pythonOf,
    formatter,
    // Asked before it's found the folder's files, it answers as if there were none but the open
    // ones (measured: no usages in an unopened file at once, found 3 s later). It logs this then.
    readyWhen: /^(Found \d+ source files?|No source files found)/,
    command: () => ({
      command: node,
      args: [resolve('basedpyright/langserver.index.js'), '--stdio'],
    }),
  };
}

/**
 * A PATH without the Windows folders WSL adds to it (`/mnt/c/...`): reading them is slow, and a
 * server that lists the PATH's programs waits on it (measured: bash-language-server started in
 * 5.8 s under WSL with them, 257 ms without).
 */
export function withoutWindowsFolders(
  path: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'linux') return path;
  return path
    .split(':')
    .filter((folder) => !/^\/mnt\/[a-z]\//i.test(folder))
    .join(':');
}

/**
 * bash-language-server, for shell scripts: tree-sitter's, run by the Node the host runs in. It lists
 * the PATH's programs (for completions) before it answers anything. It formats with the PATH's
 * shfmt: the user's own, if there's one, else the one in `tools`.
 */
export function bashServer(
  node: string = process.execPath,
  resolve: Resolve = fromHere,
  path: string = process.env['PATH'] ?? '',
  tools: string = TOOLS,
): ServerSpec {
  return {
    id: 'bash',
    languageOf: (file) => {
      const ext = extension(file);
      return ext === '.sh' || ext === '.bash' ? 'shellscript' : undefined;
    },
    // Asked before it's read the folder's scripts, it finds no usages in the others (measured: none
    // at once, found 3 s later). It logs the end of that reading, however it ends.
    readyWhen: /BackgroundAnalysis: (Completed|skipping|stopped|failed resolving)/,
    command: () => ({
      command: node,
      args: [resolve('bash-language-server/out/cli.js'), 'start'],
      // An empty entry would be the current folder.
      env: {
        PATH: [withoutWindowsFolders(path), tools].filter((entry) => entry !== '').join(delimiter),
      },
    }),
  };
}

/**
 * yaml-language-server, for YAML: Red Hat's, run by the Node the host runs in.
 */
export function yamlServer(
  node: string = process.execPath,
  resolve: Resolve = fromHere,
): ServerSpec {
  return {
    id: 'yaml',
    languageOf: (path) => {
      const ext = extension(path);
      return ext === '.yaml' || ext === '.yml' ? 'yaml' : undefined;
    },
    command: () => ({
      command: node,
      args: [resolve('yaml-language-server/bin/yaml-language-server'), '--stdio'],
    }),
  };
}

const WEB: Readonly<Record<string, string>> = {
  '.json': 'json',
  '.jsonc': 'jsonc',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'html',
  '.htm': 'html',
};

/** JSON files whose tools read comments in them, as VS Code takes them. */
const JSONC = /(^|[/\\])(tsconfig|jsconfig)(\.[^/\\]*)?\.json$/i;

/**
 * Cerebro's own server for JSON, CSS, SCSS, Less and HTML (`web.ts`), run by the host's Node from
 * the entry built beside this file.
 */
export function webServer(
  node: string = process.execPath,
  entry: string = fileURLToPath(new URL('./web-main.js', import.meta.url)),
): ServerSpec {
  return {
    id: 'web',
    languageOf: (path) => {
      const ext = extension(path);
      const id = ext === undefined ? undefined : WEB[ext];
      return id === 'json' && JSONC.test(path) ? 'jsonc' : id;
    },
    links: true,
    embeds: {
      server: 'typescript',
      languageId: 'javascript',
      // Loaded once there's a page: the library takes 60 ms (measured).
      in: async (path, text) => {
        if (WEB[extension(path) as string] !== 'html') return undefined;
        const { scriptsIn, scriptsOf } = await import('./html-scripts.js');
        return scriptsIn(text, await scriptsOf(path, text));
      },
    },
    command: () => ({ command: node, args: [entry] }),
  };
}

/**
 * Cerebro's own server for Markdown (`markdown.ts`), run by the host's Node from the entry built
 * beside this file.
 */
export function markdownServer(
  node: string = process.execPath,
  entry: string = fileURLToPath(new URL('./markdown-main.js', import.meta.url)),
): ServerSpec {
  return {
    id: 'markdown',
    languageOf: (path) => (extension(path) === '.md' ? 'markdown' : undefined),
    links: true,
    command: () => ({ command: node, args: [entry] }),
  };
}

/**
 * The servers that run, in the order they're asked whether they serve a file: every one, or those
 * named in `only` (ids, comma-separated; empty for none), as CEREBRO_LANGUAGE_SERVERS says, for
 * tests of what shows without them, and to rule a server out when something's wrong.
 */
export function servers(only?: string): ServerSpec[] {
  const all = [
    typescriptServer(),
    pythonServer(),
    bashServer(),
    yamlServer(),
    webServer(),
    markdownServer(),
  ];
  if (only === undefined) return all;
  const ids = new Set(only.split(',').map((id) => id.trim()));
  return all.filter((spec) => ids.has(spec.id));
}

/** The server for a file, and the file's language id, if one serves it. */
export function serverFor(
  path: string,
  specs: readonly ServerSpec[] = servers(),
): { spec: ServerSpec; languageId: string } | undefined {
  for (const spec of specs) {
    const languageId = spec.languageOf(path);
    if (languageId !== undefined) return { spec, languageId };
  }
  return undefined;
}
