import '@cerebro-ide/ui-menu/styles.css';
import { ToolWindows } from '@cerebro-ide/layout';
import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { dark } from '../src/commands.js';
import { setupQuickSwitch } from '../src/quick-switch.js';
import { globalSettings } from '../src/settings.js';
import { setupViewing } from '../src/viewing.js';
import { closeAll } from './fakes.js';

const services: MenuServices = {
  commands: new CommandRegistry(),
  menus: new MenuRegistry(),
  keymap: new Keymap('other'),
};
setupViewing(services, new ToolWindows());
setupQuickSwitch(services, () => ({ x: 10, y: 10 }));

afterEach(async () => {
  await closeAll();
  globalSettings.layers.global.reset('appearance.theme');
  globalSettings.layers.global.reset('keymap');
});

/** Each open menu's items, those checked marked. */
const shown = () =>
  [...document.querySelectorAll('.cerebro-menu')].map((menu) =>
    [...menu.querySelectorAll('.cerebro-menu-item')].map(
      (item) =>
        (item.getAttribute('aria-checked') === 'true' ? '✓ ' : '') +
        String(item.querySelector('.cerebro-menu-item__label')?.textContent),
    ),
  );

describe('Quick Switch Scheme', () => {
  it('switches the theme, by its number', async () => {
    services.commands.execute('view.quickSwitch');
    await expect.poll(shown).toEqual([['1. Theme', '2. Keymap', '3. View Mode']]);
    expect(document.querySelector('.cerebro-menu-heading')?.textContent).toBe('Switch');
    await userEvent.keyboard('1');
    await expect.poll(() => shown()[1]).toEqual(['✓ 1. Islands Dark', '2. Islands Light']);
    await userEvent.keyboard('2');
    await expect.poll(() => dark.get()).toBe(false);
    expect(shown()).toEqual([]);
    expect(localStorage.getItem('cerebro.settings.global.user')).toContain('"light"');
    services.commands.execute('view.quickSwitch');
    await userEvent.keyboard('1');
    await expect.poll(() => shown()[1]).toEqual(['1. Islands Dark', '✓ 2. Islands Light']);
    await userEvent.keyboard('1');
    await expect.poll(() => dark.get()).toBe(true);
  });

  it('switches the keymap, and lists the viewing modes', async () => {
    services.commands.execute('view.quickSwitch');
    await userEvent.keyboard('2');
    await expect.poll(() => shown()[1]?.length).toBeGreaterThan(3);
    // Its number, or its letter after ten.
    const item = (shown()[1] as string[]).find((name) => name.endsWith('. VS Code')) as string;
    await userEvent.keyboard(item[0] as string);
    await expect.poll(() => globalSettings.get('keymap')).toBe('vscode');
    services.commands.execute('view.quickSwitch');
    await userEvent.keyboard('3');
    await expect
      .poll(() => shown()[1])
      .toEqual([
        'Enter Distraction Free Mode',
        '✓ Tool Window Bars',
        '✓ Status Bar',
        'Compact Mode',
      ]);
    // Its choices are the popup's alone.
    expect(services.commands.isEnabled('quickSwitch/keymap/vscode')).toBe(false);
  });
});
