import { defineProject } from 'vitest/config';

export default defineProject({
  ssr: { resolve: { conditions: ['cerebro-source'] } },
  resolve: { conditions: ['cerebro-source'] },
  test: {
    name: 'layout',
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // As browser tests have by default; Node's default is 5 s. The random test took 7.2 s in a full
    // run (measured 2026-12-25).
    testTimeout: 15_000,
  },
});
