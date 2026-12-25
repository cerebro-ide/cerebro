// Edit → Undo, Redo, Cut, Copy and Paste, as IntelliJ's: they act on what had the focus before the
// menu opened (a menu takes it while open), and their keys are the keymap's. Undo and Redo in a code
// editor are its own history's; elsewhere, and Cut, Copy and Paste everywhere, they're the system's,
// through the app (a page can't paste on its own), or the browser's in a plain browser. In a code
// editor, Undo and Redo say what they'd do ("Undo Typing"), and are enabled only when there's
// something to do, as IntelliJ's (UndoManagerImpl); elsewhere they need somewhere to type, as Cut and
// Paste do. Copy needs that or a selection; in a terminal, it copies the terminal's selection. A
// terminal takes typing and pastes, but its text is the shell's: nothing is cut from it or undone.
// Duplicate Line or Selection is the code editor's alone, in one that can be changed.

import type { CommandRegistry } from '@cerebro-ide/commands';
import { focusedElement } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import {
  editorDuplicate,
  editorOrderLines,
  editorHistory,
  fileIn,
  historyNamesIn,
  inChangeableEditor,
} from '@cerebro-ide/ui-editor';
import { sharedStep, type SharedStep } from './shared-edits.js';

export type EditAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste';

/**
 * The element that last had the focus outside a menu, inside shadow roots (an editor's): a signal,
 * so the menus' enabled items follow it.
 */
const lastFocused = signal<Element | undefined>(undefined);

/** Whether an element is a menu's, its bar's, or the page itself: never what's edited. */
function inMenu(element: Element): boolean {
  return (
    element === document.body || element.closest('.cerebro-menu-layer, .cerebro-menubar') !== null
  );
}

/**
 * Follows the focus. A move inside a shadow root, as from an editor to its find bar, reaches the
 * window as no focus event (the DOM stops one whose target and related target are the same host),
 * so it's also read before each key and press, which come before a menu opens.
 */
function follow(): void {
  const active = focusedElement();
  if (!inMenu(active)) lastFocused.set(active);
}

/**
 * Text selected on the page itself, a conversation or a commit's details, takes the focus from where
 * it was and gives it to nothing: Copy is of that text then, not of the field or editor before it.
 */
function followSelection(): void {
  if (document.activeElement === document.body && selection() !== '') lastFocused.set(undefined);
}

/** The text selected, inside shadow roots too. */
function selection(): string {
  return document.getSelection()?.toString() ?? '';
}

/** What last had the focus outside a menu, while it's still on the page (a closed editor isn't). */
function last(): Element | undefined {
  const focused = lastFocused.get();
  return focused?.isConnected ? focused : undefined;
}

/** What a command acts on: what has the focus, or had it before a menu took it. */
export function target(): Element | undefined {
  const active = focusedElement();
  return inMenu(active) ? last() : active;
}

/**
 * Where text is typed: a text field, or an editable code editor; not a read-only one, whose content
 * is `contenteditable` all the same (CodeMirror's `readOnly` keeps its caret).
 */
