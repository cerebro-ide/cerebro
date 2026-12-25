import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { typescriptServer } from '@cerebro-ide/servers';
import { afterAll, describe, expect, it } from 'vitest';
import { LanguageServers, smartCompletions, type FileAsked } from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-smart-')));
// Without the browser's globals: those of this file, and the language's.
writeFileSync(
  join(root, 'tsconfig.json'),
  '{"compilerOptions":{"strict":true,"lib":["es2022"],"types":[],"allowJs":true,"noEmit":true}}',
);
const servers = new LanguageServers([typescriptServer()], { patience: 30_000 });
afterAll(async () => {
  await servers.dispose();
  rmSync(root, { recursive: true, force: true });
});

const DECLARED = `interface Shape { area: number }
type Kind = 'a' | 'b';
declare function take(n: number, s: Shape): void;
declare function kinds(k: Kind): void;
declare function make(kind: string, big: boolean): Shape;
declare function made(): Shape;
declare const box: { aLoose: any; shape: Shape; width: number; name: string };
declare const aKind: Kind;
declare const big: boolean;
`;
/** What fits at the caret, `|`, in a text after those: its own names, not the language's. */
async function fits(source: string, name = 'a.ts') {
  const text = DECLARED + source.replace('|', '');
  const before = (DECLARED + source.slice(0, source.indexOf('|'))).split('\n');
  const at = { line: before.length - 1, column: (before.at(-1) as string).length };
  const found = await servers.trying(root, { path: join(root, name), text }, (asked) =>
    smartCompletions(asked, { path: '', ...at } as { line: number; column: number }),
  );
  // As the editor's list sorts them, whose locale is never the `C` a shell here may have.
  return found?.items.sort((a, b) =>
    (a.sortText as string).localeCompare(b.sortText as string, 'en'),
  );
}
const GLOBAL = /^(parse(Int|Float)|eval|(en|de)codeURI(Component)?|(un)?escape|Infinity|NaN)\b/;
/** Their labels, by name. */
const labels = async (source: string, name?: string) =>
  (await fits(source, name))
    ?.map((item) => item.label)
    .filter((label) => !GLOBAL.test(label))
    .sort();

describe('smart completion, from TypeScript’s real server', () => {
  it('keeps what’s of the type expected: assigned, passed, returned, in a condition’s branch', async () => {
    const shapes = ['made()', 'make()', 'mine'];
    expect(await labels('const mine = { area: 1 };\ntake(1, |);')).toEqual(shapes);
    expect(await labels('function f(count: number, title: string): string { return |; }')).toEqual([
      'aKind',
      'f()',
      'title',
    ]);
    expect(await labels('const n: string = big ? | : "";')).toEqual(['aKind']);
    expect(await labels('kinds(|);')).toEqual(['"a"', '"b"', 'aKind']);
    expect(await labels('const b: boolean = |;')).toEqual([
      'big',
      'false',
      'isFinite()',
      'isNaN()',
      'true',
    ]);
  });

  it('is told of members, any’s last, in place of the name typed', async () => {
    const found = await fits('take(1, box.sh|a);');
    expect(found?.map((item) => item.label)).toEqual(['shape', 'aLoose']);
    expect((await fits('const s: Shape = |;'))?.at(-1)?.label).toBe('eval()');
    expect(await labels("kinds('|');")).toEqual(['a', 'b']);
  });

  it('puts a function’s call in, the caret in it where it takes something', async () => {
    const found = await fits('const s: Shape = |;');
    const of = (label: string) => found?.find((item) => item.label === label);
    expect(of('made()')).toMatchObject({ insert: 'made()' });
    expect(of('made()')?.snippet).toBeUndefined();
    expect(of('make()')).toMatchObject({ insert: 'make($1)', snippet: true });
    expect(of('make()')?.resolve).toMatchObject({ label: 'make' });
  });

  it('knows a class’s field’s type, and a statement’s over several lines', async () => {
    expect(await labels('class A {\n  size = 1;\n  kind: Kind = |;\n}')).toEqual(['aKind']);
    expect(await labels('take(\n  1,\n  |\n);')).toEqual(['made()', 'make()']);
  });

  it('can’t tell in JavaScript, or where nothing fits', async () => {
    expect(await labels('const a = |;', 'b.js')).toBeUndefined();
    expect(await labels('const a: never = |;')).toBeUndefined();
  });
});

describe('smart completion, where a server answers less', () => {
  const asked = (answers: Record<string, unknown>, more: Partial<FileAsked> = {}): FileAsked => ({
    path: '/a.ts',
    text: 'x;',
    typed: true,
    at: (method) => Promise.resolve(answers[method] ?? null),
    resolve: (item) => Promise.resolve(item),
    symbols: () => Promise.resolve([]),
    declaring: () => Promise.resolve(undefined),
    diagnostics: () => Promise.resolve([]),
    fixes: () => Promise.resolve([]),
    ...more,
  });
  const at = { line: 0, column: 1 };
  const place = (character: number) => ({ line: 0, character });
  const selectionRange = 'textDocument/selectionRange';
  const items = [
    { label: 'b' },
    { label: 'a', kind: 3, textEdit: { newText: 'a', range: { start: place(0), end: place(1) } } },
  ];

  it('has none with nothing to complete, or no statement made out', async () => {
    expect(await smartCompletions(asked({}), at)).toBeUndefined();
    const listed = { 'textDocument/completion': items };
    expect(await smartCompletions(asked(listed), at)).toBeUndefined();
    const whole = [{ range: { start: place(0), end: place(2) } }];
    // A syntax error in every copy.
    const range = { start: place(3), end: place(4) };
    const wrong = { diagnostics: () => Promise.resolve([{ code: 1005, severity: 1, range }]) };
    expect(
      await smartCompletions(asked({ ...listed, [selectionRange]: whole }, wrong), at),
    ).toBeUndefined();
  });

  it('counts only errors with a code, in the copies', async () => {
    const whole = [{ range: { start: place(0), end: place(2) } }];
    const range = { start: place(3), end: place(4) };
    const after = { start: { line: 99, character: 0 }, end: { line: 99, character: 1 } };
    const others = [
      { code: 6133, severity: 4, range },
      { severity: 1, range },
      { code: 2322, severity: 1, range: after },
    ];
    const answers = { 'textDocument/completion': items, [selectionRange]: whole };
    const found = await smartCompletions(
      asked(answers, { diagnostics: () => Promise.resolve(others) }),
      at,
    );
    expect(found?.items.map((item) => item.label)).toEqual(['a', 'b']);
  });

  it('puts a call in the place its function’s edit is for', async () => {
    const range = { start: place(0), end: place(1) };
    const answers = {
      'textDocument/completion': [{ label: 'b', kind: 3, textEdit: { newText: 'b', range } }],
      [selectionRange]: [{ range: { start: place(0), end: place(2) } }],
    };
    // The function itself doesn't fit.
    const diagnostics = (text: string) => {
      const character = text.search(/\bb;/);
      const wrong = { start: place(character), end: place(character + 1) };
      return Promise.resolve(character < 0 ? [] : [{ code: 2322, severity: 1, range: wrong }]);
    };
    const found = await smartCompletions(asked(answers, { diagnostics }), at);
    expect(found?.items).toMatchObject([{ label: 'b()', edit: { text: 'b()' } }]);
  });
});
