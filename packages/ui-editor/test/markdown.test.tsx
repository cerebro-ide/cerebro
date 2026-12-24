import '@cerebro-ide/theme/themes.css';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import { tagHighlighter, tags } from '@lezer/highlight';
import { afterEach, describe, expect, it } from 'vitest';
import { drawMarkdown, gfmParser, type MarkdownStyle } from '../src/markdown.js';
import { MarkdownPreview, MarkdownText } from '../src/index.js';
import { headingLine, scrollFor, slug } from '../src/markdown-preview.js';

const style: MarkdownStyle = {
  highlighter: tagHighlighter([{ tag: tags.keyword, class: 'kw' }]),
  headings: true,
};

/** Markdown drawn as a page. */
function page(text: string, drawn: MarkdownStyle = style): HTMLElement {
  const body = document.createElement('div');
  const tree = gfmParser.parse(text);
  for (let child = tree.topNode.firstChild; child; child = child.nextSibling) {
    drawMarkdown(child, text, body, drawn);
  }
  return body;
}

describe('Markdown drawn as a page', () => {
  it('has headings of each level, or paragraphs set apart for a tooltip', () => {
    expect(page('# One\n\n### Three\n\nTwo\n---\n').innerHTML).toBe(
      '<h1>One</h1><h3>Three</h3><h2>Two</h2>',
    );
    expect(page('# One', { ...style, headings: false }).innerHTML).toBe(
      '<p class="cerebro-doc__heading">One</p>',
    );
  });

  it('has GitHub’s tables, strikethrough and task lists', () => {
    expect(page('| a | b |\n|---|---|\n| 1 | ~~x~~ |\n').innerHTML).toBe(
      '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><s>x</s></td></tr></table>',
    );
    const tasks = page('- [x] done\n- [ ] not\n');
    expect(
      [...tasks.querySelectorAll('input')].map((box) => [box.type, box.checked, box.disabled]),
    ).toEqual([
      ['checkbox', true, true],
      ['checkbox', false, true],
    ]);
    expect(tasks.querySelector('li')?.textContent).toBe(' done');
  });

  it('shows links in the link colour, a bare address too, and an image’s words', () => {
    const body = page('[site](https://a.b) and https://c.d, ![a cat](cat.png)');
    const links = [...body.querySelectorAll('.cerebro-doc__link')] as HTMLElement[];
    expect(links.map((link) => [link.textContent, link.title])).toEqual([
      ['site', 'https://a.b'],
      ['https://c.d', 'https://c.d'],
    ]);
    expect(body.textContent).toBe('site and https://c.d, a cat');
  });

  it('draws nothing for a link’s definition, as GitHub’s page', () => {
    expect(page('[x]: https://x.y "Title"\n\nText').innerHTML).toBe('<p>Text</p>');
  });

  it('gives a link by reference its definition’s address, wherever and however it’s written', () => {
    const body = page(
      '[full][The  Site], [the site][], [the site] and *[in it][THE SITE]*\n\n' +
        '> [the site]: https://a.b "Title"\n\n[the site]: https://late.r\n',
    );
    const links = [...body.querySelectorAll('.cerebro-doc__link')] as HTMLElement[];
    // The first definition is the one, as CommonMark has it.
    expect(links.map((link) => [link.textContent, link.title])).toEqual([
      ['full', 'https://a.b'],
      ['the site', 'https://a.b'],
      ['the site', 'https://a.b'],
      ['in it', 'https://a.b'],
    ]);
    expect(body.querySelector('p')?.textContent).toBe('full, the site, the site and in it');
  });

  it('shows a reference without a definition as the text it is, an image’s too', () => {
    const text = 'Ctrl+[ and Ctrl+], a[0], [x][y], [z][], ![no][where] and [an *em*]';
    const body = page(text);
    expect(body.querySelector('.cerebro-doc__link')).toBeNull();
    expect(body.innerHTML).toBe(`<p>${text.replace('*em*', '<em>em</em>')}</p>`);
    const loaded: string[] = [];
    const image = (address: string) => {
      loaded.push(address);
      return Promise.resolve(undefined);
    };
    expect(
      page('![no][where] ![a cat][cat]\n\n[cat]: cat.png', { ...style, image }).textContent,
    ).toBe('![no][where] a cat');
    expect(loaded).toEqual(['cat.png']);
  });

  it('opens a link’s address when it’s pressed, if it’s told how; not one without an address', () => {
    const opened: string[] = [];
    const body = page('[a](a.md) https://c.d [ref]()', {
      ...style,
      link: (to) => opened.push(to),
    });
    const links = [...body.querySelectorAll('.cerebro-doc__link')] as HTMLElement[];
    for (const link of links) link.click();
    expect(opened).toEqual(['a.md', 'https://c.d']);
    expect(links.map((link) => link.classList.contains('cerebro-doc__link--opens'))).toEqual([
      true,
      true,
      false,
    ]);
    const plain = page('[a](a.md)').querySelector('.cerebro-doc__link') as HTMLElement;
    expect(plain.classList.contains('cerebro-doc__link--opens')).toBe(false);
  });

  it('shows an image once its source comes, its words until then or without one', async () => {
    const asked: string[] = [];
    const image = (address: string) => {
      asked.push(address);
      if (address === 'gone.png') return Promise.reject(new Error('gone'));
      return Promise.resolve(address === 'cat.png' ? 'data:image/png;base64,AA==' : undefined);
    };
    const body = page('![a cat](cat.png) ![a dog](dog.png) ![gone](gone.png) ![ref]()', {
      ...style,
      image,
    });
    expect(body.textContent).toBe('a cat a dog gone ref');
    await expect.poll(() => body.querySelector('img')).not.toBeNull();
    const img = body.querySelector('img') as HTMLImageElement;
    expect([img.getAttribute('src'), img.alt]).toEqual(['data:image/png;base64,AA==', 'a cat']);
    expect(body.querySelectorAll('img')).toHaveLength(1);
    expect(body.textContent).toBe(' a dog gone ref');
    expect(asked).toEqual(['cat.png', 'dog.png', 'gone.png']);
  });

  it('highlights code in a language it knows', () => {
    const code = page('```ts\nconst a = 1;\n```').querySelector('pre') as HTMLElement;
    expect(code.querySelector('.kw')?.textContent).toBe('const');
  });
});

