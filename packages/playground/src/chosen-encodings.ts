// The encodings files that aren't Unicode are in, as chosen for each from the status bar
// (`encodings.tsx`), or as each was last saved: kept between runs, since nothing in a file says it.

import { ObservableMap } from '@cerebro-ide/reactive';
import type { Moved } from './kept-lists.js';

/** The encodings, as IntelliJ names them, by the names the host takes. */
export const NAMES: Readonly<Record<string, string>> = {
  'utf-8': 'UTF-8',
  'utf-16le': 'UTF-16LE',
  'utf-16be': 'UTF-16BE',
  'windows-1250': 'windows-1250',
  'windows-1251': 'windows-1251',
  'windows-1252': 'windows-1252',
  'windows-1253': 'windows-1253',
  'windows-1254': 'windows-1254',
  'windows-1255': 'windows-1255',
  'windows-1256': 'windows-1256',
  'windows-1257': 'windows-1257',
  'windows-1258': 'windows-1258',
  'windows-874': 'windows-874',
  'iso-8859-2': 'ISO-8859-2',
  'iso-8859-5': 'ISO-8859-5',
  'iso-8859-7': 'ISO-8859-7',
  'iso-8859-8': 'ISO-8859-8',
  'iso-8859-15': 'ISO-8859-15',
  'koi8-r': 'KOI8-R',
  'koi8-u': 'KOI8-U',
  ibm866: 'IBM866',
  macintosh: 'x-MacRoman',
};

/** An encoding's name, as it's shown. */
export const encodingName = (encoding: string): string => NAMES[encoding] ?? encoding;

/** Whether a file's own bytes say it's in this encoding. */
export const isUnicode = (encoding: string) => encoding.startsWith('utf-');

const KEY = 'cerebro.encodings';

/** The encodings files that aren't Unicode are read in, by path. */
const chosen = new ObservableMap<string, string>(readKept());

/** The encodings an earlier run kept: none when they're unreadable. */
export function readKept(): [string, string][] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    return Object.entries(kept).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] in NAMES,
    );
  } catch {
    return [];
  }
}

function keep(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(chosen)));
  } catch {
    // Not kept: it still applies until the page is reloaded.
  }
}

/** The encoding chosen for a file, if one was: how it's read where it isn't Unicode. */
export const chosenEncoding = (path: string): string | undefined => chosen.get(path);

/** It, as a request to the host for the file's text, or a version of it, takes it. */
export function inChosen(path: string): { chosen?: string } {
  const encoding = chosenEncoding(path);
  return encoding === undefined ? {} : { chosen: encoding };
}

/** A file was written in `encoding`: read in it from now on. Unicode shows in the file itself. */
export function keepEncoding(path: string, encoding: string): void {
  if (chosen.get(path) === (isUnicode(encoding) ? undefined : encoding)) return;
  if (isUnicode(encoding)) chosen.delete(path);
  else chosen.set(path, encoding);
  keep();
}

/** Files moved: what was chosen for them goes with them. */
export function moveEncodings(moved: Moved): void {
  for (const [path, encoding] of [...chosen]) {
    const to = moved(path);
    if (to === undefined) continue;
    chosen.delete(path);
    chosen.set(to, encoding);
  }
  keep();
}
