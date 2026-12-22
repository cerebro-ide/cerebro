import { expect, it, vi } from 'vitest';

const markdown = vi.hoisted(() => ({ serveMarkdown: vi.fn() }));
vi.mock('../src/markdown.js', () => markdown);

it('serves over stdio', async () => {
  await import('../src/markdown-main.js');
  expect(markdown.serveMarkdown).toHaveBeenCalledWith(process.stdin, process.stdout);
});
