// Keys pressed while a popup is open and the focus is elsewhere, as after an editor took it in code
// (decision "Keys go to the open popup"), with real keyboard input.

import '@cerebro-ide/theme/themes.css';
import '../src/styles.css';
import { userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fuzzyFilter, openPicker, openSwitcher, type PickerItem } from '../src/index.js';

const open: { close(): void }[] = [];
/** The app's shortcuts, and what the field elsewhere hears. */
const heard = vi.fn((event: KeyboardEvent) => event.key);

afterEach(() => {
  for (const popup of open.splice(0)) popup.close();
  window.removeEventListener('keydown', heard);
  heard.mockClear();
  document.body.replaceChildren();
});

const FILES: PickerItem[] = [{ label: 'README.md' }, { label: 'main.ts' }, { label: 'shell.tsx' }];

function picker(label = 'Files') {
  const handle = openPicker<PickerItem>({
    label,
    items: (query) => fuzzyFilter(FILES, query),
    position: 'top',
    history: { label: 'History', icon: 'h', texts: () => ['main'] },
  });
  open.push(handle);
  return handle;
}

/** A field elsewhere, which takes the focus from the popup in code. */
function elsewhere() {
  const field = document.createElement('input');
  document.body.prepend(field);
  field.addEventListener('keydown', heard);
  window.addEventListener('keydown', heard);
  field.focus();
  return field;
}

const search = (label = 'Files') =>
  document.querySelector(`.cerebro-popup__search[aria-label="${label}"]`) as HTMLInputElement;
const labels = () =>
  [...document.querySelectorAll('.cerebro-popup-item__label')].map((l) => l.textContent);

describe('keys while the focus is outside the open popup', () => {
  it('close it with Escape', async () => {
    const handle = picker();
    elsewhere();
    await userEvent.keyboard('{Escape}');
    expect(await handle.result).toBeUndefined();
    expect(heard).not.toHaveBeenCalled();
  });

  it('type in it, the first letter too, move in it and choose, the focus back in it', async () => {
    const handle = picker();
    const field = elsewhere();
    await userEvent.keyboard('s');
    expect(document.activeElement).toBe(search());
    await userEvent.keyboard('hell');
    expect(search().value).toBe('shell');
    expect(field.value).toBe('');
    expect(labels()).toEqual(['shell.tsx']);
    field.focus();
    await userEvent.keyboard('{Enter}');
    expect(await handle.result).toMatchObject({ label: 'shell.tsx' });
    expect(heard).not.toHaveBeenCalled();
  });

  it('go to the popup on top, one at a time', async () => {
    const below = picker('Below');
    const above = picker('Above');
    elsewhere();
    await userEvent.keyboard('{Escape}');
    expect([below.open, above.open]).toEqual([true, false]);
    elsewhere();
    await userEvent.keyboard('{Escape}');
    expect(below.open).toBe(false);
  });

  it('open its history with Alt+Down', async () => {
    picker();
    elsewhere();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(document.querySelectorAll('.cerebro-popup')).toHaveLength(2);
    await userEvent.keyboard('{Escape}');
  });

  it.each(['cerebro-menu-layer', 'cerebro-dialog-layer'])(
    'stay with a %s opened over it',
    async (layer) => {
      const handle = picker();
      const over = document.createElement('div');
      over.className = layer;
      const field = document.createElement('input');
      over.append(field);
      document.body.append(over);
      field.focus();
      await userEvent.keyboard('a{Escape}');
      expect(field.value).toBe('a');
      expect(handle.open).toBe(true);
    },
  );

  it('are left alone while a word is being composed', () => {
    const handle = picker();
    elsewhere().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }),
    );
    expect(handle.open).toBe(true);
  });

  it('move in the Switcher and close it', async () => {
    const handle = openSwitcher({
      title: 'Switcher',
      left: [],
      right: [{ label: 'a.ts' }, { label: 'b.ts' }],
      initial: { side: 'right', index: 0 },
    });
    open.push(handle);
    elsewhere();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(document.querySelector('.cerebro-switcher'));
    elsewhere();
    await userEvent.keyboard('{Enter}');
    expect(await handle.result).toEqual({ label: 'b.ts' });
    expect(heard).not.toHaveBeenCalled();
  });
});
