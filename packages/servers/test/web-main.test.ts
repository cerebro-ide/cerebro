import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

const web = vi.hoisted(() => ({ serveWeb: vi.fn() }));
vi.mock('../src/web.js', () => web);

it('serves over stdio', async () => {
  await import('../src/web-main.js');
  expect(web.serveWeb).toHaveBeenCalledWith(process.stdin, process.stdout);
});

it('starts in Node as it is, which finds fewer of a library’s names than Vitest', async () => {
  // The source, its imports of `.js` being the `.ts` beside it.
  const hooks = `import { registerHooks } from 'node:module';
    registerHooks({ resolve: (name, context, next) => next(
      name.startsWith('./') && context.parentURL?.endsWith('.ts') ? name.replace(/js$/, 'ts') : name,
      context,
    ) });`;
  const entry = fileURLToPath(new URL('../src/web-main.ts', import.meta.url));
  const server = spawn(process.execPath, [
    '--import',
    `data:text/javascript,${encodeURIComponent(hooks)}`,
    entry,
  ]);
  try {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { processId: null, rootUri: null, capabilities: {} },
    });
    server.stdin.write(`Content-Length: ${String(body.length)}\r\n\r\n${body}`);
    let said = '';
    await new Promise<void>((resolve) => {
      const hear = (data: Buffer) => {
        said += data.toString();
        if (said.includes('hoverProvider')) resolve();
      };
      server.stdout.on('data', hear);
      server.stderr.on('data', hear);
      server.on('exit', () => {
        resolve();
      });
    });
    expect(said).toContain('"hoverProvider":true');
  } finally {
    server.kill();
  }
}, 30_000);
