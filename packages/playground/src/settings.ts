// Sample settings, and their layers: the global one, one per repo (the sample worktrees are all of
// one repo, `cerebro`) and one per worktree. Saved in the browser's storage until the host can save
// them to files.

import {
  Settings,
  SettingsLayer,
  SettingsRegistry,
  type Scope,
  type SettingSpec,
  type SettingValue,
} from '@cerebro-ide/settings';
import type { TabPolicy } from '@cerebro-ide/layout';
import type { LineSeparator, Pairs } from '@cerebro-ide/ui-editor';
import { sessionOf } from './agents.js';
import { PRESETS } from './keymaps.js';

export const registry = new SettingsRegistry();

/** As IntelliJ: its own keymap for the system it runs on (`navigator.platform`). */
export function defaultKeymap(platform: string): string {
  return platform.includes('Mac') ? 'intellij-mac' : 'intellij';
}

registry.registerPage({ id: 'appearance', title: 'Appearance', order: 1 });
registry.registerPage({ id: 'editor', title: 'Editor', order: 2 });
registry.registerPage({ id: 'editor/general', title: 'General', parent: 'editor', order: 1 });
registry.registerPage({
  id: 'editor/breadcrumbs',
  title: 'Breadcrumbs',
  parent: 'editor/general',
});
// IntelliJ's page (Editor → General → Editor Tabs).
registry.registerPage({ id: 'editor/tabs', title: 'Editor Tabs', parent: 'editor/general' });
registry.registerPage({
  id: 'editor/stickyLines',
  title: 'Sticky Lines',
  parent: 'editor/general',
});
registry.registerPage({ id: 'editor/smartKeys', title: 'Smart Keys', parent: 'editor/general' });
registry.registerPage({ id: 'editor/folding', title: 'Code Folding', parent: 'editor/general' });
registry.registerPage({ id: 'editor/font', title: 'Font', parent: 'editor', order: 2 });
// IntelliJ's Code Style, for every language, with a page for each of some (`STYLED`).
registry.registerPage({ id: 'editor/codeStyle', title: 'Code Style', parent: 'editor', order: 3 });
registry.registerPage({ id: 'editor/inlays', title: 'Inlay Hints', parent: 'editor', order: 4 });
registry.registerPage({
  id: 'editor/spelling',
  title: 'Proofreading',
  parent: 'editor',
  order: 4.5,
});
registry.registerPage({ id: 'editor/todo', title: 'TODO', parent: 'editor', order: 5 });
registry.registerPage({ id: 'keymap', title: 'Keymap', order: 3 });
// The plugins, theirs to turn on or off, after Keymap as IntelliJ's.
registry.registerPage({ id: 'plugins', title: 'Plugins', order: 4 });
registry.registerPage({ id: 'system', title: 'System Settings', order: 5 });
registry.registerPage({ id: 'notifications', title: 'Notifications', order: 5.5 });
registry.registerPage({ id: 'vcs', title: 'Version Control', order: 6 });
registry.registerPage({ id: 'vcs/commit', title: 'Commit', parent: 'vcs' });
registry.registerPage({ id: 'vcs/git', title: 'Git', parent: 'vcs' });
registry.registerPage({ id: 'tools/actionsOnSave', title: 'Actions on Save', parent: 'tools' });
// Where plugins for languages put their pages (Prettier's), as IntelliJ's.
registry.registerPage({ id: 'languages', title: 'Languages & Frameworks', order: 7 });
registry.registerPage({ id: 'languages/javascript', title: 'JavaScript', parent: 'languages' });
registry.registerPage({
  id: 'languages/javascript/eslint',
  title: 'ESLint',
  parent: 'languages/javascript',
});
registry.registerPage({ id: 'languages/styles', title: 'Style Sheets', parent: 'languages' });
registry.registerPage({
  id: 'languages/styles/stylelint',
  title: 'Stylelint',
  parent: 'languages/styles',
});
// IntelliJ's Tools → Diff & Merge (`DiffSettingsConfigurable`).
registry.registerPage({ id: 'tools', title: 'Tools', order: 8 });
registry.registerPage({ id: 'tools/diff', title: 'Diff & Merge', parent: 'tools' });

