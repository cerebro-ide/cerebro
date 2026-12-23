// A file's encoding, as IntelliJ's status bar shows and changes it (EncodingPanel). The host says
// what each file is in: Unicode where its bytes say so, else the encoding chosen for it here, or
// windows-1252. Another one chosen converts the file, saved in it at once; or, for a file that isn't
// Unicode, may be what it was in all along: it's asked whether to read it again in that, as
// IntelliJ's "Reload or Convert".

import type { MenuServices } from '@cerebro-ide/ui-menu';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { encodingName, isUnicode, keepEncoding, NAMES } from './chosen-encodings.js';
import { documentRead, reloadOpen, saveFiles } from './documents.js';

/** Reads a file again in `encoding`, its edits saved first. */
async function reloadIn(path: string, doc: EditorDocument, encoding: string): Promise<void> {
  await saveFiles([path]);
  keepEncoding(path, encoding);
  await reloadOpen(path);
  if (doc.format.peek().encoding === encoding) return;
  keepEncoding(path, doc.format.peek().encoding);
  throw new Error(`${path} isn’t text in ${encodingName(encoding)}`);
}

/** Saves a file in `encoding`; as it was when that hasn't all its characters. */
async function convertTo(path: string, doc: EditorDocument, encoding: string): Promise<void> {
  const before = doc.format.peek();
  // UTF-16 is told by its byte order mark.
  doc.format.set({ ...before, encoding, bom: encoding.startsWith('utf-16') });
  try {
    await saveFiles([path]);
  } catch (error) {
    doc.format.set(before);
    throw error;
  }
}

/** Another encoding for a file: it's converted, or read again in it. */
export async function changeEncoding(
  path: string,
  doc: EditorDocument,
  encoding: string,
): Promise<void> {
  const { encoding: from, bom } = doc.format.peek();
  if (isUnicode(encoding)) return convertTo(path, doc, encoding);
  const text = doc.content();
  // All ASCII, it's the same in each: what's added from now on is written in it.
  const same = !bom && new TextEncoder().encode(text).length === text.length;
  if (same) return reloadIn(path, doc, encoding);
  if (isUnicode(from)) return convertTo(path, doc, encoding);
  const name = path.split('/').at(-1) as string;
  const to = encodingName(encoding);
  const does = await openDialog<'reload' | 'convert'>({
    title: `${name}: Reload or Convert to ${to}`,
    content: () => (
      <p>
        Reload {name} from disk, reading it as {to}, or convert its text, and save it in {to}?
      </p>
    ),
    ok: { label: 'Reload', accept: () => 'reload' },
    choices: [{ label: 'Convert', accept: () => 'convert' }],
  }).result;
  if (does === 'reload') await reloadIn(path, doc, encoding);
  if (does === 'convert') await convertTo(path, doc, encoding);
}

/** The status bar's menu of encodings, for the file it's given; `report` says why one failed. */
export function setupEncodings(services: MenuServices, report: (error: unknown) => void): void {
  const { commands, menus } = services;
  const documentOf = (context: unknown) =>
    typeof context === 'string' ? documentRead(context) : undefined;
  for (const [encoding, label] of Object.entries(NAMES)) {
    const id = `file.encoding.${encoding}`;
    commands.register({
      id,
      label,
      enabled: (context) => {
        const doc = documentOf(context);
        return doc !== undefined && doc.format.get().encoding !== encoding;
      },
      run: (context) => {
        const doc = documentOf(context) as EditorDocument;
        changeEncoding(context as string, doc, encoding).catch(report);
      },
    });
    menus.contribute({
      menu: 'status/encoding',
      item: { command: id },
      group: isUnicode(encoding) ? 'b' : 'c',
    });
  }
}
