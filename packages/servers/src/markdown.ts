// A language server for Markdown, of Cerebro's own: Microsoft's library that VS Code's own server is
// made of, behind the Language Server Protocol. It knows the links between a worktree's Markdown
// files: where one goes, what links to a heading or a file, renaming a heading with the links to it,
// the links of a file that moves, and links that go nowhere.
//
// Asked about a place that's neither a link nor a heading, it fails rather than find nothing, so
// Cerebro looks the word up by name instead: a function a document mentions.

import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import MarkdownIt from 'markdown-it';
import {
  CancellationToken,
  createConnection,
  Emitter,
  ErrorCodes,
  FileChangeType,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
  TextDocuments,
  TextDocumentSyncKind,
  type DocumentSymbol,
  type TextDocumentEdit,
  type TextEdit,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  createLanguageService,
  DiagnosticLevel,
  githubSlugifier,
  LogLevel,
  type DiagnosticOptions,
  type IWorkspace,
} from 'vscode-markdown-languageservice';
import { URI } from 'vscode-uri';

/**
 * What's a problem: links to files, headings and references' definitions that aren't there twice or
 * at all. Not a reference without a definition: plain text such as "Ctrl+[ and Ctrl+]" reads as one
 * (measured in this repository's documents), nor a definition nothing uses.
 */
const PROBLEMS: DiagnosticOptions = {
  validateFileLinks: DiagnosticLevel.warning,
  validateFragmentLinks: DiagnosticLevel.warning,
  validateMarkdownFileLinkFragments: DiagnosticLevel.warning,
  validateDuplicateLinkDefinitions: DiagnosticLevel.warning,
  validateReferences: DiagnosticLevel.ignore,
  validateUnusedLinkDefinitions: DiagnosticLevel.ignore,
  ignoreLinks: [],
};

const isMarkdown = (path: string) => path.toLowerCase().endsWith('.md');
/** A file's address, the same however a client writes it (a Windows drive's case and colon). */
const keyOf = (uri: string) => URI.parse(uri).toString();

/**
 * A folder's Markdown files: those git has or would take, so not an ignored copy of the project
 * (an agent's worktree in it); without git, all but `node_modules`' and hidden folders'.
 */
export async function markdownFiles(folder: string): Promise<string[]> {
  try {
    const { stdout } = await promisify(execFile)(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md', '*.MD'],
      { cwd: folder, maxBuffer: 64 * 1024 * 1024 },
    );
    return [...new Set(stdout.split('\0'))].filter(Boolean).map((path) => join(folder, path));
  } catch {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = await Promise.all(
      entries.map(async (entry) => {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          return entry.name === 'node_modules' || entry.name.startsWith('.')
            ? []
            : markdownFiles(path);
        }
        return isMarkdown(entry.name) ? [path] : [];
      }),
    );
    return found.flat();
  }
}

