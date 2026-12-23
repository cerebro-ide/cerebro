import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changesIn, SETTLE, SETTLE_MOST, setupServerChanges } from '../src/server-changes.js';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('files changed on disk', () => {
  let send: (method: string, params: unknown) => void = () => undefined;
  const listen = () => {
    setupServerChanges((listener) => {
      send = listener;
    });
  };

  it('count once they settle, in their worktree', () => {
    listen();
    send('lsp.changed', { worktree: '/a' });
    vi.advanceTimersByTime(SETTLE - 1);
    send('lsp.changed', { worktree: '/a' });
    send('index.progress', { worktree: '/b' });
    vi.advanceTimersByTime(SETTLE - 1);
    expect(changesIn('/a')).toBe(0);
    vi.advanceTimersByTime(1);
    expect([changesIn('/a'), changesIn('/b')]).toEqual([1, 0]);
    send('lsp.changed', { worktree: '/a' });
    vi.advanceTimersByTime(SETTLE);
    expect(changesIn('/a')).toBe(2);
  });

  it('count now and then while they keep coming, as in an install', () => {
    listen();
    for (let at = 0; at < SETTLE_MOST; at += 100) {
      expect(changesIn('/c')).toBe(0);
      send('lsp.changed', { worktree: '/c' });
      vi.advanceTimersByTime(100);
    }
    expect(changesIn('/c')).toBe(1);
  });
});
