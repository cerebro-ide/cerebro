// Edit → Paste → Paste from History…, as IntelliJ's (`PasteMultiple`: `PasteFromHistoryAction`,
// `ContentChooser`, `CopyPasteManagerWithHistory`, read from their source). The IDE keeps what's
// copied in it, newest first: what Copy and Cut take from a text field, an editor or a terminal,
// and what its commands copy (Copy Revision Number, say). A text copied again moves to the top
// rather than showing twice, and the list keeps IntelliJ's 100 (`clipboard.history.max.items`). It
// lives as long as the window, as IntelliJ's lives as long as the IDE. Opening the chooser puts
// what the system's clipboard holds on top, when it's something else: a copy from another app.
//
// The chooser, "Choose Content to Paste": the texts over a preview of the selected ones. Enter, a
// double click or Paste pastes them, several joined by line breaks; a digit, 1 to 9 and 0 for the
// tenth, pastes that one. Delete and the toolbar's Remove take the selected ones out of the
// history; the system's clipboard then holds the next one if the first is gone. What's pasted is
// put on the clipboard first (one moves to the top, several are a new entry), and Paste pastes it
// where the focus was.
//
// Paste as Plain Text, beside it, as IntelliJ's: in an editor, the text as it is, not formatted by
// what follows a paste (Prettier's on Paste); elsewhere, as Paste.

import { type CommandRegistry, formatSequence, type Platform } from '@cerebro-ide/commands';
import { signal } from '@cerebro-ide/reactive';
import { openDialog } from '@cerebro-ide/ui-dialog';
import { editorPastePlain } from '@cerebro-ide/ui-editor';
import { tooltip } from '@cerebro-ide/ui-tooltip';
import { TreeModel, TreeView } from '@cerebro-ide/ui-tree';
import { canPaste, isEditorPopup, target } from './edit.js';
import { icon } from './icons.js';

/** IntelliJ's `clipboard.history.max.items`. */
const MAX = 100;

/** What was copied, newest first. */
const contents = signal<readonly string[]>([]);

/** What the history holds, newest first. */
export function clipboardHistory(): readonly string[] {
  return contents.get();
}

/** Keeps a text copied, on top: moved there if it's in the history already. */
export function remember(text: string): void {
  if (text === '') return;
  contents.set([text, ...contents.get().filter((t) => t !== text)].slice(0, MAX));
}

/** Copies a text to the system's clipboard, and keeps it in the history. */
export function copyText(text: string): Promise<void> {
  remember(text);
  return navigator.clipboard.writeText(text);
}

/** The selection a copy or cut takes by default: a text field's (never a password's), or the page's. */
function selectionAt(target: EventTarget | undefined): string {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    if (target.type === 'password') return '';
    return target.value.slice(target.selectionStart as number, target.selectionEnd as number);
  }
  return (document.getSelection() as Selection).toString();
}

/**
 * Keeps what a copy or cut takes: what a handler put on the clipboard (an editor's, a terminal's),
 * or else the selection, which the browser copies after.
 */
function copied(event: ClipboardEvent): void {
  const data = (event.clipboardData as DataTransfer).getData('text/plain');
  if (data !== '' || event.defaultPrevented) remember(data);
  else remember(selectionAt(event.composedPath()[0]));
}

/** The system's clipboard, or nothing where it can't be read. */
async function systemClipboard(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return '';
  }
}

/** A text as the list shows it: line breaks as IntelliJ's ⏎ (`ContentChooser.RETURN_SYMBOL`). */
const shortened = (text: string) => text.slice(0, 1000).replace(/\r\n|\r|\n/g, '⏎');

/** Takes texts out of the history; the clipboard holds the new first one if the first went. */
function removeContents(removed: readonly string[]): void {
  const [first] = contents.get() as [string];
  contents.set(contents.get().filter((t) => !removed.includes(t)));
  if (removed.includes(first)) {
    void navigator.clipboard.writeText(contents.get()[0] ?? '').catch(() => undefined);
  }
}