describe('a Markdown preview', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  it('draws the text as a page, again as it changes, its code in the editor’s colours', () => {
    const text = signal('# Title\n\n```ts\nconst a = 1;\n```\n');
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(() => <MarkdownPreview text={() => text.get()} />, container);
    dispose = () => {
      handle.dispose();
    };
    const root = (container.querySelector('.cerebro-markdown-preview') as HTMLElement)
      .shadowRoot as ShadowRoot;
    expect(root.querySelector('h1')?.textContent).toBe('Title');
    const keyword = root.querySelector('pre span') as HTMLElement;
    expect(keyword.textContent).toBe('const');
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--cerebro-syntax-keyword)';
    expect(getComputedStyle(keyword).color).toBe(getComputedStyle(probe).color);
    text.set('## Changed');
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('h2')?.textContent).toBe('Changed');
  });

  it('shows images from where it’s told', async () => {
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(
      () => (
        <MarkdownPreview
          text={() => '![dot](dot.png)'}
          image={() => Promise.resolve('data:image/png;base64,AA==')}
        />
      ),
      container,
    );
    dispose = () => {
      handle.dispose();
    };
    const root = (container.querySelector('.cerebro-markdown-preview') as HTMLElement)
      .shadowRoot as ShadowRoot;
    await expect.poll(() => root.querySelector('img')?.alt).toBe('dot');
  });
});

