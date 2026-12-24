import { CommandRegistry, Keymap, MenuRegistry } from '@cerebro-ide/commands';
import { render } from '@cerebro-ide/jsx';
import { signal } from '@cerebro-ide/reactive';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { reloadAll, setupSaving } from '../src/documents.js';
import { useProjects } from '../src/environments.js';
import {
  ImageTab,
  isImage,
  isSvg,
  RepositoryImage,
  setupImages,
  SvgEditor,
} from '../src/images.js';
import { focusing } from '../src/navigation.js';
import { chooseLayout } from '../src/previewed-editor.js';
import { FakeHost, project } from './fakes.js';

/** A 100x50 PNG, in base64, as the host gives a file's bytes. */
const pngOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.toDataURL('image/png').split(',')[1] as string;
};
const PNG = pngOf(100, 50);
const PNG_SIZE = atob(PNG).length;

/** The files written since the start: their bytes, or why they can't be read. */
const disk = new Map<string, string | Error>();
const host = new FakeHost({
  'fs.readBytes': ({ path, unless }: { path: string; unless?: string }) => {
    const data = disk.get(path) ?? (path.endsWith('bad.png') ? new Error('it’s gone') : PNG);
    if (data instanceof Error) throw data;
    return data === unless ? null : { data, stamp: data };
  },
  'git.fileAt': ({ hash }: { hash: string }) => {
    if (hash === 'bad') throw new Error('no such commit');
    return hash === 'before' ? null : { data: PNG };
  },
  'fs.exists': ({ path }: { path: string }) => !path.endsWith('deleted.png'),
});
const closed: string[] = [];
const commands = new CommandRegistry();
const services: MenuServices = { commands, menus: new MenuRegistry(), keymap: new Keymap('other') };

beforeAll(() => {
  setupImages(services);
  setupSaving(
    () => undefined,
    () => Promise.resolve(),
    (path) => closed.push(path),
    () => undefined,
    () => '\n',
  );
  useProjects([project('/r', host), project('/s', undefined)]);
});

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  disk.clear();
  localStorage.removeItem('cerebro.images');
  vi.restoreAllMocks();
});

function mount(path = '/r/a.png', withServices = services) {
  show(() => <ImageTab path={path} services={withServices} />);
}

/** Shows an image's tab in an area of its own. */
function show(tab: () => Node) {
  const box = document.createElement('div');
  box.style.height = '400px';
  box.style.width = '600px';
  document.body.append(box);
  const handle = render(tab, box);
  dispose = () => {
    handle.dispose();
  };
}

const button = (command: string) =>
  document.querySelector(`[data-command="${command}"]`) as HTMLButtonElement;
const info = () => document.querySelector('.playground-image__info')?.textContent;
const img = () => document.querySelector('.cerebro-image__img') as HTMLImageElement;
const viewer = () => document.querySelector('.cerebro-image') as HTMLElement;
const loaded = () => expect.poll(info).toBe(`100x50 PNG (32-bit color) ${String(PNG_SIZE)} B`);

describe('images', () => {
  it('are the files the page can show, by extension; an SVG’s text, with a preview', () => {
    expect(isImage('/r/a.PNG')).toBe(true);
    expect(isImage('/r/photo.jpeg')).toBe(true);
    expect(isImage('/r/icon.svg')).toBe(false);
    expect(isSvg('/r/icon.SVG')).toBe(true);
    expect(isSvg('/r/svg')).toBe(false);
    expect(isImage('/r/png')).toBe(false);
    // Named so, with no extension.
    expect(isImage('png')).toBe(false);
    expect(isImage('constructor')).toBe(false);
  });
});

