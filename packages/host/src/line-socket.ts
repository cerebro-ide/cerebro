// A local socket (a named pipe on Windows) that takes a line from each client and answers it, after
// which the connection ends: askpass's questions and the agents' hooks. A line, not the client's
// end of the connection: on Windows, a named pipe closed for writing is closed both ways (measured:
// askpass's reply failed with EPIPE, and a hook's client went on 60 ms in, before the host was done
// with it).

import { rmSync } from 'node:fs';
import { createServer, type Server } from 'node:net';

/**
 * Listens on `path` for each client's line, without its `\n`, and ends the connection with what
 * `answer` gives for it.
 */
export function listenForLines(
  path: string,
  answer: (line: string) => Promise<string>,
  platform: NodeJS.Platform = process.platform,
): Server {
  const server = createServer((socket) => {
    let text = '';
    socket.setEncoding('utf8');
    // A client gone before its answer (its git killed): nobody to answer.
    socket.on('error', () => undefined);
    const read = (chunk: string) => {
      text += chunk;
      const end = text.indexOf('\n');
      if (end < 0) return;
      socket.off('data', read);
      void answer(text.slice(0, end)).then((reply) => socket.end(reply));
    };
    socket.on('data', read);
  });
  // A socket file left by a host that crashed would stop the server listening. (Windows' named
  // pipes go with their process.)
  if (platform !== 'win32') rmSync(path, { force: true });
  server.listen(path);
  // The host lives as long as its connection to the UI, not for the socket.
  server.unref();
  return server;
}