/** Headings named without their `#`s, which the library leaves on, as VS Code shows them. */
export function named(symbols: readonly DocumentSymbol[]): DocumentSymbol[] {
  return symbols.map((symbol) => ({
    ...symbol,
    name: symbol.name.replace(/^#+\s*/, '') || symbol.name.trim(),
    children: named(symbol.children as DocumentSymbol[]),
  }));
}

/** An edit's changes: the library gives them all so. */
const changesOf = (edit: WorkspaceEdit) =>
  edit.documentChanges as NonNullable<WorkspaceEdit['documentChanges']>;

/** Serves Markdown over LSP, on `input` and `output`. */
export function serveMarkdown(input: Readable, output: Writable): void {
  const connection = createConnection(
    new StreamMessageReader(input),
    new StreamMessageWriter(output),
  );
  const documents = new TextDocuments(TextDocument);
  let folders: URI[] = [];
  /** The files as on disk, by address: those read so far. An open one's text is the client's. */
  const read = new Map<string, TextDocument>();
  /** Files about to move, as they'll be where they go, while asked what that changes. */
  const moving = new Map<string, TextDocument>();
  let listing: Promise<string[]> | undefined;
  const changed = new Emitter<TextDocument>();
  const created = new Emitter<TextDocument>();
  const deleted = new Emitter<URI>();

  const opened = (key: string) => documents.all().find((document) => keyOf(document.uri) === key);
  const documentAt = async (uri: URI): Promise<TextDocument | undefined> => {
    const key = uri.toString();
    const have = moving.get(key) ?? opened(key) ?? read.get(key);
    if (have) return have;
    try {
      const document = TextDocument.create(key, 'markdown', 0, await readFile(uri.fsPath, 'utf8'));
      read.set(key, document);
      return document;
    } catch {
      return undefined;
    }
  };
  const files = () =>
    (listing ??= Promise.all(folders.map((folder) => markdownFiles(folder.fsPath))).then((all) =>
      all.flat(),
    ));

  const workspace: IWorkspace = {
    get workspaceFolders() {
      return folders;
    },
    onDidChangeMarkdownDocument: changed.event,
    onDidCreateMarkdownDocument: created.event,
    onDidDeleteMarkdownDocument: deleted.event,
    getAllMarkdownDocuments: async () => {
      const all = await Promise.all((await files()).map((path) => documentAt(URI.file(path))));
      // One listed and gone since isn't there; an open one, listed or not, is.
      return new Set([...all.filter((document) => document !== undefined), ...documents.all()]);
    },
    hasMarkdownDocument: (uri) => opened(uri.toString()) !== undefined,
    openMarkdownDocument: documentAt,
    stat: async (uri) => {
      const found = await stat(uri.fsPath).catch(() => undefined);
      return found && { isDirectory: found.isDirectory() };
    },
    readDirectory: async (uri) => {
      const entries = await readdir(uri.fsPath, { withFileTypes: true }).catch(() => []);
      return entries.map((entry) => [entry.name, { isDirectory: entry.isDirectory() }] as const);
    },
  };
  const parser = new MarkdownIt({ html: true });
  const service = createLanguageService({
    workspace,
    parser: {
      slugifier: githubSlugifier,
      tokenize: (document) => Promise.resolve(parser.parse(document.getText(), {})),
    },
    logger: { level: LogLevel.Off, log: () => undefined },
  });

  connection.onInitialize(({ workspaceFolders }) => {
    folders = (workspaceFolders ?? []).map((folder) => URI.parse(folder.uri));
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        completionProvider: { triggerCharacters: ['/', '#', '('] },
        definitionProvider: true,
        referencesProvider: true,
        documentHighlightProvider: true,
        documentSymbolProvider: true,
        foldingRangeProvider: true,
        renameProvider: { prepareProvider: true },
        workspace: {
          fileOperations: {
            willRename: {
              // Any file: a link may go to one of any kind.
              filters: [{ pattern: { glob: '**/*' } }],
            },
          },
        },
      },
    };
  });

  /** The document asked about: the client opens it first. */
  const asked = ({ textDocument }: { textDocument: { uri: string } }) => {
    const document = documents.get(textDocument.uri);
    if (!document) throw new ResponseError(ErrorCodes.InvalidParams, 'The file is not open.');
    return document;
  };
  const neither = () => new ResponseError(ErrorCodes.InvalidRequest, 'Not a link or a heading.');

  /** Sends a file's problems, for the text they were worked out from. */
  const validate = async (document: TextDocument) => {
    const { uri, version } = document;
    // As it is now: the document changes in place as it's edited.
    const now = TextDocument.create(uri, 'markdown', version, document.getText());
    const diagnostics = await service.computeDiagnostics(now, PROBLEMS, CancellationToken.None);
    if (documents.get(uri)?.version !== version) return;
    void connection.sendDiagnostics({ uri, version, diagnostics });
  };
  const validateAll = () => {
    for (const document of documents.all()) void validate(document);
  };

  documents.onDidChangeContent(({ document }) => {
    changed.fire(document);
    validateAll();
  });
  documents.onDidClose(({ document }) => {
    // Its text is the disk's again.
    const key = keyOf(document.uri);
    read.delete(key);
    void documentAt(URI.parse(key)).then((onDisk) => {
      if (onDisk) changed.fire(onDisk);
      else deleted.fire(URI.parse(key));
    });
  });
  connection.onDidChangeWatchedFiles(async ({ changes }) => {
    if (changes.some(({ type }) => type !== FileChangeType.Changed)) listing = undefined;
    const listed = new Set((await files()).map((path) => URI.file(path).toString()));
    for (const { uri, type } of changes) {
      const key = keyOf(uri);
      if (!isMarkdown(key) || opened(key)) continue;
      read.delete(key);
      if (type === FileChangeType.Deleted) deleted.fire(URI.parse(key));
      else if (listed.has(key)) {
        const document = await documentAt(URI.parse(key));
        if (document) (type === FileChangeType.Created ? created : changed).fire(document);
      }
    }
    // A link's target may have come or gone, a Markdown file or not.
    validateAll();
  });

  connection.onDefinition(async (params, token) => {
    const document = asked(params);
    const heading = await service.getDefinition(document, params.position, token);
    if (heading) return heading;
    // A link to a file, which the library leaves to its document links.
    const at = document.offsetAt(params.position);
    const link = (await service.getDocumentLinks(document, token)).find(
      ({ range }) => document.offsetAt(range.start) <= at && at <= document.offsetAt(range.end),
    );
    const target =
      link &&
      (await service.resolveLinkTarget(
        document.getText(link.range),
        URI.parse(document.uri),
        token,
      ));
    // Not a folder, which the editor can't show, nor a file that isn't there.
    if (target?.kind !== 'file' || !(await workspace.stat(target.uri))) throw neither();
    const start = { line: 0, character: 0 };
    return { uri: target.uri.toString(), range: { start, end: start } };
  });
  connection.onReferences(async (params, token) => {
    const document = asked(params);
    const all = (includeDeclaration: boolean) =>
      service.getReferences(document, params.position, { includeDeclaration }, token);
    if ((await all(true)).length === 0) throw neither();
    return all(params.context.includeDeclaration);
  });
  connection.onDocumentHighlight((params, token) =>
    service.getDocumentHighlights(asked(params), params.position, token),
  );
  connection.onDocumentSymbol(async (params, token) =>
    named(await service.getDocumentSymbols(asked(params), {}, token)),
  );
  connection.onFoldingRanges((params, token) => service.getFoldingRanges(asked(params), token));
  connection.onCompletion((params, token) =>
    service.getCompletionItems(asked(params), params.position, {}, token),
  );

  /** What a heading or a reference is renamed with; nothing for a place that has no name of its own. */
  const renamed = async (...args: Parameters<typeof service.getRenameEdit>) => {
    const edit = await service.getRenameEdit(...args);
    // Only text's: renaming a link's path would move the file it goes to.
    return edit && changesOf(edit).every((change) => 'edits' in change) ? edit : null;
  };
  connection.onPrepareRename(async (params, token) => {
    const document = asked(params);
    const found = await service
      .prepareRename(document, params.position, token)
      .catch(() => undefined);
    if (!found) return null;
    const edit = await renamed(document, params.position, found.placeholder, token);
    return edit && found;
  });
  connection.onRenameRequest((params, token) =>
    renamed(asked(params), params.position, params.newName, token),
  );
  // The library is asked once files have moved, and is asked here before: they're shown to it where
  // they go meanwhile, and what changes in them is given for where they are.
  connection.workspace.onWillRenameFiles(async ({ files: renames }) => {
    const moves = renames.map(({ oldUri, newUri }) => ({
      oldUri: URI.parse(oldUri),
      newUri: URI.parse(newUri),
    }));
    for (const { oldUri, newUri } of moves) {
      const document = isMarkdown(oldUri.path) ? await documentAt(oldUri) : undefined;
      const key = newUri.toString();
      if (document) moving.set(key, TextDocument.create(key, 'markdown', 0, document.getText()));
    }
    try {
      const { edit } = (await service.getRenameFilesInWorkspaceEdit(
        moves,
        CancellationToken.None,
      )) as { edit: WorkspaceEdit };
      const from = new Map(moves.map((move) => [move.newUri.toString(), move.oldUri.toString()]));
      const leaving = new Set(from.values());
      const documentChanges: TextDocumentEdit[] = [];
      for (const change of changesOf(edit) as TextDocumentEdit[]) {
        const at = keyOf(change.textDocument.uri);
        // Where a moving file's links go is worked out from where it goes, not from where it is.
        if (leaving.has(at)) continue;
        const uri = from.get(at) ?? at;
        const document = (await documentAt(URI.parse(uri))) as TextDocument;
        // A link that stays as it is, between files that move together, is no change.
        const edits = (change.edits as TextEdit[]).filter(
          ({ range, newText }) => document.getText(range) !== newText,
        );
        if (edits.length > 0) {
          documentChanges.push({ textDocument: { ...change.textDocument, uri }, edits });
        }
      }
      return documentChanges.length > 0 ? { documentChanges } : null;
    } finally {
      for (const { newUri } of moves) {
        moving.delete(newUri.toString());
        deleted.fire(newUri);
      }
    }
  });

  documents.listen(connection);
  connection.listen();
}
