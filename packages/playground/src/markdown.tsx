// A Markdown file's editor: its text and its preview (`previewed-editor.tsx`), the images and the links
// in it.

import { signal, type Signal } from '@cerebro-ide/reactive';
import { headingLine, MarkdownPreview } from '@cerebro-ide/ui-editor';
import { hostFor, worktreeHolding } from './environments.js';
import { imageType, isSvg } from './images.js';
import { layoutOf, PreviewedEditor } from './previewed-editor.js';

/** Whether a file is Markdown, as the editor's languages say (`.md`). */
export function isMarkdown(path: string): boolean {
  return /\.md$/i.test(path);
}

/** The media types of the images a preview shows: the image viewer's, and SVG, safe in an image. */
function imageMedia(path: string): string | undefined {
  return isSvg(path) ? 'image/svg+xml' : imageType(path);
}

/**
 * The file a link's or an image's address names, without its query or anchor: beside the Markdown file by a
 * relative path, `..` and `.` resolved, or from its worktree's root (`/a.png`), as GitHub's. None for
 * an address on the web, or the page's own anchor (`#part`).
 */
export function localPath(file: string, address: string): string | undefined {
  const path = decodeURI(address.replace(/[?#].*$/, ''));
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path === '') return undefined;
  const root = path.startsWith('/') ? worktreeHolding(file) : undefined;
  const parts = root === undefined ? file.split('/').slice(0, -1) : root.split('/');
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/**
 * Opens a web link's page (`http:`, `https:`) in the system's browser, as IntelliJ's `BrowserUtil`,
 * in the app; returns whether `address` is one. In a browser, nothing opens: following it would
 * replace the page.
 */
export function browse(address: string): boolean {
  if (!/^https?:\/\//i.test(address)) return false;
  window.cerebro?.shell.browse(address);
  return true;
}

/** The image an image's address names, as `localPath`: none for one that isn't one. */
export function imagePath(file: string, address: string): string | undefined {
  const path = localPath(file, address);
  return path !== undefined && imageMedia(path) ? path : undefined;
}

/**
 * Loads a Markdown file's images, as `data:` URLs (the page's policy allows no other): its own,
 * read through the host once each; a `data:` image as it is.
 */
export function imageLoader(
  file: string,
  read: (path: string) => Promise<string>,
): (address: string) => Promise<string | undefined> {
  const loaded = new Map<string, Promise<string | undefined>>();
  return (address) => {
    if (/^data:image\//i.test(address)) return Promise.resolve(address);
    const path = imagePath(file, address);
    if (path === undefined) return Promise.resolve(undefined);
    let image = loaded.get(path);
    if (!image) {
      image = read(path).then(
        (data) => `data:${imageMedia(path) as string};base64,${data}`,
        () => undefined,
      );
      loaded.set(path, image);
    }
    return image;
  };
}

/** A file's bytes, as base64, through its host. */
async function readBytes(path: string): Promise<string> {
  const host = hostFor(path);
  if (!host) throw new Error('Files are read in the desktop app');
  const { data } = (await host.request('fs.readBytes', { path })) as { data: string };
  return data;
}

/** The heading each file's preview is to go to, by its path: a link's to it from another file. */
const headings = new Map<string, Signal<string | undefined>>();
function headingOf(path: string): Signal<string | undefined> {
  const heading = headings.get(path) ?? signal<string | undefined>(undefined);
  headings.set(path, heading);
  return heading;
}

const tabOf = (path: string) => ({ id: path, title: path.split('/').at(-1) as string });

/** A Markdown file's text and its preview, as its layout says. */
export function MarkdownEditor(props: {
  path: string;
  editor: Node;
  text: () => string;
  /** The editor's top line, which the preview follows. Read reactively. */
  line: () => number;
  /** Opens a file a link names, in a tab. */
  open: (tab: { id: string; title: string }) => void;
  /** Opens a file at a place. */
  openAt: (at: { path: string; line: number; column: number }) => void;
  /** A file's text, as it's edited; none where it can't be read. */
  textOf: (path: string) => Promise<string | undefined>;
}): Node {
  const image = imageLoader(props.path, readBytes);
  const openHeading = async (path: string, anchor: string) => {
    const text = await props.textOf(path);
    const line = text === undefined ? undefined : headingLine(text, anchor);
    if (line === undefined) props.open(tabOf(path));
    else props.openAt({ path, line, column: 0 });
  };
  // A web link's page opens in the browser, a file in a tab, at the heading the link names, in its
  // preview where that shows, else in its text; any other link, nothing.
  const link = (address: string) => {
    if (browse(address)) return;
    const path = localPath(props.path, address);
    if (path === undefined) return;
    const anchor = /#(.+)$/.exec(address)?.[1];
    if (isMarkdown(path) && anchor !== undefined) {
      if (layoutOf(path) === 'editor') {
        void openHeading(path, anchor);
        return;
      }
      headingOf(path).set(anchor);
    }
    props.open(tabOf(path));
  };
  return (
    <PreviewedEditor
      path={props.path}
      editor={props.editor}
      preview={() => (
        <MarkdownPreview
          text={props.text}
          line={props.line}
          heading={headingOf(props.path)}
          image={image}
          link={link}
        />
      )}
    />
  );
}
