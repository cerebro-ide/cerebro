import '@cerebro-ide/theme/themes.css';
import '../src/playground.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { withTypos } from '../src/message-typos.js';
import { globalSettings } from '../src/settings.js';
import { setupSpelling } from '../src/spelling.js';

let cleanup: (() => void) | undefined;
const message = signal('');

beforeAll(() => {
  window.cerebro = {
    platform: 'darwin',
    spelling: {
      misspelled: (words: readonly string[]) => words.filter((word) => /^speling$/i.test(word)),
      suggestions: () => ['spelling'],
    },
  } as unknown as NonNullable<Window['cerebro']>;
  setupSpelling();
});

afterEach(() => {
  cleanup?.();
  globalSettings.layers.global.reset('editor.spelling.words');
});

function mount(text: string, style = '') {
  message.set(text);
  const container = document.createElement('div');
  document.body.append(container);
  const handle = render(() => {
    const field = (
      <textarea
        value={text}
        on:input={(event) => {
          message.set((event.currentTarget as HTMLTextAreaElement).value);
        }}
      />
    ) as HTMLTextAreaElement;
    field.style.cssText = `width: 200px; height: 60px; padding: 5px 9px; font: 14px monospace; ${style}`;
    return withTypos(field, () => message.get());
  }, container);
  cleanup = () => {
    handle.dispose();
    container.remove();
  };
  return container.querySelector('textarea') as HTMLTextAreaElement;
}

const over = () => document.querySelector('.playground-typos__text') as HTMLElement;
const marked = () =>
  [...document.querySelectorAll('.playground-typos__word')].map((word) => word.textContent);
const items = () =>
  [...document.querySelectorAll('.cerebro-popup-item__label')].map((item) => item.textContent);

it('marks a message’s typos where they are in its field, as it’s typed and scrolled', async () => {
  const field = mount('Fix the speling of `speling`');
  expect(marked()).toEqual(['speling']);
  // Over the field's text, less its scrollbar, with its look: the lines break where they do there.
  await expect.poll(() => over().clientWidth).toBe(field.clientWidth);
  const look = getComputedStyle(field);
  for (const part of ['font', 'padding', 'whiteSpace', 'overflowWrap'] as const) {
    expect(getComputedStyle(over())[part]).toBe(look[part]);
  }
  await userEvent.click(field);
  await userEvent.keyboard('{Control>}{End}{/Control}');
  await userEvent.type(field, '{Enter}{Enter}more{Enter}and more{Enter}Speling{Enter}');
  expect(marked()).toEqual(['speling', 'Speling']);
  await expect.poll(() => over().clientWidth).toBe(field.clientWidth);
  expect(over().scrollHeight).toBe(field.scrollHeight);
  await expect.poll(() => over().scrollTop).toBe(field.scrollTop);
  expect(field.scrollTop).toBeGreaterThan(0);
  field.scrollTop = 0;
  await expect.poll(() => over().scrollTop).toBe(0);
  // Set from elsewhere: a message from the history.
  message.set('All right');
  expect(marked()).toEqual([]);
});

it('corrects one on Alt+Enter, which its own undo takes back, or accepts it', async () => {
  const field = mount('Why:\n\na speling');
  const above = vi.fn();
  window.addEventListener('keydown', above);
  await userEvent.click(field);
  await userEvent.keyboard('{Control>}{End}{/Control}');
  above.mockClear();
  await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
  await expect.poll(items).toEqual(["Typo: Change to 'spelling'", "Save 'speling' to dictionary"]);
  expect(above.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(['Alt']);
  window.removeEventListener('keydown', above);
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => field.value).toBe('Why:\n\na spelling');
  expect(message.get()).toBe('Why:\n\na spelling');
  expect(document.activeElement).toBe(field);
  await userEvent.keyboard('{Control>}z{/Control}');
  await expect.poll(() => field.value).toBe('Why:\n\na speling');
  // None chosen, then accepted; and none where there's no typo.
  await userEvent.keyboard('{Control>}{End}{/Control}{Alt>}{Enter}{/Alt}');
  await expect.poll(items).toHaveLength(2);
  await userEvent.keyboard('{Escape}');
  await expect.poll(items).toEqual([]);
  expect(marked()).toEqual(['speling']);
  await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
  await expect.poll(items).toHaveLength(2);
  await userEvent.keyboard('{ArrowDown}{Enter}');
  await expect.poll(marked).toEqual([]);
  await userEvent.keyboard('{Alt>}{Enter}{/Alt}');
  await expect.poll(() => document.querySelector('.cerebro-popup__empty')).not.toBeNull();
  await userEvent.keyboard('{Escape}');
  // Enter alone, and Settings' own say.
  await userEvent.keyboard('{Enter}');
  expect(field.value).toBe('Why:\n\na speling\n');
  globalSettings.layers.global.reset('editor.spelling.words');
  expect(marked()).toEqual(['speling']);
  globalSettings.layers.global.set('editor.spelling.check', false);
  expect(marked()).toEqual([]);
  globalSettings.layers.global.reset('editor.spelling.check');
});
