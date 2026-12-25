// A language server that misbehaves as asked (its first argument), for the LSP client's tests:
// "exit" exits at once; "silent" never answers a definition; "stubborn" ignores shutdown;
// "links" answers definitions with location links; "fails" answers them with an error; "loads"
// logs other lines, then "Loaded", after it's initialized; "symbols" answers a.fake's and b.fake's
// symbols (class A extends B, each with a method run), and goes from a.fake's B to b.fake's and to a
// file that isn't there. "declares" answers the same symbols, its methods of no kind LSP names,
// and goes from anywhere to a.fake's A, its run, a line with no symbol, and a file that isn't
// there. The others answer no symbols, "fails" an error and "silent" nothing.
// "pulls" answers a file's problems when asked (one error, its text in the message); "pushes"
// sends them as the file changes, for its version; for text "late", the version before's, then
// its own with no version; the others send none. Each answers code actions with one per diagnostic
// it's given, named by its message. "completes" offers two completions, the second's import
// given only when it's asked about (as TypeScript's server); the others offer none. A rename is
// refused by "fails", and "dies" exits as it's asked; the others answer none. "formats" formats
// whole files, an edit that indents the first line; "fails" says it formats parts of them too, and
// refuses a whole file, and answers a part with none; the others don't format. "fails" is told of
// .fake files' renames, and answers them with an error; "linked" of any file's, and answers with an
// edit to guide.md beside the first, a line per file, its text the file's new URI; "named" as
// "linked", its text the new name alone, and one more on a line after them.
// Every message it gets is appended to the file named by its second argument.

import { Buffer } from 'node:buffer';
import { appendFileSync } from 'node:fs';
import { clearTimeout, setTimeout } from 'node:timers';

const [mode, log] = process.argv.slice(2);
/** What's sent late, unless its file's closed first. */
let late;
if (mode === 'exit') process.exit(1);

