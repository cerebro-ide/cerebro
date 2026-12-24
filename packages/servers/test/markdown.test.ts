import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type CompletionItem,
  type DocumentSymbol,
  type Location,
  type MessageConnection,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import { markdownFiles, serveMarkdown } from '../src/markdown.js';

const README = [
  '# Welcome',
  '',
  'See [the guide](docs/guide.md#first-steps), [all of it](docs/guide.md) and [here](#welcome).',
  'Gone: [file](missing.md), [heading](docs/guide.md#nope), [own](#none). Keys: Ctrl+[ and Ctrl+].',
  'A [folder](docs), an [image](dot.png), `someFunction` and [the site](https://example.com).',
  '',
].join('\n');
const GUIDE = '# Guide\n\n## First steps\n\nBack to [home](../README.md#welcome).\n\n## Unlinked\n';

let clean: (() => void)[] = [];
afterEach(() => {
  for (const each of clean) each();
  clean = [];
});

/** A folder of `files`, with git unless told not. */
function project(files: Record<string, string>, git = true): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cerebro-markdown-')));
  clean.push(() => {
    rmSync(root, { recursive: true, force: true });
  });
  if (git) execFileSync('git', ['init', '-q', root]);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

interface Problem {
  message: string;
  range: { start: { line: number } };
}

/** The server, in this process, and a client of it on a project's folder. */
async function start(root: string, folder: string | null = root) {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  serveMarkdown(toServer, toClient);
  const client: MessageConnection = createMessageConnection(
    new StreamMessageReader(toClient),
    new StreamMessageWriter(toServer),
  );
  clean.push(() => {
    client.dispose();
  });
  const uri = (name: string) => pathToFileURL(join(root, name)).href;
  const nameOf = (at: string) => relative(root, fileURLToPath(at)).replaceAll('\\', '/');
  const problems = new Map<string, Problem[]>();
  client.onNotification(
    'textDocument/publishDiagnostics',
    (params: { uri: string; diagnostics: Problem[] }) => {
      problems.set(nameOf(params.uri), params.diagnostics);
    },
  );
  client.listen();
  await client.sendRequest('initialize', {
    processId: null,
    rootUri: null,
    workspaceFolders: folder && [{ uri: pathToFileURL(folder).href, name: 'project' }],
    capabilities: {},
  });
  void client.sendNotification('initialized', {});
  const texts = new Map<string, string>();
  let version = 0;
  /** Asks about the place `after` characters into `text` in an open file. */
  const ask = <T>(method: string, name: string, text: string, after = 1, more = {}) => {
    const before = (texts.get(name) as string).split(text)[0] as string;
    expect(texts.get(name)).toContain(text);
    const lines = before.split('\n');
    const position = {
      line: lines.length - 1,
      character: (lines.at(-1) as string).length + after,
    };
    return client.sendRequest<T>(`textDocument/${method}`, {
      textDocument: { uri: uri(name) },
      position,
      ...more,
    });
  };
  return {
    client,
    uri,
    nameOf,
    ask,
    open: async (name: string, text: string) => {
      texts.set(name, text);
      version += 1;
      await client.sendNotification('textDocument/didOpen', {
        textDocument: { uri: uri(name), languageId: 'markdown', version, text },
      });
    },
    close: (name: string) =>
      client.sendNotification('textDocument/didClose', { textDocument: { uri: uri(name) } }),
    /** Tells of files changed on disk: 1 created, 2 changed, 3 deleted. */
    watched: (changes: Record<string, 1 | 2 | 3>) =>
      client.sendNotification('workspace/didChangeWatchedFiles', {
        changes: Object.entries(changes).map(([name, type]) => ({ uri: uri(name), type })),
      }),
    usages: async (name: string, text: string, includeDeclaration = false) =>
      (await ask<Location[]>('references', name, text, 4, { context: { includeDeclaration } })).map(
        (at) => `${nameOf(at.uri)}:${String(at.range.start.line)}`,
      ),
    problems: (name: string) => problems.get(name)?.map((problem) => problem.message),
  };
}