/** Shows the chooser; what to paste, or undefined if cancelled. */
function choose(platform: Platform): Promise<string | undefined> {
  const list = new TreeModel<string>({
    children: () => contents.get(),
    key: (text) => text,
    isLeaf: () => true,
  });
  list.select(contents.get()[0]);
  const selected = () => list.selectedNodes;
  // IntelliJ's `ContentChooser.getSelectedText`: the selected ones, in the list's order.
  const text = () => selected().join('\n');
  const remove = () => {
    const removing = selected();
    if (removing.length === 0) return;
    const at = Math.min(...removing.map((t) => contents.get().indexOf(t)));
    removeContents(removing);
    void list.load(undefined, true).then(() => {
      const next = contents.get()[Math.min(at, contents.get().length - 1)];
      if (next !== undefined) list.select(next);
    });
  };
  // `ToolbarDecorator`'s Remove key; Delete in the list, too.
  const removeKey = platform === 'mac' ? 'Meta+Backspace' : 'Alt+Delete';
  const dialog = openDialog<string>({
    title: 'Choose Content to Paste',
    width: 500,
    ok: { label: 'Paste', enabled: () => selected().length > 0, accept: text },
    content: (handle) => (
      <div class="playground-paste">
        <div class="playground-paste__toolbar" role="toolbar" aria-label="Clipboard history">
          <button
            type="button"
            class="cerebro-toolbar-button"
            aria-label="Remove"
            disabled={() => selected().length === 0}
            ref={tooltip({
              text: () => 'Remove',
              shortcut: () => formatSequence(removeKey, platform),
            })}
            on:mousedown={(event) => {
              // Keeps the list's keys working.
              event.preventDefault();
            }}
            on:click={remove}
          >
            {icon('remove')}
          </button>
        </div>
        <div
          class="playground-paste__list"
          ref={(box: HTMLElement) => {
            queueMicrotask(() => {
              box.querySelector<HTMLElement>('.cerebro-tree')?.focus();
            });
          }}
          on:dblclick={() => {
            handle.close(text());
          }}
          on:keydown={(event) => {
            const removing =
              (event.key === 'Delete' && !event.altKey) ||
              (platform === 'mac'
                ? event.metaKey && event.key === 'Backspace'
                : event.altKey && event.key === 'Delete');
            const digit = /^[0-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey;
            if (removing) {
              event.preventDefault();
              remove();
            } else if (digit && !event.altKey) {
              // IntelliJ's numbering: 1 to 9, and 0 for the tenth.
              const chosen = contents.get()[event.key === '0' ? 9 : Number(event.key) - 1];
              if (chosen === undefined) return;
              event.preventDefault();
              handle.close(chosen);
            }
          }}
        >
          <TreeView
            model={list}
            label="Clipboard history"
            row={(item) => {
              // IntelliJ's numbers, padded to the widest, before each.
              const width = String(contents.get().length).length;
              const number = String(contents.get().indexOf(item) + 1).padEnd(width + 2, ' ');
              return [
                <span class="playground-paste__number">{number}</span>,
                <span class="playground-paste__text">{shortened(item)}</span>,
              ];
            }}
          />
        </div>
        <pre class="playground-paste__preview cerebro-selectable" aria-label="Preview">
          {text}
        </pre>
      </div>
    ),
  });
  return dialog.result;
}

/** Registers Paste from History, and keeps what's copied for it. */
export function setupPasteHistory(commands: CommandRegistry, platform: Platform): void {
  for (const type of ['copy', 'cut'] as const) window.addEventListener(type, copied);
  // In a context menu, only where they can paste, as IntelliJ's.
  const visible = (context: unknown) => !isEditorPopup(context) || canPaste();
  commands.register({
    id: 'edit.pastePlain',
    label: 'Paste as P&lain Text',
    enabled: canPaste,
    visible,
    run: async () => {
      const text = await systemClipboard();
      const at = target();
      if (!(at && text !== '' && editorPastePlain(at, text))) commands.execute('edit.paste');
    },
  });
  commands.register({
    id: 'edit.pasteFromHistory',
    label: 'Past&e from History',
    dialog: true,
    enabled: canPaste,
    visible,
    run: async () => {
      const system = await systemClipboard();
      if (system !== '' && system !== contents.get()[0]) remember(system);
      if (contents.get().length === 0) return;
      const chosen = await choose(platform);
      if (chosen === undefined) return;
      await copyText(chosen);
      commands.execute('edit.paste');
    },
  });
}
