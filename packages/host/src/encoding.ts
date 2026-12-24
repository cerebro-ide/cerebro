// How a file's bytes are text, and back. What a file is in shows in its bytes where it's Unicode: a
// byte order mark (UTF-8, UTF-16), or bytes that are valid UTF-8. Anything else is in an encoding of
// one byte a character, which nothing in it names: the one chosen for the file, or windows-1252, in
// which every byte is a character of its own. So no file is read with characters lost, and one saved
// has the bytes it had but for what was changed. (Read as UTF-8, each byte that isn't becomes U+FFFD,
// and saving writes that over it.)

/** One byte a character, by the names of the web's Encoding Standard, which `TextDecoder` takes. */
const SINGLE_BYTE: ReadonlySet<string> = new Set([
  'windows-1250',
  'windows-1251',
  'windows-1252',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'windows-874',
  'iso-8859-2',
  'iso-8859-5',
  'iso-8859-7',
  'iso-8859-8',
  'iso-8859-15',
  'koi8-r',
  'koi8-u',
  'ibm866',
  'macintosh',
]);

/** Whether a file can be written in `encoding`. */
export const isEncoding = (encoding: string): boolean =>
  ['utf-8', 'utf-16le', 'utf-16be'].includes(encoding) || SINGLE_BYTE.has(encoding);

/** What a file that isn't Unicode is read as, with none chosen: it has a character for every byte. */
const FALLBACK = 'windows-1252';

/** A file's text, its byte order mark kept, and the encoding it was read in. */
export interface Decoded {
  text: string;
  encoding: string;
}

/** `bytes` in `encoding`; undefined when they aren't text in it. */
function decodeAs(bytes: Uint8Array, encoding: string): Decoded | undefined {
  try {
    const decoder = new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
    return { text: decoder.decode(bytes), encoding };
  } catch {
    return undefined;
  }
}

/** UTF-16's text, when its byte order mark says it's that: not UTF-32's, which starts the same. */
function decodeUtf16(bytes: Uint8Array): Decoded | undefined {
  const [first, second, third, fourth] = bytes;
  if (first === 0xfe && second === 0xff) return decodeAs(bytes, 'utf-16be');
  if (first !== 0xff || second !== 0xfe || (third === 0 && fourth === 0)) return undefined;
  return decodeAs(bytes, 'utf-16le');
}

/** Whether bytes aren't text: a NUL in the first 8000, as git tells, and not UTF-16's. */
export const isBinary = (bytes: Uint8Array): boolean =>
  bytes.subarray(0, 8000).includes(0) && decodeUtf16(bytes) === undefined;

/**
 * A file's text from its bytes: Unicode where they're that, else in `chosen`, or in windows-1252
 * without one or where they aren't text in it. All ASCII, they're the same in each: in `chosen`, so
 * what's added is written in it.
 */
export function decodeFile(bytes: Uint8Array, chosen?: string): Decoded {
  const utf16 = decodeUtf16(bytes);
  if (utf16) return utf16;
  const utf8 = decodeAs(bytes, 'utf-8');
  const ascii = utf8?.text.length === bytes.length;
  if (utf8 && !(ascii && chosen !== undefined)) return utf8;
  return (
    (chosen === undefined || !SINGLE_BYTE.has(chosen) ? undefined : decodeAs(bytes, chosen)) ??
    utf8 ??
    (decodeAs(bytes, FALLBACK) as Decoded)
  );
}

/** A character that an encoding hasn't: the text isn't written in it. */
export class UnencodableText extends Error {
  constructor(character: string, encoding: string) {
    super(
      `“${character}” isn't in ${encoding}, the file's encoding: choose UTF-8 from the status bar to write it`,
    );
    this.name = 'UnencodableText';
  }
}

/** Each single-byte encoding's bytes, by character, made the first time one is written. */
const byteOf = new Map<string, ReadonlyMap<string, number>>();

function bytesIn(encoding: string): ReadonlyMap<string, number> {
  let known = byteOf.get(encoding);
  if (!known) {
    const made = new Map<string, number>();
    for (let byte = 0; byte < 256; byte++) {
      // Some have bytes that are nothing.
      const character = decodeAs(Uint8Array.of(byte), encoding)?.text;
      if (character !== undefined) made.set(character, byte);
    }
    known = made;
    byteOf.set(encoding, known);
  }
  return known;
}

/** A file's bytes from its text, in `encoding`; an UnencodableText when it hasn't a character. */
export function encodeFile(text: string, encoding: string): Uint8Array {
  if (encoding === 'utf-8') return Buffer.from(text);
  if (encoding === 'utf-16le') return Buffer.from(text, 'utf16le');
  if (encoding === 'utf-16be') return Buffer.from(text, 'utf16le').swap16();
  const known = bytesIn(encoding);
  const bytes = new Uint8Array(text.length);
  let at = 0;
  for (const character of text) {
    const byte = known.get(character);
    if (byte === undefined) throw new UnencodableText(character, encoding);
    bytes[at++] = byte;
  }
  return bytes;
}

/**
 * What a merge of a file's versions is written in: UTF-8 when either side is in it, beyond ASCII;
 * else what a version of it is in that isn't UTF-8 (ASCII alone is read as that).
 */
export function mergedEncoding(sides: readonly Decoded[], base?: Decoded): string {
  const beyondAscii = ({ text }: Decoded) => /[^\0-\x7f]/.test(text);
  if (sides.some((side) => side.encoding === 'utf-8' && beyondAscii(side))) return 'utf-8';
  const versions = base ? [...sides, base] : sides;
  return versions.find(({ encoding }) => encoding !== 'utf-8')?.encoding ?? 'utf-8';
}

/** A side's bytes in base64, as the page is given them (JSON carries no bytes); null for none. */
export const base64 = (side: Uint8Array | undefined): string | null =>
  side === undefined ? null : Buffer.from(side).toString('base64');
