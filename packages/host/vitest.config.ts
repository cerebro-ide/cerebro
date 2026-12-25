import { defineProject } from 'vitest/config';

export default defineProject({
  ssr: { resolve: { conditions: ['cerebro-source'] } },
  resolve: { conditions: ['cerebro-source'] },
  test: {
    name: 'host',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // As browser tests have by default; Node's default is 5 s. Tests that run many git commands took
    // 5.2 to 9.1 s in a full run (measured 2026-12-25); the stash test takes 0.4 s alone.
    testTimeout: 15_000,
  },
});
