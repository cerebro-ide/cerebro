// What a built file's places come from, through its source map (`app.js.map`), as Node reads one: for a
// stack trace of built code.

import { readFile } from 'node:fs/promises';
import { SourceMap, type SourceMapPayload, type SourceMapping } from 'node:module';
import { posix as paths } from 'node:path';
import { filesByRipgrep } from './folder-files.js';

/** A place in a file, zero-based. */
interface Position {
  line: number;
  column: number;
}

/** A folder's source maps, relative to it: those git ignores too, as what's built is, but packages'. */
export const sourceMaps = (folder: string, rg?: string): Promise<string[]> =>
  filesByRipgrep(folder, rg, true, ['*.map', '!node_modules']);

/**
 * Where each of these places in the file a map is of comes from: the source as the map names it, by
 * its path when it's beside the map, or by its address (`webpack://app/./src/a.ts`). Null for one
 * that comes from none; for all when it isn't a map.
 */
export async function mappedPlaces(
  map: string,
  places: readonly Position[],
): Promise<(({ source: string } & Position) | null)[]> {
  const text = await readFile(map, 'utf8');
  let read: SourceMap;
  try {
    read = new SourceMap(JSON.parse(text) as SourceMapPayload);
  } catch {
    return places.map(() => null);
  }
  // Node leaves it out of what it finds (measured).
  const { sourceRoot } = read.payload as Partial<SourceMapPayload>;
  const root = sourceRoot ? `${sourceRoot.replace(/\/$/, '')}/` : '';
  return places.map(({ line, column }) => {
    const found = read.findEntry(line, column) as Partial<SourceMapping>;
    const { originalSource: named, originalLine = 0, originalColumn = 0 } = found;
    // The nearest before it, which may be another line's; and code the build added has no source.
    if (!named || found.generatedLine !== line) return null;
    const source = /^([a-z][\w+-]*:\/\/|\/)/i.test(root + named)
      ? root + named
      : paths.join(paths.dirname(map.replaceAll('\\', '/')), root + named);
    return { source, line: originalLine, column: originalColumn };
  });
}
