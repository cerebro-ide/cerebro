import { CommandRegistry, displayText, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { visibleEntries, type MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, describe, expect, it } from 'vitest';
import { looksOf, setupActiveEditor, type EditorLooks } from '../src/active-editor.js';
import { workspace } from '../src/environments.js';
import { globalSettings } from '../src/settings.js';

const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
let active: string | undefined;
setupActiveEditor(services, () => active);

const env = workspace.openOrActivate({ id: '/r', name: 'r', branch: 'main' });
/** An editor in a tab, as its component makes it. */
function edit(tab: string): { looks: EditorLooks; close: () => void } {
  env.editor.open({ id: tab, title: tab });
  let looks: EditorLooks | undefined;
  const handle = render(() => {
    looks = looksOf(tab, '/r');
    return document.createElement('p');
  }, document.body);
  return {
    looks: looks as unknown as EditorLooks,
    close: () => {
      handle.dispose();
    },
  };
}
const closeTab = (tab: string) => {
  env.editor.close(env.editor.activeGroup.id, tab);
};
const { commands } = services;

afterEach(() => {
  active = undefined;
  for (const { id } of [...env.editor.activeGroup.tabs]) closeTab(id);
  globalSettings.layers.global.reset('editor.softWrap');
});

describe('View → Active Editor', () => {
  it('is how the active editor looks, in place of the settings, until its tab closes', async () => {
    const [a, b] = [edit('/r/a.log'), edit('/r/b.ts')];
    active = '/r/a.log';
    expect(a.looks.softWrap()).toBe(false);
    commands.execute('editor.active.softWrap');
    expect([a.looks.softWrap(), b.looks.softWrap()]).toEqual([true, false]);
    // The other's is still as the settings say.
    globalSettings.layers.global.set('editor.softWrap', true);
    commands.execute('editor.active.softWrap');
    commands.execute('editor.active.lineNumbers');
    expect([a.looks.softWrap(), b.looks.softWrap()]).toEqual([false, true]);
    expect([a.looks.lineNumbers(), a.looks.whitespace(), a.looks.indentGuides()]).toEqual([
      false,
      false,
      true,
    ]);
    // Another tab closed: it's as it was.
    b.close();
    closeTab('/r/b.ts');
    await new Promise((resolve) => setTimeout(resolve));
    expect(a.looks.lineNumbers()).toBe(false);
    // Shown again, as from another tab, it's as it was left; closed and opened, as the settings say.
    a.close();
    const again = edit('/r/a.log');
    expect(again.looks.lineNumbers()).toBe(false);
    again.close();
    closeTab('/r/a.log');
    const reopened = edit('/r/a.log');
    expect(reopened.looks.lineNumbers()).toBe(true);
    reopened.close();
  });

  it('is of the editor whose gutter’s menu it’s in, checked as it looks; off for a tab with none', () => {
    const labels = (menu: string, context?: unknown) =>
      visibleEntries(services, menu, context).flatMap((entry) =>
        'label' in entry ? [displayText(entry.label)] : [],
      );
    expect(labels('main/view/activeEditor')).toEqual([
      'Soft-Wrap',
      'Show Whitespaces',
      'Show Line Numbers',
      'Show Indent Guides',
    ]);
    expect(labels('editor/gutter')).toEqual(['Soft-Wrap']);
    expect(labels('editor/gutter/appearance')).toHaveLength(3);
    const checked = (look: string, context?: unknown) =>
      commands.get(`editor.active.${look}`)?.checked?.(context);
    // No tab, and one with no editor.
    expect(commands.isEnabled('editor.active.softWrap')).toBe(false);
    active = 'session:1';
    expect(commands.isEnabled('editor.active.softWrap')).toBe(false);
    expect(checked('lineNumbers')).toBe(false);
    // In two splits, one of them closed.
    const file = '/r/a.ts';
    const [one, two] = [edit(file), edit(file)];
    one.close();
    expect(commands.isEnabled('editor.active.softWrap', { file })).toBe(true);
    expect(checked('lineNumbers', { file })).toBe(true);
    commands.execute('editor.active.softWrap', { file });
    expect(checked('softWrap', { file })).toBe(true);
    two.close();
    expect(commands.isEnabled('editor.active.softWrap', { file })).toBe(false);
  });
});
