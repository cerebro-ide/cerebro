import { CommandRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { CodeEditor, type EditorDocument } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { userEvent } from 'vitest/browser';
import { documentFor, editFiles, setupSaving } from '../src/documents.js';
import { setupEdit } from '../src/edit.js';
import { useProjects } from '../src/environments.js';
import { notifications } from '../src/notifications.js';
import { saveShared } from '../src/shared-edits.js';
import { FakeHost, project } from './fakes.js';

const disk = new Map<string, string>();
let refused: string | undefined;
/** What a file's writing waits for. */
let held: Promise<void> | undefined;
const written: { path: string; label?: string }[] = [];
const host = new FakeHost({
  'fs.read': ({ path }: { path: string }) => ({ text: disk.get(path) }),
  'fs.write': async ({ path, text, label }: { path: string; text: string; label?: string }) => {
    if (path === refused) throw new Error('EACCES');
    await held;
    disk.set(path, text);
    written.push({ path, ...(label === undefined ? {} : { label }) });
    return null;
  },
  'fs.exists': () => true,
});

const commands = new CommandRegistry();
beforeAll(() => {
  useProjects([project('/r', host)]);
  setupSaving(
    () => undefined,
    () => Promise.resolve(),
    () => undefined,
    () => undefined,
    () => '\n',
  );
  setupEdit(commands);
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  written.length = 0;
  refused = undefined;
  notifications.clear();
});

const FILES = ['a', 'b', 'c'];
/** This test's file: each has its own, as the documents stay. */
let test = 0;
const at = (name: string) => `/r/${String(test)}/${name}.ts`;
const texts = () => FILES.map((name) => disk.get(at(name)));

/** The editor of a file, focused. */
async function editor(name: string): Promise<void> {
  const doc = (await documentFor(at(name))) as EditorDocument;
  const container = document.createElement('div');
  document.body.append(container);
  const handle = render(() => <CodeEditor path={at(name)} document={doc} />, container);
  cleanups.push(() => {
    handle.dispose();
    container.remove();
  });
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement).shadowRoot;
  await userEvent.click(root?.querySelector('.cm-content') as HTMLElement);
}

/** Three files of `one`, the first's editor open, renamed to `two` in all; `meanwhile`, as they're saved. */
async function renamed(meanwhile?: () => Promise<void>): Promise<void> {
  test++;
  for (const name of FILES) disk.set(at(name), 'one');
  await editor('a');
  const from = { line: 0, column: 0 };
  const edits = [{ from, to: { line: 0, column: 3 }, text: 'two' }];
  const saved = editFiles(
    FILES.map((name) => ({ path: at(name), edits })),
    'Rename',
    saveShared,
  );
  await meanwhile?.();
  await saved;
  if (meanwhile) return;
  expect(texts()).toEqual(['two', 'two', 'two']);
  written.length = 0;
}

