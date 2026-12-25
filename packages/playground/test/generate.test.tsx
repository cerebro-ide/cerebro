import '@cerebro-ide/theme/themes.css';
import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { CodeEditor, EditorDocument, historyNamesIn } from '@cerebro-ide/ui-editor';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { setupGenerate } from '../src/generate.js';
import { closeAll, dialog, menuItem, menuItems, press } from './fakes.js';

const services = { commands: new CommandRegistry(), menus: new MenuRegistry() };
const { commands } = services;
let answers: Record<string, unknown> = {};
const asked: [string, object][] = [];
beforeAll(() => {
  setupGenerate(
    services,
    <T,>(method: string, params: object) => {
      asked.push([method, params]);
      return Promise.resolve((answers[method] ?? null) as T | null);
    },
    () => '  ',
  );
});

const field = (name: string, more: object = {}) => ({
  name,
  readonly: false,
  static: false,
  getter: false,
  setter: false,
  ...more,
});
const member = (name: string, more: object = {}) => ({
  name,
  owner: 'Base',
  signature: `${name}(): void`,
  kind: 'method',
  implement: false,
  optional: false,
  ...more,
});
const found = {
  name: 'A',
  constructed: false,
  inherits: true,
  fields: [
    field('a'),
    field('got', { getter: true }),
    field('fixed', { readonly: true }),
    field('all', { static: true }),
  ],
};
const TEXT = '\n\n\nclass A {\n}\n';
const MADE = '\n\n\nclass A {\n  made() {}\n}\n';

