// The window's notifications: where each kind's show is chosen in Settings → Notifications, or in a
// notification's own menu, and those shown are kept in the Notifications tool window.

import { openMenu, type MenuServices } from '@cerebro-ide/ui-menu';
import {
  Notifications,
  type Notification,
  type NotificationSpec,
  type NotificationsShown,
} from '@cerebro-ide/ui-notifications';
import { globalSettings, NOTIFICATION_KINDS, save, type NotificationKind } from './settings.js';

const settingOf = (kind: string) => `notifications.show.${kind}`;

export const notifications = new Notifications((kind) => {
  const shown =
    kind === undefined ? 'balloon' : (globalSettings.get(settingOf(kind)) as NotificationsShown);
  return shown === 'balloon' && globalSettings.get('notifications.balloons') !== true
    ? 'toolWindow'
    : shown;
});

/** The window's notifications, for what tells of one kind of thing. */
export function notificationsOf(kind: NotificationKind) {
  return {
    notify: (spec: NotificationSpec): Notification => notifications.notify({ ...spec, kind }),
    expire: (notification: Notification): void => {
      notifications.expire(notification);
    },
  };
}

const MENU = 'notifications/item';

/** Opens a notification's menu, at its button. */
export function openNotificationMenu(
  services: MenuServices,
  notification: Notification,
  anchor: HTMLElement,
): void {
  openMenu(
    services,
    MENU,
    { anchor, placement: 'below' },
    { owner: anchor, context: notification },
  );
}

/** Registers a notification's menu: where its kind's show from now on, and their settings. */
export function setupNotifications({ commands, menus }: MenuServices): void {
  menus.contribute({
    menu: MENU,
    item: {
      heading: (context) => NOTIFICATION_KINDS[(context as Notification).kind as NotificationKind],
    },
  });
  for (const [id, label, shown] of [
    ['toolWindowOnly', 'Show in &Tool Window Only', 'toolWindow'],
    ['dontShow', '&Don’t Show Again', 'none'],
  ] as const) {
    commands.register<Notification | undefined>({
      id: `notifications.${id}`,
      label,
      enabled: (notification) =>
        notification?.kind !== undefined &&
        globalSettings.get(settingOf(notification.kind)) !== shown,
      run: (notification) => {
        const { kind } = notification as Notification;
        globalSettings.layers.global.set(settingOf(kind as string), shown);
        save(globalSettings, ['global']);
        for (const other of notifications.all.toArray()) {
          if (other.kind === kind) other.balloon.set(false);
        }
      },
    });
    menus.contribute({ menu: MENU, item: { command: `notifications.${id}` } });
  }
  commands.register({
    id: 'notifications.settings',
    label: 'Notification &Settings',
    dialog: true,
    run: () => {
      commands.execute('file.settings', { page: 'notifications' });
    },
  });
  menus.contribute({ menu: MENU, item: { command: 'notifications.settings' }, group: 'z' });
}