/** An edit as each file's changes. */
const changes = (edit: WorkspaceEdit | null, nameOf: (uri: string) => string) =>
  Object.fromEntries(
    (edit?.documentChanges ?? []).flatMap((change) =>
      'edits' in change
        ? [[nameOf(change.textDocument.uri), change.edits.map((e) => 'newText' in e && e.newText)]]
        : [],
    ),
  );

describe('Markdown’s server', () => {
  it('goes where a link goes: a heading, a file, one that isn’t Markdown', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE, 'dot.png': 'x' });
    const { ask, open, nameOf } = await start(root);
    await open('README.md', README);
    const place = async (text: string) => {
      const [at] = [await ask<Location | Location[]>('definition', 'README.md', text, 3)].flat();
      return `${nameOf((at as Location).uri)}:${String(at?.range.start.line)}`;
    };
    expect(await place('docs/guide.md#first')).toBe('docs/guide.md:2');
    expect(await place('docs/guide.md)')).toBe('docs/guide.md:0');
    expect(await place('#welcome')).toBe('README.md:0');
    expect(await place('dot.png')).toBe('dot.png:0');
  });

  it('refuses a place that’s neither, so its name is looked up instead', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE });
    const { ask, open, usages, client, uri } = await start(root);
    await open('README.md', README);
    for (const text of ['someFunction', 'docs)', 'https://', 'missing.md']) {
      await expect(ask('definition', 'README.md', text)).rejects.toThrow('Not a link or a heading');
    }
    await expect(usages('README.md', 'someFunction')).rejects.toThrow('Not a link or a heading');
    expect(await ask('prepareRename', 'README.md', 'someFunction')).toBeNull();
    expect(await ask('rename', 'README.md', 'someFunction', 1, { newName: 'x' })).toBeNull();
    // A link's path isn't renamed: that would move the file.
    expect(await ask('prepareRename', 'README.md', 'docs/guide.md)', 7)).toBeNull();
    await expect(
      client.sendRequest('textDocument/definition', {
        textDocument: { uri: uri('docs/guide.md') },
        position: { line: 0, character: 0 },
      }),
    ).rejects.toThrow('The file is not open.');
  });

  it('finds what links to a heading, in files not open, not in an ignored copy', async () => {
    const root = project({
      'README.md': README,
      'docs/guide.md': GUIDE,
      '.gitignore': 'copy/\n',
      'copy/README.md': README,
      'copy/docs/guide.md': GUIDE,
    });
    const { open, usages, ask } = await start(root);
    await open('docs/guide.md', GUIDE);
    expect(await usages('docs/guide.md', 'First steps')).toEqual(['README.md:2']);
    expect(await usages('docs/guide.md', 'First steps', true)).toEqual([
      'docs/guide.md:2',
      'README.md:2',
    ]);
    // A heading nothing links to has no usages, not no answer.
    expect(await usages('docs/guide.md', 'Unlinked')).toEqual([]);
    expect(await ask('documentHighlight', 'docs/guide.md', 'First steps')).toHaveLength(1);
  });

  it('renames a heading, and the links to it', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE });
    const { open, ask, nameOf } = await start(root);
    await open('docs/guide.md', GUIDE);
    expect(await ask('prepareRename', 'docs/guide.md', 'First steps')).toMatchObject({
      placeholder: 'First steps',
    });
    const edit = await ask<WorkspaceEdit>('rename', 'docs/guide.md', 'First steps', 1, {
      newName: 'Getting going',
    });
    expect(changes(edit, nameOf)).toEqual({
      'docs/guide.md': ['Getting going'],
      'README.md': ['getting-going'],
    });
  });

  it('gives a moved file’s links, in others and its own, their new paths', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE });
    const { client, uri, nameOf } = await start(root);
    const move = (from: string, to: string) =>
      client.sendRequest<WorkspaceEdit | null>('workspace/willRenameFiles', {
        files: [{ oldUri: uri(from), newUri: uri(to) }],
      });
    expect(changes(await move('docs/guide.md', 'manual.md'), nameOf)).toEqual({
      'README.md': ['manual.md#first-steps', 'manual.md', 'manual.md#nope'],
      // As it's written, from the folder it's in.
      'docs/guide.md': ['./README.md#welcome'],
    });
    expect(await move('docs/none.md', 'docs/other.md')).toBeNull();
  });

  it('leaves the links between files that move together, as a folder’s, as they are', async () => {
    const root = project({
      'README.md': '[a](docs/a.md)\n',
      'docs/a.md': '[b](b.md) [home](../README.md)\n',
      'docs/b.md': '# Bee\n',
      'docs/c.md': '[b](b.md)\n',
    });
    const { client, uri, nameOf, open, usages } = await start(root);
    const edit = await client.sendRequest<WorkspaceEdit>('workspace/willRenameFiles', {
      files: ['a.md', 'b.md', 'c.md'].map((name) => ({
        oldUri: uri(`docs/${name}`),
        newUri: uri(`docs/more/${name}`),
      })),
    });
    expect(changes(edit, nameOf)).toEqual({
      'README.md': ['docs/more/a.md'],
      'docs/a.md': ['../../README.md'],
    });
    // Asked only: the files haven't moved, and aren't found twice.
    await open('docs/b.md', '# Bee\n\n[x](#bee)\n');
    expect(await usages('docs/b.md', '# Bee')).toEqual(['docs/b.md:2']);
  });

  it('gives the links to a file of another kind its new path, alone or with the document', async () => {
    const root = project({
      'README.md': '[a](src/a.ts#L3) ![p](src/p.png)\n\n[r]: src/a.ts\n',
      'src/notes.md': '[a](a.ts) [out](../README.md)\n',
      'src/a.ts': '// [no](p.png)\n',
      'src/p.png': 'x',
    });
    const { client, uri, nameOf } = await start(root);
    const move = (...files: [string, string][]) =>
      client.sendRequest<WorkspaceEdit | null>('workspace/willRenameFiles', {
        files: files.map(([from, to]) => ({ oldUri: uri(from), newUri: uri(to) })),
      });
    expect(changes(await move(['src/a.ts', 'src/b.ts']), nameOf)).toEqual({
      'README.md': ['src/b.ts#L3', 'src/b.ts'],
      'src/notes.md': ['b.ts'],
    });
    // Its folder's: what goes together stays as it's linked.
    const all = ['a.ts', 'notes.md', 'p.png'];
    const together = all.map((name): [string, string] => [`src/${name}`, `lib/deep/${name}`]);
    expect(changes(await move(...together), nameOf)).toEqual({
      'README.md': ['lib/deep/a.ts#L3', 'lib/deep/a.ts', 'lib/deep/p.png'],
      'src/notes.md': ['../../README.md'],
    });
  });

  it('says which links go nowhere, again as files come, change and go', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE, 'dot.png': 'x' });
    const { open, problems, watched, close } = await start(root);
    await open('README.md', README);
    await expect.poll(() => problems('README.md')).toHaveLength(3);
    expect(problems('README.md')?.join('\n')).toMatch(/missing\.md.*\n.*nope.*\n.*none/i);
    writeFileSync(join(root, 'missing.md'), '# Here now\n');
    await watched({ 'missing.md': 1 });
    await expect.poll(() => problems('README.md')).toHaveLength(2);
    writeFileSync(join(root, 'docs/guide.md'), `${GUIDE}\n## Nope\n`);
    // An open file's text is the client's; another kind's isn't read.
    await watched({ 'docs/guide.md': 2, 'README.md': 2, 'dot.png': 2 });
    await expect.poll(() => problems('README.md')).toHaveLength(1);
    renameSync(join(root, 'docs/guide.md'), join(root, 'docs/away.txt'));
    await watched({ 'docs/guide.md': 3 });
    await expect.poll(() => problems('README.md')).toHaveLength(4);
    // Edited at once twice: the problems of the text it has.
    await open('README.md', '[a](one.md)\n');
    await open('README.md', '[a](one.md) [b](two.md)\n');
    await expect.poll(() => problems('README.md')).toHaveLength(2);
    await close('README.md');
  });

  it('knows only the files there: not one git still lists, nor one it ignores', async () => {
    const linking = '[a](docs/guide.md#first-steps)\n';
    const root = project({
      'README.md': linking,
      'also.md': linking,
      'docs/guide.md': GUIDE,
      '.gitignore': 'ignored.md\n',
    });
    execFileSync('git', ['add', '.'], { cwd: root });
    const { open, usages, watched } = await start(root);
    await open('docs/guide.md', GUIDE);
    expect(await usages('docs/guide.md', 'First steps')).toEqual(['README.md:0', 'also.md:0']);
    rmSync(join(root, 'also.md'));
    writeFileSync(join(root, 'ignored.md'), linking);
    // Told it changed, and gone when it's read.
    await watched({ 'also.md': 3, 'ignored.md': 1 });
    await expect.poll(() => usages('docs/guide.md', 'First steps')).toEqual(['README.md:0']);
    await watched({ 'also.md': 2 });
    expect(await usages('docs/guide.md', 'First steps')).toEqual(['README.md:0']);
  });

  it('takes a link from the project’s folder, and works without one', async () => {
    const root = project({ 'docs/a.md': '[g](/docs/guide.md)\n', 'docs/guide.md': GUIDE });
    const { open, ask, nameOf } = await start(root);
    await open('docs/a.md', '[g](/docs/guide.md)\n');
    const at = await ask<Location>('definition', 'docs/a.md', '/docs/guide.md');
    expect(nameOf(at.uri)).toBe('docs/guide.md');
    const alone = await start(root, null);
    await alone.open('docs/guide.md', GUIDE);
    expect(await alone.ask('documentHighlight', 'docs/guide.md', 'First steps')).toHaveLength(1);
  });

  it('takes a file’s text from its editor while open, from the disk once closed', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE });
    const { open, close, usages } = await start(root);
    await open('docs/guide.md', GUIDE);
    await open(
      'README.md',
      '[one](docs/guide.md#first-steps)\n\n[two](docs/guide.md#first-steps)\n',
    );
    expect(await usages('docs/guide.md', 'First steps')).toEqual(['README.md:0', 'README.md:2']);
    await close('README.md');
    await expect.poll(() => usages('docs/guide.md', 'First steps')).toEqual(['README.md:2']);
    // One never saved is gone.
    await open('new.md', '[three](docs/guide.md#first-steps)\n');
    expect(await usages('docs/guide.md', 'First steps')).toContain('new.md:0');
    await close('new.md');
    await expect.poll(() => usages('docs/guide.md', 'First steps')).toEqual(['README.md:2']);
  });

  it('completes a link’s path and heading, lists the headings and folds them', async () => {
    const root = project({ 'README.md': README, 'docs/guide.md': GUIDE });
    const { open, ask } = await start(root);
    const text =
      '[a](docs/)\n\n[c](none/)\n\n[b](docs/guide.md#)\n\n# One\n\ntext\n\n## `Two`\n\nmore\n\n#\n';
    await open('README.md', text);
    const labels = async (at: string) =>
      (await ask<CompletionItem[]>('completion', 'README.md', at, at.length)).map((c) => c.label);
    expect(await labels('(docs/')).toEqual(['guide.md']);
    expect(await labels('(none/')).toEqual([]);
    expect(await labels('guide.md#')).toEqual(['#guide', '#first-steps', '#unlinked']);
    const symbols = await ask<DocumentSymbol[]>('documentSymbol', 'README.md', '# One');
    const names = (all: readonly DocumentSymbol[]): unknown[] =>
      all.map((symbol) => [symbol.name, ...names(symbol.children ?? [])]);
    expect(names(symbols)).toEqual([['One', ['Two']], ['#']]);
    expect(await ask('foldingRange', 'README.md', '# One')).toContainEqual(
      expect.objectContaining({ startLine: 10 }),
    );
  });
});

describe('a folder’s Markdown files', () => {
  it('are git’s, or all but node_modules’ and hidden folders’ without it', async () => {
    const files = {
      'a.md': '',
      'docs/B.MD': '',
      'docs/c.txt': '',
      'node_modules/d/README.md': '',
      '.hidden/e.md': '',
    };
    const names = async (root: string) =>
      (await markdownFiles(root)).map((path) => relative(root, path).replaceAll('\\', '/')).sort();
    expect(await names(project(files, false))).toEqual(['a.md', 'docs/B.MD']);
    const root = project({ ...files, '.gitignore': 'node_modules/\n' });
    expect(await names(root)).toEqual(['.hidden/e.md', 'a.md', 'docs/B.MD']);
    expect(await markdownFiles(join(root, 'none'))).toEqual([]);
  });
});
