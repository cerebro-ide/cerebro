import { afterEach, expect, it } from 'vitest';
import { notifications } from '../src/notifications.js';
import { globalSettings } from '../src/settings.js';

afterEach(() => {
  globalSettings.layers.global.reset('notifications.balloons');
  notifications.clear();
});

it('shows notifications as balloons, unless Settings says not to', () => {
  expect(notifications.notify({ content: 'one' }).balloon.get()).toBe(true);
  globalSettings.layers.global.set('notifications.balloons', false);
  const quiet = notifications.notify({ content: 'two' });
  expect(quiet.balloon.get()).toBe(false);
  expect(notifications.all.toArray()[0]).toBe(quiet);
});