let buffer = Buffer.alloc(0);
const send = (message) => {
  const body = JSON.stringify({ jsonrpc: '2.0', ...message });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
};
const handle = (message) => {
  if (log) appendFileSync(log, `${JSON.stringify(message)}\n`);
  const { id, method } = message;
  if (method === 'initialize') {
    const pulls = mode === 'pulls' ? { diagnosticProvider: { interFileDependencies: false } } : {};
    const completes = mode === 'completes' ? { completionProvider: { resolveProvider: true } } : {};
    const formats =
      mode === 'formats'
        ? { documentFormattingProvider: true }
        : mode === 'fails'
          ? { documentFormattingProvider: true, documentRangeFormattingProvider: {} }
          : {};
    const renames =
      mode === 'fails'
        ? {
            workspace: {
              fileOperations: { willRename: { filters: [{ pattern: { glob: '**/*.fake' } }] } },
            },
          }
        : mode === 'linked' || mode === 'named'
          ? {
              workspace: {
                fileOperations: { willRename: { filters: [{ pattern: { glob: '**/*' } }] } },
              },
            }
          : {};
    send({ id, result: { capabilities: { ...pulls, ...completes, ...formats, ...renames } } });
    // Asks what a server may ask of its client.
    send({
      id: 'c1',
      method: 'workspace/configuration',
      params: { items: [{}, { section: 'fake' }, { section: 'other' }] },
    });
    send({ id: 'c2', method: 'workspace/configuration' });
    send({ id: 'c3', method: 'client/registerCapability', params: {} });
    send({ id: 'c4', method: 'workspace/workspaceFolders' });
  } else if (method === 'initialized' && mode === 'loads') {
    send({ method: 'window/logMessage', params: { type: 3, message: 'Loading' } });
    send({ method: 'window/logMessage', params: null });
    setTimeout(() => {
      send({ method: 'window/logMessage', params: { type: 3, message: 'Loaded 2 files' } });
    }, 300);
  } else if (method === 'textDocument/diagnostic') {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    send({ id, result: { kind: 'full', items: [{ range, severity: 1, message: 'pulled' }] } });
  } else if (
    mode === 'pushes' &&
    (method === 'textDocument/didOpen' || method === 'textDocument/didChange')
  ) {
    const { uri, version } = message.params.textDocument;
    const text = message.params.textDocument.text ?? message.params.contentChanges[0].text;
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const diagnostics = [{ range, severity: 2, message: text, tags: [1, 2], code: 7 }];
    if (text === 'late') {
      // First, the version before's, late: not this one's.
      send({
        method: 'textDocument/publishDiagnostics',
        params: { uri, version: version - 1, diagnostics: [] },
      });
      late = setTimeout(
        () => send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } }),
        100,
      );
    } else {
      send({ method: 'textDocument/publishDiagnostics', params: { uri, version, diagnostics } });
    }
  } else if (method === 'textDocument/didClose') {
    // A file closed is looked into no more, as bash-language-server's.
    clearTimeout(late);
  } else if (method === 'textDocument/completion') {
    if (mode !== 'completes') {
      send({ id, result: null });
      return;
    }
    send({
      id,
      result: [
        { label: 'alpha', kind: 10 },
        { label: 'beta', kind: 3, data: { which: 'beta' } },
      ],
    });
  } else if (method === 'completionItem/resolve') {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    const edits = message.params.data ? [{ range, newText: 'import beta;\n' }] : undefined;
    send({ id, result: { ...message.params, additionalTextEdits: edits } });
  } else if (method === 'textDocument/codeAction') {
    const { uri } = message.params.textDocument;
    send({
      id,
      result: message.params.context.diagnostics.map(({ range, message: title }) => ({
        title,
        edit: { changes: { [uri]: [{ range, newText: title }] } },
      })),
    });
  } else if (method === 'textDocument/documentSymbol') {
    if (mode === 'silent') return;
    if (mode === 'fails') send({ id, error: { code: -32603, message: 'no' } });
    if (mode !== 'symbols' && mode !== 'declares') {
      send({ id, result: null });
      return;
    }
    const at = (line, character) => ({ start: { line, character }, end: { line, character } });
    const name = message.params.textDocument.uri.endsWith('a.fake') ? 'A' : 'B';
    const kind = mode === 'declares' ? 99 : 6;
    const run = { name: 'run', kind, range: at(1, 2), selectionRange: at(1, 2) };
    const type = { name, kind: 5, range: at(0, 0), selectionRange: at(0, 6), children: [run] };
    send({ id, result: [type] });
  } else if (method === 'textDocument/prepareRename' || method === 'textDocument/rename') {
    if (mode === 'dies') process.exit(1);
    if (mode === 'fails') send({ id, error: { code: -32803, message: 'Not here.' } });
    else send({ id, result: null });
  } else if (method === 'workspace/willRenameFiles' && mode === 'linked') {
    const { files } = message.params;
    const guide = files[0].oldUri.replace(/[^/]*$/, 'guide.md');
    const edits = files.map(({ newUri }, line) => ({
      range: { start: { line, character: 0 }, end: { line, character: 1 } },
      newText: newUri,
    }));
    send({ id, result: { changes: { [guide]: edits } } });
  } else if (method === 'workspace/willRenameFiles' && mode === 'named') {
    const { files } = message.params;
    const guide = files[0].oldUri.replace(/[^/]*$/, 'guide.md');
    const edits = [...files, files[0]].map(({ newUri }, line) => ({
      range: { start: { line, character: 0 }, end: { line, character: 1 } },
      newText: newUri.replace(/.*\//, ''),
    }));
    send({ id, result: { changes: { [guide]: edits } } });
  } else if (method === 'workspace/willRenameFiles') {
    send({ id, error: { code: -32603, message: 'no' } });
  } else if (method === 'textDocument/documentHighlight') {
    send({ id, result: null });
  } else if (method === 'textDocument/references' && mode === 'refers') {
    // A name declared on the first line, and read on the third, in a file that isn't there, and in one
    // of another language; no highlights of it.
    const { uri } = message.params.textDocument;
    const place = (line, of = uri) => ({
      uri: of,
      range: { start: { line, character: 0 }, end: { line, character: 1 } },
    });
    const declared = message.params.context.includeDeclaration ? [place(0)] : [];
    const beside = ['gone.fake', 'other.txt'].map((name) => uri.replace(/[^/]*$/, name));
    send({ id, result: [...declared, place(2), ...beside.map((of) => place(0, of))] });
  } else if (method === 'textDocument/formatting') {
    if (mode === 'fails') {
      send({ id, error: { code: -32603, message: 'Not formatted.' } });
      return;
    }
    const at = { line: 0, character: 0 };
    send({ id, result: [{ range: { start: at, end: at }, newText: '  ' }] });
  } else if (method === 'textDocument/rangeFormatting') {
    send({ id, result: null });
  } else if (method === 'textDocument/implementation') {
    send({ id, result: null });
  } else if (method === 'textDocument/definition') {
    if (mode === 'silent') return;
    if (mode === 'symbols') {
      const folder = message.params.textDocument.uri.replace(/[^/]*$/, '');
      const range = { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } };
      send({
        id,
        result: [
          { uri: `${folder}b.fake`, range },
          { uri: `${folder}gone.other`, range },
        ],
      });
      return;
    }
    if (mode === 'declares') {
      const folder = message.params.textDocument.uri.replace(/[^/]*$/, '');
      const at = (line, character) => ({ start: { line, character }, end: { line, character } });
      send({
        id,
        result: [
          { uri: `${folder}a.fake`, range: at(0, 6) },
          { uri: `${folder}a.fake`, range: at(1, 2) },
          { uri: `${folder}a.fake`, range: at(2, 0) },
          { uri: `${folder}gone.other`, range: at(0, 0) },
        ],
      });
      return;
    }
    if (mode === 'fails') send({ id, error: { code: -32603, message: 'no' } });
    else if (mode === 'links') {
      const range = { start: { line: 4, character: 2 }, end: { line: 4, character: 3 } };
      send({
        id,
        result: [{ targetUri: 'file:///x/y.ts', targetRange: range, targetSelectionRange: range }],
      });
    } else send({ id, result: null });
  } else if (method === 'shutdown') {
    if (mode !== 'stubborn') send({ id, result: null });
  } else if (method === 'exit') process.exit(0);
};
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n');
    if (end < 0) return;
    const length = Number(/Content-Length: (\d+)/.exec(buffer.subarray(0, end).toString())[1]);
    if (buffer.length < end + 4 + length) return;
    handle(JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString()));
    buffer = buffer.subarray(end + 4 + length);
  }
});
