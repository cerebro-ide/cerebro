// Runs in the window before the page, sandboxed (so CommonJS): tells the page it runs in the app,
// and on which platform, so it can leave room for the window controls; and on macOS lets it show
// its menu as the application menu (see menu.ts), keep the display scale chosen (display.ts), open
// and close projects (projects.ts), reach its projects' hosts (host.ts), and keep passwords
// (passwords.ts).

// The CommonJS form of an import; verbatimModuleSyntax rules out `import … from` here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import electron = require('electron');

// Kept in step with menu.ts, which a sandboxed preload can't import.
const SET_MENU = 'cerebro:menu:set';
const MENU_COMMAND = 'cerebro:menu:command';
const EDIT = 'cerebro:menu:edit';
// Kept in step with host.ts.
const HOST_REQUEST = 'cerebro:host:request';
const HOST_NOTIFICATION = 'cerebro:host:notification';
// Kept in step with display.ts.
const SET_SCALE = 'cerebro:display:scale';
// Kept in step with colours.ts.
const SET_COLOURS = 'cerebro:window:colours';
const SET_TOOLBAR_HEIGHT = 'cerebro:window:toolbarHeight';
// Kept in step with full-screen.ts.
const FULL_SCREEN = 'cerebro:window:fullScreen';
const FULL_SCREEN_CHANGED = 'cerebro:window:fullScreenChanged';
// Kept in step with passwords.ts.
const PASSWORD_GET = 'cerebro:passwords:get';
const PASSWORD_SET = 'cerebro:passwords:set';
// Kept in step with plugins.ts.
const PLUGINS_LIST = 'cerebro:plugins:list';
const PLUGINS_READ = 'cerebro:plugins:read';
const PLUGINS_INSTALL = 'cerebro:plugins:install';
const PLUGINS_UNINSTALL = 'cerebro:plugins:uninstall';
// Kept in step with shell.ts.
const REVEAL = 'cerebro:shell:reveal';
const TRASH = 'cerebro:shell:trash';
const BROWSE = 'cerebro:shell:browse';
// Kept in step with scrollbars.ts.
const SCROLLBARS_JUMP = 'cerebro:scrollbars:jump';
// Kept in step with main.ts.
const PROJECT_CURRENT = 'cerebro:project:current';
const PROJECT_RECENT = 'cerebro:project:recent';
const PROJECT_PICK = 'cerebro:project:pick';
const PROJECT_OPEN = 'cerebro:project:open';
const PROJECT_CLOSE = 'cerebro:project:close';
const PROJECT_FORGET = 'cerebro:project:forget';
const SESSIONS_TELL = 'cerebro:sessions:tell';
const SESSIONS_SHOW = 'cerebro:sessions:show';
// Kept in step with system-notifications.ts.
const SESSIONS_NOTIFY = 'cerebro:sessions:notify';
// Kept in step with diff-windows.ts.
const DIFF_OPEN = 'cerebro:diff:open';
const DIFF_JUMP = 'cerebro:diff:jump';
const DIFF_JUMPED = 'cerebro:diff:jumped';
const DIFF_TAB = 'cerebro:diff:tab';
const DIFF_TABBED = 'cerebro:diff:tabbed';
const DIFF_MOVE = 'cerebro:diff:move';
const DIFF_DOCUMENT = 'cerebro:diff:document';
const DIFF_DOCUMENT_ASKED = 'cerebro:diff:document-asked';
const DIFF_ANNOTATION = 'cerebro:diff:annotation';
const DIFF_ANNOTATION_ASKED = 'cerebro:diff:annotation-asked';
const DIFF_DOCUMENT_TEXT = 'cerebro:diff:document-text';
const DIFF_DOCUMENT_SHOWN = 'cerebro:diff:document-shown';
// Kept in step with projects.ts.
const PROJECT_ADDED = 'cerebro:project:added';
const PROJECT_SHOW = 'cerebro:project:show';
const SESSIONS_OTHERS = 'cerebro:sessions:others';
const SESSIONS_SHOWN = 'cerebro:sessions:shown';

/**
 * Asks the main process on `channel`: its handler's result, or its error thrown again, with only
 * its message (ipc.ts, whose `Answer` it reads, says why).
 */
async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const answer = (await electron.ipcRenderer.invoke(channel, ...args)) as
    { result: unknown } | { error: string };
  if ('error' in answer) throw new Error(answer.error);
  return answer.result;
}

/** Calls `listener` with each message on `channel`; returns a function that stops it. */
function listen(channel: string, listener: (...args: unknown[]) => void): () => void {
  const handler = (_event: unknown, ...args: unknown[]) => {
    listener(...args);
  };
  electron.ipcRenderer.on(channel, handler);
  return () => {
    electron.ipcRenderer.off(channel, handler);
  };
}

