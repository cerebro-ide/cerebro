// Images open in an image viewer (`ui-image`), as IntelliJ's image editor: its toolbar above them
// (Images.EditorToolbar: Transparency Chessboard and Grid, then Zoom In, Zoom Out, Actual Size and
// Fit Zoom to Window) and, at its right, the image's line ("800x600 PNG (32-bit color) 41.44 kB").
// Turning the chessboard or the grid on or off makes it the default for images opened after, as
// IntelliJ's toggles do; kept in the browser's storage.
//
// The files that open so: the formats the page can show (a claim: IntelliJ's are ImageIO's). An SVG
// opens as text, with the viewer as its preview (`previewed-editor.tsx`), as IntelliJ's does.

import { formatSequence } from '@cerebro-ide/commands';
import { onCleanup } from '@cerebro-ide/jsx';
import { computed, effect, signal } from '@cerebro-ide/reactive';
import {
  imageFormat,
  imageInfo,
  ImageView,
  ImageViewer,
  type ImageFormat,
} from '@cerebro-ide/ui-image';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { ToolbarButton } from '@cerebro-ide/ui-toolbar';
import { deleted, readWithDocuments } from './documents.js';
import { hostFor, type Host } from './environments.js';
import { icon } from './icons.js';
import { focusing } from './navigation.js';
import { PreviewedEditor } from './previewed-editor.js';

/** The image files, by extension, and their media types. */
const TYPES = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['bmp', 'image/bmp'],
  ['webp', 'image/webp'],
  ['ico', 'image/x-icon'],
  ['avif', 'image/avif'],
]);

/** An image file's media type; undefined for a file that isn't one. */
export const imageType = (path: string): string | undefined =>
  TYPES.get(/\.([^.]+)$/.exec(path)?.[1]?.toLowerCase() ?? '');

/** Whether a file opens in the image viewer. */
export const isImage = (path: string): boolean => imageType(path) !== undefined;

/** Whether a file is an SVG: text, shown as an image beside it. */
export const isSvg = (path: string): boolean => /\.svg$/i.test(path);

/** The chessboard and grid for images opened next. */
const DEFAULTS_KEY = 'cerebro.images';

function readDefaults(): { chessboard: boolean; grid: boolean } {
  try {
    const stored = JSON.parse(localStorage.getItem(DEFAULTS_KEY) ?? '{}') as Record<
      string,
      unknown
    >;
    return { chessboard: stored.chessboard === true, grid: stored.grid === true };
  } catch {
    return { chessboard: false, grid: false };
  }
}

function saveDefaults(view: ImageView): void {
  try {
    localStorage.setItem(
      DEFAULTS_KEY,
      JSON.stringify({ chessboard: view.chessboard, grid: view.grid }),
    );
  } catch {
    // Not kept: images opened next start as before.
  }
}

/** Each viewer's view, by its element, for a shortcut pressed in it. */
const views = new WeakMap<Element, ImageView>();

/** The view a command acts on: its toolbar's, or the viewer with the keyboard's. */
function viewOf(context: unknown): ImageView | undefined {
  if (context instanceof ImageView) return context;
  const viewer = document.activeElement?.closest('.playground-image');
  return viewer ? views.get(viewer) : undefined;
}

/** The toolbar's commands, in its order. */
const COMMANDS: {
  id: string;
  label: string;
  icon: string;
  run: (view: ImageView) => void;
  enabled?: (view: ImageView) => boolean;
  checked?: (view: ImageView) => boolean;
  text?: (view: ImageView) => string;
}[] = [
  {
    id: 'image.toggleChessboard',
    label: 'Transparency Chessboard',
    icon: 'chessboard',
    run: (view) => {
      view.toggleChessboard();
      saveDefaults(view);
    },
    checked: (view) => view.chessboard,
    text: (view) => (view.chessboard ? 'Hide Chessboard' : 'Show Chessboard'),
  },
  {
    id: 'image.toggleGrid',
    label: 'Grid',
    icon: 'grid',
    run: (view) => {
      view.toggleGrid();
      saveDefaults(view);
    },
    checked: (view) => view.grid,
    text: (view) => (view.grid ? 'Hide Grid' : 'Show Grid'),
  },
  {
    id: 'image.zoomIn',
    label: 'Zoom In',
    icon: 'zoomIn',
    run: (view) => {
      view.zoomIn();
    },
    enabled: (view) => view.canZoomIn,
  },
  {
    id: 'image.zoomOut',
    label: 'Zoom Out',
    icon: 'zoomOut',
    run: (view) => {
      view.zoomOut();
    },
    enabled: (view) => view.canZoomOut,
  },
  {
    id: 'image.actualSize',
    label: 'Actual Size',
    icon: 'actualSize',
    run: (view) => {
      view.actualSize();
    },
    enabled: (view) => view.loaded && view.zoom !== 1,
  },
  {
    id: 'image.fit',
    label: 'Fit Zoom to Window',
    icon: 'fit',
    run: (view) => {
      view.fit();
    },
    enabled: (view) => view.loaded && view.zoomChanged,
  },
];