registry.register({
  id: 'appearance.theme',
  title: 'Theme',
  page: 'appearance',
  type: 'enum',
  default: 'dark',
  // As IntelliJ names them; its plain Dark and Light, without islands, may come later (Ido).
  options: [
    { value: 'dark', label: 'Islands Dark' },
    { value: 'light', label: 'Islands Light' },
  ],
  scopes: ['global'],
});
registry.register({
  id: 'appearance.syncWithOs',
  title: 'Sync with OS',
  description: 'The theme follows the system’s light or dark appearance.',
  page: 'appearance',
  type: 'boolean',
  default: false,
  scopes: ['global'],
  beside: 'appearance.theme',
});
registry.register({
  id: 'appearance.toolWindowBars',
  title: 'Show tool window bars',
  page: 'appearance',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'appearance.statusBar',
  title: 'Show status bar',
  page: 'appearance',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'appearance.compactMode',
  title: 'Compact mode',
  description: 'The toolbar, the tabs, the tool windows’ bars and the trees’ rows take less room.',
  page: 'appearance',
  type: 'boolean',
  default: false,
  scopes: ['global'],
});
registry.register({
  id: 'appearance.presentationFontSize',
  title: 'Presentation mode font size',
  page: 'appearance',
  type: 'number',
  default: 24,
  min: 8,
  max: 72,
  integer: true,
  scopes: ['global'],
});
registry.register({
  id: 'appearance.displayScale',
  title: 'Display scale',
  description: 'How large the app draws. Auto follows the system. Applies when the app restarts.',
  page: 'appearance',
  type: 'enum',
  default: 'auto',
  options: [
    { value: 'auto', label: 'Auto' },
    ...['1', '1.25', '1.5', '1.75', '2', '2.5', '3'].map((value) => ({
      value,
      label: `${String(Number(value) * 100)}%`,
    })),
  ],
  scopes: ['global'],
});
registry.register({
  id: 'keymap',
  title: 'Keymap',
  description: 'The keys of the commands, as in IntelliJ or VS Code.',
  page: 'keymap',
  type: 'enum',
  default: defaultKeymap(navigator.platform),
  options: PRESETS.map((preset) => ({ value: preset.id, label: preset.name })),
  scopes: ['global'],
});
registry.register({
  id: 'project.openIn',
  title: 'Open project in',
  description:
    'Where a project opens while another is open: New window adds it as tabs, This window puts it in the active project’s place.',
  page: 'system',
  type: 'enum',
  default: 'ask',
  options: [
    { value: 'ask', label: 'Ask' },
    { value: 'new', label: 'New window' },
    { value: 'this', label: 'This window' },
  ],
  scopes: ['global'],
});
// Autosave, as IntelliJ's System Settings: "Save files if the IDE is idle for 15 seconds", 1 to 300
// (`GeneralSettings.SAVE_FILES_AFTER_IDLE_SEC`). On here, as Ido asked for saving after a while; off
// by default in IntelliJ.
registry.register({
  id: 'system.saveWhenIdle',
  title: 'Save files if the IDE is idle for',
  description: 'Saved once no key has been pressed and the mouse not used for that long.',
  page: 'system',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'system.idleSeconds',
  title: 'seconds',
  page: 'system',
  type: 'number',
  default: 15,
  min: 1,
  max: 300,
  integer: true,
  scopes: ['global'],
  beside: 'system.saveWhenIdle',
});
registry.register({
  id: 'editor.softWrap',
  title: 'Soft-wrap lines',
  description: 'Long lines continue on the next line instead of scrolling sideways.',
  page: 'editor/general',
  type: 'boolean',
  default: false,
});
// WebStorm's (Editor → General → Appearance), with its defaults (a claim, from memory).
for (const [id, title, description, on] of [
  ['lineNumbers', 'Show line numbers', undefined, true],
  ['whitespace', 'Show whitespaces', 'Spaces as dots, and tabs as arrows.', false],
  ['indentGuides', 'Show indent guides', 'A line at each level of indentation.', true],
] as const) {
  registry.register({
    id: `editor.${id}`,
    title,
    ...(description === undefined ? {} : { description }),
    page: 'editor/general',
    type: 'boolean',
    default: on,
  });
}
// IntelliJ's (Editor → General → Appearance), off by default as there (a claim, from memory).
registry.register({
  id: 'editor.methodSeparators',
  title: 'Show method separators',
  description: 'A line over each function and method.',
  page: 'editor/general',
  type: 'boolean',
  default: false,
});
// WebStorm's (Editor → General → Smart Keys), on by default (a claim, from memory).
registry.register({
  id: 'editor.pairBrackets',
  title: 'Insert paired brackets (), [], {}',
  description: 'The closing one as the opening one is typed, or both around what’s selected.',
  page: 'editor/smartKeys',
  type: 'boolean',
  default: true,
});
registry.register({
  id: 'editor.pairQuotes',
  title: 'Insert pair quote',
  page: 'editor/smartKeys',
  type: 'boolean',
  default: true,
});
// WebStorm's (Editor → General → Gutter Icons), on by default (its documentation).
registry.register({
  id: 'editor.colorPreview',
  title: 'Color preview',
  description: 'The colors in a style sheet, shown in the gutter: a click on one changes it.',
  page: 'editor/general',
  type: 'boolean',
  default: true,
});
// WebStorm's (Editor → General → Breadcrumbs): at the bottom by default (its documentation); that
// they show by default is a claim.
registry.register({
  id: 'editor.breadcrumbs',
  title: 'Show breadcrumbs',
  description: 'The classes and functions the caret is in, in a bar by the text.',
  page: 'editor/breadcrumbs',
  type: 'boolean',
  default: true,
});
registry.register({
  id: 'editor.breadcrumbsPlacement',
  title: 'Placement',
  page: 'editor/breadcrumbs',
  type: 'enum',
  default: 'bottom',
  options: [
    { value: 'top', label: 'Top' },
    { value: 'bottom', label: 'Bottom' },
  ],
});
registry.register({
  id: 'editor.sessionTabs',
  title: 'After an agent session’s name',
  description: 'Where the session works. The tab’s tooltip always has its worktree and branch.',
  page: 'editor/tabs',
  type: 'enum',
  default: 'elsewhere',
  options: [
    { value: 'elsewhere', label: 'Its worktree, when it’s another one' },
    { value: 'worktree', label: 'Its worktree' },
    { value: 'branch', label: 'Its branch' },
    { value: 'both', label: 'Its worktree and branch' },
    { value: 'none', label: 'Nothing' },
  ],
  scopes: ['global'],
});
// WebStorm's (Editor → General → Editor Tabs), by its documentation, which gives one default, the
// limit's; the others' are Claude's, open to change.
for (const [id, title, description, on] of [
  ['icons', 'Show file icon', 'Its type’s, before its name.', true],
  ['extensions', 'Show file extension', undefined, true],
  [
    'directories',
    'Show directory for non-unique file names',
    'As many of its folders as tell it from the others open.',
    true,
  ],
  ['paths', 'Show full path on mouse hover', undefined, true],
  ['sort', 'Sort tabs alphabetically', 'Those kept open when switching stay first.', false],
  ['atEnd', 'Open new tabs at the end', 'Else after the tab shown.', false],
] as const) {
  registry.register({
    id: `editor.tabs.${id}`,
    title,
    ...(description === undefined ? {} : { description }),
    page: 'editor/tabs',
    type: 'boolean',
    default: on,
    scopes: ['global'],
  });
}
for (const [id, title, options] of [
  [
    'placement',
    'Tab placement',
    [
      ['top', 'Top'],
      ['bottom', 'Bottom'],
      ['none', 'None'],
    ],
  ],
  [
    'rows',
    'Tabs that don’t fit',
    [
      ['scroll', 'One row, scrolled'],
      ['squeeze', 'One row, squeezed'],
      ['several', 'Several rows'],
    ],
  ],
  [
    'close',
    'Close button',
    [
      ['right', 'Right'],
      ['left', 'Left'],
      ['none', 'None'],
    ],
  ],
] as const) {
  registry.register({
    id: `editor.tabs.${id}`,
    title,
    page: 'editor/tabs',
    type: 'enum',
    default: options[0][0],
    options: options.map(([value, label]) => ({ value, label })),
    scopes: ['global'],
  });
}
registry.register({
  id: 'editor.tabs.limit',
  title: 'Tab limit',
  description:
    'In each split. One more opened closes the tab not used for longest; agent sessions’ and those kept open when switching stay, and aren’t counted.',
  page: 'editor/tabs',
  type: 'number',
  default: 10,
  min: 1,
  max: 1000,
  integer: true,
  scopes: ['global'],
});
registry.register({
  id: 'editor.tabs.afterClose',
  title: 'When the current tab is closed, activate',
  page: 'editor/tabs',
  type: 'enum',
  default: 'right',
  options: [
    { value: 'left', label: 'The tab on the left' },
    { value: 'right', label: 'The tab on the right' },
    { value: 'recent', label: 'The most recently used tab' },
  ],
  scopes: ['global'],
});
// WebStorm's (Editor → General → Sticky Lines), with its defaults (its documentation).
registry.register({
  id: 'editor.stickyLines',
  title: 'Show sticky lines while scrolling',
  description: 'The first lines of the classes and functions the text is in, kept at the top.',
  page: 'editor/stickyLines',
  type: 'boolean',
  default: true,
});
registry.register({
  id: 'editor.stickyLinesMost',
  title: 'Maximum number of lines',
  page: 'editor/stickyLines',
  type: 'number',
  default: 5,
  min: 1,
  max: 20,
  integer: true,
});
// IntelliJ's, with its defaults (CodeStyleDefaults, CodeStyleSettings).
// Code Style → General's first, as IntelliJ's (`GeneralCodeStyleGeneralTab`, its words from
// ApplicationBundle): for a file without a line break of its own (`lineSeparatorFor`).
registry.register({
  id: 'editor.lineSeparator',
  title: 'Line separator',
  description: 'Applied to new files',
  page: 'editor/codeStyle',
  type: 'enum',
  default: 'system',
  options: [
    { value: 'system', label: 'System-Dependent' },
    { value: 'lf', label: 'Unix and macOS (\\n)' },
    { value: 'crlf', label: 'Windows (\\r\\n)' },
    { value: 'cr', label: 'Classic Mac OS (\\r)' },
  ],
});
registry.register({
  id: 'editor.useTabCharacter',
  title: 'Use tab character',
  page: 'editor/codeStyle',
  type: 'boolean',
  default: false,
});
registry.register({
  id: 'editor.tabSize',
  title: 'Tab size',
  page: 'editor/codeStyle',
  type: 'number',
  default: 4,
  min: 1,
  max: 8,
  integer: true,
});
registry.register({
  id: 'editor.indent',
  title: 'Indent',
  page: 'editor/codeStyle',
  type: 'number',
  default: 4,
  min: 1,
  max: 16,
  integer: true,
});
/**
 * The languages with a Code Style page of their own, under IntelliJ's names, and the defaults theirs
 * have there (from memory, a claim): JSON's, YAML's and a shell script's indents are 2, and YAML
 * isn't indented by tabs, which it doesn't allow. The rest is Code Style's until it's set.
 */
