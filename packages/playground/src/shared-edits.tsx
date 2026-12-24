// A change made in several files at once (Rename, Replace All) undone as one, as IntelliJ's global
// commands are: Undo in any of them, where it's the next to undo, asks whether to take it back in
// them all, and Redo to make it again. The editor's own history takes it back where it has it; the
// other files' documents are put back as an edit, and all are saved. A file changed since keeps its
// changes, and the shared change with them.

import { openDialog } from '@cerebro-ide/ui-dialog';
import type { EditorDocument } from '@cerebro-ide/ui-editor';
import { documentRead, saveFiles, type Text } from './documents.js';
import { notificationsOf } from './notifications.js';

const notifications = notificationsOf('files');

interface SharedEdit {
  /** As the editor's Undo names it. */
  name: string;
  /** Each file's text before it and after it. */
  files: ReadonlyMap<string, { before: Text; after: Text }>;
  undone: boolean;
}

/** How many are kept: each keeps its files' texts. */
const KEPT = 20;

/** The latest first. */
const edits: SharedEdit[] = [];

/** The files' texts as they are now, beside those `before`. */
const sidesOf = (before: ReadonlyMap<string, Text>): SharedEdit['files'] =>
  new Map(
    [...before].map(([path, text]) => [
      path,
      { before: text, after: (documentRead(path) as EditorDocument).text.peek() },
    ]),
  );

/**
 * Saves a change named `name`, just made in files whose texts were `before`, `label` in the Local
 * History: with more than one, it's undone in them all, from before they're saved, as Undo may be
 * asked for meanwhile.
 */
export async function saveShared(
  name: string,
  before: ReadonlyMap<string, Text>,
  label = name,
): Promise<void> {
  const edit: SharedEdit = { name, files: sidesOf(before), undone: false };
  if (before.size > 1) {
    edits.unshift(edit);
    edits.splice(KEPT);
  }
  await saveFiles([...before.keys()], label);
  // As saving left them: it may format them.
  if (!edit.undone) edit.files = sidesOf(before);
}

/** What Undo or Redo of a shared change does from a file's editor. */
export interface SharedStep {
  name: string;
  /** Asks, then does it: in this file by `here`, in the others too if chosen. */
  run: (here: () => void) => Promise<void>;
}

/**
 * The shared change that `action` takes back, or makes again, in a file whose editor would
 * `next` (its name; undefined with nothing to do, as in a file first opened since): the file is as
 * that change left it, and another of its files is too. Reads the files' texts reactively.
 */
export function sharedStep(
  path: string,
  action: 'undo' | 'redo',
  next: string | undefined,
): SharedStep | undefined {
  const [from, to] =
    action === 'undo' ? (['after', 'before'] as const) : (['before', 'after'] as const);
  for (const edit of edits) {
    if (edit.undone !== (action === 'redo') || (next !== undefined && next !== edit.name)) continue;
    /** Whether a file is as the change left it. */
    const asLeft = (file: string) => {
      const texts = edit.files.get(file);
      return texts !== undefined && documentRead(file)?.text.get().eq(texts[from]) === true;
    };
    if (!asLeft(path)) continue;
    const others = [...edit.files.keys()].filter((file) => file !== path);
    const ready = others.filter(asLeft);
    if (ready.length === 0) continue;
    /** Puts a file's text as it was on the change's other side. */
    const put = (file: string, name: string) => {
      const texts = edit.files.get(file) as { before: Text; after: Text };
      (documentRead(file) as EditorDocument).replace(texts[to].toString(), name);
    };
    const title = `${action === 'undo' ? 'Undo' : 'Redo'} ${edit.name}`;
    return {
      name: edit.name,
      run: async (here) => {
        const count = ready.length + 1;
        const kept = others.length - ready.length;
        const chosen = await openDialog<'all' | 'here'>({
          title,
          content: () => (
            <p>
              {title} in {String(count)} files?
              {kept === 0
                ? ''
                : ` ${kept === 1 ? '1 other has' : `${String(kept)} others have`} changed since, and ${kept === 1 ? 'stays as it is' : 'stay as they are'}.`}
            </p>
          ),
          ok: { label: 'All Files', accept: () => 'all' },
          choices: [{ label: 'This File Only', accept: () => 'here' }],
        }).result;
        if (chosen === undefined) return;
        // The editor's own history has it, unless the file was first opened since.
        if (next === undefined) put(path, title);
        else here();
        if (chosen === 'here') return;
        // Edited while asked (by an agent, say): left as they are.
        const still = ready.filter(asLeft);
        for (const file of still) put(file, title);
        edit.undone = action === 'undo';
        try {
          await saveFiles([path, ...still], title);
        } catch (error) {
          notifications.notify({
            title: `Cannot ${title}`,
            content: (error as Error).message,
            type: 'error',
          });
        }
      },
    };
  }
  return undefined;
}
