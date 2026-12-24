// The Switcher's command apart from the app: no environment, no keymap, other modifiers held. The
// app's tests (main-app) cover it with real keys.

import { CommandRegistry, MenuRegistry } from '@cerebro-ide/commands';
import { EditorArea, ToolWindows, type Tab } from '@cerebro-ide/layout';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { setFileStatuses } from '../src/file-status.js';
import { fileIcon } from '../src/file-icons.js';
import { icon } from '../src/icons.js';
import { setupSwitcher } from '../src/switcher.js';

const commands = new CommandRegistry();
const tools = new ToolWindows();
tools.register({ id: 'plain', title: 'plain', anchor: 'left' });
tools.register({ id: 'more', title: 'More', anchor: 'left', icon: 'folder' });
let area: EditorArea | undefined;
const opened: Tab[] = [];
setupSwitcher(
  { commands, menus: new MenuRegistry() },
  { editor: () => area, tools, open: (tab) => void opened.push(tab) },
);

afterEach(async () => {
  await userEvent.keyboard('{Escape}');
  area = undefined;
});

const labels = (side: string) =>
  [...document.querySelectorAll(`[data-side="${side}"] .cerebro-popup-item`)].map((row) =>
    [...row.querySelectorAll('span:not(.playground-file-icon)')]
      .map((part) => part.textContent)
      .join('|'),
  );
const selected = () =>
  document.querySelector(
    '.cerebro-switcher .cerebro-popup-item--highlighted .cerebro-popup-item__label',
  )?.textContent;

