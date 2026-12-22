// Says each failure as it happens, on the standard error: Vitest prints the errors at the run's end,
// which a job that runs out of time never reaches (measured: #515's Windows run, 2026-12-22, nine
// tests of commit.test failed and none said why).

import { afterEach } from 'vitest';
import { report } from './app.js';

afterEach(({ task }) => {
  for (const error of task.result?.errors ?? []) {
    report(`Failed: ${task.name}\n${error.stack ?? error.message}`);
  }
});
