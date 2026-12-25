import { CommandRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { CodeEditor, EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupEdit, type EditAction } from '../src/edit.js';
import { clipboardHistory, copyText, remember, setupPasteHistory } from '../src/paste-history.js';

const commands = new CommandRegistry();
beforeAll(() => {
  setupEdit(commands);
  setupPasteHistory(commands, 'other');
});

/** The system's clipboard, as the page reads and writes it. */
let system = '';
const asked: EditAction[] = [];
const cleanups: (() => void)[] = [];
beforeEach(() => {
  system = '';
  vi.spyOn(navigator.clipboard, 'readText').mockImplementation(() => Promise.resolve(system));
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation((text) => {
    system = text;
    return Promise.resolve();
  });
  window.cerebro = {
    menu: { edit: (action: EditAction) => asked.push(action) },
  } as unknown as NonNullable<Window['cerebro']>;
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  while (dialog()) await userEvent.keyboard('{Escape}');
  // Emptied through its own Remove, so each test starts with none.
  while (clipboardHistory().length > 0) await removeAll();
  document.body.replaceChildren();
  delete window.cerebro;
  asked.length = 0;
  vi.restoreAllMocks();
  await userEvent.cleanup();
});

function field(): HTMLInputElement {
  const input = document.createElement('input');
  document.body.append(input);
  return input;
}

const dialog = () => document.querySelector('.cerebro-dialog');
const rows = () =>
  [...document.querySelectorAll('.playground-paste .cerebro-tree-row')].map((row) =>
    row.textContent.replace(/\u00a0/g, ' '),
  );
const preview = () => document.querySelector('.playground-paste__preview')?.textContent;

/** Opens the chooser from a field that has the focus. */
async function open(): Promise<HTMLInputElement> {
  const input = field();
  input.focus();
  commands.execute('edit.pasteFromHistory');
  await vi.waitUntil(() => document.querySelector('.playground-paste .cerebro-tree-row'));
  return input;
}

/** Empties the history from the chooser. */
async function removeAll(): Promise<void> {
  await open();
  await userEvent.keyboard('{Control>}a{/Control}');
  await userEvent.keyboard('{Delete}');
  await expect.poll(rows).toEqual([]);
  await userEvent.keyboard('{Escape}');
  await vi.waitUntil(() => !dialog());
}

describe('the clipboard history', () => {
  it('keeps what Copy and Cut take, newest first, a text copied again moved to the top', async () => {
    const input = field();
    input.value = 'one two three';
    input.setSelectionRange(0, 3);
    input.focus();
    await userEvent.keyboard('{Control>}c{/Control}');
    input.setSelectionRange(4, 7);
    await userEvent.keyboard('{Control>}x{/Control}');
    // A handler's own text: an editor's, a terminal's.
    const own = (event: ClipboardEvent) => {
      event.preventDefault();
      event.clipboardData?.setData('text/plain', 'from a handler');
    };
    input.addEventListener('copy', own);
    await userEvent.keyboard('{Control>}c{/Control}');
    input.removeEventListener('copy', own);
    await copyText('one');
    expect(clipboardHistory()).toEqual(['one', 'from a handler', 'two']);
    expect(system).toBe('one');
  });

  it('keeps a page selection copied, and what an editor copies', async () => {
    const box = document.createElement('p');
    box.textContent = 'some page text';
    box.className = 'cerebro-selectable';
    box.tabIndex = 0;
    document.body.append(box);
    box.focus();
    document.getSelection()?.selectAllChildren(box);
    await userEvent.keyboard('{Control>}c{/Control}');
    const container = document.createElement('div');
    document.body.append(container);
    const handle = render(
      () => <CodeEditor path="/a.ts" document={new EditorDocument('const a = 1;')} />,
      container,
    );
    cleanups.push(() => {
      handle.dispose();
    });
    const content = (
      (container.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot as ShadowRoot
    ).querySelector('.cm-content') as HTMLElement;
    await userEvent.click(content);
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.keyboard('{Control>}c{/Control}');
    expect(clipboardHistory().slice(0, 2)).toEqual(['const a = 1;', 'some page text']);
  });

  it('keeps no password', async () => {
    const input = field();
    input.type = 'password';
    input.value = 'secret';
    input.focus();
    input.select();
    input.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true }),
    );
    expect(clipboardHistory()).toEqual([]);
    await copyText('');
    expect(clipboardHistory()).toEqual([]);
  });

  it('keeps 100, IntelliJ’s, and nothing empty', () => {
    for (let i = 0; i < 105; i++) remember(`text ${String(i)}`);
    remember('');
    expect(clipboardHistory()).toHaveLength(100);
    expect(clipboardHistory()[0]).toBe('text 104');
    expect(clipboardHistory().at(-1)).toBe('text 5');
  });
});

