import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  chosenEncoding,
  encodingName,
  keepEncoding,
  moveEncodings,
  readKept,
} from '../src/chosen-encodings.js';
import { documentFor, reloadAll, setupSaving } from '../src/documents.js';
import { changeEncoding, setupEncodings } from '../src/encodings.js';
import { useProjects } from '../src/environments.js';
import { FakeHost, project } from './fakes.js';

/** The host's disk: bytes. It reads and writes them as the host does (`host/src/encoding.ts`). */
const disk = new Map<string, Uint8Array>();
const decode = (bytes: Uint8Array, encoding: string) => {
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
    return { text, encoding };
  } catch {
    return undefined;
  }
};
const read = (path: string, chosen?: string) => {
  const bytes = disk.get(path) as Uint8Array;
  const utf8 = decode(bytes, 'utf-8');
  if (utf8 && (chosen === undefined || utf8.text.length !== bytes.length)) return utf8;
  return (
    (chosen === undefined ? undefined : decode(bytes, chosen)) ?? decode(bytes, 'windows-1252')
  );
};
const encode = (text: string, encoding: string) => {
  if (encoding.startsWith('utf-')) return new TextEncoder().encode(text);
  return Uint8Array.from(text, (character) => {
    const byte = Array.from({ length: 256 }, (_, at) => at).find(
      (at) => decode(Uint8Array.of(at), encoding)?.text === character,
    );
    if (byte === undefined) throw new Error(`“${character}” isn't in ${encoding}`);
    return byte;
  });
};
const host = new FakeHost({
  'fs.read': ({ path, chosen }: { path: string; chosen?: string }) => read(path, chosen),
  'fs.write': ({ path, text, encoding }: { path: string; text: string; encoding: string }) => {
    disk.set(path, encode(text, encoding));
    return null;
  },
  'fs.exists': () => true,
});

beforeAll(() => {
  useProjects([project('/r', host)]);
  setupSaving(
    () => undefined,
    () => Promise.resolve(),
    () => undefined,
    () => undefined,
    () => '\n',
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

let files = 0;
const latin = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));
/** A file of these bytes, open. */
async function open(bytes: Uint8Array): Promise<{ path: string; doc: EditorDocument }> {
  const path = `/r/${String(++files)}.txt`;
  disk.set(path, bytes);
  return { path, doc: (await documentFor(path)) as EditorDocument };
}
const encodingOf = (doc: EditorDocument) => doc.format.peek().encoding;
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.cerebro-dialog button')].find(
    (b) => b.textContent === label,
  ) as HTMLButtonElement;
/** Answers the dialog asking what to do. */
async function answer(label: string): Promise<string> {
  await expect.poll(() => button(label)).toBeDefined();
  const said = document.querySelector('.cerebro-dialog')?.textContent ?? '';
  await userEvent.click(button(label));
  return said;
}