/** The image viewer's commands; their keys are the keymaps'. */
export function setupImages(services: MenuServices): void {
  for (const command of COMMANDS) {
    const { run, enabled, checked, text } = command;
    services.commands.register({
      id: command.id,
      label: command.label,
      icon: command.icon,
      run: (context) => {
        // Enabled: there's a view.
        run(viewOf(context) as ImageView);
      },
      enabled: (context) => {
        const view = viewOf(context);
        return view !== undefined && (enabled?.(view) ?? true);
      },
      ...(checked
        ? {
            checked: (context: unknown) => {
              const view = viewOf(context);
              return view !== undefined && checked(view);
            },
          }
        : {}),
      ...(text
        ? {
            text: (context: unknown) => {
              const view = viewOf(context);
              return view ? text(view) : command.label;
            },
          }
        : {}),
    });
  }
}

interface Content {
  src: string;
  info: (view: ImageView) => string;
}

/** An image being shown: what's read of it, and how it's looked at. */
class Showing {
  readonly view = new ImageView(readDefaults());
  readonly content = signal<Content | undefined>(undefined);
  /** Why it couldn't be read. */
  readonly failure = signal<string | undefined>(undefined);
  /** Whether there's an image to show: one read again changes it in place. */
  readonly shown = computed(() => this.content.get() !== undefined);

  constructor(readonly path: string) {}

  /** Shows these bytes, in base64. */
  show(data: string): void {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const src = `data:${imageType(this.path) as string};base64,${data}`;
    this.set(src, imageFormat(bytes), bytes.length);
  }

  /** Shows an SVG's text; what's shown stays while the text isn't XML, as while a tag's typed. */
  showSvg(text: string): void {
    const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
    if (this.shown.peek() && parsed.querySelector('parsererror')) return;
    // One without a size is its `viewBox`'s: the browser would make it 150 pixels high.
    const root = parsed.documentElement;
    const [, , width, height] = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/);
    const sized = root.hasAttribute('width') || root.hasAttribute('height');
    if (!sized && width !== undefined && height !== undefined) {
      root.setAttribute('width', width);
      root.setAttribute('height', height);
    }
    // In an image it can't run scripts, nor load anything.
    const drawn = new XMLSerializer().serializeToString(parsed);
    const src = `data:image/svg+xml,${encodeURIComponent(drawn)}`;
    this.set(src, { format: 'SVG' }, new TextEncoder().encode(text).length);
  }

  private set(src: string, format: ImageFormat | undefined, size: number): void {
    this.content.set({ src, info: (view) => imageInfo(view, format, size) });
    this.view.retry();
  }
}

/**
 * An image file's tab. It's read again when the open text files are, as an agent may write it while
 * it's looked at: the zoom, the scroll and the keyboard stay as they are.
 */
