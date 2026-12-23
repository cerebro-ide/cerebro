// The window's notifications: shown as balloons, unless Settings → Notifications says not to, and kept
// in the Notifications tool window.

import { Notifications } from '@cerebro-ide/ui-notifications';
import { globalSettings } from './settings.js';

export const notifications = new Notifications(
  () => globalSettings.get('notifications.balloons') as boolean,
);