describe('Paste from History', () => {
  it('is enabled where text can be pasted, and shown in the editor’s menu only there', () => {
    const input = field();
    input.focus();
    expect(commands.isEnabled('edit.pasteFromHistory')).toBe(true);
    const popup = (inSelection: boolean) => ({ editorPopup: true, inSelection });
    expect(commands.get('edit.pasteFromHistory')?.visible?.(popup(false))).toBe(true);
    input.readOnly = true;
    expect(commands.isEnabled('edit.pasteFromHistory')).toBe(false);
    expect(commands.get('edit.pasteFromHistory')?.visible?.(popup(false))).toBe(false);
    expect(commands.get('edit.pasteFromHistory')?.visible?.(undefined)).toBe(true);
  });

  it('has Paste as Plain Text beside it: the text as it is, at every caret; elsewhere, Paste', async () => {
    system = '  as is';
    const document_ = new EditorDocument('ab\n');
    // Nothing that follows a paste hears of it.
    const formatPasted = vi.fn(() => Promise.resolve(undefined));
    const handle = render(
      () => <CodeEditor path="/a.ts" document={document_} formatPasted={formatPasted} />,
      document.body,
    );
    cleanups.push(() => {
      handle.dispose();
    });
    const content = (
      (document.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot as ShadowRoot
    ).querySelector('.cm-content') as HTMLElement;
    content.focus();
    expect(commands.isEnabled('edit.pastePlain')).toBe(true);
    commands.execute('edit.pastePlain');
    await expect.poll(() => document_.text.get().toString()).toBe('  as isab\n');
    expect(asked).toEqual([]);
    expect(formatPasted).not.toHaveBeenCalled();
    field().focus();
    commands.execute('edit.pastePlain');
    await expect.poll(() => asked).toEqual(['paste']);
    // With nothing to paste, as Paste.
    system = '';
    content.focus();
    commands.execute('edit.pastePlain');
    await expect.poll(() => asked).toEqual(['paste', 'paste']);
  });

  it('does nothing with nothing copied', async () => {
    field().focus();
    commands.execute('edit.pasteFromHistory');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(dialog()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('ignores other keys and buttons in the list, and a removal with none selected', async () => {
    remember('only');
    await open();
    await userEvent.keyboard('{Alt>}1{/Alt}x');
    expect(dialog()).not.toBeNull();
    await userEvent.keyboard('{Delete}');
    await expect.poll(rows).toEqual([]);
    await userEvent.keyboard('{Delete}{Escape}');
    await vi.waitUntil(() => !dialog());
    expect(asked).toEqual([]);
  });

  it('lists the texts in IntelliJ’s words, numbered, line breaks as ⏎, the first selected and shown', async () => {
    for (let i = 10; i >= 1; i--) remember(i === 1 ? 'first\nline' : `text ${String(i)}`);
    await open();
    expect(dialog()?.querySelector('.cerebro-dialog__title')?.textContent).toBe(
      'Choose Content to Paste',
    );
    expect(rows().slice(0, 2)).toEqual(['1   first⏎line', '2   text 2']);
    expect(rows()[9]).toBe('10  text 10');
    expect(preview()).toBe('first\nline');
    expect(
      [...document.querySelectorAll('.cerebro-dialog button')].map((b) => b.textContent),
    ).toContain('Paste');
  });

  it('puts what the system’s clipboard holds on top: a copy from another app', async () => {
    remember('ours');
    system = 'theirs';
    await open();
    expect(rows()).toEqual(['1  theirs', '2  ours']);
  });

  it('pastes the selected one with Enter: on top of the history, then pasted where the focus was', async () => {
    remember('older');
    remember('newer');
    const input = await open();
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(preview).toBe('older');
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => asked).toEqual(['paste']);
    expect(system).toBe('older');
    expect(clipboardHistory()).toEqual(['older', 'newer']);
    expect(document.activeElement).toBe(input);
  });

  it('pastes several joined by line breaks, as a new entry, with Paste', async () => {
    remember('b');
    remember('a');
    await open();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await expect.poll(preview).toBe('a\nb');
    const paste = [...document.querySelectorAll<HTMLButtonElement>('.cerebro-dialog button')].find(
      (b) => b.textContent === 'Paste',
    ) as HTMLButtonElement;
    await userEvent.click(paste);
    await expect.poll(() => asked).toEqual(['paste']);
    expect(system).toBe('a\nb');
    expect(clipboardHistory()).toEqual(['a\nb', 'a', 'b']);
  });

  it('pastes one by its number, 0 for the tenth, or a double click', async () => {
    for (let i = 10; i >= 1; i--) remember(`text ${String(i)}`);
    await open();
    await userEvent.keyboard('0');
    await expect.poll(() => asked).toEqual(['paste']);
    expect(system).toBe('text 10');
    await removeAll();
    remember('only');
    await open();
    // A number past the list's end does nothing.
    await userEvent.keyboard('5');
    expect(dialog()).not.toBeNull();
    await userEvent.dblClick(
      document.querySelector('.playground-paste .cerebro-tree-row') as HTMLElement,
    );
    await expect.poll(() => asked).toEqual(['paste', 'paste']);
    expect(system).toBe('only');
  });

  it('removes the selected ones with Delete or Remove, the clipboard then holding the next', async () => {
    remember('c');
    remember('b');
    remember('a');
    system = 'a';
    await open();
    await userEvent.keyboard('{Delete}');
    await expect.poll(rows).toEqual(['1  b', '2  c']);
    expect(system).toBe('b');
    await expect.poll(preview).toBe('b');
    await userEvent.keyboard('{ArrowDown}');
    await expect.poll(preview).toBe('c');
    await userEvent.hover(document.querySelector('[aria-label="Remove"]') as HTMLElement);
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip')?.textContent)
      .toBe('RemoveAlt+Delete');
    await userEvent.click(document.querySelector('[aria-label="Remove"]') as HTMLElement);
    await expect.poll(rows).toEqual(['1  b']);
    // Not the first: the clipboard keeps it.
    expect(system).toBe('b');
    await userEvent.keyboard('{Alt>}{Delete}{/Alt}');
    await expect.poll(rows).toEqual([]);
    expect(system).toBe('');
    expect((document.querySelector('[aria-label="Remove"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    await userEvent.keyboard('{Escape}');
    await vi.waitUntil(() => !dialog());
    expect(asked).toEqual([]);
  });

  it('removes with ⌘⌫ on macOS, whose clipboard may refuse what’s next', async () => {
    const mac = new CommandRegistry();
    setupPasteHistory(mac, 'mac');
    remember('b');
    remember('a');
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    field().focus();
    mac.execute('edit.pasteFromHistory');
    await vi.waitUntil(() => document.querySelector('.playground-paste .cerebro-tree-row'));
    await userEvent.keyboard('{Alt>}{Delete}{/Alt}');
    expect(rows()).toHaveLength(2);
    await userEvent.keyboard('{Meta>}{Backspace}{/Meta}');
    await expect.poll(rows).toEqual(['1  b']);
  });

  it('pastes nothing when cancelled, and goes on where the clipboard can’t be read', async () => {
    remember('kept');
    vi.spyOn(navigator.clipboard, 'readText').mockRejectedValue(new Error('denied'));
    await open();
    expect(rows()).toEqual(['1  kept']);
    await userEvent.keyboard('{Escape}');
    await vi.waitUntil(() => !dialog());
    expect(asked).toEqual([]);
  });
});
