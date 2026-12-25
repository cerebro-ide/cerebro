// What the desktop app's preload script gives the page (packages/app/src/preload.cts):
// `window.cerebro`, undefined in a browser.

import type { NativeMenuBridge } from '@cerebro-ide/ui-menu';
import type { EditAction } from './edit.js';

/** A project: a folder opened in a window, which may show several, as tabs. */
export interface Project {
  path: string;
  name: string;
}

export interface RecentProject extends Project {
  /** When it was last opened, in milliseconds since the epoch. */
  opened: number;
  /** Whether its folder is still there. */
  exists: boolean;
}

/**
 * Where a project opens from a project's window: in the place of its active project ('this'), or
 * as more tabs ('new').
 */
export type OpenIn = 'this' | 'new';

/** A plugin installed from disk, or in a folder one may be from, as its manifest says. */
export interface DiskPlugin {
  /** Dotted by publisher: `acme.clock`. */
  id: string;
  name: string;
  description?: string;
  version?: string;
  /** Who makes it. */
  vendor?: string;
  /** The address of its script, a module. */
  script: string;
}

/** What a diff window shows: a file of a project's worktree, against its last commit or between two. */
export interface DiffSpec {
  project: string;
  env: string;
  path: string;
  range?: { from: string; to?: string; swapped?: true };
  /**
   * The worktree's branch, for a diff against another branch or a tag: its local side's title.
   * Undefined when HEAD is detached.
   */
  branch?: string | undefined;
  /**
   * The files Compare Previous and Next File go through, `path` among them, as IntelliJ's diff
   * chain: the list the diff was opened from.
   */
  chain?: string[];
  /** The line of the file as it is the caret starts at: the editor's, for its Show Diff. */
  line?: number;
}

/** Where Jump to Source goes from a diff window: a place in a file of its worktree. */
export interface DiffJump {
  env: string;
  path: string;
  line: number;
  column: number;
}

/**
 * What an annotation in a diff window does in its opener: one of the blame's `AnnotationActions`,
 * by its name, with what it's given; and the diff's worktree.
 */
export interface DiffAnnotationDoes {
  env: string;
  action: string;
  given: unknown[];
}

/** A session at work, as a window tells the others of it. */
export interface SessionAtWork {
  id: string;
  name: string;
  /** Its project's folder. */
  project: string;
  projectName: string;
  /** Done: finished, and not looked at since. */
  state: 'working' | 'waiting' | 'done';
  /** Since when, in milliseconds since the epoch. */
  since: number;
  /** What it asks, does, or answered (`Session`'s in agents.tsx). */
  last?: { tool?: string; text: string };
}

/** A session there was before, to show at a message, if one was found. */
export interface PastShown {
  message?: string | undefined;
}

