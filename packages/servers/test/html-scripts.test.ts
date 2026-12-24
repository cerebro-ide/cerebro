import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptsIn } from '../src/html-scripts.js';
import { webServer } from '../src/index.js';

/** Where `what` is in a page, as a place. */
const place = (page: string, what: string) => {
  const before = page.slice(0, page.indexOf(what)).split('\n');
  return { line: before.length - 1, column: (before.at(-1) as string).length };
};

describe('scriptsIn', () => {
  it('has a page’s scripts and handlers at their places, all else blank', () => {
    const page =
      '<p title="x">é</p>\r\n<script>let a = 1</script><script>let b</script>\n<a onclick="go(a)" ONKEYUP=\'b\'>go</a>\n';
    const found = scriptsIn(page);
    expect(found?.text).toBe(
      '                  \r\n        let a = 1;                let b;        \n          ;{go(a)}        ;{b}\nexport{}',
    );
    for (const what of ['let a', 'let b', 'go(a)', "b'>"]) {
      expect(found?.has(place(page, what))).toBe(true);
    }
    for (const what of ['title', '<script', 'onclick', 'go</a>']) {
      expect(found?.has(place(page, what))).toBe(false);
    }
  });

  it('leaves out what isn’t a browser’s script, or isn’t yet', () => {
    for (const type of ['application/json', 'importmap', 'text/x-template', 'text/babel']) {
      expect(scriptsIn(`<script type="${type}">{}</script>`)).toBeUndefined();
    }
    for (const type of ['', 'module', 'text/javascript', 'application/x-javascript']) {
      expect(scriptsIn(`<script type="${type}">a</script>`)).toBeDefined();
    }
    for (const script of ['{{ data }}', '{% if x %}', '<?php ?>', '<%= x %>', '<!--\na()\n-->']) {
      expect(scriptsIn(`<script>${script}</script>`)).toBeUndefined();
    }
    expect(scriptsIn('<a onclick="a &amp;&amp; b">x</a><a onclick=go()>x</a>')).toBeUndefined();
    expect(scriptsIn('<p>No script</p>')).toBeUndefined();
  });

  it('shows the problems that are the page’s, not those of how it’s given', () => {
    const page = '<script>let a, old</script>\n<a onclick="old(event); return false">x</a>';
    const problem = (what: string, more: object = {}) => {
      const from = place(page, what);
      const to = { ...from, column: from.column + (/^\w+/.exec(what)?.[0].length ?? 0) };
      return { from, to, unused: false, deprecated: false, ...more };
    };
    const shows = (...of: Parameters<typeof problem>) => scriptsIn(page)?.shows(problem(...of));
    expect(shows('let a')).toBe(true);
    // Another script may use it.
    expect(shows('a, old', { unused: true })).toBe(false);
    expect(shows('old</', { deprecated: true })).toBe(true);
    // A handler is a function's body, with its event.
    expect(shows('return', { code: '1108' })).toBe(false);
    expect(shows('return', { code: '1109' })).toBe(true);
    expect(shows('event', { deprecated: true })).toBe(false);
    expect(shows('old(', { deprecated: true })).toBe(true);
    expect(shows('</script>\n')).toBe(true);
    expect(shows('onclick')).toBe(false);
    // A module's names are its own.
    const module = '<script type="module">let a</script>';
    const unused = { ...problem('let a'), unused: true };
    const from = place(module, 'let a');
    expect(scriptsIn(module)?.shows({ ...unused, from, to: from })).toBe(true);
  });
});

it('is asked for of pages alone', async () => {
  const { embeds } = webServer();
  expect(embeds).toMatchObject({ server: 'typescript', languageId: 'javascript' });
  expect(await embeds?.in('/a.htm', '<script>a</script>')).toBeDefined();
  expect(await embeds?.in('/a.css', 'a {}')).toBeUndefined();
});

it('imports the scripts a page loads that are there, after its own', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cerebro-html-scripts-'));
  try {
    mkdirSync(join(root, 'site/pages'), { recursive: true });
    for (const name of ['site/app.js', 'site/pages/it’s.js', 'site/pages/not.js']) {
      writeFileSync(join(root, name), '');
    }
    const found = await webServer().embeds?.in(
      join(root, 'site/pages/a.html'),
      '<script src="it’s.js?v=1"></script><script src=/app.js></script><a href="not.js">x</a>' +
        '<script src="gone.js"></script><script src="https://a.b/c.js"></script><script>a</script>',
    );
    expect(found?.text.trim()).toBe('a;\nexport{};import "./it’s.js";import "./../app.js"');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