export function ImageTab(props: { path: string; services: MenuServices }): Node {
  const { path, services } = props;
  const host = hostFor(path);
  if (!host) return <p class="playground-code__note">Images show in the desktop app.</p>;
  const image = new Showing(path);
  let stamp: string | undefined;
  let reading = false;
  const read = async () => {
    // Asked again while it's read: the next time, at most 2 seconds later, reads what's new.
    if (reading) return;
    reading = true;
    try {
      const result = (await host.request('fs.readBytes', {
        path,
        ...(stamp === undefined ? {} : { unless: stamp }),
      })) as { data: string; stamp: string } | null;
      if (!result) return;
      stamp = result.stamp;
      image.show(result.data);
    } catch (error) {
      // Deleted while it's shown, its tabs closed; or unreadable now: it keeps what it shows.
      if (!image.shown.peek() || !(await deleted(path))) {
        image.failure.set((error as Error).message);
      }
    } finally {
      reading = false;
    }
  };
  onCleanup(readWithDocuments(read));
  void read();
  return <ImagePane image={image} tab={path} services={services} />;
}

/** An SVG file's text and what it draws, as it's edited. */
export function SvgEditor(props: {
  path: string;
  editor: Node;
  text: () => string;
  services: MenuServices;
}): Node {
  const image = new Showing(props.path);
  const following = effect(() => {
    image.showSvg(props.text());
    return undefined;
  });
  onCleanup(() => {
    following.dispose();
  });
  return (
    <PreviewedEditor
      path={props.path}
      editor={props.editor}
      preview={() => <ImagePane image={image} services={props.services} />}
    />
  );
}

/** An image as it was at a commit, as Open Repository Version opens it: `tab` is its tab's id. */
export function RepositoryImage(props: {
  host: Host | undefined;
  worktree: string;
  path: string;
  hash: string;
  tab: string;
  services: MenuServices;
}): Node {
  const { host, worktree, path, hash } = props;
  if (!host) return <p class="playground-code__note">Images show in the desktop app.</p>;
  const image = new Showing(path);
  host.request('git.fileAt', { path: worktree, hash, file: path, bytes: true }).then(
    (result) => {
      const file = result as { data: string } | null;
      if (file) image.show(file.data);
      else image.failure.set(`it isn’t in ${hash}`);
    },
    (error: unknown) => {
      image.failure.set((error as Error).message);
    },
  );
  return <ImagePane image={image} tab={props.tab} services={props.services} />;
}

/**
 * The toolbar, the image's line, and the image; or why there's none. `tab`: the tab it's all of, which
 * gives it the keyboard.
 */
function ImagePane(props: { image: Showing; tab?: string; services: MenuServices }): Node {
  const { image, tab, services } = props;
  const { view, shown, failure, path } = image;
  // Asked only where it's shown.
  const current = () => image.content.get() as Content;
  const shortcut = (command: string) => () => {
    const keymap = services.keymap;
    const key = keymap?.shortcutsFor(command)[0];
    return key === undefined || !keymap ? undefined : formatSequence(key, keymap.platform);
  };
  const element = (
    <div class="playground-image">
      {() => {
        if (!shown.get()) {
          const error = failure.get();
          return (
            <p class="playground-code__note">
              {error === undefined ? 'Loading…' : `Can’t open ${path}: ${error}`}
            </p>
          );
        }
        return [
          <div
            class="playground-image__toolbar"
            role="toolbar"
            aria-label="Image"
            on:mousedown={(event) => {
              // The image keeps the keyboard, as IntelliJ gives it back from its toolbar.
              event.preventDefault();
            }}
          >
            {COMMANDS.map((command) => (
              <ToolbarButton
                commands={services.commands}
                command={command.id}
                icon={icon(command.icon)}
                shortcut={shortcut(command.id)}
                context={() => view}
              />
            ))}
            <span class="playground-image__info">
              {() => (view.loaded ? current().info(view) : '')}
            </span>
          </div>,
          <ImageViewer
            view={view}
            src={() => current().src}
            label={path.slice(path.lastIndexOf('/') + 1)}
          />,
        ];
      }}
    </div>
  ) as HTMLElement;
  views.set(element, view);
  // Opened from a list, it takes the keyboard, as a code editor does: once it's shown.
  const focus = effect(() => {
    if (tab === undefined || focusing.get(tab) === undefined || !shown.get()) return undefined;
    // After the current task: a new tab isn't in the document yet.
    queueMicrotask(() => {
      element.querySelector<HTMLElement>('.cerebro-image')?.focus();
    });
    return undefined;
  });
  onCleanup(() => {
    focus.dispose();
  });
  return element;
}