declare global {
  interface Window {
    cerebro?: {
      app: boolean;
      platform: string;
      /** The menu, and the system's edit actions on the focused field. */
      menu: NativeMenuBridge & { edit(action: EditAction): void };
      display: { setScale(choice: string): void };
      /** Whether a press on a scrollbar's track jumps to the spot: macOS's setting, else false. */
      scrollbars: { jumpToSpot(): Promise<boolean> };
      shell: {
        /** Shows a file in the system's file manager (Finder, Explorer), its folder open. */
        reveal(path: string): void;
        /** Moves a file or folder to the system's trash. */
        trash(path: string): Promise<void>;
        /** Opens a web page (`http:`, `https:`) in the system's browser; ignores any other address. */
        browse(address: string): void;
      };
      /** The app's spell checker. */
      spelling: {
        /** Which of these words it doesn't know; none until it has its dictionaries. */
        misspelled(words: readonly string[]): string[];
        /** What a misspelled word may be, the likeliest first. */
        suggestions(word: string): string[];
      };
      window: {
        setColours(frame: string, text: string, fullScreenButtons: string): void;
        /** The toolbar's height, for the window's controls over it. */
        setToolbarHeight(height: number): void;
        /** Fills the screen with the window, or stops, if `on` is given; whether it does. */
        fullScreen(on?: boolean): Promise<boolean>;
        /** Calls `listener` as the window fills the screen, or stops. */
        onFullScreen(listener: (on: boolean) => void): () => void;
      };
      project: {
        /** The window's projects, in the order they were opened; none in the Welcome window. */
        current(): Promise<Project[]>;
        recent(): Promise<RecentProject[]>;
        /** Asks for a folder, or a file, with the system's dialog; null if none was chosen. */
        pick(file?: true): Promise<string | null>;
        /** From a project's window: as more tabs ('new'), or in the place of `replacing`. */
        open(path: string, where: OpenIn, replacing?: string): Promise<void>;
        /** Closes one of the window's projects; its last closes the window. */
        close(path: string): Promise<void>;
        forget(path: string): Promise<void>;
        /** A project joined the window; in the place of `replaces`, if it says. */
        onAdded(listener: (project: Project & { replaces?: string }) => void): () => void;
        /** One of the window's projects was asked to open again: show it. */
        onShow(listener: (path: string) => void): () => void;
      };
      /** The agent sessions at work, in every window. */
      sessions: {
        /** The window's own, as they are now, for the others. */
        tell(sessions: readonly SessionAtWork[]): void;
        /** The other windows', each time one's change. */
        onOthers(listener: (sessions: readonly SessionAtWork[]) => void): () => void;
        /**
         * Shows a project's session in its window, in front; or one there was before, at a message
         * if given, which joins the project's.
         */
        show(project: string, id: string, past?: PastShown): Promise<void>;
        /**
         * The system notifies of one of the window's own, a click showing it, unless a window of the
         * app is in use. Fails, saying why, if it can't.
         */
        notify(project: string, id: string, title: string, body: string): Promise<void>;
        /** One of its projects' is asked for, in another window or this one: show it. */
        onShow(listener: (id: string, project: string, past?: PastShown) => void): () => void;
      };
      /** Diffs in windows of their own. */
      diff: {
        /** Shows a file's diff in a window of its own. */
        open(spec: DiffSpec): Promise<void>;
        /** From a diff window: its opener goes to a place in a file. */
        jump(at: DiffJump): Promise<void>;
        /** In a project's window: each place its diff windows jump to. */
        onJump(listener: (at: unknown) => void): () => void;
        /**
         * From a diff window: its opener shows the diff as a tab, and it closes; with `all`, the
         * opener's other diff windows are told to move too.
         */
        toTab(spec: DiffSpec, all?: boolean): Promise<void>;
        /** In a diff window: each time it's to move to a tab, as another diff window did. */
        onMove(listener: () => void): () => void;
        /** In a project's window: each diff its diff windows move to tabs. */
        onTab(listener: (spec: unknown) => void): () => void;
        /**
         * From a diff window: its opener does what an annotation in it says (blame.tsx), in front if
         * it `shows` something there.
         */
        annotation(does: DiffAnnotationDoes, shows: boolean): Promise<void>;
        /** In a project's window: what an annotation in its diff windows does. */
        onAnnotation(listener: (does: unknown) => void): () => void;
        /** From a diff window: asks its opener for a file's document (`text` null), or edits it. */
        document(path: string, text: string | null): Promise<void>;
        /** In a diff window: each text its opener tells of a document (null if unread). */
        onDocument(listener: (path: unknown, text: unknown) => void): () => void;
        /** In a project's window: each document a diff window asks for, or edits. */
        onDocumentAsked(listener: (path: unknown, text: unknown) => void): () => void;
        /** From a project's window: a document's text (null if unread), for its diff windows. */
        documentText(path: string, text: string | null): Promise<void>;
      };
      /** The plugins installed from disk (disk-plugins.tsx). */
      plugins: {
        list(): Promise<DiskPlugin[]>;
        /** The plugin in a folder, before it's installed; rejects, saying why, where it isn't one. */
        read(folder: string): Promise<DiskPlugin>;
        /** Installs the plugin in a folder, in place of the one with its id. */
        install(folder: string): Promise<DiskPlugin>;
        uninstall(id: string): Promise<void>;
      };
      /** Passwords kept by key, encrypted by the system's keychain; null forgets one. */
      passwords: {
        get(key: string): Promise<string | null>;
        set(key: string, password: string | null): Promise<void>;
      };
      /** Each project's host, by the project's path. */
      host: {
        request(project: string, method: string, params?: unknown): Promise<unknown>;
        onNotification(
          listener: (project: string, method: string, params: unknown) => void,
        ): () => void;
      };
    };
  }
}