describe('an image’s tab', () => {
  it('shows the image, fitted, with its line at the toolbar’s right', async () => {
    mount();
    expect(document.querySelector('.playground-code__note')?.textContent).toBe('Loading…');
    await loaded();
    // Small: enlarged to about 128 pixels, as IntelliJ's.
    expect(img().width).toBe(200);
    expect(host.params('fs.readBytes')).toContainEqual({ path: '/r/a.png' });
  });

  it('zooms from its toolbar, which leaves the keyboard with the image', async () => {
    mount();
    await loaded();
    viewer().focus();
    expect(button('image.fit').disabled).toBe(true);
    await userEvent.click(button('image.zoomOut'));
    expect(img().width).toBe(100);
    expect(document.activeElement).toBe(viewer());
    await userEvent.click(button('image.zoomIn'));
    await userEvent.click(button('image.zoomIn'));
    expect(img().width).toBe(400);
    await userEvent.click(button('image.actualSize'));
    expect(img().width).toBe(100);
    expect(button('image.actualSize').disabled).toBe(true);
    await userEvent.click(button('image.fit'));
    expect(img().width).toBe(200);
  });

  it('runs its commands for the image with the keyboard, and none without', async () => {
    mount();
    await loaded();
    expect(commands.isEnabled('image.zoomIn')).toBe(false);
    expect(commands.isChecked('image.toggleGrid')).toBe(false);
    expect(commands.get('image.toggleGrid')?.text?.(undefined)).toBe('Grid');
    viewer().focus();
    commands.execute('image.zoomIn');
    expect(img().width).toBe(400);
    commands.execute('image.toggleGrid');
    expect(commands.isChecked('image.toggleGrid')).toBe(true);
    expect(commands.get('image.toggleGrid')?.text?.(undefined)).toBe('Hide Grid');
    expect(document.querySelector('.cerebro-image__grid')).not.toBeNull();
  });

  it('makes the chessboard and grid the default for images opened next', async () => {
    mount();
    await loaded();
    const chessboard = button('image.toggleChessboard');
    expect(chessboard.getAttribute('aria-label')).toBe('Show Chessboard');
    await userEvent.click(chessboard);
    expect(chessboard.getAttribute('aria-pressed')).toBe('true');
    expect(chessboard.getAttribute('aria-label')).toBe('Hide Chessboard');
    dispose?.();
    document.body.replaceChildren();
    mount('/r/b.png');
    await loaded();
    expect(button('image.toggleChessboard').getAttribute('aria-pressed')).toBe('true');
    expect(button('image.toggleGrid').getAttribute('aria-pressed')).toBe('false');
  });

  it('starts without them, as IntelliJ, when the defaults can’t be read or kept', async () => {
    localStorage.setItem('cerebro.images', 'not JSON');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    mount();
    await loaded();
    await userEvent.click(button('image.toggleGrid'));
    expect(button('image.toggleGrid').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows each command’s shortcut in its tooltip, from the keymap', async () => {
    const keymap = new Keymap('other');
    keymap.bindDefault("Ctrl+'", 'image.toggleGrid');
    mount('/r/a.png', { ...services, keymap });
    await loaded();
    await userEvent.hover(button('image.toggleGrid'));
    await expect
      .poll(() => document.querySelector('.cerebro-tooltip__shortcut')?.textContent)
      .toBe("Ctrl+'");
  });

  it('takes the keyboard when opened from a list', async () => {
    mount();
    focusing.set('/r/a.png', {});
    await loaded();
    await expect.poll(() => document.activeElement).toBe(viewer());
    focusing.delete('/r/a.png');
  });

  it('says why an image can’t be read, and that it shows in the app alone', async () => {
    mount('/r/bad.png');
    await expect
      .poll(() => document.querySelector('.playground-code__note')?.textContent)
      .toBe('Can’t open /r/bad.png: it’s gone');
    // Nothing to give the keyboard to.
    focusing.set('/r/bad.png', {});
    dispose?.();
    focusing.delete('/r/bad.png');
    mount('/s/a.png');
    expect(document.querySelector('.playground-code__note')?.textContent).toBe(
      'Images show in the desktop app.',
    );
  });

  it('is read again as the open files are, its zoom and the keyboard kept', async () => {
    mount();
    await loaded();
    viewer().focus();
    const [shown, picture] = [viewer(), img()];
    await reloadAll();
    // Not written: nothing sent, nothing changed.
    expect(host.params('fs.readBytes').at(-1)).toEqual({ path: '/r/a.png', unless: PNG });
    await userEvent.click(button('image.zoomIn'));
    disk.set('/r/a.png', pngOf(60, 40));
    // Asked twice at once: read once.
    const before = host.params('fs.readBytes').length;
    await Promise.all([reloadAll(), reloadAll()]);
    expect(host.params('fs.readBytes')).toHaveLength(before + 1);
    await expect.poll(info).toMatch(/^60x40 PNG /);
    expect(img().width).toBe(240);
    expect(img()).toBe(picture);
    expect(document.activeElement).toBe(shown);
  });

  it('shows again once it can be read, after one half written or unreadable', async () => {
    disk.set('/r/bad.png', new Error('locked'));
    mount('/r/bad.png');
    await expect
      .poll(() => document.querySelector('.playground-code__note')?.textContent)
      .toBe('Can’t open /r/bad.png: locked');
    disk.set('/r/bad.png', btoa('half'));
    await reloadAll();
    await expect
      .poll(() => document.querySelector('.cerebro-image__error')?.textContent)
      .toBe('Image not loaded');
    disk.set('/r/bad.png', PNG);
    await reloadAll();
    await loaded();
    expect(document.querySelector('.cerebro-image__error')).toBeNull();
    // Unreadable now: it keeps what it shows.
    disk.set('/r/bad.png', new Error('locked'));
    await reloadAll();
    expect(info()).toMatch(/^100x50 PNG /);
    expect(closed).toEqual([]);
  });

  it('closes when its file’s deleted, and isn’t read once closed', async () => {
    mount('/r/deleted.png');
    await loaded();
    disk.set('/r/deleted.png', new Error('it’s gone'));
    await reloadAll();
    expect(closed).toEqual(['/r/deleted.png']);
    dispose?.();
    dispose = undefined;
    const before = host.params('fs.readBytes').length;
    await reloadAll();
    expect(host.params('fs.readBytes')).toHaveLength(before);
  });
});

describe('an SVG', () => {
  const svg = (width: number, inside = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="50">${inside}</svg>`;
  /** An SVG's tab, its text in a signal. */
  const open = (first: string) => {
    const text = signal(first);
    show(() => (
      <SvgEditor
        path="/r/icon.svg"
        editor={<p class="test-text">text</p>}
        text={() => text.get()}
        services={services}
      />
    ));
    return text;
  };
  const size = (text: string) => String(new TextEncoder().encode(text).length);

  it('shows its text beside what it draws, as it’s typed, zoomed as it was', async () => {
    chooseLayout('/r/icon.svg', 'preview');
    chooseLayout('/r/icon.svg', 'split');
    const first = svg(200, '<!-- é # % -->');
    const text = open(first);
    await expect.poll(info).toBe(`200x50 SVG ${size(first)} B`);
    expect(document.querySelector('.test-text')?.textContent).toBe('text');
    await userEvent.click(button('image.zoomIn'));
    // Half typed: what it drew stays.
    text.set(svg(300).replace('</svg>', '<rect'));
    expect(info()).toBe(`200x50 SVG ${size(first)} B`);
    text.set(svg(300));
    await expect.poll(info).toBe(`300x50 SVG ${size(svg(300))} B`);
    expect(img().width).toBe(600);
    // Its text alone, and back: as it was looked at.
    chooseLayout('/r/icon.svg', 'editor');
    expect(document.querySelector('.playground-image')).toBeNull();
    chooseLayout('/r/icon.svg', 'preview');
    await expect.poll(() => img().width).toBe(600);
  });

  it('is its viewBox’s size, without one of its own', async () => {
    chooseLayout('/r/icon.svg', 'preview');
    const boxed = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24,16"/>';
    const text = open(boxed);
    await expect.poll(info).toBe(`24x16 SVG ${size(boxed)} B`);
    const wide = boxed.replace('viewBox', 'width="48" viewBox');
    text.set(wide);
    await expect.poll(info).toBe(`48x32 SVG ${size(wide)} B`);
  });

  it('says so where its text draws nothing, until it does', async () => {
    chooseLayout('/r/icon.svg', 'preview');
    const text = open('<svg');
    await expect
      .poll(() => document.querySelector('.cerebro-image__error')?.textContent)
      .toBe('Image not loaded');
    text.set(svg(100));
    await expect.poll(info).toBe(`100x50 SVG ${size(svg(100))} B`);
  });
});

describe('an image at a commit', () => {
  const at = (hash: string) => {
    const tab = `rev@${hash}:img/a.png`;
    show(() => (
      <RepositoryImage
        host={host}
        worktree="/r"
        path="img/a.png"
        hash={hash}
        tab={tab}
        services={services}
      />
    ));
    return tab;
  };
  const note = () => document.querySelector('.playground-code__note')?.textContent;

  it('is shown as a file’s, with its toolbar, and takes the keyboard from a list', async () => {
    const tab = at('c0ffee');
    focusing.set(tab, {});
    await loaded();
    expect(host.params('git.fileAt')).toEqual([
      { path: '/r', hash: 'c0ffee', file: 'img/a.png', bytes: true },
    ]);
    await expect.poll(() => document.activeElement).toBe(viewer());
    focusing.delete(tab);
    commands.execute('image.zoomIn');
    expect(img().width).toBe(400);
  });

  it('says why it can’t be shown', async () => {
    at('before');
    await expect.poll(note).toBe('Can’t open img/a.png: it isn’t in before');
    dispose?.();
    document.body.replaceChildren();
    at('bad');
    await expect.poll(note).toBe('Can’t open img/a.png: no such commit');
  });

  it('shows in the app alone', () => {
    show(() => (
      <RepositoryImage
        host={undefined}
        worktree="/r"
        path="a.png"
        hash="c0ffee"
        tab="rev@c0ffee:a.png"
        services={services}
      />
    ));
    expect(note()).toBe('Images show in the desktop app.');
  });
});
