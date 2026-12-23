import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  applyChanges,
  blame,
  createPatch,
  decodeFile,
  encodeFile,
  git,
  isBinary,
  isEncoding,
  listChanges,
  mergedEncoding,
  mergeRevisions,
  readEncodedFile,
  readTextFile,
  resolveWith,
  shelve,
  textAsWritten,
  UnencodableText,
  unshelve,
} from '../src/index.js';

const latin = (text: string) => Buffer.from(text, 'latin1');
const every = Uint8Array.from({ length: 256 }, (_, byte) => byte);

describe('a file’s encoding', () => {
  it('is Unicode where its bytes are that', () => {
    expect(decodeFile(Buffer.from('é ✓'))).toEqual({ text: 'é ✓', encoding: 'utf-8' });
    expect(decodeFile(Buffer.from('\uFEFFé'))).toEqual({ text: '\uFEFFé', encoding: 'utf-8' });
    for (const encoding of ['utf-16le', 'utf-16be']) {
      const bytes = encodeFile('\uFEFFé ✓ 😀\n', encoding);
      expect(isBinary(bytes)).toBe(false);
      expect(decodeFile(bytes, 'windows-1255')).toEqual({ text: '\uFEFFé ✓ 😀\n', encoding });
    }
    // An odd byte left over, UTF-32's mark, or none: not UTF-16.
    expect(isBinary(Uint8Array.of(0xff, 0xfe, 65, 0, 66))).toBe(true);
    expect(isBinary(Uint8Array.of(0xff, 0xfe, 0, 0, 65, 0, 0, 0))).toBe(true);
    expect(isBinary(Uint8Array.of(65, 0))).toBe(true);
    expect(isBinary(Buffer.from('text'))).toBe(false);
  });

  it('is otherwise the one chosen, or windows-1252', () => {
    expect(decodeFile(latin('café'))).toEqual({ text: 'café', encoding: 'windows-1252' });
    const hebrew = Uint8Array.of(0xf9, 0xec, 0xe5, 0xed);
    expect(decodeFile(hebrew, 'windows-1255')).toEqual({ text: 'שלום', encoding: 'windows-1255' });
    // Unicode is Unicode, whatever's chosen; ASCII alone is in what's chosen.
    expect(decodeFile(Buffer.from('é'), 'windows-1255').encoding).toBe('utf-8');
    expect(decodeFile(Buffer.from('e'), 'windows-1255').encoding).toBe('windows-1255');
    expect(decodeFile(Buffer.from('e'), 'utf-16le').encoding).toBe('utf-8');
    expect(decodeFile(Buffer.from('e')).encoding).toBe('utf-8');
    // A byte that's nothing in the one chosen.
    expect(decodeFile(Uint8Array.of(0xd9, 0xe9), 'windows-1255').encoding).toBe('windows-1252');
  });

  it('gives back each byte it was read from', () => {
    const { text, encoding } = decodeFile(every.subarray(1));
    expect(encoding).toBe('windows-1252');
    expect([...encodeFile(text, encoding)]).toEqual([...every.subarray(1)]);
    expect([...encodeFile('שלום', 'windows-1255')]).toEqual([0xf9, 0xec, 0xe5, 0xed]);
    expect(isEncoding('windows-1255')).toBe(true);
    expect(isEncoding('utf-16be')).toBe(true);
    expect(isEncoding('nonsense')).toBe(false);
  });

  it('isn’t written with a character it hasn’t', () => {
    expect(() => encodeFile('a → b', 'windows-1252')).toThrow(UnencodableText);
    expect(() => encodeFile('😀', 'windows-1252')).toThrow(/“😀” isn't in windows-1252/);
  });

  it('is, for a merge, the versions’, or UTF-8 when a side has become that', () => {
    const ascii = decodeFile(Buffer.from('e'));
    const old = decodeFile(latin('é'));
    const utf8 = decodeFile(Buffer.from('é'));
    expect(mergedEncoding([ascii, old])).toBe('windows-1252');
    expect(mergedEncoding([ascii, ascii], old)).toBe('windows-1252');
    expect(mergedEncoding([old, utf8], old)).toBe('utf-8');
    expect(mergedEncoding([ascii], ascii)).toBe('utf-8');
  });
});

describe('a Latin-1 file, with real git', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-encoding-')));
  const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  let repos = 0;
  /** A repository with `a.txt`, its lines all with an é. */
  const repository = () => {
    const repo = join(root, `r${String(++repos)}`);
    run(root, 'init', '-q', '-b', 'main', repo);
    run(repo, 'config', 'core.autocrlf', 'false');
    run(repo, 'config', 'user.name', 't');
    run(repo, 'config', 'user.email', 't@t');
    return { repo, first: save(repo, 'é1\né2\né3\n') };
  };
  const put = (repo: string, text: string) => {
    writeFileSync(join(repo, 'a.txt'), latin(text));
  };
  /** Commits the file as `text`; its hash. */
  const save = (repo: string, text: string) => {
    put(repo, text);
    run(repo, 'add', '-A');
    run(repo, 'commit', '-qm', 'changed');
    return run(repo, 'rev-parse', 'HEAD');
  };
  const there = (repo: string) => readFileSync(join(repo, 'a.txt')).toString('latin1');

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps its bytes through the shelf', async () => {
    const { repo } = repository();
    put(repo, 'é1\nÀ\né3\n');
    const id = await shelve(repo, await listChanges(repo), 'Aside', git);
    expect(there(repo)).toBe('é1\né2\né3\n');
    await unshelve(repo, id, git);
    expect(there(repo)).toBe('é1\nÀ\né3\n');
  });

  it('keeps them as a commit’s changes are undone, and in a patch', async () => {
    const { repo, first } = repository();
    const second = save(repo, 'é1\nÀ\né3\n');
    const range = { from: first, to: second };
    await applyChanges(repo, range, ['a.txt'], true, git);
    expect(there(repo)).toBe('é1\né2\né3\n');
    const patch = await createPatch(repo, range, [], { base: repo, reverse: false }, git);
    expect(Buffer.from(patch).toString('latin1')).toContain('-é2\n+À\n');
  });

  it('is merged, and written, in its encoding', async () => {
    const { repo } = repository();
    run(repo, 'checkout', '-q', '-b', 'side');
    save(repo, 'é1\nÀ\né3\n');
    run(repo, 'checkout', '-q', 'main');
    save(repo, 'é1\nÈ\né3\n');
    expect(() => run(repo, 'merge', 'side')).toThrow();
    expect(await mergeRevisions(repo, 'a.txt', git)).toEqual({
      binary: false,
      base: 'é1\né2\né3\n',
      yours: 'é1\nÈ\né3\n',
      theirs: 'é1\nÀ\né3\n',
    });
    await resolveWith(repo, 'a.txt', 'é1\nÈÀ\né3\n', git);
    expect(there(repo)).toBe('é1\nÈÀ\né3\n');
  });

  it('is blamed with its lines as they’re committed', async () => {
    const { repo, first } = repository();
    const file = join(repo, 'a.txt');
    expect(await readEncodedFile(file)).toEqual({
      text: 'é1\né2\né3\n',
      encoding: 'windows-1252',
    });
    const text = await textAsWritten(file, 'é1\nnew é\né3\n');
    const { lines } = await blame(repo, 'a.txt', { text }, git);
    expect(lines.map((hash) => hash === first)).toEqual([true, false, true]);
    // In UTF-8 where the file's encoding hasn't the text, or there's no file.
    expect(await textAsWritten(file, '→')).toBe('→');
    expect(await textAsWritten(join(repo, 'none'), 'é')).toBe('é');
    expect(await readTextFile(file)).toBe('é1\né2\né3\n');
  });
});