const cleanups: (() => void)[] = [];
beforeEach(() => {
  answers = { 'lsp.class': found, 'lsp.generate': { text: MADE, at: MADE.indexOf('  made') } };
  asked.length = 0;
});
afterEach(async () => {
  await closeAll();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** An editor with the focus, its caret in the class. */
async function focusEditor(path = '/r/a.ts') {
  const container = document.createElement('div');
  container.style.cssText = 'position: fixed; left: 0; top: 0; width: 800px; height: 500px;';
  document.body.append(container);
  const doc = new EditorDocument(TEXT);
  const handle = render(() => <CodeEditor path={path} document={doc} />, container);
  cleanups.push(() => {
    handle.dispose();
    container.remove();
  });
  const root = (container.querySelector('.cerebro-editor-code') as HTMLElement)
    .shadowRoot as ShadowRoot;
  const content = root.querySelector('.cm-content') as HTMLElement;
  content.focus();
  await userEvent.keyboard('{Control>}{End}{/Control}{ArrowUp}');
  return { doc, content, hint: () => root.querySelector('.cerebro-hint')?.textContent };
}
/** The Generate popup, and one of its items chosen. */
async function generate(label: string) {
  commands.execute('code.generate');
  await expect.poll(menuItems).toContain('Getter');
  await userEvent.click(menuItem(label));
}
/** A row's label, after its icon (a letter). */
const label = (row: Element) => row.querySelector('span > span')?.textContent;
const rows = async () => [...(await dialog()).querySelectorAll('.cerebro-tree-row')].map(label);
const selected = () => [...document.querySelectorAll('.cerebro-tree-row--selected')].map(label);
const row = (text: string) =>
  [...document.querySelectorAll('.cerebro-tree-row')].find((r) => label(r) === text) as HTMLElement;
const title = () => document.querySelector('.cerebro-dialog__title')?.textContent;
const generated = () => asked.filter(([method]) => method === 'lsp.generate').map(([, p]) => p);

describe('Generate', () => {
  it('is for a JavaScript or TypeScript file being edited', async () => {
    const ids = ['code.generate', 'code.overrideMethods', 'code.implementMethods'];
    const enabled = () => ids.map((id) => commands.isEnabled(id));
    const input = document.createElement('input');
    document.body.append(input);
    cleanups.push(() => {
      input.remove();
    });
    input.focus();
    expect(enabled()).toEqual([false, false, false]);
    await focusEditor('/r/a.css');
    expect(enabled()).toEqual([false, false, false]);
    await focusEditor('/r/a.mjs');
    expect(enabled()).toEqual([true, true, true]);
    // The popup's own are only from it.
    expect(commands.isEnabled('generate.getters')).toBe(false);
  });

  it('lists what can be written, in WebStorm’s order; no second constructor', async () => {
    await focusEditor();
    commands.execute('code.generate');
    await expect
      .poll(menuItems)
      .toEqual([
        'Constructor',
        'Getter',
        'Setter',
        'Getter and Setter',
        'Implement Methods…',
        'Override Methods…',
      ]);
    expect(asked).toEqual([['lsp.class', { path: '/r/a.ts', text: TEXT, line: 4, column: 0 }]]);
    await userEvent.keyboard('{Escape}');
    answers['lsp.class'] = { ...found, constructed: true };
    commands.execute('code.generate');
    await expect.poll(menuItems).toContain('Getter');
    expect(await menuItems()).not.toContain('Constructor');
  });

  it('writes accessors for the fields chosen, as one change; the class stands for all', async () => {
    const { doc, content } = await focusEditor();
    await generate('Getter');
    expect(await rows()).toEqual(['A', 'a', 'fixed', 'all']);
    expect(title()).toBe('Select Fields to Generate Getters');
    await userEvent.click(row('A'));
    await press('OK');
    await expect.poll(() => doc.content()).toBe(MADE);
    expect(generated()).toEqual([
      {
        path: '/r/a.ts',
        text: TEXT,
        line: 4,
        column: 0,
        what: 'getters',
        names: ['a', 'fixed', 'all'],
        indent: '  ',
      },
    ]);
    expect(historyNamesIn(content)?.undo).toBe('Getter');
    // The caret's at what was written.
    await expect.poll(() => (content.getRootNode() as ShadowRoot).activeElement).toBe(content);
    await userEvent.keyboard('X');
    expect(doc.content()).toContain('\n  Xmade() {}');
  });

  it('takes a double click for OK, and nothing from Cancel', async () => {
    const { doc } = await focusEditor();
    await generate('Setter');
    expect(await rows()).toEqual(['A', 'a', 'got', 'all']);
    await userEvent.dblClick(row('got'));
    await expect.poll(generated).toMatchObject([{ what: 'setters', names: ['got'] }]);
    await expect.poll(() => doc.content()).toBe(MADE);
    await generate('Getter and Setter');
    expect(await rows()).toEqual(['A', 'a', 'all']);
    await press('Cancel');
    expect(generated()).toHaveLength(1);
  });

  it('writes a constructor for the fields chosen, or none, asking only where there are fields', async () => {
    await focusEditor();
    await generate('Constructor');
    expect(await rows()).toEqual(['A', 'a', 'got', 'fixed']);
    expect(title()).toBe('Choose Overloads to Use and Fields to Initialize');
    // The class, selected as the list takes the focus, stands for all of them.
    await expect.poll(selected).toEqual(['A']);
    await press('OK');
    await expect
      .poll(generated)
      .toMatchObject([{ what: 'constructor', names: ['a', 'got', 'fixed'] }]);
    await focusEditor();
    await generate('Constructor');
    await rows();
    await press('Select None');
    await expect.poll(() => generated()[1]).toMatchObject({ names: [] });
    await focusEditor();
    answers['lsp.class'] = { ...found, fields: [] };
    await generate('Constructor');
    await expect.poll(() => generated().length).toBe(3);
  });

  it('implements what must be, chosen already, and overrides the rest', async () => {
    const { content } = await focusEditor();
    answers['lsp.inheritedMembers'] = [
      member('greet'),
      member('must', { implement: true }),
      member('area', { implement: true, owner: 'Shape' }),
      member('note', { implement: true, owner: 'Shape', optional: true }),
    ];
    commands.execute('code.implementMethods');
    expect(await rows()).toEqual(['Base', 'must(): void', 'Shape', 'area(): void', 'note(): void']);
    expect(title()).toBe('Select Members to Implement');
    expect(selected()).toEqual(['must(): void', 'area(): void']);
    await press('OK');
    await expect.poll(generated).toMatchObject([{ what: 'members', names: ['must', 'area'] }]);
    await expect.poll(() => historyNamesIn(content)?.undo).toBe('Implement Methods');
    await generate('Override Methods…');
    expect(await rows()).toEqual(['Base', 'greet(): void']);
    expect(title()).toBe('Select Members to Override');
  });

  it('says why there’s nothing to write, in WebStorm’s words', async () => {
    const { hint, doc } = await focusEditor();
    const says = (words: string) => expect.poll(hint).toBe(words);
    answers['lsp.class'] = { ...found, inherits: false, fields: [] };
    await generate('Getter');
    await says('No fields without getter have been found');
    await generate('Setter');
    await says('No fields without setter have been found');
    await generate('Getter and Setter');
    await says('No fields without getter and setter have been found');
    commands.execute('code.implementMethods');
    await says('No members to implement have been found');
    answers['lsp.class'] = found;
    commands.execute('code.overrideMethods');
    await says('No members to override have been found');
    answers['lsp.generate'] = null;
    answers['lsp.class'] = { ...found, fields: [] };
    await generate('Constructor');
    await says('No language server answered.');
    answers['lsp.class'] = null;
    for (const id of ['code.generate', 'code.implementMethods']) {
      await userEvent.keyboard('{ArrowUp}');
      await expect.poll(hint).toBeUndefined();
      commands.execute(id);
      await says('No class to generate in at the caret');
    }
    expect(doc.content()).toBe(TEXT);
  });
});