const text = (action: string) => commands.get(`edit.${action}`)?.text?.(undefined);
const dialog = () => document.querySelector('.cerebro-dialog');
const press = async (label: string) => {
  const button = [...(dialog()?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent === label,
  );
  await userEvent.click(button as HTMLElement);
};

describe('a change made in several files', () => {
  it('is undone in them all from any, once asked, saved, and made again', async () => {
    await renamed();
    expect(text('undo')).toBe('&Undo Rename');
    commands.execute('edit.undo');
    expect(dialog()?.textContent).toContain('Undo Rename in 3 files?');
    await press('Cancel');
    expect(texts()).toEqual(['two', 'two', 'two']);
    commands.execute('edit.undo');
    await press('All Files');
    await expect.poll(texts).toEqual(['one', 'one', 'one']);
    expect(written.map((w) => w.label)).toEqual(Array(3).fill('Undo Rename'));
    // Undone in the editor's own history, so done again there.
    expect(text('redo')).toBe('&Redo Rename');
    commands.execute('edit.redo');
    expect(dialog()?.textContent).toContain('Redo Rename in 3 files?');
    await press('All Files');
    await expect.poll(texts).toEqual(['two', 'two', 'two']);
    // And from a file first opened since, whose editor has nothing to undo itself.
    await editor('b');
    expect(text('undo')).toBe('&Undo Rename');
    expect(commands.isEnabled('edit.undo')).toBe(true);
    commands.execute('edit.undo');
    await press('All Files');
    await expect.poll(texts).toEqual(['one', 'one', 'one']);
  });

  it('is undone in them all while they’re still being saved', async () => {
    let release = (): void => undefined;
    held = new Promise((resolve) => (release = resolve));
    onTestFinished(() => {
      release();
      held = undefined;
    });
    await renamed(async () => {
      await expect.poll(() => text('undo')).toBe('&Undo Rename');
      commands.execute('edit.undo');
      expect(dialog()?.textContent).toContain('Undo Rename in 3 files?');
      await press('All Files');
      release();
    });
    await expect.poll(texts).toEqual(['one', 'one', 'one']);
    expect(text('redo')).toBe('&Redo Rename');
  });

  it('is undone in this file alone, if chosen', async () => {
    await renamed();
    commands.execute('edit.undo');
    await press('This File Only');
    const doc = async (name: string) =>
      ((await documentFor(at(name))) as EditorDocument).text.peek().toString();
    await expect.poll(() => doc('a')).toBe('one');
    expect(await doc('b')).toBe('two');
    expect(written).toEqual([]);
  });

  it('leaves the files changed since as they are, and isn’t shared with none left', async () => {
    await renamed();
    const change = async (name: string) => {
      const doc = (await documentFor(at(name))) as EditorDocument;
      doc.edit([{ from: 0, to: 0, insert: 'x ' }]);
    };
    await change('b');
    commands.execute('edit.undo');
    expect(dialog()?.textContent).toContain(
      'Undo Rename in 2 files? 1 other has changed since, and stays as it is.',
    );
    // Another changed while it asks: that stays too.
    await change('c');
    await press('All Files');
    await expect.poll(() => disk.get(at('a'))).toBe('one');
    expect([disk.get(at('b')), disk.get(at('c'))]).toEqual(['two', 'two']);
    // Made again: no other is as it was, so it's this file's alone, unasked.
    commands.execute('edit.redo');
    expect(dialog()).toBeNull();
    const a = (await documentFor(at('a'))) as EditorDocument;
    expect(a.text.peek().toString()).toBe('two');
  });

  it('counts several changed since', async () => {
    await renamed();
    test++;
    const names = ['a', 'b', 'c', 'd'];
    for (const name of names) disk.set(at(name), 'one');
    await editor('a');
    const to = { line: 0, column: 3 };
    const edits = [{ from: { line: 0, column: 0 }, to, text: 'two' }];
    const files = names.map((name) => ({ path: at(name), edits }));
    await editFiles(files, 'Rename', saveShared);
    for (const name of ['b', 'c']) {
      ((await documentFor(at(name))) as EditorDocument).replace('other');
    }
    commands.execute('edit.undo');
    expect(dialog()?.textContent).toContain('2 others have changed since, and stay as they are.');
    await press('Cancel');
  });

  it('isn’t asked of for another change made after it, or one of a single file', async () => {
    await renamed();
    await userEvent.keyboard('{End}!');
    expect(text('undo')).toBe('&Undo Typing');
    commands.execute('edit.undo');
    expect(dialog()).toBeNull();
    // Then it's next.
    commands.execute('edit.undo');
    expect(dialog()?.textContent).toContain('Undo Rename in 3 files?');
    await press('Cancel');
    test++;
    disk.set(at('a'), 'one');
    await editor('a');
    const to = { line: 0, column: 3 };
    const edits = [{ from: { line: 0, column: 0 }, to, text: 'two' }];
    await editFiles([{ path: at('a'), edits }], 'Rename', saveShared);
    commands.execute('edit.undo');
    expect(dialog()).toBeNull();
  });

  it('says why a file couldn’t be saved', async () => {
    await renamed();
    refused = at('b');
    commands.execute('edit.undo');
    await press('All Files');
    await expect
      .poll(() => notifications.all.toArray().map((n) => n.title))
      .toEqual(['Cannot Undo Rename']);
  });
});
