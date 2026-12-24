// The entry of the index's thread (index-thread.ts).

import { parentPort, workerData } from 'node:worker_threads';
import type { ThreadPort } from '@cerebro-ide/index';
import { serveIndex, type IndexOptions } from './index-thread.js';

serveIndex(parentPort as ThreadPort, workerData as IndexOptions);
