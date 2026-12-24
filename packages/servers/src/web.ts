// A language server for JSON, CSS (with SCSS and Less) and HTML, of Cerebro's own: Microsoft's
// libraries that VS Code's own servers for them are made of, behind the Language Server Protocol.
// JSON files are checked against the schema they name (`$schema`) or SchemaStore's for their name,
// as VS Code's and IntelliJ's are.

import { readdir, readFile } from 'node:fs/promises';
import { posix as paths } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  getCSSLanguageService,
  getLESSLanguageService,
  getSCSSLanguageService,
  type LanguageService as CSSService,
} from 'vscode-css-languageservice';
import { FileType } from 'vscode-css-languageservice/lib/umd/cssLanguageTypes.js';
import {
  getLanguageService as getHTMLService,
  type FileSystemProvider,
} from 'vscode-html-languageservice';
import {
  getLanguageService as getJSONService,
  type SchemaConfiguration,
} from 'vscode-json-languageservice';
import {
  createConnection,
  DiagnosticSeverity,
  InsertTextFormat,
  MarkupKind,
  StreamMessageReader,
  StreamMessageWriter,
  TextDocuments,
  TextDocumentSyncKind,
  type CodeAction,
  type CompletionItem,
  type CompletionList,
  type Diagnostic,
  type FormattingOptions,
  type Range,
  type TextEdit,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import { TextDocument, type Position } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { isFile, isThere, pathOf, uriOf } from './addresses.js';
import { stylesIn } from './html-styles.js';
import { webServer } from './index.js';
import { dependencyHover, jsonTarget } from './json-links.js';
import { projectFiles } from './project-files.js';
import { broken, linked, linksIn, relinked, type Link } from './web-links.js';

/** Fetches a schema by its address: a file's from disk, any other over the network. */
export type Fetch = (uri: string) => Promise<string>;

const fetchText: Fetch = async (uri) => {
  if (uri.startsWith('file:')) return readFile(fileURLToPath(uri), 'utf8');
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`${String(response.status)} for ${uri}`);
  return response.text();
};

/** SchemaStore's catalog: the schemas it knows, and the file names each is for. */
export const CATALOG = 'https://www.schemastore.org/api/json/catalog.json';

/** The catalog's schemas, as the JSON service takes them. */
export function catalogSchemas(text: string): SchemaConfiguration[] {
  const { schemas } = JSON.parse(text) as {
    schemas?: { url?: string; fileMatch?: string[] }[];
  };
  return (schemas ?? []).flatMap(({ url, fileMatch }) =>
    url && fileMatch?.length ? [{ uri: url, fileMatch }] : [],
  );
}

/**
 * A snippet as the text it puts in: each placeholder's text (a choice's first), no tab stops. The
 * libraries write snippets whatever the client takes (VS Code takes them).
 */
export function plainText(snippet: string): string {
  let text = snippet;
  // Innermost first, until none is left.
  for (let last = ''; last !== text;) {
    last = text;
    text = text
      .replace(/\$\{\d+\|([^,|]*)[^|]*\|\}/g, '$1')
      .replace(/\$\{\d+:((?:[^${}\\]|\\.)*)\}/g, '$1');
  }
  // An escaped `$` isn't a tab stop.
  return text.replace(/\\([$}\\])|\$\{\d+\}|\$\d+/g, (_, escaped?: string) => escaped ?? '');
}

/** A completion as plain text, for a client that takes no snippets. */
export function withoutSnippet(item: CompletionItem): CompletionItem {
  if (item.insertTextFormat !== InsertTextFormat.Snippet) return item;
  const plain: CompletionItem = { ...item, insertTextFormat: InsertTextFormat.PlainText };
  if (item.insertText !== undefined) plain.insertText = plainText(item.insertText);
  if (item.textEdit)
    plain.textEdit = { ...item.textEdit, newText: plainText(item.textEdit.newText) };
  return plain;
}

/**
 * An action's edits as a map of files to edits, for a client that doesn't say it takes them per
 * version of a file (LSP); the CSS library sends them that way whatever the client takes.
 */
export function withChanges(action: CodeAction): CodeAction {
  const changes: Record<string, TextEdit[]> = {};
  for (const change of action.edit?.documentChanges ?? []) {
    if ('textDocument' in change) {
      changes[change.textDocument.uri] = change.edits.filter(
        (edit): edit is TextEdit => 'newText' in edit,
      );
    }
  }
  return { ...action, edit: { changes } };
}