const STYLED: Readonly<Record<string, { indent?: number; tabs?: boolean }>> = {
  CSS: {},
  HTML: {},
  JavaScript: {},
  JSON: { indent: 2 },
  Less: {},
  Markdown: {},
  Python: {},
  Sass: {},
  SCSS: {},
  'Shell Script': { indent: 2 },
  TypeScript: {},
  YAML: { indent: 2, tabs: false },
};
/** Languages styled as another. */
const STYLED_AS: Readonly<Record<string, string>> = {
  'TypeScript JSX': 'TypeScript',
  Vue: 'HTML',
  Svelte: 'HTML',
};

/** The Code Style page of a language, by its name: its own, or every language's. */
export function codeStylePage(language: string): string {
  const name = STYLED_AS[language] ?? language;
  return name in STYLED ? `editor/codeStyle/${name}` : 'editor/codeStyle';
}

/** One of Code Style's indent settings, for a language by its name. */
export function codeStyle(
  settings: Settings,
  id: 'editor.useTabCharacter' | 'editor.tabSize' | 'editor.indent',
  language: string,
): SettingValue {
  const name = STYLED_AS[language] ?? language;
  return settings.get(name in STYLED ? `${id}.${name}` : id);
}

for (const [name, { indent, tabs }] of Object.entries(STYLED)) {
  const page = codeStylePage(name);
  registry.registerPage({ id: page, title: name, parent: 'editor/codeStyle' });
  for (const [id, own] of [
    ['editor.useTabCharacter', tabs],
    ['editor.tabSize', undefined],
    ['editor.indent', indent],
  ] as const) {
    const every = registry.get(id) as SettingSpec;
    registry.register({
      ...every,
      id: `${id}.${name}`,
      page,
      ...(own === undefined ? { follows: id } : { default: own }),
    } as SettingSpec);
  }
}
registry.register({
  id: 'editor.detectIndent',
  title: 'Detect and use existing file indents for editing',
  page: 'editor/codeStyle',
  type: 'boolean',
  default: true,
});
// WebStorm's, by its documentation ("EditorConfig"), on by default.
registry.register({
  id: 'editor.editorConfig',
  title: 'Enable EditorConfig support',
  description: 'What a project’s .editorconfig files say of a file goes over these settings.',
  page: 'editor/codeStyle',
  type: 'boolean',
  default: true,
});
registry.register({
  id: 'editor.fontSize',
  title: 'Size',
  page: 'editor/font',
  type: 'number',
  default: 13,
  min: 6,
  max: 72,
  integer: true,
});
registry.register({
  id: 'editor.inlays',
  title: 'Show inlay hints',
  page: 'editor/inlays',
  type: 'boolean',
  default: true,
});
/** The kinds of inlay hints: WebStorm's groups of them, by its names (its documentation). */
export const INLAY_KINDS = [
  ['parameter', 'Parameter names', 'Before an argument that’s a literal or a function.'],
  [
    'type',
    'Types',
    'Of variables, fields, parameters and what functions return, where not written.',
  ],
  ['value', 'Values', 'Of enum members, where not written.'],
] as const;
for (const [kind, title, description] of INLAY_KINDS) {
  registry.register({
    id: `editor.inlays.${kind}`,
    title,
    description,
    page: 'editor/inlays',
    type: 'boolean',
    default: true,
  });
}
// WebStorm's Exclude list (its documentation, "Inlay hints"), of names here where its are patterns.
registry.register({
  id: 'editor.inlays.exclude',
  title: 'No parameter names for',
  description:
    'Functions and methods, by name, whose calls show none. A hint’s menu adds the one it’s of.',
  page: 'editor/inlays',
  type: 'string',
  default: '',
});
/** What folds as a file first opens: IntelliJ's Fold by default, those a language server tells. */
export const FOLD_KINDS = [
  ['header', 'File header', 'A comment before anything else in the file.'],
  ['imports', 'Imports', undefined],
  ['documentation', 'Documentation comments', undefined],
  ['regions', 'Custom folding regions', 'Those between #region and #endregion.'],
] as const;
for (const [kind, title, description] of FOLD_KINDS) {
  registry.register({
    id: `editor.folded.${kind}`,
    title: `Fold by default: ${title}`,
    ...(description ? { description } : {}),
    page: 'editor/folding',
    type: 'boolean',
    // Ido: a file opens with nothing folded.
    default: false,
  });
}
/** What code vision shows over a definition; on this page as WebStorm's are (a claim). */
export const VISION_KINDS = [
  ['usages', 'Usages', 'How many usages a definition has, on a line above it.'],
  ['author', 'Code author', 'Who wrote a definition, on a line above it.'],
] as const;
export type VisionKind = (typeof VISION_KINDS)[number][0];
for (const [kind, title, description] of VISION_KINDS) {
  registry.register({
    id: `editor.codeVision.${kind}`,
    title,
    description,
    page: 'editor/inlays',
    type: 'boolean',
    default: true,
  });
}
// WebStorm's Typo inspection and its Proofreading page's accepted words (from memory, a claim).
registry.register({
  id: 'editor.spelling.check',
  title: 'Check spelling',
  description:
    'Underlines words an English dictionary lacks in comments, strings, names where they’re declared, and Markdown.',
  page: 'editor/spelling',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'editor.spelling.words',
  title: 'Accepted words',
  description:
    'Never typos, in either case. Save to dictionary, at a typo, adds one. A project’s are added to those of every project.',
  page: 'editor/spelling',
  type: 'string',
  default: '',
  scopes: ['global', 'repo'],
});
// WebStorm's page (its documentation, "TODO comments"), of words here where its are patterns.
registry.register({
  id: 'editor.todoWords',
  title: 'Words',
  description:
    'What a TODO comment starts with, in either case: coloured in the editor, and listed in the TODO tool window.',
  page: 'editor/todo',
  type: 'string',
  default: 'TODO, FIXME',
  scopes: ['global'],
});
// WebStorm's, by its documentation ("Notifications").
registry.register({
  id: 'notifications.balloons',
  title: 'Display balloon notifications',
  description: 'Without them, notifications are in the Notifications tool window alone.',
  page: 'notifications',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
/** What notifications are about, by which Settings → Notifications says where they show. */
export const NOTIFICATION_KINDS = {
  commits: 'Commits',
  update: 'Update and fetch',
  push: 'Push',
  branches: 'Branches and tags',
  merge: 'Merge and rebase',
  shelf: 'Shelf, stash and patches',
  git: 'Log and annotations',
  files: 'Files and code',
  packages: 'npm packages',
  sessions: 'Agent sessions',
} as const;
export type NotificationKind = keyof typeof NOTIFICATION_KINDS;
for (const [kind, title] of Object.entries(NOTIFICATION_KINDS)) {
  registry.register({
    id: `notifications.show.${kind}`,
    title,
    page: 'notifications',
    type: 'enum',
    default: 'balloon',
    options: [
      { value: 'balloon', label: 'Balloon' },
      { value: 'toolWindow', label: 'Tool window only' },
      { value: 'none', label: 'Don’t show' },
    ],
    scopes: ['global'],
  });
}
// The system's notifications of agent sessions, while no window of Cerebro is in use
// (docs/design-needs-you.md).
registry.register({
  id: 'notifications.needsYou',
  title: 'A session needs you',
  description: 'The system’s notification, while Cerebro isn’t the window in use.',
  page: 'notifications',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'notifications.finished',
  title: 'A session finished',
  description: 'Not while its background tasks still run.',
  page: 'notifications',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
// WebStorm's (Version Control → Commit), which its commit options turn on and off too. The checks on
// to start with is Claude's choice, open to change.
for (const [id, title, description, on] of [
  ['signOff', 'Sign-off commit', 'Ends the message with who signed it off.', false],
  [
    'reformatCode',
    'Reformat code',
    'Before a commit, formats the files in it, by their language servers.',
    false,
  ],
  [
    'changedLines',
    'Reformat changed lines only',
    'Reformat code leaves the lines the last commit has as they are, where the language server can format a part of a file.',
    false,
  ],
  [
    'optimizeImports',
    'Optimize imports',
    'Before a commit, takes out the unused imports of the files in it, and puts the rest in order.',
    false,
  ],
  [
    'analyzeCode',
    'Analyze code',
    'Before a commit, says which files in it have errors, by their language servers and the project’s linters.',
    true,
  ],
  ['checkTodo', 'Check TODO', 'Before a commit, says which TODO comments it adds.', true],
  [
    'runTests',
    'Run tests',
    'Before a commit, runs the tests of the package its files are in, and says how many failed.',
    false,
  ],
] as const) {
  registry.register({
    id: `commit.${id}`,
    title,
    description,
    page: 'vcs/commit',
    type: 'boolean',
    default: on,
    scopes: ['global'],
  });
}
// WebStorm's (Tools → Actions on Save), off to start with, as there.
for (const [id, title, description] of [
  ['reformatCode', 'Reformat code', 'Formats a file as it’s saved, by its language server.'],
  [
    'changedLines',
    'Reformat changed lines only',
    'Reformat code leaves the lines the last commit has as they are, where the language server can format a part of a file.',
  ],
  [
    'optimizeImports',
    'Optimize imports',
    'Takes out a file’s unused imports as it’s saved, and puts the rest in order.',
  ],
] as const) {
  registry.register({
    id: `save.${id}`,
    title,
    description,
    page: 'tools/actionsOnSave',
    type: 'boolean',
    default: false,
  });
}
// WebStorm's (Languages & Frameworks → JavaScript → Code Quality Tools → ESLint, and Style Sheets →
// Stylelint), whose words are from memory, a claim.
for (const [id, name, page, files] of [
  [
    'eslint',
    'ESLint',
    'languages/javascript/eslint',
    '**/*.{js,ts,jsx,tsx,cjs,cts,mjs,mts,html,vue}',
  ],
  ['stylelint', 'Stylelint', 'languages/styles/stylelint', '**/*.{css,scss,sass,less}'],
] as const) {
  registry.register({
    id: `${id}.run`,
    title: `Run ${name}`,
    description:
      'The project’s own, by its configuration, on the files opened. The configuration is code of the project’s, which runs then.',
    page,
    type: 'enum',
    default: 'ask',
    options: [
      { value: 'ask', label: 'Ask for each project' },
      { value: 'on', label: 'On' },
      { value: 'off', label: 'Off' },
    ],
  });
  registry.register({
    id: `${id}.files`,
    title: 'Run for files',
    description: 'As a glob.',
    page,
    type: 'string',
    default: files,
  });
  registry.register({
    id: `${id}.onSave`,
    title: `Run ${id} --fix on save`,
    description: `What ${name} can fix by itself is fixed as a file’s saved.`,
    page,
    type: 'boolean',
    default: false,
  });
}
// IntelliJ's (Version Control → Git), off by default: git's own credential helpers answer instead
// of Cerebro's login dialog.
registry.register({
  id: 'git.useCredentialHelper',
  title: 'Use credential helper',
  page: 'vcs/git',
  type: 'boolean',
  default: false,
  scopes: ['global'],
});
registry.register({
  id: 'git.branchPrefix',
  title: 'New branch prefix',
  description: 'Suggested when creating a branch (sample: not used yet).',
  page: 'vcs/git',
  type: 'string',
  default: 'feat/',
});
// IntelliJ's (Version Control → Git), with its defaults: how Update Project takes the upstream's
// commits, and where local changes in the way go meanwhile. Global, as the credential helper is
// (Cerebro's choice, open to change: IntelliJ keeps them by project).
registry.register({
  id: 'git.updateMethod',
  title: 'Update method',
  page: 'vcs/git',
  type: 'enum',
  default: 'merge',
  options: [
    { value: 'merge', label: 'Merge' },
    { value: 'rebase', label: 'Rebase' },
    { value: 'branchDefault', label: 'Branch Default' },
  ],
  scopes: ['global'],
});
registry.register({
  id: 'git.saveChanges',
  title: 'Clean working tree using',
  page: 'vcs/git',
  type: 'enum',
  default: 'shelve',
  options: [
    { value: 'stash', label: 'Stash' },
    { value: 'shelve', label: 'Shelve' },
  ],
  scopes: ['global'],
});
// IntelliJ's Gutter settings (Version Control → Confirmation), its words; their defaults are a claim.
registry.register({
  id: 'vcs.gutterMarkers',
  title: 'Highlight modified lines in the gutter',
  description:
    'Lines added, modified or gone since the last commit. A click shows them as they were.',
  page: 'vcs',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'vcs.stripeMarkers',
  title: 'Highlight modified lines in error stripe on the scrollbar',
  page: 'vcs',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});
registry.register({
  id: 'vcs.whitespaceMarkers',
  title: 'Highlight lines with whitespace-only modifications with a different color',
  page: 'vcs',
  type: 'boolean',
  default: false,
  scopes: ['global'],
});
registry.register({
  id: 'vcs.changedFolders',
  title: 'Highlight directories that contain modified files in the Project tree',
  page: 'vcs',
  type: 'boolean',
  default: false,
  scopes: ['global'],
});
// IntelliJ's Show options before: Update (Version Control → Confirmation); its Update Project
// dialog's Don't show again turns it off.
registry.register({
  id: 'vcs.showUpdateOptions',
  title: 'Show options before update',
  page: 'vcs',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});

function storageKey(scope: Scope, owner: string): string {
  return `cerebro.settings.${scope}.${owner}`;
}

/** A layer, loaded from the browser's storage. */
function layer(scope: Scope, owner: string): SettingsLayer {
  const result = new SettingsLayer(registry, scope);
  try {
    const saved = localStorage.getItem(storageKey(scope, owner));
    if (saved) result.load(JSON.parse(saved) as Record<string, unknown>);
  } catch {
    // Unreadable storage leaves the defaults.
  }
  return result;
}

// The Repository layer every project used until each had its own (2026-11-15): dropped, Ido's
// choice (decision "Settings").
try {
  localStorage.removeItem(storageKey('repo', 'cerebro'));
} catch {
  // Storage may be blocked; then nothing is read from it either.
}

const global = layer('global', 'user');
/** Each repository's layer, shared by its worktrees, by the repository's path. */
const repositories = new Map<string, SettingsLayer>();
const worktrees = new Map<string, SettingsLayer>();

// Set by the environments as they load, before any worktree's settings are read.
let repositoryOf: (worktree: string) => string | undefined = () => undefined;

/** How a worktree's repository is found: its project's path. */
export function setSettingsRepository(resolve: (worktree: string) => string | undefined): void {
  repositoryOf = resolve;
}

/** A repository's layer; a worktree in no project known is a repository of its own. */
function repositoryLayer(worktree: string): SettingsLayer {
  const repository = repositoryOf(worktree) ?? worktree;
  let found = repositories.get(repository);
  if (!found) {
    found = layer('repo', repository);
    repositories.set(repository, found);
  }
  return found;
}

/** The global settings alone, for global-only settings such as the theme. */
export const globalSettings = new Settings(registry, {
  global,
  repo: new SettingsLayer(registry, 'repo'),
  worktree: new SettingsLayer(registry, 'worktree'),
});

const byWorktree = new Map<string, Settings>();

/**
 * An environment's settings: its worktree's layer over its repository's (shared by the repository's
 * worktrees) over the global one.
 */
export function settingsFor(worktree: string | undefined): Settings {
  if (worktree === undefined) return globalSettings;
  let settings = byWorktree.get(worktree);
  if (!settings) {
    const own = layer('worktree', worktree);
    worktrees.set(worktree, own);
    settings = new Settings(registry, { global, repo: repositoryLayer(worktree), worktree: own });
    byWorktree.set(worktree, settings);
  }
  return settings;
}

/** Changes a setting where it's set, or for all the user's projects when it isn't, and saves it. */
export function change(settings: Settings, id: string, value: SettingValue): void {
  const scope = settings.scopeOf(id) ?? 'global';
  settings.layers[scope].set(id, value);
  save(settings, [scope]);
}

/** Saves the layers of `scopes` that `settings` uses. */
export function save(settings: Settings, scopes: readonly Scope[]): void {
  for (const scope of scopes) {
    const owner =
      scope === 'global'
        ? 'user'
        : [...(scope === 'repo' ? repositories : worktrees)].find(
            ([, l]) => l === settings.layers[scope],
          )?.[0];
    if (owner === undefined) continue;
    try {
      localStorage.setItem(storageKey(scope, owner), JSON.stringify(settings.layers[scope]));
    } catch {
      // Storage may be full or blocked; the settings still apply until reload.
    }
  }
}
// The lines Collapse Unchanged Fragments leaves by each change: IntelliJ's choices, 4 by default
// (`TextDiffSettingsHolder`'s CONTEXT_RANGE_MODES), its words (`DiffBundle`). A list for its slider
// (Claude's choice, open to change: the settings pages have no slider).
registry.register({
  id: 'diff.contextLines',
  title: 'Context lines',
  description:
    'The unchanged lines a diff shows by each change as Collapse Unchanged Fragments folds the rest; Disable folds none.',
  page: 'tools/diff',
  type: 'enum',
  default: '4',
  options: [
    { value: '1', label: '1' },
    { value: '2', label: '2' },
    { value: '4', label: '4' },
    { value: '8', label: '8' },
    { value: 'disable', label: 'Disable' },
  ],
  scopes: ['global'],
});
// Off by default, as IntelliJ's (`TextDiffSettingsHolder`'s MERGE_AUTO_APPLY_NON_CONFLICTED_CHANGES);
// its words, `DiffBundle`'s. On, the merge window takes them all as it opens, as IntelliJ's after its
// first rediff (`MergeThreesideViewer`: `applyNonConflictedChanges(ThreeSide.BASE)`).
registry.register({
  id: 'diff.merge.autoApplyNonConflicting',
  title: 'Automatically apply non-conflicting changes',
  description:
    "The merge window takes the changes that aren't in conflict, from both sides, as it opens.",
  page: 'tools/diff',
  type: 'boolean',
  default: false,
  scopes: ['global'],
});
// IntelliJ's (`DiffSettingsHolder`'s IS_INCLUDED_IN_NAVIGATION_HISTORY, OnlyIfOpen by default), its
// words `DiffBundle`'s: whether Back and Forward go to a diff's places.
registry.register({
  id: 'diff.navigationHistory',
  title: 'Include diffs in navigation history',
  description:
    'Whether Back and Forward go back to a diff: always, until its tab is closed, or never.',
  page: 'tools/diff',
  type: 'enum',
  default: 'open',
  options: [
    { value: 'always', label: 'Always' },
    { value: 'open', label: 'Until the diff is closed' },
    { value: 'never', label: 'Never' },
  ],
  scopes: ['global'],
});
// On by default, as IntelliJ's (`DiffSettingsHolder`'s GO_TO_NEXT_FILE_ON_NEXT_DIFFERENCE); its
// words, `DiffBundle`'s.
registry.register({
  id: 'diff.goToNextFile',
  title: 'Go to the next file after reaching last change',
  description:
    'In a diff window opened from a list, Next Difference (F7) pressed again at the last change goes on to the next file, and Previous Difference to the previous one.',
  page: 'tools/diff',
  type: 'boolean',
  default: true,
  scopes: ['global'],
});

/**
 * The line separator Settings' Line separator gives a file without one, on `platform` (Node's
 * `process.platform`, the app's): System-Dependent is Windows' on Windows, else Unix's, as
 * IntelliJ's (`CodeStyleSettings.getLineSeparator`, the system's).
 */
export function lineSeparatorFor(value: unknown, platform: string): LineSeparator {
  if (value === 'crlf') return '\r\n';
  if (value === 'cr') return '\r';
  if (value === 'system' && platform === 'win32') return '\r\n';
  return '\n';
}

/** Where the editor's tabs open and close, as Settings' Editor Tabs says. */
export const tabPolicy = (): TabPolicy => ({
  order: globalSettings.get('editor.tabs.sort')
    ? 'sorted'
    : globalSettings.get('editor.tabs.atEnd')
      ? 'atEnd'
      : 'afterActive',
  limit: globalSettings.get('editor.tabs.limit') as number,
  afterClose: globalSettings.get('editor.tabs.afterClose') as TabPolicy['afterClose'],
  // A session's: closing it by itself would put an agent at work out of sight.
  stays: (id) => sessionOf(id) !== undefined,
});

/** What's put in with its closing one as it's typed, as Settings' Smart Keys says. */
export const pairsTyped = (settings: Settings): Pairs => ({
  brackets: settings.get('editor.pairBrackets') as boolean,
  quotes: settings.get('editor.pairQuotes') as boolean,
});

/** The most sticky lines an editor shows, as the settings say: 0 when they aren't shown. */
export const stickyLinesMost = (settings: Settings): number =>
  settings.get('editor.stickyLines') ? (settings.get('editor.stickyLinesMost') as number) : 0;