electron.contextBridge.exposeInMainWorld('cerebro', {
  app: true,
  platform: process.platform,
  scrollbars: {
    /** Whether a press on a scrollbar's track jumps to the spot (macOS's setting). */
    jumpToSpot: () => invoke(SCROLLBARS_JUMP),
  },
  display: {
    /** Keeps the display scale chosen for the next start: 'auto', or a factor such as '1.5'. */
    setScale: (choice: string) => {
      electron.ipcRenderer.send(SET_SCALE, choice);
    },
  },
  shell: {
    /** Shows a file in the system's file manager (Finder, Explorer), its folder open. */
    reveal: (path: string) => {
      electron.ipcRenderer.send(REVEAL, path);
    },
    /** Moves a file or folder to the system's trash. */
    trash: (path: string): Promise<unknown> => invoke(TRASH, path),
    /** Opens a web page (`http:`, `https:`) in the system's browser. */
    browse: (address: string) => {
      electron.ipcRenderer.send(BROWSE, address);
    },
  },
  /** The plugins installed from disk. */
  plugins: {
    list: (): Promise<unknown> => invoke(PLUGINS_LIST),
    /** The plugin in a folder, before it's installed; rejects, saying why, where it isn't one. */
    read: (folder: string): Promise<unknown> => invoke(PLUGINS_READ, folder),
    /** Installs the plugin in a folder, in place of the one with its id. */
    install: (folder: string): Promise<unknown> => invoke(PLUGINS_INSTALL, folder),
    uninstall: (id: string): Promise<unknown> => invoke(PLUGINS_UNINSTALL, id),
  },
  /** The page's spell checker, which only the preload can ask. */
  spelling: {
    /** Which of these words it doesn't know; none until it has its dictionaries. */
    misspelled: (words: readonly string[]): string[] =>
      words.filter((word) => electron.webFrame.isWordMisspelled(word)),
    /** What a misspelled word may be, the likeliest first. */
    suggestions: (word: string): string[] => electron.webFrame.getWordSuggestions(word),
  },
  window: {
    /**
     * Colours the window as the theme: its background, its controls on Windows and Linux, and the
     * grey of its buttons in full screen on macOS.
     */
    setColours: (frame: string, text: string, fullScreenButtons: string) => {
      electron.ipcRenderer.send(SET_COLOURS, frame, text, fullScreenButtons);
    },
    /** The toolbar's height, for the window's controls over it. */
    setToolbarHeight: (height: number) => {
      electron.ipcRenderer.send(SET_TOOLBAR_HEIGHT, height);
    },
    /** Fills the screen with the window, or stops, if `on` is given; resolves with whether it does. */
    fullScreen: (on?: unknown): Promise<unknown> => invoke(FULL_SCREEN, on),
    /** Calls `listener` as the window fills the screen, or stops. */
    onFullScreen: (listener: (on: unknown) => void) => listen(FULL_SCREEN_CHANGED, listener),
  },
  project: {
    /** The projects this window shows, in the order they were opened; none in the Welcome window. */
    current: (): Promise<unknown> => invoke(PROJECT_CURRENT),
    /** The projects opened recently, the latest first, each saying whether it's still there. */
    recent: (): Promise<unknown> => invoke(PROJECT_RECENT),
    /** Asks for a folder with the system's dialog; null if none was chosen. */
    pick: (file?: true): Promise<unknown> => invoke(PROJECT_PICK, file),
    /**
     * Opens a project from this window: as more tabs ('new'), or in the place of its project
     * `replacing` ('this').
     */
    open: (path: string, where: 'this' | 'new', replacing?: string): Promise<unknown> =>
      invoke(PROJECT_OPEN, path, where, replacing),
    /** Closes one of this window's projects; its last closes the window. */
    close: (path: string): Promise<unknown> => invoke(PROJECT_CLOSE, path),
    /** Calls `listener` with each project that joins this window. */
    onAdded: (listener: (project: unknown) => void) => listen(PROJECT_ADDED, listener),
    /** Calls `listener` with a project of this window's asked to open again: show it. */
    onShow: (listener: (path: unknown) => void) => listen(PROJECT_SHOW, listener),
    /** Removes a project from the recent ones. */
    forget: (path: string): Promise<unknown> => invoke(PROJECT_FORGET, path),
  },
  sessions: {
    /** Tells the other windows of this one's agent sessions at work, as they are now. */
    tell: (sessions: unknown) => {
      void invoke(SESSIONS_TELL, sessions);
    },
    /** Calls `listener` with the other windows' sessions at work, each time one's change. */
    onOthers: (listener: (sessions: unknown) => void) => listen(SESSIONS_OTHERS, listener),
    /** Shows a session of a project in its window, in front, or one there was before (`past`). */
    show: (project: string, id: string, past?: unknown): Promise<unknown> =>
      invoke(SESSIONS_SHOW, project, id, past),
    /** The system notifies of a session, unless a window of the app is in use. */
    notify: (project: string, id: string, title: string, body: string): Promise<unknown> =>
      invoke(SESSIONS_NOTIFY, project, id, title, body),
    /** Calls `listener` with a session of this window's projects asked for: show it. */
    onShow: (listener: (id: unknown, project: unknown, past: unknown) => void) =>
      listen(SESSIONS_SHOWN, listener),
  },
  passwords: {
    /** A password kept by its key, or null. */
    get: (key: string): Promise<unknown> => invoke(PASSWORD_GET, key),
    /** Keeps a password by its key, encrypted by the system's keychain; null forgets it. */
    set: (key: string, password: string | null): Promise<unknown> =>
      invoke(PASSWORD_SET, key, password),
  },
  host: {
    /** Sends a request to a project's host; resolves with its result. */
    request: (project: string, method: string, params?: unknown): Promise<unknown> =>
      invoke(HOST_REQUEST, project, method, params),
    /**
     * Calls `listener` with each notification from the hosts, with the project of the host it
     * came from; returns a function that stops it.
     */
    onNotification: (listener: (project: string, method: string, params: unknown) => void) =>
      listen(HOST_NOTIFICATION, (project, method, params) => {
        if (typeof project === 'string' && typeof method === 'string') {
          listener(project, method, params);
        }
      }),
  },
  diff: {
    /** Shows a file's diff in a window of its own (diff-windows.ts). */
    open: (spec: unknown): Promise<unknown> => invoke(DIFF_OPEN, spec),
    /** From a diff window: its opener goes to a place in a file. */
    jump: (at: unknown): Promise<unknown> => invoke(DIFF_JUMP, at),
    /** In an opener: calls `listener` with each place its diff windows jump to. */
    onJump: (listener: (at: unknown) => void) => listen(DIFF_JUMPED, listener),
    /**
     * From a diff window: its opener shows the diff as a tab, and it closes; with `all`, its
     * opener's other diff windows are told to move too.
     */
    toTab: (spec: unknown, all?: unknown): Promise<unknown> => invoke(DIFF_TAB, spec, all === true),
    /** In a diff window: calls `listener` when it's to move to a tab, as another one did. */
    onMove: (listener: () => void) => listen(DIFF_MOVE, listener),
    /** In an opener: calls `listener` with each diff its diff windows move to tabs. */
    onTab: (listener: (spec: unknown) => void) => listen(DIFF_TABBED, listener),
    /** From a diff window: its opener does what an annotation in it says, in front if it `shows`. */
    annotation: (does: unknown, shows: unknown): Promise<unknown> =>
      invoke(DIFF_ANNOTATION, does, shows),
    /** In an opener: calls `listener` with what an annotation in its diff windows does. */
    onAnnotation: (listener: (does: unknown) => void) => listen(DIFF_ANNOTATION_ASKED, listener),
    /** From a diff window: asks its opener for a file's document (`text` null), or edits it. */
    document: (path: unknown, text: unknown): Promise<unknown> => invoke(DIFF_DOCUMENT, path, text),
    /** In a diff window: calls `listener` with each text its opener tells of a document. */
    onDocument: (listener: (path: unknown, text: unknown) => void) =>
      listen(DIFF_DOCUMENT_SHOWN, listener),
    /** In an opener: calls `listener` as a diff window asks for a document, or edits it. */
    onDocumentAsked: (listener: (path: unknown, text: unknown) => void) =>
      listen(DIFF_DOCUMENT_ASKED, listener),
    /** From an opener: a document's text (null if it can't be read), for its diff windows. */
    documentText: (path: unknown, text: unknown): Promise<unknown> =>
      invoke(DIFF_DOCUMENT_TEXT, path, text),
  },
  menu: {
    set: (items: unknown) => {
      electron.ipcRenderer.send(SET_MENU, items);
    },
    onCommand: (listener: (command: string) => void) =>
      listen(MENU_COMMAND, (command) => {
        if (typeof command === 'string') listener(command);
      }),
    /** Runs the system's edit action on the focused field: undo, redo, cut, copy or paste. */
    edit: (action: string) => {
      electron.ipcRenderer.send(EDIT, action);
    },
  },
});
