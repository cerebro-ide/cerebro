import { afterEach, expect, it } from 'vitest';
import { logView, readLogView, setLogView } from '../src/log-view.js';

const KEY = 'cerebro.log.view';

afterEach(() => {
  setLogView('hash', false);
  localStorage.removeItem(KEY);
});

it('the Log’s View Options are kept, those not chosen as they are to start with', () => {
  localStorage.setItem(KEY, '{"commitTime":true}');
  expect(readLogView()).toMatchObject({ commitTime: true, author: true, hash: false });
  setLogView('hash', true);
  expect(logView('hash')).toBe(true);
  expect(readLogView()).toMatchObject({ hash: true, author: true });
});

it('are as they are to start with where what’s kept can’t be read', () => {
  localStorage.setItem(KEY, '{unreadable');
  expect(readLogView()).toMatchObject({ hash: false, author: true });
});
