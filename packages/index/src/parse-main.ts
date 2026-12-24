// The entry of a thread that parses (parsing.ts): files' contents in, what they define and name out.

import { parentPort } from 'node:worker_threads';
import { BlobIndex } from './blob-index.js';
import type { Source } from './parsing.js';
import { answerOn, type ThreadPort } from './thread.js';

const index = await BlobIndex.create();
answerOn(parentPort as ThreadPort, (sources: Source[]) =>
  sources.map(({ text, language }) => index.parse(text, language)),
);
