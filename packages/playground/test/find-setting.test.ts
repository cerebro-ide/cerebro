import { afterEach, expect, it } from 'vitest';
import { findSettings, type SettingPlace } from '../src/find-setting.js';
import type { Result } from '../src/search-everywhere.js';
import { globalSettings, registry, settingsFor } from '../src/settings.js';

const opened: SettingPlace[] = [];
const find = (query: string, settings = globalSettings): Result[] =>
  findSettings(settings, query, (at) => opened.push(at));

afterEach(() => {
  opened.length = 0;
  localStorage.clear();
});

it('finds pages and settings by every word of their titles, nothing for no query', () => {
  expect(find(' ')).toEqual([]);
  const found = find('general smart');
  // A page by its own title alone: its settings by the pages' too.
  expect(find('smart keys').map(({ label, detail }) => [label, detail])).toEqual([
    ['Smart Keys', 'Settings | Editor | General | Smart Keys'],
    ['Insert paired brackets (), [], {}', 'Editor | General | Smart Keys'],
    ['Insert pair quote', 'Editor | General | Smart Keys'],
  ]);
  expect(found.map(({ label }) => label)).toEqual([
    'Insert paired brackets (), [], {}',
    'Insert pair quote',
  ]);
  expect(find('keymap').map(({ label, detail }) => [label, detail])).toEqual([
    ['Keymap', 'Settings'],
    ['Keymap', 'Keymap'],
  ]);
  expect(find('no such setting')).toEqual([]);
  // Its row's other half is found by its first.
  expect(find('seconds')).toEqual([]);
});

it('opens Settings at a page, or at a setting that isn’t on or off', () => {
  for (const { run } of find('keymap')) run();
  expect(opened).toEqual([{ page: 'keymap' }, { page: 'keymap', setting: 'keymap' }]);
});

it('says whether a setting is on, and turns it where it’s set, or for every project', () => {
  const settings = settingsFor('/find-setting');
  const quote = () => find('pair quote', settings)[0] as Result;
  const id = 'editor.pairQuotes';
  expect([quote().shortcut, quote().option?.checked, quote().icon?.()]).toMatchObject([
    'On',
    true,
    expect.any(Element) as Element,
  ]);
  quote().option?.run();
  expect([quote().shortcut, quote().option?.checked, quote().icon?.()]).toEqual([
    'Off',
    false,
    null,
  ]);
  expect(settings.scopeOf(id)).toBe('global');
  // Set in the worktree, it's changed there.
  settings.layers.worktree.set(id, true);
  quote().option?.run();
  expect(settings.layers.worktree.values.get(id)).toBe(false);
  settings.layers.worktree.reset(id);
  settings.layers.global.reset(id);
});

it('finds a setting whose page isn’t there, a plugin’s, by its title', () => {
  const added = registry.register({
    id: 'x.y',
    title: 'Lonely',
    page: 'none',
    type: 'string',
    default: '',
  });
  expect(find('lonely').map(({ label, detail }) => [label, detail])).toEqual([['Lonely', '']]);
  added.dispose();
});