function editable(element: Element | undefined): boolean {
  if (!element) return false;
  if (element.closest('.cm-content')) return inChangeableEditor(element);
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  if (element instanceof HTMLInputElement) {
    const text = ['text', 'search', 'url', 'email', 'tel', 'password', 'number'];
    return text.includes(element.type) && !element.readOnly && !element.disabled;
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

/** Whether it's a terminal's, which takes what's typed: not a field over it, its find bar's. */
const inTerminal = (element: Element) => element.matches('.cerebro-terminal__input');

/**
 * Whether an element is a text field (an input to type in, or a text area), not a terminal's: its
 * editing keys are the Edit commands', wherever it is.
 */
export function isTextField(element: EventTarget | undefined): boolean {
  return (
    (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
    editable(element) &&
    !inTerminal(element)
  );
}

/** Where text is typed and can be changed: not a terminal, which only takes what's typed. */
function changeable(element: Element | undefined): boolean {
  return editable(element) && !(element && inTerminal(element));
}

/** Whether there's text to copy: somewhere to type, a read-only editor, or a selection. */
function copyable(): boolean {
  const focused = last();
  if (editable(focused) || focused?.closest('.cm-content')) return true;
  return selection() !== '';
}

/**
 * What Undo or Redo would do in the editor that last had the focus, by name, and the change shared
 * with other files it would (`shared-edits.tsx`); undefined outside one.
 */
function history(
  action: 'undo' | 'redo',
): { name: string | undefined; shared: SharedStep | undefined } | undefined {
  const focused = last();
  const names = focused && historyNamesIn(focused);
  if (!names) return undefined;
  // A diff's editor shares none: it edits its file through the document.
  const file = fileIn(focused);
  const shared = file === undefined ? undefined : sharedStep(file, action, names[action]);
  return { name: names[action] ?? shared?.name, shared };
}

/**
 * Cut, Copy and Paste of what isn't text, where it has the focus, as IntelliJ's CutProvider,
 * CopyProvider and PasteProvider: the Project view's files.
 */
export interface ClipboardProvider {
  /** Whether it has the focus (or had it before a menu took it), and so takes them. */
  focused: () => boolean;
  enabled: (action: 'cut' | 'copy' | 'paste') => boolean;
  run: (action: 'cut' | 'copy' | 'paste') => void;
}

let provider: ClipboardProvider | undefined;

/** The editor's context menu's context (IntelliJ's `EditorPopupMenu`): opened in a selection? */
export interface EditorPopup {
  readonly editorPopup: true;
  readonly inSelection: boolean;
}

export const isEditorPopup = (context: unknown): context is EditorPopup =>
  typeof context === 'object' && context !== null && 'editorPopup' in context;

/** Whether there's somewhere to paste text: where the focus is, or was before a menu took it. */
export function canPaste(): boolean {
  return editable(last());
}

/** Has Cut, Copy and Paste act through `given` while it has the focus. */
export function provideClipboard(given: ClipboardProvider): void {
  provider = given;
}

/** Runs an edit action on what last had the focus. */
function run(action: EditAction): void {
  const focused = target();
  if (focused instanceof HTMLElement) focused.focus();
  if ((action === 'undo' || action === 'redo') && focused && editorHistory(focused, action)) return;
  const app = window.cerebro?.menu;
  if (app) app.edit(action);
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- a browser's only way to run them
  else document.execCommand(action);
}

/** Registers the Edit commands, and follows the focus for them. */
export function setupEdit(commands: CommandRegistry): void {
  for (const type of ['focusin', 'keydown', 'pointerdown']) {
    window.addEventListener(type, follow, true);
  }
  document.addEventListener('selectionchange', followSelection);
  const entries: ['cut' | 'copy' | 'paste', string, () => boolean][] = [
    ['cut', 'Cu&t', () => changeable(last())],
    ['copy', '&Copy', copyable],
    ['paste', '&Paste', canPaste],
  ];
  for (const [action, label, enabled] of entries) {
    commands.register({
      id: `edit.${action}`,
      label,
      enabled: () => (provider?.focused() ? provider.enabled(action) : enabled()),
      // In the editor's context menu, as IntelliJ's `EditorCopyPastProvider` (read from its
      // source): Cut and Copy only when it's opened in the selection, Cut and Paste not in a
      // read-only editor.
      visible: (context) =>
        !isEditorPopup(context) ||
        ((action === 'copy' || enabled()) && (action === 'paste' || context.inSelection)),
      run: () => {
        if (provider?.focused()) provider.run(action);
        else run(action);
      },
    });
  }
  // IntelliJ's `EditorDuplicate`, which its menu shows with no mnemonic, and `EditorDuplicateLines`,
  // in no menu and bound to no key; Sort Lines and Reverse Lines, bound to none either.
  for (const [id, label, change] of [
    ['edit.duplicate', 'Duplicate Line or Selection', (at) => editorDuplicate(at)],
    ['edit.duplicateLines', 'Duplicate Entire Lines', (at) => editorDuplicate(at, true)],
    ['edit.sortLines', 'Sort Lines', (at) => editorOrderLines(at, 'sort')],
    ['edit.reverseLines', 'Reverse Lines', (at) => editorOrderLines(at, 'reverse')],
  ] as readonly (readonly [string, string, (at: HTMLElement) => unknown])[]) {
    commands.register({
      id,
      label,
      enabled: () => {
        const focused = last();
        return focused !== undefined && inChangeableEditor(focused);
      },
      run: () => {
        const focused = target();
        if (focused instanceof HTMLElement) {
          focused.focus();
          change(focused);
        }
      },
    });
  }
  for (const [action, label] of [
    ['undo', '&Undo'],
    ['redo', '&Redo'],
  ] as const) {
    commands.register({
      id: `edit.${action}`,
      label,
      // IntelliJ's "_Undo {0}", its name cut to 30 characters; a change without one, only "Undo".
      text: () => {
        const name = history(action)?.name?.slice(0, 30);
        return name ? `${label} ${name}` : label;
      },
      enabled: () => {
        const editor = history(action);
        return editor ? editor.name !== undefined : changeable(last());
      },
      run: async () => {
        const shared = history(action)?.shared;
        if (!shared) run(action);
        else {
          await shared.run(() => {
            run(action);
          });
        }
      },
    });
  }
}