describe('a link in the preview', () => {
  it('names a heading by GitHub’s anchor', () => {
    expect(slug(' Hello, World! ')).toBe('hello-world');
    expect(slug('A tool’s window (2026-11-12)')).toBe('a-tools-window-2026-11-12');
    expect(slug('snake_case Über')).toBe('snake_case-über');
  });

  it('is found in the text by its line, as it reads, of whatever kind', () => {
    const text =
      '# One\n\n```\n# part\n```\n\n> ## `Part` *a* [b](c.md)\n\nPart\n====\n\n## Part\n';
    const at = (address: string) => headingLine(text, address);
    expect([at('one'), at('Part-a-b'), at('part'), at('gone')]).toEqual([0, 6, 8, undefined]);
    expect(headingLine('## Caf\u00e9', 'caf%C3%A9')).toBe(0);
  });

  it('goes to a heading of the page; else it’s opened as the page is told', () => {
    const opened: string[] = [];
    const parts = Array.from({ length: 30 }, (_, i) => `## Part ${String(i)}\n\nText.\n`);
    const text = `[part](#Part-20) [gone](#nowhere) [other](b.md#part-1)\n\n${parts.join('\n')}`;
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(
      () => <MarkdownPreview text={() => text} link={(to) => opened.push(to)} />,
      container,
    );
    const preview = container.querySelector('.cerebro-markdown-preview') as HTMLElement;
    preview.style.height = '300px';
    const root = preview.shadowRoot as ShadowRoot;
    const links = [...root.querySelectorAll('.cerebro-doc__link')] as HTMLElement[];
    (links[1] as HTMLElement).click();
    expect(preview.scrollTop).toBe(0);
    (links[0] as HTMLElement).click();
    const heading = [...root.querySelectorAll('h2')][20] as HTMLElement;
    expect(heading.getBoundingClientRect().top - preview.getBoundingClientRect().top).toBeCloseTo(
      0,
      0,
    );
    (links[2] as HTMLElement).click();
    expect(opened).toEqual(['b.md#part-1']);
    handle.dispose();
    container.remove();
  });

  it('goes to the heading it’s asked for, once it shows and when asked again', async () => {
    const parts = Array.from({ length: 30 }, (_, i) => `## Part ${String(i)}\n\nText.\n`);
    const heading = signal<string | undefined>('Part-20');
    const container = document.body.appendChild(document.createElement('div'));
    container.hidden = true;
    const handle = render(
      () => <MarkdownPreview text={() => parts.join('\n')} line={() => 0} heading={heading} />,
      container,
    );
    const preview = container.querySelector('.cerebro-markdown-preview') as HTMLElement;
    preview.style.height = '300px';
    const top = (part: number) => {
      const named = (preview.shadowRoot as ShadowRoot).querySelectorAll('h2')[part] as HTMLElement;
      return named.getBoundingClientRect().top - preview.getBoundingClientRect().top;
    };
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(heading.peek()).toBe('Part-20');
    container.hidden = false;
    await expect.poll(() => heading.peek()).toBeUndefined();
    expect(top(20)).toBeCloseTo(0, 0);
    heading.set('part-3');
    await expect.poll(() => heading.peek()).toBeUndefined();
    expect(top(3)).toBeCloseTo(0, 0);
    handle.dispose();
    container.remove();
  });

  it('goes to its headings without being told how to open other links', () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(() => <MarkdownPreview text={() => '[b](b.md)'} />, container);
    const root = (container.querySelector('.cerebro-markdown-preview') as HTMLElement)
      .shadowRoot as ShadowRoot;
    (root.querySelector('.cerebro-doc__link') as HTMLElement).click();
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
    handle.dispose();
    container.remove();
  });
});