/** The kinds of file that link to others. */
const LINKING = ['.html', '.htm', '.css', '.scss', '.less'];

/** The disk, as the libraries read it to complete a path: its folders' files. */
const fileSystemProvider = {
  readDirectory: async (uri: string): Promise<[string, FileType][]> => {
    const entries = await readdir(URI.parse(uri).fsPath, { withFileTypes: true });
    return entries.map((entry) => [
      entry.name,
      entry.isDirectory() ? FileType.Directory : FileType.File,
    ]);
  },
  // `stat` too, by their types, for what isn't used here: links are resolved by `linked`.
} as FileSystemProvider;

export interface WebOptions {
  fetch?: Fetch;
  /** Where SchemaStore's catalog is, or none to do without it. */
  catalog?: string | null;
}

/** Serves JSON, CSS, SCSS, Less and HTML over LSP, on `input` and `output`. */
export function serveWeb(input: Readable, output: Writable, options: WebOptions = {}): void {
  const { fetch: get = fetchText, catalog = CATALOG } = options;
  const connection = createConnection(
    new StreamMessageReader(input),
    new StreamMessageWriter(output),
  );
  const documents = new TextDocuments(TextDocument);
  const json = getJSONService({
    schemaRequestService: get,
    // A schema's `$ref` to another beside it.
    workspaceContext: { resolveRelativePath: (path, resource) => new URL(path, resource).href },
  });
  const css = getCSSLanguageService({ fileSystemProvider });
  const sheets: Readonly<Record<string, CSSService>> = {
    css,
    scss: getSCSSLanguageService({ fileSystemProvider }),
    less: getLESSLanguageService({ fileSystemProvider }),
  };
  const html = getHTMLService({ fileSystemProvider });
  const isJSON = (document: TextDocument) =>
    document.languageId === 'json' || document.languageId === 'jsonc';
  const served = webServer();
  let snippets = false;
  let folders: string[] = [];
  const links = (document: TextDocument): Link[] =>
    linksIn(document, { html, css, sheet: sheets[document.languageId] });
  /** The style sheet at a place, its file's or an HTML file's own CSS, and the service for it. */
  const sheetAt = (uri: string, position: Position) => {
    const document = documents.get(uri);
    if (!document || isJSON(document)) return undefined;
    const own = sheets[document.languageId];
    if (own) return { service: own, sheet: document, parsed: own.parseStylesheet(document) };
    const styles = stylesIn(html, document);
    if (!styles?.has(position)) return undefined;
    return { service: css, sheet: styles.sheet, parsed: css.parseStylesheet(styles.sheet) };
  };

  connection.onInitialize(({ capabilities, workspaceFolders }) => {
    folders = (workspaceFolders ?? []).map(({ uri }) => pathOf(uri));
    snippets = capabilities.textDocument?.completion?.completionItem?.snippetSupport === true;
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        hoverProvider: true,
        completionProvider: { triggerCharacters: ['"', ':', '.', '-', '<', ' ', '/'] },
        definitionProvider: true,
        referencesProvider: true,
        documentHighlightProvider: true,
        codeActionProvider: true,
        documentSymbolProvider: true,
        documentFormattingProvider: true,
        documentRangeFormattingProvider: true,
        foldingRangeProvider: true,
        // Style sheets' names: custom properties, variables, mixins, classes.
        renameProvider: { prepareProvider: true },
        // Any file: a page or a style sheet may link to one of any kind.
        workspace: {
          fileOperations: { willRename: { filters: [{ pattern: { glob: '**/*' } }] } },
        },
      },
    };
  });

  /** The folder a file's in, of those opened, or the root. */
  const folderOf = (path: string) => folders.find((folder) => path.startsWith(`${folder}/`)) ?? '/';

  /** Where a path being completed is: one from the root, in the folder opened. */
  const completing = {
    resolveReference: (ref: string, uri: string) => {
      const from = pathOf(uri);
      const folder = ref.startsWith('/') ? folderOf(from) : paths.dirname(from);
      return uriOf(paths.join(folder, ref)).toString();
    },
  };

  /** The links to files that aren't there, as IntelliJ says it. */
  const brokenLinks = async (document: TextDocument): Promise<Diagnostic[]> => {
    const from = pathOf(document.uri);
    const folder = folderOf(from);
    const found = await Promise.all(
      links(document).map(async ({ range, path }): Promise<Diagnostic[]> => {
        if (await linked(path, from, folder, isThere)) return [];
        if (!(await broken(path, from, folder, isThere))) return [];
        const message = `Cannot resolve file '${path.slice(path.lastIndexOf('/') + 1)}'`;
        const { Warning: severity } = DiagnosticSeverity;
        return [{ range, severity, message, source: document.languageId }];
      }),
    );
    return found.flat();
  };

  /**
   * Sends a file's problems: JSON's, against its schema, style sheets', the CSS's in HTML, and links
   * to files that aren't there.
   */
  const validate = async (document: TextDocument) => {
    // The document changes in place as it's edited: its version as it was, here.
    const { version } = document;
    const sheet = sheets[document.languageId];
    let diagnostics: Diagnostic[] = [];
    if (isJSON(document)) {
      const jsonc = document.languageId === 'jsonc';
      diagnostics = await json.doValidation(document, json.parseJSONDocument(document), {
        comments: jsonc ? 'ignore' : 'error',
        trailingCommas: jsonc ? 'ignore' : 'error',
      });
    } else if (sheet) {
      diagnostics = sheet.doValidation(document, sheet.parseStylesheet(document));
    } else {
      const styles = stylesIn(html, document);
      if (styles) {
        // But what's said of the rule around an attribute's: an empty one is no problem.
        diagnostics = css
          .doValidation(styles.sheet, css.parseStylesheet(styles.sheet))
          .filter(({ range }) => styles.has(range.start));
      }
    }
    if (!isJSON(document)) diagnostics.push(...(await brokenLinks(document)));
    // Only for the text it was worked out from.
    if (documents.get(document.uri)?.version !== version) return;
    void connection.sendDiagnostics({ uri: document.uri, version, diagnostics });
  };

  json.configure({ validate: true, schemas: [] });
  connection.onInitialized(() => {
    if (!catalog) return;
    // Once it's had, the files open are checked again against it.
    get(catalog)
      .then((text) => {
        json.configure({ validate: true, schemas: catalogSchemas(text) });
        for (const document of documents.all()) void validate(document);
      })
      .catch(() => undefined);
  });

  documents.onDidChangeContent(({ document }) => {
    void validate(document);
  });

  // A file linked to may have come or gone.
  connection.onDidChangeWatchedFiles(() => {
    for (const document of documents.all()) if (!isJSON(document)) void validate(document);
  });

  connection.onHover(async ({ textDocument, position }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    if (isJSON(document)) {
      const parsed = json.parseJSONDocument(document);
      const said = await dependencyHover(parsed, pathOf(document.uri), document.offsetAt(position));
      if (!said) return json.doHover(document, position, parsed);
      const { offset, length } = said.node;
      const range = {
        start: document.positionAt(offset),
        end: document.positionAt(offset + length),
      };
      return { contents: { kind: MarkupKind.Markdown, value: said.text }, range };
    }
    const at = sheetAt(textDocument.uri, position);
    if (at) return at.service.doHover(at.sheet, position, at.parsed);
    return html.doHover(document, position, html.parseHTMLDocument(document));
  });

  connection.onCompletion(async ({ textDocument, position }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const at = sheetAt(textDocument.uri, position);
    let list: CompletionList | null;
    if (isJSON(document)) {
      list = await json.doComplete(document, position, json.parseJSONDocument(document));
    } else if (at) {
      list = await at.service.doComplete2(at.sheet, position, at.parsed, completing);
    } else {
      const parsed = html.parseHTMLDocument(document);
      list = await html.doComplete2(document, position, parsed, completing);
    }
    if (!list || snippets) return list;
    return { ...list, items: list.items.map(withoutSnippet) };
  });

  connection.onDocumentSymbol(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const sheet = sheets[document.languageId];
    if (isJSON(document)) {
      return json.findDocumentSymbols2(document, json.parseJSONDocument(document));
    }
    if (sheet) return sheet.findDocumentSymbols2(document, sheet.parseStylesheet(document));
    return html.findDocumentSymbols2(document, html.parseHTMLDocument(document));
  });

  connection.onFoldingRanges(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const sheet = sheets[document.languageId];
    if (isJSON(document)) return json.getFoldingRanges(document);
    if (sheet) return sheet.getFoldingRanges(document);
    return html.getFoldingRanges(document);
  });

  /** A file's formatting edits, or a range's, by its language's library. */
  const format = (uri: string, range: Range | undefined, options: FormattingOptions) => {
    const document = documents.get(uri);
    if (!document) return null;
    const sheet = sheets[document.languageId];
    if (isJSON(document)) return json.format(document, range, options);
    if (sheet) return sheet.format(document, range, options);
    return html.format(document, range, options);
  };
  connection.onDocumentFormatting(({ textDocument, options }) =>
    format(textDocument.uri, undefined, options),
  );
  connection.onDocumentRangeFormatting(({ textDocument, range, options }) =>
    format(textDocument.uri, range, options),
  );

  /** A file's start, as a definition. */
  const startOf = (path: string) => {
    const start = { line: 0, character: 0 };
    return { uri: uriOf(path).toString(), range: { start, end: start } };
  };

  connection.onDefinition(async ({ textDocument, position }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const offset = document.offsetAt(position);
    const from = pathOf(document.uri);
    if (isJSON(document)) {
      const target = await jsonTarget(json.parseJSONDocument(document), from, offset);
      return target === undefined ? null : startOf(target);
    }
    const link = links(document).find(
      ({ range }) =>
        document.offsetAt(range.start) <= offset && offset <= document.offsetAt(range.end),
    );
    if (link) {
      const found = await linked(link.path, from, folderOf(from), isFile);
      return found ? startOf(found.target) : null;
    }
    const at = sheetAt(textDocument.uri, position);
    if (!at) return null;
    return at.service.findDefinition(at.sheet, position, at.parsed);
  });

  connection.onReferences(({ textDocument, position }) => {
    const at = sheetAt(textDocument.uri, position);
    if (!at) return null;
    return at.service.findReferences(at.sheet, position, at.parsed);
  });

  connection.onDocumentHighlight(({ textDocument, position }) => {
    const document = documents.get(textDocument.uri);
    if (!document || isJSON(document)) return null;
    const at = sheetAt(textDocument.uri, position);
    if (at) {
      return at.service.findDocumentHighlights(at.sheet, position, at.parsed);
    }
    return html.findDocumentHighlights(document, position, html.parseHTMLDocument(document));
  });

  connection.onPrepareRename(({ textDocument, position }) => {
    const at = sheetAt(textDocument.uri, position);
    if (!at) return null;
    return at.service.prepareRename(at.sheet, position, at.parsed) ?? null;
  });

  connection.onRenameRequest(({ textDocument, position, newName }) => {
    const at = sheetAt(textDocument.uri, position);
    if (!at) return null;
    return at.service.doRename(at.sheet, position, newName, at.parsed);
  });

  // Asked before the files move: what's in the way is where it is.
  connection.workspace.onWillRenameFiles(async ({ files }): Promise<WorkspaceEdit | null> => {
    const moves = new Map(files.map(({ oldUri, newUri }) => [pathOf(oldUri), pathOf(newUri)]));
    const changes: Record<string, TextEdit[]> = {};
    const known = new Map<string, Promise<boolean>>();
    const there = (path: string) => {
      const asked = known.get(path) ?? isFile(path);
      known.set(path, asked);
      return asked;
    };
    const open = new Map(documents.all().map((document) => [pathOf(document.uri), document]));
    for (const folder of folders) {
      for (const file of await projectFiles(uriOf(folder).fsPath, LINKING)) {
        const from = URI.file(file).path;
        const uri = uriOf(from).toString();
        const text = open.get(from)?.getText() ?? (await readFile(file, 'utf8').catch(() => ''));
        const languageId = served.languageOf(file) as string;
        const document = TextDocument.create(uri, languageId, 0, text);
        const edits: TextEdit[] = [];
        for (const { range, path } of links(document)) {
          const found = await linked(path, from, folder, there);
          if (!found) continue;
          const toTarget = moves.get(found.target) ?? found.target;
          const toFrom = moves.get(from) ?? from;
          const newText = relinked(path, { ...found, toTarget, from, toFrom });
          if (newText !== path) edits.push({ range, newText });
        }
        if (edits.length > 0) changes[uri] = edits;
      }
    }
    return Object.keys(changes).length > 0 ? { changes } : null;
  });

  connection.onCodeAction(({ textDocument, range, context }) => {
    const at = sheetAt(textDocument.uri, range.start);
    if (!at) return null;
    // Its types are LSP 3.17's, where a problem's message is only text, as the client's are.
    const asked = context as Parameters<CSSService['doCodeActions2']>[2];
    return at.service.doCodeActions2(at.sheet, range, asked, at.parsed).map(withChanges);
  });

  documents.listen(connection);
  connection.listen();
}