describe('the Switcher’s command', () => {
  it('lists the tool windows alone with no environment, by their capitals or the next free key', () => {
    commands.execute('view.switcher');
    // No keymap: no numbers; "plain" has no capital.
    // By mnemonic, as IntelliJ's: digits first.
    expect(labels('left')).toEqual(['|plain||0', '|More||M']);
    expect(labels('right')).toEqual([]);
    expect(selected()).toBe('plain');
  });

  it('opens Recent Files with the tool windows, without their mnemonics, and no files with no environment', async () => {
    commands.execute('view.recentFiles');
    // In the Switcher's order, its mnemonics hidden; then Recent Locations, no keymap: no key.
    expect(labels('left')).toEqual(['|plain||', '|More||', '|Recent Locations||']);
    expect(
      document.querySelector('[data-side="right"] .cerebro-switcher__empty')?.textContent,
    ).toBe('No recent files');
    // No keymap: no key beside Show edited only, and none flips it.
    expect(document.querySelector('.cerebro-switcher__header')?.textContent).toBe(
      'Recent FilesShow edited only',
    );
    await userEvent.keyboard('{Control>}e{/Control}');
    expect(
      (document.querySelector('.playground-recent__edited input') as HTMLInputElement).checked,
    ).toBe(false);
    // Delete hides a tool window, which stays listed.
    tools.show('plain');
    await userEvent.keyboard('{ArrowLeft}{Delete}');
    expect(tools.isVisible('plain')).toBe(false);
    // Recent Locations' item stays too.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Delete}');
    expect(selected()).toBe('Recent Locations');
    expect(labels('left')).toEqual(['|plain||', '|More||', '|Recent Locations||']);
    await userEvent.keyboard('{Escape}');
    commands.execute('view.recentChangedFiles');
    expect(
      (document.querySelector('.playground-recent__edited input') as HTMLInputElement).checked,
    ).toBe(true);
    expect(labels('left')).toEqual(['|plain||', '|More||', '|Recently Edited Locations||']);
  });

  it('lists no Recent Locations in Recent Files without tool windows, as IntelliJ’s', () => {
    const alone = new CommandRegistry();
    setupSwitcher(
      { commands: alone, menus: new MenuRegistry() },
      { editor: () => undefined, tools: new ToolWindows(), open: () => undefined },
    );
    alone.execute('view.recentFiles');
    expect(labels('left')).toEqual([]);
  });

  it('shows a tool window chosen, its content focused', async () => {
    commands.execute('view.switcher');
    await userEvent.keyboard('{Enter}');
    expect(tools.isVisible('plain')).toBe(true);
  });

  it('closes on the release of any modifier it opened with', async () => {
    area = new EditorArea();
    area.open({ id: '/r/a.ts', title: 'a.ts' });
    // Only the tab shown: it's selected, there's nothing before it.
    const press = new KeyboardEvent('keydown', { key: 'Tab', altKey: true, metaKey: true });
    const run = () => commands.execute('view.switcher');
    window.addEventListener('keydown', run, { once: true });
    window.dispatchEvent(press);
    expect(selected()).toBe('a.ts');
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }));
    await expect.poll(() => opened.at(-1)?.id).toBe('/r/a.ts');
  });

  it('shows a tool window chosen with Shift+Enter in Recent Files where it is, splitting nothing', async () => {
    area = new EditorArea();
    area.open({ id: '/r/a.ts', title: 'a.ts' });
    tools.hide('plain');
    commands.execute('view.recentFiles');
    await userEvent.keyboard('{ArrowLeft}{Shift>}{Enter}{/Shift}');
    await expect.poll(() => tools.isVisible('plain')).toBe(true);
    expect(area.groups).toHaveLength(1);
  });

  it('has a changed file’s name in its colour', () => {
    area = new EditorArea();
    area.open({ id: '/r/a.ts', title: 'a.ts' });
    area.open({ id: '/r/b.ts', title: 'b.ts' });
    setFileStatuses('/r', [{ path: 'a.ts', status: 'modified' }]);
    commands.execute('view.switcher');
    expect(
      [...document.querySelectorAll('.playground-change--modified')].map((m) => m.textContent),
    ).toEqual(['a.ts']);
    setFileStatuses('/r', []);
  });

  it('opens the tabs selected together, all of them, and tool windows; not Recent Locations', async () => {
    area = new EditorArea();
    area.open({ id: '/r/a.ts', title: 'a.ts' });
    area.open({ id: '/r/b.ts', title: 'b.ts' });
    opened.length = 0;
    commands.execute('view.switcher');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{Enter}');
    await expect.poll(() => opened.map((tab) => tab.title)).toEqual(['a.ts', 'b.ts']);
    for (const id of ['plain', 'more']) tools.hide(id);
    commands.execute('view.recentFiles');
    await userEvent.keyboard('{ArrowLeft}{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect([...document.querySelectorAll('.cerebro-popup-item[aria-selected="true"]')].length).toBe(
      2,
    );
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => tools.isVisible('more')).toBe(true);
    expect(document.querySelector('.cerebro-switcher')).toBeNull();
  });

  it('gives no mnemonic once 0-9 and A-Z are taken', () => {
    const many = new ToolWindows();
    for (let i = 0; i < 40; i++)
      many.register({ id: `w${String(i)}`, title: `w${String(i)}`, anchor: 'left' });
    const own = new CommandRegistry();
    setupSwitcher(
      { commands: own, menus: new MenuRegistry() },
      { editor: () => undefined, tools: many, open: () => undefined },
    );
    own.execute('view.switcher');
    const keys = [
      ...document.querySelectorAll('[data-side="left"] .cerebro-popup-item__shortcut'),
    ].map((key) => key.textContent);
    expect(keys.filter((key) => key !== '')).toHaveLength(36);
    expect(keys.filter((key) => key === '')).toHaveLength(4);
  });

  it('lists a comparison’s tab as the tabs, with no folder: it shows no file', async () => {
    area = new EditorArea();
    area.open({ id: '/r/src/a.ts', title: 'a.ts' });
    area.open({ id: 'compare:main..feature/x', title: 'Compare: feature/x and main' });
    area.open({ id: 'session:s', title: 'New session' });
    commands.execute('view.switcher');
    expect(labels('right')).toEqual([
      '|a.ts||',
      '|Compare: feature/x and main||',
      '|New session||',
    ]);
    // Each with its tab's icon: its file's, by its type, or what it shows instead.
    const icons = [...document.querySelectorAll('[data-side="right"] .cerebro-popup-item__icon')];
    expect(icons.map((one) => one.innerHTML)).toEqual(
      [fileIcon('a.ts'), icon('diff'), icon('agent')].map((one) => (one as Element).outerHTML),
    );
    const status = () => document.querySelector('.cerebro-switcher__status')?.textContent;
    expect(status()).toBe('/r/src');
    await userEvent.keyboard('{ArrowDown}');
    expect(selected()).toBe('Compare: feature/x and main');
    expect(status()).toBe('');
  });

  it('closes a tab in the groups that have it', async () => {
    area = new EditorArea();
    area.open({ id: '/r/a.ts', title: 'a.ts' });
    area.open({ id: '/r/b.ts', title: 'b.ts' });
    area.split(area.activeGroupId, 'right', '/r/b.ts');
    commands.execute('view.switcher');
    expect(selected()).toBe('a.ts');
    await userEvent.keyboard('{Delete}');
    expect(area.groups.map((group) => group.tabs.map((tab) => tab.id))).toEqual([
      ['/r/b.ts'],
      ['/r/b.ts'],
    ]);
  });
});