describe('a file’s encoding', () => {
  it('is kept as it’s edited and saved', async () => {
    const { path, doc } = await open(latin('café'));
    expect([doc.content(), encodingOf(doc)]).toEqual(['café', 'windows-1252']);
    doc.replace('cafés');
    await changeEncoding(path, doc, 'utf-8');
    expect(disk.get(path)).toEqual(new TextEncoder().encode('cafés'));
    expect(chosenEncoding(path)).toBeUndefined();
  });

  it('is asked about between two that could both be it: read again, or converted', async () => {
    const hebrew = Uint8Array.of(0xf9, 0xec, 0xe5, 0xed);
    const { path, doc } = await open(hebrew);
    expect(doc.content()).toBe('ùìåí');
    const reloading = changeEncoding(path, doc, 'windows-1255');
    expect(await answer('Reload')).toContain('Reload or Convert to windows-1255');
    await reloading;
    expect([doc.content(), encodingOf(doc)]).toEqual(['שלום', 'windows-1255']);
    // The same bytes, and still read so.
    expect(disk.get(path)).toEqual(hebrew);
    await reloadAll();
    expect(doc.content()).toBe('שלום');
    const converting = changeEncoding(path, doc, 'iso-8859-8');
    await answer('Convert');
    await converting;
    expect([doc.content(), encodingOf(doc)]).toEqual(['שלום', 'iso-8859-8']);
    const cancelled = changeEncoding(path, doc, 'windows-1255');
    await answer('Cancel');
    await cancelled;
    expect(encodingOf(doc)).toBe('iso-8859-8');
  });

  it('is only what’s added from now on in, for ASCII alone', async () => {
    const { path, doc } = await open(latin('abc'));
    expect(encodingOf(doc)).toBe('utf-8');
    await changeEncoding(path, doc, 'windows-1252');
    expect(encodingOf(doc)).toBe('windows-1252');
    expect(doc.modified.peek()).toBe(false);
  });

  it('is converted to from Unicode, but not without all its characters', async () => {
    const { path, doc } = await open(new TextEncoder().encode('é'));
    await changeEncoding(path, doc, 'windows-1252');
    expect(disk.get(path)).toEqual(latin('é'));
    await reloadAll();
    expect([doc.content(), encodingOf(doc)]).toEqual(['é', 'windows-1252']);
    await changeEncoding(path, doc, 'utf-16le');
    expect(doc.format.peek()).toMatchObject({ encoding: 'utf-16le', bom: true });
    const other = await open(new TextEncoder().encode('→'));
    await expect(changeEncoding(other.path, other.doc, 'windows-1252')).rejects.toThrow(/isn't in/);
    expect(encodingOf(other.doc)).toBe('utf-8');
    expect(other.doc.modified.peek()).toBe(false);
  });

  it('isn’t one the file isn’t text in', async () => {
    const { path, doc } = await open(Uint8Array.of(0xd9, 0xe9));
    const reloading = changeEncoding(path, doc, 'windows-1255');
    const refused = expect(reloading).rejects.toThrow(/isn’t text in windows-1255/);
    await answer('Reload');
    await refused;
    expect(encodingOf(doc)).toBe('windows-1252');
  });

  it('is chosen from the status bar’s menu, its own disabled', async () => {
    const commands = new CommandRegistry();
    const reported: unknown[] = [];
    setupEncodings({ commands, menus: new MenuRegistry() }, (error) => reported.push(error));
    const { path, doc } = await open(new TextEncoder().encode('→'));
    expect(commands.isEnabled('file.encoding.utf-8', path)).toBe(false);
    expect(commands.isEnabled('file.encoding.koi8-r', path)).toBe(true);
    expect(commands.isEnabled('file.encoding.koi8-r')).toBe(false);
    commands.execute('file.encoding.koi8-r', path);
    await expect.poll(() => reported.length).toBe(1);
    expect(encodingOf(doc)).toBe('utf-8');
    expect(encodingName('koi8-r')).toBe('KOI8-R');
    expect(encodingName('other')).toBe('other');
  });
});

describe('the encodings chosen', () => {
  const kept = () => JSON.parse(localStorage.getItem('cerebro.encodings') as string) as object;

  it('are kept between runs, and follow a file moved', () => {
    keepEncoding('/r/old/a.txt', 'windows-1255');
    moveEncodings((path) => (path === '/r/old/a.txt' ? '/r/new/a.txt' : undefined));
    expect(chosenEncoding('/r/old/a.txt')).toBeUndefined();
    expect(kept()).toMatchObject({ '/r/new/a.txt': 'windows-1255' });
    localStorage.setItem('cerebro.encodings', '{"/a":"windows-1255","/b":"nonsense","/c":1}');
    expect(readKept()).toEqual([['/a', 'windows-1255']]);
    localStorage.setItem('cerebro.encodings', '{unreadable');
    expect(readKept()).toEqual([]);
  });

  it('apply though they can’t be kept', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    keepEncoding('/r/full.txt', 'koi8-r');
    expect(chosenEncoding('/r/full.txt')).toBe('koi8-r');
    keepEncoding('/r/full.txt', 'utf-8');
    expect(chosenEncoding('/r/full.txt')).toBeUndefined();
  });
});
