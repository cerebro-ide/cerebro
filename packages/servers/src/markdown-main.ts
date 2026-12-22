// The entry of Cerebro's own server for Markdown (markdown.ts), as the host starts it: LSP on stdin
// and stdout.

import { serveMarkdown } from './markdown.js';

serveMarkdown(process.stdin, process.stdout);