describe('the preview following the editor', () => {
  it('scrolls to the block a line is in, as far into it as the line is into its lines', () => {
    const blocks = [
      { line: 2, top: 0 },
      { line: 4, top: 100 },
      { line: 10, top: 160 },
    ];
    const end = { line: Number.MAX_SAFE_INTEGER, top: 400 };
    expect(scrollFor(blocks, 0, end)).toBe(0);
    expect(scrollFor(blocks, 3, end)).toBe(50);
    expect(scrollFor(blocks, 7, end)).toBe(130);
    expect(scrollFor(blocks, 10, end)).toBe(160);
    expect(scrollFor(blocks, 40, end)).toBeCloseTo(160, 0);
    expect(
      scrollFor(
        [
          { line: 2, top: 0 },
          { line: 2, top: 30 },
        ],
        2,
        end,
      ),
    ).toBe(30);
  });

  it('shows the editor’s top line’s block at its top', () => {
    const line = signal(0);
    const parts = Array.from({ length: 40 }, (_, i) => `## Part ${String(i)}\n\nText.\n`);
    // A link's definition draws nothing: no block.
    const text = `[x]: https://x.y\n${parts.join('\n')}`;
    const container = document.body.appendChild(document.createElement('div'));
    container.style.cssText = 'position: fixed; left: 0; top: 0; width: 500px; height: 300px;';
    const handle = render(
      () => <MarkdownPreview text={() => text} line={() => line.get()} />,
      container,
    );
    const preview = container.querySelector('.cerebro-markdown-preview') as HTMLElement;
    preview.style.height = '300px';
    const root = preview.shadowRoot as ShadowRoot;
    // Part 10 starts at line 41: four lines a part, after the definition.
    line.set(41);
    const heading = [...root.querySelectorAll('h2')][10] as HTMLElement;
    expect(heading.getBoundingClientRect().top - preview.getBoundingClientRect().top).toBeCloseTo(
      0,
      0,
    );
    expect(preview.scrollTop).toBeGreaterThan(0);
    handle.dispose();
    container.remove();
  });
});

describe('a piece of Markdown', () => {
  it('is drawn as the preview draws a page, in place, its links opened as it’s told', () => {
    const opened: string[] = [];
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(
      () => (
        <>
          <MarkdownText
            text={'# Title\n\nSome **bold** [link](https://x.y)\n\n```ts\nconst a = 1;\n```'}
            link={(to) => opened.push(to)}
          />
          <MarkdownText text="Plain" />
        </>
      ),
      container,
    );
    const [first, second] = [
      ...container.querySelectorAll('.cerebro-markdown-text'),
    ] as HTMLElement[];
    const root = (first as HTMLElement).shadowRoot as ShadowRoot;
    expect(root.querySelector('h1')?.textContent).toBe('Title');
    expect(root.querySelector('strong')?.textContent).toBe('bold');
    expect(root.querySelector('pre')?.textContent).toBe('const a = 1;');
    // In place: no padding or scrolling of its own; its styles shared with the other pieces.
    const body = root.querySelector('.cerebro-markdown') as HTMLElement;
    expect(getComputedStyle(body).paddingLeft).toBe('0px');
    expect(getComputedStyle(first as HTMLElement).overflow).toBe('visible');
    const other = (second as HTMLElement).shadowRoot as ShadowRoot;
    expect(other.adoptedStyleSheets[0]).toBe(root.adoptedStyleSheets[0]);
    (root.querySelector('.cerebro-doc__link') as HTMLElement).click();
    expect(opened).toEqual(['https://x.y']);
    handle.dispose();
    container.remove();
  });

  it('has the code that names something as links, but for code in a link', async () => {
    const opened: string[] = [];
    const container = document.body.appendChild(document.createElement('div'));
    const handle = render(
      () => (
        <MarkdownText
          text="`a.ts`, `const` and [`b.ts`](https://x.y)"
          link={(to) => opened.push(to)}
          named={(code) =>
            Promise.resolve(
              code.endsWith('.ts')
                ? { title: `/r/${code}`, open: () => opened.push(code) }
                : undefined,
            )
          }
        />
      ),
      container,
    );
    const root = container.querySelector('.cerebro-markdown-text')?.shadowRoot as ShadowRoot;
    const codes = [...root.querySelectorAll('code')];
    await expect.poll(() => codes.map((code) => code.title)).toEqual(['/r/a.ts', '', '']);
    for (const code of codes) code.click();
    expect(opened).toEqual(['a.ts', 'https://x.y']);
    handle.dispose();
    container.remove();
  });
});
