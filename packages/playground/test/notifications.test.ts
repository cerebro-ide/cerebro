import { afterEach, expect, it } from 'vitest';
import { notifications, notificationsOf } from '../src/notifications.js';
import { globalSettings } from '../src/settings.js';

afterEach(() => {
  globalSettings.layers.global.reset('notifications.balloons');
  globalSettings.layers.global.reset('notifications.show.push');
  notifications.clear();
});

it('shows notifications as balloons, unless Settings says not to', () => {
  expect(notifications.notify({ content: 'one' }).balloon.get()).toBe(true);
  globalSettings.layers.global.set('notifications.balloons', false);
  const quiet = notifications.notify({ content: 'two' });
  expect(quiet.balloon.get()).toBe(false);
  expect(notifications.all.toArray()[0]).toBe(quiet);
});

it('shows a kind’s where Settings says, balloons still off for all when they are', () => {
  const pushes = notificationsOf('push');
  const show = (value: string) => {
    globalSettings.layers.global.set('notifications.show.push', value);
  };
  expect(pushes.notify({ content: 'one' }).balloon.get()).toBe(true);
  show('toolWindow');
  expect(pushes.notify({ content: 'two' }).balloon.get()).toBe(false);
  expect(notificationsOf('update').notify({ content: 'three' }).balloon.get()).toBe(true);
  show('none');
  globalSettings.layers.global.set('notifications.balloons', false);
  pushes.notify({ content: 'four' });
  expect(notifications.all.toArray().map((n) => n.content)).toEqual(['three', 'two', 'one']);
});
