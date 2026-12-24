import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type Location,
  type MessageConnection,
  type WorkspaceEdit,
} from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import { webServer } from '../src/index.js';
import { serveWeb } from '../src/web.js';

interface Problem {
  range: { start: { line: number; character: number } };
  message: string;
  severity: number;
}

let clients: MessageConnection[] = [];
let roots: string[] = [];

afterEach(() => {
  for (const client of clients) client.dispose();
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  clients = [];
  roots = [];
});

/** The server, in this process, on a folder of these files, and what's asked of it here. */
async function start(files: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), 'cerebro-web-links-'));
  roots.push(folder);
  const root = join(folder, 'project');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  serveWeb(toServer, toClient, { catalog: null });
  const client = createMessageConnection(
    new StreamMessageReader(toClient),
    new StreamMessageWriter(toServer),
  );
  clients.push(client);
  client.listen();
  const uri = (name: string) => URI.file(join(root, name)).toString();
  const nameOf = (of: string) => of.slice(uri('').length).replace(/^\//, '');
  const said = new Map<string, string[]>();
  client.onNotification(
    'textDocument/publishDiagnostics',
    (params: { uri: string; diagnostics: Problem[] }) => {
      said.set(
        nameOf(params.uri),
        params.diagnostics.map(({ range: { start }, message, severity }) =>
          [start.line, start.character, severity, message].join(' '),
        ),
      );
    },
  );
  await client.sendRequest('initialize', {
    processId: null,
    capabilities: {},
    workspaceFolders: [{ uri: URI.file(root).toString(), name: 'r' }],
  });
  const open = (name: string, text = files[name] as string) =>
    client.sendNotification('textDocument/didOpen', {
      textDocument: {
        uri: uri(name),
        languageId: webServer().languageOf(name),
        version: 1,
        text,
      },
    });
  /** What changes as files move, a file's texts from and to; null for nothing. */
  const move = async (moves: Record<string, string>) => {
    const edit = await client.sendRequest<WorkspaceEdit | null>('workspace/willRenameFiles', {
      files: Object.entries(moves).map(([from, to]) => ({ oldUri: uri(from), newUri: uri(to) })),
    });
    if (!edit) return null;
    return Object.fromEntries(
      Object.entries(edit.changes ?? {}).map(([of, edits]) => [
        nameOf(of),
        edits.map(({ range: { start, end }, newText }) => {
          const line = files[nameOf(of)]?.split('\n')[start.line];
          return `${line?.slice(start.character, end.character) ?? ''} → ${newText}`;
        }),
      ]),
    );
  };
  /** The file gone to from where a text is in another, or null. */
  const goTo = async (name: string, text: string) => {
    const before = (files[name] as string).split(text)[0]?.split('\n') as string[];
    const found = await client.sendRequest<Location | Location[] | null>(
      'textDocument/definition',
      {
        textDocument: { uri: uri(name) },
        position: { line: before.length - 1, character: before.at(-1)?.length },
      },
    );
    return found && !Array.isArray(found) ? nameOf(found.uri) : found;
  };
  /** What completes a file's text at its end, by what it puts in. */
  const complete = async (name: string) => {
    const lines = (files[name] as string).split('\n');
    const { items } = await client.sendRequest<{ items: { textEdit: { newText: string } }[] }>(
      'textDocument/completion',
      {
        textDocument: { uri: uri(name) },
        // Before what ends the path.
        position: {
          line: lines.length - 1,
          character: (lines.at(-1) as string).search(/["')]*>?$/),
        },
      },
    );
    return items.map(({ textEdit }) => textEdit.newText);
  };
  /** The problems said of a file, last. */
  const problems = (name: string) => said.get(name);
  const changed = () => client.sendNotification('workspace/didChangeWatchedFiles', { changes: [] });
  return { root, open, move, goTo, complete, problems, changed };
}

describe('the files a page or a style sheet links to', () => {
  it('are followed as they’re renamed: a page’s, its CSS’s and a style sheet’s', async () => {
    const { move, open } = await start({
      'index.html': [
        '<link href="css/main.css" rel="stylesheet"><script src=./js/app.js></script>',
        '<style>b { background: url(img/logo@2x.png) }</style>',
        `<img src='img/logo@2x.png?v=1#top'> <a href="https://a.b/img/logo@2x.png">`,
        '<a href="{{ base }}/img/logo@2x.png"></a><a href="#top"></a><a href="?q"></a>',
      ].join('\n'),
      'css/main.css': '@import "base.css";\nb { background: url("../img/logo@2x.png") }\n',
      'css/base.css': 'i { background: url(//a.b/c.png) }\n',
      'js/app.js': '',
      'img/logo@2x.png': '',
      'notes.txt': 'css/main.css',
    });
    expect(await move({ 'img/logo@2x.png': 'img/a mark.png' })).toEqual({
      'index.html': ['img/logo@2x.png → img/a%20mark.png', 'img/logo@2x.png → img/a%20mark.png'],
      'css/main.css': ['../img/logo@2x.png → ../img/a%20mark.png'],
    });
    expect(await move({ 'js/app.js': 'js/start.js' })).toEqual({
      'index.html': ['./js/app.js → ./js/start.js'],
    });
    expect(await move({ 'js/app.js': '../app.js' })).toEqual({
      'index.html': ['./js/app.js → ../app.js'],
    });
    expect(await move({ 'notes.txt': 'notes.md' })).toBeNull();
    // An open file's text is the client's.
    await open('css/main.css', '\n');
    expect(await move({ 'css/base.css': 'css/reset.css' })).toBeNull();
  });

  it('are found from where the file they’re in goes, and stay for those that go together', async () => {
    const { move } = await start({
      'index.html': '<link href="css/main.css">',
      'css/main.css': '@import "base.css";\nb { background: url(../a.png) url(../gone.png) }\n',
      'css/base.css': '',
      'a.png': '',
    });
    expect(await move({ 'css/main.css': 'main.css' })).toEqual({
      'index.html': ['css/main.css → main.css'],
      'css/main.css': ['base.css → css/base.css', '../a.png → a.png'],
    });
    expect(
      await move({ 'css/main.css': 'lib/css/main.css', 'css/base.css': 'lib/css/base.css' }),
    ).toEqual({
      'index.html': ['css/main.css → lib/css/main.css'],
      'css/main.css': ['../a.png → ../../a.png'],
    });
  });

  it('from the root, are in the nearest folder above that has them', async () => {
    const { move } = await start({
      'site/docs/page.html': '<link href="/css/main.css"><img src="/%zz.png">',
      'site/css/main.css': '',
      'site/%zz.png': '',
      'css/main.css': '',
    });
    expect(await move({ 'css/main.css': 'css/other.css' })).toBeNull();
    expect(await move({ 'site/css/main.css': 'site/main.css' })).toEqual({
      'site/docs/page.html': ['/css/main.css → /main.css'],
    });
    expect(await move({ 'site/%zz.png': 'site/100%.png' })).toEqual({
      'site/docs/page.html': ['/%zz.png → /100%25.png'],
    });
    // Out of the site, or with all of it: no path from its root, or the same one.
    expect(await move({ 'site/css/main.css': 'main.css' })).toBeNull();
    expect(
      await move({
        'site/docs/page.html': 'web/docs/page.html',
        'site/css/main.css': 'web/css/main.css',
        'site/%zz.png': 'web/%zz.png',
      }),
    ).toBeNull();
  });

  it('are named in Sass and Less as they were, without what’s left out', async () => {
    const { move } = await start({
      'main.scss':
        '@use "sass:math";\n@use "lib/sizes";\n@import "none";\n@import "lib", "lib/_sizes.scss";\nb { background: url("#{$x}/lib/sizes") }\n',
      'lib/_sizes.scss': '',
      'lib/_index.scss': '',
      'main.less': '@import "shared"; @import "none";\n',
      'shared.less': '',
    });
    expect(await move({ 'lib/_sizes.scss': 'lib/_spaces.scss' })).toEqual({
      'main.scss': ['lib/sizes → lib/spaces', 'lib/_sizes.scss → lib/_spaces.scss'],
    });
    expect(await move({ 'lib/_sizes.scss': 'lib/spaces.css' })).toEqual({
      'main.scss': ['lib/sizes → lib/spaces.css', 'lib/_sizes.scss → lib/spaces.css'],
    });
    expect(await move({ 'lib/_index.scss': 'kit/_index.scss' })).toEqual({
      'main.scss': ['lib → kit'],
    });
    expect(await move({ 'lib/_index.scss': 'lib/all.scss' })).toEqual({
      'main.scss': ['lib → lib/all.scss'],
    });
    expect(await move({ 'shared.less': 'common.less' })).toEqual({
      'main.less': ['shared → common'],
    });
  });

  it('are a JSON file’s paths too, as they’re written, but not npm’s lockfile’s', async () => {
    const { move } = await start({
      'package.json':
        '{ "main": "lib/main.js", "name": "lib/main.js?", "license": "LICENSE",\n"lib/main.js": 1, "bin": ["./lib/main.js", "/lib/main.js", "lib/gone.js"] }',
      'package-lock.json': '{ "main": "lib/main.js" }',
      'broken.json': '',
      'app/tsconfig.json': '{ // As the rest.\n"extends": "../tsconfig.base.json", }',
      'tsconfig.base.json': '{ "files": ["lib/main.js"] }',
      'lib/main.js': '',
      LICENSE: '',
    });
    expect(await move({ 'lib/main.js': 'lib/a "b".js', LICENSE: 'COPYING' })).toEqual({
      'package.json': [
        String.raw`lib/main.js → lib/a \"b\".js`,
        String.raw`./lib/main.js → ./lib/a \"b\".js`,
      ],
      'tsconfig.base.json': [String.raw`lib/main.js → lib/a \"b\".js`],
    });
    expect(await move({ 'lib/main.js': '../main.js' })).toMatchObject({
      'package.json': ['lib/main.js → ../main.js', './lib/main.js → ../main.js'],
    });
    // The file it's in moved: what it goes to stays where it is.
    expect(await move({ 'app/tsconfig.json': 'tsconfig.app.json' })).toEqual({
      'app/tsconfig.json': ['../tsconfig.base.json → ./tsconfig.base.json'],
    });
    expect(await move({ 'package.json': 'app/package.json' })).toEqual({
      'package.json': ['lib/main.js → ../lib/main.js', './lib/main.js → ../lib/main.js'],
    });
    // Both, together.
    expect(
      await move({ 'package.json': 'a/package.json', 'lib/main.js': 'a/lib/main.js' }),
    ).toEqual({ 'tsconfig.base.json': ['lib/main.js → a/lib/main.js'] });
  });

  it('aren’t looked for in a file git still lists and that’s gone', async () => {
    const { root, move } = await start({ 'a.html': '<img src="a.png">', 'b.css': '', 'a.png': '' });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    git('init');
    git('add', '.');
    rmSync(join(root, 'b.css'));
    expect(await move({ 'a.png': 'b.png' })).toEqual({ 'a.html': ['a.png → b.png'] });
  });

  it('aren’t a page’s under a <base>', async () => {
    const { move } = await start({
      'index.html': '<base href="/app/"><img src="a.png">',
      'a.png': '',
    });
    expect(await move({ 'a.png': 'b.png' })).toBeNull();
  });

  it('are a srcset’s images, and what a CSS module’s classes are composed from', async () => {
    const { open, move, goTo } = await start({
      'index.html':
        '<img srcset="a.png 1x, img/b,c.png 2x,\n  a.png"><link imagesrcset="a.png?v=1 640w, data:image/png;base64,AA==">',
      'base.html': '<base href="/app/"><img srcset="a.png 2x">',
      'x.module.css':
        '.a { composes: b c from "./y.module.css"; color: red }\n.d { composes: a; }\n/* .e { composes: f from "./y.module.css" } */\n',
      'y.module.css': '',
      'a.png': '',
      'img/b,c.png': '',
    });
    expect(await move({ 'a.png': 'img/a.png' })).toEqual({
      'index.html': ['a.png → img/a.png', 'a.png → img/a.png', 'a.png → img/a.png'],
    });
    expect(await move({ 'img/b,c.png': 'b.png' })).toEqual({
      'index.html': ['img/b,c.png → b.png'],
    });
    expect(await move({ 'y.module.css': 'z.css' })).toEqual({
      'x.module.css': ['./y.module.css → ./z.css'],
    });
    for (const name of ['index.html', 'x.module.css']) await open(name);
    expect(await goTo('index.html', 'img/b,c')).toBe('img/b%2Cc.png');
    expect(await goTo('x.module.css', './y')).toBe('y.module.css');
  });

  it('are gone to: not one that isn’t there, nor in a file that isn’t open', async () => {
    const { open, goTo } = await start({
      'index.html': '<link href="css/main.css"><img src="none.png"><b></b>',
      'css/main.css': ':root { --a: red }\nb { color: var(--a); background: url(../a.png) }\n',
      'a.png': '',
      'a.json': '{ "a": "a.png" }',
      // Outside the folder opened.
      '../beside.css': '@import "beside.css";',
    });
    expect(await goTo('index.html', 'css/main')).toBeNull();
    for (const name of ['index.html', 'css/main.css', 'a.json']) await open(name);
    expect(await goTo('index.html', 'css/main')).toBe('css/main.css');
    expect(await goTo('index.html', 'none.png')).toBeNull();
    expect(await goTo('index.html', '<b>')).toBeNull();
    expect(await goTo('css/main.css', '../a.png')).toBe('a.png');
    expect(await goTo('css/main.css', '--a)')).toBe('css/main.css');
    expect(await goTo('a.json', 'a.png')).toBe('a.png');
    await open('../beside.css');
    expect(await goTo('../beside.css', 'beside')).not.toBeNull();
  });

  it('are said where there’s no such file, until there is', async () => {
    const { root, open, problems, changed } = await start({
      'site/index.html':
        '<img src="img/a.png"><a href="docs/">\n<a href="about"></a><img src="/b.png"><script src="here.js"></script>',
      'site/here.js': '',
      'site/a.css':
        '@import "kit/all.css";\n@import "./none.css";\n@import "tailwind";\nb { colr: red }\nc { background: url(@/none.png) }\n',
      'node_modules/kit/package.json': '{}',
      'a.scss': 'b { background: url(none.png) }\n',
      'a.json': '{ "a": "none.png" }',
    });
    for (const name of ['site/index.html', 'site/a.css', 'a.scss', 'a.json']) await open(name);
    await expect
      .poll(() => problems('site/index.html'))
      .toEqual(["0 10 2 Cannot resolve file 'a.png'"]);
    await expect
      .poll(() => problems('site/a.css'))
      .toEqual(["3 4 2 Unknown property: 'colr'", "1 9 2 Cannot resolve file 'none.css'"]);
    await expect.poll(() => problems('a.scss')).toEqual([]);
    await expect.poll(() => problems('a.json')).toEqual([]);
    mkdirSync(join(root, 'site/img'));
    writeFileSync(join(root, 'site/img/a.png'), '');
    await changed();
    await expect.poll(() => problems('site/index.html')).toEqual([]);
  });

  it('are completed from the folder they’re in, or from the root the folder opened', async () => {
    const { open, complete } = await start({
      'site/a.html': '<img src="img/">',
      'site/b.html': '<img src="/">',
      'site/c.html': '<img src="none/">',
      'site/a.css': 'b { background: url(img/) }\ni { background: url("")',
      'site/a.scss': '@use ""',
      'site/_sizes.scss': '',
      'site/img/logo.png': '',
      'site/img/deep/a.png': '',
    });
    const of = async (name: string) => {
      await open(name);
      return (await complete(name)).sort();
    };
    expect(await of('site/a.html')).toEqual(['deep/', 'logo.png']);
    expect(await of('site/b.html')).toEqual(['site/']);
    expect(await of('site/c.html')).toEqual([]);
    expect(await of('site/a.css')).toEqual(expect.arrayContaining(['a.html', 'img/']));
    expect(await of('site/a.scss')).toEqual(expect.arrayContaining(['img/', 'sizes']));
  });
});
