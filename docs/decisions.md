# Decisions

Agreed during the 2026-10-25 brainstorm unless dated otherwise. Each entry: the decision, why, and
what was rejected.

Read the index, then the entries that bear on the work at hand.

## Index

- [A standalone app, not a plugin or a fork](#a-standalone-app-not-a-plugin-or-a-fork): not a JetBrains plugin, not a VS Code fork
- [Electron](#electron): over Tauri
- [Agents are driven through their CLIs, not the Agent SDK](#agents-are-driven-through-their-clis-not-the-agent-sdk): Claude Code in a terminal, wrapped
- [Host process + UI, for local and remote use](#host-process--ui-for-local-and-remote-use): the host does the work; the UI talks to it
- [Language servers, not home-grown analysis](#language-servers-not-home-grown-analysis): navigation from existing language servers
- [Many worktrees must be proven solvable before building](#many-worktrees-must-be-proven-solvable-before-building): the spike's reason
- [First version scope](#first-version-scope): what v1 holds
- [Platforms (2026-10-25)](#platforms-2026-10-25): macOS, Windows, Linux, and repos in WSL
- [Remote mode soon after the shell (2026-10-25)](#remote-mode-soon-after-the-shell-2026-10-25): repos on another machine, after the shell
- [Modular means usable in isolation (2026-10-25)](#modular-means-usable-in-isolation-2026-10-25): each package works on its own
- [Testing in layers (2026-10-25)](#testing-in-layers-2026-10-25): unit, browser and end-to-end; CI; the playground at 100% too (changed 2026-11-03)
- [Pull requests (2026-10-25)](#pull-requests-2026-10-25): changes through PRs, Ido merges
- [Minimal dependencies: Cerebro writes its own components (2026-10-25)](#minimal-dependencies-cerebro-writes-its-own-components-2026-10-25): few dependencies
- [No UI framework: own reactive core, MobX-style (2026-10-25)](#no-ui-framework-own-reactive-core-mobx-style-2026-10-25): plain DOM and Cerebro's reactive core
- [The MobX-style API (2026-10-25)](#the-mobx-style-api-2026-10-25): the reactive core's API
- [JSX that builds DOM directly (2026-10-25)](#jsx-that-builds-dom-directly-2026-10-25): Cerebro's JSX runtime
- [The shell window (2026-10-25)](#the-shell-window-2026-10-25): the window's parts: stripes, tool windows, editor
- [Commands, menus and shortcuts (2026-10-25)](#commands-menus-and-shortcuts-2026-10-25): the command registry, keymaps, menus
- [Environment tabs (2026-10-25)](#environment-tabs-2026-10-25): a tab per open worktree
- [The main toolbar (2026-10-25)](#the-main-toolbar-2026-10-25): the menu, environment and branch selectors; the branch selector opens IntelliJ's branches popup (changed 2026-11-10)
- [The status bar (2026-10-25)](#the-status-bar-2026-10-25): its items' layout; the file's items are the active editor's, and their menus change them; Settings' Line separator for a file without one
- [The Electron app (2026-10-25)](#the-electron-app-2026-10-25): the main process; the toolbar as the title bar
- [Dialogs (2026-10-25)](#dialogs-2026-10-25): drawn in the page, not OS windows
- [Popups (2026-10-25)](#popups-2026-10-25): a search field over a list, not modal
- [Settings (2026-10-25)](#settings-2026-10-25): global, repository and worktree levels
- [The layout persists (2026-10-26)](#the-layout-persists-2026-10-26): the layout saved between runs
- [The shared index, first part (2026-10-26)](#the-shared-index-first-part-2026-10-26): one index for many worktrees, in the host
- [Find file (2026-10-26)](#find-file-2026-10-26): go to a file by name
- [The code editor (2026-10-26)](#the-code-editor-2026-10-26): CodeMirror, read-only, highlighted
- [The project tree (2026-10-26)](#the-project-tree-2026-10-26): a virtualised tree of the worktree's files, under the worktree's folder (2026-11-14)
- [Creating and removing worktrees (2026-10-26)](#creating-and-removing-worktrees-2026-10-26): from git worktree list
- [The protocol and the host (2026-10-26)](#the-protocol-and-the-host-2026-10-26): JSON-RPC over stdio
- [Plugins (2026-10-26)](#plugins-2026-10-26): the registry and its contribution points (changed 2026-11-04: settings, editors, saving, hosts)
- [Language servers, first part (2026-10-27)](#language-servers-first-part-2026-10-27): TypeScript 7's own server, basedpyright, bash-language-server, yaml-language-server (changed 2026-11-03), a lazy pool in the host, name matches meanwhile; a declaration's Go to definition shows its usages (changed 2026-11-13)
- [Navigation (2026-10-27)](#navigation-2026-10-27): Back and Forward, Recent Files (IntelliJ's Switcher, changed 2026-11-16), Recent Locations (added 2026-11-16), Go to Line, Select Opened File, Next and Previous Occurrence (added 2026-11-16), as IntelliJ's
- [Usages at the caret, and links with Ctrl held (2026-10-28)](#usages-at-the-caret-and-links-with-ctrl-held-2026-10-28): the language server's document highlights, IntelliJ's colours; a word with a definition as a link
- [Errors and warnings in the editor (2026-11-03)](#errors-and-warnings-in-the-editor-2026-11-03): from the language servers, pulled or pushed; IntelliJ's underlines, error stripe marks, the file's status, F2; the Problems tool window's File and Project Errors tabs; shell scripts' problems from the machine's `shellcheck`; files with errors marked in tabs and the Project tree
- [Quick fixes: Alt+Enter (2026-11-03)](#quick-fixes-altenter-2026-11-03): the language server's fixes at the caret, listed as IntelliJ's Show Context Actions, made as one edit; each keymap's keys
- [Code completion (2026-11-03)](#code-completion-2026-11-03): the language server's completions as one types and on Ctrl+Space, an import with them, undone as one; only those of the type expected on Ctrl+Shift+Space; each keymap's keys
- [Quick Documentation (2026-11-03)](#quick-documentation-2026-11-03): the language server's hover, on the pointer resting on a symbol and on Ctrl+Q; its Markdown drawn as DOM, the definition highlighted; each keymap's keys; a symbol's link shows its documentation in place; the Documentation tool window, following the caret (changed 2026-12-23)
- [JSON, CSS and HTML: a language server of Cerebro's own (2026-11-04)](#json-css-and-html-a-language-server-of-cerebros-own-2026-11-04): Microsoft's libraries behind LSP; schemas from the file or SchemaStore; per-file edits for Cerebro's client
- [Parameter Info (2026-11-04)](#parameter-info-2026-11-04): what's called at the caret, above it, on Ctrl+P and as arguments are typed; Escape passes a list not shown
- [The Git Log (2026-11-04)](#the-git-log-2026-11-04): the Git tool window's commits of every branch and tag, with IntelliJ's graph and ref colours, a page at a time; the selected commit's files, diffs and details; the branches pane, the Branch filter and Refresh; the text, User, Date and Paths filters; a toolbar that keeps to its width (changed 2026-11-07); a commit's right-click menu (changed 2026-11-11); Go To Hash/Branch/Tag (2026-11-11); Go to Parent and Child Commit (2026-11-11); the branches pane's toolbar (2026-11-12); the Log follows the refs (2026-11-12); refs that don't fit as one mark (2026-11-13); a merge's files, those it changes against every parent, as IntelliJ's (changed 2026-11-13), and Show Changes to Parents (2026-11-13); Compare Before with Local for a rename (2026-11-13); Graph Options (2026-11-13), with Collapse and Expand Linear Branches (2026-12-21); Create Patch… (2026-11-13), from the Commit window and the Shelf too (2026-11-13); Open on GitHub in a commit's menu (2026-11-16), and for a file, opened or its link copied (2026-11-16); the graph laid out as IntelliJ's, the whole graph at once, with long edges cut short (changed 2026-12-18), and View Options' Long Edges (2026-12-18)
- [The Switcher (2026-11-04)](#the-switcher-2026-11-04): Ctrl+Tab's popup of tool windows and open tabs, as IntelliJ's; letting Ctrl go opens the one selected; IntelliJ's mnemonics
- [The image viewer (2026-11-04)](#the-image-viewer-2026-11-04): image files in a viewer of their own, as IntelliJ's: its zoom, chessboard, grid, toolbar, keys and image line
- [Prettier, the first plugin, and Settings → Plugins (2026-11-04)](#prettier-the-first-plugin-and-settings--plugins-2026-11-04): Reformat with Prettier from the editor's menu, on Ctrl+Alt+Shift+P, on save and on paste, with the project's own package; its settings where IntelliJ has them; a Plugins page, each on until turned off
- [Code folding (2026-11-04)](#code-folding-2026-11-04): the language server's folds, or the grammar's where it has none, with IntelliJ's placeholders, chevrons and colours; each keymap's keys
- [Logging in to remotes (2026-11-08)](#logging-in-to-remotes-2026-11-08): git's and ssh's prompts asked of the page through askpass, as IntelliJ's; its login dialog and SSH dialogs, Remember in the system's keychain, Use credential helper (off by default)
- [Pushing (2026-11-08)](#pushing-2026-11-08): IntelliJ's Push dialog, from Git → Push… (Ctrl+Shift+K) or the Commit window's Commit and Push…, or the Log's Push All up to Here… (changed 2026-11-11); the remote and the branch there chosen in it, or a remote defined; Push tags; the warning when the remote has diverged, with Fetch and Force Push; the commits and the selected one's files; the checked-out branch to its upstream; Pushing… on the status bar; how it went in a notification
- [Notifications (2026-11-08)](#notifications-2026-11-08): IntelliJ's balloons and the Notifications tool window's timeline, from its source and theme; a commit says how it went in one
- [Code Style: the indent (2026-11-08)](#code-style-the-indent-2026-11-08): IntelliJ's options and defaults, per language too, a file's indent detected as IntelliJ's, shown on the status bar, with its menu
- [Updating the project (2026-11-09)](#updating-the-project-2026-11-09): IntelliJ's Update Project (Git → Update Project…, Ctrl+T, and the Push banner's Update project…): its dialog, Merge or Rebase; fetch, then merge or rebase, local changes in the way shelved or stashed; Updating… on the status bar; how it went in IntelliJ's words, with View Commits; at conflicts, the Conflicts dialog, then on (changed 2026-11-11)
- [Merge conflicts (2026-11-09)](#merge-conflicts-2026-11-09): IntelliJ's Conflicts dialog (Accept Yours, Accept Theirs, Merge…) and its merge window, three panes kept level, in its colours; from Git → Resolve Conflicts…, the Commit window's Merge Conflicts group, and Update Project; Resolve Simple Conflicts, Group by directory and undo in the merge window (2026-11-13); the result's problems and typos shown (2026-12-24)
- [The editor's Git submenu (2026-11-13)](#the-editors-git-submenu-2026-11-13): IntelliJ's `Git.ContextMenu` in the editor's context menu, its tabs' and the Project view's, after Local History: the file's actions, Resolve Conflicts, then the repository's, of the commands Cerebro has
- [A Markdown file's preview (2026-11-13)](#a-markdown-files-preview-2026-11-13): Editor, Editor and Preview, or Preview, from three buttons at the tab bar's end, as IntelliJ's Markdown editor; the split turned round, dragged and kept
- [A tool window's shortcut activates it (2026-11-12)](#a-tool-windows-shortcut-activates-it-2026-11-12): Alt+1, Alt+9 and the rest show the window with its content focused, or hide it if it has the focus, as IntelliJ's
- [Edit → Duplicate Line or Selection (2026-11-12)](#edit--duplicate-line-or-selection-2026-11-12): IntelliJ's `EditorDuplicate`, on Ctrl+D in a code editor, ahead of Show Diff's Ctrl+D; Duplicate Entire Lines in Find Action
- [Comment with Line Comment and Block Comment (2026-11-13)](#comment-with-line-comment-and-block-comment-2026-11-13): IntelliJ's `CommentByLineComment` and `CommentByBlockComment` on Ctrl+/ and Ctrl+Shift+/, in place of CodeMirror's own keys; each keymap's keys
- [Move Line Up and Down (2026-11-13)](#move-line-up-and-down-2026-11-13): IntelliJ's `MoveLineUp` and `MoveLineDown` on Alt+Shift+Up and Down; each keymap's keys; Delete Line on Ctrl+Y; Start New Line, Move Caret to Matching Brace, Extend and Shrink Selection, Join Lines, Toggle Case, Scroll Up and Down, Cyclic Expand Word, Start New Line Before Current, Split Line, Scroll to Center, Page Top and Bottom, Move Caret to Code Block Start and End, Increase and Decrease Font Size, Move Statement Up and Down (JSON's, YAML's and HTML's too)
- [Bookmarks (2026-11-14)](#bookmarks-2026-11-14): IntelliJ's line bookmarks, Toggle Bookmark on F11, in the gutter and the Bookmarks tool window, kept per worktree
- [Call Hierarchy (2026-11-14)](#call-hierarchy-2026-11-14): IntelliJ's `CallHierarchy` on Ctrl+Alt+H, the callers of the function at the caret in the Hierarchy tool window; Type Hierarchy on Ctrl+H (2026-12-03) and Method Hierarchy on Ctrl+Shift+H (2026-12-24)
- [Quick Definition (2026-11-14)](#quick-definition-2026-11-14): IntelliJ's `QuickImplementations` on Ctrl+Shift+I, a popup of the declaration's lines
- [Go to Implementation and Go to Type Declaration (2026-11-14)](#go-to-implementation-and-go-to-type-declaration-2026-11-14): IntelliJ's `GotoImplementation` and `GotoTypeDeclaration` on Ctrl+Alt+B and Ctrl+Shift+B, from the language servers
- [Go to Super Method (2026-11-14)](#go-to-super-method-2026-11-14): IntelliJ's `GotoSuperMethod` on Ctrl+U, where the gutter's up marker goes
- [Next Method and Previous Method (2026-11-14)](#next-method-and-previous-method-2026-11-14): IntelliJ's `MethodDown` and `MethodUp` on Alt+Down and Alt+Up, by the file's structure; scrolled as IntelliJ's `CENTER_DOWN` and `CENTER_UP` (changed 2026-11-16)
- [Optimize Imports (2026-11-14)](#optimize-imports-2026-11-14): IntelliJ's `OptimizeImports` on Ctrl+Alt+O, the language server's Organize Imports
- [The Structure tool window (2026-11-14)](#the-structure-tool-window-2026-11-14): the active file's symbols as a tree (Alt+7), from its language server, read again as it changes; a selected symbol shown in the editor, Enter or double click going to it, as IntelliJ's defaults
- [Scratch files (2026-11-14)](#scratch-files-2026-11-14): IntelliJ's New Scratch File (Ctrl+Alt+Shift+Insert), a language from a popup, the last chosen first; kept in the app's folder, listed under Scratches and Consoles in the Project view
- [Multiple carets (2026-11-23)](#multiple-carets-2026-11-23): several carets, as IntelliJ's: Add or Remove Caret (Alt+Shift+click) and rectangular selection (Alt or middle drag), read from the keymap; Add Selection for Next Occurrence, Unselect Occurrence, Select All Occurrences, Add Carets to Ends of Selected Lines; Clone Caret Above and Below; Column Selection Mode (2026-12-04)
- [Several rows selected in a tree (2026-11-23)](#several-rows-selected-in-a-tree-2026-11-23): Ctrl or Cmd+click, Shift+click and Shift with the keys, Ctrl or Cmd+A, as Swing's trees in IntelliJ; `ui-tree`'s model keeps a lead and a set; the Project view's Delete, Cut, Copy and Paste and the shelf's Unshelve and Delete take them all
- [The app's icon (2026-11-23)](#the-apps-icon-2026-11-23): Ido's, as SVGs on a blue tile (a small one for 32 px and under, one for the Dock); PNG and ICO made from them for the window and Dock
- [ESLint and Stylelint (2026-12-24)](#eslint-and-stylelint-2026-12-24): the project's own, asked about first: their problems with the language server's in editors, diffs and the Problems window; their fixes on Alt+Enter, by a command and on save
- [Inspect Uncommitted Files (2026-12-24)](#inspect-uncommitted-files-2026-12-24): the errors and warnings of every file changed since the last commit, in the Find window
- [Typos (2026-12-24)](#typos-2026-12-24): misspelled words marked in comments, strings, declared names and Markdown, by Chromium's own checker; Alt+Enter's suggestions and Save to dictionary; Settings → Editor → Proofreading
- [Actions on Save (2026-12-24)](#actions-on-save-2026-12-24): Reformat code and Optimize imports as a file's saved, or before a commit, from its language server, off to start with; and on what's selected in the Project view
- [Files' encodings (2026-12-23)](#files-encodings-2026-12-23): told by a file's bytes, and kept as it's saved; the status bar's menu converts it, or reads it in another
- [Find Usages in the Find window (2026-12-23)](#find-usages-in-the-find-window-2026-12-23): the lines, by folder and file, on Alt+F7; Show Usages, the popup, on Ctrl+Alt+F7
- [Every file's diff in one tab (2026-12-23)](#every-files-diff-in-one-tab-2026-12-23): Show All Diffs in the Commit window, Agent Changes and the Log: a whole change read down one page
- [Full Screen, Distraction Free and Zen modes (2026-12-23)](#full-screen-distraction-free-and-zen-modes-2026-12-23): the editor alone, its text in the middle; the window filling the screen; both
- [The editor's tabs, as Settings say (2026-12-23)](#the-editors-tabs-as-settings-say-2026-12-23): a limit, WebStorm's 10; folders told where names are the same; their order; the tab shown after one closes
- [View → Active Editor (2026-12-23)](#view--active-editor-2026-12-23): Soft-Wrap, whitespace, line numbers and indent guides for one editor until its tab closes, and settings for all
- [Annotate in a diff (2026-12-23)](#annotate-in-a-diff-2026-12-23): Annotate with Git Blame from either side's gutter, in tabs and diff windows, an agent's lines naming their session
- [Where a file was left (2026-12-23)](#where-a-file-was-left-2026-12-23): its caret, its top line and what's folded, kept between editors and between runs
- [Tabs and splits: the rest of WebStorm's (2026-12-23)](#tabs-and-splits-the-rest-of-webstorms-2026-12-23): Close Tabs to the Left and Right, Split and Move, the opposite group, Unsplit, going between splits; Hide All Tool Windows, by a double click on a tab too
- [Highlight Usages in File (2026-12-23)](#highlight-usages-in-file-2026-12-23): a symbol's usages kept as the caret moves on (Ctrl+Shift+F7), F3 going between them; a word's or the selected text's too
- [Colours previewed in the gutter (2026-12-23)](#colours-previewed-in-the-gutter-2026-12-23): a style sheet's colours, a swatch each, clicked to pick another, written as the one it replaces was
- [More languages coloured in the editor (2026-12-23)](#more-languages-coloured-in-the-editor-2026-12-23): SCSS, Sass and Less by CodeMirror's packages; Vue and Svelte as HTML; SQL, XML, TOML, Dockerfile, Go, Rust, Java and others by its legacy modes; files known by their names
- [File nesting, and what the Project view shows (2026-12-23)](#file-nesting-and-what-the-project-view-shows-2026-12-23): what's compiled from a file folded under it, by rules changed in File Nesting…; Sort By, Folders Always on Top, File Details, Ignored Files, Scratches and Consoles, in the view's Options
- [Go to Test, and Reopen Closed Tab (2026-12-23)](#go-to-test-and-reopen-closed-tab-2026-12-23): from a file to its tests and back, by their names (Ctrl+Shift+T); the editor tab closed last, where it was
- [Lines changed since the last commit, marked in the gutter (2026-12-23)](#lines-changed-since-the-last-commit-marked-in-the-gutter-2026-12-23): bars and triangles in the gutter and on the error stripe; a click shows the lines as they were, with Rollback Lines and Show Diff
- [Icons per file type (2026-12-23)](#icons-per-file-type-2026-12-23): IntelliJ's own, by a file's name, then its extension, wherever files are listed; plain folders
- [Method separators (2026-12-23)](#method-separators-2026-12-23): a line over each function and method, off to start with
- [Comparing files (2026-12-23)](#comparing-files-2026-12-23): two selected in the Project view, one with another or with the editor's, and the editor with the clipboard; two folders
- [TODO comments and their tool window (2026-12-23)](#todo-comments-and-their-tool-window-2026-12-23): coloured in the editor; listed for the project, the current file, or the changed files
- [Who wrote each line (2026-12-23)](#who-wrote-each-line-2026-12-23): in the annotations, the session whose turn wrote a line, from the turns' snapshots; a click shows the turn
- [Session History (2026-12-23)](#session-history-2026-12-23): every Claude Code session there has been, found by what was said in it, opened on its Chat at that message
- [EditorConfig (2026-12-23)](#editorconfig-2026-12-23): what a project’s `.editorconfig` files say of a file goes over the settings, in its editor and as it’s saved
- [Breadcrumbs (2026-12-23)](#breadcrumbs-2026-12-23): the classes and functions the caret is in, in a bar by the text, as WebStorm's
- [Sticky lines (2026-12-23)](#sticky-lines-2026-12-23): the classes and functions the text at the top is in, kept there, as WebStorm's
- [Inlay hints (2026-12-22)](#inlay-hints-2026-12-22): types, parameters’ names and enum values the code leaves out, shown in it, from the language server; Settings → Editor → Inlay Hints
- [Review notes (2026-12-22)](#review-notes-2026-12-22): notes on lines of an agent's work, in the editor and a Review window, sent to a session as one prompt; how a prompt reaches a session
- [Markdown's language server (2026-12-22)](#markdowns-language-server-2026-12-22): Cerebro's own, on Microsoft's library: links, headings, renaming, links that go nowhere
- [Keys go to the open popup (2026-12-22)](#keys-go-to-the-open-popup-2026-12-22): wherever the focus is, the topmost first, as IntelliJ's
- [Formatters with the installer (2026-12-22)](#formatters-with-the-installer-2026-12-22): Ruff for Python and shfmt for shell scripts, from PyPI, pinned by hash
- [The installer (2026-12-22)](#the-installer-2026-12-22): electron-builder; NSIS for Windows, a disk image for macOS, an AppImage for Linux; unsigned for now; made and tested by a workflow run by hand
- [The name "Cerebro IDE" (2026-12-22)](#the-name-cerebro-ide-2026-12-22): the app's name where it's shown, and its data folder moved once from the earlier name's
- [Agent sessions (2026-12-22)](#agent-sessions-2026-12-22): the project's Claude Code sessions, kept by the host from their hooks, listed in the Agent Sessions tool window, each opening in a tab kept open when switching; New Session; Follow Session; its menu; indicators; groups; its prompts; its Chat view
- [Settings in Find Action (2026-12-24)](#settings-in-find-action-2026-12-24): found after the actions; on or off turned there, any other opened in Settings
- [Analyze Stack Trace (2026-12-24)](#analyze-stack-trace-2026-12-24): a trace pasted from elsewhere, the project's files in it links
- [Tests run from the gutter (2026-12-24)](#tests-run-from-the-gutter-2026-12-24): Vitest's, Playwright's, Jest's, Mocha's and Node's own, one, a group or a whole file, in the file's tab of the Terminal; the Tests tool window, with what failed and Rerun Failed Tests; Run with Coverage, its lines marked in the editor
- [npm scripts (2026-12-24)](#npm-scripts-2026-12-24): run from a `package.json`'s gutter or Run npm Script…, each in a tab of the Terminal
- [Paired brackets and quotes (2026-12-24)](#paired-brackets-and-quotes-2026-12-24): the closing one put in as the opening one is typed, by Settings → Smart Keys
- [Tabs kept open when switching (2026-12-22)](#tabs-kept-open-when-switching-2026-12-22): Keep Open When Switching in a tab's menu: the tab in every worktree's editor area, its content its own worktree's
- [What no longer waits for Ido (2026-12-25)](#what-no-longer-waits-for-ido-2026-12-25): the open questions gone through: what Claude builds, what's left as it is, and what's still Ido's
- [The board (2026-12-25)](#the-board-2026-12-25): the project's tasks for its agents, a card each, in a tab: started in a session, whose state moves it, until the user says it's done
- [Smooth scrolling (2026-12-31)](#smooth-scrolling-2026-12-31): what made it lag, measured; the islands' corners drawn over them, not cut round; no listener that holds up the wheel; Electron kept
- [Two copies of Cerebro at once (2026-12-25)](#two-copies-of-cerebro-at-once-2026-12-25): `npm run app` on a data folder of its own, one copy to a data folder, and terminals without Cerebro's own variables
- [Phase 1's end (2026-12-17)](#phase-1s-end-2026-12-17): phase 1 ends at the inspection work: the Log's graph as IntelliJ's, a file's history in its own tab, AI sessions in a side panel as tabs, a release, and the gaps in daily use; everything else waits for Ido's word at the end; phase 2 takes Orca as its inspiration
- [Code vision (2026-12-03)](#code-vision-2026-12-03): IntelliJ's line above each definition, its usages (from the language server) and its author (from git blame); a click finds the usages or annotates
- [Mouse shortcuts in the keymaps (2026-11-16)](#mouse-shortcuts-in-the-keymaps-2026-11-16): IntelliJ's in each ready-made keymap (Ctrl+click, Ctrl+Alt+click, Back on the mouse's button), run as its dispatcher runs them; Add Mouse Shortcut on the Keymap page; the editor's caret put where they're pressed
- [The editor's actions as commands (2026-11-16)](#the-editors-actions-as-commands-2026-11-16): each a command named as IntelliJ's, on where the focused editor has it, for Find Action, the Keymap page and IntelliJ's menus (Code, Refactor); its keys still the editor's, stopping there once run
- [Git → Current File → Show History (2026-11-12)](#git--current-file--show-history-2026-11-12): the editor's file's commits on HEAD, as IntelliJ's file history, through its renames (2026-11-29), in a tab of their own beside the Log with the selected one's diff and IntelliJ's rows' menu (2026-12-21); a folder's, or several files', in the Log
- [Git → Current File → Show History for Selection (2026-11-16)](#git--current-file--show-history-for-selection-2026-11-16): the editor's selected lines followed back through the file's commits, in IntelliJ's dialog
- [Git → Current File → Compare with Revision (2026-11-12)](#git--current-file--compare-with-revision-2026-11-12): the editor's file as it is against one of its commits, chosen in IntelliJ's File Revisions popup, its commit message below
- [Git → Current File → Compare with Branch or Tag (2026-11-12)](#git--current-file--compare-with-branch-or-tag-2026-11-12): the editor's file as it is against a branch or a tag chosen in IntelliJ's Select Branch to Compare popup; the not-in-branch error in IntelliJ's words; a Project view folder's files that differ, in the Changes tool window
- [Git → Current File → Show Diff (2026-11-12)](#git--current-file--show-diff-2026-11-12): the editor's file against its last commit, as IntelliJ's Compare with the Same Repository Version (named Show Diff for git); Ctrl+D from the Project view
- [Documents saved before git actions (2026-11-12)](#documents-saved-before-git-actions-2026-11-12): every modified document saved first, before the git actions IntelliJ saves before (read from its source); a file that can't be saved doesn't stop the action
- [Diffs of images and other binary files (2026-11-11)](#diffs-of-images-and-other-binary-files-2026-11-11): why an image's diff loaded forever; the host gives binary sides as bytes; IntelliJ's Side by Side, and Swipe, Onion Skin and Difference from GitHub; another binary file's status line
- [Cherry-Pick (2026-11-11)](#cherry-pick-2026-11-11): the Log's commit picked onto HEAD, from its toolbar or commit menu, as IntelliJ's: an empty pick skipped, the Conflicts dialog at conflicts then the pick committed; Continue and Abort Cherry-Pick in the Git menu; Revert Commit, the same way (changed 2026-11-11)
- [Git → Rebase… (2026-11-11)](#git--rebase-2026-11-11): IntelliJ's Rebase dialog: `git rebase`, the base, Modify options; --onto's new base and another branch as fields that move; then on through conflicts as Continue Rebase
- [Git → Manage Remotes… (2026-11-11)](#git--manage-remotes-2026-11-11): IntelliJ's Git Remotes dialog: the remotes as Name and URL, origin first; Add, Remove and Edit through Define Remote
- [Git → Reset HEAD… (2026-11-11)](#git--reset-head-2026-11-11): IntelliJ's Reset Head dialog: Reset Type (Mixed, Soft, Hard) and To Commit with Validate; `git reset`, recorded in Local History; and the Log's Reset Current Branch to Here…, with Keep (changed 2026-11-11); the Log's Undo Commit… (changed 2026-11-11); the Log's Edit Commit Message…, as IntelliJ's in-memory reword (changed 2026-11-13); the Log's Fixup… and Squash Into…, through the Commit window (changed 2026-11-17); the Log's Drop Commit, as its in-memory drop (changed 2026-11-13); the Log's Interactively Rebase from Here…, IntelliJ's Rebasing Commits dialog (changed 2026-11-17); Undo and Edit again in their notifications (changed 2026-11-13)
- [Git → New Tag… (2026-11-11)](#git--new-tag-2026-11-11): IntelliJ's Tag dialog: Tag Name, Force (only over a tag that exists), Commit with Validate, and Message, which makes it annotated; and New Tag… on a commit in the Log (changed 2026-11-11)
- [Windows keep their size and place (2026-11-11)](#windows-keep-their-size-and-place-2026-11-11): a project's window and its diff window open as they were left, for the screens there are, if on one
- [The diff viewer, as IntelliJ's (2026-11-11)](#the-diff-viewer-as-intellijs-2026-11-11): two editors and a divider, in IntelliJ's colours by kind; Synchronize Scrolling, Align Changes Highlighting, Collapse Unchanged Fragments (4 lines of context), Previous and Next Difference (F7), the toolbar and its gear; the ignore and highlighting policies; the unified viewer; a window of its own, or a tab if chosen (Show Diff in Editor Tab), through the list it was opened from; Appearance (whitespace, line numbers, indent guides, soft wraps)
- [Git → Merge… (2026-11-10)](#git--merge-2026-11-10): IntelliJ's Merge dialog: `git merge` and the branch (local, then remote), one merged already said so; Modify options (with -m, the commit's message); then on as Pull goes
- [Fetch and Pull (2026-11-10)](#fetch-and-pull-2026-11-10): Git → Fetch, every remote with --prune; Git → Pull…, IntelliJ's dialog (the remote, its branch, Modify options), merged, or rebased as Update Project with --rebase; at conflicts, the Conflicts dialog, then the merge committed; Git → Branches… and New Branch…
- [Branches (2026-11-10)](#branches-2026-11-10): IntelliJ's branches popup from the toolbar's branch selector: New Branch…, the local and remote branches, each with its menu: Checkout (Open Worktree for one checked out in another), New Branch from it, Rebase onto it, Merge it, Rename, Delete (with Restore and Delete Tracked Branch; a remote branch's too); Checkout Tag or Revision…; the tags, with Checkout, Merge and Delete; Recent first; from Git → Branches… too (changed 2026-11-13)
- [Committing a merge, and the Git menu's merge and rebase actions (2026-11-09)](#committing-a-merge-and-the-git-menus-merge-and-rebase-actions-2026-11-09): the Commit window commits a merge as IntelliJ's, with git's message; Git → Commit Merge, Abort Merge, and the Rebase menu (Abort, Continue, Skip Commit), shown while under way
- [Annotate with Git Blame (2026-11-09)](#annotate-with-git-blame-2026-11-09): who last changed each line and when, in a column of the gutter before the line numbers, as IntelliJ's; from the gutter's menu and Git → Current File; its menu's Close Annotations, Show Diff, View (columns, Colors, Names, Show Diff On Hover), Copy Revision Number, Annotate Revision, Annotate Previous Revision and Options; a click shows the commit in the Log
- [Reformat Code (2026-11-04)](#reformat-code-2026-11-04): the file, or the selection, formatted by its language server on Ctrl+Alt+L, undone as one, with IntelliJ's hint of the lines changed; JSON, CSS and HTML by Cerebro's server; each keymap's keys
- [File Structure (2026-11-04)](#file-structure-2026-11-04): the file's symbols in a popup on Ctrl+F12, as a tree, narrowed as one types; bash's flat symbols nested by the host; JSON, CSS and HTML's from Cerebro's server; each keymap's keys
- [Rename (2026-11-04)](#rename-2026-11-04): in place on Shift+F6, as IntelliJ's, the file's other uses changing as it's typed (2026-12-24); the servers' edits in every file, saved; Next and Previous Highlighted Error in the keymaps
- [Local History (2026-11-03)](#local-history-2026-11-03): IntelliJ's Show History (a file's or a folder's), Revert and Put Label; records kept as a chain of worktree snapshots
- [Saving: one save at a time (2026-11-03)](#saving-one-save-at-a-time-2026-11-03): saves run one after another; a file's read while it's saved isn't a change on disk; on Windows, a save waits for git to let go of the file
- [The shelf and the stash (2026-11-03)](#the-shelf-and-the-stash-2026-11-03): IntelliJ's Shelve and Unshelve, git's stash; Shelf and Stash tabs in the Commit window; the Git menu; Create Patch from the shelf (2026-11-13)
- [Committing from the Commit tool window (2026-11-02)](#committing-from-the-commit-tool-window-2026-11-02): checkboxes, Amend, the message, `git commit --only`; a file edited listed at once, saved as it's committed (changed 2026-11-11); some of a file's changes alone, by a checkbox by each in its diff (2026-12-25)
- [Phase 1 is WebStorm's functionality (2026-11-03)](#phase-1-is-webstorms-functionality-2026-11-03): phase 1 clones IntelliJ's important parts, phase 2 adds AI features, phase 3 reworks the UI/UX from use; change inspection as IntelliJ's, uncommitted only
- [Copy Path/Reference on a tab (2026-11-03)](#copy-pathreference-on-a-tab-2026-11-03): absolute path, file name, path from the content root, as IntelliJ's submenu
- [Paste from History and Paste as Plain Text (2026-12-25)](#paste-from-history-and-paste-as-plain-text-2026-12-25): the last 100 texts copied, in WebStorm's chooser; a paste nothing formats
- [Plugins loaded from disk (2026-12-25)](#plugins-loaded-from-disk-2026-12-25): Install Plugin from Disk…, a folder with a manifest, copied and run in the page as Cerebro's own, asked about first; no isolation
- [Generate, Override and Implement Methods (2026-12-25)](#generate-override-and-implement-methods-2026-12-25): a class's constructor, accessors and inherited members, written from what TypeScript's server answers
- [Changing keys on the Keymap page (2026-11-01)](#changing-keys-on-the-keymap-page-2026-11-01): any action's shortcuts, as IntelliJ's page; kept per ready-made keymap
- [Gutter markers: what a member implements or overrides (2026-10-28)](#gutter-markers-what-a-member-implements-or-overrides-2026-10-28): worked out from the servers' symbols, definitions and implementations; IntelliJ's icons
- [Scrollbars over the content (2026-10-27)](#scrollbars-over-the-content-2026-10-27): Cerebro's own thumbs, as IntelliJ's; the browser's hidden; tracks clear of the corner and the gutters, never drawn, pressed to page
- [Window buttons in full screen on macOS (2026-10-27)](#window-buttons-in-full-screen-on-macos-2026-10-27): real ones kept in the window, as IntelliJ's
- [The window's colours follow the theme (2026-10-27)](#the-windows-colours-follow-the-theme-2026-10-27): the window controls in the theme's colours
- [Tabs that don't fit (2026-10-27)](#tabs-that-dont-fit-2026-10-27): the strip scrolls, the cut edge fades, a chevron lists every tab
- [Several terminals (2026-10-27)](#several-terminals-2026-10-27): the Terminal tool window's shells as tabs, a + button; Find in a terminal, and Clear Buffer
- [Islands Dark and Islands Light (2026-10-27)](#islands-dark-and-islands-light-2026-10-27): the light theme measured; chosen in Settings, or synced with the OS
- [Ready-made keymaps (2026-10-27)](#ready-made-keymaps-2026-10-27): IntelliJ's and VS Code's, for Windows and Linux and for macOS, chosen in Settings; IntelliJ's others (Eclipse, Emacs, NetBeans, Sublime Text, Visual Studio…) from its files
- [Search Everywhere (2026-10-27)](#search-everywhere-2026-10-27): double Shift; tabs for All, Classes, Files, Symbols, Actions and Text, as IntelliJ's
- [Search (2026-10-26)](#search-2026-10-26): Find in Files over ripgrep; Find and Replace in a file, as IntelliJ's; the search and replace history (changed 2026-11-13); the Find window's tabs and Preview Source (2026-11-29)
- [Editing and saving (2026-10-26)](#editing-and-saving-2026-10-26): documents that outlive tabs, keeping their place; saving on its own, as IntelliJ; conflicts with the disk asked about; deleted files' tabs closed; the Edit menu, Undo named
- [Opening a project (2026-10-26)](#opening-a-project-2026-10-26): projects as tabs in a window, a host per project; the Welcome window
- [A basic IDE before git and agent management (2026-10-26)](#a-basic-ide-before-git-and-agent-management-2026-10-26): open, edit, search, navigate, language servers first
- [The Commit tool window's toolbar (2026-10-26)](#the-commit-tool-windows-toolbar-2026-10-26): open a file or its diff, group, roll back
- [Instructions for Claude: rules and skills (2026-10-26)](#instructions-for-claude-rules-and-skills-2026-10-26): CLAUDE.md, rules by path, skills
- [Agent turns (2026-10-26)](#agent-turns-2026-10-26): a snapshot before and after each turn; listed in the Agent Changes tool window
- [Agent status and resuming (2026-10-26)](#agent-status-and-resuming-2026-10-26): from Claude Code's hooks; sessions resumed
- [Changes and diffs (2026-10-26)](#changes-and-diffs-2026-10-26): the Commit tool window, side-by-side diffs; F4 from a diff to the code
- [Terminals and the Claude tool window (2026-10-26)](#terminals-and-the-claude-tool-window-2026-10-26): xterm's headless core, Cerebro's renderer
- [The look: WebStorm's Islands theme (2026-10-26)](#the-look-webstorms-islands-theme-2026-10-26): matched to WebStorm, pixel by pixel
- [CI: quick, and few minutes (2026-10-26)](#ci-quick-and-few-minutes-2026-10-26): the Linux checks in parallel jobs and shards first (changed 2026-12-22), then macOS and Windows
- [End-to-end tests (2026-10-25)](#end-to-end-tests-2026-10-25): the built app, driven by Playwright
- [Desktop conventions in the UI (2026-10-25)](#desktop-conventions-in-the-ui-2026-10-25): an application, not a website
- [CodeMirror 6, not Monaco (2026-10-25)](#codemirror-6-not-monaco-2026-10-25): why CodeMirror
- [Build tooling: the minimal, mainstream set (2026-10-25)](#build-tooling-the-minimal-mainstream-set-2026-10-25): TypeScript, Vite, Vitest, ESLint, Prettier
- [Name: Cerebro](#name-cerebro): to check before publishing
- [Where it lives and where it's developed](#where-it-lives-and-where-its-developed): the WSL development distro; nothing installed on the NAS
- [Goal: a tool first, ideally published](#goal-a-tool-first-ideally-published): for Ido first
- [Process: lean until the foundation runs (2026-10-25)](#process-lean-until-the-foundation-runs-2026-10-25): pieces land before they're perfect

## A standalone app, not a plugin or a fork

- **Not a JetBrains plugin.** A plugin limits the UX Cerebro is after and forces every user to pay
  for an IntelliJ licence; Cerebro should be free to use.
- **Not a VS Code fork or extension.** Inheriting a large IDE loses the edge of a simple tool that
  doesn't defocus the user. Open-source building blocks (CodeMirror, language servers) are used
  instead.
- Claude first suggested the plugin route as the cheaper path. Ido rejected it for the reasons
  above.

## Electron

Ido has Electron experience and none with Tauri. Tauri was considered and rejected: it's not
practically the same. It replaces the Node backend with Rust, while the libraries Cerebro needs
(language-server clients, node-pty for terminals, git helpers) are Node. It also renders on each
OS's own webview, and the Linux one (WebKitGTK) is the weak spot. Its memory saving is small next
to the language servers, which are Node processes either way.

## Agents are driven through their CLIs, not the Agent SDK

Cerebro is a wrapper around agent CLIs running in terminals (Claude Code first; other CLI agents
later). Structured events can come from the CLI's hooks. Ido never intended to use the SDK.

The SDK's terms for third-party apps were raised as a concern; with the CLI approach Ido considers
it irrelevant (Cerebro provides a wrapper, users bring their own CLI).

## Host process + UI, for local and remote use

Cerebro must work both locally (repos on the laptop, local terminal) and remotely (connect to a
server such as the NAS and work against repos there). So:

- a **host** process (Node) runs where the repos live and owns git, the file system, language
  servers, agent terminals and the index;
- the **Electron app** is only the UI and talks to the host over one protocol, locally or through
  an SSH tunnel. Local mode = the app starts its own host.
- Rule from day one: **the UI never touches the file system.**

Same shape as VS Code Remote and JetBrains Gateway.

## Language servers, not home-grown analysis

Precise navigation comes from existing language servers (list in `features.md`). Claude first
called matching IntelliJ's quality a multi-year project; that assumed writing analysis from
scratch, which is unnecessary. Wiring up the servers is days of work.

## Many worktrees must be proven solvable before building

Ido: it doesn't matter if it takes more work to perfect, but there must be a proper solution
before committing. Approach:

- agents use their own tools, not Cerebro's language servers, so only worktrees the human is
  inspecting need one: a lazy pool, warm servers for active worktrees, idle ones shut down;
- a Cerebro-owned tree-sitter index keyed by git blob hash, shared across worktrees, gives instant
  search and name-based navigation everywhere, including cold worktrees.

**Validated by the spike on 2026-10-25** (`spike-multi-worktree.md`): on ag-charts, a worktree at
an indexed commit indexes in 25 ms, a warm whole-repo tsserver costs about 1 GB, and name-based
results cover tsserver's ~7 s warm-up (recall near 100%, noisy for common member names).

## First version scope

The GUI, the worktree list with each worktree bound to a resumable session, the agent change
inspection view, and navigation (go to definition, find usages) through language servers.
Kanban, 3-way merge and the rest come after.

**Updated 2026-10-25:** navigation covers **all target languages** in the first version (TS/JS,
HTML, CSS, JSON, Markdown, Bash, Python, YAML), not TypeScript first. Ido chose this over Claude's
suggestion of TS/JS first. Milestones are in `plan-v1.md`.

## Platforms (2026-10-25)

Cerebro runs natively on **macOS, Windows and Linux**, and against repos inside **WSL**. Ido's work
laptop is a Mac, development happens on WSL, and he wants native Windows and Linux too. A host
inside WSL is reached the same way as a remote one, so WSL comes with remote mode.

## Remote mode soon after the shell (2026-10-25)

Not in the very first milestone, but right after the main shell is ready. It's tested on Ido's
development machine (WSL) and his other Windows laptop, **not the NAS**: the rule against
installing this project's tooling on the NAS stays. Testing it there before the work laptop was
considered and dropped by Ido.

## Modular means usable in isolation (2026-10-25)

The code principle in `architecture.md` (modular, clean, decoupled, extensible, plugins) means
specifically: **every part of the system is developed and tested in isolation, so any part could
be used as a standalone library if ever needed.** The reactive core, the JSX runtime, the docking
layout, the tree view, the protocol, the blob index, the LSP client, the session store and so on
each stand on their own, with their own tests and no hidden dependency on the rest of Cerebro.

## Testing in layers (2026-10-25)

1. **Unit tests with full coverage**, first, for every part.
2. **Integration and end-to-end tests** after that, defined later, probably on real browsers with
   Playwright.

**The playground too (changed 2026-11-03).** The playground (the app's page) had been left out of
the unit tests and coverage, tested only end to end. Ido, asked how far its tests should go: "100%
like the rest". Every file of its `src/` is now unit-tested in the browser at 100%, with fake hosts
(`FakeHost`) and a fake desktop bridge (`test/app-bridge.ts`).

- **The page itself** (`main.tsx`, `welcome.tsx`, `boot.ts`) runs as it's imported, so it has a
  test file for each way it starts: in a browser, in the app, on macOS, after a reload.
- **Why:** the tests found bugs the end-to-end tests hadn't, each test failing without its fix:
  stale answers taken over newer ones, a tree model loading twice, a dropdown giving its popup's
  focus back to its button, a dialog opened from a popup drawn under it, the Branch dropdown kept
  for a folder without git, and two ellipses on Find in Files and Replace in Files.

**CI (2026-10-25):** GitHub Actions, one Linux job running `npm run check` and the build. Per-OS
runs (macOS, Windows) are only needed for the end-to-end browser tests, so they come with those
(Ido's call). Unit tests don't depend on the OS. This replaced the plan's "CI on all three OSes
from the start".

CI skips changes that touch only Markdown files (`paths-ignore: ['**.md']`), since no check covers
them (Prettier ignores `*.md`). If checks are ever made required for merging, this needs revisiting:
a skipped workflow's checks stay "Pending" and block the PR ([workflow syntax docs](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)).

## Pull requests (2026-10-25)

Changes go through pull requests, so `main` stays green: commit on a branch, push, open a PR, CI
runs on it, and **Ido merges; Claude never merges**. Why now: it keeps broken code off `main`, and
it's how Cerebro itself is meant to be used (agents work on branches, a human inspects before the
work lands).

- **Exception (Ido):** changes that touch only Markdown files may go straight to `main`. PRs are
  mostly for CI, and Markdown files don't go through CI.
- **Not enforced yet.** The repo is private in a free GitHub organization, which doesn't get
  protected branches ([transfer docs](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)),
  so this is a working rule (`CLAUDE.md`), not a lock. It can be enforced once the repo is public
  or the org is on a paid plan.
- **Tooling:** Claude opens PRs and reads CI results with the `gh` CLI, installed in
  `~/.local/bin` on Ido's development machine (no sudo), logged in as Ido.

## Minimal dependencies: Cerebro writes its own components (2026-10-25)

Ido plans to implement all components and keep dependencies to a minimum; the ecosystem around a UI
framework doesn't matter to him. Cerebro writes: docking, menus, trees, lists, tabs, dialogs, the
diff and merge views, the reactive core, the JSX runtime, the host's LSP client, and git access
(by running the `git` CLI).

Libraries used, because writing them isn't worth it:

| library                                          | for                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| Electron                                         | the app shell                                                                  |
| CodeMirror 6                                     | the editor core                                                                |
| xterm.js's headless terminal (`@xterm/headless`) | the terminal emulator's parser and screen state; Cerebro draws it (2026-10-26) |
| node-pty                                         | terminals in the host                                                          |
| web-tree-sitter and grammars                     | the shared index                                                               |
| the language servers                             | precise navigation and diagnostics                                             |
| ripgrep                                          | text search                                                                    |

Rejected: dockview or FlexLayout for docking (Claude's earlier suggestion), since Cerebro builds its
own.

## No UI framework: own reactive core, MobX-style (2026-10-25)

The UI is plain TypeScript and DOM with Cerebro's own reactive layer. Ido's original Cerebro was
React; he asked for Claude's opinion and agreed with it. Why:

- **The plugin boundary is the DOM.** Plugins hand Cerebro DOM elements, not components tied to
  a framework and its version.
- **IDE components are imperative anyway.** The editor, the terminal, virtualised trees of 12k+
  files and drag-to-dock all end up as direct DOM control.
- **Precedent.** VS Code's workbench is vanilla TypeScript with its own component layer (claim,
  from Claude's knowledge).

Shape of the reactive layer:

- **Core:** signal, computed, effect and batch, with automatic dependency tracking.
  - **An effect's first run is batched, as its later ones are** (fixed 2026-11-15, from the
    review of that day): a write it made to what it read flushed at once, before it had any
    sources, so it wasn't run again (measured: an effect counting a signal up to 5 left it at 1).
    A failure as it's made, its run's or the runs its writes cause, leaves no effect.
- **On top, a MobX-style layer:** observable model objects with computed values and actions.
  Its API is in the next entry; decorators were Claude's suggestion, not a decision.
- **No implicit deep observability through proxies**, as in MobX. It's slow and surprising for
  IDE-sized data.
- **Instead, two explicit types:**
  - observable collections (array, map, set) that report changes in bulk, for example "these 40
    nodes changed", which virtualised views need;
  - an observable type for nested objects (Ido's requirement), opt-in per object rather than
    applied by a proxy.

Rejected:

- **React:** ties plugins to a framework.
- **Solid:** offered as a middle ground with one dependency; not needed.

## The MobX-style API (2026-10-25)

Ido chose each of these from options Claude laid out.

- **Models are inferred.** A class calls `makeObservable(this)` once in its constructor:
  - fields become observable;
  - getters become computed values;
  - methods become auto-actions.

  **Changed 2026-10-25:** methods were plain actions, which are untracked, so a query method such as
  `toolWindows.isVisible(id)` called from a binding never updated. Found while writing the layout
  model. Methods are now auto-actions, as in MobX's `makeAutoObservable`: a plain, tracked call from
  inside an effect or computed value, a batched and untracked action anywhere else. Explicit
  `action()` stays untracked.

  Reads and writes are plain property access (`wt.branch = 'feature'`), and JSX binds them as
  `{() => wt.label}`. It works with `Object.defineProperty` on the instance, after class fields are
  initialised. A subclass calls it again for its own fields.
  - Rejected: an annotation map (MobX's `makeObservable(this, {...})`, each name written twice)
    and signal fields (`wt.branch()`, `wt.branch.set(x)`, noisy at every use).

- **Nested objects are stored as-is.** Assigning a plain object to an observable field makes the
  field observable, not the object's contents. Nested data is observable only when wrapped
  explicitly:
  - in `observableObject({...})`, which has a fixed shape: its keys are made observable when it's
    created;
  - or in a nested model.

  Adding keys later needs an observable map.
  - Rejected: deep conversion on assignment, which is implicit and costs time proportional to the
    object's size.

- **Collections have explicit methods.**
  - `ObservableArray` has `get(i)`, `set(i, x)`, `push`, `splice` and iteration; without proxies,
    `arr[i] = x` can't be tracked.
  - `ObservableMap` and `ObservableSet` follow the built-in `Map` and `Set` API.
  - Each collection reports changes in bulk (for example, a splice of 40 items at index 120) for
    virtualised views.
- **Effects run synchronously**, right after the outermost action or batch ends, as in MobX.
- **Settled after the test review (2026-10-25),** choices of Claude's, open to change, each
  pinned by a test:
  - **A run that throws keeps what it read before:** an effect or computed value that throws partway
    through still depends on what its previous run read, so a change to any of it runs it again
    and it can recover. Before, it lost what the failed run didn't reach and stopped reacting to it
    (as MobX does).
  - **Computed values never write,** not even from an `untracked` part or an action; before, those
    got past the check.
  - **Effects don't own effects created inside them:** they live until disposed. Ownership is the
    JSX runtime's (regions own what they render); owning them in the core would dispose the views
    `EnvironmentEditors` renders inside its effect.
  - **Plain arrays and objects in a model aren't observed** (as decided above; the test covers
    `push` on a plain array).
  - Rejected: running on a microtask, which coalesces more but makes tests wait and ordering
    harder to follow.

Smaller defaults, proposed by Claude; Ido didn't comment on them:

- Writes are allowed anywhere, and actions only batch them. A development-time warning for writes
  outside actions (MobX's strict mode) can come later.
- A computed value notifies only when its value changes (`Object.is`), with an optional custom
  comparison.
- Every effect returns a disposer that fits the `Disposable` pattern.

## JSX that builds DOM directly (2026-10-25)

Ido likes JSX, so the UI uses it. TypeScript compiles JSX to calls into Cerebro's own runtime
(`jsxImportSource`), which creates real DOM elements: no library, no virtual DOM.

- **Reactivity is bound explicitly.** JSX builds the DOM once; a reactive part is a function,
  `{() => worktree.branch}`, which becomes an effect updating just that node.
- **It works with web components and shadow DOM:**
  - custom elements are created like any tag;
  - rich data is set as properties rather than attributes, with explicit `prop:` / `attr:` for the
    ambiguous case;
  - JSX can render into a shadow root.
- "No templating" means no string templates and no compiler step beyond TypeScript's own JSX
  transform.

**The runtime's API (2026-10-25)**, chosen by Ido from options Claude laid out:

- **Events are written `on:<event>`**, with the DOM event name exactly as dispatched:
  `on:click`, and `on:dock-change` for a custom element's event. Rejected: React's `onClick`,
  which mangles custom event names.
- **Components run once and receive reactive values as functions**, the same rule as in JSX
  itself: `<Label text={() => wt.label} />` updates, while a plain value is static. Rejected:
  passing models for components to read.
- **No list or conditional helpers yet.** `<For>` (keyed lists) and `<Show>` are added with the UI
  components that need them, designed against `ObservableArray`'s bulk changes. Until then,
  function children cover dynamic content.

Also needed, without a choice to make:

- effects created while rendering belong to an owner, and are disposed when their part of the DOM
  is replaced or removed; `render()` returns a disposer;
- `ref` callbacks;
- `style` as a string or an object;
- SVG: known SVG tag names are created in the SVG namespace, because JSX creates children before
  their parents.

## The shell window (2026-10-25)

Ido chose each of these from options Claude laid out.

- **IntelliJ's fixed docking areas, not free docking.**
  - Tool windows live in left, right and bottom areas, each showing at most a primary and a
    secondary window. Left and right stack them (primary on top); bottom puts them side by side
    (primary on the left).
  - As in IntelliJ's new UI, the icons sit only on the sides, in a stripe on the left and one on
    the right. Each stripe's top part holds its side's area, split into primary and secondary.
    Its bottom part holds the bottom area: the left stripe its primary (left) part, the right
    stripe its secondary (right) part.
  - **Corrected 2026-10-25:** Ido first added a top area, then withdrew it. The new UI has no top
    stripe.
  - The bottom area spans the full width between the stripes; the left and right areas stop above
    it, as in IntelliJ (Ido, correcting Claude's first version, where the side areas took the full
    height).
  - The editor area sits in the centre, with tabbed splits.
  - Why: it matches "same GUI", and it's much simpler than letting any panel dock anywhere.
  - Rejected: free docking, as in dockview or VS Code's editor groups everywhere.
- **Plain elements, not web components.**
  - Components are functions that return DOM.
  - CSS is plain, with a `cerebro-` class prefix.
  - Why: a dense IDE UI would otherwise fight shadow roots on focus, keyboard navigation, events
    and styling.
  - Plugins may still use shadow DOM inside their own panels.
- **Themes are CSS custom properties.**
  - Colours, sizes and fonts are `--cerebro-*` variables, and a theme is a set of values. The first
    themes are IntelliJ-like dark and light.
  - Plugins use the same variables.
- **Browser first, Electron later.**
  - `npm run dev` serves the shell, viewed in a browser (WSL forwards `localhost` to Windows).
  - Electron wraps the same page as the last step (done; see "The Electron app").

**The editor area's view** (built 2026-10-25, while Ido tried the tool windows):

- Each group has a tab strip and shows its active tab's content.
- Tabs activate on click and close with their button or a middle-click.
- Dragging a tab:
  - reorders it within its strip;
  - moves it into another group's strip at a position, or into a group by dropping on its content;
  - splits a group when dropped near one of its edges, within 25% of the width or height. An
    overlay shows the half the new group will take.
- Each group's view is rendered once and moved when the tree changes, so its content isn't
  recreated by splits and moves elsewhere. A known limit: moving a node out of the page and back
  resets scroll positions inside it.
- Switching tabs re-renders the content. Keeping each tab's content alive comes with the real
  editor.

Build order:

1. the layout model (pure TypeScript, tested in Node);
2. the layout view, with a dev page (`npm run dev`, `packages/playground`), brought forward so Ido
   can try the UI as it grows. First focus, at Ido's request: tool windows (drag and drop between
   groups, opening and closing) and the theme CSS;
3. the menu bar and status bar;
4. the Electron wrapper.

Until code review starts, a PR may bundle several of these commits (`CLAUDE.md`).

## Commands, menus and shortcuts (2026-10-25)

Built for Ido's requirements in `features.md` ("The window's parts").

- **One registry behind everything.** Menus, context menus, toolbars and shortcuts all trigger
  commands (`@cerebro-ide/commands`), as IntelliJ's actions do.
  - A command has an id, a label with `&` before its mnemonic, a handler, and optionally an
    enabled check, a checked state (for toggles) and `dialog` (shown with `…`).
- **Menus are built from contributions.**
  - Each contribution names a menu id (`main`, `main/file`, `editor/tab`), a group and an order.
  - Groups are separated automatically; submenus refer to other menus.
  - Hidden items and stranded separators are removed.
- **The keymap:**
  - **Keys:** shortcuts are read from the physical key, so they work on any keyboard layout; `Mod`
    is Cmd on macOS and Ctrl elsewhere.
  - **Sequences:** multi-chord shortcuts such as `Ctrl+K Ctrl+S` work, as in IntelliJ.
    Fixed after the test review (2026-10-25), where probes found a chord bound alone was
    unreachable once it also started a sequence, and a started sequence swallowed the next key
    however much later:
    - a sequence waits only if an enabled command is bound to a longer one;
    - a started sequence is abandoned after 2 seconds (claim: IntelliJ's default wait, not
      checked), or when the window loses focus;
    - a chord also bound alone runs when the wait times out, or when the next chord breaks the
      sequence;
    - a chord that breaks a started sequence is swallowed, so it doesn't type or run something
      else (as before).
  - **Layers:** the user's bindings come first, and can remove defaults; then a ready-made keymap's
    (decision "Ready-made keymaps", 2026-10-27).
- **The menu component** (`@cerebro-ide/ui-menu`) is the menu bar's dropdowns and every context
  menu.
  - Full keyboard navigation, including mnemonic letters (several items sharing a letter cycle,
    as on Windows).
  - Keys an open menu handles don't reach the app's shortcuts.
  - It stays inside the window, and gives focus back when it closes.
- **The hidden menu bar expands in place, as in IntelliJ** (Ido's screenshot):
  - clicking ☰ shows the bar where the button was, with File open below its name;
  - Alt plus a letter, or Alt alone, expands it the same way;
  - it collapses back to ☰ when the menu closes.

  Mnemonics in the bar are underlined while a menu is open or Alt is held. Claude first opened a
  separate vertical menu from ☰; Ido pointed to IntelliJ's behaviour instead.

- **Expanded, the hidden bar takes over the whole toolbar row**, as IntelliJ does on Windows, rather
  than sitting beside the toolbar's other items (Ido).
- **On macOS, the menu belongs in the system menu bar** (Ido's preference): hidden at the top of the
  screen until the pointer goes there.
  - Built in the desktop app from the same registry (see "The Electron app"). Electron's docs:
    `Menu.setApplicationMenu` sets the macOS application menu, whose first submenu always has the
    app's name.
  - Claim, still to check on a Mac: in full screen the system menu bar hides until the pointer
    goes to the top, as the OS's own behaviour.
  - Windows and Linux keep the ☰ behaviour.
- **Menu items as in IntelliJ, matched by measurement** (Ido's screenshot), in units of the
  height of a capital letter, since the screenshot's display scale is unknown:
  - item spacing was already IntelliJ's (2.8× there, 2.9× here), so the height stayed;
  - separators shrank to IntelliJ's ~0.4×, from 1×;
  - commands may have an icon, drawn at ~1.4× in the check mark's column, through an `icon`
    callback in the menu services.
- **Views stay free of the menu package.** They report events such as `onTabContextMenu`, and the
  app opens the menu.

## Environment tabs (2026-10-25)

The outer of the two tab layers (`features.md`): one tab per open environment (a worktree with its
session), in a row under the main toolbar across the full width. IntelliJ has no equivalent, since
it gives each project its own window, so the design is Claude's.

- **Model:** `Environments` in `@cerebro-ide/layout`.
  - Each `Environment` has its own `EditorArea`; the tool-window layout stays shared, as Ido
    confirmed.
  - Opening a worktree that's already open switches to its tab.
  - Closing a tab activates the next one, or the previous for the last.
- **Tabs** (`EnvironmentTabs`), styled as IntelliJ's window tabs (Ido's screenshot):
  - equal widths filling the row, the label centred;
  - labelled by the app: the playground shows "environment – active file", as IntelliJ shows
    "project – file";
  - the active tab is a rounded pill on the editor colour;
  - the row shows only with two or more environments open;
  - click or Enter to switch, × (on hover) or middle-click to close, drag to reorder;
  - a **+** opens another environment, and tabs have a context menu.

  Claude's first version had a badge, name and branch per tab and was always shown; Ido pointed to
  IntelliJ's instead.

- **Editor areas** (`EnvironmentEditors`): each open environment's is rendered once and kept, hidden,
  while inactive, so switching back finds its splits, tabs and content exactly as they were.
- **The toolbar's environment selector** shows the active environment and opens worktrees as
  tabs; the branch selector acts on the active one.
- **For later:**
  - tool-window contents are re-rendered on a switch rather than kept alive;
  - agent-session status on the tabs comes with agent sessions (milestone 6).

## The main toolbar (2026-10-25)

`@cerebro-ide/ui-toolbar`, across the top of the window (the shell's `header`), as in IntelliJ's
new UI.

- **Left:** the menu bar (☰), the environment selector and the branch selector.
  - The environment selector is IntelliJ's project widget: the worktree's initials on a colour that
    stays the same for its name, then the name.
- **Right:** icon buttons that run commands, such as Search Everywhere and Settings, with tooltips
  that show their shortcuts.
- **The selectors are menus from the registry**, so choosing gets keyboard navigation, mnemonics and
  a check mark on the current choice.
  - Dynamic lists, such as worktrees and branches, register a command per entry.
  - A searchable picker like IntelliJ's branch popup can come later.
- **The playground's worktrees and branches are samples** until the host can list real ones.
  Switching updates the branch selector and the status bar.
- **The branch selector opens IntelliJ's branches popup** (changed 2026-11-10): the repository's
  branches, read from git, each with its actions (decision "Branches"). The samples keep their
  pretend branches, in a browser.

## The status bar (2026-10-25)

`@cerebro-ide/ui-statusbar`, at the bottom of the window across its full width (the shell's
`footer`), as in IntelliJ.

- **It only lays items out.** What goes on it is still to be discussed; Ido expects it to show
  running background tasks, services, and basic information about the active environment, session
  and file.
- **Short of room (added 2026-11-16),** the right side's items keep their size and the left side's
  give way: the short ones keep theirs while there's room for them, and the long one (the file's
  path) is cut short with an ellipsis. Before, both sides' items kept
  their size and ran over each other: seen in the app at 1280 pixels wide, a long file path on the
  left pushed the Claude item over the caret's position and the line separator. Claude's choice,
  open to change; IntelliJ's own isn't read.
- **Apps and plugins add items:**
  - left or right (right by default, where IntelliJ keeps most widgets), ordered;
  - reactive text and an optional icon;
  - a tooltip with the command's shortcut;
  - a command run on click, with the item's context (changed 2026-11-08);
  - hidden while it says so, as IntelliJ hides a widget for a file it doesn't apply to (changed
    2026-11-08);
  - an optional progress bar, determinate or indeterminate, for background tasks. It stops
    animating when the user prefers reduced motion.
- **The playground's items were samples at first:** environment, active file, a fake indexing
  task, position, separator, encoding, indent and file type. The file's are real now (below).
- **The file's items are the active editor's (changed 2026-11-08),** as IntelliJ's widgets
  (PositionPanel, LineSeparatorPanel, EncodingPanel, CodeStyleStatusBarWidget, read in its source):
  - shown for a file shown as text once it's read; hidden for a diff, an image, a file that can't
    be read, and no file. Before, they were fixed texts shown for every tab;
  - the position is the caret's `line:column`, with what's selected: `12:5 (10 chars, 1 line
break)`, counting code points, as IntelliJ does. Clicking it opens Go to Line on the active
    editor, focused or not, as IntelliJ's;
  - the line separator is the file's first: LF, CRLF or CR (a file with only `\r` was read as LF
    before, changed 2026-11-08). Its tooltip is IntelliJ's, `Line Separator: \n`;
  - the encoding is the file's (changed 2026-12-23: it was always UTF-8), and a byte order mark is
    kept. IntelliJ shows UTF-8 for a file with one too (its charset's name);
  - the indent is the one the editor uses (changed 2026-11-08): the Code Style's, or the file's
    own, detected; see "Code Style: the indent".
- **Their menus change them, as IntelliJ's popups (changed 2026-11-08),** opened above the item
  with the active editor's file as their context (a status item takes a menu, as it takes a
  command; a menu's heading can depend on its context, and a command can be left out of a menu
  where it doesn't apply, as IntelliJ's Add BOM for a file that has one):
  - **Line Separator:** IntelliJ's three items, `CRLF - Windows (\r\n)`, `LF - Unix and macOS
(\n)` and `CR - Classic Mac OS (\r)`, the file's own disabled. The file is converted and saved
    at once, as IntelliJ's AbstractConvertLineSeparatorsAction writes it (from its source);
  - **File Encoding:** Remove BOM, or Add BOM, whichever applies, saved at once, as IntelliJ's
    RemoveBomAction and AddBomAction; then the encodings (see "Files' encodings");
  - **the indent's:** see "Code Style: the indent".
- **Settings' Line separator (added 2026-11-16),** Code Style's first, as IntelliJ's General tab
  (`GeneralCodeStyleGeneralTab`, its words from ApplicationBundle): System-Dependent (the
  default), Unix and macOS (\n), Windows (\r\n) and Classic Mac OS (\r), "Applied to new files". As
  IntelliJ's (`FileDocumentManagerImpl.getLineSeparator`, `CodeStyleSettings.getLineSeparator`,
  read from its source), a file read without a line break of its own (a new one, a line alone)
  joins its lines with it once they're added, System-Dependent being Windows' on Windows and
  Unix's elsewhere; the status bar says it. The file's worktree's setting, as Code Style's
  others. The file keeps it while it's open, as IntelliJ's document keeps it once taken; IntelliJ
  takes it at the first save, Cerebro as the file is read (a claim that the difference shows only
  when the setting changes while the file is open).

## The Electron app (2026-10-25)

`packages/app`: the main process and a preload script, around the same page `npm run dev` serves.

- **Electron 44.9.3**, pinned; 45.0.0 was out for under two weeks.
- **The toolbar is the title bar**, as in IntelliJ's new UI. From Electron's docs:
  - `titleBarStyle: 'hidden'` removes the title bar; on Windows and Linux `titleBarOverlay` draws
    the window controls over the page, coloured as the toolbar; macOS keeps its traffic lights,
    placed with `trafficLightPosition`;
  - the toolbar has `app-region: drag`, and its buttons and menus `no-drag`;
  - CSS `env(titlebar-area-x)` and `env(titlebar-area-width)` give the room the controls leave. The
    toolbar pads its right side by what they take, and its left by 80px on macOS.

  Measured on Linux (WSLg) at 1440px: the controls take 113px and the toolbar pads 119px.

- **The page is locked down**: context isolation, the sandbox, no Node. The preload script only
  tells the page it's in the app and on which platform (`window.cerebro`); the page tags `<html>`
  with `cerebro-app` and `cerebro-platform-<platform>` for its CSS. The window opens no other
  windows and navigates only within its own origin (files, for the built page).
- **Sandboxed preloads must be CommonJS** (Electron's docs), so the preload is a `.cts` file.
- **Two ways to run it:**
  - `npm run app` builds the main process, starts Vite on the playground and opens Electron on it,
    so the page reloads as the code changes; stopping either stops both.
  - Otherwise it loads the built page (`npm run build:web -w @cerebro-ide/playground`), so the
    page is built with relative URLs.
- **Tests:** the window's options and the main process, with Electron mocked; the preload and the
  real window by a smoke run with Playwright's Electron support, not yet in CI.
- **The macOS application menu** shows the page's `main` menu (ui-menu's `syncNativeMenu`):
  - the page turns its menus into a plain tree (labels without mnemonics, `…` for dialogs, enabled
    and checked states, shortcuts as accelerators) and sends it over IPC whenever it changes; the
    main process rebuilds the menu each time, since Electron's docs say a set menu's items can't be
    added or removed;
  - the main process takes only known fields from the tree, never roles, and frames it with the
    system's app menu (named from `productName`) and Window menu;
  - a click sends the command back to the page, which runs it with the menu bar's context;
  - **shortcuts stay the page's**: the menu shows them, but clicks an accelerator triggers are
    ignored (Electron reports `triggeredByAccelerator`), so the keymap is the only thing that runs
    them, with its chords and user bindings. Sequences of several chords show no accelerator.
  - The in-window menu bar isn't shown there.
- **Windows and Linux have no native application menu** (2026-10-26): the menu bar is the page's
  own, and Electron's default menu (with its own Alt handling and shortcuts) is suppressed with
  `Menu.setApplicationMenu(null)`, which Electron's docs say also removes the window's menu bar.
  Found while chasing a CI flake on Linux where, after Alt+F, clicks waited forever; a claim that
  the default menu caused it, measured only by the flake stopping.

  Measured on Linux: the IPC both ways, and Electron building the template (roles, checkboxes,
  accelerators such as `Command+Plus`). Claims, still to check on a Mac:
  - the page still receives the keys of shortcuts the menu shows (if the menu took them first,
    those commands would do nothing);
  - copy and paste in text fields work without an Edit menu of Electron's roles. **Not so**
    (changed 2026-11-13), by Ido's report from a Mac: Cmd+V didn't paste in the search popup,
    whose field keeps the app's shortcuts from it. So a text field's editing keys (Undo, Redo,
    Cut, Copy, Paste) are the Edit commands' anywhere, popups', dialogs' and the find bar's fields
    too, as a field's own are in IntelliJ: the page runs them before the field's own handlers.
    Measured on Linux by a test (a popup's Ctrl+V reaches the app's paste); on a Mac, still a
    claim. Rejected: Electron's Edit roles in the macOS menu, since the page's keymap runs the
    same keys and whether both would run (pasting twice) can't be checked without a Mac. Open to
    change.

- **A Content-Security-Policy** (2026-10-26) in the built page: only the page's own scripts, styles,
  images and fonts (the last two also as data: URLs); no inline scripts or styles, no eval, no
  objects, no `<base>`, no forms. Added by a Vite plugin at build time only, since the dev server
  injects inline styles. The page's inline `<style>` moved to `playground.css`. Measured with an e2e
  test: the policy is there, Electron's warning is gone, and opening the popups, dialogs and menus
  breaks no rule. Inline `style` strings set through JSX would break it (the JSX runtime sets those
  with `setAttribute`); none are used, and the e2e test would catch one.
- **The display scale** (2026-10-26; Ido: the OS's scale by default, a setting to override it):
  - **Measured under WSLg:** Electron saw a scale of 1 while Windows was at 150% (AppliedDPI 144),
    so the app looked zoomed out. WSLg doesn't pass Windows' scale on.
  - **Auto** leaves the scale to Electron natively. Under WSL (the kernel's version names
    Microsoft) it reads Windows' `AppliedDPI` from the registry through `reg.exe` (0.1 s; PowerShell
    took 2.6 s) and forces it, falling back to Electron's if that fails.
  - **The setting** Appearance › Display scale is global only: Auto, or 100% to 300%.
  - **Applied with Chromium's `--force-device-scale-factor`** before the app is ready. It isn't in
    Electron's list of switches, but `appendSwitch` passes it to Chromium. Measured: device pixel
    ratio and Electron's scale factor both 1.5, and the window controls overlay stays consistent,
    since everything scales together. Chosen over the page's zoom factor, which would scale the
    page but not the window controls drawn over it (a claim, from how zoom works; not measured).
  - **On macOS the switch is ignored** (measured in CI, 2026-10-26: the switch set to 1.25, the
    screen's scale and the page's device pixel ratio both 1). There the page is zoomed instead,
    by the scale chosen over the screen's, through the window's `zoomFactor`; the traffic lights
    keep the OS's size, which is how macOS draws them anyway. The zoom is worked out from the
    primary display when a window opens. Claude's choice, open to change.
    With no scale forced the zoom is set to 1, and it's set again once the page has loaded: a zoom
    kept from the last run overrode the window's `zoomFactor` (measured in CI: 1.25 after going
    back to Auto, with `zoomFactor` 1).
  - **Applies on the next start,** since Chromium fixes the scale when it starts; the setting says
    so. Until settings files exist, the page sends the choice to the main process, which keeps it
    in `display.json` in its data folder.
  - E2E tests: the default matches Windows' scale under WSL (Electron's elsewhere), and a chosen
    125% applies after a restart. Both fail without the feature.
- **Still to do:** packaging is milestone 3.

## Dialogs (2026-10-25)

`ui-dialog`: modal dialogs, as IntelliJ's, first of the dialogs and popups added to milestone 1
(`plan-v1.md`).

- **In the page, not separate OS windows.** IntelliJ's dialogs are their own windows; Cerebro's
  are drawn over the window, so they work the same in the browser and in Electron.
  - Nothing behind takes the pointer: a layer covers the window, without dimming it, since
    IntelliJ doesn't.
  - Presses on the layer don't take the focus from the dialog.
  - The layer is `app-region: no-drag`, so the title-bar toolbar doesn't drag the desktop window
    from under a dialog. (Claim: Chromium subtracts a covering no-drag element from the drag
    region; not yet checked by dragging.)
- **The keyboard stays in the dialog:**
  - Tab and Shift+Tab cycle through its controls;
  - Escape cancels; Enter accepts, unless the focus is on a button (which Enter presses) or in a
    multi-line field, or OK is disabled;
  - keys don't reach the app's shortcuts. The menu bar, which listens to the whole window, stands
    aside while any `aria-modal` element is open. Measured in the app: Alt+F and Ctrl+Shift+N do
    nothing while a dialog is open.
  - Closing gives the focus back to what had it.
- **Layout:** a title bar with a close button, the content, then the buttons at the bottom right:
  Cancel then OK on macOS, OK then Cancel elsewhere, as IntelliJ on each. The primary button is
  the accent colour. Opens centred; the title bar drags it, always keeping 40px of it in the
  window.
- **API:** `openDialog({ title, content, ok: { label, enabled, accept }, cancelLabel, width })`
  returns a handle whose `result` resolves with what OK accepted, or undefined. Dialogs stack.
  `confirmCancel` (added 2026-11-13, for the merge window) is asked before Cancel, Escape or the
  close button closes it.
- **`prompt()`** asks for a line of text: OK is enabled once the text is non-blank and valid, and
  the reason it isn't shows under the field in the error colour. It replaced the playground's
  `window.prompt` for New Worktree and New Branch.
- New theme variables: `--cerebro-input`, `--cerebro-input-border`, `--cerebro-error`.
- **Mnemonics** (added 2026-12-25; Claude's, open to change): Alt with a letter presses a button,
  ticks a checkbox or goes to a field, not on macOS, where Option types characters. A label marks
  its letter with `&`, as menus' do; inside a dialog's content, `mnemonic()` draws it. The letters are
  WebStorm's, read from an installed WebStorm's messages (2024.2.1); a label of Cerebro's own, or
  one WebStorm gives none, has none. They're underlined while Alt is held, as IntelliJ's themes do
  (a claim, from memory). One that's off or hidden doesn't answer.
- **Not yet:** while a dialog is open, the macOS native menu's commands still run.

## Popups (2026-10-25)

`ui-popup`: a search field over a list, as IntelliJ's Search Everywhere, Go to File and branch
popup; the second of the dialogs and popups added to milestone 1.

- **Not modal:** a press outside, leaving the window, or resizing it closes the popup. Presses in
  its owner (the button it opened from) are left to the owner, which toggles it.
- **Keyboard:** the search field keeps the focus (clicks on items don't take it). Up and Down move,
  wrapping; Page Up and Page Down jump 10; Enter chooses; Escape closes. Keys typed into it don't
  reach the app's shortcuts. Closing gives the focus back.
- **Placement:** at the top centre (15% down, 600px wide) for Search Everywhere and Go to File;
  below an element (360px) for pickers, kept inside the window.
- **The caller searches:** `openPicker({ items: (query) => … })`, read reactively, so a list in
  hand uses `fuzzyFilter` and the host's search can come later without changing the popup. Items
  have a label, a muted detail and shortcut, an icon, and a group, shown with a header over each.
- **Matching** (`match`, `fuzzyFilter`): the query's characters in order, ignoring case. Scores
  favour adjacent runs and word starts (after a separator, or a camelCase capital), then shorter
  names. Each character's placement is searched among its likely spots (right after the previous
  match, a word start, or its first occurrence), since taking the first occurrence greedily ranked
  `st` higher in `pasta` than in `src/styles.css` (found by a test). Matched letters show in the
  accent colour, bold. IntelliJ's matching is richer; this is the start.
- **Toolbar dropdowns** can open a popup instead of a menu (`popup` instead of `menu`). The
  environment and branch dropdowns now open searchable pickers: an action (New Worktree…, New
  Branch…), then the list, the current one checked.
- **In the playground:** Go to File (Ctrl+Shift+N) and Search Everywhere (Ctrl+Shift+A; files, then
  enabled actions with their shortcuts) use it; Go to File no longer uses `window.prompt`. Actions
  run from there without a context, so tab commands don't show; a proper action context comes with
  the real Search Everywhere.
- **A long list is drawn 200 rows at a time** (changed 2026-12-23: decision "Find file").

## Settings (2026-10-25)

`settings` (the model) and `ui-settings` (the Settings dialog), from milestone 1's "settings layered
global → repo → worktree".

- **Registered settings:** each has an id (`editor.fontSize`), a title, a page, a type (boolean,
  number with optional min, max and integer, string, or enum with options) and a default. A setting
  may name the scopes it can be set in; a theme is global only.
- **Layers:** global (the user's), repo (shared by its worktrees) and worktree. An environment sees
  the narrowest layer that sets a valid value, then the default. All of it is reactive.
- **Values from files are checked:** invalid values of known settings are dropped; values of
  unknown settings are kept, since their plugin may not be loaded yet, and are checked again when
  read.
- **The dialog**, as IntelliJ's: a search field over a tree of pages, the page's settings on the
  right, and OK, Cancel and Apply. Above the page, the scope being edited: Global, Repository,
  Worktree (named after the repo and worktree). Choices of Claude's, open to change:
  - each setting shows its value at the scope being edited, inherited unless set there; one set
    there has its title in the accent colour and a Reset;
  - one set in a narrower scope says "Overridden in …", since that's what the environment sees;
  - one that can't be set in the scope is disabled there ("Global only");
  - edits are a draft until Apply or OK; Cancel drops them;
  - the search filters the tree by page and setting titles.
- **Apply on dialogs:** `openDialog` takes an `apply` button, which OK also runs. Button order:
  OK, Cancel, Apply elsewhere; Cancel, Apply, OK on macOS (claim: IntelliJ's macOS order, not
  checked).
- **In the playground:** sample settings (theme, soft wrap, tab size, font size, a branch prefix),
  saved per layer in the browser's storage until the host saves files. The theme toggle writes the
  global setting; each environment's sample code follows its font size, soft wrap and tab size.
  Measured in the app: font size 18 set at Worktree scope applied, was saved to that worktree's
  layer only, and survived a reload.
- **A Repository layer per repository** (fixed 2026-11-15, from the review of that day): the
  browser's storage held one, under `cerebro.settings.repo.cerebro`, which every worktree of every
  project used, so a tab size set at Repository scope in one project applied in all. Each
  repository's layer is now its own (`cerebro.settings.repo.<the project's path>`), shared by its
  worktrees; a worktree in no project known is a repository of its own. The old key is removed
  as the app starts, what it held dropped (Ido, 2026-11-15).
- **Where the files live** (Ido, 2026-10-25):
  - global: the user's config directory (`~/.config/Cerebro IDE/settings.json` on Linux);
  - repo: **in the repo, committed** (like `.vscode/` or `.idea/`), so it can be shared and travels
    with clones to other machines. Considered and rejected: the repo's git directory
    (`.git/cerebro/`), shared by its worktrees but lost with the clone, and impossible to share or
    clone elsewhere. Later, maybe: a combination with Cerebro's own data directory, for settings
    that shouldn't be committed.
  - Since each worktree is its own checkout, each reads the committed file from its own branch.
  - **Settings files live in two places only:** in the repo or in the app's directory (Ido). The
    location could later be configurable, through a global setting (the global file is the one
    at a fixed path).
  - **Local data goes in the local database** (Ido): the host's database, beside the session
    database. It isn't shared, since it can be recreated on another machine. Read as covering the
    worktree layer: a worktree's settings are local data, not a file.
  - **The repo file is `.cerebro/settings.json5`, in JSON5** (Ido): JSON with comments, trailing
    commas and unquoted keys, so people can annotate shared settings. The global file takes the same
    format, `settings.json5` in the app's directory. The extension is `.json5` rather than the
    proposed `.json`, so editors don't flag the comments. Reading it needs a JSON5 parser in the
    host (the `json5` package, or a small one of Cerebro's; to choose then). Saving needs the host.
- Keybindings aren't settings pages yet.

## The layout persists (2026-10-26)

Ido: the layout should keep its state and stay consistent between runs; a reload reset it.

- **What's kept:** tool windows (anchor, slot, order, which are open, area sizes and splits), the
  open environments and the active one, and each environment's editor area (splits and sizes,
  groups, tabs, active tab and group).
- **The models save and restore themselves** as plain data (`state()` and `restore()` on
  `ToolWindows`, `EditorArea` and `Environments`). Restoring keeps only what's still valid, a
  choice of Claude's, open to change:
  - tool windows: places of registered windows (new ones keep their own, after the saved ones),
    sizes and splits clamped, open windows only if registered and in that slot;
  - environments: only those the app still resolves (a removed worktree is dropped);
  - editor areas: tabs that still exist (a repository's files are all kept and read again from
    disk, one that's gone saying so; of the samples, untitled files aren't kept: their contents
    aren't),
    groups with tabs, splits with two or more children, merged into a parent of the same
    direction, and positive sizes (others get an equal share). Saved sizes are kept even below
    `MIN_PANE`, since repeated splits can make them so.
- **Stored as local data** (as decided for settings): the browser's storage for now, until the
  host's local database exists. Saved 200 ms after a change settles, and when the page goes away.
- **Tests:** the randomized tests save every few steps, through JSON, restore into a new model
  (tool windows registered in another order) and compare. Unit tests cover invalid and outdated
  data. An e2e test rearranges the window (a tool window closed, another opened, another
  environment, a file opened), reloads, and finds the same layout; it fails without saving.

## The shared index, first part (2026-10-26)

Milestone 4's index, from the spike (`spike-multi-worktree.md`), moved into the host. Choices of
Claude's, open to change:

- **`index`:** the spike's blob-keyed tree-sitter index. Each distinct file content (git blob) is
  parsed once, whichever worktrees have it. Per blob: definitions (the grammars' tags queries, plus
  the type aliases, enums, fields and top-level constants the spike added) and every identifier's
  positions by name.
- **TypeScript, TSX and JavaScript**, as the spike measured; **Python and Bash** added after
  (`tree-sitter-python` 0.25.0 with its tags query, `tree-sitter-bash` 0.25.1 with a query of
  Cerebro's: functions as definitions; variables, functions and command names as identifiers).
  Measured: their ABI 15 grammars load in web-tree-sitter 0.25.10. JSON, YAML, CSS, HTML and
  Markdown have nothing to navigate by name, so they aren't indexed. The grammars' native install
  scripts are denied, as for the others.
- **The working tree counts:** tracked files take their blob hash from git's index (`git ls-files
-s`); modified and untracked source files are hashed with `git hash-object` and parsed from disk;
  deleted ones drop out.
- **What's stored under a hash is the parse of the content it names** (2026-11-15, from the review
  of that day): a file is listed and hashed first and read later, and an agent writing it in
  between had its new content parsed and kept, in the shared index and its cache, under the old
  content's hash, for every worktree with that content (measured by the review). After a batch of
  files to parse is read, git hashes them again, and a file whose hash has changed is left for the
  next pass; one deleted meanwhile is left out, where it failed the whole pass. Git hashes, not the
  host: its hash is of the content as git stores it, which a CRLF checkout's bytes don't hash to.
  A file already parsed is still never read. Measured on this repository (558 files): a first pass
  2.5 s before, 2.8 to 3.2 s after; a pass with nothing new, 31 to 46 ms both ways. Reading
  tracked contents from git by hash (`git cat-file --batch`) was the alternative: one process,
  but a second way for changed and untracked files.
- **The host** keeps one index per repository and indexes a worktree on first use, then again
  (incrementally) once its last indexing is over 2 seconds old, so a search doesn't run git on every
  key. Methods: `index.symbols` (names containing the query; exact, then prefix, then shorter
  names; at most 200), `index.definitions` and `index.usages` (exact name). Paths are the
  worktree's, joined with `/`.
- **In the UI, everything says "Name matches":** Go to Symbol (Ctrl+Alt+Shift+N, as IntelliJ), go to
  definition (Ctrl+B or Ctrl+click on a word: one definition opens directly, several show a list)
  and find usages (Alt+F7). The editor scrolls to the place, selects it and takes the focus, as
  IntelliJ does after navigating.
- **Popups can ask elsewhere** (`onQueryChange`): Go to Symbol asks the host as the query changes,
  and only the latest query's answer counts. `items` itself can't start a search: it runs as a
  computed value, which may not write.
- **Dependencies:** `web-tree-sitter` 0.25.10, `tree-sitter-typescript` 0.23.2 and
  `tree-sitter-javascript` 0.23.1, the versions the spike measured (newer `web-tree-sitter` exists;
  its compatibility with these grammars isn't measured). The grammars' install scripts build native
  addons Cerebro doesn't use (it loads their `.wasm`); they're denied in `allowScripts`, and their
  optional native `tree-sitter` peer isn't installed.
- **Warmed up, with progress** (2026-10-26): measured on ag-charts (5,231 source files), the first
  indexing took 14 s (re-indexing 0.15 s, a search 24 ms, 473 MB), so a first Go to Symbol would
  wait. A worktree is now indexed as soon as it becomes active (`index.warm`), and the host reports
  progress every 200 files (`index.progress`, forwarded by the main process to the page), yielding
  between batches so its other requests aren't held up. The status bar shows "Indexing… n / total"
  with a bar, then "Indexed". (The status bar's contents are still Ido's to settle; this replaces
  its sample background task in the app.)
- **In a thread of its own, parsing in up to four more** (2026-12-24; Ido's go, after a proposal of
  where threads would pay): yielding between batches still held the host's loop for up to 1.2 s at
  a time, terminals and agents' hooks waiting (measured). The host now asks the index in its thread
  (`index-thread.ts`), and a pass with 400 files or more to parse starts threads for it, ended with
  it: one per processor but one, four at most, a batch of 100 files each at a time. Measured on
  ag-charts (6,547 files) on 8 processors, with no cache: the first search took 13.9 s before and
  4.8 s after; another request meanwhile waited 1,167 ms at worst before and 4 ms after. A thread
  that ends fails what's asked of it, and the next question starts another, from the index last
  saved. A pass counts only through what it parses: one with nothing new says at once that it's done.
  The unit tests ask it the same way but in their own thread, as threads need the built files.
  The four and the 400 are Claude's, open to change.
- **Kept on disk between runs** (added 2026-11-01): the parsed blobs are saved as JSON in the app's
  data folder (`index/`, a file per repository, named by a hash of its path), a second after an
  indexing that parsed something, and loaded when the host starts. Blobs are keyed by content, so
  a saved one stays right for as long as it's parsed the same way: the file names the parser
  (a hash of the grammars, the queries and web-tree-sitter's version), and one from another parser
  is ignored. Written beside its place and moved over it, so a crash leaves the old one whole.
  Measured on ag-charts (5,231 files): the file is 14.4 MB; the first search after starting took
  11.8 s without it and 0.62 s with it. Claude's choice of format and place, open to change; blobs
  no worktree has any more aren't dropped yet.
- **Measured in the app (e2e):** the tree-sitter WASM loads in the host on Electron's Node; Go to
  Symbol, Ctrl+click and Alt+F7 work on a throwaway repository, and fail without the index.

## Find file (2026-10-26)

Milestone 2's find file. Choices of Claude's, open to change:

- **The host lists a worktree's files** (`git.files`) with `git ls-files --cached --others
--exclude-standard`: tracked files, and untracked ones git doesn't ignore. No new dependency, and
  `.gitignore` is honoured as git does it.
- **Go to File and Search Everywhere** search the active worktree's files in the app (the samples
  in a browser). The list is fetched each time a popup opens, so new files show; the previous list
  shows meanwhile.
- **Matching got faster** (measured on 50,000 paths in Chromium, per keystroke): broad queries
  (`f`, `file`) from about 85–110 ms to 50–70 ms, selective ones (`sub3file9`) from 240 ms to 24 ms.
  How: a plain in-order check rules out non-matches before the scoring search; word starts are
  found by character code for ASCII; the search's memo and word-start buffers are shared and reused
  rather than allocated per path. Results are unchanged (the matching tests pass as before).
- **A popup draws 200 rows at first**, and the next 200 as it's scrolled or stepped to the last drawn
  (changed 2026-12-23): drawing tens of thousands of matches for one letter at once would be slow.
  It used to stop there and count the rest ("N more; type more to narrow them down"), so a big
  file's symbols past 200 couldn't be looked through in File Structure. Up from the first row goes to
  the last drawn. Lists that draw only the rows in view aren't built (2026-12-25; Claude's, open to
  change): this does for lists of thousands. What's highlighted as a popup opens is scrolled to: File Structure's symbol at
  the caret was out of sight past the first rows.
- **Text search** (the plan's ripgrep) isn't done: shipping ripgrep means a binary for each OS
  (a new dependency), while `git grep` needs none but searches only what git knows about. Ido's to
  decide.

## The code editor (2026-10-26)

Milestone 2's CodeMirror editor, with syntax highlighting for the target languages (`ui-editor`).
Choices of Claude's, open to change:

- **Read-only for now.** Files open from the project tree and show their text; saving needs its
  own design (conflicts with what agents change, encodings, line endings). (Changed 2026-10-26:
  editable, see "Editing and saving".)
- **Languages by extension:** TypeScript and JavaScript (`ts`, `tsx`, `mts`, `cts`, `js`, `jsx`,
  `mjs`, `cjs`), JSON, CSS, HTML, Markdown, Python, YAML, and Bash through CodeMirror's legacy
  shell mode. Anything else is plain text. (More since 2026-12-23: see "More languages coloured in
  the editor".)
- **Colours are theme variables** (`--cerebro-syntax-*`, `--cerebro-editor-*`), taken from
  IntelliJ's dark and light themes, so the editor follows the theme.
- **The code's colours read from WebStorm** (2026-12-25): from the Light and Dark schemes in the
  files of a WebStorm 2024.2.1 installed on Ido's machine. The light theme's, from memory until then,
  were right. Told apart now, as there: a regular expression, a string's escapes, a page's attributes
  and entities. `true`, `false` and `null` are keywords (from memory, a claim: which colour a
  language gives them isn't in those files). Comments are in italics only in the light theme, and
  tags aren't bold. That Islands' own schemes are the same is a claim: 2024.2 is older than they are.
- **The editor settings apply live:** font size, soft wrap and tab size, per environment.
- **In a shadow root.** CodeMirror adds its styles with `style-mod`, which uses constructable
  stylesheets inside a shadow root but `<style>` elements in a document (read in its source), and
  the page's Content-Security-Policy blocks those: in the app, no syntax colours or font size
  applied. In a shadow root, measured in the app: the colours and settings apply and the policy
  reports no violation. Rejected: allowing inline styles, and a fixed nonce, which is no
  protection in a static page.
- **The host reads files** (`fs.read`) as UTF-8, refusing binary files (a NUL byte in the first
  8 KB, as git decides) and files over 10 MB, with the reason, which the editor shows.
- **New dependencies:** CodeMirror's packages (`state`, `view`, `language`, `commands`, the language
  packages and `legacy-modes`) and `@lezer/highlight`, all by CodeMirror's author, each pinned to a
  version at least two weeks old. Three packages pulled in by them were newer, so they're pinned too
  (`@codemirror/autocomplete` 6.20.3, `@lezer/common` 1.5.3, `@lezer/markdown` 1.8.0), as
  `ui-editor` dependencies and root `overrides`.
- **npm and yarn alike** (changed 2026-11-04). Ido: "at work i'm using yarn, you are using npm. it
  should potentially work with both". Yarn reads `resolutions`, not npm's `overrides` or its
  lockfile, so the root has both, with the same pins. CodeMirror's shared packages (`state`, `view`,
  `language`, `autocomplete`, `@lezer/common`, `@lezer/highlight`, `@lezer/markdown`) are pinned
  there to the editor's versions: one copy of each, whatever installs them. Measured: yarn 1.22
  without them installed a second `@codemirror/view` (6.43.15 at the root beside the editor's
  6.43.14) and `@lezer/common`, and the editor highlighted nothing, on any file type; with them,
  one copy of each, and highlighting. A test checks that the two fields agree with the editor's
  versions. `yarn.lock` is ignored: npm's lockfile is the one kept.
- The bundle grew past 500 kB with the grammars; loading languages on demand can come later.

## The project tree (2026-10-26)

Milestone 2's project tree: a virtualised tree on observable collections. Choices of Claude's, open
to change:

- **`ui-tree`:** a model (expanded nodes, children loaded lazily the first time a folder opens,
  the visible rows, the selection) apart from the view, so it's tested without the DOM. Children
  come from a source, synchronously or not. A failed load keeps its error, and reloading retries.
- **Virtualised:** fixed-height rows (24 px); only the rows in view, plus 8 either side, are in the
  DOM, in a spacer as tall as all the rows. Measured in the tests: 10,003 rows draw 28 elements,
  36 after scrolling to the middle.
- **Keyboard as IntelliJ's project tree:** Up and Down, Home and End, Page Up and Page Down (a
  screen less one row), Right expands or steps in, Left collapses or steps out, Enter opens a file
  or toggles a folder. Click selects, double click opens or toggles, the arrow toggles. Collapsing a
  folder moves a selection inside it to the folder, as IntelliJ does.
- **The host lists a folder** (`fs.list`): folders first, then files, by name ignoring case;
  `.git` isn't listed. Ignored files show, in the ignored colour (changed 2026-10-27, from Ido:
  "the file viewer is missing indication of ignored files (different font color)"): `fs.list`
  marks the entries git ignores, files in an ignored folder too, asking `git check-ignore -z
--stdin` (names on its input, so none is quoted and no command line is too long; `-z` works only
  with `--stdin`, measured). The colour is the Commit window's `--cerebro-vcs-ignored`, on the name
  alone.
- **Every row is as wide as the widest drawn row** (changed 2026-10-27, from Ido: the selection
  "doesn't reach all the way to the end"): rows are absolutely placed, so a long name scrolled the
  tree sideways while the rows, and the selection's colour, stayed as wide as the view. Only the
  rows drawn are measured; the widest seen is kept while the rows stay the same, so scrolling down
  past a long row doesn't narrow them (Ido: "the problem appears when scrolling vertically"). It
  starts again when a folder opens or closes, the tree is refreshed, or it's resized.
- **The Project tool window** shows the active environment's tree, one per environment so each keeps
  its open folders. Files come from the host in the app, and from the sample paths in a browser.
  Opening a file opens a tab named after it, known by its path; its contents are still the sample
  text until the editor reads files.
- **External Files** (added 2026-12-25), between the worktree's folder and Scratches and Consoles, while
  there are any: the files open in the worktree's editor from outside it, by name, each with its folder
  after it. Select Opened File finds them there. File → Open File… opens one from anywhere, with the
  system's dialog; it's apart from Open…, as a dialog for both files and folders picks folders alone on
  Windows and Linux (Electron's documentation). Claude's, open to change: the name, that a file closed
  leaves the list, and that another worktree's file counts as one from outside.
- **Under the worktree's folder** (changed 2026-11-14, from Ido: "the project files in intellij
  are under a product virtual "directory" - that opens the door to a few things, like something to
  select for search within all the project files"). IntelliJ's Project view lists, under a root it
  hides (ProjectViewProjectNode, read from its source), each content root as a folder, its name in
  bold and its path after it in grey (PsiDirectoryNode), then External Libraries and Scratches and
  Consoles. Here the tree's top is the worktree's folder, opened, the same way; in a browser, the
  environment's name alone. Find in Files on it searches the whole worktree, as IntelliJ's sets the
  Directory scope to the folder chosen (FindInProjectUtil). Delete, Rename, Cut and Copy already
  left the worktree itself out. Claude's choices, open to change: the path is shown in full
  (IntelliJ's starts with `~` for the home folder, a claim); the weight is 600.
- **Files added or removed on disk show** (added 2026-11-01; a gap seen in QA). While the tree is
  shown, its folders that were loaded are read again when the window gets the focus, and every 2 s
  while it has it, the same timing as open files. IntelliJ refreshes on the window's activation too,
  and otherwise from a file watcher. Polling is Claude's choice, open to change: a watcher would
  need a dependency and per-platform limits. A folder that's read again keeps showing what it held,
  with no "Loading…" flashing by, and keeps its list when the nodes read are the same, field by
  field, so its rows aren't drawn again every 2 s, under the pointer. Fields that are plain data
  (arrays and objects made as literals: a group's children) are compared by what they hold, all
  the way down (changed 2026-11-13: they were compared as objects, so a tree of groups, the Log's
  branches pane, drew all its rows again on each read, and a press on a row as the Log was read
  again could lose it, measured in a test). The Commit tool window's tree, also read every 2 s, marked its
  folders as loading on each read too, by its code; this wasn't seen on screen.
- **Tests:** the model (with a randomized test: the selection always shows, rows only under open
  folders), the view (virtualisation, keys, mouse, real input), the host listing a real folder, and
  e2e: a throwaway repository's tree, a folder opened, a file opened. Fails without the host's
  files.
- **Rows stay as drawn while one is pressed** (added 2026-12-24), in every tree: a press and its release
  make a click only on the same element, and every scroll and every file changed drew all the rows
  anew. On macOS's CI a scroll of 9 px between the two lost a click in the Commit window; a file an
  agent writes would have too. A scroll within the same rows draws none again.
  A double click's second press counts as its own (2026-12-25): on a busy machine the first's end came in
  the middle of it, and its click was lost, which left a folder open.

## Creating and removing worktrees (2026-10-26)

Milestone 2's first item: the worktree list, from `git worktree list`, with create and remove.
Choices of Claude's, open to change:

- **The host** adds `git.addWorktree` (a path and a branch, new from a starting point or existing)
  and `git.removeWorktree` (a path; `force` for one with changes). Each answers with the
  worktrees after. Git's own rules hold: a worktree with changes isn't removed unless forced, and
  the main one never is.
- **New Worktree** asks for a name (letters, digits, dots, dashes, underscores) and creates the
  worktree beside the main one (`<main's parent>/<name>`), on a new branch of the same name, from
  the active environment's branch, then opens it. IntelliJ asks for the path and branch
  separately; a fuller dialog can come later.
- **Remove Worktree…** is on an environment tab's context menu, disabled for the main worktree. It
  asks first, saying the folder is deleted and the branch stays. If git refuses because of
  changes, a second dialog offers Remove Anyway. Failures show git's message in a dialog.
- E2E tests against a throwaway repository: create, remove, remove with changes (forced), and
  remove offered for a linked worktree but not the main one. Creating and removing fail without
  the host.

## The protocol and the host (2026-10-26)

Milestone 1's protocol: JSON-RPC over stdio, with the host started as a local child process
(`architecture.md`). Choices of Claude's, open to change:

- **`protocol`:** JSON-RPC 2.0, with no Node or DOM dependency, so the UI, the main process and the
  host all use it. Either side sends requests and notifications. A request is cancelled with a
  `$/cancelRequest` notification, as in the Language Server Protocol, and fails with
  `RequestCancelled` (-32800); the handler gets a cancellation token. Requests waiting when the
  connection closes fail with `ConnectionClosed` (-32099). Malformed messages get the standard
  JSON-RPC errors.
- **Framing: one message per line** (newline-delimited JSON) rather than LSP's `Content-Length`
  headers: `JSON.stringify` never emits a raw newline, so a line is a message, and it's simpler to
  read and debug over `wsl.exe` or `ssh`. A line split across chunks is joined (`LineReader`),
  once it's whole: joining each chunk to a buffer and searching all of it again took 1,071 ms for a
  14 MB message in 64 KB chunks, 16 ms now (2026-11-15, from the review of that day; measured).
- **`host`:** a Node process serving the protocol on stdin and stdout for a repository (its folder,
  or `CEREBRO_REPO`). It exits when its input ends. First methods: `host.ping` (the protocol's
  version, 1) and `git.worktrees` (from `git worktree list --porcelain`: path, commit, branch,
  whether it's the main one, bare).
- **Started from Electron's main process** with Electron's own Node: `process.execPath` with
  `ELECTRON_RUN_AS_NODE=1` (Electron's docs: "Starts the process as a normal Node.js process"), so
  no separate Node is needed. Electron's `utilityProcess` was the alternative, but its documented
  stdio options cover stdout and stderr, not stdin, and stdio is the transport WSL and ssh will
  use. The host stops when the app quits.
- **The app stops a host by ending its input, not by killing it** (changed 2026-11-15, from the
  review of that day): a killed host ended no terminals, stopped no servers, left its sockets and
  askpass scripts in the temporary folder, and lost a turn's last snapshot or a save's record still
  under way, both made after their answers (measured by the review). Told to stop (its input ends,
  or SIGTERM), the host says nothing more, finishes the snapshots and records under way within
  10 s (`STOP_WITHIN`), then shuts down; the app kills it only if it hasn't exited 15 s after
  (`STOP_PATIENCE`), on a timer that doesn't keep the app running, since a host whose app has quit
  sees its input end all the same. Both limits are Claude's claims, open to change. Measured on the
  built host: both ways it exits with 0 in about 6 ms, its sockets gone.
- **The page reaches the host through IPC:** the preload's `cerebro.host.request(method, params)`,
  forwarded by the main process. Errors cross as messages.
- **The playground in the app** lists the repository's real worktrees (named after their folders,
  known by their paths) instead of the samples, opening the main one; in a browser, or if git
  fails, the samples stay.
- **Tests:** the protocol between two connected connections (both directions, errors,
  cancellation, malformed input, closing); the host's methods, with real git on a throwaway
  repository; the main process with a fake child. E2E: the page pings the host, and lists a
  throwaway repository's two worktrees, switching branch with the worktree. Both fail without the
  host.

## Plugins (2026-10-26)

Milestone 1's plugin registry and first contribution points: views, commands, menus
(`plugin-api`). Choices of Claude's, open to change:

- **A plugin** has an id (dotted by publisher, such as `cerebro.notes`), a name, and `activate`,
  which may be async.
- **It contributes through its context:** commands, menu items, default shortcuts (the user's
  bindings still come first), views, and cleanups. The context records each, so removing the plugin
  removes everything it added, in reverse order.
- **A view is a tool window** (place, title, icon) and a `mount(container)` that fills a DOM
  element however the plugin likes, returning an optional cleanup: the plugin boundary is the DOM
  (see "No UI framework"). Other kinds of views (editor tabs, status bar items) come later.
- **A failing activation** removes what the plugin added so far, and its entry records the error
  (state `failed`); the others are unaffected.
- **From disk** too since 2026-12-25: see "Plugins loaded from disk".
- **More contribution points** (changed 2026-11-04, for Prettier): settings and their pages, a
  file's settings and host, the editor that has the focus (its file, and formatting it as Reformat
  Code does) and a step before files are saved. See "Prettier, the first plugin".
- **In the playground:** a sample Notes plugin written in plain DOM, as a third party would: a
  tool window, a Clear Notes command in the View menu and in Search Everywhere, and a shortcut
  (Ctrl+Alt+Shift+K; it was Ctrl+Alt+Shift+N until Go to Symbol took that, as in IntelliJ). An
  e2e test uses all of it, and fails without the plugin.

## Language servers, first part (2026-10-27)

The plan's milestone 5, and the stage "A basic IDE before git and agent management" (Ido:
"language servers first"): go to definition and find usages by meaning, not by name. TypeScript and
JavaScript, then Python and shell scripts; the other languages follow, each its own change. Claude's choices, open to
change.

- **TypeScript's own server: TypeScript 7's `tsc --lsp --stdio`,** not vtsls or
  typescript-language-server (the plan's choices, written before TypeScript 7 shipped). TypeScript
  7 (7.0.2 published 2026-07-08, per npm) speaks the Language Server Protocol itself; the other two
  wrap the older tsserver in a second process. Measured on Cerebro's own repository (this WSL
  machine): the first go to definition, starting the server, answered in 91 ms; find usages in
  74 ms. The spike measured about 7 s for tsserver's warm-up.
- **Python: basedpyright 1.40.2** (published 2026-10-04, per npm), the plan's choice: pyright's
  server, with fixes. JavaScript with no dependencies and no install scripts (27.9 MB unpacked, per
  npm), run by the Node the host runs in (Electron's binary, as Node). Its usages include the
  imports, as IntelliJ's do (a claim); TypeScript's leave them out.
- **Shell scripts: bash-language-server 5.8.1** (published 2026-09-19, per npm), the plan's
  choice. 36 packages, none with install scripts, run by the host's Node.
  - **Its zod overridden to 4.6.6** (2026-10-11): it pins zod 3.25.76, which has a high-severity
    advisory (GHSA-mrhx-c7xc-m3w5, memory exhaustion; fixed in 4.6.6). With 4.6.6 its real-server
    test passes, and `npm audit` finds nothing. Here zod only reads the settings Cerebro sends
    (none), so the risk was low anyway (a claim).
  - **Under WSL it gets a PATH without the Windows folders** (`/mnt/c/...`). It lists the PATH's
    programs before answering anything: measured 5.8 s to start with them, 257 ms without. Those
    programs only matter for completions.
- **YAML: yaml-language-server 2.0.0** (changed 2026-11-03; published 2026-10-16, per npm), Red
  Hat's, run by the host's Node. It waited until it had been out for two weeks. Its dependencies
  were installed with `npm install --before=2026-10-20`, so none of them is newer than that.
  Measured, with real-server tests: errors in the syntax and against a schema, hover from a
  schema's descriptions, and completion of a schema's keys. From an alias, go to definition goes
  to the anchored value, not to its `&` mark. It gives no usages, so Find Usages shows the name
  matches.
  - **SchemaStore's schemas, from the network:** with no settings, it fetches schemastore.org's
    catalog and checks files whose names the catalog knows. Measured: a GitHub workflow's
    misspelt key got "Property stepz is not allowed", from "yaml-schema: GitHub Workflow". IntelliJ
    also uses SchemaStore by default (a claim). Claude's choice, open to change. The tests use a
    schema named in the file instead (`# yaml-language-server: $schema=./schema.json`), so they
    don't depend on the network.
- **A server is asked once it's read the project,** when it says so. basedpyright reports no
  progress, but logs "Found N source files". Asked before then, it answers as if only the open
  files existed (measured: no usages in an unopened file at once; found 3 s later). Questions wait
  for that line, within the 3 seconds, and the name matches show meanwhile. bash-language-server
  likewise, on "BackgroundAnalysis: Completed" (measured the same way: no usages at once).
- **`CEREBRO_LANGUAGE_SERVERS`** names the servers that run (`typescript`, `python`, `bash`,
  `yaml`, comma-separated; empty for none; all when unset). The end-to-end tests of the name matches turn
  them off with it, since every language the index reads now has a server. It's also a way to rule
  a server out when something's wrong.
- **A new package, `servers`,** says which server reads which file and how it's started.
  `typescript` 7.0.2 is its dependency alone, so its `tsc` doesn't replace the TypeScript 6 the
  build uses in other packages' scripts. Its executable is the platform package npm installs
  (`@typescript/typescript-<platform>-<arch>`); no install scripts.
- **The host's own LSP client** (`lsp.ts` in `host`), over a server's stdin and stdout with LSP's
  `Content-Length` framing, reusing the protocol's `Connection`. **A lazy pool:** one server per
  worktree and server, started when a file of its language opens, stopped after 10 minutes unused
  (a claim: long enough to come back to a worktree), as "Many worktrees must be proven solvable"
  planned.
- **Only in a project TypeScript sees whole:** a file with a `tsconfig.json` or `jsconfig.json` in
  its folder or one above, within the worktree. Without one, TypeScript's server makes a project
  of the open files alone. Measured in the app: Find Usages said "No usages" where an unopened file
  called the function. Such files get the name matches instead.
- **The file as the editor has it:** each request sends the file's text, so unsaved edits are
  answered as they are (the server's copy follows them).
- **Files changed on disk** (added 2026-11-15, from that day's review; Ido chose the watcher):
  while a worktree has a server, the host watches its files (Node's recursive `fs.watch`, `.git`
  left out) and tells each of its servers what was created, changed or deleted, gathered over 50 ms
  (Claude's choice, open to change), as `workspace/didChangeWatchedFiles`. A file a server has open
  is closed in it first (`didClose`), so it reads the disk; the next question about it sends the
  editor's text again, unsaved edits and all. Measured with the review's steps: TypeScript 7 and
  basedpyright 1.40.2 then answer with the new text (a signature changed in one file shows as an
  error in another; usages found in a file changed and in one made), each without the capability
  declared, and neither does without the watcher. bash-language-server 5.8.1 doesn't: it reads the
  folder once as it starts, then only files sent to it (it has no handler for the notification,
  read from its code). The watcher's cost, measured (Node 24, Linux): ready in 130 ms over 2,906
  folders, 0.9 s and about 117 MB over 52,051; it watches ignored folders too, as Node's has no
  option to skip them. **Rejected:** what Cerebro already knows (an agent's turn, its own saves),
  which misses edits made elsewhere; the index's passes, which miss what the index doesn't read
  (`tsconfig.json`, say) and cost git processes per question.
- **Open editors ask again as other files change** (added 2026-12-23): once the servers have been told
  of files changed on disk (an agent's edits, a checkout, a rename), the host says so (`lsp.changed`),
  and each editor shown asks again for its problems, usages counts, hints, gutter marks and folds.
  Before, they were asked for only as a file opened or was edited, so an agent's change elsewhere left
  old errors and counts showing (measured in the app: a file renamed said "no usages", asked before
  the server knew, until the next edit). They wait until the changes settle for 500 ms, 5 s at most
  while files keep changing: Claude's choices, open to change. **Not yet:** a file not shown keeps its
  mark in the tabs and the Project view until it's shown; another file's unsaved edits.
- **Name matches when no server answers:** a language without a server, a server that fails, or
  one that doesn't answer within 3 seconds (a claim) falls back to the index's "Name matches". A
  server's answer shows without that heading. Find usages leaves the declaration out, as
  IntelliJ's.
- **Go to definition on a declaration shows its usages** (added 2026-11-13; Ido: "in intellij I
  can jump from source to usages as well, not just to the source"), as IntelliJ's Go to
  Declaration or Usages (`GotoDeclarationOrUsageHandler2`, `gtdu.kt`'s `fromTargetData`, read from
  its source): Ctrl+B or Ctrl+click on a reference goes to its declaration; on the declaration
  itself, which refers to nothing else, "Usages of x" lists its usages, as Show Usages does. The
  declaration is told by its definitions all starting at the word under the caret, the server's
  or else the index's. Measured in the built app with TypeScript's server: Ctrl+B on
  `export function run() {}` listed its two calls, and on a call went to it.
- **Several definitions are told apart** (added 2026-11-14; Ido: "when jumping to a class source
  there are two options, one for the class definition and another for the constructor, but
  there's no distinction between them - unlike intellij"). TypeScript's server answers `new A()`
  with both the class's name and its constructor (measured, 7.0.2), as bare places. When there's
  more than one, the host names each by the symbol declared there, from that file's symbols (LSP's
  `documentSymbol`, whose names start exactly where the places do, measured), and the list shows
  its name, its kind and the kind's icon, as File Structure's: `Shape` (class) and `constructor`
  (constructor). Measured in the built app. A place with no symbol there keeps the name asked
  about. That IntelliJ's chooser looks just so (its icons, its words) is a claim; its title,
  "Choose Declaration", isn't taken yet.
- **Not yet:**
  - **HTML, CSS, JSON and Markdown:** (changed 2026-11-04: JSON, CSS and HTML have a server of
    Cerebro's own; see "JSON, CSS and HTML: a language server of Cerebro's own".) They gain little for navigation. With diagnostics,
    completions and hover, Cerebro would wrap Microsoft's maintained libraries
    (`vscode-css-languageservice` and the others) itself. vscode-langservers-extracted, last
    released in 2024 with TypeScript 4, wraps the same libraries, and marksman isn't on npm.
  - Diagnostics, hover and completions.

## Navigation (2026-10-27)

The stage "A basic IDE before git and agent management" (Ido): "Ctrl/Cmd+click to a declaration,
Back and Forward, Recent Files, Go to Line, selecting the opened file in the project tree". As
IntelliJ's; choices of Claude's where IntelliJ doesn't decide, open to change.

- **Back and Forward,** as IntelliJ's Navigate → Back and Forward (`NavigationHistory` in
  `layout`), one history per environment. A place is a tab and its caret. A place is left when
  another tab becomes active (opened, chosen, or the one shown after a tab closes), and when a
  navigation jumps within a file (go to definition, a Find in Files result). Back returns to the
  last place left; Forward undoes it; going somewhere new forgets the places ahead. 50 places kept
  (a claim: IntelliJ keeps a few dozen; not measured).
  - **Clicks, the text's start or end, problems and occurrences** (added 2026-11-16) are places
    left too, when they take the caret to another line, as IntelliJ's (read from its source:
    `includeCurrentCommandAsNavigation`'s callers): a click (EditorImpl's mouse press); Ctrl+Home
    or Ctrl+End (`EditorActionUtil.moveCaretToTextStart`/`…TextEnd`; Cmd+Up or Cmd+Down on macOS,
    CodeMirror's keys for them); the next or previous problem, F2 and Shift+F2
    (`GotoNextErrorHandler`); Find's next or previous occurrence (`SearchAgainAction`, `FindUtil`).
    Typing, the arrows, a move within the line and a drag after the press aren't (IntelliJ's
    `caretPositionChanged` ignores a move within the line). The editor says where the caret was
    (`onLeave`, `leaves.ts` in `ui-editor`). Claude's choice, open to change: the first match found
    as it's typed in the find bar isn't one (IntelliJ's find as you type isn't read).
  - **A place within 4 lines of the last one takes its place** (changed 2026-11-16), as IntelliJ's
    `putLastOrMerge` (`isSame`: `TextEditorState.MIN_CHANGE_DISTANCE`). It was kept once for the
    same line only; with clicks as places, every click near the last would have been another.
- **Shortcuts as IntelliJ's default keymaps:** Ctrl+Alt+Left and Ctrl+Alt+Right on Windows and
  Linux, Cmd+[ and Cmd+] on macOS; and the mouse's back and forward buttons. A Navigate menu
  after View holds them, as IntelliJ's. The editor no longer takes Cmd+[ and Cmd+] for
  CodeMirror's indent less and more (Ctrl+[ and Ctrl+] elsewhere): IntelliJ indents with Tab and
  Shift+Tab.
- **Recent Files** (View → Recent Files, Ctrl+E, Cmd+E on macOS), as IntelliJ's: the files shown in
  the environment, the latest first, closed ones too, with the one before the current highlighted,
  so Ctrl+E then Enter goes back to it. Typing filters. Diffs aren't files, so they aren't listed.
  50 kept (IntelliJ's default "Recent files limit", a claim: not measured) (`RecentTabs` in
  `layout`).
- **Go to Line** (Navigate → Line/Column, Ctrl+G, Cmd+L on macOS), as IntelliJ's "Go to
  Line:Column" dialog: `[Line] [:column]`, counted from 1, filled with the caret's place and
  selected. A column alone stays on the line; a line alone goes to its start. It's a place left,
  for Back. Not in a diff. It needs an editor with the focus, or its find bar (changed 2026-11-07),
  as IntelliJ's GotoLineAction (`EDITOR_EVEN_IF_INACTIVE`, "editor even if focus currently is in
  find bar"): it was on whenever a file's tab was active, and on macOS took Cmd+L from the Log's
  Focus Text Filter.
- **Select Opened File:** IntelliJ's crosshair button in the Project tool window's header (tool
  windows take header buttons through `ShellLayout`'s `actions`). It shows the Project tool window
  and selects the active file, opening the folders down to it (`TreeModel.reveal` in `ui-tree`);
  the focus stays in the editor.
- **Always Select Opened File** (added 2026-11-01), as IntelliJ's option of that name: in the
  Project tool window's Options (⋮) menu, under Behavior. While it's on, choosing a tab selects its
  file in the tree, as the button does, without showing the tool window. Off by default, as in
  IntelliJ; kept in the browser's storage.
- **Back and Forward show a place as it was scrolled** (changed 2026-10-27, Ido's polish pick): a
  place keeps the line at the top of its editor, and going back puts that line at the top again,
  rather than centring the caret. The editor reports the line as it scrolls (`onScroll`), read
  once CodeMirror has measured the lines: before, their heights are estimates.
- **Recent Files is IntelliJ's Switcher** (changed 2026-11-16), as IntelliJ's Recent Files is
  (`Switcher.kt` of `recentFiles/frontend`, the implementation it uses unless a registry key says
  otherwise; read from its source). It was a list with a search field.
  - **The tool windows on the left,** as the Switcher's, without their mnemonics
    (`ide.recent.files.tool.window.mnemonics` is off). The files on the right, as before, the first
    not shown now selected. It stays open until Enter or Escape, as when opened from a menu.
  - **Typing narrows both lists,** IntelliJ's speed search (`SwitcherSpeedSearch`): each item by
    its name, or its name and its folder from the project's, matched as the pickers match (seen in
    the app: matching the absolute folder found every file for "pro", through `/tmp`). The best
    match is selected, in the list that has the selection first, and a name's matched characters
    are in bold, as the pickers show them (added 2026-11-16). What's typed shows above the lists,
    and the popup keeps its size, as IntelliJ's. Backspace or Delete takes a character back
    (`updateEnteredPrefix`), and Escape forgets what's typed before it closes the popup. With
    nothing selected then, the first file is (`getElementAt(0)`).
  - **With nothing matched,** the files' list says "Press 'Enter' to search in Project", and
    Enter opens Go to File with what was typed (`tryToOpenFileSearch`). The lists' other words are
    IntelliJ's too: "No recent files" and "No tool windows" (`IdeBundle`).
  - **Show edited only** stays in the header, with Recent Files' key beside it, muted, as IntelliJ
    shows its toggle's key. The list is read again as it flips (`replaceAll`).
  - **Delete** (added 2026-11-16), as IntelliJ's (`closeTabOrToolWindow`, its key `$Delete`'s):
    a tool window hides and stays listed, as in the Switcher; a file's tabs close, and it's off
    the list shown, the files shown or those edited (`closeEditorForFile`, which leaves it when an
    editor still shows it: Cerebro's close can't be refused).
  - **Recent Locations** (added 2026-11-16) ends the tool windows' list, set apart by a line, as
    IntelliJ's (`SwitcherRecentLocations`, when there are tool windows). It reads "Recent
    Locations", with its key, or with Show edited only "Recently Edited Locations", without it;
    chosen, it opens Recent Locations so. Delete leaves it.
  - **Several selected** (added 2026-12-24), in the Switcher and Recent Files, within one list:
    Shift with Up, Down, Page Up or Page Down, or with a click, from one to another; Ctrl or Cmd
    with a click, one more or one less. Enter, or letting Ctrl go, opens them all, and Delete closes
    them all. Recent Locations' item opens a popup, so it's never one of several. That IntelliJ's
    works so is a claim. In the Switcher, a click with the Ctrl it was opened with still chooses
    that one.
  - Claude's choice, open to change: matching as the pickers match (the folder after the name),
    rather than IntelliJ's `SpeedSearchComparator`.
- **Recent Locations** (added 2026-11-16), as IntelliJ's (Ctrl+Shift+E, Cmd+Shift+E on macOS;
  `RecentLocationsAction`, `RecentLocationsDataModel` and `RecentLocationsRenderer`, read from its
  source), in the View menu after Recent Files:
  - **The places behind,** Back's, the latest first; a place within 4 lines of one listed, or with
    no caret (a diff's), is left out (`isSame`); up to 25 (`recentLocationsLimit`). A file that
    can't be read is left out, as IntelliJ leaves out a place no longer valid.
  - **Each row:** the place's breadcrumbs in bold and the file's name after them, muted (added
    2026-12-23): the symbols it's in, from its file's language server, asked for as the popup opens
    and shown as they come; the name alone, in bold, without any. What's typed finds either. (The
    order and the look are from memory of IntelliJ's, a claim.) Then its lines as code, highlighted as the editor highlights them, with
    their numbers: 2 before and after the place's, more on the other side near either end of the
    file, blank ones at either end left out ("Empty lines" when all are).
  - **Show edited only** (Recent Locations' own key flips it, shown beside it) lists the places of
    the changes instead, Last Edit Location's, titled "Recently Edited Locations". A flip selects
    the first row and clears what's typed (`updateModel`).
  - **Typing filters** by the name, matched as the pickers match, its matched characters in bold;
    or by the lines, holding what's typed. Seen in the app: the pickers' matching over the lines
    too found nearly every row, by letters scattered through the code; IntelliJ's matches
    fragments (`NameUtil.buildMatcher`; a claim that it finds about the same). Enter goes to the
    place; Delete or Backspace forgets it, the row at its index selected then, or the last
    (`removeItems`). "No recent locations found" for none.
  - The VS Code keymaps give it no key, as IntelliJ's VS Code keymaps.
  - Claude's choices, open to change: the search field shows from the start (the pickers'), where
    IntelliJ's appears as you type; with text typed, Delete and Backspace edit it; Delete with Show
    edited only forgets the changes at that place, where IntelliJ's `removeItems` removes every
    change place (read from its source; it reads as a slip).
- **Recent Files is kept between runs** (changed 2026-10-27): per environment, in the browser's
  storage with the layout, as IntelliJ keeps it. A file deleted since is still listed.
- **A file chosen from a list takes the focus** (changed 2026-11-01): after Go to File, Recent
  Files or Search Everywhere's files, the file's editor is focused, as IntelliJ's (a claim: not
  measured, as it focuses after navigating). Before, a file opened without a place to reveal left
  the focus on the page. The editor takes a focus request (`focus` on `CodeEditor`) once: another
  editor of the file made later doesn't take it again. So does a file opened from the Project tool
  window, by a double click or Enter: measured in IntelliJ's source, its Project view installs
  `EditSourceOnDoubleClickHandler` and `EditSourceOnEnterKeyHandler`, which focus the editor (for
  Enter, the advanced setting "Move focus to editor when Enter is pressed", on by default). Opening
  from the Commit tool window doesn't move the focus yet.
- **Show edited only** (added 2026-11-01): a checkbox in Recent Files' header, as IntelliJ's
  (`recent.files.checkbox.label`), lists the files edited instead, the latest edited first.
  Recent Files' own key flips it while the popup is open, and the action Recently Changed Files
  (no key, as IntelliJ's; found through Search Everywhere, not in a menu) opens with it on, both as
  IntelliJ's Recent Files spec states. A file counts as edited when its text changes and is left
  unsaved, so a file read again from disk doesn't. The
  list is kept per environment between runs, as the other. IntelliJ waits for a pause in typing
  before it moves a file up; here a file already first isn't moved, so typing changes nothing.
  Claude's choice, open to change.
- **Select In** (added 2026-11-01): Navigate → Select In… (Alt+F1, IntelliJ's `SelectIn` on every
  platform) opens IntelliJ's "Select In" popup at the caret: the places that can show the active
  file, numbered as IntelliJ numbers them (`numberingText`: 1 to 9, 0, then letters, each its
  mnemonic), in IntelliJ's order (its targets' weights). Two so far: Project (the Project tool
  window, as Select Opened File) and, in the app, the system's file manager, named as IntelliJ's
  `RevealFileAction` names it ("Reveal in Finder", "Show in Explorer", "Show in File Manager"),
  through Electron's `shell.showItemInFolder`. Claude's choice of targets, open to change.
- **Last Edit Location and Next Edit Location** (added 2026-11-14), as IntelliJ's Navigate menu's
  (`JumpToLastChange`, `JumpToNextChange`; `IdeDocumentHistoryImpl`, read from its source): each
  edit leaves its place, where the caret is once the editor has it, replacing the last place when
  it's in the same file within 4 lines (`TextEditorState.MIN_CHANGE_DISTANCE`); 150 kept
  (`editor.navigation.history.stack.size`), per environment (`ChangePlaces` in `layout`). Last
  goes back through them from the last one gone to, past any where the caret is; Next goes on
  again; an edit starts again from the latest. The file's editor takes the focus, and a jump
  within the file is a place left, for Back. In the Navigate menu after Back and Forward, as
  IntelliJ's. Keys, from IntelliJ's keymap files: Last on Ctrl+Shift+Backspace (Cmd+Shift+Backspace
  on macOS, its macOS keymap taking `$default`'s with Cmd), Eclipse's Ctrl+Q, none in Sublime
  Text's on Windows and Linux; Next has none. A file edited back to as it was saved leaves no
  place (the edits followed are those that leave it unsaved, as Recently Changed Files' are).
  Claude's choice where IntelliJ's isn't read: the place isn't kept between runs.
  Found in the app with it: where there was nowhere to go, Ctrl+Shift+Backspace deleted to the
  line's start, Chromium's own editing key (measured in the editor, as Ctrl+Shift+Delete to its
  end), which IntelliJ's editor hasn't; the editor now keeps both from the text, and leaves them to
  the app's keymap. A cause outside this item, there before it.
- **Next and Previous Occurrence** (added 2026-11-16), as IntelliJ's (`NextOccurenceAction`,
  `OccurenceNavigatorActionBase`, `OccurenceNavigatorSupport`, read from its source): step through
  a tool window's results from wherever the keyboard is, the Find window's lines and every node of
  the Hierarchy window, and the Bookmarks window's line bookmarks (the windows Cerebro has that
  IntelliJ gives a navigator). Which window's: the focused one's, else the one active last that
  has results (`LAST_ACTIVE_TOOL_WINDOWS`). The result is selected, its parents expanded, and
  opened, the editor taking the keyboard. A tree is walked as IntelliJ's `getNextNode`: every node
  loaded, collapsed or not, from the one selected, or from the start; none before the start or
  after the end.
  - Keys from IntelliJ's keymap files: Ctrl+Alt+Down and Up (Cmd+Alt on macOS, its keymap taking
    `$default`'s with Cmd); Visual Studio's add F8 and Shift+F8, after the diff's; none in
    Eclipse's and Sublime Text's. NetBeans names Method Down on Ctrl+Alt+Down too: Next Occurrence
    runs while there's one to go to, else Method Down (Cerebro's first enabled command; how
    IntelliJ picks between them wasn't read, a claim).
  - In the Navigate menu after Next Edit Location, Previous then Next, as IntelliJ's `GoToMenu`
    orders them (it has a separator and Navigate in File between, which Cerebro hasn't).
  - **The Bookmarks window** (added 2026-11-16), as IntelliJ's `BookmarksView` and
    `BookmarkOccurrence`: its line bookmarks, in the list's order (IntelliJ's snapshot, its groups'
    bookmarks as kept, not the tree's grouping by file), from the selected node's bookmark (a
    file's too); from a node without one, the first or the last; no going round (its registry's
    `ide.bookmark.occurrence.cyclic.iteration.allowed`, off). Each selected, then opened.
  - Corrected 2026-11-16: the Not yet named Problems, Changes and the Log as windows IntelliJ gives
    one. Read from its source, it doesn't: `ProblemsViewPanel` has no navigator, and none of
    `OccurenceNavigator`'s implementations is the Changes or Log view's. Its others are the TODO,
    Build, Run and Debug windows, the inspection results, and the console, which Cerebro hasn't.
  - **No "Occurrence N of M" in the status bar** (corrected 2026-11-16 from a Not yet), as
    IntelliJ's new UI by default: `displayOccurrencesInfoInStatusBar` sets the status bar's info
    text, but `InfoAndProgressPanel` adds the panel that shows it only without the navigation bar
    at the bottom, and that bar is on and at the bottom by default (`UISettingsState`'s
    `showNavigationBar`, true, and `navigationBarLocation`, `BOTTOM`), all read from its source.
    Cerebro's file path stands where that bar is. The Bookmarks window's gives no numbers anyway
    (`BookmarksView.go` returns none).
- Move Caret to Code Block Start and End are places too (added 2026-11-16), as IntelliJ's
  (`includeCurrentCommandAsNavigation`; see "Move Line Up and Down").
- **Select In's Commit target** (added 2026-12-04), as IntelliJ's `SelectInChangesViewTarget`
  (read from its source): offered for a file the active worktree's Commit window lists as changed
  or unversioned; it shows the Commit window on its Commit tab and selects the file's row, the
  group and folders above it opened, as Select Opened File does. It sits between Project and the
  file manager, by IntelliJ's weights (`StandardTargetWeights`: 1, 9 and 9.5).
- **Select In's Terminal target** (added 2026-12-04), as IntelliJ's `SelectInTerminal` (read from
  its source), last (its weight, 9.7): a new shell tab of the active worktree, started in the
  file's folder (IntelliJ's `findValidWorkingDirectory` takes a file's parent), and the Terminal
  tool window shown. Only in the desktop app, where there are terminals. A tab's folder is kept
  between runs with its name, so the tab's shell starts there again.
- **The Options menu's other Behavior choices** (added 2026-12-04), as IntelliJ's
  (`ProjectView.ToolWindow.Behavior.Actions`, read from its source), in its order: Open Files with
  Single Click, Open Directories with Single Click, then Always Select Opened File. Each is off to
  start with (`ProjectViewState`) and kept in the browser's storage, as Always Select's was; the
  three now live together in `project.tsx`.
  - **Open Files with Single Click** (`AutoScrollToSourceHandler`): a click on a file opens it at
    once, selected already or not, and the selection moved with the keys opens its file 100 ms
    later (`ide.autoscroll.to.source.delay`), only while the tree has the focus, which stays there.
    Not the second click of a double click, which opens the file focused as before. Ctrl and Shift
    clicks only choose rows: Claude's choice, open to change.
  - **Open Directories with Single Click**: a plain click opens or closes a folder, as Swing's tree
    with a toggle click count of 1 (`BasicTreeUI.isToggleEvent`: every plain click whose count
    divides by it, so a double click's two clicks toggle twice). It's `TreeView`'s `toggleOnClick`.
- **The Options menu's Enable Preview Tab** (added 2026-12-23, toward WebStorm), from its documentation
  ("Open files in the preview tab"): a file selected in the Project view opens in the preview tab, its
  name in italics, and the next one selected takes its place, so looking through what an agent wrote
  leaves no trail of tabs. A file open already is shown in its own tab. Editing the file, a double
  click on its tab, or opening it (a double click or Enter in the tree) makes it a tab as the others
  are, as does Keep Open When Switching. Open Files with Single Click makes no difference then.
  - Claude's choices, where the documentation says nothing: off to start with; one preview tab for
    each split; still one after a restart; and other windows' files open as they did.
- **Not yet:** The Options menu's Appearance and Sort By choices.

## Copy Path/Reference on a tab (2026-11-03)

Ido: "when right clicking a file tab the copy path option should be a menu asking if you want to
save the absolute, relative, or simply the name alone", as IntelliJ's.

- **A submenu, Copy Path/Reference…,** in the tab's context menu where Copy Path was, with
  IntelliJ's items and labels (`CopyReferencePopupGroup` in `PlatformActions.xml`,
  `ActionsBundle.properties`): Absolute Path and File Name, then Path from Content Root (the
  relative one).
- **What each copies,** as IntelliJ's providers (`CopyPathProvider.kt`): the absolute path as the
  system writes it (`presentableUrl`: backslashes on Windows, a claim from its name, not run
  there), the file's name, and its path from the worktree's root with `/`
  (`VfsUtilCore.getRelativePath`). A diff's tab copies its file's.
- **Keys:** Absolute Path keeps Copy Path's (Ctrl/Cmd+Shift+C), as IntelliJ's takes CopyPaths'
  (`use-shortcut-of`); the other two have none in IntelliJ's keymaps.
- **Path with Line Number** (added 2026-11-16), between File Name and Path from Content Root, as
  IntelliJ's group (`CopyFileReference`): the path from the worktree's root, a colon, and the
  caret's line counted from 1 (`CopyFileWithLineNumberPathProvider`, read from its source). It
  needs an editor's caret: off for the Project view's files and a diff's tab (IntelliJ hides it
  there).
- **Not yet:** IntelliJ's other items (Source Root, Toolbox URL, references to symbols), and the
  value shown beside each item (Cerebro's menu rows show a label and keys only).

## Phase 1 is WebStorm's functionality (2026-11-03)

Ido, after Claude built views from the plan he didn't recognise ("changes since the session
started" and per commit, #104, closed): "Phase 1, I want a copy of WebStorm in terms of
functionality. The only differences so far should be the separation of the worktrees from the
project/branch into another standalone menu, and slightly better management of AI sessions.
Change inspection should be based on intellij - which basically follows only uncommited".

- **Three phases** (Ido, the same day): "Phase 1, clone the important parts of Intellij and make
  sure the GUI holds, phase 2 is to bake more AI specific features into it, and phase 3 will be to
  review and refactor UI/UX based on actual experience with the software".
- **What phase 1 builds is what WebStorm does,** its important parts; not all of it, and some of it
  not yet. Where `plan-v1.md` or `architecture.md` asks for something WebStorm doesn't have, this
  decision wins: ask Ido before building it, since it may be phase 2's.
- **Where it ends** (changed 2026-12-17): at the inspection work, not at all of WebStorm's
  important parts; the rest waits for Ido's word at the end. See "Phase 1's end".
- **The differences, in the gist** (Ido: "maybe more than 2, maybe I forgot something"):
  worktrees in a standalone menu of their own, apart from the project and branch; and somewhat
  better management of AI sessions (an agent per worktree, its status, resuming its exact session
  after a restart).
- **Change inspection is IntelliJ's:** the Commit tool window follows uncommitted changes. The
  plan's "since the session started" and per-commit views are dropped. The agent's turns stay, in
  a tool window of their own (Ido: "a nice feature, but it shouldn't be in the commit window"; see
  "Agent turns"), and he'll review them separately.

## Local History (2026-11-03)

Ido asked for Local History (2026-10-27, "yes", when asked whether to add it; and on 2026-11-03,
"and Local History"), as IntelliJ's: what happened to files outside the editor's undo (saving,
Replace in Files, Rollback, an agent's edits) can be compared with and taken back.

- **As IntelliJ's:** Local History → Show History (File menu, the editor's and its tabs' context
  menus) lists the file's versions, the latest first, with when and what changed them; the one
  selected is compared with the file as it is, side by side, and Revert puts the file back as it
  was then (deleted, if it wasn't there). Put Label… records the files under a name, listed in bold
  in every file's history. It's a dialog, where IntelliJ opens a window of its own (Claude's
  choice, open to change).
- **What's recorded, and labelled:** a save (no label, as IntelliJ's edits), Replace in Files,
  Rollback, Shelve Changes, Unshelve, Stash Changes, Unstash Changes and Revert; before each, and
  when the window gets the focus, every 30 seconds while it has it, and when Show History opens,
  what changed outside Cerebro since ("External change": an agent, git in a terminal). The first
  record is the files as found. How often is Claude's choice, open to change.
- **A save is recorded after it's answered** (changed 2026-11-03): recording before and after a
  write took two snapshots of the whole worktree, about 15 git processes, and saves on Windows
  took over a second (CI, #110: the editing tests found files not yet saved). The host now writes,
  answers, then records the file as saved, and before it the file as it was, if the last record
  hasn't that (it changed outside Cerebro since); a host test holds git up and sees the save
  answered. Other files changed outside Cerebro meanwhile are in the save's record, not an
  "External change" of their own.
- **Kept as a chain of git commits** (Claude's choice, open to change): each record is a snapshot
  of the worktree, as an agent's turns are (every file git doesn't ignore, through a copy of the
  index), after the one before it, kept by one ref, `refs/worktree/cerebro/history`. A file's
  versions are `git log` of that ref for the file (measured, in the host's tests); git stores each
  version once. Nothing is recorded when nothing changed, but a label. Rejected: IntelliJ's own
  store (claim: a binary file of changes in the IDE's system folder), which would need a format of
  our own.
- **Saving, fixed underneath:** the File Cache Conflicts seen while saving are decision "Saving:
  one save at a time". Recording made saves slower, and so the race likelier, until saves were
  recorded after they're answered.
- **A folder's history** (added 2026-11-29), as IntelliJ's directory history: Show History on a
  Project view folder (or the worktree's top) lists the records its files changed in; under the
  one selected, the folder's files changed since it, to the files as they are (a file renamed into
  or out of it listed once, as renamed), the one selected compared with the file as it is. Revert
  puts each of them back as it was then (a file added since is deleted; a renamed one is back under
  its name then), recorded as one Revert. The files are a list above the diff, where IntelliJ shows
  a tree beside it (Claude's choice, open to change).
- **Through the file's renames** (added 2026-11-29): a file's versions go on before it was
  renamed, each read under its name then (`git log --follow` of the records, which are one line of
  commits, so `--follow`'s dropping of merges loses nothing; on a folder it lists what it would
  without, measured). Revert to such a version puts the file back under its name then, and the file
  under its name now as it was then (gone, unless another file had that name), as a folder's
  Revert does. Claude's choice, open to change.
- **Show History for Selection** (added 2026-12-23), in the editor's Local History menu, as IntelliJ's:
  the versions in which the selected lines changed, followed back through the file's as git's Show
  History for Selection follows them (one function's changes over an agent's turns, say), each
  compared with the lines as they are. Revert puts back those lines alone, saved as one Revert; not
  if the file has changed since the list was opened, as the lines may be elsewhere. Only the file's
  own editor offers it. Claude's choice, open to change: the versions that left the lines alone
  aren't listed.
- **Revert Selection** (added 2026-12-23), in the menu of a file under a folder's version: that file
  alone put back as it was then (under its name then, or deleted, as Revert does), the others as they
  are, and the list read again, the dialog open. For an agent's change to several files with one not
  wanted. Its words are IntelliJ's from memory, a claim; one file at a time is Claude's, open to change.
- **Search** (added 2026-12-23), as IntelliJ's dialog's: "type a piece of file content in the search
  bar" (its help). The field over the versions leaves those that have the text, whatever its case, in
  the file under its name then, or in any of a folder's files (`git grep` in the records), so the
  first left is the last that had what's gone since. The one selected stays, if it has it. Claude's
  choices, open to change: labels aren't matched, and Show History for Selection has no field.
- **Its size, fixed** (2026-12-23): the Git window's file history had the same class names, and its
  styles, later, made this dialog as small as its text (110 px high, not 520, measured). That one has
  its own names now.
- **Recent Changes** (added 2026-12-23): View → Recent Changes (Alt+Shift+C), as WebStorm's
  documentation has it: the worktree's last 100 records in which files changed, whoever made them,
  each named by its files and what made it. Under the selected one, its files, each as it was before
  it and after; a file's Revert Selection puts it back as it was before, later changes to it
  included. WebStorm's is a tab of its Local History tool window; here it's a dialog, as Show
  History is. The number and the names are Claude's choice, open to change.
  - **Undo This Change Only** (added 2026-12-23), in the menu of one of them, and of one of its files:
    what it changed undone in the files as they are, later changes kept, as an agent's one wrong step
    among good ones. The Log's Revert Selected Changes, on the records' commits, so it lands where the
    lines have moved to; if they've been changed since, nothing is, and it says so. The list is read
    again, the undoing first in it ("Rollback"), so it can be undone as well. Its name and place are
    Claude's choice, open to change.
- **Not yet:** files git ignores, and folders that
  aren't git repositories; one record for a Replace in Files across many files (each file's save is one).

## Saving: one save at a time (2026-11-03)

A bug fix, seen in CI (#109, the editing e2e test on Linux): a File Cache Conflict over a file
that only Cerebro had changed.

- **The cause:** the host writes a file over in place (truncated, then written), so a read of it
  meanwhile finds the save's write, whole or in part, before the editor knows it's saved, and that's
  taken for a change on disk. Two saves at once (the idle save, then the editor losing the focus)
  each read the file before writing it, and the reads every 2 seconds, and when the window gets the
  focus, read it too. An e2e test saves a 2 MB file twice at once, while it's read again: the
  conflict showed in 3 runs of 3 without the fix, and in none of 3 with it (measured locally).
- **The fix:** saves run one after another, and a read made while a file is saved, or across a
  save, is dropped; the next one counts (Claude's choice, open to change).
- **Rejected for now:** writing to a temporary file and renaming it over (IntelliJ's "safe write",
  a claim), which other readers wouldn't see half done either, but which makes a new file: links
  and the file's owner and permissions would need keeping.
- **Windows: a save waits for git to let go of the file (added 2026-11-03).** Seen in CI (#113):
  a save failed with `UNKNOWN: unknown error, ftruncate`, and Couldn't Save. Windows doesn't
  resize a file another process has mapped into memory (Microsoft's `SetEndOfFile` docs), and git
  maps a file over 32 KB while it reads it, as the Local History's `git add --all` does on every
  record. Measured on Windows with the host's code, saving a 2 MB file 300 times beside the
  records: 37 failed; alone, or beside `git status`, none. libuv has no name for that error, so on
  Windows a save tries an `UNKNOWN` again for up to 2 seconds; then none failed. An agent's or a
  terminal's git is waited out the same way. Claude's choice, open to change: the save waits only
  while the file is mapped, rather than for a whole record.
- **Records wait for a save under way (added 2026-11-03):** git reading a file while a save
  writes it over fails ("mmap failed", 15 times in the same measurement), so a
  record asked during a save starts after it (Ido: "Do both", with the waiting saves above).
  **Not yet:** a save that starts during a record can still make that record fail; the next one,
  on the next focus or a few seconds later, records the change.

## The shelf and the stash (2026-11-03)

Ido: "work on that and then also on shelve and stash", as IntelliJ's: putting uncommitted changes
aside, and back.

- **The shelf, as IntelliJ's:** Shelve Changes… (the Git menu's Uncommitted Changes, and the Commit
  window's context menu) opens IntelliJ's Shelve Changes dialog: the uncommitted files, each with a
  checkbox, and a Comment that names the shelved list. It starts with the files right-clicked
  checked, or else those going into the commit. Shelving keeps the files' changes and takes them
  back to their last commit; added and untracked files are deleted, as IntelliJ's. Unshelve…
  (Ctrl/Cmd+Shift+U) applies them again and takes the list off the shelf; Delete deletes it (kept a
  week, see Recently Deleted below).
- **Kept as git commits, not IntelliJ's patch files** (Claude's choice, open to change): each
  shelved list is a commit of the last commit's files with the shelved ones as they were, made
  through a temporary index (the real one is untouched), kept by a ref under
  `refs/worktree/cerebro/shelf/`, where Cerebro keeps its refs. Git keeps it from
  garbage collection, other worktrees don't see it, and renames and binary files come back
  whole (`git diff --binary -M`, then `git apply`; renames measured, binary files a claim). If it doesn't apply (a file changed since in the
  same place), it's merged into the files instead (see below; until 2026-12-24 nothing changed and
  the list stayed shelved).
  `git apply -C1` (changed 2026-11-13, from `-C2` the same day): a hunk applies where its lines
  moved to, with one line around it rather than three if it must; without it, git anchored a hunk
  at line 1 to the file's start, so a line added above it failed the unshelve (measured, git 2.43;
  IntelliJ's own applier finds the lines elsewhere, a claim on how far). `-C2` still failed a
  five-line file's hunk, two lines before its change and two after (measured on the unshelve,
  in its test), and `-C1` applies it, as the Log's Revert Selected Changes uses. Fewer lines make a
  hunk easier to place in the wrong spot (a claim); Claude's choice, open to change.
  IntelliJ keeps patches in the project's `.idea/shelf` (a claim, not checked: its
  shelf's location is a setting); rejected: they'd need a patch format of our own to apply.
- **The stash is git's,** as IntelliJ's Stash Changes… and Unstash Changes… run it: the Stash
  dialog (Message, Keep index, Include untracked; Create Stash), and the Unstash Changes dialog
  (the stashes, Reinstate index; Apply Stash, or Pop Stash, which drops it after).
  - **Unstash Changes is IntelliJ's** (changed 2026-12-04, from `GitUnstashDialog`, read from its
    source; it had Apply Stash and Pop Stash as two buttons): the stashes, the first selected,
    with Drop and Clear at their right (asking first, as the Stash tab's, which they share), the
    list read again after, the first selected; Pop stash and Reinstate index; and As new branch,
    with IntelliJ's tooltip. OK says what it does: Apply Stash, Pop Stash, or Branch (made
    reactive in the dialog package for it). A name typed makes it `git stash branch`, the branch
    made where the stash was, which git pops with its index reinstated: Pop stash and Reinstate
    index show ticked and are off, as IntelliJ's, and are as they were when it's cleared. The name
    is checked as the New Branch dialog's (IntelliJ's `GitBranchValidator.validateName`, now shared
    in `branch-name.ts`), against the branches as the dialog opens; where they can't be read, git
    says if it's taken. IntelliJ's Git Root and Current Branch rows aren't there (one repository).
    Its View (added 2026-12-24) shows what the stash changes, as the Stash tab does, over the dialog,
    and each file's diff in a window of its own.
- **Shelf and Stash tabs** in the Commit tool window's header, after Commit, while there's
  something in them, as IntelliJ's. Each lists its lists or stashes, the latest first, with when
  they were made; each expands to its files, which open their diff (double click, Enter,
  Ctrl/Cmd+D). A stash's context menu has Pop, Apply, Drop and Clear; the last two ask first
  (IntelliJ's do too: a claim). A shelved list's has Unshelve…, Show Diff, Create Patch…, Copy as
  Patch to Clipboard (added 2026-11-13, see The Git Log's Create Patch…) and Delete.
- **A Git menu** in the main menu, after View, with Commit… and Uncommitted Changes (Shelve
  Changes…, Show Shelf, Stash Changes…, Unstash Changes…), as IntelliJ's.
- **Git's optional locks are off** for every git command the host runs (`GIT_OPTIONAL_LOCKS=0`, as
  git's documentation describes it): `git status`, which the Commit window runs every few seconds,
  otherwise refreshes the index as it reads, under the index's lock, and a stash or commit run
  meanwhile fails with "Unable to create '.git/index.lock': File exists" (git's documentation; the
  host's test measures that reading the changes now leaves the index as it was). Seen in CI (#109),
  though there the `git status` was the e2e test's own, polled while the app stashed: it runs with
  optional locks off too.
- **Rename…** (added 2026-12-04), as IntelliJ's (`ShelvedChanges.Rename`, after Copy as Patch to
  Clipboard and before Delete, read from its source): on for one list; its name is edited in its
  row (IntelliJ's `ShelveRenameTreeCellEditor`), Enter keeping the text, a blank one too, as
  IntelliJ's `renameChangeList` takes it; Escape or leaving the field keeps the name (a claim, as a
  Swing tree's editor by default), and the tree has the keyboard again. The host's
  `git.renameShelf` makes the list's commit again under the name, its files and last commit kept,
  and moves its ref only if it's still that commit.
- **Unshelving some of a list's files** (added 2026-12-04), as IntelliJ's Unshelve with files
  selected (its dialog's changes, those checked; `ShelveChangesManager.unshelveChangeList`, read
  from its source): a list whose row is selected goes whole; else the files selected in it, a
  rename's both paths, and they leave the list, which keeps the rest, or leaves the shelf when none
  are left (the host's `git.unshelve` with `files`: the list's commit made again with them as on
  its last commit). Its dialog lists every file of those lists with a checkbox (added 2026-12-24), the
  selected ones checked, so what goes can be chosen there too; a list with none checked is left as it is. IntelliJ removes them from the list only with "Remove successfully applied
  files from the shelf" on (off to start with); Cerebro's dialog has that
  option (added 2026-12-24), on to start with, as what it unshelved always left the shelf (Claude's
  choice, open to change). It's kept for the next time, and Unshelve Silently goes by it.
- **A stash's staged and untracked files** (added 2026-12-04), as IntelliJ's Stash tab
  (`GitStashProvider.toChangeObjects`, `GitStashOperations.loadStashChanges`, read from their
  source): under the stash's own files, a group for each commit git keeps with it that has some,
  named by its subject before the colon with a capital first ("Index on main", "Untracked files
  on main"). What was staged is compared with the commit the stash was made on, the untracked
  files with none (all added); the host lists each stash's commits with their subjects. Their
  files open their diff as the stash's do, and the rows act on the stash.
- **The Shelf and Stash tabs' bars** (added 2026-12-04), as IntelliJ's (`ShelvedChangesToolbar`,
  `SavedPatchesComponents.buildBottomToolbar`, read from their source):
  - Above the shelf, a toolbar: Unshelve Silently (Ctrl+Alt+U, Cmd+Alt+U on macOS;
    `UnshelveSilentlyAction`), which unshelves what Unshelve would, the documents saved first,
    without asking; Show Diff; then Expand All and Collapse All. Its icon is drawn after
    IntelliJ's (a claim).
  - Below the stashes, Apply (the default) and Pop for the stash selected, as the menu's; Ctrl+Enter
    (and Cmd+Enter on macOS) applies, as IntelliJ's, whose key is the Commit window's.
- **Conflicts are merged** (added 2026-12-24), as IntelliJ's (its merge for a shelved patch that
  doesn't apply, and `UnstashConflictResolver`: claims, not checked): the Conflicts dialog opens over
  the files in conflict, as for a merge. Claude's choices, open to change:
  - **Git merges a shelved list too** (`git merge-recursive`, as `git stash apply` does), from the
    list's last commit, with the files as they are on disk as the local side: uncommitted changes
    are merged with, not in the way (measured, in the host's tests). `git apply --3way` was
    rejected: its documentation says it implies `--index`, which wants the files to match it. It
    works on a copy of the index; the real one is given the files in conflict alone.
  - **A list leaves the shelf once its conflicts are resolved**, as it does when it applies. Closed
    with some left, it stays, said in a notification, and other lists chosen with it aren't tried.
  - **A stash popped with conflicts is kept**, as git keeps it, also once they're resolved, which a
    notification says. One that uncommitted changes are in the way of still fails with git's words.
  - **A Smart Checkout's, Merge's and Reset's changes, and an update's,** put back with conflicts
    open the same dialog, and stay on the shelf or in the stash, said so.
  - The merge window calls the sides "Local Changes" and "Changes put back" when nothing is under
    way (it said IntelliJ's "Your version" and "Changes from server"; no server is involved).
- **Recently Deleted, and the shelf's View Options** (added 2026-12-24), as IntelliJ's (their names
  and what they do from memory: claims):
  - A list deleted, or unshelved, is kept for a week, by a ref under
    `refs/worktree/cerebro/shelf-deleted/`; those there longer go as the next one comes. Some files
    unshelved from a list are a list of their own there.
  - View Options, in the shelf's toolbar: Show, Recently Deleted (off to start with), a group last in
    the tree, the latest deleted first, whose lists have Restore, Show Diff and Delete, for good; and
    Group By, Directory (off to start with, as the tab was), a folder standing for its files.
  - Delete no longer asks, as Undo in its notification puts the list back; deleting for good asks.
  - With nothing else on the shelf the tab shows only while the recently deleted do; Show Shelf
    turns them on then (Claude's choices, open to change).

## Committing from the Commit tool window (2026-11-02)

The first item after the basic IDE (decision "A basic IDE before git and agent management"):
committing from the Commit tool window, as IntelliJ's non-modal commit does.

- **What goes in, by checkboxes** on each uncommitted file, folder and group: tracked files are in
  until taken out, untracked ones out until put in; a folder or group is checked when all its files
  are in, partly when some. Clicking a checkbox, or Space on the selected row, puts its files in, or
  takes them out when they're all in. A turn's files and ignored files have none. What was
  chosen is kept per worktree, between runs too since 2026-12-25, while the file's a change (Claude's
  choice, open to change).
- **Below the tree:** Amend, the message (a plain text field, "Commit Message" as its placeholder),
  then Commit. The order is a claim about IntelliJ's, from memory.
- **The message typed is kept between runs** (added 2026-12-04), for each worktree, as IntelliJ
  keeps it in its changelist's description (`AbstractCommitMessagePolicy`, read from its source):
  here in the browser's storage. Only what's typed is kept: a merge's or an amended commit's
  message, which the window puts in, isn't (as IntelliJ's `currentMessageIsDisposable`, a claim
  that it covers those). It's cleared once committed, as IntelliJ's `onAfterCommit`.
- **Commit** says what's missing first, in IntelliJ's words (its `VcsBundle.properties`): "Select
  files to commit", "Specify commit message", or both. Amending needs no files, to change only the
  message. After it, the message is cleared and the list read again. A failure (a hook refusing, no
  author set) shows git's message in a dialog.
- **How it commits, as IntelliJ:** its `GitCheckinEnvironment` stages the files to commit, commits
  the index, and puts back what else was staged. `git commit --only -- <paths>` does the same in one
  step: measured, a file staged and changed again is committed as it is on disk, deletions (staged
  or not) and a rename's both paths go in, and other staged files stay staged. `--only` refuses a
  path git doesn't know (measured), so untracked files are added first, and unstaged again if the
  commit fails. Paths are literal (`GIT_LITERAL_PATHSPECS`), so a file named `*.ts` is just that.
  The message goes on git's input (`--file=-`). Amending with no paths and `--only` leaves staged
  files out of it (measured).
- **Amend, as IntelliJ's** (`AmendCommitHandlerImpl`): turned on, the last commit's message replaces
  the one being written, unless they differ only in white space; turned off, the one written before
  comes back, unless the message was edited since.
- **Shortcuts, as IntelliJ's:** Commit (Ctrl+K, Cmd+K on macOS; IntelliJ declares it in
  `VcsActions.xml`, not in its keymap files) shows the window and focuses the message. Ctrl+Enter
  commits from the message, and Cmd+Enter too on macOS (`CommitActionsPanel`). Amend is Alt+M
  (Ctrl+Alt+M on macOS and in IntelliJ IDEA Classic), only while the Commit window has the keyboard.
  The other keymaps follow IntelliJ's files: Visual Studio's Commit is Ctrl+Alt+K (Cmd+Alt+Shift+K
  on macOS); Eclipse, NetBeans and Sublime Text have none, nor has Emacs an Amend.
- **How it went is a notification (changed 2026-11-08),** as IntelliJ's: see "Notifications".
- **Commit and Push (changed 2026-11-08):** see "Pushing".
- **A file edited shows at once (changed 2026-11-11),** at Ido's request ("when editing a file the
  _first_ save should happen ASAP or refresh it's colour as an edited file and refresh the commit
  panel"). Its first edit reads the lists again, and a tracked file edited and not saved yet is
  listed as Modified, before the save that's up to 15 seconds away (saving when idle). That IntelliJ
  lists a file as it's edited, not once it's saved, is a claim, from memory. Saving at the first edit
  instead was rejected (Claude's choice, open to change): a save runs Actions on Save (Prettier's Run
  on save), which would reformat the file after its first key. Whether git tracks the files edited is
  the host's `git.tracked` (`git ls-files`); an untracked file is already listed, and an ignored one
  isn't asked about again until it's saved. **Commit saves the files it commits first,** so what's
  committed is what the editor shows (a claim that IntelliJ does the same).
- **Commit options** (added 2026-12-23, toward WebStorm: decision "TODO comments and their tool window"
  has Ido's request), in a menu from a gear, right of Amend, and in Settings →
  Version Control → Commit, for every project. The choices are Claude's, open to change; WebStorm's
  documentation ("Commit and push changes") names the options, and says nothing of what's shown.
  - **Sign-off Commit:** git's `--signoff`, off to start with.
  - **Analyze Code:** the errors in the files committed, by their language servers, and ESLint's and
    Stylelint's where the project's are run (added 2026-12-24: a rule an agent broke went by unsaid); not
    warnings, as those don't mark a file elsewhere. A file with none of these has none.
  - **Check TODO:** the TODO comments the last commit hasn't, told by their words, so one moved isn't
    new: what an agent left to do.
  - **Both checks are on to start with:** an agent's work is what's committed here, and its errors and
    what it put off are what one would want to know first. What they find is told above the buttons
    ("2 errors", "1 new TODO item"), each with Review, which lists them in the Find window, an error with its message, and Commit
    turns to Commit Anyway. It checks again, and commits unless it finds something not told yet.
  - **Run Tests** (added 2026-12-24), off to start with, as it may take minutes: WebStorm's has one choose
    what to run; here it's the tests of the package the files committed are in, or of the nearest
    around them all, so that nothing has to be chosen and one package's commit doesn't wait for the
    others'. They run as a folder's do, in the Terminal, on what's on disk: what isn't committed too.
    - They run once the other checks have nothing new to say, as those take seconds. "2 failed tests"
      stops the commit, and Review shows the Tests tool window. Commit Anyway doesn't run them again,
      unless a file in the commit has changed since.
    - Where nothing's known to run them, the commit goes on without a word: a project may have none.
      Stopped, they stop the commit too ("Tests stopped"): whoever did hasn't said to commit.
  - A language server may still be loading, up to 30 seconds: after half a second it's said that the
    files are being checked, with Skip to commit without waiting.
- **Commit Message History** (added 2026-12-23), as WebStorm's: a button beside the options', and Ctrl+M
  in the message, for the messages of the last 25 commits made in Cerebro in the repository, from any
  of its worktrees. The one chosen replaces the message, which undo brings back. The key and the
  number are claims, from memory.
  - **Reformat Code and Optimize Imports** (added 2026-12-24), off to start with: they change the
    files before the checks look at them; see "Actions on Save".
- **Author…** (added 2026-12-24), first in the commit options, as WebStorm's Author field (from memory, a
  claim): who the next commit is by, for a colleague's work or an agent's under a name of its own; the
  repository's authors are suggested as it's typed. Empty is the user git commits as, who is always
  the committer (git's `--author`). Claude's, open to change: a dialog, as menus hold no fields; it's
  shown above the buttons, with Reset, so a commit isn't by someone else unseen; and it's for one
  commit. A name alone is found by git among the authors, or the commit fails, saying so.
- **Changelists** (added 2026-12-25; Claude's, open to change), as IntelliJ's: the uncommitted changes
  sorted into named lists, an agent's work apart from the user's, say. There's one to start with, Changes.
  - One is active, in bold and first, the others after it by name: a file that changes from then on
    goes in it. The active list's files go into the commit unless taken out; another's, as an
    untracked one, only once put in. Fixup… and Squash Into… take the active one's.
  - The Commit window's menu has Move to Another Changelist… (Alt+Shift+M; to a new one too), New
    Changelist…, Edit Changelist… (its name, which no other may have), Set Active Changelist and Delete
    Changelist, whose files go to the active one, asked first when it has any.
  - Files and folders can be dragged to another list too, onto its row or one in it.
  - Each list has its commit message (added 2026-12-25), as IntelliJ's: making another active puts
    its own in the field, or its name when none was written (not Changes'). A merge's message stays,
    and so does an amended commit's, the list's coming back with Amend off.
  - A file no longer changed (committed, rolled back) leaves its list. Git knows nothing of the
    lists: they're kept in the page's storage, by worktree, and not in a file.
  - Names, order and keys are IntelliJ's from memory, a claim. **Not yet:** a list to shelve to or unshelve into; an agent's session given a
    list of its own.
- **Some of a file's changes** (added 2026-12-25), as WebStorm's partial commits: an agent's file with
  one change wanted now and another not. The words are WebStorm's; the rest is Claude's, open to change.
  - Each change has a checkbox, "Include into commit", in the diff of the file's uncommitted changes
    (side by side, unified, in a window or a tab), and in the popup of its mark in the editor's gutter.
    A file partly in has its checkbox in the Commit window partly checked; clicked, all of it goes in.
  - Include Lines into Commit and Exclude Lines from Commit, in the text's menu in an editor or such a
    diff, and without a key as WebStorm's: of the lines selected. By the line only where lines were
    added, or as many changed as there were; elsewhere the whole change they're in.
  - What's left out is dimmed in the diff, and its mark is hollow in the editor.
  - What's kept is what's left out, known by its lines as last committed, as those don't move while
    the file's edited: a change made later goes in, and lines added to one partly in stay out. Once
    the file's committed by something else, none of it goes in until chosen again, as what was left
    out can't be told from the rest. After a commit, what it left out stays out of the next.
  - The commit is made through an index of its own (`GIT_INDEX_FILE`), which `git commit --only` does
    for whole files; the user's index then has the commit's for those files, and what else was staged
    stays staged. Staging the lines instead was rejected: a commit refused by a hook would leave them
    staged. Hooks run on the file as committed in the index, but one that reads the disk sees it all;
    the checks before the commit (Analyze Code, Run Tests) look at the disk too.
  - **Not yet:** a new file by the line; Create Patch and Shelve Changes take whole files; one file's
    changes in different changelists.

## Smooth scrolling (2026-12-31)

Ido: "In some cases the scroll isn't as smooth and as responsive as I would like it to be. I'm willing to
look into anything at this point, including replacing Electron [...] I want it backed with measurements".

- **How it's measured:** the built app at 3840 by 2160, a wheel turned about 60 times a second for 2.5
  seconds, and Chromium's own trace: the frames drawn, and the time from a turn to its frame (the median).
- **Under WSL, Chromium draws all of it on the processor:** by default it gets no GPU there (its own
  feature status says so). Two things of Cerebro's made that far worse, or held the scroll up anywhere:

  |        | delay before | after | frames a second before | after |
  | ------ | ------------ | ----- | ---------------------- | ----- |
  | editor | 1,006 ms     | 52 ms | 13                     | 58    |
  | tree   | 138 ms       | 48 ms | 60                     | 60    |
  | Log    | 152 ms       | 40 ms | 58                     | 60    |

  One run each, on a virtual display (Xvfb), without WSLg's own part.

- **The islands' corners are drawn over them,** in the frame's colour, not cut with `border-radius`. What
  scrolls in a box cut round was drawn again whole for each frame: 75 ms of the editor's, 9 now. It also
  kept scrolling on the page's own thread. They look the same: within 10 of 255 in the pixels at their
  edges. So a box that something large scrolls in has no `border-radius` with `overflow` hidden.
- **The window listens for the wheel's shortcuts only while the keymap has one.** None of the ready-made
  keymaps do. A `wheel` listener that can stop a scroll makes every scroll wait for the page's scripts.
- **Scrolling now goes ahead of the page's scripts,** which draw the rows in view. No blank rows were seen,
  at up to 3,000 pixels a turn in the editor and 1,000 in the Log: the frames had no more empty room than
  before.
- **Rejected: another shell than Electron.** On Windows, with the GPU, a bare page of text in Electron took
  43 ms and Cerebro 75, before these changes: there's little for another shell to win.
- **Rejected: the GPU under WSL** (Mesa's D3D12 driver, `--ignore-gpu-blocklist`). It works, but the tree
  and the Log took 6 to 7 times longer to respond, and the editor hardly less.
- **Rejected: a highlighter in WebAssembly, for this.** Scripts were about a tenth of the time while the
  editor scrolled.
- **Not yet:** the window on Windows with its host in WSL (`plan-v1.md`, part 3), which gets the GPU;
  the terminal's own `wheel` listener; the Log writing each date anew, and the tree measuring its rows,
  as they scroll (186 and 293 ms of 2.5 seconds). Not measured: macOS, typing, Chat and diffs.

## Two copies of Cerebro at once (2026-12-25)

So Cerebro can be developed in an installed Cerebro (Ido, 2026-12-25; `docs/design-lead-session.md`, part
1, with what was measured).

- **A copy run from its sources has a data folder of its own,** "Cerebro IDE Dev" beside the installed app's
  "Cerebro IDE" (Ido: "yes"). It starts empty: the projects, settings, sessions and cards there were stay
  with the installed copy. Its windows' titles end in "(Dev)", which the taskbar and the window switcher
  show: the title bar itself is Cerebro's toolbar.
- **One copy runs on a data folder** (Electron's `requestSingleInstanceLock`): another started on it quits, and
  the first one's window comes forward. Two in one folder lost data (measured): each writes its files
  whole. The lock is taken after the earlier name's folder is moved, as it's kept in the folder.
- **Terminals don't get Cerebro's own variables** (`CEREBRO_…`), but for those an agent's hooks need: a copy
  started in one would have opened this one's project. Nor Electron's and Claude Code's, which were meant
  to be left out: given as undefined, node-pty passed them on as the text "undefined", and Electron ran as
  Node.
- **Open to change:** the folder's name, the title, and that a second copy only brings the first forward,
  where IntelliJ also opens what it was asked to (a claim).

## The board (2026-12-25)

Phase 2's fourth piece, as `docs/design-board.md` has it (Ido, 2026-12-25: "yes" to building it).
What the design doesn't say is Claude's choice, open to change.

- **A card is a task,** its title and what's to be done. It has no session until it's started, or it's
  put on the board from one (Put on Board in a session's menu).
- **Its column isn't kept, but worked out** from its session's state, so the two never disagree: none is
  To do, one at work or asking is In progress, one that finished is In review. Kept is only that the user
  said it's done, and when: a session given more to do after that takes its card out of Done.
  - A session whose background tasks still run is In progress: their end starts another turn.
  - A card whose session never began (the app closed first) is To do again.
- **Starting a card shows its session,** with the card's text as its first prompt: a terminal's process
  begins once its tab shows, and Claude Code may first ask to trust the folder. It starts in the
  worktree shown, and makes its own if it wants one (Ido: "the session should create the worktree, not
  us").
- **The tab is kept open when switching,** as sessions' are: a session that makes a worktree takes the
  window there, and the board would stay behind. Each project has its own.
- **Done ends the session** and closes its tab, asking first if it's at work or waiting. Its worktree is
  left as it is.
- **In review says how many files the session changed,** and its review notes. The host tells when a
  turn's snapshot is kept (`sessions.turned`): the session is told done before that, and a count read
  then would be a turn behind.
- **The cards are kept with the project's sessions,** in the same file in the app's data folder. The page
  sends them whole as they change. Until they've been read none can be added, as that would replace
  those kept.
- **Added to the design:** a card dragged onto Done is done, Show Changes in a card's menu, and the
  keyboard: arrows, Enter for its session (its text, in To do), Delete.
- **Not yet:** what the design leaves out, columns of your own to cards that start by themselves.

## Plugins loaded from disk (2026-12-25)

The last of WebStorm's parity but the flaky tests (Ido: "If its not too much work I'd rather we finish
it properly"), from the Plugins decision's Not yet. WebStorm's words where it has them (its
`IdeBundle` and `CoreBundle`, 2024.2.1); the rest is Claude's, open to change. How to write one:
`plugins.md`.

- **Install Plugin from Disk…** is on Settings → Plugins, a button under the list where WebStorm has it
  in the page's gear, which here would hold nothing else. It asks for a folder, with a
  `cerebro-plugin.json` (its id, name and script), not an archive: Cerebro has nothing to unpack one
  with, and a plugin's maker has the folder.
- **It's copied into the app's data folder** by the main process, as WebStorm's: what was agreed to is
  what runs at each start, whatever happens to the folder. Installed again, the copy's replaced.
  Each install has an address of its own, as a page keeps a module by its address (else the earlier
  script would go on running).
- **It runs in the page as Cerebro's own do,** through the same `PluginContext`: measured in the built
  app, the page can import a script from a file under its Content-Security-Policy, and the files
  beside it. So it can do all Cerebro can.
- **So it's asked first,** as WebStorm's Third-Party Plugins Notice, saying who makes it and what it
  could do. Isolation (a worker or a frame, and permissions) was rejected: a plugin fills DOM elements
  of the page (decision "No UI framework"), which neither can, WebStorm has none, and permissions
  without isolation would only look like safety.
- **Installed and uninstalled at once,** not with the dialog's Apply, and with no restart. Uninstall is
  by each one's name, and asks. Turned off or uninstalled, all it added through its context goes.
- **At the start** they're run together, before the layout is restored, so their tool windows are
  where they were; one that's slow is waited for for a second at most. One that fails says why on the
  page, and the others go on.
- An id Cerebro's own plugins have is refused.
- **Not yet:** the marketplace, updates, which versions of Cerebro a plugin is for, host code of a
  plugin's own, and other windows open during an install, which have it at their next start. In the
  dev server's page they fail to load: a page from the network can't import a file.

## Generate, Override and Implement Methods (2026-12-25)

WebStorm's Code → Generate… (Alt+Insert; Cmd+N or Ctrl+Enter on macOS), Override Methods… (Ctrl+O) and
Implement Methods… (Ctrl+I), in a JavaScript or TypeScript class: one of what was left of parity
before phase 2 ("If its not too much work I'd rather we finish it properly"). The menus' order, names,
titles, hints and each keymap's keys are read from an installed WebStorm (2024.2.1). Claude's choices are
open to change.

- **The host writes it** (`packages/host/src/generate.ts`), from what TypeScript's server answers:
  it has no request for this (measured, 7.0.2). A class's members are its symbols; what it
  inherits is what completion offers in its body, each one's signature from its details; whether one's
  abstract is read at its declaration; the base's constructor's parameters are the signature help in
  `super()`. Imports and `override` are added where the server's diagnostics say they're missing.
  Rejected: our own TypeScript analysis (language servers, not home-grown analysis).
- **The popup,** at the caret: Constructor (not where the class has one), Getter, Setter, Getter and
  Setter, Implement Methods…, Override Methods…. Then a dialog lists the fields or members under their
  class; the class stands for all of its own. What must be implemented is selected already; a
  constructor's has Select None (from memory, a claim).
- **What's written** follows the file: its indent, its quotes, semicolons or none, types only in
  TypeScript. It goes in at the caret's blank line, or after the member the caret is in, as one change
  undo takes back. An implemented member throws "Method not implemented."; an overridden one calls
  the base's. A field whose accessors would have its name becomes `_name`, private in TypeScript, and
  the class's own uses of it by `this.` follow. One
  that says `override` leaves the word to its accessors: they override what it did.
- **Not yet:** choosing among a base constructor's overloads (the first is taken); toString; the test
  frameworks' items; outside a class, and in Vue or Svelte files.

## Paste from History and Paste as Plain Text (2026-12-25)

WebStorm's `PasteGroup` and `Copy.Paste.Special`, half built on 2026-12-04 and parked; finished as Ido
chose to finish parity before phase 2 ("If its not too much work I'd rather we finish it properly").
The menus' order, the names and the keys are read from an installed WebStorm (2024.2.1); the rest is
from IntelliJ's source, read on 2026-12-04. Claude's choices are open to change.

- **Edit → Paste** is a submenu: Paste, Paste from History… (Ctrl+Shift+V, Ctrl+Shift+Insert) and Paste
  as Plain Text (Ctrl+Alt+Shift+V). The editor's context menu has the last two under Copy / Paste
  Special, not in a read-only editor. In a terminal Ctrl+Shift+V still pastes.
- **What's kept:** the last 100 texts copied or cut in the window, newest first, each once, and what the
  system's clipboard holds as the chooser opens. In memory alone: gone with the window. Never a
  password field's.
- **The chooser,** Choose Content to Paste: the texts over a preview. Enter, a double click or Paste
  pastes those selected, joined by line breaks; a digit pastes that one; Delete takes them out.
- **Paste as Plain Text** puts the text at the carets as it is: Prettier's on Paste doesn't format it.
  Outside an editor it's Paste.
- **Not yet:** Copy as Rich Text: Cerebro copies code as plain text alone.

## Changing keys on the Keymap page (2026-11-01)

The rest of step 1 of the backlog's "Keymaps" (Ido: "not only should keymapping be configurable"):
the user changes any action's shortcuts in Settings → Keymap, as in IntelliJ's page. The choices
below, other than following IntelliJ, are Claude's and open to change.

- **Under the keymap's dropdown, every command and its shortcuts,** as IntelliJ's tree: under Main
  Menu, the main menu's menus as they're nested; the rest under Other, by name. A search field
  keeps the commands whose name or shortcut matches. A command the user changed shows in the
  accent colour, as IntelliJ shows it.
- **What can be done to the selected command shows under the list as buttons:** Add Keyboard
  Shortcut…, Remove each of its shortcuts, Reset Shortcuts. IntelliJ offers the same in a popup on
  the action; buttons show what's possible without knowing to right-click. Enter or a double click
  adds a shortcut, as in IntelliJ.
- **The Keyboard Shortcut dialog is IntelliJ's** (its texts from `KeyMapBundle.properties`): a
  field that takes the first stroke as it's pressed, a "Second stroke:" checkbox enabling a second
  field, and "Already assigned to:" listing the commands it clashes with. As IntelliJ's
  `ShortcutTextField`, the field takes every key but Tab, and Escape and Enter on their own (Enter
  once it has a stroke), which go to the dialog. A clash is the same keys, or a sequence that starts
  the other.
- **OK on a clash asks, as IntelliJ:** "This shortcut is already assigned to other actions. Do you
  want to remove the other assignments?" with Remove, Keep and Cancel.
- **Changes are a draft until Apply or OK,** as the rest of Settings: the Settings dialog gained
  pages' own views (`pages` in `openSettings`), each with its own draft, applied with the dialog's.
- **Each ready-made keymap keeps its own changes.** IntelliJ makes a named copy of a keymap the user
  changes; here, choosing another keymap shows that one's keys with its own changes, and the page
  follows the dropdown before it's applied. The changes are saved in the browser's storage, as the
  settings are (`cerebro.keymap.user`).
- **In packages:** `@cerebro-ide/ui-keymap` has the editor, its draft (`KeymapDraft`) and the
  dialogs; `Keymap.bindingsWith` gives the bindings other user bindings and keymap would.
- **Mouse shortcuts** are listed with the keys, and Add Mouse Shortcut adds one, since "Mouse
  shortcuts in the keymaps" (2026-11-16).
- **Abbreviations** (added 2026-12-25; Claude's, open to change), as IntelliJ's: Add Abbreviation…
  gives the command a word, shown after its shortcuts, and Remove Abbreviation takes it away. Typed in
  full in Search Everywhere, in any case, it lists the command first: under Top Hit in All, at the
  top of Actions. They're the same in every keymap (`cerebro.keymap.abbreviations`), and applied
  with the page. The words are WebStorm's (its messages, 2024.2.1); Top Hit is from memory, a claim.
- **Not yet:** folding the list's groups; IntelliJ's Find Actions by
  Shortcut (the search field matches shortcuts as text).

## Errors and warnings in the editor (2026-11-03)

Ido, "Yes" to code insight in the editor, its first part: errors and warnings as IntelliJ shows
them.

- **From the file's language server,** asked through the host (`lsp.problems`). TypeScript 7's
  server answers when asked (`textDocument/diagnostic`: it lists `diagnosticProvider` in its
  `initialize` answer, and pushes only empty lists; measured). basedpyright and
  bash-language-server only push them (`textDocument/publishDiagnostics`), with the document's
  version (measured), so the host keeps what each pushed and answers with the list for the text
  asked about, waiting for it up to 30 s (a claim: a server still loading its project). A push
  without a version is taken for the latest text.
- **The client says it reads tags** (`tagSupport` for both requests): without it, TypeScript leaves
  out which code is unused (measured). Dynamic registration is off: basedpyright 1.40.2 exits when
  the client offers it for diagnostics (measured).
- **Severities, as IntelliJ's (a claim):** LSP's error, warning and information are IntelliJ's error, warning
  and weak warning; a hint shows only through its tags: unused code greyed (`NOT_USED_ELEMENT`),
  deprecated struck out. A problem with no severity is an error (LSP leaves it to the client).
- **IntelliJ's colours,** from its schemes' `ERRORS_ATTRIBUTES`, `WARNING_ATTRIBUTES`,
  `INFO_ATTRIBUTES`, `NOT_USED_ELEMENT_ATTRIBUTES` and `DEPRECATED_ATTRIBUTES` (Islands Dark
  `IslandSchemeDark.xml`, Light `expUI_lightScheme.xml`): wavy underlines `#fa6675`, `#f2c55c`,
  `#857042` dark, `#ff0000` and `#cccccc` light, where a warning has a background (`#fcf4d4`)
  instead; unused `#6f737a` / `#808080`; deprecated `#bcbec4` / `#404040`. Their stripe colours:
  `#d64d5b`, `#c29e4a`, `#756d56` dark; `#cf5b56`, `#f2bf57`, `#d9cfad` light. Where two overlap,
  the worse one is drawn inside.
- **Marks on the error stripe,** as the usages' are (one stripe now, shared: `stripe.ts`), drawn
  over them, the worse over the lighter; a click goes there. Hints have none.
- **The file's status at the editor's top right,** as IntelliJ's: the number of errors and of
  warnings (weak warnings counted with warnings, a claim), with IntelliJ's icons (`expui/status`,
  Apache 2.0), or its green tick when there are none, and arrows to the previous and next. Shown
  once a server has answered. Where it sits is a claim, not measured.
- **The pointer over a problem shows its message,** the worst first when several are there.
- **F2 and Shift+F2** go to the next and previous problem, only errors while there are any, round
  the file (IntelliJ's Next/Previous Highlighted Error; that it skips warnings then is a claim).
- **Asked as the file opens, and 300 ms after an edit** (a claim: typing isn't held up). An answer
  for text since edited is dropped; what's shown moves with edits, and stays when no server
  answers.
- **The Problems tool window's File tab (added 2026-11-03),** as IntelliJ's (Ido: "go ahead",
  after the errors and warnings): the active file's errors, warnings and weak warnings, in a tree
  under the file, the worst first, then in order (IntelliJ's default, `sortBySeverity`). From
  IntelliJ's source (`ProblemsViewBundle.properties`, `ProblemNode.kt`, `FileNode.kt`): a problem's
  row is its icon, its message and ` :line` in grey; the file's, its name, its folder and "N
  problems" in grey; and it says "Open file in editor to see problems", "Analyzing a.ts" until the
  first answer, or "No problems in a.ts". Double-click, Enter, F4 (Jump to Source, with the keys the
  keymaps give the Commit window's) or its context menu go there, the editor focused (JetBrains'
  help: F4 or a double-click). A click on the editor's counts shows the window (JetBrains' help).
  The page keeps each file's latest answer, so the window follows the active tab and new answers,
  the selected problem kept.
- **Files with errors are marked,** as IntelliJ marks problem files: in their tabs and in the
  Project tree, and the folders they're in, their names underlined with the error colour's wave.
  Warnings don't mark them, and a file closed keeps its mark until it's asked again (Claude's
  choices, open to change; how IntelliJ does it is a claim).
- **Weak warnings have the warning's icon** (a claim: IntelliJ's own wasn't found among its status
  icons). The icons carry their colours, so they show outside the editor's shadow root too.
- **The folder is the full path:** IntelliJ shortens it under the home folder (`~/...`).
- **View Options** (added 2026-11-13), from an eye button in a toolbar down the window's left, as
  IntelliJ's File tab has them (its source, `ProblemsViewState` and `ProblemsView.Options`): Show
  Warning and Weak Warning (errors always show), then Sort By Severity (on) and Name (off). By name,
  messages compare with numbers by their value, then by place; else by place, then by message
  (`ProblemsViewNodeComparator`). With a severity hidden, an empty file says "Problems could be
  filtered out" under "No problems in a.ts", as IntelliJ's. They're kept in the page's storage, as
  the Commit window's are.
- **Open Editor Preview** (added 2026-11-15), as IntelliJ's (`ProblemsViewPanel`,
  `DescriptorPreview`, `ProblemsViewState`, ActionsBundle's words, read from its source): a toggle
  after View Options in the window's toolbar, off to start with and kept with them. On, the row
  selected shows in an editor of its file beside the tree, a problem's place selected there and
  the focus left in the tree; a file's row shows the file from its top; nothing selected, nothing
  shows. Under the tree when the window is on the left or right (IntelliJ's vertical orientation),
  half the room each to start with, the split kept (IntelliJ's `proportion`, 0.1 to 0.9). The
  editor edits the file, as IntelliJ's preview is made `editable`, and stays while the selection
  moves within the file. Measured in the app: a problem selected showed its line, current, beside
  the tree. With the window on the left or right, the toolbar goes across its top, as IntelliJ's
  (`orientationChangedTo`), its tooltips and menu under it. Its problems are underlined as the
  file's tab underlines them (added 2026-11-15), asked of the file's server the same way: IntelliJ's
  preview shows its document's highlighting (a claim). **Claude's, open to change:** the icon's
  drawing.
- **Group By Inspection** (added 2026-12-23), in View Options between Show and Sort By, off to start
  with and kept, as IntelliJ's (its words and place are a claim, from memory: its help pages
  couldn't be read). A problem's inspection is what its language server calls it: `ts(2304)`, or
  only what found it, or only its name. A group stands where its first problem would, so the worst
  first; it says how many it has, and shows open until it's folded. **Claude's, open to change:**
  the group's words, and that a problem whose server names neither stays under the file.
- **Shell scripts' problems are `shellcheck`'s,** the machine's own, found on the PATH by
  bash-language-server (measured with ShellCheck 0.9.0: its problems in 0.5 s, its fixes in Alt+Enter).
  None there, none told. They were lost each time a script was saved while they were asked for
  (fixed 2026-12-25): a file changed on disk is closed in its server, which then sends none for it, and
  the question waited 30 s for nothing. Now it's closed once they're sent. So for every server that
  sends problems unasked: basedpyright's too.
- Quick fixes have their own entry ("Quick fixes: Alt+Enter").
- **Project Errors** (added 2026-12-25), the window's second tab, as IntelliJ's: every file with errors,
  of those whose problems are known, its errors alone under it. Check Project for Errors, in the Code
  menu, Find Action and the tab, asks about every file git doesn't ignore, each language's server; the
  status bar says how far it is and stops it. The files with errors are then marked in the Project tree
  too. The tabs say how many they have. Only when asked: this repository's 865 TypeScript files took
  7 s, ag-charts' 5,262 more than 75 (measured).
  - **Rejected: `tsc --noEmit`,** what was decided first. Measured (TypeScript 7.0.2): in a project
    made of references it tells errors there aren't until it's been built (TS6305), it says nothing of
    a `tsconfig.json` that only lists references, it writes `.tsbuildinfo` files in the project, and
    `tsc -b --noEmit` refuses. The language server is the same compiler, reads references from their
    sources, and gives what the editor would.
  - **Claude's, open to change:** no ESLint or Stylelint, which may take far longer, except for files
    already opened (Inspect Code has them); a file's errors stay as last told until it's opened or the
    project's checked again.
- **IntelliJ's LSP support fills its Project Errors** (looked into 2026-12-03, `LspProjectErrors.kt`
  read from its source) with the errors servers push for files they don't have open; empty, it says "No
  errors found by the IDE" (`ProblemsViewBundle`). Rejected here, measured with none open: TypeScript
  7's says `workspaceDiagnostics: false` and pushes nothing, and basedpyright pushes for every file
  only with its `basedpyright.analysis.diagnosticMode` at `workspace`. Python's alone would show.

## Quick fixes: Alt+Enter (2026-11-03)

After the errors and warnings, quick fixes, as WebStorm's (Ido: "go ahead", on "1, then 2": the
Problems tool window, then Alt+Enter).

- **Alt+Enter lists what can be done at the caret,** as IntelliJ's Show Context Actions: below the
  caret's line, filtered as typed, each with a bulb. Enter makes the one chosen, as one edit that
  undo takes back, and the editor has the focus again. With none, IntelliJ's words, "No context
  actions available at this location" (`LangBundle.properties`), where the list would be. IntelliJ
  shows them as a hint (Claude's choice, open to change: as the other empty lists here). With the
  caret scrolled out of view, the list goes at the editor's top left (a claim: IntelliJ's goes in
  the editor then).
- **From the file's language server** (`lsp.contextActions`, LSP's `textDocument/codeAction`),
  given the server's own diagnostics at the caret. TypeScript 7's server offers fixes only for the
  diagnostics it's given; basedpyright finds its own (both measured). The fixes measured:
  TypeScript's "Add import from "./lib"", one per file that exports the name; basedpyright's "from
  lib import walk" and "Add `# pyright: ignore[rule]`".
- **Only actions made by edits to the file:** both servers' fixes are edits (`changes`, measured).
  Left out (Claude's choice, open to change): an action that is a command (the server makes the
  change itself, through `workspace/applyEdit`), one with a command after its edit, one the server
  says is disabled, and edits to other files.
- **Made only in the text it was found for:** if the text was edited meanwhile, the fix isn't made,
  as the server's places would be off.
- **Each keymap's keys for it,** from IntelliJ's files (`ShowIntentionActions`) and VS Code's sheets
  (Quick Fix):
  - VS Code: Ctrl+. (Cmd+. on macOS).
  - Eclipse: Ctrl+1 and Alt+Enter. Its file names the action twice; IntelliJ takes the last
    (`KeymapImpl.kt`). Eclipse (macOS): Cmd+1.
  - Visual Studio: Alt+Enter, Ctrl+. and Alt+Shift+F10.
  - All the others: Alt+Enter. It's IntelliJ IDEA's, and their files don't name the action, so
    they take it from their parents.
- **A bulb by the caret's line** (added 2026-12-23), as WebStorm's (its help, "Intention actions": "in
  the editor next to the current line"; yellow, or red with an exclamation mark for a severe
  problem; a click lists the actions): once the caret has stayed 200 ms (a claim) at a problem its
  server has an action for; red at an error. It's asked only at a problem, as the servers' actions
  are fixes for those (above). It goes as the caret leaves the problem or the text is edited.
  - **In the gutter markers' column,** which has room for it, so it covers no text and moves none.
    Claude's choice, open to change, as are its drawing and its colours (the problems' icons').
- **Not yet:** WebStorm's setting to hide the bulb (Editor → General → Appearance, "Show intention
  bulb"); its own intentions, which the servers don't give
  (Adjust code style settings); actions that are commands, and edits to other files (measured
  2026-12-23 on 24 problems of a TypeScript and a Python file: every action either server gave was
  an edit to that file, so none was left out); source actions (Fix All; Organize Imports is Optimize Imports, see its entry); a fix's submenu (IntelliJ's arrow, to suppress an
  inspection).

## Code completion (2026-11-03)

After quick fixes, IntelliJ's code completion (Ido: "Yes", to "Completions … then hover and Quick
Documentation").

- **A list of what can go at the caret,** as IntelliJ's: shown as a name is typed (not a number)
  or after a `.`, and on its keys (Basic Completion, Ctrl+Space), filtered by what's typed, the
  letters matched in the accent colour. Enter or Tab puts the one chosen in; Escape closes it. Each
  shows where it's from (an import's module) or else its type, to the right in grey, as
  IntelliJ's. It's CodeMirror's autocompletion (`@codemirror/autocomplete`, already a dependency),
  in the popups' look and the editor's font. Its list takes no keys for its first 75 ms (CodeMirror's
  `interactionDelay`, measured in the tests): an Enter typed that soon is a new line.
- **From the file's language server** (`lsp.completions`, LSP's `textDocument/completion`, asked as
  invoked). Measured:
  - TypeScript 7's server sends every name, unfiltered (1062 for a bare name), and says the list is
    whole: it's asked once, and the list is filtered as one types.
  - basedpyright filters by what's typed and says its list is incomplete: it's asked again at
    each letter. Its first answer took about 1 s.
  - Both answer the same after a `.` as when invoked.
- **An import with it:** basedpyright gives a completion's import with it. TypeScript's gives it
  only when the completion is asked about (`completionItem/resolve`), whatever the client says it
  supports (measured). The completion goes in at once and its import is asked for then
  (`lsp.completionEdits`), placed in the text as it is by then. Undo takes both back as one: the
  import joins the completion's change in CodeMirror's history. It joins only within CodeMirror's
  500 ms, with no caret move between (CodeMirror's source); past that, it's undone on its own.
- **What the one selected is, beside the list** (added 2026-12-23), as WebStorm's documentation popup:
  its type as code, then what its comments say, drawn as Quick Documentation. TypeScript's server and
  basedpyright give it only when asked about the item (`completionItem/resolve`: measured, 1 to 5 ms
  each, basedpyright's first 384 ms), so each move in the list is a request (changed 2026-12-23: that
  was a reason not to ask before one is chosen, until measured). `lsp.completionDetails` gives it with
  the other edits, in place of `lsp.completionEdits`. TypeScript 7 says nothing of a function the file
  exports, nor of one to import but where it's from (measured): none shows for those. WebStorm shows it
  after a moment and has a setting for it; here it's always, at once: Claude's choices, open to change.
- **Each keymap's keys for it,** from IntelliJ's files (`CodeCompletion`) and VS Code's sheets
  (Trigger Suggest):
  - IntelliJ IDEA, IntelliJ IDEA (macOS) and IntelliJ IDEA Classic (macOS): Ctrl+Space. The macOS
    files give it over the swap, which would make it Cmd+Space.
  - VS Code: Ctrl+Space and Ctrl+I; on macOS, Ctrl+Space and Cmd+I.
  - Emacs: Alt+/. NetBeans: Ctrl+Space and Ctrl+\. Visual Studio, and Visual Studio (macOS): Ctrl+Space
    and Ctrl+J.
  - The others' files don't name it: they take their parents'.
- **The list's scrollbar** is thin, in the scrollbars' colour: the app's own don't reach the
  editor's shadow root (Claude's choice, open to change).
- **Tab replaces the rest of the name** (added 2026-11-16), as IntelliJ's Replace
  (`ChooseItemAction.Replacing` on Tab, read from its source): the one chosen goes in, and what's
  after the caret up to the identifier's end (`calcDefaultIdentifierEnd`: letters, digits, `_` and
  `$` here) is deleted first, for a server's item too (IntelliJ's LSP puts its insert range in after
  that). Enter leaves it.
- **Each kind's icon** (added 2026-12-24) is Structure's: its letter in a circle. What's no symbol, a
  keyword or a file, has none, the names still lined up. Claude's choice, open to change.
- **A completion with places to fill in** (added 2026-12-24) has the caret in the first: between an
  attribute's quotes in HTML, before a CSS property's `;` (its values listed at once, as VS Code's),
  on `rgb(…)`'s first number, inside a JSON key's value, in a Bash `if`'s condition. Tab goes on to the
  next, Shift+Tab back, and Tab past the last goes after it; Escape, or the caret moved out, ends it.
  The servers are told snippets are taken: HTML, CSS, JSON and Bash send them, the last none of its
  templates otherwise; TypeScript 7's and basedpyright's sent none with places where tried. CodeMirror
  puts them in, from its own template, which LSP's is turned into. A choice is its first, and a place
  written twice isn't filled in the second time by the first's name (Claude's choices, open to change).
- **Only what's of the type expected** (added 2026-12-25): WebStorm's Type-Matching (Smart
  Completion), in Code > Code Completion and on Ctrl+Shift+Space, in place of the list that shows.
  - **How it's told:** TypeScript 7's server has no request that says which type a place expects. So
    each completion is tried: the caret's statement is copied before itself once for each, and the
    server is asked for that text's errors, once. Those whose copy has no error that any value there
    would have fit. Measured: 1,000 in 60 to 180 ms. The copies are the server's alone.
  - **A function whose result fits** is offered called, `make()`, the caret between its parentheses
    where it takes something. One of type `any` fits everywhere, so it comes last.
  - **Where it can't be told, or nothing fits,** the whole list shows: in JavaScript, in other
    languages, in a statement with a syntax error. One to import isn't offered, as it can't be tried
    without its import. A statement so long that its copies pass 2 million characters has the later
    ones untried (that limit is a guess, not measured).
  - **Each keymap's keys,** from WebStorm's files (`SmartTypeCompletion`): Ctrl+Shift+Space on macOS
    too; Eclipse's Alt+Shift+Space; Emacs' also Ctrl+Alt+/; NetBeans' also Ctrl+Shift+|; Visual
    Studio's Ctrl+Alt+Space, on macOS also Alt+Shift+Space. VS Code's and Sublime Text's have none.
  - Trying each, and what's offered called or last, are Claude's choices, open to change.
- **Not yet:** a snippet's choices offered; IntelliJ's ranking
  (CodeMirror's match score, then the server's order); Type-Matching's items to import, and in
  JavaScript; completion in Python's e2e test, which the host's test covers.

## Quick Documentation (2026-11-03)

After code completion, IntelliJ's Quick Documentation (Ido: "Yes", to "Completions … then hover
and Quick Documentation").

- **What a symbol is, as IntelliJ shows it:** its definition, highlighted as code in the editor's
  colours, a line, then what its comments say. It shows with the pointer resting on the symbol
  (IntelliJ's "Show quick documentation on hover"), below a problem's message there in the same
  tooltip, as IntelliJ's. It also shows for the symbol at the caret on its keys (Ctrl+Q), until
  Escape, an edit, or a caret move. One at a time: Ctrl+Q closes the pointer's, and none shows
  beside it.
- **From the file's language server** (`lsp.hover`, LSP's `textDocument/hover`, Markdown asked
  for). Measured:
  - TypeScript 7 gives the signature as a `typescript` code block, then the JSDoc, with `*@param*`
    and `` `name` ``, and links.
  - basedpyright gives a `python` code block, a rule (`---`), then the docstring, with `&nbsp;`
    and hard line breaks.
  - TypeScript answered in 1–54 ms. basedpyright took 534 ms the first time, then 3 ms.
- **The Markdown is drawn as DOM nodes** from `@lezer/markdown`'s tree. It was already a
  dependency, so marked (rejected) wasn't added. HTML in a comment shows as text, so a file's
  comments can't put markup in the page. Code blocks are highlighted by the editor's languages,
  when the block's name is one of them.
- **Links show in the link colour, with their address on the pointer;** a press on a web one
  (`http:`, `https:`) opens its page in the system's browser, as IntelliJ's (`BrowserUtil.browse`),
  added 2026-11-16. The app's main process opens it (Electron's `shell.openExternal`) and takes
  only those two, Claude's choice, open to change: a file's comments can hold any address. In a
  browser nothing opens: following it in the page would replace the app.
- **Each keymap's keys,** from IntelliJ's files (`QuickJavaDoc`) and VS Code's sheets (Show
  Hover):
  - IntelliJ IDEA: Ctrl+Q. IntelliJ IDEA (macOS): F1 and Ctrl+J. IntelliJ IDEA Classic (macOS):
    Ctrl+J.
  - VS Code: Ctrl+K Ctrl+I; on macOS, Cmd+K Cmd+I.
  - Eclipse: Ctrl+Shift+Space and F2. Eclipse (macOS): F2.
  - Visual Studio: Ctrl+K I, Ctrl+K Ctrl+I and Ctrl+Shift+F1; on macOS, Cmd+K I, Cmd+K Cmd+I and
    Ctrl+Shift+F1.
  - macOS System Shortcuts: Cmd+I and F1. Sublime Text, and Sublime Text (macOS): none (their files
    take it away).
  - Emacs and NetBeans: their files don't name it, so they keep IntelliJ IDEA's Ctrl+Q.
- **A symbol's link shows its documentation in its place** (added 2026-11-16), as IntelliJ's
  (`DocumentationBrowser.handleLinkRequest`, read from its source: a link to an element loads that
  element's documentation as the popup's next page). Measured, TypeScript 7 writes JSDoc's
  `{@link total}` (and `{@link total | text}`, `{@linkcode total}`) as a link to
  `file:///…/a.ts#2,17-2,22`, the name's line and column from 1, and one it can't resolve as its
  text alone. The documentation is that place's hover, from its file's document (unsaved changes
  too) and server; nothing changes where there's none.
- **Back and Forward** (added 2026-12-23) go through the pages once a link was followed, each scrolled
  as it was left, as IntelliJ's popup's history: two buttons at the popup's top right, Quick Definition's
  (`step-button.ts`). Their place and look are Claude's, open to change.
- **The Documentation tool window** (added 2026-12-23; that WebStorm's keys do this is a claim, from
  memory): the keys pressed again while the caret's documentation shows open it, on the right. It shows
  the documentation of the symbol at the caret, following it once it rests for 300 ms, with links, Back
  and Forward as the popup's. Where there's none, what it showed stays. The delay and that are
  Claude's, open to change.
- **Not yet:** keys for Back and Forward; IntelliJ's sections (parameters as a table); keeping the
  tool window on one symbol as the caret moves.
  (Signature help: see "Parameter
  Info".)

## JSON, CSS and HTML: a language server of Cerebro's own (2026-11-04)

The plan's milestone 5: its other languages. Ido: "do them all", on JSON, CSS and HTML with a
server of Cerebro's own. This changes part of "Language servers, first part", which left these out
because they gave little for navigation. With errors, completion and Quick Documentation now in the
editor, they give more. Claude's choices, open to change.

- **One server of Cerebro's own** (`web.ts` in `servers`), on Microsoft's libraries, the ones VS
  Code's own servers for these languages are made of: `vscode-json-languageservice` 5.7.2,
  `vscode-css-languageservice` 6.3.10 and `vscode-html-languageservice` 5.6.2, behind
  `vscode-languageserver` 10.1.2. Each is the newest stable release out for two weeks. JSON's
  `latest` tag names a prerelease (6.0.0-next.3), so it's 5.7.2.
  - **Rejected: vscode-langservers-extracted,** whose last release was in 2024 (4.10.0, per npm).
  - **It's run by the host's Node** from its own entry, `web-main.js`, built beside the package's
    index. The servers that are JavaScript (basedpyright, bash-language-server) run the same way.
- **What it gives, measured with tests against the server itself:**
  - JSON: syntax errors (no comments, or trailing commas, except in `.jsonc`, `tsconfig*.json`
    and `jsconfig.json`, which VS Code also reads as JSON with comments); errors against a
    schema; hover from the schema; completion of its keys.
  - CSS, SCSS and Less: unknown properties, with "Rename to" fixes on Alt+Enter; hover;
    completion; going from a variable's use to its definition, its usages, and highlights.
  - HTML: hover, completion, and highlighting an element's other tag. The library finds no
    errors in HTML.
- **Schemas:** the one a file names (`"$schema"`), or SchemaStore's for its name, from
  schemastore.org's catalog, as the YAML server does. Measured: `package.json`'s `"version": 1`
  got "Incorrect type. Expected "string"", and `tsconfig.json`'s `"strict": "yes"` "Expected
  "boolean"". A schema's reference to another beside it is resolved against its address. Before
  that fix, one failed with "Unable to load schema from '/nodemon.json'" (measured).
- **Answered as the client takes them:** the libraries write completions as snippets (`"name":
"$1"`), and the CSS fixes as versioned edits, whatever the client says it takes. VS Code takes
  both. The server turns the edits into ones per file, as Cerebro's client takes them. It sends the
  snippets as they are (changed 2026-12-24: they were turned into plain text until Cerebro's editor
  took them).
- **HTML's indent** (added 2026-11-16) is CodeMirror's, except that the children of `html`,
  `body`, `thead`, `tbody` and `tfoot` aren't indented, as IntelliJ's HTML code style has it by
  default (`HTML_DO_NOT_INDENT_CHILDREN_OF`, read from its source). Found as Move Statement's tests
  indented `<body>`'s children where IntelliJ's don't. It's the setting's default only: Settings
  has no HTML code style yet.
- **CSS inside HTML** (added 2026-12-24), in `<style>` and in `style` attributes, has all a style
  sheet's has: problems and their fixes, hover, completion, a variable's definition, usages and
  renaming, across the file's styles. As VS Code's HTML server does it, the CSS service gets the file
  with all else blank, so its answers are at the file's places (`html-styles.ts`). A style holding a
  template's marks (`{{`, `{%`, `<%`, `<?`, `${`) or an entity is left alone, rather than give false
  problems.
- **JavaScript inside HTML** (added 2026-12-24), in `<script>` and in event handlers (`onclick`), by
  TypeScript's server: problems, hover, completion, Parameter Info, going to a definition, usages,
  highlights and renaming, a function's calls in handlers included. The host gives that server the
  page under its own name, all but the scripts blank (`html-scripts.ts`; `embeds` in a server's
  spec), so the answers are at the page's places. Measured with TypeScript 7.0.2: it takes a `.html`
  file opened as JavaScript, and finds what it imports.
  - The page's scripts are given as a module, or two pages open shared their names: one's definition
    was found in the other, where a rename would have gone (measured).
  - Not shown: a name unused in a classic script, as another script may use it, and `return` in a
    handler. Left alone: scripts of other types (JSON, templates, Babel's), those with a template's
    marks, and handlers with an entity.
  - Names to import aren't offered, nor fixes outside the scripts: the server would put the import
    at the page's top.
  - What the scripts the page loads (`<script src>`) declare is known too (added 2026-12-24): going to
    it, its usages in the pages that have been open, completion, and problems in how it's used. They're
    imported after the page's own scripts, so no place moves; before, such a name led nowhere
    (measured). Two pages open in a project share the names loaded by either: a page that loads none
    finds the other's (measured). A script from the web isn't fetched.
  - **Not yet:** inlay hints, folding, call and type
    hierarchies and formatting by TypeScript in a page.
- **Links to files** (added 2026-12-24): a page's `src`s and `href`s, and `url()`s and imports in its
  CSS and in style sheets, are changed as a file they go to, of any kind, is renamed or moved, alone
  or with its folder, and as the page or the style sheet itself is moved. Ctrl+click goes to the
  file, and Find Usages of a file lists them. Where they are, the libraries say (`web-links.ts`).
  Claude's choices, open to change:
  - Each stays as it was written: `./`, what's after a `?` or a `#`, and in Sass and Less a name
    without its extension, a partial's without its `_`, a folder's `_index.scss`.
  - One from the root (`/css/main.css`) goes to the nearest folder above the page that has it, as
    which folder the site is served from, the files don't say. A bundler's `public` folder isn't
    looked in.
  - One that goes to no file is a warning, "Cannot resolve file 'main.css'" (added 2026-12-24), said
    again as files come and go. Not one from the root or without an extension, which a server or an
    app's routes may answer, nor into a package in `node_modules`, nor any in Sass and Less, whose
    `url()`s are from the style sheet they make.
  - A path is completed as it's typed (added 2026-12-24), a page's by the element first (a script's
    `.js` files), one from the root from the folder opened.
  - Left alone: links to no file there, those with a template's or Sass's marks (`{`), those of a page
    with a `<base>`, and a bundler's `~module`.
  - On this repository a rename takes 1.3 s to ask the first time, the servers starting, and 50 ms
    after (measured).
  - A page's `srcset`s' images, and what a CSS module's class is composed from (`composes: a from
'./b.css'`), are links too (added 2026-12-24), found by Cerebro's own reading: the libraries don't
    give them. One that starts with `@` isn't told of when it goes to no file: `@/` is a bundler's
    usual name for its source folder.
  - **Not yet:** links to a folder.
- **A `package.json`'s dependencies** (added 2026-12-24): resting on one says the version installed, what
  it is and its site; a Ctrl+click goes to its own `package.json`, the nearest in a `node_modules`, as
  Node finds it. So what an agent added is seen without leaving the file. WebStorm has both, from
  memory, a claim; its latest version and its registry's word aren't asked for, as that sends the
  project's packages' names out (Claude's choice, open to change).
- **Paths in any JSON file** (added 2026-12-24), as `tsconfig.json`'s `extends` or `package.json`'s `main`:
  a Ctrl+click goes to the file, from the file's folder or in a package.
  - They change as the file they go to, or the JSON file itself, is renamed or moved, and Find Usages
    of a file lists them. Claude's choices, open to change: only a string with a folder or an
    extension is a path, as a word (`LICENSE`) may be anything; npm's lockfiles are left to npm.
  - TypeScript's server changes a `tsconfig.json`'s `files` and `include` as well, without the `./`
    they had (measured): where two servers change one place, the one whose files link counts.
  - Not told where there's no such file: which strings are paths a JSON file doesn't say, and one may
    be of what's built later (`dist/index.js`).
- **From a class to its styles** (added 2026-12-24): Go to Declaration, a Ctrl+click and Quick Definition
  on a class or an id in HTML's and JSX's `class`, `className` and `id` go to the rules that name it, or
  list them by their selectors, as WebStorm's (from memory, a claim). JSX's strings within braces count
  too (`className={open ? 'a' : 'b'}`), in `.js` files as well.
  - The shared index has them, from the project's CSS, SCSS, Less and pages' `<style>`s, so all of the
    project's style sheets are looked in, imported or not. Go to Symbol finds them too.
  - Found by a scan of Cerebro's own (`selectors.ts`): **rejected, tree-sitter's CSS grammar,** a new
    dependency that knows neither SCSS nor Less, where a nested `&__title` names a class written
    nowhere whole. A name put together from a variable (`.item-#{$size}`) is left out.
  - The host answers before the language server, and asks it when no rule names the class.
  - **And back:** a rule's usages are where markup names its class or id, by Find Usages, Ctrl+B on it
    and the count over it. That count was the CSS server's, of the style sheet's own mentions. Other
    rules that name it aren't among them (Claude's choice, open to change), so none means that no
    markup names it as it's written: one put together in code isn't seen.
  - **Completion** in those attributes offers the project's classes, or ids in `id`, each with the style
    sheet it's from, before what the language server gives.
  - A name with hyphens is underlined whole in JSX too, and titles Quick Definition so; its words are
    still selected one by one there.
  - **CSS modules** (added 2026-12-24): what code takes from a sheet it imports (`styles.title`,
    `styles['is-open']`, from `import styles from './card.module.css'` or a `require`) goes to that
    sheet's rule, is among the rule's usages and its count, and is completed from that sheet alone. A
    `*.module.css`'s classes aren't offered to markup, nor its rules' usages looked for there, as a
    bundler renames them. Imported by an alias (`@/card.module.css`), which only the bundler's settings
    resolve, a sheet is known by its file's name, so two of one name share theirs.
  - **Not yet:** in `.ts` files; a name a bundler camel-cases (`styles.isOpen` of `.is-open`); renaming.
- **Not yet:**
  - Images in documentation (the CSS hover's "Baseline" icon): their text shows instead.

## Parameter Info (2026-11-04)

After Quick Documentation, IntelliJ's Parameter Info: signature help, in LSP's words (Ido: "do them
all", to a list that ended with it). Claude's choices, open to change.

- **What's called at the caret, as IntelliJ shows it:** a line for each signature, only its
  parameters (`a: number, b?: number`, or `<no parameters>`), the one the caret is at in bold. With
  more than one signature, the others are dimmed (a claim: IntelliJ dims those the arguments rule
  out). It shows above the caret, in the tooltips' look.
- **When:** on its keys (Ctrl+P), and 1 second after a `(` or a `,` is typed (IntelliJ's "Show
  parameter info popup in 1000 ms", a claim from its settings). While it shows, it asks again
  after each edit and caret move, so the bold parameter follows. It goes when the server says the
  caret is no longer in a call, and on Escape. Only the latest answer counts, and only for the text
  and caret it was asked for.
- **From the file's language server** (`lsp.signatures`, LSP's `textDocument/signatureHelp`). The
  host turns each parameter into where it is in the signature's text, whether the server gives
  that or the parameter's text. Measured, for `add(1, ` and Python's `walk(1, `:
  - TypeScript 7 gives the parameters as text (`a: number`), the active one for the whole answer.
    It answered in 56 ms.
  - basedpyright gives them as offsets, and the active one per signature too. It answered in 555 ms
    the first time.
  - Outside a call, both answer nothing.
- **Escape goes to Parameter Info unless a completion list shows.** CodeMirror's `closeCompletion`
  takes the key whenever a completion is being asked, or kept disabled after `add(` (its source,
  and measured: the first Escape didn't reach Parameter Info). Cerebro's binding still closes such
  a completion, so its answer is dropped, but lets the key go on.
- **Each keymap's keys,** from IntelliJ's files (`ParameterInfo`) and VS Code's documentation
  (Trigger Parameter Hints, code.visualstudio.com/docs/editing/intellisense):
  - IntelliJ IDEA and NetBeans: Ctrl+P. IntelliJ IDEA (macOS), IntelliJ IDEA Classic (macOS), macOS
    System Shortcuts and Visual Studio (macOS): Cmd+P.
  - VS Code and Visual Studio: Ctrl+Shift+Space. VS Code (macOS): Cmd+Shift+Space.
  - Eclipse (macOS): Ctrl+Shift+Space. Emacs: Alt+Shift+P.
  - Eclipse, Sublime Text and Sublime Text (macOS): none (their files take it away).
- **Not yet:** a signature's documentation, which IntelliJ doesn't show here either.
  (Parameters' names in the text: decision "Inlay hints".)

## The image viewer (2026-11-04)

Ido, after opening a PNG: "it should've just displayed it as an image, as intellij does (with some
basic controls like zoom and grid)". As IntelliJ's image editor, from its source
(`images/src/org/intellij/images`: `ImageEditorUI`, `ImageComponentUI`, `ImageZoomModel`,
`ZoomOptions`, `plugin.xml`, `ImagesBundle`).

- **Image files open in an image viewer**, a package of its own (`ui-image`), in place of the
  code editor: PNG, JPEG, GIF, BMP, WebP, ICO and AVIF, the formats the page can show. The host
  gives the file's bytes (`fs.readBytes`, in base64, up to the editor's 10 MB). **Claims:** the
  list of formats (IntelliJ's are what Java's ImageIO reads).
- **An SVG opens as its text beside what it draws** (added 2026-12-24), as IntelliJ's, with the viewer
  and its toolbar as the preview: Editor, Editor and Preview, or Preview, from the buttons Markdown's
  tabs have, whose last choice it shares (`previewed-editor.tsx`; Claude's choice, open to change).
  It's drawn again as the text's typed, zoomed as it was; what's shown stays while the text isn't
  XML. One without a size is its `viewBox`'s. As an image, it can't run scripts or load anything. Its
  diff is its text's, and a version at a commit is text alone.
- **The zoom is IntelliJ's:** an image is fitted as it opens and as its area is resized, until the
  zoom is changed by hand. A small one (under 128x128) is enlarged to about that size, a large one
  shrunk to the area less 2px each side, else shown at 1:1. Zoom In doubles above 1:1 and goes up
  by 1.5 below it, up to 32; Zoom Out the reverse, down to one pixel's width or 1.5⁻⁸. Ctrl and
  the wheel zoom about the pointer. Enlarged, pixels are squares; shrunk, they're smoothed.
- **The toolbar is IntelliJ's** (`Images.EditorToolbar`): Transparency Chessboard and Grid, both
  toggles ("Show Grid", "Hide Grid"), then Zoom In, Zoom Out, Actual Size and Fit Zoom to Window.
  At its right is the image's line, in IntelliJ's words: "800x600 PNG (32-bit color) 41.44 kB".
  The format and colour depth are read from the file's header, as ImageIO's format name and
  colour model give them to IntelliJ: PNG, JPEG, GIF and BMP have a depth; WebP, ICO and AVIF
  have none here (a claim). Sizes are in metric units, as IntelliJ's `formatFileSize`.
- **The chessboard and the grid are IntelliJ's defaults:** both off; the chessboard's cells 5px,
  white and light grey, under the image; the grid's lines between the pixels from a zoom of 3,
  JBColor.DARK_GRAY. Turning one on or off makes it the default for images opened next, as
  IntelliJ's toggles do. Here that's kept in the browser's storage, where IntelliJ keeps it in its
  registry.
- **Keys:** IntelliJ's. Zoom In and Zoom Out take Expand All's and Collapse All's keys
  (`use-shortcut-of`): Ctrl+= and Ctrl+-, Cmd on macOS. Eclipse's keymaps have their own Expand
  All keys. Grid is Ctrl+' and Actual Size is Ctrl+/. The keys work while the image has the
  keyboard. The viewer takes the keyboard when it's opened from a list, as a code editor does,
  and the toolbar leaves it there.
- **A pressed toggle in a toolbar** has the stripe buttons' selected colour (a claim, not
  measured).
- **An image changed on disk is read again** (added 2026-12-22) when the open text files are: an
  agent may write it while it's looked at. A zoom changed by hand, the scroll and the keyboard stay;
  an image fitted to its area is fitted again. The host sends its bytes only when the file's time or
  size changed, as an image can be 10 MB and it's asked about every 2 seconds. One half written
  shows "Image not loaded" until the next read; one deleted closes its tabs, as a text file.
- **Not yet:** Show Color Picker and Change Background, the toolbar's two others (IntelliJ shows
  Change Background only with a registry key set); the right-click menu; the Settings page for the
  chessboard's cell size and the grid's zoom.

## The Switcher (2026-11-04)

Ido: "the next feature i want implemented is intellij switcher. (ctrl+tab) for switching between
tabs". As IntelliJ's, from its source (`Switcher.kt`, `SwitcherActions.kt`,
`SwitcherRendering.kt`).

- **A popup in the window's centre** (`openSwitcher` in `ui-popup`), on Ctrl+Tab, Ctrl+Shift+Tab
  starting from the end: the tool windows on the left, by mnemonic (below), digits before letters,
  then by name (changed 2026-11-16: by name alone before; IntelliJ's
  `mnemonicAndMainTextComparator`, read from its source); the open tabs on the right, the
  latest shown first, up to 30; the selected file's folder below. With fewer than two tabs open,
  the recent files fill the list, as many as there are tool windows.
- **Its keys are IntelliJ's:** opened with Ctrl held, letting Ctrl go opens what's selected, so a
  press and a release go back to the tab shown before; Tab moves on (Shift+Tab back), from one
  list's end into the other; Up and Down within a list, Left and Right between them; Enter opens,
  Escape closes; Delete or Backspace closes the selected tab, or hides the selected tool window.
  Opened from a menu, it stays until Enter or Escape.
- **Mnemonics are IntelliJ's:** a tool window's number (Alt+1's 1), else the first capital of its
  name not taken, else the first of 0-9 and A-Z not taken; pressed with Ctrl held, a mnemonic
  opens its window. Keys are matched by where they are (`Digit1`, `KeyA`), whatever the layout.
- **The keymaps:** Ctrl+Tab and Ctrl+Shift+Tab in IntelliJ's, on macOS too, as IntelliJ has them.
  The VS Code keymaps keep Ctrl+Tab for Recent Files, as before.
- **Claims:** a tab open in two groups is listed once, and Delete closes it in both; a file's
  folder shows after its name only when another listed file has its name, from the project's
  folder where IntelliJ shows it whole; a chosen tool window's content takes the focus.
- **No speed search** (corrected 2026-11-16): this said speed search was not yet done, but
  IntelliJ's Switcher has none. Its source installs speed search only in Recent Files (`recent`,
  `SwitcherSpeedSearch.installOn` in `Switcher.kt`), and Cerebro's Recent Files filters as one
  types (decision "Navigation").

## The Git Log (2026-11-04)

The Git tool window's Log tab, as IntelliJ's (Ido: "yes, go ahead"), in three PRs: the commit list
and graph; a commit's details, files and diffs; the branches pane and filters. The third covers the
branches pane, the Branch filter and Refresh; the other filters are left for later (below).

- **The host's `git.log`** lists a page of commits (`skip`, `max`): every local branch, remote
  branch and tag, and HEAD, in date order (`--date-order`, as IntelliJ's default); each with its
  parents, author, time, subject and refs as git decorates them in full. Cerebro's own refs
  (`refs/worktree/cerebro/`) aren't listed. A repository with no commits has an empty log.
- **The graph is laid out as IntelliJ's** (changed 2026-12-18, decision "Phase 1's end"; read from
  its source, `platform/vcs-log/graph`). It was laid out a page at a time in lanes, Claude's design.
  - **The whole graph at once:** the host's `git.graph` gives every commit `git.log` would, with no
    page, as `hash parent…` (its parents in the graph: `joins` when filtered, the first alone for
    First Parent) and the refs at each. Measured on ag-charts (40,586 commits): git gives every
    commit's parents in 0.3 s, 3.7 MB. It's read before the first page when the Log is read anew.
  - **The rows are read by their hashes** (changed 2026-12-23, approved by Ido), from the graph (the
    host's `git.commits`), always. They were read by position (`git.log`'s pages) unless linear
    branches were collapsed: two ways of reading them, and a commit made between the page and the
    graph had no graph. The other views that list commits still use `git.log`. Measured with git
    alone on a made repository of 100,000 commits: a page by position 14–29 ms, by hashes 15–46 ms,
    the graph 258–472 ms (8.8 MB); on this one (2,290 commits) 37–56, 26–32 and 17–36 ms. The first
    load read both before too. Reading again with nothing changed now reads the graph where it read
    a page: more on a very large repository, less on this one.
  - **Layout indexes** (`GraphLayoutBuilder`): the heads (no children, or a ref at them) sorted by
    their best ref (`GitRefManager`'s branch layout order: origin/main or master, remote branches,
    main or master, local branches, tags, HEAD, others; by name within a kind, compared by locale:
    a claim, its names' comparator not read), then walked depth first, first parents first; each
    line a walk leaves takes the next index.
  - **Columns, not lanes:** a row's commit and the edges passing it are sorted by those indexes
    (`GraphElementComparatorByLayoutIndex`), and their order is their column. A line that ends
    frees its column, and those beside it move in.
  - **Long edges** (`PrintElementGeneratorImpl`): an edge of 30 rows or more is cut down to the row
    after its top and the row before its bottom, each with an arrow; with Long Edges on (View
    Options), only one of 1000 or more is, keeping 250 rows at each end, and one of 30 or more has
    arrows beside its ends. A parent not in the graph is an arrow in the row below.
  - **Drawn** as `SimpleGraphCellPainter`: a line to another column runs to the other row's middle
    and is cut at the row's edge, so the halves meet; an arrow is two strokes 0.3 of a row long at
    IntelliJ's angle. The edges passing a row are found from those passing the nearest 64-row
    block's start (IntelliJ's `EdgesInRowGenerator` keeps blocks of 40).
- **Colours are IntelliJ's:** the graph's from DefaultColorGenerator (saturation 0.4, brightness
  0.65), its first eight, the same in both themes; which one a line takes is IntelliJ's
  (`GraphColorGetterByHead`, changed 2026-12-18): on its head's own line, the Java hash of the
  head's best ref's name, else the line's layout index; an edge takes its end's with the greater
  index.
  IntelliJ computes a colour for any id, where the theme has tokens for ids 1 to 8 (UI rule: colours
  are theme tokens), so other ids go round the eight, and 0 (a head with no ref, black in IntelliJ)
  takes the eighth: Claude's choice, open to change; the refs' from VcsLogStandardColors (the branch
  checked out yellow, local green, remote purple, tags grey). Computed from IntelliJ's source, not
  measured on screen. The column's width (17 pixels) and the dot's (3.5 pixels' radius) are
  IntelliJ's 16 and 4 of its 22-pixel row (`PaintParameters`) at our 24, rounded as its painter
  does (changed 2026-12-18; the lane was 14 pixels, a claim). **Claims:** the refs' marks (a
  square before the name), and dates as "Today 10:15", "Yesterday 10:15" or the system's short date
  and time.
- **The author's and date's columns are as wide as what they show** (changed 2026-11-13; they
  were 140 and 130 pixels whatever they showed, so a narrow Log, as each half of a comparison,
  showed no subject: at 225 pixels the subject had none and the row overflowed, measured). As
  IntelliJ's, read from its source: the widest of the first 1000 rows' texts with a `*` after it,
  at most 300 pixels (VcsLogGraphTable, VcsLogStringCellRenderer). The subject has the rest, none
  when they leave none; then they give way in proportion, as Swing's JTable shares out a width
  (doLayout, from OpenJDK's source). The subject is cut at its edge, as a cell. The unmerged
  commits' dialog sizes its columns the same way. **Not as IntelliJ's:** a column gives way in
  proportion to its width, not to what it has over its minimum (15 pixels in Swing), and no column
  keeps such a minimum (Claude's choice, open to change: CSS's flex shares it out that way).
- **Refs that don't fit** (added 2026-11-13; they were drawn past the subject, over the author and
  date, measured in the built app): as IntelliJ's, read from its source. The labels have the room
  the message leaves, and at least half the subject or all of it but 80 pixels
  (GraphCommitCellRenderer.getAvailableWidth), the message cut short to make it. Labels show with
  their names while they fit with room for one mark after them; the rest are that one mark, their
  kinds' colours each over the one before, twice for a kind more than one of them has
  (LabelPainter), with their names on the pointer. When none fits, the mark has the first's name,
  cut short. Fitted again as the subject's width changes. **Claims:** the combined mark's look (3
  pixels between its colours), and its names on the pointer (IntelliJ's tooltip lists the refs).
- **Loading:** 1000 commits a page, the next as the list scrolls within 100 rows of its end. The
  list is read again when the window is shown and when the app gets the focus back, as open files
  are re-read; it's kept as it is when the graph is the same. A page asked for before the list
  was read again is dropped. Claude's choices, open to change.
- **The selected commit's pane** (the second PR), on the Log's right as IntelliJ's, a splitter
  between them: its changed files, a flat list with each file's folder after its name, then its
  details (the subject, the rest of its message, its short hash, author, email and date). A double
  click or Enter opens a file's diff, between the commit and its first parent (the empty tree for
  a root commit), in the diff tab the Commit window and the shelf use; F4 opens the file itself,
  as IntelliJ's Jump to Source. A merge's files are only those it changes against every parent, as
  IntelliJ lists a merge's (`VcsStatusMerger`, read from its source; changed 2026-11-13: it was
  all it changed against its first parent, wrongly said to be IntelliJ's); "No merged conflicts"
  when there are none. Each file's status is its change against the first parent, unless they
  differ: a delete against any is a delete, otherwise a change. Its diff is against the first
  parent; **not yet:** IntelliJ's diff of a merge's file shows its parents too. Show Changes to
  Parents (added 2026-11-13), last in the files' menu and off to start with, as IntelliJ's
  (`Vcs.Log.ShowChangesFromParents`), lists under a merge's own files its changes against each
  parent, under "Changes to" the parent's short hash and subject (cut to 50, as IntelliJ's), a
  parent it changes nothing against left out; "No merged conflicts" first when it has none of its
  own. A file under a parent opens, and its commands work, against that parent; the choice is kept.
  `git.log` gives each commit's message whole, so the details need no
  request of their own. **Claims:** the pane's starting width (400px), the details' share (up to
  half the pane), the date's format, and "No commits selected".
- **Several commits selected show what they changed together** (added 2026-12-24; it showed the
  last one's files alone), so what an agent did over several commits is reviewed as one change: in
  the Log, a comparison of branches, and the Push dialog. As IntelliJ's Log, whose zipping of them
  was read from its source for Create Patch… (see "Create Patch… of several commits").
  - Each following the one before it: from the oldest's parent to the newest, as one commit's files,
    all their actions with it. A file changed and changed back isn't listed (Claude's choice, open to
    change).
  - Others: each file from before the first of them that changed it to after the last, between two
    trees the host makes (`git.zippedRange`), so a diff can hold a change made between them that
    isn't selected, as IntelliJ's. A tab names a side as git writes a tree, `<hash>^{tree}`; its
    diff's titled "Before the commits" and "After the commits". Trees have no history, so Annotate,
    History Up to Here, Open Repository Version and both Compares with Local are off (Claude's
    choice).
  - Under the files, each commit's message, hash, author and date, fifty at most (IntelliJ's number
    from memory, a claim), then how many more.
- **The branches pane** (the third PR), on the Log's left as IntelliJ's, a splitter between: HEAD
  (Current Branch), then Local and Remote (each remote's under its name), grouped by directory (a
  name's parts before a slash), each level in IntelliJ's order (the branch checked out, then
  directories, then branches, by name). From IntelliJ's source (BranchesTreeModel,
  BranchTreeNodeComparator, intellij.vcs.git.backend.xml): the groups, their names and order, and a
  double click or Enter on a branch setting the Branch filter to it (IntelliJ's default single
  click does nothing). The host's `git.branches` lists them (`for-each-ref`, not a remote's HEAD);
  `git.log` takes the branches to list (`--end-of-options` before them, so a name is never an
  option). **Claims:** the order of names (the system's, ignoring case, numbers by value), Local
  and Remote starting expanded, the branch checked out in bold (IntelliJ gives it an icon of its
  own), and the pane's starting width (200px).
- **The toolbar** over the commits: the Branch filter (All, HEAD, or a branch, chosen in a popup
  as the main toolbar's branch popup, the one in use checked), then Refresh (IntelliJ's Refresh
  shortcut: Ctrl+F5, Cmd+R on macOS, measured from its keymaps; while the Log has the keyboard),
  which reads the commits and the branches again. A page asked for under one filter is dropped
  once the filter changes. View Commits' range shows there too, its ends' first 8 characters
  ("Branch: 1a2b3c4d..5e6f7a8b"; IntelliJ's shows a range as it's given, a claim).
- **The text filter** (changed 2026-11-07, the first of the other filters, Ido: "go ahead"), first
  in the toolbar as IntelliJ's, from its source (VcsLogClassicFilterUi, TextFilterModel,
  GitLogProvider, VcsLogFiltererImpl, VcsLogBundle): "Text or hash", applied on Enter or as the
  field loses the focus changed (IntelliJ's registry has it not apply as typed), off when blank or
  cleared; Regex and Match Case in the field, both off to start with, as IntelliJ's; Focus Text
  Filter on Ctrl+L (Cmd+L on macOS), from the field back to the commits. The host searches the
  messages with git's `--grep`, `--fixed-strings` or `--extended-regexp`, and `--regexp-ignore-case`
  without Match Case. Text that's hashes (7 to 64 hex digits each, between spaces, commas or
  semicolons) shows the commits they start, and those whose messages name them, in every branch
  whatever the other filters; if there are none, it's searched for as text.
  - **The graph joins what a filter shows:** git gives a commit's own parents, hidden or not, even
    with `--parents` (measured, git 2.43), so the host joins each commit to its nearest ancestors
    shown (`joins`), for the graph and Go to Parent or Child Commit. Its parents stay its own
    (changed 2026-11-13: they were rewritten, so a filtered commit's files were all the changes
    since the commit shown below it, a commit hidden between included, and the actions that ask
    how many parents a commit has asked the graph). It reads the whole history for each page to do it: 63 ms for this
    repository's 615 commits (measured in the app); a claim that it's quick enough for large ones.
    **Claims:** lines to an ancestor drawn as any other (IntelliJ may draw them otherwise; not
    compared), and the field's width (240px).
  - **Its matches are marked in the subjects** (2026-11-12), as IntelliJ's Log does by default
    (registry `vcs.log.filter.text.highlight.matches`, true; GraphCommitCellRenderer,
    VcsLogTextFilterImpl.matchingRanges): each place the text is, in any case unless Match Case,
    or each match of the expression with Regex; filled with Islands' `search-match-bg`, its text
    black (dark) or `Gray._50` (light), as SimpleColoredComponent draws a match. **Claims:** the
    expression is read as JavaScript's (git's is POSIX's: one JavaScript can't read marks nothing);
    hashes typed are marked only where a subject has them as typed.
  - **Its history** (2026-11-12), as IntelliJ's SearchTextField (VcsLogClassicFilterUi's
    TextFilterField, "Vcs.Log.Text.Filter.History"): what Enter applied, five, the latest first,
    trimmed, the same text in another case moved first; one for every repository. Alt+Down
    (ShowSearchHistory) or a press on the magnifier, once there's a history, shows "Search
    History" below the field, the field's text added first; a choice is put in the field, applied
    with Enter (IntelliJ's text filter doesn't apply as one types:
    `vcs.log.filter.text.on.the.fly`, false). Alt+Up puts the history's texts in the field in
    turn, from the last. Leaving the field applies its text without remembering it, as IntelliJ's.
    **Claims:** the popup has a search field, where IntelliJ's list has none. The magnifier has
    the arrow, as IntelliJ's (changed 2026-11-13: it was the plain one), and the list is Find in
    Files' (decision "Search").
- **The User and Date filters** (changed 2026-11-07), after Branch, as IntelliJ's
  (UserFilterPopupComponent, DateFilterPopupComponent, MultipleValueFilterPopupComponent,
  VcsLogUserResolverBase, VcsUserUtil, UserNameRegex, FilterComponent):
  - **A filter's button** shows its name alone while it's off ("User"), its name and value while
    it's on ("User: me"), with an X in its arrow's place that clears it ("Clear"; Delete or
    Backspace on the button too). The Branch filter changed to match: it showed "Branch: All".
    The values show between bars, cut short with an ellipsis past 20 characters.
  - **User:** Select…, me (when git has a user), then the last ten choices under Recent, per
    repository; typing searches me and every author, by short name (the name, else the email
    before the @), a first and last name capitalized. A name stands for every author whose name, or
    email before the @, is the same in IntelliJ's standard form (a first and last name in lower
    case); me for the user git commits as (`user.name`, `user.email`), as IntelliJ resolves it.
    The host's `git.authors` lists the authors and the user. `git.log` takes the authors exactly
    (`Name <email>`) and gives git `--author` as IntelliJ's GitLogProvider does: one extended
    regular expression, `^…$` around each escaped author, between bars, or each as text when the
    text filter matches as typed; in any case unless Match Case is on; with `log.mailmap=false`, as
    written in the commits (measured: with a mailmap, git finds none by the name written).
  - **Date:** Select… (IntelliJ's Select Period: After and Before, each a day, each on when
    checked), Last 24 hours, Last 7 days; shown "Since 11/1/26", "Until …", or "11/1/26-11/5/26",
    the system's short date. `git.log` takes the times and gives git `--after` and `--before`.
  - **Select…** is IntelliJ's multi-line field of values (MultilinePopupBuilder), below the
    button: names between bars or a line each, Ctrl+Enter (Cmd+Enter on macOS, CommonShortcuts)
    to finish, with its line "Select one or more values separated with | or new lines, use
    Ctrl+Enter to finish"; Escape or a click outside cancels; emptied, the filter goes.
  - **Claims:** the field for users has no completion, where IntelliJ's completes the authors'
    names; a day chosen in Select Period is its start, in local time; no author known by a name
    shows no commits; the popups' search fields.
  - **Each filter's popup** (Branch's, User's, Date's and Paths') says "Press Delete to clear the
    filter" below its list, and Delete there clears the filter and closes the popup, on or off, as
    IntelliJ's VcsLogPopupComponent does with the Delete action's first shortcut (Delete in each
    of its keymaps, ⌦ on macOS as Cerebro shows keys; added 2026-11-12). **Claude's, open to
    change:** Backspace only edits the search; IntelliJ's macOS keymap gives the Delete action
    Backspace too (what its popup does with it wasn't tried).
- **A narrow toolbar** (changed 2026-11-07) keeps to its width as IntelliJ's toolbars do, from
  ActionToolbarImpl and its NOWRAP layout: the filters and actions that don't fit are hidden, from
  the last, with a » at the row's end; pointing at it (or pressing it) shows the whole row in a
  popup over the row, which goes when the pointer leaves it, on a click outside or on Escape, but
  not while a filter's popup is open. Only then does the text field narrow. Why: at 1024 pixels
  wide (CI's macOS and Windows windows, a claim from the failure there; the width measured locally
  to show it) the toolbar ran past the commits column, and Refresh lay over the commit's pane.
  `ToolbarRow` in `ui-toolbar` does it. **Claims:** the »'s look and its name ("Show Hidden
  Items"; IntelliJ paints it, with no name).
- **The Paths filter** (changed 2026-11-07), after Date, as IntelliJ's
  (StructureFilterPopupComponent, VcsStructureChooser, SelectionManager, GitLogProvider): Select… (the same multi-line field, a
  path a line), Select in Tree…, then the last ten choices under Recent. A path is from the
  repository's top, a folder's ending in `/`; one typed in full, in the repository, is made so. The
  button shows the first path, cut to 30 characters as IntelliJ's StringUtil does, and how many
  more ("Paths: docs/ + 1").
  - **Select in Tree…** ("Select Paths to Filter by"): the repository's files and folders, each with
    a checkbox, as IntelliJ's: a folder checked checks what's in it, which can't be unchecked
    alone; a folder with something checked in it shows checked and can't be checked itself; Space
    checks the selected row; a hundred at most ("You have added 100 elements. No more is
    allowed."); OK needs one. Ignored files are left out.
  - **`git.log`** takes the paths and gives git `--full-history --simplify-merges -- <paths>`, as
    IntelliJ's GitLogProvider does; each as named (`:(literal)`), not as a pattern. Measured (git
    2.43): a merge that brings a path no change of its own is left out; one that joins changes to
    two paths from either side is kept.
  - **Claims:** paths show with `/` on Windows too (IntelliJ shows the system's separator); the
    tree shows unversioned files, which IntelliJ leaves out; `:(literal)` (IntelliJ's own pathspecs
    weren't checked); no roots section, as Cerebro opens one repository per environment.
  - **The button's tooltip** (added 2026-11-12), while the filter is on, lists the paths as
    IntelliJ's getToolTip does: "Paths:", then the first ten in order, a line each, then "..." if
    there are more.
  - **The filters' tooltips** (2026-11-12), as IntelliJ's FilterPopupComponent: none while a
    filter is off; while on, Branch's is the branch (a range in full), User's its values between
    commas ("me" as shown), Paths' as above, and Date has none. The X's is "Clear" with the
    Delete action's first shortcut, as IntelliJ's FilterComponent shows it. **Claim:** a range in
    full is its hashes (IntelliJ's ranges are by name).
- **Go To Hash/Branch/Tag** (2026-11-11), after Refresh, as IntelliJ's (GoToHashOrRefAction,
  GoToHashOrRefPopup): Find's shortcut (Ctrl+F, Cmd+F on macOS) while the Log has the keyboard; a
  hash's start, or a branch's or tag's name, typed ("Enter hash or branch/tag name:"), the branches
  and tags that hold the text suggested. The commit is selected, the filters cleared if they hide
  it, as a commit shown from an annotation; "x not found" if git names none (`git.resolveRevision`,
  `rev-parse --verify x^{commit}`) or the Log doesn't have it. **Claude's, open to change:** a
  dialog, where IntelliJ's is a popup; the filters cleared at once, where IntelliJ's asks ("View
  and reset filters").
- **Graph Options** (added 2026-11-13), a button after the filters, as IntelliJ's
  (`VcsLogGraphOptionsChooserGroup`, after the Paths filter in `VcsLogClassicFilterUi`): a menu
  with IntelliJ's headings and words. Sort: By Commit Date (the default, `PermanentGraph.Options`'
  `Default`, git's `--date-order`) or Topologically (git's `--topo-order`). Options: First Parent
  (git's `--first-parent`, each commit joined to its first parent alone) and No Merges
  (`--no-merges`). The sort and First Parent are one choice, as IntelliJ's: First Parent turned off
  is By Commit Date again. That choice is kept (`cerebro.log.graph`); No Merges is a filter, as
  IntelliJ's parent filter, cleared with the others (a commit it hides, shown, and Show History).
  Measured (git 2.43): `--first-parent` still gives a merge's other parents, so the host joins the
  graph to the first alone, and down first parents under a filter. **Claims:** Topologically is
  git's order, not IntelliJ's own (its "Bek" sort, incoming commits directly below the merge,
  which git's matches for one merge, measured); the icon (not IntelliJ's drawing). Its icon is
  badged while anything but By Commit Date is chosen, or No Merges is on, as IntelliJ's
  (`withIconBadge`, `IconBadge.SUCCESS`): a dot where IntelliJ's `BadgeDotProvider` puts it, cut
  into the icon. Its colour (`--cerebro-icon-badge-success`) is IntelliJ's from its source
  (`IconBadge.successBackground`, no theme overriding it), not measured. **Not yet:** Linearize
  Merges (off in IntelliJ unless its registry turns it on).
- **Collapse and Expand Linear Branches** (added 2026-12-21), Graph Options' Branch Actions after
  Options (`Vcs.Log.BranchActionsGroup`, `Vcs.Log.CollapseAll` and `ExpandAll`), read from
  IntelliJ's source (the graph's `collapsing` package):
  - Offered where IntelliJ's graph collapses (`PermanentGraphImpl` gives it a `CollapsedController`
    then): sorted by date or topologically, with no filter but the Branch filter, and commits in the
    Log. Off under First Parent, No Merges and the other filters.
  - Collapse is `COLLAPSE_ALL`: from each commit shown, top down, the run of short fragments below
    it (`LinearFragmentGenerator`: where every path down meets, under 10 commits, no branch's head
    or end in between; HEAD's and branches' heads are kept, tags' aren't, as `VcsRefType.isBranch`)
    is hidden behind a dotted edge. The layout stays the whole graph's, as IntelliJ's.
  - Dotted as IntelliJ's painter draws it (`getDashLength`): spaces of half a row less 2, dashes
    filling the edge's length, half a dash in; an edge with an arrow solid.
  - Collapsed, the rows are the commits shown, read by their hashes, as they always are (above); a
    page by position would read every commit hidden. Measured on ag-charts (40,586 commits): 22,355
    shown, collapsed in 218 ms.
  - **Claims and Claude's choices, open to change:** expanded when the filters or Graph Options
    change, as IntelliJ makes its visible graph anew; a hidden commit shown in the Log expands them
    all (IntelliJ expands its own fragment); fragments' candidates tried in the rows' order (IntelliJ
    walks a hash set).
  - **A click on an arrow** (added 2026-12-23) goes to the commit at the edge's other end, as
    WebStorm's documentation has it: down to the parent, up to the child, its page loaded if it
    isn't. A parent the graph hasn't is led to by none.
  - **A click on a line** (added 2026-12-23) folds the run of commits it's in behind a dotted edge,
    as IntelliJ's: the short fragment the line is in, joined down and up until a branch's head. A
    click on a dotted line opens that one alone, also after Collapse Linear Branches. Where the graph
    collapses (above), and only on lines in such a run: those have the hand pointer, and the
    whole run is thicker under it. The list stays as far down as it was loaded, a page at most read for what's opened.
    Laying out 40,000 commits with one or all of them folded takes about 60 ms (measured).
    - From memory of IntelliJ's, not read: how the fragment around a line is found, claims.
    - Claude's choices, open to change: the commit above the run is selected, so the place isn't
      lost; a commit's dot selects its row and folds nothing; a fold goes when a branch starts
      inside it since; a new graph with other filters is unfolded, as above.
- **View Options** (added 2026-12-18), IntelliJ's presentation settings
  (`Vcs.Log.PresentationSettings`), from a button after Cherry-Pick (Group By's icon, as IntelliJ's): its Show heading with Long
  Edges (`Vcs.Log.ShowLongEdges`), off to start with, kept, and off while the Log is empty, as
  IntelliJ's. The rest (added 2026-12-23), by WebStorm's documentation of them:
  - Tag Names (off, a tag's mark alone, its name in the tooltip), Commit Timestamp (when it was
    committed, instead of authored), References on the Left; Columns: Author, Date, Hash.
  - Highlight: my commits in bold (the subject and the author; not while every author is me),
    merges greyed, the current branch's commits on a background (not while the Branch filter has it
    alone).
  - **Claude's choices, open to change:** they apply to every list of commits alike (the Log, a
    file's history, a comparison) and are kept in one place; the documentation doesn't say how they
    are to start with: tag names shown, as Cerebro's were, and the three highlights on. The current
    branch's colour is a claim.
  - Compact References View (added 2026-12-23), on to start with: the refs that don't fit show as one
    mark, as they did. Off, each has its name in the row and the message is cut short for them.
  - Not Cherry-Picked Commits (added 2026-12-23), off to start with: with other branches in the Branch
    filter, their commits that the current branch has already, or that have the same changes as one
    it has, are greyed, so what's left of an agent's branch to take stands out. WebStorm's
    documentation says it both ways round ("Log tab" greys those not picked; "Apply changes from one
    branch to another", those applied): the second, as it's what the option is for. By git's
    `--cherry-pick`, so a branch merged by a squash of several commits isn't seen as applied. Read
    again with the Log.
  - **Not yet:** Show Root Names (Cerebro's Log has one repository); GitHub's checks' column.
- **Not yet:** a commit's right-click menu's other items; IntelliJ's Log is a tab beside Console in the Git window, here it's all the window
  holds. (Corrected 2026-11-16: the branches pane's toolbar has all of IntelliJ's actions, its
  `Git.Log.Branches.Toolbar.Actions` being an empty group for plugins, and its search.)
- **Checkout Revision** (added 2026-11-14), in a commit's menu before Compare with Local, as
  IntelliJ's (`GitCheckoutActionGroup`, `Git.Log.ContextMenu.CheckoutBrowse`, GitBundle's
  "Checkout Revision '…'" with the short hash, read from its source): the commit checked out,
  detached, as Checkout Tag or Revision does with what's typed, the files saved first, then the Log
  read again. Where the commit has local branches besides the one checked out, it's a Checkout
  submenu (added 2026-12-23, approved by Ido), as IntelliJ's: the branches by their names, then
  "Revision '…'". A branch checked out in another worktree isn't listed, as git won't check it out
  here (Claude's choice, open to change): its own submenu has Open Worktree. The branches are in
  git's order; IntelliJ sorts them as the Log's labels. For this, a menu's command item can act on a
  context of its own, as submenus could.
- **Open on GitHub** (added 2026-11-16), last in a commit's menu, in a group of its own, as
  IntelliJ's GitHub plugin, which WebStorm bundles (`GHOpenInBrowserActionGroup` in
  `Git.Hosting.Open.In.Browser.Group`, `HostedGitRepositoryReferenceActionGroup`, `GitRemoteUrlUtil`
  and `GithubUrlUtil`, read from its source): the commit's page,
  `https://github.com/<owner>/<repository>/commit/<hash>`, in the system's browser. Its text there is
  GithubBundle's "View in browser"; Find Action's, "Open on GitHub". It shows only where a remote's
  URL is on github.com, read as IntelliJ reads one (an scp-like `git@host:o/r` as `https://host/o/r`,
  `.git` and trailing slashes taken off, the owner and repository its last two parts). With
  several such repositories, it's a submenu of their addresses, as IntelliJ's (changed 2026-12-23:
  a list asked which, as menus had no items made as they open), here and for a file's page and link
  below; from Find Action a list still asks. The URLs come
  with the repository's state, read every 2 seconds (`git remote -v` in place of `git remote`: the
  same one process, `insteadOf` applied, measured with git 2.43 to list a remote without a URL by
  its name alone). It gives each remote's first fetch URL and its push URLs; IntelliJ's takes every
  fetch URL too, so a remote's second fetch URL is missed. **Not yet:** GitHub Enterprise and other
  servers, which IntelliJ adds from its GitHub accounts and by asking the server (Cerebro has no
  GitHub accounts), and its `github.aliases` setting; the GitHub icon; Open on GitHub
  in the editor tab's menu (Cerebro's has no Open In). A file's
  history has it already, last in its rows' menu (IntelliJ's `VcsHistoryActionsGroup` gives the
  commit's page there too; changed 2026-12-21: a file's history has a tab of its own); the editor's Open In's other items (IntelliJ's Reveal In, Open in Associated
  Application).
  - **A repository version's page** (added 2026-12-24): the file at that commit, without asking for
    its last one, with the lines selected in its tab. For this every editor knows the file it shows
    (`shownIn`), not only one that can be edited (`fileIn`).
  - **A file's page** (added 2026-11-16), as IntelliJ's (`HostedGitRepositoryReferenceUtil`,
    `GHPathUtil`, read from its source), last in Open In (`RevealGroup`), as "View in Browser": the
    Project view's, and the editor's, a new submenu before its Local History and Git (IntelliJ's
    `SplitRevealGroup`, before `VersionControlsGroup`). For the Project view's selected file or
    folder, else the active editor's file: `…/blob/<hash>/<path>`, each part of the path encoded,
    at the last commit that changed it (`git log -n1 HEAD -- <path>`, as IntelliJ's
    `getCurrentRevision`). From the editor, with the keyboard in it, the lines selected follow
    (`#L3`, or `#L2-L5`), a selection ending at a line's start leaving that line out. Not for a file
    git hasn't committed (untracked or added, as IntelliJ leaves out an unknown or added one), nor
    the worktree's root. Where the commit can't be read, IntelliJ's error says so ("Cannot open in
    browser"). An ignored file isn't left out yet: the Commit window's lists don't know it.
  - **Copy Link to GitHub Repository** (added 2026-11-16), IntelliJ's `GHCopyLinkActionGroup`:
    the same page, copied. Last in Copy Path/Reference (`CopyFileReference`, after Path from
    Content Root), as "GitHub Repository URL", in the editor tab's menu and the Project view's; for
    the tab its menu's opened on, with the lines selected where it's the active editor's. Not yet
    in the editor's Copy/Paste Special (in Cerebro's menu since 2026-12-25, without them).
- **Create Patch…** (added 2026-11-13), as IntelliJ's (`CreatePatchFromChangesAction`,
  `CreatePatchCommitExecutor`, `CreatePatchConfigurationPanel`, `PatchWriter`, their words in
  `VcsBundle` and `IdeBundle`, read from its source): in a commit's menu after Copy Revision
  Number, for all it changed against its first parent (IntelliJ's changes of a commit), and in its
  files' menu after Cherry-Pick Selected Changes, for the file (a rename's both paths).
  - The dialog "Patch File Settings": To file, its name the commit's message as IntelliJ makes it
    (`PathUtil.suggestFileName`: what a file name can't hold, dots and spaces as `_`; "unnamed";
    90 characters), the first of `name.patch`, `name1.patch`… not there, in the folder written to
    last (the repository's to start with); or To clipboard, the choice kept. Base path, the
    repository's to start with; Reverse patch. IntelliJ's checks as they're typed in: "Name
    cannot be empty", "File path should not be too long.", a file there already as a warning that
    leaves OK on; "Base path cannot be empty!", "Base dir doesn't exist", "Base path doesn't
    contain all selected changes (use …)", the folder holding them all.
  - A file there already is asked over ("Save Patch File", Overwrite). Once written, "Successfully
    created patch …" offers to show it in the file manager (Select In's target's name), with
    "Don't ask again", which keeps the answer and acts on it unasked; to the clipboard, the
    notification "Patch copied to clipboard"; a failure, "Error creating patch: …".
  - The patch (`git.createPatch` in the host): git's diff (`--binary`, renames found), which
    IntelliJ's writer follows ("diff --git", "a/" and "b/", git's binary patches), under
    IntelliJ's header for the message, "Subject: [PATCH] …" then "---". Its paths are relative to
    the base path: a folder in the repository is git's `--relative`, one above it prefixes the
    folders between. Reversed, it's the diff from the commit to its parent, as `-R` would swap
    "a/" and "b/" too (measured, git 2.43). Tested applying with `git apply`.
  - **Claude's, open to change:** git's diff rather than IntelliJ's own text: IntelliJ also writes
    an "Index:" line, its "IDEA additional info" (the file's encoding), a line of `=`, and the
    revisions after the paths, and makes its own hunks. The warning's colour (the muted text's).
  - **In the Commit window** (added 2026-11-13), as IntelliJ's (`ChangesViewPopupMenu`'s
    `ChangesView.CreatePatch` and `ChangesView.CreatePatchToClipboard`): Create Patch… and Copy as
    Patch to Clipboard, before Shelve Changes, for the selection's changes, else those going into
    the commit, untracked files as new ones (`git add -N` in a copy of the index, so the
    repository's own isn't touched, measured with git 2.43; the copy keeps the index's times, fixed
    2026-11-14: one made a second later hid a same-size change written in the checkout's second,
    as git trusts an entry's size and time unless the index is no older than the file, measured);
    the documents saved first. Their
    message, the file's name and the patch's header, is the commit message being written, as
    IntelliJ's takes the change list's comment (`extractCommitMessage`). Copy as Patch to
    Clipboard asks nothing: paths from the repository's top (IntelliJ's
    `calculateBaseDirForWritingPatch`, the VCS root), not reversed, the message's header still
    written (`writeAsPatchToClipboard`); "Patch copied to clipboard", or IntelliJ's "Patch Creation
    Failed" with why.
  - **Claude's, open to change:** IntelliJ's Create Patch from the Commit window first shows a
    commit-like dialog of the changes to choose from; here it takes the selection as it is, as
    Shelve Changes does, and goes straight to Patch File Settings.
  - **In the Shelf** (added 2026-11-13), as IntelliJ's (`ShelvedChangesPopupMenu`, after Show
    Diff): both, for the selected file's changes, or all its shelved list's; under the list's
    message, as IntelliJ's (`extractCommitMessage`, the shelved list's description).
  - **Not yet:** the fields' browse buttons (a save dialog the app hasn't); Encoding (UTF-8 here).
- **A commit's files are grouped by directory** (added 2026-11-13), as IntelliJ's changes trees
  are to start with (ChangesTree's DEFAULT_GROUPING_KEYS, read from its source): folders first,
  open, a folder holding only one folder as one row, as the Commit window's (the same code,
  `directory-tree.ts`). A Group By button over them, as IntelliJ's changes browser in the Log has
  its Group By (`Vcs.Log.ChangesBrowser.PresentationSettings`), opens a menu with "Directory".
  The setting is kept apart from the Commit window's, as IntelliJ keeps it, and is the same
  wherever a commit's files show: the Log, Compare with Current, Push, a deleted branch's commits,
  Show Diff with Working Tree. Its key is the Commit window's, as IntelliJ's one action
  (ChangesView.GroupBy.Directory: Ctrl+Alt+P, Ctrl+P on macOS, from its keymap files), while a
  commit's files have the keyboard (added 2026-11-13). **Claude's, open to change:** the button's
  icon's drawing.
- **Show Diff over a commit's files** (added 2026-11-13), first in their toolbar, as IntelliJ's
  changes browser has it (`ChangesBrowserBase.createToolbarActions`, read from its source), and
  Ctrl+D (Cmd+D) while the list has the keyboard: the selected file's diff, as a double click opens
  it. Off for a folder, and in the Push dialog, whose diffs would open behind it.
- **Expand All and Collapse All over a commit's files** (added 2026-11-13), at the end of their
  toolbar, as IntelliJ's horizontal changes-browser toolbars have them (`TreeActionsToolbarPanel`,
  read from its source). Collapse All moves a selection inside a folder to its top row, as the
  branches pane's does.
- **History Up to Here over a commit's files** (added 2026-11-13), next to Show Diff as in
  IntelliJ's toolbar (`Vcs.RepositoryChangesBrowserToolbar`'s `Vcs.ShowHistoryForRevision`, read
  from its source): the selected file's commits up to that commit, in the Log as Git → Current
  File → Show History shows them: in a tab of their own, up to the commit, its short hash in the
  tab's title (changed 2026-12-21; they were in the Log before, the commit in its Branch filter). Off against
  the working tree, which has no commit, and in the Push dialog, where the Log would show behind
  it. **Claude's, open to change:** the icon's drawing.
- **Revert Selected Changes over a commit's files** (added 2026-11-13), between Show Diff and History
  Up to Here as in IntelliJ's toolbar (`Vcs.RevertSelectedChanges`, `RevertCommittedStuffAbstractAction`,
  read from its source): what the commit changed in the selected file is undone in it, uncommitted,
  by the patch of that change applied reversed (`git apply -R`), as IntelliJ applies it; a rename's
  both paths, so it's undone as one. Documents are saved first, and it's recorded in Local History
  as "Rollback" (IntelliJ's activity). If the patch doesn't apply, it's merged into the
  file (changed 2026-12-24, as IntelliJ's applier goes on to offer; nothing was changed before): git's
  merge, as a shelved list's (decision "The shelf and the stash"), and the Conflicts dialog for what
  conflicts. What fails besides is said in a "Revert Changes" dialog, "Failed to revert changes: "
  and git's words (IntelliJ's, from `VcsBundle`). Recent Changes' Undo This Change Only does the
  same. Changes go in the active changelist, so
  there's no Select Target Changelist dialog, as IntelliJ's without them. Off where History Up to
  Here is. A hunk is matched with one line around it if all of them don't, so it applies where its
  lines moved to: with two, a hunk at a file's first line stays anchored there (measured, git 2.43).
  - **Several files or a folder** (added 2026-12-04): Revert Selected Changes and Cherry-Pick
    Selected Changes take every file the selected rows stand for, a folder's or a merge parent's
    with it, each once, as IntelliJ's changes browser's selected changes (a claim: its Commit
    window's tree gives all under each selected row, `VcsTreeModelData.selected`, read; the Log's
    browser's isn't read). Those against each of a merge's parents (Show Changes to
    Parents) go as one patch a parent.
- **A commit's file's right-click menu** (added 2026-11-13), IntelliJ's `Vcs.Log.ChangesBrowser.Popup`
  in its order, with what Cerebro has of it: Show Diff; Compare with Local and Compare Before with
  Local (the commit's version of the file, or the one before it, against the working tree;
  `Vcs.ShowDiffWithLocal`), Edit Source; Revert Selected Changes and History Up to Here. Each is off
  for a version that isn't there: Compare with Local and Edit Source for a file the commit deleted,
  Compare Before with Local for one it added. For a rename (changed 2026-11-13: it was off),
  Compare Before with Local shows the version before at its old path against the file as it's named
  now, as IntelliJ's (`ShowDiffWithLocalAction.getChangeWithLocal`, read from its source, which
  takes the local file at the other path when there's none at the old one): the host finds the
  rename between that version and the working tree. **Not yet:** IntelliJ compares with the old
  path's local file when one is there again; and it doesn't turn either off where the local file
  is there (nothing against it, for a file added or deleted). Edit Source is a command now, on F4 (and Cmd+Down on macOS) as the Commit window's Jump to
  Source, where F4 was a key the list caught itself. Wherever a commit's files show and can open
  something; not in the Push dialog, whose items would all be off.
- **Cherry-Pick Selected Changes in that menu** (added 2026-11-13), after Revert Selected Changes,
  as IntelliJ's (`Vcs.ApplySelectedChanges`, the same action not reversed, read from its source):
  what the commit changed in the file applied to it as it is, uncommitted, the patch with one line
  around a hunk as Revert's (measured the same, git 2.43). Recorded in Local History as "Apply
  patch"; if it doesn't apply, "Apply Changes" and "Failed to apply changes: " with git's words
  (`VcsBundle`). Off where Revert Selected Changes is.
- **Open Repository Version in a commit's file's menu** (added 2026-11-13), after Edit Source, as
  IntelliJ's (`Vcs.OpenRepositoryVersion`, read from its source): the file as the commit left it,
  in a read-only editor tab named as IntelliJ's (`AbstractVcsVirtualFile.getPresentableName`): the
  file's name and the revision, "a.ts (hash)". Off for a file the commit deleted. The host reads it
  (`git.fileAt`: `git show hash:path`). With several chosen (changed 2026-12-04), a tab for each,
  a folder's files too, leaving out those deleted, and on while one is left, as IntelliJ's
  (`OpenRepositoryVersionAction.hasValidChanges`, read from its source). An image opens in the
  image viewer (added 2026-12-22), as IntelliJ's opens its own, so an image an agent committed is
  seen as it was then; another binary file says it's binary.
- **Compare with Local in a commit's menu** (added 2026-11-13), after Copy Revision Number and
  Cherry-Pick, as IntelliJ's (`Vcs.ShowDiffWithLocal` in `Vcs.Log.ContextMenu`;
  `ShowDiffAfterWithLocalFromLogActionProvider`, `GitLogDiffHandler.showDiffForPaths`,
  `CompareWithLocalDialog`, read from their source): what differs between the commit and the
  working tree, documents saved first, in the Changes tool window that Show Diff with Working Tree
  uses, as IntelliJ's shows it as a tab there (`CompareWithLocalDialog.showAsTab`). Over the files,
  IntelliJ's title, "Changes Between abc12345 and local version"; its toolbar's and file menu's Get
  makes the file as the commit has it, unstaged, from where it was if renamed since, or deletes it
  where the commit hasn't it (`CompareWithLocalDialog.GetVersionActionProvider`), asking first over
  a local change as the Log's Get from Revision does; the list is read again after. The window
  takes what it shows from the caller (its words over the files, its Get), so a branch's comparison
  keeps its own. Under a Paths filter with Show Only Affected Changes on, only those paths, the
  title naming them ("… in src/a.ts, lib", cut to 100 characters with "..."), as IntelliJ's
  (`VcsLogUtil.getAffectedPaths`, `GitLogDiffHandler.getTitleForPaths`; added 2026-11-16).
  Refresh, first in its toolbar (added 2026-11-16), as IntelliJ's (`MyRefreshAction`): documents
  saved, the list read again; on IntelliJ's Refresh key (Ctrl+F5, Cmd+R on macOS), the Log's too,
  while the window has the keyboard. A branch's comparison has none: IntelliJ's reads once
  (`GitShowDiffWithBranchPanel`).
- **Compare Versions** (added 2026-12-04), before Compare with Local in a commit's menu, as
  IntelliJ's (`Vcs.Log.CompareRevisions`, `CompareRevisionsFromLogAction`, read from its source):
  shown only with two commits selected; what differs from the lower one to the upper one, in the
  same window, under "Changes Between abc12345 and def67890" (GitBundle's), the affected paths
  named after it as Compare with Local's are. Neither side is the working tree, so it has no Get
  and no Refresh, and the documents aren't saved first (`CompareWithLocalDialog` with
  `LocalContent.NONE`).
- **Get from Revision in a commit's file's menu** (added 2026-11-13), after Cherry-Pick Selected
  Changes, as IntelliJ's (`Vcs.GetVersion`, named in the Log by
  `GetVersionFromRepositoryActionProvider`; `GetVersionAction`, read from their source): the file in
  the working tree made as the commit left it, unstaged, or deleted where the commit deleted it;
  the Local History records it as "Get from VCS", IntelliJ's activity. Where the file has a change
  here (untracked, or an edit not saved yet, too), it asks first, in IntelliJ's words
  (`ReplaceFileConfirmationDialog`): "Get Revision", "File a.ts has been locally modified.",
  Overwrite Modified File or Cancel. An edit not saved yet is a change as IntelliJ's file status
  has it (`FileStatusManagerImpl`: a modified document's file is MODIFIED), read from its source;
  unsaved edits are saved once it's answered, as before any Git action (changed 2026-11-13: they
  were saved before it asked, so cancelling had saved them). Where it can't be got, "Get Revision Content"
  says "Cannot load revision: " and git's words. The host asks git whether the commit has the file
  (`git ls-tree`) before deleting it, so a commit git can't read fails and the file stays.
  **Claims:** the file is named from the repository's top, where IntelliJ shows its whole path cut
  to 40 letters; IntelliJ says "Cannot save content" when writing fails, Cerebro "Cannot load
  revision" for both.
- **Show Only Affected Changes over a commit's files** (added 2026-11-13), before Group By, as
  IntelliJ's (`Vcs.Log.ShowOnlyAffectedChanges`, read from its source): there only while the Paths
  filter is on (and off in Find Action otherwise), pressed while on, off to start with, and kept.
  On, a commit's files are only those the filter's paths touch: a file named, or one in a folder
  named, before or after a rename (`FileHistoryUtil.affectsFile` and `affectsDirectory`). Where the
  commit changed none of them, IntelliJ's words show, "No changes that affect selected paths.",
  with its link "Show changes for all paths", which turns it off. Its icon is the folder's,
  IntelliJ's (`AllIcons.Nodes.Folder`).
- **A commit's right-click menu** (added 2026-11-11), IntelliJ's Vcs.Log.ContextMenu in its order,
  with what Cerebro has of it: Copy Revision Number (the full hash, as IntelliJ's), Cherry-Pick
  (decision "Cherry-Pick"), then Reset Current Branch to Here… (decision "Git → Reset HEAD…"),
  Revert Commit (decision "Cherry-Pick"), New Branch… (below) and New Tag… (decision "Git → New
  Tag…"), then, after Git's, Go to Child Commit and Go to Parent Commit (below). The commit is
  selected first, as a tree row is. No keys: IntelliJ's keymaps give these none (searched), New
  Branch… and the last two aside.
- **A commit's branches' and tags' actions** (added 2026-12-23, at Ido's word), in the commit menu
  before New Branch…, as IntelliJ's (`GitLogBranchOperationsActionGroup`): a submenu for each branch
  and tag at the commit but the branch checked out, "Branch 'feature'" and "Tag 'v1'", with the
  branches popup's actions for it. Past two branches they're in one Branches submenu, and past one
  tag in one Tags submenu, each by its name there. With no branch at the commit, "Rebase 'main' onto
  'abc12345'" instead. None with several commits selected. The names in the Branches and Tags
  submenus and Rebase's text are Claude's, open to change (IntelliJ's weren't read). For this,
  menus' items can be made from what the menu acts on, and a submenu can act on something of its own
  (`MenuRegistry`'s contributions, `commands`; `ui-menu`). The branches are read while a commit's
  selected in the Log, and again as its refs change, for what the actions go by (the branch checked
  out, what each tracks, the remotes).
- **New Branch… from a commit** (added 2026-11-11), in the commit menu before New Tag…, as
  IntelliJ's `GitCreateNewBranchFromCommitAction`: the Create New Branch dialog, titled "Create
  Branch from" and the commit's first 8 characters, its name the one branch at the commit if there's
  one (a remote one's without its remote), as IntelliJ suggests it; the Log read again after. The
  branches are read again as the dialog opens, for Git → New Branch… too, and the name is checked
  against them once they're in: measured, a branch made since the popup last read them wasn't
  caught. Not before it opens: measured in CI's e2e, what was typed straight after choosing New
  Branch… went nowhere while they were read. Its key (added 2026-11-16) is New Branch's (Ctrl+Alt+N,
  Cmd+Option+N on macOS) while the commits have the keyboard, the selected commit's, as IntelliJ's
  (`use-shortcut-of="Git.CreateNewBranch"`): IntelliJ's keymaps bind it before Git → New Branch…,
  which takes the key elsewhere, as a chord runs the first enabled command bound.
- **Go to Parent Commit and Go to Child Commit** (added 2026-11-11), IntelliJ's
  `GoToParentOrChildAction`, with its keys, Right and Left (`$default`, so every keymap), while
  the commits have the keyboard. The selection moves to the commit's parent or child, loading pages
  until a parent is there, and the commits keep the keyboard. Of several (a merge's parents, a
  commit's children) IntelliJ's numbered popup, "Select Parent to Navigate" or "Select Child to
  Navigate", at the selected row, each commit as IntelliJ names it (`8f3a2c1d "subject" by author
on date at time`, the subject cut to 40 characters with "..."). Off with none to go to. The popup
  is a menu, as Select In's, where IntelliJ's is an action list that also filters as one types:
  Claude's choice, open to change. Under a filter, a parent it hides gives way to the row the
  graph joins, as IntelliJ's.
- **An author's name ends in an asterisk where someone else committed** (added 2026-12-23), as
  IntelliJ's (`getAuthorPresentation`): `Ada*`, in the Author column. The Log reads each commit's
  committer, and it's someone else where the name or the email differs (a claim: that IntelliJ
  compares both). The name's tooltip says who committed, after the email (Claude's words, open to
  change).
- **Read again, the Log keeps its list when its graph is the same** (above): the same commits and
  the same refs, so a tag or branch made at any commit shows. It compared the first page's commits
  alone, their refs too since 2026-11-11 (measured before: a tag made from the Log didn't show after
  its refresh, nor after Refresh); since 2026-12-23 it's the whole graph, so one made past the first
  page shows too.
- **The branches pane's toolbar** (added 2026-11-12), down the pane's left side as IntelliJ's
  (`Git.Log.Branches`, a vertical toolbar), with what Cerebro has of its actions, in IntelliJ's
  order (BranchesDashboardActions): New Branch, Delete Branch, Fetch, Navigate Log to Selected
  Branch Head, then Expand All and Collapse All. As IntelliJ's:
  - New Branch with HEAD selected starts at HEAD, the current branch's name suggested (none when
    detached); with a branch, at its commit (`name^0`, so the new branch tracks nothing), titled
    "Create Branch from" its name, its name suggested, a remote one's without its remote. Off for
    a directory or nothing selected.
  - Delete Branch, as the branch's Delete in the branches popup; off for the current branch and a
    protected remote one (IntelliJ's defaults, as Push's). Its icon is the new UI's for
    Actions.GC, a bin (`general/delete.svg`, from IntelliJ's icon mappings).
  - Fetch is Git → Fetch.
  - Navigate Log to Selected Branch Head selects the commit HEAD or the branch is at, "x not
    found" if the Log hasn't it, as Go To Hash/Branch/Tag.
  - The Log is read again after New Branch and Delete Branch.
  - Delete Branch's keys (added 2026-11-12), while the pane has the keyboard: SafeDelete's, as
    IntelliJ's (`DeleteBranchAction` takes them), Alt+Delete, Cmd+Delete on macOS (its `$default`
    and macOS keymaps). New Branch and Delete Branch act on the pane's selection from the keys too.
  - Hide Git Branches (added 2026-11-12), first, a separator after it, as IntelliJ's
    (`Git.Log.Hide.Branches`, BranchesInGitLogUiFactoryProvider): the pane and its splitter go, and
    a stripe as wide as the toolbar shows them again, its icon at the top and "Branches" up its side
    (IntelliJ's ExpandStripeButton). The same pane comes back, its selection and what's expanded
    kept. Whether they show is kept between runs, one for every repository (IntelliJ's
    `Show.Git.Branches`, a property of its Log's tab, shown to start with). **Claude's, open to
    change:** the arrows' drawing (not IntelliJ's), and the commits taking the keyboard when the
    pane had it.
  - Update Selected (added 2026-11-12), after New Branch, as IntelliJ's (UpdateSelectedBranchAction,
    `updateBranches`): the branch checked out is updated by Update Project; another is fetched from
    the branch it tracks straight into it (`git fetch origin refs/heads/main:refs/heads/side`), a
    fast-forward, which git refuses otherwise; one checked out in another worktree (an agent's)
    is fetched and fast-forwarded there (`merge --ff-only FETCH_HEAD`), as git won't move it from
    here. Off without a remote, while a fetch runs, and for a branch that tracks none. Its
    notifications are IntelliJ's ("Update failed", "Updated 1 branch checked out in other
    worktrees"), but "Fetched 1 target" for its "Fetched {0} targets". Its icon is Update
    Project's, as IntelliJ's (CheckOut).
  - The pane's settings (added 2026-11-12), a gear before Expand All, as IntelliJ's
    (`Git.Log.Branches.Settings`, "Branches Pane Settings"): under "On Single Click", Update
    Branch Filter or Navigate Log to Branch Head, one or neither (BranchesDashboardTreeController:
    the Branch filter set to the branch or HEAD selected, All for a directory; the Log taken to its
    head); then Group by Directory, a remote's branches under it either way. A single click does
    nothing, and the branches are grouped, to start with (IntelliJ's defaults). Kept between runs,
    one for every repository. **Not yet:** Group by Repository (one repository here); the branches
    popup's Group by Directory, which IntelliJ shares.
  - Show Tags (added 2026-11-12), after Group by Directory, as IntelliJ's (`git.branches.show.tags`,
    on to start with, BranchesDashboardUtil): a Tags group after Remote, grouped by directory as
    the branches are, expanded to start with as Local and Remote are; turned off, the tags aren't
    read. A tag filters the Log, takes it to its commit, is a favorite or not, and is found by the
    pane's search; Update Selected is off for it, having nothing tracked. Where the tags can't be
    read, the branches show without them. Delete Branch deletes a tag (added 2026-11-12), as
    IntelliJ's (`GitDeleteTagOperation`): unasked, "Deleted Tag: v1" with Restore, which makes it
    again at what it pointed at (an annotated tag's object, so it's as it was) and says "Rollback
    Successful". With remotes, it also offers Delete on Remote (added 2026-11-12), as IntelliJ's
    (`GitDeleteRemoteTagOperation`): on each remote that lists the tag (`ls-remote --tags`), a push
    deleting it, leased to what it pointed at here (`--force-with-lease`), so a tag moved there
    isn't deleted; then "Deleted Tag on Remote: v1", or "Tag Doesn't Exist on Remote: v1" when
    none had it, and "Failed to delete tag v1 on Remote" with each remote's error. Measured with
    real git: a remote whose tag was elsewhere refused the push ("stale info"). "Remote" or
    "Remotes" follows the count of remotes: IntelliJ's own results pick it the other way round
    (one repository with several remotes says "Remote"), which reads as a slip. **Claude's, open
    to change:** the tag's icon's drawing; the plural. The branches popup lists the tags too
    (added 2026-11-12, decision "Branches").
  - What a short pane has no room for goes behind a » at the toolbar's foot (added 2026-11-12), as
    IntelliJ's vertical toolbars: pointing at it shows the whole toolbar in a column over it, kept
    on the screen. It's the Log toolbar's row (`ToolbarRow`, decision "a toolbar that keeps to its
    width"), now also a column. Measured before: in the default layout the pane showed 179 px of
    the toolbar's 270, so the gear and Expand and Collapse All were out of reach. The column is
    clipped, not hidden, so a button further down taking the focus doesn't scroll it.
  - Toggle Favorite (added 2026-11-12), after Fetch, as IntelliJ's (ToggleFavoriteAction,
    DvcsBranchManager, GitBranchManager): `main` and `master`, local and on `origin`, are
    favorites until unmarked; any other branch once marked; kept for each repository (by its
    project's path), in the browser's storage. A favorite has a star, and the pane orders as
    IntelliJ's BranchTreeNodeComparator: the branch checked out, favorites, directories with a
    favorite under them, other directories, then branches. Off for HEAD and a directory. **Claude's,
    open to change:** the star's drawing.
  - Favorites in the branches popup (added 2026-11-12), shared with the pane, as IntelliJ's
    (GitDefaultBranchesPopup, GitBranchesTreeIconProvider, GitBranchesTreeModel): a favorite's
    row has a filled star (in the pane too), and another's a muted outline while it's highlighted; a click on it, or Space on
    the row highlighted, marks the branch or unmarks it, the popup staying open. Each group lists
    the branch checked out, then favorites, then the rest. The search takes no spaces, as
    IntelliJ's. **Claude's, open to change:** the star in the text's colour (IntelliJ's is
    yellow); the branch checked out keeps its check whether it's a favorite or not (IntelliJ has an icon for both); Space on an item that's not a branch does
    nothing.
  - The pane's search (added 2026-11-12), as IntelliJ's (BranchesTreeSearchField,
    FilteringBranchesTree, read from its source): a field over the tree, "Git branches search".
    Only the branches whose names (a remote one's with its remote) match, as the popups' fuzzy
    search matches, show, with their directories, all expanded; HEAD always shows. The best match
    is selected, and what matched is marked. Typing in the tree types in the field; Up and Down
    from the field go on in the tree, as does Escape once the field is empty. Cleared, the
    directories expanded before are again. Find's key, in the pane, goes from the tree to the field
    and back (the rest of the Log keeps it for Go To Hash/Branch/Tag), and the field hides the
    tree's selection from the pane's actions, as IntelliJ's. Its placeholder is IntelliJ's, "Branch or
    tag" ("Branch" until the pane showed tags). **Claude's, open to change:** the field's text in
    the error's colour when nothing matches (IntelliJ paints its background).
  - Navigate's key (added 2026-11-12): Select In's, Alt+F1 (Option+F1 on macOS), while the pane
    has the keyboard, as IntelliJ's (`use-shortcut-of="SelectIn"`); bound before Select In, which
    takes it elsewhere.
  - Show My Branches (added 2026-11-12), after Delete Branch, as IntelliJ's (ShowMyBranchesAction,
    a toggle with Find's icon; BranchesDashboardUtil, `exclusiveCommits`): on, the pane shows only
    the local and remote branches whose exclusive commits are all by "me", as the User filter has
    "me" (by the name, or the email's); no tags, and not a branch with none of its own. A branch's
    exclusive commits are IntelliJ's, in the Log's graph (every ref, as the Log reads them): its
    head, and below it each commit whose children all are, that's no other branch's head. The host
    reads the whole graph once with its authors (`git log --date-order`, as the Log's order) and
    walks it for each branch; IntelliJ uses its log index. Found again as the Log is read again;
    where they can't be found, all show. Off to start with each time, as IntelliJ's. Measured with
    real git: a branch at a commit with children elsewhere has none of its own, and a commit only
    a tag holds keeps the one below it from being its branch's alone. **Claude's, open to change:**
    the search icon for Find's.
  - Compare with Current (added 2026-11-12), after Delete Branch, as IntelliJ's
    (`ShowBranchDiffAction`, Diff's icon; `GitBrancher.compare`, `GitCompareBranchesUi`): for a
    branch or remote branch that isn't the one checked out (not a tag, nor HEAD). It opens an editor
    tab, "Compare: feature and main", with Diff's icon; again, it shows the one open. In it, two
    Logs, one over the other with a splitter between: the commits the branch has that the current
    one doesn't (`main..feature`), then the other way round, each with a commit's changes and
    details beside it, the commit menu on its commits, and IntelliJ's words above it ("Commits that
    exist in feature but don't exist in main"); with none, "main contains all commits from
    feature", and where git can't read the range, git's error. With HEAD detached, the branch is
    compared with HEAD, named so, as IntelliJ's (`compareWithCurrent`: the current branch or
    `GitUtil.HEAD`, read from its source; corrected 2026-11-13 from a Not yet that had it named
    by its short hash). The branches popup has it too, as IntelliJ's ("Compare with 'main'"),
    after New Branch from.
  - Compare with Current's keys (added 2026-11-13), while the pane has the keyboard: Show Diff's,
    as IntelliJ's (`ShowBranchDiffAction` takes Diff.ShowDiff's), Ctrl+D, Cmd+D on macOS.
  - Several branches selected (added 2026-12-23), with Ctrl or Shift: Enter filters the Log by them all,
    as does selecting them with Update Branch Filter on, so what several agents' branches have shows in
    one graph. The filter's popup checks each, and its text has their names between bars, as the User
    filter's. Delete Branch deletes them all, one after the other, each with its notification and
    Restore (a remote one's question first); the toolbar's other actions are off, but Update Selected (below). A branch deleted leaves the filter,
    where git's "bad revision" showed. **Claude's, open to
    change.**
  - Update Selected updates several too (added 2026-12-23), one after the other, the one checked out
    last, by Update Project. One that can't be fast-forwarded leaves the others to go on, and is
    named in one "Update failed" for all. Off with a branch that tracks none among them. **Claude's,
    open to change.**
    **Not yet:** IntelliJ's Show My
    Branches being off until its log is indexed (there's no index here); its Logs' filter toolbar.
- **The Log follows the repository** (added 2026-11-12): it reads itself again, with its branches,
  when the refs it shows change, whatever changed them: Cerebro's own Git actions (Fetch, Pull,
  Push, the branches popup's), a terminal, an agent. The repository's state, read every 2 s and as
  the window gets the focus (decision "Committing a merge, and the Git menu's merge and rebase
  actions"), carries a fingerprint of them: `git for-each-ref` of the branches, remote branches
  and tags, and HEAD's commit and branch; not the agents' turns under `refs/worktree/`, which the
  Log doesn't show. As IntelliJ's Log follows the repository's changes (a claim: it watches `.git`
  through its file system, not measured here). **Claude's, open to change:** one more git process
  each read.
- **The Log stays the same Log after a checkout** (fixed 2026-11-12): its view read the projects'
  worktrees, read again in a new list after every checkout, so the Log was made again, its
  selection and the branches pane's expanded directories lost (measured in the built app).

## Prettier, the first plugin, and Settings → Plugins (2026-11-04)

Ido: "a good start would be prettier, which similar to intellij plugin will add settings menu to
configure it, including "run on save" functionality, add a context menu option, and a keyboard
shortcut that could be mapped", and "We also need a plugins screen similar to intellij, but for now
all plugins we create should be enabled by default". As IntelliJ's Prettier plugin (prettierJS, its
`plugin.xml`, `PrettierConfiguration` and `PrettierBundle`, and WebStorm's help). Claude's choices
are open to change.

- **Reformat with Prettier,** IntelliJ's action: the focused editor's file, or its selection, as one
  change undo takes back ("Reformat Code With Prettier"), with a hint at the caret in IntelliJ's
  words ("Prettier: formatted 3 lines", "Prettier: no lines changed. Content is already properly
  formatted"; one line is "line", a claim). It's last in the editor's context menu, as IntelliJ
  adds it, and on Ctrl+Alt+Shift+P (Cmd+Alt+Shift+P on macOS), from `plugin.xml`; Settings →
  Keymap changes it as any command's.
- **The project's own Prettier,** run by the host: the closest `node_modules/prettier` above the
  file, as IntelliJ's automatic configuration, or the folder the Prettier package setting names.
  The file's Prettier configuration applies, and the closest `.prettierignore` above it. Refusals
  are IntelliJ's ("Prettier: package is not installed", "File a.xyz has unsupported type",
  "Prettier: file a.ts was ignored with .prettierignore"); a syntax error says Prettier's first
  line. The package is loaded into the host process, where IntelliJ runs a Node process of its own:
  a claim that it's safe enough, open to change.
- **Settings on Languages & Frameworks → JavaScript → Prettier,** where IntelliJ has them: Prettier
  package, Run for files (IntelliJ's default, `**/*.{js,ts,jsx,tsx,cjs,cts,mjs,mts,json,vue,astro}`)
  and Run on save (off, as IntelliJ's). The glob matches from any folder down, since the plugin
  doesn't know the project's root (a claim that it's close enough). IntelliJ's three modes
  (Disabled, Automatic, Manual) are one setting less here: an empty package is automatic.
- **Run on save, on every save,** autosave too: JetBrains' help says Actions on Save run "on every
  save (autosave, explicit save invoked with Ctrl+S or by selecting File | Save All)". What it
  formats is an edit undo takes back; text typed while Prettier runs is saved as typed, unformatted.
  A file Prettier can't format is saved as it is.
- **On files and folders,** Reformat with Prettier… in the Project view's menu and on its key there
  (added 2026-12-24), as Reformat Code is ("Actions on Save"): the same dialog, though only whole files.
  A file Prettier has no parser for, or that's ignored, is passed over; one with a syntax error is said.
  The plugin API gains the view's selection (`selectedFiles`) for it.
- **Run on 'Reformat Code' action** (added 2026-12-24), WebStorm's (its name is from memory, a claim):
  Reformat Code formats the files Run for files names with the project's Prettier, not their language
  server: in an editor, on files and folders, on save and before a commit. A project with Prettier
  has its style, which a server's formatting would undo. On to start with (Claude's, open to change):
  where there's no Prettier, or it doesn't take the file, the language server formats as before. A
  part of a file is formatted only in the languages Prettier can (JavaScript, TypeScript, JSON: a
  part of a style sheet or of Markdown stays as it is, measured). The plugin API gains `onReformat`.
- **Run on paste** (added 2026-12-25), the plugin's (its name is from memory, a claim), off to start
  with: what's pasted into the files Run for files names is formatted, as a change of its own, so undo
  first gives it as it was copied. Its lines are indented for where they are first, as Prettier starts
  a part from the indent it has (measured: pasted into a function's body, it stayed at the margin).
  What Prettier can't format, half a statement say, stays as it was pasted, and nothing's said. The
  plugin API gains `onPaste`. Claude's, open to change: off, and the two steps of undo.
- **A plugin, through the plugin API alone** (`prettier-plugin.ts`), with its host half in the host
  (`prettier.format`) until plugins can bring host code of their own. The API gains settings and
  their pages, a file's settings and host, the focused editor (`fileIn`, `formatIn` in `ui-editor`:
  Reformat Code's machinery, for a formatter that gives the whole text) and a step before saving.
- **Settings → Plugins,** after Keymap as IntelliJ's: its Installed list, each plugin's name, what it
  does, and a checkbox. Every plugin is on until it's turned off (Ido). Off removes it and what it
  added at once, where IntelliJ mostly asks to restart; which are off is kept in the browser's
  storage, as the settings are. One that failed to start says why, and is tried again when Apply is
  pressed.
- **Not yet:**
  - IntelliJ's Prettier status bar widget, and its check of the package's version.
  - The Plugins page's Marketplace tab, and a search field. (Plugins from disk came on 2026-12-25.)

## Code folding (2026-11-04)

After Reformat Code, IntelliJ's code folding (Ido: "do them all"). Claude's choices, open to
change.

- **The language server's folds, or the grammar's** (`lsp.folds`, LSP's
  `textDocument/foldingRange`, asked with character positions): where a server folds, its ranges
  are what folds; where it doesn't, CodeMirror's grammar does. Measured:
  - TypeScript 7 folds imports, comments, blocks and `// #region` regions (with their name as the
    collapsed text). YAML's server folds too.
  - basedpyright and bash-language-server don't fold: Python gets the grammar's folds, bash none.
  - Cerebro's own server now folds JSON, CSS and HTML, through Microsoft's libraries.
- **Placeholders as IntelliJ's:** a fold with a collapsed text shows that text in place of the
  whole range (a region's name); one inside a pair (`/** */`, `/* */`, `{}`, `[]`, `()`) shows
  `...` between them; anything else shows `...` from the end of its first line. That it's
  IntelliJ's is a claim, not measured. Where several folds start on a
  line, the gutter folds the biggest; the keys fold the innermost around the caret.
- **The look, from IntelliJ's sources:** the chevrons are its new UI's `fold.svg` and
  `unfold.svg` (9×9, stroke #A8ADBD light, #6F737A dark); the placeholder is `FOLDED_TEXT`
  (dark: #868991 on #393B40, border #2B2D30, from `IslandSchemeDark.xml`; light: #414D41 on
  #E9F5E6, border #ADD9C7, from `expUI_lightScheme.xml`), as theme tokens. Open folds' chevrons
  show only while the pointer is over the gutter, and the placeholder's 3px corners: claims.
- **Each keymap's keys,** from IntelliJ's keymap files (CollapseRegion, ExpandRegion,
  CollapseAllRegions, ExpandAllRegions) and VS Code's documentation (Fold, Unfold, Fold All,
  Unfold All):
  - IntelliJ IDEA: Ctrl+- and Ctrl+=, Ctrl+Shift+- and Ctrl+Shift+= for all; Cmd on macOS.
  - VS Code: Ctrl+Shift+[ and Ctrl+Shift+], Ctrl+K Ctrl+0 and Ctrl+K Ctrl+J; on macOS, Cmd+Alt+[
    and Cmd+Alt+], Cmd+K Cmd+0 and Cmd+K Cmd+J.
  - Eclipse: Ctrl+- and Ctrl++, Ctrl+Shift+/ and Ctrl+*; Cmd on macOS. Sublime Text and Visual
    Studio: their files' keys (Ctrl+M S, E, A, X with their one-Ctrl forms for Visual Studio).
    Emacs: no Collapse All, as IntelliJ's Emacs keymap removes it.
- **A Shift key CodeMirror never matched, fixed:** for a typed character CodeMirror looks a key up
  without Shift (`Ctrl-_`), then by its key's base with Shift (`Ctrl-Shift--`), so a binding
  written `Ctrl-Shift-_` never fired (measured from its source, and with a test). The keymaps now
  write such keys as the base with Shift. This also fixes Eclipse Mac's `Cmd+Shift+>` and macOS
  System Shortcuts' `Ctrl+Shift+<`, which never fired before.
- **The gutter markers' column keeps its width** with no marker in view (the caret's line folded
  or scrolled away): it had dropped to nothing and moved the text (measured: 0px, now 36px).
- **Nothing folds on its own as a file opens** (changed 2026-11-18, Ido). From 2026-11-16 the
  imports folded on the server's first answer, after IntelliJ's source: Fold by default → Imports
  on (`CodeFoldingSettings.COLLAPSE_IMPORTS`), which `LspFoldingBuilder` applies to a server's
  `imports` folds, only as the editor opens (`UpdateFoldRegionsOperation`). But that's IntelliJ's
  path for a language served through LSP; WebStorm's TypeScript and JavaScript go through its own
  JavaScript plugin, whose folding isn't open source. Ido, who uses WebStorm with the setting on:
  "it doesn't do it by default", and the fold, arriving after the file was drawn, moved its text
  up as it opened (measured: lines 18–30 folded about 35 ms after the first frame). Imports fold
  by hand, as any part does.
- **Settings → Editor → General → Code Folding: what folds as a file first opens** (added
  2026-12-23, Claude's choices, open to change). IntelliJ's Fold by default, all off here, so
  what Ido decided above holds until one is turned on: the file header (a comment before anything
  else), imports, documentation comments (`/**`) and custom folding regions. They're the kinds a
  language server tells; where only the grammar folds (Python), nothing does.
  - Folded on the server's first answer, so the text moves up as the file opens; not once it's
    edited (its file read again from disk isn't an edit), and not a part the caret is in.
  - Only the first time a file opens: one opened before is as it was left.
- **A folded part's lines under the pointer** (added 2026-11-16), as IntelliJ's
  (`FoldingPopupManager`, `DocumentFragmentTooltipRenderer`, read from its source): resting on a
  fold's box for 300 ms (its `TOOLTIP_DELAY_MS`) shows the part's whole lines, from its first line
  to its last, under its first line, as many as fit above the window's bottom (IntelliJ's, the
  screen's). They're the editor's, highlighted; here a read-only editor in the editor's look and
  language, as Quick Definition's, without a gutter (a claim), framed as the tooltips are. Gone as
  the pointer leaves, at a key or a scroll (its `hideByAnyKey`, `hideByScrolling`), at an edit, or
  as the part unfolds.
- **Not yet:**
  - IntelliJ's numpad + and -: CodeMirror can't tell the numpad's + from Ctrl+Shift+=, and Shift
    with a numpad key doesn't reach the editor's actions.
  - macOS System Shortcuts' Alt+Shift keys for all: CodeMirror's base fallback is skipped on macOS
    with Alt, so they can't match.
  - Fold by default's method bodies, end-of-fold markers in the gutter,
    and a menu for the actions. (Folds are kept since 2026-12-23: "Where a file was left".)

## Logging in to remotes (2026-11-08)

The last of the Push items (Ido, 2026-11-08, asked how: "Same as intellij does", and again "Same"
for SSH passphrases and for fetch). IntelliJ's behaviour and words are from its source
(`GitHandlerAuthenticationManager`, `GitImplBase`, `GitAskPassApp`, `GitHttpAuthService`,
`GitHttpGuiAuthenticator`, `GitHttpLoginDialog`, `NativeSshGuiAuthenticator`, `SshPrompts`,
`credentialPromt.kt`, `GitVcsApplicationSettings`).

- **Asked through askpass,** as IntelliJ's: git's remote commands (push, fetch, the check of a
  remote's URL, the check for a diverged remote) run with `GIT_ASKPASS` and `SSH_ASKPASS` set to
  scripts the host writes (a `.bat` on Windows, else a shell script), which run the host's own entry
  as Node (`main.js askpass git|ssh <prompt>`). That client asks the host over a local socket,
  naming the command; the host asks the page (`askpass.prompt`), and gives git the answer, or
  nothing when it was cancelled ("Authentication request was cancelled"). `SSH_ASKPASS_REQUIRE=force`
  and a `DISPLAY` (`:0.0` when there's none) make ssh use it without a terminal, as IntelliJ's.
  Measured on real git (`askpass.test.ts`): over HTTP against `git http-backend` behind a login, git
  asks "Username for 'http://host':", then "Password for 'http://user@host':"; and OpenSSH asks the
  ssh script for a key's passphrase (with `ssh-keygen -y`, there being no SSH server to test
  against: "Enter passphrase: " on OpenSSH 9.6; CI's later one says `Enter passphrase for "/key": `,
  so the key's name is read inside double quotes too, where IntelliJ reads single ones). After a cancelled username, git still asks for the password (measured): the rest of
  that command is answered nothing, unasked, as IntelliJ's. On Windows (measured with the portable
  setup, git 2.56 against a server in WSL): the `.bat` script and a named pipe, with both prompts,
  a failed login caught and asked again. The client's question is a line, not the end of its
  connection: a named pipe closed for writing is closed both ways (measured: the host's reply
  failed with EPIPE).
- **Git's credential helpers are left out** (`-c credential.helper=`), as IntelliJ's "Use credential
  helper", off by default: a setting under Version Control → Git. When git has one configured
  (`git config --get credential.helper`), the login dialog offers Enter credentials or Use
  credentials helper; choosing the helper turns the setting on, and the command runs again with it.
- **A failed login,** by git's words as IntelliJ reads them ("authentication failed", "403
  forbidden", "fatal: repository … not found" and others), forgets the password it was given, and
  the command runs once more, asking again; the second failure is git's error. Not when it was
  cancelled, and not for the silent check of a diverged remote, which takes only what's kept and
  never shows a dialog (IntelliJ's `AuthenticationMode.SILENT`).
- **The login dialog,** as IntelliJ's `GitHttpLoginDialog`: "Log In to {host}", Username, Password
  and Remember, with Log In and Cancel. Log In says "Username cannot be empty" or "Password cannot
  be empty" under the field. The focus starts in the username while it's blank, else the password;
  a login git gave in the URL can't be changed. The username's prompt shows it, and its password
  answers the password's prompt that follows. The login is remembered for the URL as Log In is
  pressed (IntelliJ's `GitRememberedInputs`, kept in the browser's storage), so the next prompt for
  it fills it in; with its password kept, nothing is asked.
- **SSH,** as IntelliJ's `NativeSshGuiAuthenticator`: a key's passphrase ("SSH Key Passphrase",
  `Password for the SSH key "{key}":`), a user's password ("SSH Password Login"), a PIN ("SSH Pin
  Passphrase"), each a password field with Remember (its tooltip, "The password will be stored
  between application sessions."), answered from what's kept when there is one; asked for the same
  again in one command, what was kept is forgotten. A host's authenticity is "SSH Confirmation",
  Yes or No, OpenSSH's options left out of the question. Anything else is "SSH Keyboard
  Interactive", a password field alone. An empty password answers nothing, as IntelliJ's.
- **Remember** keeps the password, as IntelliJ's PasswordSafe, in the app's store
  (`packages/app/src/passwords.ts`): a file in the app's data folder, each password encrypted by
  Electron's `safeStorage` (macOS's Keychain, Windows' DPAPI, a secret service on Linux). Unticked,
  the password isn't kept; Remember starts as it was last left, ticked at first, as IntelliJ's
  remember-by-default. Where `safeStorage` has no keychain (on Linux, its `basic_text`, which
  Electron's documentation names for a desktop it doesn't recognise), passwords are kept in the
  app's memory until it quits (Claude's choice, open to change: IntelliJ's own fallbacks weren't
  read). Measured under WSLg: `basic_text`, so memory only there.
- **Not yet:** IntelliJ's hosting services' own logins in the dialog (GitHub's, GitLab's tokens);
  its saved answers to SSH's confirmation within one operation; measured on Windows and macOS (CI
  runs the unit tests on Linux only).

## Pushing (2026-11-08)

From the backlog (Ido, 2026-11-08: "All of these. Go."): "the Commit window's second button, as
IntelliJ's: it commits, then opens the Push dialog with the commits to push, and pushes." IntelliJ's
words and behaviour are from its source (`VcsPushDialog`, `PushLog`, `GitPushResultNotification`,
`DvcsBundle.properties`, `GitBundle.properties`, `VcsBundle.properties`).

- **The Push dialog,** "Push Commits to {project}", 800 pixels wide as IntelliJ's. Push, with
  Cancel. The dialog always opens; Push is enabled only when the push sends something to the
  target, which can be changed in the dialog (Ido, 2026-11-09: "like intellij, the push dailog can
  always be opened, but will allow to push only if there's a difference from where you're pushing
  to, which can be edited in the modal"; IntelliJ's own Push is enabled whenever there's a target,
  `PushController.isPushAllowed`). A detached HEAD says so instead
  (Cerebro's words, open to change). No remote: see "Defining a remote".
- **Its two panes (changed 2026-11-08),** as IntelliJ's `PushLog`:
  - on the left, the repository's row (the branch and where it goes, "main → origin : main", with
    a label: "New", "Upstream" or "New & Upstream"), and under it the commits that aren't there yet,
    newest first, by subject. A commit's tooltip is IntelliJ's: its short hash, date and author, then
    its message;
  - on the right, the selected row's files, as the Log's: the repository's row, selected to start
    with, gives all the commits' files; a commit, its own. With nothing to push, "No commits
    selected".
- **Pushing… (changed 2026-11-08):** while a push is under way, the status bar shows "Pushing…" with
  a moving bar, as IntelliJ's background task, beside the indexing; Push can't start another
  meanwhile (open to change: IntelliJ queues them).
- **Choosing where it goes (changed 2026-11-08),** as IntelliJ's `GitPushTargetPanel`: in the
  repository's row, the remote is a link to a list of the remotes when there's more than one (the
  current one highlighted, Cerebro's choice, open to change), and the branch there is a link that
  becomes a field. The field suggests the remote's branches that start with what's typed (Up and
  Down through them); Enter, or leaving the field, takes it, and Escape puts back what was there.
  What git refuses in a name goes as it's typed, as IntelliJ's `GitRefNameValidator`, and a space
  becomes "-" (its `git.branch.cleanup.symbol`). Another target asks again what the push sends.
  While the branch is typed, "Set upstream" shows when the branch has an upstream and the target
  isn't it: ticked, the push makes the target the upstream, and Push is enabled even with nothing
  to send. The label is IntelliJ's ("New" when the push makes the branch, "Upstream" when it sets
  the upstream, "New & Upstream" both), in its colours (`--cerebro-push-label`, on
  `--cerebro-push-label-background`, from its `BranchLabels`).
- **Defining a remote (changed 2026-11-08),** as IntelliJ's `GitPushTargetPanel` and
  `GitDefineRemoteDialog`: with no remote, the row's remote link says "Define remote" and there's no
  branch there; with remotes, their list ends with Define remote under a line. Define Remote asks a
  Name (origin to start with) and a URL (focused), with Fetch remote (ticked). Its words are
  IntelliJ's: "Remote name contains illegal characters" (a name git refuses as a branch name) and
  "Remote name '{0}' is already used", shown as the name is typed, with OK disabled while the name
  or the URL is blank (Cerebro's, as its prompts: IntelliJ says so on OK, with "… cannot be empty").
  OK checks that the URL answers (`git ls-remote`), the fields disabled meanwhile, and shows git's
  words under the URL when it doesn't. Then `git remote add`, and a fetch when ticked (IntelliJ's
  push dialog reads only the name and URL, so it never fetches, whatever the box says; Cerebro does
  what the box says, open to change), and the row shows where the push goes by default; failing,
  IntelliJ's "Could not add remote: {git's words}" in an Add Remote dialog. Not yet: IntelliJ's
  "Adding Remote…" progress meanwhile.
- **Where it goes, as IntelliJ's:** the branch's upstream, else the branch of the same name on
  `origin`, or on the first remote (`getDefaultOrFirstRemote`; changed 2026-11-08, it was the only
  remote). The commits are those the target doesn't have; for a new branch,
  those no branch of that remote has. The push is `git push <remote> HEAD:refs/heads/<target>`, with
  `--set-upstream` for a new branch with no upstream, or when Set upstream is ticked, so the next
  push goes to the same place. A remote that needs a login asks for it (changed 2026-11-08: it
  failed with git's message; see "Logging in to remotes").
- **Opened from** Git → Push… (Ctrl+Shift+K, Cmd+Shift+K on macOS; IntelliJ gives it in the keymap
  its dvcs-impl adds to `$default`, and Sublime Text's keymap takes it away), and from the Commit
  window's **Commit and Push…** button beside Commit ("Amend Commit and Push…" while amending): it
  commits, and opens the dialog once the commit went through.
- **Push All up to Here… (changed 2026-11-11),** IntelliJ's `GitPushUpToCommitAction`, on a
  commit in the Log (its commit menu, after Reset, Revert and Undo Commit; its words from
  `GitBundle`). The same dialog, for that commit and the ones before it that the target hasn't:
  `git push <remote> <hash>:refs/heads/<target>`. A commit pushed isn't a branch, so git sets no
  upstream for it (measured, git 2.43); when one is to be set, `git branch --set-upstream-to` does
  it after the push. A commit that isn't in the checked-out branch (`git merge-base --is-ancestor`)
  fails as IntelliJ's does, in a "Push Failed to Start" dialog, with "The commit is not in the
  current branch" (Cerebro's words). Not yet: IntelliJ pushes from the first local branch that
  has the commit when the checked-out one doesn't, or from a detached HEAD.
- **How it went is a notification,** as IntelliJ's `GitPushResultNotification`: "Pushed 2 commits to
  origin/main", "Pushed feat to new branch origin/feat" or "Everything is up to date", a balloon
  that fades; "Push rejected" (a warning: "Push to origin/main was rejected") when git's message
  has `[rejected]`, else "Push failed" with git's message, which stay, as IntelliJ's important VCS
  notifications.
- **Push tags (changed 2026-11-08),** as IntelliJ's `GitPushOptionsPanel`, at the buttons' left:
  "Push tags:" (off to start with) and All (`--tags`) or Current Branch (`--follow-tags`, the
  branch's annotated tags; measured on git 2.43). It starts as the last push in the repository left
  it, as IntelliJ's `GitPusher` keeps it in the project's settings (Cerebro keeps it in the
  browser's storage, as its other options). Ticked, Push is enabled with only tags to send
  (something to send, as above).
  The notification names the tags made there, in IntelliJ's words: "Pushed 2 commits to origin/main,
  and tag v1 to origin", "… and 2 tags to origin", "Pushed tag v1 to origin", "Pushed 2 tags to
  origin". IntelliJ's Run Git hooks beside it isn't done.
- **Measured on real git** (`push.test.ts`; changed 2026-11-08): the push runs with `--porcelain`, a
  line per ref on its output, which names the tags it made ("*" and "[new tag]"). When git fails,
  those lines are on its output, not its error output: the refused ones ("!", with "[rejected]") are
  put before git's message, so a rejection still says so.
- **When the remote has diverged (changed 2026-11-08),** as IntelliJ's `GitPushDivergenceDetector`
  and `PushDivergenceBanner` (read from its source): not for a branch the push makes, the remote's
  branch is taken from where it was last fetched, then asked of the remote (`git ls-remote`, with
  only the passwords kept: see "Logging in to remotes"; where it was fetched when it can't be
  asked). When it has commits the
  branch hasn't, a warning banner over the tree says so in IntelliJ's words ("Push will be
  rejected, branch 'main' has diverged from the remote: 2 remote commits are not in your local
  branch. …"); when they aren't fetched (`git cat-file` can't find the commit), only a fetch can
  count them, and the button is Fetch (`+refs/heads/<t>:refs/remotes/<r>/<t>`, "Fetching Remote
  Commits…" on the status bar), which reads what's pushed again; a Fetch that fails says why in a
  row of the tree, with Retry, and the push is left to the remote. A branch only behind sends
  nothing, so nothing's in its way. Measured on real git (`push.test.ts`). The banner's colours are
  the Islands themes' `Banner.warningBackground` and `warningBorderColor`. IntelliJ's banner link
  Update project… is there (changed 2026-11-09: see "Updating the project"); Show divergence in
  Git log isn't yet.
- **Force Push (changed 2026-11-08),** as IntelliJ's: on the arrow of Push, which is an option
  button (`ui-dialog`'s OK options, as IntelliJ's `JBOptionButton`: the button does the first one
  enabled, so never Force Push). It's disabled while a fetch is needed, and to a protected branch
  ("Force push to origin/main is prohibited"; IntelliJ's default protected branches, main and
  master; no setting for them yet). It asks first, as IntelliJ's: "You're going to force push to
  'main'. It replaces 2 commits on the remote. Are you sure you want to proceed?", with Don't warn
  about this target (kept per repository in the browser's storage). It pushes with
  `--force-with-lease`, expecting the remote's branch where the check saw it, else where it was
  fetched (IntelliJ's `git.use.push.force.with.lease`, on by default); "Force pushed main to
  origin/main" when it replaced commits (git's "+"), and "Force-with-lease push main to origin/main
  was rejected" when the remote's branch had moved ("stale info"). Measured on real git.
- **A file's diff opens from the dialog** (added 2026-12-22), on Show Diff, Ctrl+D, Enter or a
  double click, so what an agent committed can be checked before it's pushed. It opens in a window of
  its own, over the dialog, also when diffs are chosen to open as tabs: a tab would be behind the
  dialog. The unmerged commits' dialog does the same (changed with it: with diffs as tabs, its diffs
  opened behind it). Revert Selected Changes and History Up to Here stay off in the Push dialog, as
  what they do shows behind it. An Enter that opens a row stays in the list (fixed with it):
  a dialog around it took it as its button's too, so in the unmerged commits' dialog it also put the
  branch back.
- **A commit's message shows under its files** (added 2026-12-22), with its hash, author and date, as
  the Log's details: what an agent says it did, beside what it changed, before it's pushed.
  IntelliJ's Show Details does this; here it's no button, but always there with a commit selected
  (Claude's choice, open to change). With the repository's row selected there's none; with several
  commits, each's (added 2026-12-24), under what they changed together, as in the Log.
- **A rejected push goes on from its notification** (added 2026-12-24). IntelliJ's has Force push…
  and Force push anyway (from memory, a claim); here, Claude's choices, open to change:
  - Update project…, as the dialog's banner's; not for a branch that isn't checked out, which it
    doesn't update.
  - Force push…, not to a protected branch. It fetches first, then asks as the dialog's does, so the
    commits it replaces are counted, and replaces them only while they're still what's there
    (`--force-with-lease`). So one action does for a push rejected and a force push whose remote
    moved, and none overwrites commits that weren't counted, as Force push anyway would.
- **Not yet:** several repositories at once (asking for credentials: done, see "Logging in to
  remotes").

## Notifications (2026-11-08)

From the backlog (Ido, 2026-11-08: "All of these. Go."): IntelliJ's notifications, from its source
(NotificationsManagerImpl, NotificationDisplayType, NotificationsToolWindow, NotificationsPanel,
ApplicationNotificationsModel, DateFormatUtil, ShowNotificationCommitResultHandler) and its Islands
themes. A package of its own, `ui-notifications`. Claude's choices, open to change.

- **A notification** has a title (bold), text, a type (information, warning or error, with
  IntelliJ's status icons) and links under its text. It shows as it comes as a balloon that fades
  after 10 seconds, a sticky one after 5 minutes, or none, as IntelliJ's display types. A
  notification of a group closes the last one's balloon, as IntelliJ's `expirePreviousAndNotify`.
- **Balloons** sit in the window's bottom right corner, above the status bar, newest lowest; each
  closes with its × (shown while the pointer is over it) or a link. Their time starts once the
  window is active, as IntelliJ's, so one that comes while the user is in another app waits for
  them.
  - **A claim:** the time starts again when the pointer leaves a balloon, from IntelliJ's "smart
    fadeout" holding it while the pointer is over it. The balloons' size, padding and corners are
    a claim too, not measured.
- **Under dialogs and popups (changed 2026-11-08):** balloons were over them, and covered a
  dialog's buttons in a smaller window (CI's e2e on macOS and Windows, the Push dialog's Push).
  IntelliJ's modal dialogs and popups are windows over its frame, balloons and all (a claim from
  how Swing shows them, not measured).
- **The Notifications tool window** shows IntelliJ's Timeline: every notification, newest first,
  with when it came in IntelliJ's words (`Moments ago`, `5 minutes ago`, `Today 14:05`, kept up to
  date each minute), and Clear all. With none, IntelliJ's "Suggestions, events, and errors will
  appear here". The ones not seen yet have IntelliJ's background for new ones, and its stripe
  button shows a dot; they're seen once the window was shown and hides again, as IntelliJ's.
  - **A claim:** IntelliJ's dot is coloured by what's unread; Cerebro's icons are one colour.
- **Colours from the Islands themes** (`ManyIslandsDark`/`Light.theme.json`, measured): the
  balloon's (Notification.background, borderColor), its links (Notification.linkForeground), and
  the new ones' (NotificationsToolwindow.newNotification.background); the info icon's from
  IntelliJ's `expui/status/info` icons.
- **A commit says how it went in one,** as IntelliJ's ShowNotificationCommitResultHandler, sticky,
  each replacing the last: `2 files committed` with the message, or `Commit failed with error` with
  why. A failed commit was a dialog before (changed 2026-11-08).
- **Display balloon notifications** (added 2026-12-23), in Settings → Notifications, on to start with,
  as WebStorm's (its documentation, "Notifications"): off, they're in the tool window alone, its
  button's dot saying so. For those that come after it's changed. The system's notifications of agent
  sessions have their own two settings there.
- **Where each kind shows** (added 2026-12-24): Settings → Notifications lists what they're about
  (commits, update and fetch, push, branches and tags, merge and rebase, shelf and patches, the log,
  files and code, npm packages, agent sessions), each as a balloon, in the tool window only, or not at all.
  WebStorm lists its notification groups with a popup type and Show in tool window. Ten kinds, each
  a source file's, rather than a group per message, and no Sticky to choose: a notification says
  itself whether it stays, as failures do (Claude's choices, open to change).
  - **A notification's menu,** the ⋮ by a balloon's × and in the timeline: Show in Tool Window Only,
    Don't Show Again, and Notification Settings…, under its kind's name. Both close the balloons of
    that kind; what's in the timeline stays, its links with it.
- **Not yet:** Play sound, and the balloons' location; Suggestions, the timeline's other section;
  search in the tool window; other events as notifications.

## Code Style: the indent (2026-11-08)

From the backlog (Ido, 2026-11-08: "All of these. Go."): typing indented by CodeMirror's 2 spaces,
while Reformat Code indented by the tab size setting. IntelliJ's Code Style instead, from its source
(CodeStyleDefaults, CodeStyleSettings, ApplicationBundle, DetectableIndentOptionsProvider,
IndentOptionsDetectorImpl, IndentUsageStatisticsImpl, IndentOptionsAdjusterImpl,
IndentStatusBarUIContributor). Claude's choices, open to change.

- **Settings → Editor → Code Style,** with IntelliJ's options and defaults: Use tab character
  (off), Tab size (4), Indent (4), and Detect and use existing file indents for editing (on). The
  tab size moved there from General, and its default went from 2 (a sample's) to IntelliJ's 4.
  They're for every language, until one has its own (below).
- **A page per language under it** (added 2026-12-25; Claude's, open to change), as IntelliJ's: CSS,
  HTML (Vue and Svelte too), JavaScript, JSON, Less, Markdown, Python, Sass, SCSS, Shell Script,
  TypeScript (TSX too) and YAML, each with Use tab character, Tab size and Indent.
  - What isn't set for a language is Code Style's, so one change there still does for every file.
    IntelliJ's languages don't follow its Other File Types. A setting can now say which one it
    follows (`follows`, in `packages/settings`).
  - JSON's, YAML's and a shell script's indent is 2 to start with, and YAML doesn't follow Use tab
    character, as it doesn't allow tabs: IntelliJ's defaults (from memory, a claim).
  - Configure Indents for… on the status bar opens the language's page.
- **Typing indents with them:** Tab, Shift+Tab and new lines indent by the Indent's spaces, or by a
  tab with Use tab character.
- **A file's own indent, detected as IntelliJ's:** from the first 500 lines that start with code,
  each line's indent counted relative to the line it's nested in. Tabs when more lines start with a
  tab than with spaces; spaces when more than 80% of the indented lines do, as many as most lines
  add when that's at most 8 and more than 80% of them add it (else the Indent's). A file under 3
  lines, or over 1 MB, isn't looked at. It's looked at again after each edit, as IntelliJ's is when
  its document changes.
  - **A claim:** IntelliJ counts the lines its formatter starts a block on, leaving out comments
    and continuation lines. Cerebro has no such formatter: it leaves out lines that start in a
    comment (from the language's grammar), and counts continuation lines.
- **The status bar shows the indent used:** `4 spaces`, `2 spaces` or `Tab`, as IntelliJ's; its
  tooltip `Indent: 2 spaces (detected)` when it's the file's. IntelliJ shows "Detected" in grey
  beside it.
- **Reformat Code** formats the whole file with the settings' indent, and a selection with the
  file's, as IntelliJ's (DetectableIndentOptionsProvider.useOnFullReformat is false). LSP's
  `tabSize` is the indent in spaces, or the tab size with tabs (`insertSpaces` false).
- **The indent's menu on the status bar (changed 2026-11-08),** as IntelliJ's
  IndentStatusBarUIContributor (its titles and items from its source and bundle):
  - while the file's own indent is used, titled Indents Detection: Indent New Lines with 4 Spaces
    (the settings', for that file until the window is reloaded), Reindent File with 4 Spaces (every
    line indented again by its language, as one change undo takes back; then that's the file's
    own), and, below a line, Configure Indents for TypeScript… (Settings at Code Style) and Disable
    Indents Detection;
  - after Indent New Lines: Indent New Lines with Tab (detected), which uses the file's again.
    IntelliJ shows "detected" in grey;
  - while detection is off, titled `TypeScript Code Style`: Configure Indents and Enable Indents
    Detection. Detection is turned off or on where Settings set it, global unless a repository or
    worktree did.
  - **A claim:** IntelliJ's Reindent File reformats the indent with its formatter; Cerebro uses the
    language's indentation from its grammar (CodeMirror's `indentRange`), which leaves a line
    alone when its language can't tell.
- **A project's `.editorconfig` goes over all of it** (added 2026-12-23): decision "EditorConfig".
- **Not yet:** continuation indent and Keep indents on empty lines; the rest of a language's Code
  Style (spaces, wrapping), which its language server or Prettier formats by.

## The editor's Git submenu (2026-11-13)

From the Annotate decision's Not yet. As IntelliJ's `Git.ContextMenu` (git4idea's plugin.xml, read
from its source), in the editor's context menu: Git, with its groups in its order, of the commands
Cerebro has. They act on the active editor's file, as Git → Current File's do.

- **Its items:** Annotate with Git Blame, Show Diff, Compare with Revision…, Compare with Branch or
  Tag…, Show History (`Git.FileActions`); Resolve Conflicts…; then `GitRepositoryActions`: Push…,
  Pull…, Fetch; Merge…, Commit Merge and Abort Merge (while merging), Rebase…, the Rebase menu;
  Branches…, New Branch…, New Tag…, Reset HEAD…; Stash Changes…, Unstash Changes…; Manage
  Remotes…; Abort Revert, Abort Cherry-Pick, Continue Cherry-Pick (while under way).
- **When:** while the active worktree is a git repository with a host, as IntelliJ's `GitMenu`
  shows only for files under Git (it asks of the files; here, of the worktree). Not in a browser.
- **Where:** after Local History. IntelliJ's `VersionControlsGroup`, which holds its VCS's
  submenu (`VcsFileGroupPopup`), comes right after Open In (`SplitRevealGroup`) in the editor's
  menu (`EditorLangPopupMenu`), a tab's (`EditorTabPopupMenuEx`) and the Project view's
  (`ProjectViewPopupMenu`), as Cerebro's does (read 2026-11-16; before, a choice). Labelled "Git",
  without a mnemonic (not read).
- **The editor tab's menu** (added 2026-11-16) has it too, after its Local History, as IntelliJ's
  `EditorTabPopupMenuEx` has `VersionControlsGroup` (read from its source). From there, the file
  actions act on that tab's file, which needn't be the active one; by a key, on the active
  editor's, as before. Annotate does too.
- **Rollback…** (added 2026-11-16), after Show History, as IntelliJ's `ChangesView.Revert`
  (`RollbackAction`, read from its source): for the editor's file, a tab's, or the Project view's
  file or folder, the changes under it (where a renamed file was, too), else, where it has none,
  all the worktree's, in the Commit window's Rollback Changes dialog. It's off where the Commit
  window knows of no change (IntelliJ's `hasReversibleFiles`); else it reads them as it runs. A
  difference: IntelliJ's dialog has a checkbox for each file, so "all of them" can be cut down
  there; Cerebro's lists them, and rolls them all back (as its Commit window's Rollback does).
- **Show Current Revision** (added 2026-11-16), after Show History, as IntelliJ's
  `Show.Current.Revision` (`ShowBaseRevisionAction`, read from its source): the file's last commit
  in IntelliJ's words (`current.version.text`): the file's name, "Current version is {hash}.",
  "Modified by {author}", the date as the Log's, and the message. On when Show Diff is. Where the
  file's editor has the keyboard, it's a hint at the caret, as IntelliJ's `showInBestPositionFor`;
  from the Project view or a tab's menu, it's centred in the window
  (`showCenteredInCurrentWindow`), until a click elsewhere or Escape. Claude's choices, open to
  change:
  - It looks like the editor's other hints (the app's tooltips); IntelliJ's has the notification
    background (`NOTIFICATION_BACKGROUND`), not measured.
  - The message keeps its lines. IntelliJ's formats it as HTML with links to issues
    (`IssueLinkHtmlRenderer`), which Cerebro has no setting for.
  - The centred one's text can be selected and copied (the hint's, as the editor's other hints,
    can't). IntelliJ's is an editor pane, so it can be too (a claim: not tried).
- **Commit File…** (added 2026-11-16), first in the submenu, as IntelliJ's `CheckinFiles`
  (`CommonCheckinFilesAction`, read from its source), in its non-modal commit (its default): the
  documents saved, the Commit window shows with only the tracked changes of the file, or under the
  folder, going into the commit (`getIncludedChanges`, `setCommitState` with `force`), the message
  field taking the keyboard as Commit's does. For a folder it's "Commit Directory…"
  (`action.name.checkin.directory`). It's on for a folder, and for a file that isn't unchanged or
  ignored (`isActionEnabled`). That includes an untracked file, which it puts nothing in for, as
  IntelliJ's (only the Commit window's own selection gives it untracked files).
- **Add** (added 2026-11-16), after Commit File…, as IntelliJ's `Git.Add`
  (`ScheduleForAdditionWithIgnoredFilesConfirmationAction`, read from its source): the file, or the
  untracked files under the Project view's folder (`getUnversionedDescendantsRecursively`), added
  to git; what's tracked isn't staged. On for an untracked file and for any folder, as git's
  folders aren't versioned (`isFileUnversioned`). Its key is Add to VCS's, Ctrl+Alt+A (Cmd+Alt+A on
  macOS), as IntelliJ's `use-shortcut-of`; Emacs keeps it beside Method Up, as IntelliJ's Emacs
  keymap does. A failure says so in a dialog titled "Failed to Add Files", IntelliJ's
  `error.adding.files.title`. Claude's choice, open to change: an ignored file isn't offered, where
  IntelliJ asks whether to add it ("Add Ignored File"), as the Commit window doesn't list ignored
  files.
- **Add to .gitignore** (added 2026-11-16), after Add, as IntelliJ's `Git.Ignore.File`
  (`GitIgnoreFileActionGroup`, read from its source): a submenu, there while Add would add
  something, but not for the worktree's root folder (`getCommonIgnoreFileRoot`). Its items:
  - each .gitignore in the file's folder or above it, up to the worktree's root, named by its path
    (since 2026-12-23, approved by Ido; `IgnoreFileActionGroup.findSuitableIgnoreFiles`). Before,
    only the worktree's was offered;
  - where there's none, "Add to .gitignore": the worktree's, created once asked ("Create .gitignore
    file in …?", IntelliJ's `CreateNewIgnoreFileAction`);
  - ".git/info/exclude", the repository's, which a linked worktree shares with its main one
    (`AddToGitExcludeAction`).

  Each adds the file's path from the ignore file's folder (the exclude file's, from the worktree's
  root), with a leading `/` (a folder's ends in `/`:
  `buildIgnoreEntryContent`, `ignoreUnderDirectory`), on a line of its own at the end, saves it,
  and opens the ignore file, as IntelliJ's `writeIgnoreFileEntries`. Claude's choices, open to
  change:
  - The nearest .gitignore comes first; IntelliJ's are in no order (a hash set).
  - As in IntelliJ, the worktree's isn't offered to be created where a folder's own .gitignore is
    listed.
  - They're looked for as the menu opens, one check for each folder above the file; until that
    answers, only .git/info/exclude is listed.
  - A failure says so in a dialog ("Couldn’t Add to .gitignore"); IntelliJ shows none.

- **Not here, as in IntelliJ** (read from its source): two of `Git.ContextMenu`'s items never show
  in this submenu.
  - Rollback File… (`ChangesView.RevertFiles`, `RollbackFilesAction`) shows only in the Commit
    window's tree (`ChangesListView.DATA_KEY`).
  - Revert Resolved (`Git.RevertResolved`) shows for files whose conflicts were resolved, which
    IntelliJ tracks only with its non-modal merge on (`GitResolvedMergeConflictsFilesHolder`). That's
    off by default: `vcs.non.modal.merge.enabled=false` in `registry.properties`.
- **Show History for Selection** (added 2026-11-16), after Show History: decision "Git → Current
  File → Show History for Selection".
- **Not yet,** as Cerebro doesn't have them: the staging area's, Clone….

## A Markdown file's preview (2026-11-13)

Ido (2026-11-12): "create a markdown preview feature similar to intellij, allowing the user to
choose between the "code" the "view" or a side by side display of both". From IntelliJ's source
(`TextEditorWithPreview`, `MarkdownEditorWithPreview`, `ChangePreviewLayoutAction`, IdeBundle's
`tab.title.*`).

- **Three layouts, IntelliJ's:** Editor, Editor and Preview, and Preview. Editor and Preview is
  the default, side by side, as IntelliJ's Markdown editor opens. Each tab keeps its own layout,
  and a new tab takes the last one chosen. That's kept between runs, one for every repository, as
  IntelliJ keeps the last layout (`PropertiesComponent`).
- **Choosing Editor and Preview again turns the split round,** from side by side to one above the
  other and back, as IntelliJ's `ChangePreviewLayoutAction` does. The direction is kept for every
  file, as IntelliJ's Markdown setting is.
- **The split is dragged,** its share kept for every file, as IntelliJ's one splitter proportion;
  it starts at halves.
- **The buttons are at the tab bar's end,** for the active tab, where IntelliJ's new UI shows an
  editor's tab actions (`getTabActions`, while tabs are shown). Pressed shows the one in use. Their
  icons are drawn after IntelliJ's (a claim: not its drawings). `ui-layout`'s editor area takes a
  tab's actions (`tabActions`) for them.
- **Keys:** VS Code's keymaps have Ctrl+Shift+V for Preview and Ctrl+K V for Editor and Preview
  (Cmd on macOS), as IntelliJ's files for them have; the others have none, as IntelliJ's.
- **The preview is drawn by Cerebro, not a browser page:** the Markdown as DOM nodes from
  `@lezer/markdown`'s tree with GitHub's extensions (tables, strikethrough, task lists, bare
  links). Quick Documentation's drawing (decision "Quick Documentation") moved to `markdown.ts` and
  serves both. HTML in the file shows as text, so a file can't put markup or scripts in the page.
  Code blocks take the editor's colours: its highlight style's rules, as classes of the preview's
  own (style-mod, which CodeMirror uses, isn't a dependency of ours). It's drawn again as the text
  changes, unsaved too. **Claude's, open to change:** its look (GitHub-like spacing in the theme's
  colours), not measured from IntelliJ's stylesheet.
- **The preview follows the editor's scrolling,** as IntelliJ's auto-scroll (on to start with;
  `MarkdownEditorWithPreview`'s visible area listener scrolls it to the editor's top line): the
  block drawn from the top line at the preview's top, or as far into it as the line is into the
  block's lines (Claude's, open to change; IntelliJ's page finds the element by its source
  offset).
- **Images** (added 2026-11-13): the file's own, by a path relative to it, read through the host
  once per tab and shown as `data:` URLs (the page's policy allows no other), SVG too, which an
  image can't run scripts from; a `data:` image as it is. Until an image comes, and where it can't
  be read, its words show. A path that starts with `/` is from the root of the worktree the file is
  in (added 2026-12-23), as GitHub reads one. **Not yet:** images on the web (the page's policy
  allows none).
- **Links** (added 2026-11-13): a press on one opens the file it names, by a path relative to the
  Markdown file or, starting with `/`, to its worktree's root, in a tab; `#heading` goes to that heading of the page, by
  GitHub's anchor (lower case, punctuation dropped, spaces as hyphens). Claude's choice, open to
  change: every link shows the pointer. A web one (`http:`, `https:`) opens its page in the
  system's browser (added 2026-11-16), as Quick Documentation's (decision "Quick Documentation").
  A link's definition (`[x]: https://x.y`) draws nothing, as on GitHub. A link that names it
  (`[text][x]`, `[x]`) goes to its address, in any case, and a reference nothing defines is the text
  it is, as CommonMark has both (fixed 2026-12-22: each was drawn as a link that went nowhere, "Ctrl+[
  and Ctrl+]" too). Another Markdown file's anchor (`guide.md#setup`) opens that file with its
  preview at the heading (added 2026-12-23); where it shows only its editor, at the heading's line in the
  text (added 2026-12-24).
- **Not yet:** IntelliJ's setting to turn the auto-scroll off; HTML drawn;
  IntelliJ's Find Action names ("View as Editor"…); its Split Layout menu.

## A tool window's shortcut activates it (2026-11-12)

From the backlog: after Alt+9, the Project tree still had the keyboard.

- **As IntelliJ's ActivateToolWindowAction** (from its source): a tool window's shortcut (Alt+1,
  Alt+9, Alt+F12...) and its View → Tool Windows item show the window and give its content the
  keyboard, unless the window has it already. Then they hide it, and the editor's tab takes the
  keyboard back. Before, they toggled the window, the focus staying where it was.
- **What takes the keyboard:** what the window's content marks `data-focus-first` holds, else the
  first thing in it that takes the focus and isn't disabled, not the header's buttons. The Log
  marks its commits, as IntelliJ focuses its commits table. The Switcher's chosen window takes it
  the same way (`focusToolWindow`, `ui-layout`); before, it took the first focusable element, a
  disabled toolbar button in the Git window since its branches got a toolbar.
- **Claude's, open to change:** whether "the window has the keyboard" counts what last had it
  before a menu took it (Edit's `target()`), so the View menu's item hides a window focused before
  the menu opened, as the shortcut does.
- **Not yet:** each window's own preferred element beyond the Log's (IntelliJ asks each content
  for its preferred focus).

## Edit → Duplicate Line or Selection (2026-11-12)

The editor's Ctrl+D, which comes before Show Diff's: IntelliJ binds both to Ctrl+D (`$default`),
and in the editor its editor action takes the key. From Show Diff's Not yet (its shortcut).

- **As IntelliJ's** `EditorDuplicate` (`DuplicateAction`, read in its source): the selection put
  again right after it, the copy selected; without one, the caret's line put again below it, the
  caret in the copy at its column. In the Edit menu, after Find (IntelliJ's `EditSmartGroup`), as
  IntelliJ names it, with no mnemonic; Undo says "Undo Duplicate Line or Selection".
- **On in a code editor that can be changed,** the one that last had the focus, as Edit's other
  commands act on it; off in a read-only one, and elsewhere, so the key goes to the next command
  bound to it (the Commit window's Show Diff, say). Its keys come first in each keymap.
- **Its keys,** from IntelliJ's keymap files: Ctrl+D (Cmd+D on macOS, and in Visual Studio's,
  which keep their parents'); NetBeans' Ctrl+Shift+Down and Up besides; Sublime Text's
  Ctrl+Shift+D (Cmd+Shift+D); Emacs's Meta+D; none in Eclipse's. VS Code's is its Copy Line Down,
  Shift+Alt+Down from its shortcut sheets (its nearest, Claude's choice, open to change).
- **Claims and differences:** Cerebro's editor has one caret, so it's done at that one; IntelliJ
  does it at each. A line in a fold is copied alone; IntelliJ copies the fold's lines with it.
- **Duplicate Entire Lines,** as IntelliJ's `EditorDuplicateLines` (`DuplicateLinesAction` and
  `DuplicateAction.duplicateLinesRange`, read in its source): the whole lines a selection touches
  put again below them, the copy selected with its line break (none after the document's last
  line); a selection ending at a line's start leaves that line out. Without a selection, the
  caret's line, as Duplicate Line or Selection. In Find Action only: IntelliJ puts it in no menu,
  and none of the keymap files in its platform binds it (searched: the 10 in
  platform/platform-resources). Undo says "Undo Duplicate Entire Lines".
  - **A difference:** IntelliJ leaves the caret at its column in the copy, inside the selection;
    CodeMirror's caret is a selection's end, so it's at the copy's end on the side it was on.
- **Sort Lines and Reverse Lines** (added 2026-12-24), after it in the Edit menu, on no key, as
  WebStorm's (from memory, a claim): each selection's whole lines, or the whole text without one. Claude's
  choices, open to change: sorted with A and a together, digits by digit, not as numbers; one ending at a
  line's start leaves that line out.

## Comment with Line Comment and Block Comment (2026-11-13)

IntelliJ's Code → Comment with Line Comment and Comment with Block Comment, from its source
(`CommentByLineCommentHandler`, `CommentByBlockCommentHandler`). Before, CodeMirror's own keys did
them (its `defaultKeymap`: Mod-/ and Alt-A), the same in every keymap. The comment's tokens are
the ones the file's language gives CodeMirror (`commentTokens`): none in JSON, so nothing happens.

- **Line Comment:** CodeMirror's toggle of the lines' comments (`// ` at the lines' least indent),
  then, as IntelliJ's with no selection, the caret goes a line down, at its column (its advanced
  setting `editor.comment.line.caret.down`, on to start with); not from the last line, and on a
  blank line it stays after the comment started there (`PUT_AT_COMMENT_START`). **Claims and
  differences:** where IntelliJ puts the comment and its space is each language's code style
  (`LINE_COMMENT_AT_FIRST_COLUMN`, `LINE_COMMENT_ADD_SPACE`); here it's CodeMirror's for all.
  IntelliJ comments a blank line only when the command before wasn't this one.
- **Block Comment,** as IntelliJ's with its defaults (`BLOCK_COMMENT_ADD_SPACE` off,
  `BLOCK_COMMENT_AT_FIRST_COLUMN` on):
  - No selection: `/**/` at the caret, the caret inside; in a comment, the comment taken away.
  - A selection: put in a comment, `/*` and `*/` with no spaces, the comment selected; whole
    lines get the tokens on lines of their own. A selection holding an end of a comment takes
    that comment away (its tokens' lines too, where they're on their own); one inside a comment,
    holding neither end, changes nothing (IntelliJ warns that it'd break the comment: not shown
    here). The comment's found by the syntax tree's node, the language's.
  - **A difference:** IntelliJ's caret stays by its text inside the selection; CodeMirror's caret
    is a selection's end, so it's at the end it was on.
- **Undo** says "Undo Comment with Line Comment" or "Undo Comment with Block Comment".
- **Their keys,** from IntelliJ's keymap files (the numeric keypad's `DIVIDE` left out, as the
  other keypad keys): Ctrl+/ and Ctrl+Shift+/ (`$default`); on macOS Cmd+/, and Cmd+Alt+/ and
  Ctrl+Shift+/ (and in macOS System Shortcuts'); IntelliJ Classic's block, Ctrl+Shift+/ and
  Cmd+Shift+/; Eclipse's block on macOS, Cmd+Shift+/; Emacs's line, Alt+;; NetBeans' line, Ctrl+/
  and Ctrl+Shift+C; Visual Studio's line, Ctrl+Alt+/ and Ctrl+K C (Cmd on macOS), and its block on
  macOS, Ctrl+Cmd+/. VS Code's block is Shift+Alt+A, from its Windows and macOS shortcut sheets;
  its line, Ctrl+/ (Cmd+/), is IntelliJ's.
- **Measured in the app:** Playwright's `Control+Shift+/` sends `/` with Shift held, which
  CodeMirror reads as Ctrl+/ (a character key's Shift is in the character); a US keyboard's `?`
  is Ctrl+Shift+/. **Claim:** that Chrome sends `?` from a real keyboard (not measured here).
- **In the Code menu** and Find Action since "The editor's actions as commands" (2026-11-16).

## Move Line Up and Down (2026-11-13)

IntelliJ's Code → Move Line Up and Move Line Down (`MoveLineUp`, `MoveLineDown`), which CodeMirror
had done on Alt+Up and Down until its keys were kept to its basic editing (decision "Editing and
saving").

- **What they do:** CodeMirror's `moveLineUp` and `moveLineDown`: the caret's line, or the lines a
  selection touches, swapped with the line above or below, the caret or selection with them; a
  line a selection ends at the start of is left out, as IntelliJ's; nothing at the document's
  first or last line, where the key goes on. Undo says "Undo Move Line Up" or "Move Line Down".
- **Their keys,** from IntelliJ's keymap files: Alt+Shift+Up and Down (`$default`, and macOS's,
  NetBeans'); none in Eclipse's and Visual Studio's, which take them away; Sublime Text's
  Ctrl+Shift+Up and Down (Ctrl+Cmd on macOS). VS Code's are Alt+Up and Down, from its shortcut
  sheets.
- **Claims and differences:** a fold's lines aren't moved as one, where IntelliJ's moves over a
  folded region whole (not checked against its source).
- **Delete Line** (added 2026-11-13), IntelliJ's `EditorDeleteLine` (`DeleteLineAction`, read
  from its source), which CodeMirror had done on Ctrl+Shift+K: CodeMirror's `deleteLine`, which
  does as IntelliJ's: the caret's line, or the lines a selection touches (not one it ends at the
  start of), gone with a line break, the caret at its column on the line that takes their place.
  Undo says "Undo Delete Line". Its keys, from IntelliJ's keymap files: Ctrl+Y (`$default`),
  Cmd+Backspace on macOS; Eclipse's Ctrl+D (Cmd+D), NetBeans' Ctrl+E, Sublime Text's Ctrl+Shift+K,
  Visual Studio's Ctrl+L and Ctrl+Shift+L (Cmd+Shift+L on macOS); none in Emacs's. VS Code's
  Ctrl+Shift+K (Cmd+Shift+K), from its shortcut sheets. Each keymap whose Redo is Ctrl+Y gives it
  another key.
- **Start New Line** (added 2026-11-13), IntelliJ's `EditorStartNewLine`, which CodeMirror had
  done on Ctrl+Enter: an indented line after the caret's, wherever the caret is in it, the caret on
  it (CodeMirror's `insertBlankLine`). Undo says "Undo Start New Line". Its keys: Shift+Enter
  (`$default`, macOS's); Sublime Text's Ctrl+Enter (Cmd+Enter); VS Code's Insert Line Below,
  Ctrl+Enter (Cmd+Enter), from its sheets.
- **Start New Line Before Current** (added 2026-11-13), IntelliJ's `EditorStartNewLineBefore`
  (`StartNewLineBeforeAction`, read from its source), which CodeMirror hasn't: IntelliJ's Enter at
  the start of the caret's line, then the caret to the blank line's end, its indent (IntelliJ's
  smart End). The indent is the one the language gives that line (inside a block before its `}`),
  else the caret's line's own white space. Undo says "Undo Start New Line Before Current". Its
  keys, from IntelliJ's keymap files: Ctrl+Alt+Enter (`$default`; Cmd+Alt+Enter on macOS); Sublime
  Text's Ctrl+Shift+Enter (Cmd+Shift+Enter); Visual Studio's Ctrl+Enter (Cmd+Enter); VS Code's
  Insert Line Above, Ctrl+Shift+Enter (Cmd+Shift+Enter), from its sheets.
- **Split Line** (added 2026-11-14), IntelliJ's `EditorSplitLine` (`SplitLineAction`, read from
  its source), which CodeMirror hasn't: Enter with the caret left where it was. The text after the
  caret, without its leading white space, goes to a new line at the indent the language gives it
  (else the caret's line's own). With only white space before the caret, that white space goes on
  a line of its own above instead, the caret at its end, as IntelliJ's. Undo says "Undo Split
  Line". Its keys, from IntelliJ's keymap files: Ctrl+Enter (`$default`; Cmd+Enter on macOS);
  Emacs's Ctrl+O; macOS System Shortcuts' Ctrl+O and Ctrl+Enter; Sublime Text's Shift+Enter; none
  in Visual Studio's. VS Code has none: its sheets give Ctrl+Enter (Cmd+Enter) to Insert Line Below,
  which the key inherited from `$default` would take (Claude's choice, open to change).
- **Move Caret to Matching Brace** (added 2026-11-13), IntelliJ's `EditorMatchBrace`, which
  CodeMirror had done on Ctrl+Shift+\\: from a bracket at the caret to the one it pairs with
  (CodeMirror's `cursorMatchingBracket`), in a read-only editor too. Its keys: Ctrl+Shift+M
  (`$default`), Ctrl+M on macOS; Eclipse's Ctrl+Shift+P, Sublime Text's Ctrl+M, Visual Studio's
  Ctrl+] (Cmd+] on macOS), none in NetBeans'; VS Code's Jump to Matching Bracket,
  Ctrl+Shift+\\ (Cmd+Shift+\\), from its sheets. **Claim:** IntelliJ's also goes from inside a
  pair to its brace (not checked against its source); CodeMirror's needs the caret at a bracket.
- **The braces at the caret are marked** (added 2026-12-23), with the one each pairs with, and one
  without a pair otherwise, as IntelliJ's Highlight matched brace: CodeMirror's `bracketMatching`, in
  the editor, diffs and merges alike, HTML's tags too. **Claims:** the colours, and that the brace
  before the caret goes first. Not yet: IntelliJ's Highlight current scope.
- **Extend Selection and Shrink Selection** (added 2026-11-13), IntelliJ's `EditorSelectWord` and
  `EditorUnSelectWord`, which CodeMirror's Ctrl+I came near (its `selectParentSyntax`): the word
  at the caret, then each larger piece of code around the selection, as the language's syntax tree
  has them, a bracketed piece's contents (without white space at their ends) before the piece with
  its brackets; then the whole text. Shrink goes back through the selections Extend grew from; any
  other change of the selection or the text forgets them. In a read-only editor too. Their keys,
  from IntelliJ's keymap files: Ctrl+W and Ctrl+Shift+W (`$default`), Alt+Up and Alt+Down on
  macOS; Eclipse's Alt+Shift+Up and Down (Ctrl+Shift on macOS); Emacs's Ctrl+Alt+W; NetBeans'
  Alt+Shift+. and Alt+Shift+,; Sublime Text's four (Ctrl+Shift+Space, A, J, M; Cmd on macOS but
  M), no Shrink; Visual Studio's Alt+Shift+=, Ctrl+Alt+Right and Ctrl+W, and their Shrink's (Cmd+Alt
  on macOS). VS Code's Expand and Shrink Selection, Shift+Alt+Right and Left (Ctrl+Shift+Cmd on
  macOS), from its sheets.
  - **Claims and differences** (IntelliJ's selectioners per language aren't read): IntelliJ also
    stops at a word's camel-case parts, a string's contents, whole lines and a comment; Shrink of a
    selection Extend didn't make does nothing here, where IntelliJ works out the smaller one.
- **Commands that go by the syntax tree have it finished first** (added 2026-12-23, `parsed.ts`):
  CodeMirror gives each state's parse 20 ms and leaves the rest for later, so on a busy machine or
  in a long file the tree could end part way. Extend Selection then took a block without its `}`
  (seen in a test run, and measured with the parse cut short); the Code Block moves, Toggle Case,
  the comments, Move Statement and the new lines' indents went wrong the same way. They now wait
  up to 200 ms for the rest. `ensureSyntaxTree` alone isn't enough: the state it's asked with keeps
  the tree it had (measured), so what Move Statement did before had no effect.
  - **Not yet:** a file's detected indent still goes by what's parsed as it opens, so a comment's
    lines past that can count; waiting there would hold up opening a long file.
- **Join Lines** (added 2026-11-13), IntelliJ's `EditorJoinLines` (`JoinLinesHandler`, read from
  its source), which CodeMirror hasn't: the caret's line and the next, or the lines a selection
  touches (not one it ends at the start of; none for a selection in one line, as IntelliJ counts
  them), made one, each line break with the white space around it made one space, none where the
  next line is blank. The caret goes where the first join was; a selection stays. Undo says "Undo
  Join Lines". Its keys: Ctrl+Shift+J (`$default`, and on macOS); Sublime Text's Ctrl+J (Cmd+J).
  **Differences:** IntelliJ's languages join their own ways first (a line comment joined into
  code becomes a block comment, strings are merged), and its formatter chooses the space.
- **Toggle Case** (added 2026-11-13), IntelliJ's `EditorToggleCase` (`ToggleCaseAction`, read from
  its source): the selection, or the word at the caret, made lower case where it has an upper-case
  letter and upper case where it hasn't; a string's escapes (`\n`, the syntax tree's `Escape`
  nodes, for IntelliJ's `VALID_STRING_ESCAPE_TOKEN`) kept as they are. The text changed is
  selected. IntelliJ's caret stays where it was inside the word; CodeMirror's caret is a
  selection's end, so it's at the word's end (Claude's choice, open to change). Undo says "Undo
  Toggle Case". Its keys, from IntelliJ's keymap files: Ctrl+Shift+U (`$default`; Cmd+Shift+U on
  macOS); Eclipse's Ctrl+Shift+U, X and Y (Cmd+Shift+X and Y on macOS); NetBeans' Ctrl+U S;
  Sublime Text's Ctrl+K Ctrl+U and Ctrl+K Ctrl+L (Cmd on macOS).
  - **Claim:** on Linux, an input method (IBus) can take Ctrl+Shift+U for typing a Unicode
    character before the app sees it; not measured (the QA ran under xvfb, with none).
- **Scroll Up and Scroll Down** (added 2026-11-13), IntelliJ's `EditorScrollUp` and
  `EditorScrollDown` (`ScrollUpAction`, `EditorActionUtil.scrollRelatively` with `moveCaret` off,
  read from its source), which CodeMirror hasn't: the text scrolled one line's height, the caret
  left where it is, even off screen; in a read-only editor too. Their keys, from IntelliJ's keymap
  files: Ctrl+Up and Ctrl+Down (`$default`; Cmd in IntelliJ's classic macOS keymap, none in its
  macOS one); none in Emacs; Sublime Text's Ctrl+Alt+Up and Down on macOS; VS Code's Scroll Line
  Up and Down, Ctrl+Up and Down (Ctrl+PageUp and PageDown on macOS), from its sheets. **Difference:**
  IntelliJ's scroll is animated (its smooth scrolling); this one jumps.
- **Increase and Decrease Font Size in All Editors** (added 2026-11-14), IntelliJ's
  `EditorIncreaseFontSizeGlobal` and `EditorDecreaseFontSizeGlobal` (`ChangeEditorFontSizeAction`,
  read from its source): the editors' font size (the `editor.fontSize` setting) a point larger or
  smaller, from 8 to 72 as IntelliJ's, saved as the global setting. Each needs an editor with the
  focus, a read-only one too. Their keys, from IntelliJ's keymap files: Alt+Shift+. and Alt+Shift+,
  (`$default`); Ctrl+Shift+. and Ctrl+Shift+, on macOS; Eclipse's Ctrl+= and Ctrl+- (Cmd on macOS),
  where the editor's fold and unfold take them first, as they share them in IntelliJ's Eclipse
  keymap; macOS System Shortcuts' Cmd+Shift+= and Cmd+Shift+-; none in Emacs's, NetBeans' or Visual
  Studio's. Sublime Text's keymap gives its keys to the actions for one editor, which Cerebro hasn't
  yet, so it inherits IntelliJ's.
- **Scroll to Center, and Move Caret to Page Top and Bottom** (added 2026-11-14), IntelliJ's
  `EditorScrollToCenter` (`ScrollToCenterAction`) and `EditorMoveToPageTop`, `EditorMoveToPageBottom`
  and their `WithSelection` forms (`EditorActionUtil.moveCaretPageTop` and `moveCaretPageBottom`),
  read from its source; CodeMirror has none of them. Scroll to Center scrolls the caret's line to
  the middle. Page Top moves the caret to the first line in view, or the next one where the first
  is cut off and the next starts in view, as IntelliJ's; Page Bottom to the line at the view's
  bottom less a line's height. The caret keeps its column where the line is long enough; the With
  Selection ones select from where the selection started. In a read-only editor too. Their keys,
  from IntelliJ's keymap files: Ctrl+M, Ctrl+PageUp and PageDown, with Shift to select (`$default`);
  on macOS Ctrl+L, and Cmd for the page keys; none for Scroll to Center in its classic macOS
  keymap or NetBeans'; Emacs's Ctrl+L; Sublime Text's Ctrl+K Ctrl+C (Ctrl+L and Cmd+K Cmd+C on
  macOS), and no page keys; Visual Studio's Ctrl+M C and Ctrl+M Ctrl+C, and on macOS Cmd+Shift+Up
  and Down to select; NetBeans' Alt+Shift+Home and End; no page keys in Eclipse's.
  **Difference:** IntelliJ's go by visual lines (a wrapped line's rows); these by whole lines.
- **Move Caret to Code Block Start and End** (added 2026-11-16), IntelliJ's `EditorCodeBlockStart`
  and `EditorCodeBlockEnd` and their `WithSelection` forms (`CodeBlockUtil`, read from its source),
  which CodeMirror hasn't. With the caret on an indent guide (its column the guide's,
  `getCaretIndentGuide`), to where the guide comes down from or stops, at its column; Start from
  the guide's own first line goes by the braces. Elsewhere by the structural braces: Start back to
  just after the `{` the caret is in, or from just after a `}` to before its `{`; End on to just
  before the `}` the caret is in, or from just before a `{` to after its `}`. The syntax tree's
  tokens, so a brace in a string or a comment isn't one. The guides are computed as IntelliJ's
  (`IndentGuides`, `IndentGuideCalculator`: a blank or commented line takes the indent around it),
  as its editor does with guides shown, its default, though Cerebro's editor doesn't draw them. A
  place for Back. With no block, the caret stays (End drops the selection, as IntelliJ's). Each
  caret moves. They're in no menu, as IntelliJ's. In a read-only editor too.
  - Which braces are structural: JSON's braces and brackets (`JsonBraceMatcher`, read); the other
    languages' braces, a claim (JavaScript's and CSS's matchers aren't in IntelliJ's open source).
    A language's own `CodeBlockProvider` or `CodeBlockSupportHandler` isn't followed (none read
    for these languages).
  - Keys, from IntelliJ's keymap files: Ctrl+[ and Ctrl+], with Shift to select (`$default`); on
    macOS Cmd+Alt+[ and ], with Shift; Emacs adds Ctrl+Alt+[ and ]; Eclipse's End is Ctrl+] (on
    macOS also Ctrl+Shift+P); Visual Studio's Start is Alt+Shift+[, its End none, and Ctrl+Alt+Shift+[
    and ] to select; none in Sublime Text's (on macOS, only the Selection ones, its parent's).
    VS Code's keymap leaves out the keys its Fold and Unfold have (Ctrl+Shift+[ and ], Cmd+Alt+[ and
    ] on macOS), as it does Next Method's.
- **Cyclic Expand Word** (added 2026-11-13), IntelliJ's `HippieCompletion` and
  `HippieBackwardCompletion` (`HippieWordCompletionHandler`, read from its source), which
  CodeMirror hasn't: the word before the caret completed with another of the text's that starts
  with it and is longer, the part before the caret replaced. Forward (Alt+/) offers the nearest
  word before the caret first, then further back; backward (Alt+Shift+/) the nearest after it, then
  further on; each a side once, its occurrence nearest the caret, and never the word at the caret.
  Past the last, the word as it was typed, and the next press starts over. Any other change of the
  text or the caret ends it. It takes the key even with nothing to offer, as IntelliJ's, so a key
  it shares with a command elsewhere (NetBeans' Ctrl+K, Commit's) doesn't go on to that. Undo says
  "Undo Cyclic Expand Word". Its keys, from IntelliJ's keymap files: Alt+/ and Alt+Shift+/
  (`$default`, and on macOS); Eclipse's Ctrl+. on macOS, no backward; NetBeans' Ctrl+Shift+K and
  Ctrl+K; Visual Studio's no backward. Emacs has none: its own Alt+/ is Code Completion, which the
  key inherited from `$default` would take (Claude's choice, open to change).
  - **Differences:** IntelliJ's matches by camel humps (`gE` for `getElement`), takes `-` and `*`
    inside a token as a word's (`font-size` in CSS), looks in the other open editors once this one
    has no more words, and highlights the word it took; here a word starts with what was typed,
    is made of letters, digits, `_` and `$`, and comes from this editor only.
- **The editor's actions' changes are named through one piece** (`command-change.ts`): a
  CodeMirror command's transaction, made again with the app's user event, as Comment with Line
  Comment's.
- **Move Statement Up and Down** (added 2026-11-16), IntelliJ's `MoveStatementUp` and
  `MoveStatementDown` (`MoveStatementHandler`, `MoverWrapper`, read from its source), which WebStorm
  has: the whole statements the caret's line or a selection's lines touch, swapped with what's
  beyond them, then indented again where they land, as IntelliJ's (`indentTarget`). Undo says
  "Undo Move Statement Up" or "Down". In the Code menu before Move Line, as IntelliJ's `CodeMenu`.
  - **JavaScript and TypeScript:** IntelliJ asks each language's mover, and JavaScript's isn't in
    its open source, so theirs is a port of Java's (`JavaStatementMover`, `JavaDeclarationMover`,
    read) over CodeMirror's syntax tree. That WebStorm's does the same is a claim. A statement goes
    to the next line a statement or a block's `}` starts on: into a block from its `{` line, out of
    it past its `}`, into an `else`; past a blank line at a time. It never leaves its function or
    class, or enters another: then nothing moves. A neighbour that holds a function or a class (not
    in a block of its own) is passed whole, as Java passes a statement holding an anonymous class.
    A function, class or member moves whole from its first or last line, a blank line between it
    and the next staying between, and past one of two or more at a time (Java's code style keeps
    one; here one, Claude's choice, open to change). A `/** … */` comment just above a statement
    goes with it, as Java's doc comment is part of its member; a plain one stays. Lines that are
    part of one statement (an argument's in a call over several lines) move as lines, as IntelliJ's
    `LineMover` does when no mover takes them.
  - **CSS, SCSS, Less, Sass and Python** (added 2026-12-25; Claude's, open to change): a rule, a
    declaration or a Python statement moves whole past the next in the same block, and stays in it,
    the blank lines between staying where they are; those that share a line move together. Not read
    from IntelliJ. **Not yet:** a Python statement out of its `if` or `for`, or into one.
  - **JSON** (added 2026-11-16): a port of IntelliJ's `JsonLineMover`, checked against its own
    tests' files (`json/backend/tests/testData/mover`, each one a test here). Lines move as Move
    Line's, grown to the whole properties or values they start and end in. The commas are then put
    right: one added after what's now followed by something, one taken off what's now last in its
    object or array. A property goes into an object or array from its `{` or `}` line, and out of
    one past it, but never past the file's own braces. Unlike IntelliJ's code as read, no comma is
    put on a blank line passed (Claude's choice, open to change; not measured in IntelliJ).
    JSON's grammar here has no comments, so a comment's line moves as a line with its commas
    untouched. Not yet: IntelliJ's moving a run of line comments together.
  - **YAML** (added 2026-11-16), as IntelliJ's `YAMLStatementMover`, read from its source and
    checked against its tests (`YAMLStatementMoverTest`, each one a test here). The pairs of a
    block mapping, or the items of a block sequence, that the lines (or the selection) start and
    end in move whole, past the element beside them. Their indent is left as it is
    (`indentTarget` off). Where nothing's beside them, IntelliJ's `LineMover` takes over: the lines
    past the next, indented again, and none past the first or last line. Lezer's tree isn't
    IntelliJ's: a sequence item's `-` comes before its item, so the two are taken together. A
    comment at a line's end comes after its pair, so it moves with it. A comment's own line moves
    past the element beside it, as IntelliJ counts a comment as an element.
  - **HTML** (added 2026-11-16), as IntelliJ's `XmlMover`, read from its source and checked
    against its tests (`XmlMoverTest`'s HTML ones, each a test here). An attribute on lines of its
    own moves past the next, but not before the tag's name nor into its content. Else the tags,
    comments and lines of text the lines start and end in move whole, past the one beside them, or
    into a tag beside them whose content has lines of its own and could hold them, or out of their
    tag past its first or last line. The file's only root tag doesn't move, nor anything when the
    place it would go cuts another tag in two. Elsewhere (a doctype, a blank line), IntelliJ's
    `LineMover` moves the lines. Lezer's tree is read as IntelliJ's: an element as a tag, its start
    and closing tags' parts its own, text as words and the spaces between them. Claude's choices,
    open to change:
    - Whether a tag could hold another is IntelliJ's HTML schema's answer (`TagNameVariantCollector`);
      here it's a table of the HTML standard's content models (a list's items, a table's parts, a
      paragraph holding no blocks). A claim: written from the standard, not checked against
      IntelliJ's schema.
    - In a script's or a style's code, the lines move. IntelliJ's leaves that code to its
      language's mover (a claim: not read through).
    - One of IntelliJ's tests fails here, from a bug in Lezer's HTML (1.3.13, measured): it reads
      a tag's name without its digits, so `<h2>` doesn't close a `<p>` left open, as its own
      rules say it does, and the heading moves inside the paragraph's indent. The test is kept,
      expected to fail, so it says when Lezer is fixed (backlog, "Known gaps").
    - XML isn't a language in Cerebro yet, so `XmlMoverTest`'s XML cases aren't run.
  - **Other languages** (shell, SQL and the rest) move lines, as Move Line.
  - **Their keys,** from IntelliJ's keymap files: Ctrl+Shift+Up and Down (`$default`; Cmd+Shift
    on macOS, and in IntelliJ IDEA Classic), macOS System Shortcuts' Ctrl+Shift; Eclipse's Alt+Up
    and Down (on macOS too), NetBeans' Alt+Shift+Page Up and Down, Visual Studio's Ctrl+Alt+Shift
    (on macOS too); none in Emacs's and Sublime Text's, which take them away (Sublime Text on macOS
    keeps macOS's). VS Code has no Move Statement: its Linux sheet's Ctrl+Shift+Up and Down are
    Scroll up and down, so none there; its Windows sheet doesn't use them, so they're kept from
    IntelliJ's; its macOS sheet's modifiers couldn't be read from the PDF, so they're kept there
    too (a claim).
  - **Not yet:** moving a lone `}` to take in the statement after it
    (Java's); one move for each caret.

## Bookmarks (2026-11-14)

IntelliJ's line bookmarks, which WebStorm has. Claude's choices, open to change.

- **As IntelliJ's** (`ToggleBookmarkAction`, `BookmarksManagerImpl` and the Bookmarks tool
  window's nodes, read from its source): Toggle Bookmark adds a bookmark on the caret's line, or
  takes the one there away. The editor shows each in a gutter of its own, before the line numbers,
  and moves it with its line's text as it's edited (IntelliJ keeps one on a range marker); an
  Enter at the line's start takes it down with the text; a line joined to the one above takes it
  up (CodeMirror's gutter markers are dropped then, measured, so a bookmark's maps as a plain
  point), and two bookmarked lines joined keep one. A file read again from disk keeps them on
  their lines: the editor replaces only what differs, as it does for an edit made elsewhere
  (before, it replaced the whole text, which dropped every bookmark and put the caret at the
  start: measured). The editor now also says where its caret is when such a change moves it (the
  status bar showed the line it had left: seen in the app).
- **The Bookmarks tool window** (already on the left's second slot) lists them under one list
  named after the worktree, as IntelliJ's default list is named after the project, marked
  "Default"; then by file, with its folder, in the order added, each line by its number and its
  description (IntelliJ's "Group line bookmarks", on by default), each line with the bookmark's
  icon, as IntelliJ's line nodes (the list's is IntelliJ's bookmark group icon, drawn as the bookmark's
  here: a claim). A double click or Enter opens a file, or a
  line; the list itself opens nothing. With none: IntelliJ's "No bookmarks added." and "Add
  Bookmark (F11) to code lines." The icon is drawn after IntelliJ's (a claim: not its drawing),
  in the muted text colour (a claim: not measured).
- **Descriptions,** as IntelliJ's (`BookmarksManagerImpl`'s `createDescription`, `BookmarkNode`'s
  `addTextTo`, read from its source): a bookmark's is the one it was given, else its line's text,
  trimmed, once its file's read. IntelliJ reads the line's text once and keeps it until the
  bookmark changes; here it follows the line as it's edited (open to change). A blank one shows
  nothing. The popups list a bookmark with one by it, then its file's name, line and folder in
  brackets, muted; typing finds either. Rename Bookmark… (`EditBookmarkAction`, "Bookmark
  Description" and "Enter a short bookmark description", BookmarkBundle's words) asks for one, the
  description to start with; it takes no blank text, where IntelliJ's does (Cerebro's prompt
  doesn't; open to change). The mnemonic chooser has IntelliJ's "Description (Optional)" field,
  the bookmark's description to start with, and gives the bookmark what's in it when it isn't
  empty, as IntelliJ's, so a line's text kept there becomes its own. Remove Mnemonic
  (`DeleteBookmarkTypeAction`) takes the line's bookmark's mnemonic away. A mnemonic's change keeps
  a bookmark's description.
- **Kept per worktree, between runs,** in the page's local storage (`cerebro.bookmarks:<path>`),
  as other per-view state is; none when what's kept can't be read.
- **Next and Previous Line Bookmark,** as IntelliJ's `GotoNextBookmark` and `GotoPreviousBookmark`
  (`NextBookmarkService`, read from its source): through all the worktree's bookmarks, ordered by
  path, then line, from the active file's caret line; from no file, the first or the last. They
  don't go round, as IntelliJ's don't unless its registry says so
  (`ide.bookmark.occurrence.cyclic.iteration.allowed`, off), and are off with nothing to go to.
- **Show Bookmarks** (Shift+F11), as IntelliJ's `ShowLineBookmarksAction`: a popup titled
  "Bookmarks" with the worktree's list, its lines not grouped by file, as IntelliJ's popup (its
  "Group line bookmarks" is off there), in the order added. Each reads as IntelliJ's ungrouped line
  node: the file's name, " :" and the line, then its folder, with the bookmark's icon. The first is
  highlighted, its place previewed; typing filters them (IntelliJ's tree has speed search); Enter
  or a click opens one. A bookmark's mnemonic typed before anything's searched for goes to it, as
  IntelliJ's Go to Bookmark actions in the popup (`GotoBookmarkTypeAction`'s `checkSpeedSearch`). It's the picker Find in Files uses, so the preview is under the list, not
  beside it as IntelliJ's, and the popup isn't moved or resized (open to change).
- **Mnemonics,** as IntelliJ's bookmark types (`BookmarkType`, `ToggleBookmarkTypeAction`,
  `GotoBookmarkTypeAction` and `BookmarksManagerImpl`, read from its source): a bookmark can have a
  digit or a letter, one bookmark each. Toggle Bookmark 0 to 9 and A to Z gives the caret's line's
  bookmark the mnemonic, or adds one with it, or takes the bookmark away if it has it already. One
  another bookmark has is taken from it with the bookmark, once "Rewrite Mnemonic" is answered OK
  (BookmarkBundle's words, with "Don't ask again", kept only on OK as IntelliJ's `DoNotAskOption`).
  Go to Bookmark 0 to 9 and A to Z opens its place, and is off when none has it. The editor's gutter
  and the lists show the mnemonic on a square in place of the bookmark's icon (IntelliJ's draws it
  at three quarters of the icon's height in the editor's font; the square's a claim). The toggles
  are listed in Find Action, where IntelliJ hides them (open to change). They're in IntelliJ's
  order, 1 to 9, 0, then A to Z.
- **Toggle Bookmark Mnemonic** (Ctrl+F11), as IntelliJ's `ChooseBookmarkTypeAction` and
  `BookmarkTypeChooser`: the mnemonics in two grids of four rows, the digits in three columns and
  the letters in seven, those other bookmarks have in IntelliJ's "Already used" colour and the
  selected one in its "Current" colour, as its legend says (the Islands themes' `Bookmark.Mnemonic*`
  colours). Typing a mnemonic chooses it; a click selects one, and a click on the selected one (so
  a double click), Enter on one, or OK chooses it; the arrows move between them, past the grids'
  gaps and round, as IntelliJ's. Its title, and the menu's name for it, say what it does on the
  caret's line: "Add Mnemonic Bookmark", "Assign Mnemonic", "Change Mnemonic" (BookmarkBundle's
  words). The line's bookmark gets the one chosen, as IntelliJ's `setType` (its own chosen leaves
  it), asking first when another has it; with none, one is added with it. IntelliJ's is a popup
  with no buttons; here it's a dialog, with OK and Cancel, as Cerebro has no popup that holds other
  controls (open to change; a shared popup shell is proposed in the backlog).
- **Go to Mnemonic** (Ctrl+Shift+F11), as IntelliJ's `ShowTypeBookmarksAction`: a popup of the
  bookmarks with mnemonics, in the mnemonics' order, each as Show Bookmarks lists it; typing a
  mnemonic goes to its bookmark, as there, Enter or a click to the one highlighted; off when none has one.
  IntelliJ's is a plain tree in a popup centred in the window, with no search field (its source);
  here it's the picker, at the top, and a key no bookmark has goes to its search field (open to
  change: the popup shell proposed in the backlog would allow IntelliJ's).
- **In the Edit menu,** in a Bookmarks submenu, as IntelliJ's `EditBookmarksGroup`: after Macros
  there, which Cerebro hasn't, so after Find. Rename Bookmark… (for a line with a bookmark), Toggle
  Bookmark, Remove Mnemonic (for one with a mnemonic) and Toggle Bookmark Mnemonic…, then
  Previous and Next Line Bookmark, apart, then Show Bookmarks… and Go to Mnemonic… (ActionsBundle's
  names).
- **In the gutter's menu,** as IntelliJ's (`popup@BookmarkContextMenu` in `EditorGutterPopupMenu`,
  after the version control's): Rename Bookmark…, Toggle Bookmark, Remove Mnemonic and Toggle
  Bookmark Mnemonic… (by what it does), for the line the menu's opened on, not the caret's
  (IntelliJ's `LOGICAL_LINE_AT_CURSOR`). Not in a repository version's gutter, which has no
  bookmarks. With them, a code editor's gutter always has a menu, as IntelliJ's; before, one with
  nothing in it opened none.
- **Its keys,** from IntelliJ's keymap files: F11; macOS F3; Eclipse Ctrl+Shift+F11, and none on
  Eclipse for macOS or NetBeans; Sublime Text Ctrl+F2, on macOS Cmd+F2 and Ctrl+Shift+R; Visual
  Studio Ctrl+K K and Ctrl+K Ctrl+K; macOS System Shortcuts Ctrl+Shift+K and F3. Visual Studio
  for Mac's file names the action twice (Cmd+F2, then Cmd+K K and Cmd+K Cmd+K): the later is
  taken, as IntelliJ's reading keeps the last (a claim). VS Code has no bookmarks of its own, so
  its keymaps keep IntelliJ's. Next and Previous Line Bookmark have none in IntelliJ's own keymap
  and macOS's; NetBeans Ctrl+Shift+. and Ctrl+Shift+,; Visual Studio Ctrl+K N and Ctrl+K P (each
  also with Ctrl on the second key), Cmd on macOS; Sublime Text F2 and Shift+F2, on macOS also
  Ctrl+R for Next. Show Bookmarks: Shift+F11; macOS Cmd+F3; NetBeans Ctrl+Shift+M; Visual Studio
  Ctrl+\`, Ctrl+K W and Ctrl+K Ctrl+W (Cmd for Ctrl on the K on macOS); macOS System Shortcuts
  Ctrl+Cmd+K and Cmd+F3; none on Sublime Text. The digits' toggles are Ctrl+Shift and the digit,
  their Go to Ctrl and it, on macOS too (and in the classic macOS keymap, whose file keeps Ctrl);
  none on NetBeans, and Eclipse leaves out Ctrl+1, Emacs Ctrl+Shift+2. The letters' have none.
  Toggle Bookmark Mnemonic: Ctrl+F11; macOS Alt+F3; Eclipse Ctrl+Alt+Shift+F11; macOS System
  Shortcuts Ctrl+Alt+Shift+K and Cmd+F11. Go to Mnemonic: Ctrl+Shift+F11; macOS Cmd+Alt+F3; none
  on Eclipse, NetBeans, Sublime Text or Visual Studio. Rename Bookmark and Remove Mnemonic have
  none in any.
- **Files and folders (added 2026-11-14),** as IntelliJ's file bookmarks (`FileBookmarkImpl`, read
  from its source): while the Project tool window has the focus, Toggle Bookmark, Toggle Bookmark
  Mnemonic, the mnemonics' toggles, Rename Bookmark and Remove Mnemonic act on the file or folder
  selected there (IntelliJ makes its bookmark from the view's `ProjectFileNode`), and on nothing
  when nothing is. They have no description until one's given, show in no gutter, aren't gone
  through by Next and Previous Line Bookmark (IntelliJ's `NextBookmarkService` takes its
  `LineBookmark`s alone), and are named by their name when their mnemonic's asked for
  (BookmarkBundle's `bookmark.type.confirmation.file.bookmark`). In the window, a bookmarked file is
  its own node, its lines under it (IntelliJ's `prepareGroup`), in the place of its first bookmark
  in the list; its icon is the file's, after its mnemonic when it has one (`wrapIcon`'s row icon);
  its text as a popup's (`addTextTo`): the name, then the folder; a description first, the rest
  muted, the folder in brackets. Going to one opens the file, or shows the Project tool window
  with the folder selected (IntelliJ's `FileNavigatorImpl` navigates to a directory in the project
  view). Show Bookmarks previews a file from its start (open to change: Claude's choice) and a
  folder not at all. A popup's row with a mnemonic and a file's icon widens its icon column to fit
  both, as a list row's icon takes its own width in IntelliJ (a claim), so its label sits further
  right than the other rows'.
- **In an editor tab's menu (added 2026-11-14),** as IntelliJ's (`popup@ExpandableBookmarkContextMenu`
  in `EditorTabPopupMenu`, after Reopen Closed Tab, which Cerebro hasn't; its Add Bookmark to
  Another List waits for more lists): a Bookmarks submenu with Rename Bookmark… and Toggle
  Bookmark, for the tab's file as a file bookmark (IntelliJ's `contextBookmark` makes a file's for
  its `EDITOR_TAB_POPUP` place), not shown for a tab of no file of its own (a diff's). The menu's
  context says it's the tab's menu, as IntelliJ's place does: a key's context is the active tab
  too, and there the commands act on the caret's line.
- **Next and Previous Line Bookmark in Editor (added 2026-11-14),** as IntelliJ's
  (`NextBookmarkInEditor`, ActionsBundle's names): through the focused editor's file's line
  bookmarks alone, from its caret, with no going round; the caret is moved there, not gone to
  through the navigation history (IntelliJ moves the editor's caret). In no menu and with no keys
  in any keymap, as IntelliJ's (its `Bookmarks` action group only): Find Action lists them.
- **In the Project view's menu (added 2026-11-14):** the same Bookmarks submenu, for the file or
  folder it's opened on (IntelliJ adds it to `ProjectViewPopupMenu` after its Refactoring group).
  The menu is new with it: a right click selects its row, which keeps the focus, so the commands
  take it as they take the view's selection. Copy Path/Reference… is in it too (added 2026-11-14),
  before Bookmarks, as IntelliJ's `CutCopyPasteGroup`: its copies, and their key, take the view's
  selection while it has the focus, a folder's too, as IntelliJ's actions take the focused view's; a
  tab's menu still copies its tab's. So is Local History (added 2026-11-14), first of its version
  control's, as IntelliJ's `VersionControlsGroup`: Show History, from it or the File menu while the
  view has the focus, shows the selected file's; a folder's isn't shown yet (IntelliJ shows a
  folder's changes). So is Open In (added 2026-11-14), after Bookmarks, as IntelliJ's `RevealGroup`,
  in the desktop app only: its one item shows the file or folder in the system's file manager, named
  as IntelliJ's short names are (Finder, Explorer, File Manager; the name on Linux is a claim, from
  IntelliJ's source, not seen). IntelliJ's other items in it (Terminal, a browser) aren't yet. So
  are Find in Files and Replace in Files (added 2026-11-14), after Copy Path, as IntelliJ's
  `FindInPath` and `ReplaceInPath`: from it, or their keys while the view has the focus, they search
  the folder selected, or the file's, its scope Directory, as IntelliJ's
  `FindInProjectUtil.setDirectoryName` does with no editor in the context. So is the editor's Git
  submenu (added 2026-11-14), after Local History, as IntelliJ's `VersionControlsGroup` has it: Git
  → Current File's commands already took the view's selected file; Annotate with Git Blame now does
  too, opening the file's editor to show it in, as IntelliJ's `AnnotateLocalFileAction` does (none
  for a folder, as IntelliJ's). So is New (added 2026-11-14), first, as IntelliJ's
  `WeighingNewGroup`, with File and Directory (WebStorm's names; IntelliJ's NewFile and NewDir).
  They ask for a name, and `a/b.ts` makes the folders on its way. What's made goes in the folder
  selected, or beside the file; from elsewhere, or with nothing selected, beside the editor's file,
  else in the worktree. It's then selected in the view, and a file opens in the editor, as
  IntelliJ's `IdeView.selectElement`. The host makes it (`fs.create`), never over what's there. The
  titles, prompts and errors are IntelliJ's (IdeBundle), except "Cannot Create Directory", not found
  there (a claim). Asking in a dialog rather than IntelliJ's small popup is Claude's choice (open to
  change), and so is "nothing selected" going beside the editor's file. Not yet: IntelliJ's file
  templates (TypeScript File, package.json…), and a record in the Local History. So is Delete (added
  2026-11-14), after Bookmarks, as IntelliJ's `$Delete`, and on the Delete key while the view has
  the focus. It asks first in IntelliJ's words (DeleteUtil's: `Delete file "a.ts"?`, and for a
  folder that all in it goes, which may not fully be undone), then moves what's chosen to the
  system's trash, as IntelliJ does by default (GeneralSettings' `deleteToBin`, true). The view is
  read again, and the tabs of what's gone close as files deleted outside Cerebro do. It's the
  desktop app's (Electron's `shell.trashItem`): a remote host's files can't go to this machine's
  trash, which is for remote mode to settle. With "Safe delete (with usage search)" ticked (added
  2026-12-24, WebStorm's from memory, a claim), what refers to it from outside is looked for first,
  as Find Usages does, and shown or deleted all the same as one chooses ("Usages Detected"). On to
  start with, then as last left: Claude's choices, open to change. Not yet: the worktree itself. Several rows at once since 2026-11-23 (decision "Several
  rows selected in a tree"). So is Rename (added 2026-11-14),
  before Bookmarks, as IntelliJ's `RenameElement`, and on Rename's key while the view has the focus:
  it's the editor's Rename command, so each keymap's keys and a change to them serve both (measured
  in the app: Shift+F6 in the editor still renames the symbol). It asks in IntelliJ's words (`Rename
file 'a.ts' to:`, RefactoringBundle's `rename.0.to`; `File {0} already exists`), saves what's
  unsaved, and the host renames it (`fs.rename`), never over another. The tabs of what moved follow
  it, in their places (EditorArea's `replaceTab`), and it's selected again. Before a file is
  renamed, what refers to it changes as its language server says (LSP's
  `workspace/willRenameFiles`, for the files the server names), as IntelliJ's "Search for
  references", on by default: TypeScript's server changes the imports (measured in the app, with
  the importing file open and with none). TypeScript 7's server names only files
  (`**/*.{ts,tsx,js,jsx,cts,cjs,mts,mjs,json}`, measured), so a folder's rename or move (added
  2026-11-23, Ido's ask) asks it about the folder's files, at any depth, all in one
  `workspace/willRenameFiles` per server (the host's `filesUnder`: not `.git` or `node_modules`,
  Claude's choice, open to change), as IntelliJ's changes the references to what's in a folder
  (a claim). The server gives one list of edits per file renamed, each counting from the importing
  file's text as it is (measured), so the host joins a file's edits into one list, in order. An
  import between two of the folder's files comes twice, as if only one of them moved, then only the
  other (measured: `../source/area.js` and `../src/area.js` for `./area.js`), and both were made, which
  broke the import; they move together, so it's left as it is (fixed 2026-12-23). The
  edits are made and saved as the editor's Rename makes them; a file that can't be read is said
  so. The field selects a file's name without its extension (added 2026-11-23), as IntelliJ's
  `selectNameWithoutExtension`, as Copy's does (one function, `nameEnd`). Not yet: IntelliJ's
  preview and its "Search in comments and strings" and "Rename tests" options.
  So are Copy and Paste (added 2026-11-14), around Copy Path as in IntelliJ's CutCopyPasteGroup,
  and on their keys while the view has the focus: they're the Edit commands, which act on the
  view's files then (edit.ts's `provideClipboard`, as IntelliJ's CopyProvider and PasteProvider).
  Copy keeps the file or folder; Paste, on a folder or a file in one, asks in IntelliJ's Copy dialog
  (CopyFilesOrDirectoriesDialog, RefactoringBundle's words): `Copy file /path/a.ts`, New name (a
  file's selected without its extension), To directory (made if it isn't there), and Open in editor
  for a file, checked. A name taken there is asked about, Overwrite or Skip (SkipOverwriteChoice's
  `File 'a.ts' already exists in directory '…'`); a folder pasted over one has its files join it,
  those of the same name replaced (a claim for IntelliJ, which asks per file). The host copies it
  (`fs.copy`), and the copy is selected and a file opened, as IntelliJ's. Claude's choices (open to
  change): the copy is kept inside Cerebro, not on the system's clipboard; Paste needs a selection;
  pasting onto itself does nothing; a failure's title is "Cannot Copy" (a claim). Measured in the
  app: the dialog, the copy on disk, the question for a taken name, and the menu. So is Cut (added
  2026-11-14), before Copy: Paste after it moves, asking in IntelliJ's Move dialog
  (MoveFilesOrDirectoriesDialog): `Move file /path/a.ts`, To directory (its last name selected,
  made if it isn't there), Search for references and Open in editor, both checked as IntelliJ's
  defaults (RefactoringSettings' `MOVE_SEARCH_FOR_REFERENCES_FOR_FILE`, RefactoringDialog's),
  and its button, Refactor. Where it is already, it says IntelliJ's "Already in this directory.
  Choose another one." and stays open. A file's name taken there is asked about, Overwrite or Skip;
  a folder's is the host's to refuse (a claim for IntelliJ). A move is Rename's (`moveEntry`, one
  function for both): what's unsaved is saved, what refers to a file changes with it, the host
  moves it (`fs.rename`), and its tabs follow it. What's cut is pasted once. Measured in the app:
  `sums.ts` moved into `lib` changed `./sums` to `./lib/sums` in the file importing it. What's
  cut shows greyed in the view until it's pasted (added 2026-11-14), in IntelliJ's
  `CopyPasteManager.CUT_COLOR` (Gray._160, both themes: `--cerebro-cut`), and Escape in the view,
  without modifiers, lets it go, nothing else done with the key (PsiCopyPasteManager's
  EscapeHandler). Not yet: several files at once; the directory field's
  history, completion and folder chooser; the paths shortened as IntelliJ's (`shortenPath`); and
  the Move dialog's Preview. Find Usages is in its menu since
  2026-12-24 (decision "Find Usages in the Find window").
- **Delete, and a menu, in the Bookmarks window** (added 2026-12-22, from Claude's own look over the
  trees; Ido: "just go on"): Delete, on its key or from the menu, takes away the bookmarks of every
  row selected, a file's lines' with it, and the row in the first one's place is selected, the
  keyboard left in the tree. For that the tree stays as its bookmarks change, where it was made again
  each time, its selection and closed files lost. The menu has Rename Bookmark…, the mnemonic's
  chooser by what it does, Remove Mnemonic, and Delete Bookmark; with several rows, Delete alone.
  Not asked first, as Toggle Bookmark isn't. IntelliJ's window has a menu and Delete too, from
  memory; its items and whether it asks weren't read. Claude's choices, open to change: not on the
  list's own row.
- **They follow a file renamed or moved** in the Project view (added 2026-12-23), and a folder's
  files, with a bookmarked folder's own. So do its review notes, and where it was left (caret, scroll,
  folds). Before, all three were lost. Not for a move made outside Cerebro.
- **A bookmarked folder opens** (added 2026-12-23) to its files and folders, as IntelliJ's
  `FolderNode`, read as it's opened; a file in it opens as a file does. Their rows have no menu, and it
  starts closed: Claude's choices, open to change.
- **Not yet:** more lists (and Add Bookmark to Another List), dragging the gutter's icon, and the
  window's toolbar.

## Call Hierarchy (2026-11-14)

IntelliJ's Navigate → Call Hierarchy, which WebStorm has. Claude's choices, open to change.

- **As IntelliJ's** `CallHierarchy` (`CallHierarchyBrowserBase`, `HierarchyBrowserBase` and Java's
  `CallHierarchyNodeDescriptor`, read from its source): the Hierarchy tool window, registered the
  first time it's used and on the right (a claim: where IntelliJ's opens, not read), shows "Callers of {name}" (IdeBundle's
  `title.hierarchy.callers.of`): the function or method at the caret, open, what calls it under
  it, and what calls those as each is expanded. A caller that calls more than once says how many
  times, " (2 usages)" (`node.call.hierarchy.N.usages`), then what the server adds to its name
  (TypeScript's: its file or class), dimmed. A double click or Enter opens a caller where it first
  makes the call, the one asked about at its name, and never expands a node, as IntelliJ's
  hierarchy trees (no toggle click; Edit Source on double click and Enter): the tree view takes
  `openParents` for it. Each worktree shows its last one; a new one replaces it.
- **From the file's language server:** LSP's call hierarchy (`prepareCallHierarchy`, then
  `incomingCalls` per node, its item given back). Measured with TypeScript's: `twice`, which calls
  `area` twice on its line, is `area`'s caller with both places, and `top` is `twice`'s. Without
  a server, or with no function at the caret, a hint there says which (added 2026-12-23; before, the
  command did nothing at all). The words are Claude's.
- **In the Navigate menu,** after File Structure, as "Call Hierarch&y" (ActionsBundle). It asks
  about the active file at its caret, as File Structure does (one function for both now).
- **Its keys,** from IntelliJ's keymap files: Ctrl+Alt+H, on macOS too; macOS System Shortcuts'
  Ctrl+Shift+H. VS Code's sheets don't list it, so its keymaps keep IntelliJ's.
- **Its toolbar** (added 2026-11-16), over the tree, IntelliJ's in its order
  (`CallHierarchyBrowserBase.prependActions`, then `HierarchyBrowserBaseEx`'s and
  `HierarchyBrowserBase`'s `appendActions`, words from its bundles), with what Cerebro has of it:
  - Caller Methods Hierarchy and Callee Methods Hierarchy: a hierarchy starts with its callers;
    "Callees of {name}" lists what it calls (LSP's `outgoingCalls`), each opening where the one
    above calls it, in that one's file (measured with TypeScript 7's server: `outgoingCalls`'
    places are in the caller's file). A node given no place opens at its name.
  - Alphabetically: by name, numbers by their value (`AlphaComparator`'s `FileNameComparator`;
    the locale's collation stands for IntelliJ's `naturalCompare`, a claim), read again with
    what's expanded kept. Refresh asks the server again. Navigate with Single Click opens the node
    selected, the focus left in the tree; turned on, it waits for the next selection
    (`setAutoScrollMode` alone). Collapse All. Both toggles off to start with
    (`HierarchyBrowserManager`'s state), kept in the browser's storage.
  - Its icons are Claude's drawings (not IntelliJ's), open to change.
- **Type Hierarchy** (added 2026-12-03), as IntelliJ's `TypeHierarchy` (`TypeHierarchyBrowserBase`,
  `ViewClassHierarchyAction` and the others, IdeBundle's words, read from its source), in the same
  window, the last hierarchy of either kind shown:
  - **Its views,** first on its toolbar, then Alphabetically and the rest as above: Class Hierarchy,
    "Class {name}", the superclasses from the top down to the type, open, it selected, and its
    subtypes under it (Java's `TypeHierarchyTreeStructure`; JavaScript's isn't in the open source,
    a claim that it's the same); Supertypes Hierarchy, "Supertypes of {name}", what it extends or
    implements, and so on up; Subtypes Hierarchy, "Subtypes of {name}", what extends or implements
    it, and so on down. An interface opens on its subtypes, Class Hierarchy disabled
    (`BaseOnThisTypeAction.correctViewType`). Superclasses are followed 8 up (a claim), and stop at
    one met again (a broken project's cycle). Each type has its file's name beside it, dimmed
    (Claude's choice). The views' icons are Claude's drawings.
  - **Worked out as the gutter markers are** (`packages/host/src/markers.ts`), since neither
    TypeScript 7's server nor basedpyright offers LSP's type hierarchy (measured, see the Gutter
    markers entry): the type is the one named at the caret, else the innermost one it's in; its
    supertypes, the types its header names; its subtypes, those of the server's implementations
    whose header names it. Both servers give every subtype, however deep, and the type itself
    (measured with a class and an interface on each; tested with both servers).
  - **In the Navigate menu,** before Call Hierarchy, as "Type &Hierarchy" (ActionsBundle: `Type
_Hierarchy`). **Its keys,** from IntelliJ's keymap files: Ctrl+H (IntelliJ's, on macOS too,
    and Emacs'), F4 (Eclipse's), Alt+Shift+F12 (NetBeans'), Ctrl+E H and Ctrl+E Ctrl+H (Visual
    Studio's; Cmd on macOS), Ctrl+Alt+H (macOS System Shortcuts'); none in VS Code's and Sublime
    Text's files, which unbind it.
- **Every call is highlighted** (added 2026-12-23) in the file a row opens, not only the first it goes
  to, and marked on the error stripe. They take the place of what Highlight Usages in File kept; F3
  goes to the next, and Escape lets them go. That IntelliJ highlights them is from memory, a claim.
- **Method Hierarchy** (added 2026-12-24, Claude's choices, open to change), as IntelliJ's, in the
  same window, between the other two in the Navigate menu: "Method {name}", the types from the
  topmost that has the method down, open to the one asked about's, which is selected. The method is
  the one named at the caret (a call's too), else the one it's in; a property is taken as one, as
  the gutter markers take it.
  - **Each type is marked:** `+` where it defines the method, `−` where it has it from a class above
    or needs none (an interface, an abstract class), `!` where it should define it. A row opens the
    method, or the type where it isn't defined. That these are IntelliJ's marks is from memory, a
    claim; they're drawn as text.
  - **Worked out as Type Hierarchy is,** by the method's name. With several ways up, the longest.
  - **Its keys,** from memory, a claim: Ctrl+Shift+H, Cmd+Shift+H on macOS. None in the keymaps where
    those keys are Replace in Files or Call Hierarchy, or that have none for Type Hierarchy.
  - Seen in the app: an interface, an abstract class under it, and its three subclasses, the one
    TypeScript has an error on marked `!`.
- **Based on a row** (added 2026-12-23): a row's menu has Base on This Method, or Base on This Type
  in a type hierarchy (IntelliJ's `BaseOnThisMethodAction` and `BaseOnThisTypeAction`; the words
  are from memory, a claim), which shows the hierarchy anew with it as the one asked about, the same
  way round; an interface, which has no Class Hierarchy, on its subtypes. Off on the one asked
  about.
- **Scope** (added 2026-12-25), at the toolbar's end in all three: All to start with, Production or
  Tests, kept. What's under a node is only what's in it. What WebStorm counts as a test isn't in
  IntelliJ's open source, so a test is what Navigate → Test takes for one, by its name. Claude's, open
  to change: a menu on a button, IntelliJ's a list with its name showing (from memory, a claim), and no
  This Class.
- **Not yet:** Expand All
  (a function that calls itself would expand forever, and how IntelliJ stops at a recursive call
  for JavaScript isn't in its open source); Pin, Export to Text File, Close, and its tabs, one per
  hierarchy; and in a method hierarchy, a row's menu, and hiding the types that don't define it.

## Quick Definition (2026-11-14)

IntelliJ's View → Quick Definition, which WebStorm has. Claude's choices, open to change.

- **As IntelliJ's** `QuickImplementations` (`ShowImplementationsAction` and
  `ImplementationViewComponent`, read from its source): a popup at the caret's symbol, titled
  "Definition of {name}" (CodeInsightBundle's `implementation.view.title`), the symbol's name
  and its file's name under it, then the declaration's whole lines, highlighted as its file's
  language, in a read-only editor, 600 by 400 at most (IntelliJ's preferred size). Edit Source
  (IntelliJ's F4, and Enter) opens the definition; Escape, or a change of the text or the caret,
  closes it.
- **Its lines are the language server's,** the target of the definition's location link (LSP's
  `targetRange`; measured with TypeScript's: the whole function, lines 0 to 2 of `function f()
{…}`), or a plain location's own range. They're read from the file's document, unsaved changes
  too, as IntelliJ reads its document.
- **Its keys,** from IntelliJ's keymap files: Ctrl+Shift+I (`$default`); on macOS Alt+Space and
  Cmd+Y; macOS System Shortcuts' Cmd+Y; Sublime Text's on macOS Alt+Space; Visual Studio's
  Alt+F12; none in NetBeans'. Visual Studio's on macOS takes its parent's Alt+Space but not Cmd+Y,
  its Redo there (Claude's choice). VS Code's is its Peek Definition, from its sheets: Alt+F12,
  Ctrl+Shift+F10 on Linux; on macOS Alt+F12, a claim: the macOS sheet's modifier keys are glyphs
  that don't come out as text.
- **Several definitions** (added 2026-11-16), as IntelliJ's `DefinitionSwitcher` and
  `ImplementationViewComponent` (read from its source): every one the server gives, in its order,
  the first shown. A list of them takes the place of the name and the file, each its name (the
  word at its place in its file) and its file's name; then Back, "1/3" and Forward
  (CodeInsightBundle's words), shown for one too, as IntelliJ's. Back and Forward, and Left and
  Right, go through them, round from either end; Edit Source opens the one shown. A file that
  can't be read leaves its definition out.
  - **Claude's, open to change:** the list is the page's own drop-down, its rows the name and the
    file with two spaces between (IntelliJ's combo box puts the file at the right, and with one
    name for all, the member each is in, which the server doesn't give); the arrows are drawn
    here (IntelliJ's `Play_back` and `Play_forward`, a claim); the keyboard stays in the editor,
    so Left and Right go through them while the popup shows, as in IntelliJ's popup, which takes
    the keyboard.
- **Not yet:** the toolbar's More menu (Edit Source's item, Show in Find Window), pinning it as
  a tab; a definition the index finds when no server answers (Go to
  Definition's fallback); a binary file's view; the declaration's documentation comment, which
  IntelliJ's selectioner may take in (a claim, not read).

## Go to Implementation and Go to Type Declaration (2026-11-14)

Two of IntelliJ's Navigate actions that WebStorm has, next after the editor's own actions. Claude's
choices, open to change.

- **Go to Implementation(s),** as IntelliJ's `GotoImplementation`: what implements or overrides
  the symbol at the caret, from its language server (`textDocument/implementation`, asked already
  for the gutter's markers). One goes there; several are listed, titled with IntelliJ's words
  ("Choose Implementation of name (2 found)", `goto.implementation.chooserTitle`, without its
  bold); none, or no server, says IntelliJ's "No implementations found"
  (`goto.implementation.notFound`, CodeInsightBundle, read from its source).
- **Go to Type Declaration,** as IntelliJ's `GotoTypeDeclaration`: where the type of the symbol
  at the caret is declared, from its language server (`textDocument/typeDefinition`). One goes
  there; several are listed as "Choose Type" (`choose.type.popup.title`); none does nothing, as
  `GotoTypeDeclarationHandler2` returns with no result (read from its source).
- **Measured** with TypeScript 7's server (host test): an interface's implementing class, and a
  variable's declared type.
- **Their keys,** from IntelliJ's keymap files: Ctrl+Alt+B and Ctrl+Shift+B (`$default`); on
  macOS Cmd+Alt+B (IntelliJ's macOS keymap takes `$default`'s with Cmd for Ctrl) and Cmd+Shift+B
  and Ctrl+Shift+B; its classic macOS keymap's Ctrl+Shift+B; Eclipse's Ctrl+T and Ctrl+Alt+B, and
  no Type Declaration (none of either on macOS); none for Implementation in Emacs's; none for Type
  Declaration in Sublime Text's; Visual Studio's Alt+End and Ctrl+Shift+F11 (Cmd+Shift+F11 on
  macOS). VS Code's shortcut sheets list neither, so its keymaps keep IntelliJ's.
- **In the Navigate menu** since "The editor's actions as commands" (2026-11-16).
- **Ctrl+Alt+click** goes to Implementation and Ctrl+Shift+click to Type Declaration, as IntelliJ's,
  since "Mouse shortcuts in the keymaps" (2026-11-16).
- **The list names each implementation's class** (2026-12-23), as IntelliJ's: a member's class, or
  the object it's in; a type or a function by its own name; its file where that isn't known. The
  file and line stay beside it. The gutter markers' lists name theirs the same way.

## Go to Super Method (2026-11-14)

IntelliJ's Navigate → Super Method, which WebStorm has, after Go to Implementation. Claude's
choices, open to change.

- **As IntelliJ's** `GotoSuperMethod`: from the member or type the caret is in, to what it
  implements or overrides. Worked out as the gutter's up markers are (decision "Gutter markers:
  what a member implements or overrides": no server offers the type hierarchy), so it goes where the marker would: the
  innermost symbol around the caret with an up marker (the File Structure's symbols), its one
  place, or a list of several, as the marker's. Nothing where none has one.
- **Difference (a claim, not read in its source):** IntelliJ goes from the innermost method or
  class only, and nowhere from a method that overrides nothing; this goes on out to the type
  around it, as the symbols around the caret may be a function's locals, which have no markers.
- **Its keys,** from IntelliJ's keymap files: Ctrl+U (`$default`), Cmd+U on macOS (its macOS
  keymaps take `$default`'s with Cmd); none in Eclipse's; NetBeans' Ctrl+Shift+P; Visual
  Studio's Alt+Home, and on macOS Ctrl+Alt+Left and Alt+Home. VS Code's shortcut sheets don't list
  it, so its keymaps keep IntelliJ's.

## Next Method and Previous Method (2026-11-14)

IntelliJ's Navigate → Next Method and Previous Method, which WebStorm has. Claude's choices, open to
change.

- **As IntelliJ's** `MethodDown` and `MethodUp` (`MethodUpDownUtil`, `MethodDownHandler`, read
  from its source): the caret to the name of the nearest element of the file's structure view on a
  line after the caret's (or before it). Here, every symbol of the File Structure, from the file's
  language server, nested ones too, as IntelliJ takes every element of the structure view. A place
  left, for Back, as IntelliJ counts it a navigation. Nothing past the first or last, or with no
  server.
- **Its keys,** from IntelliJ's keymap files: Alt+Down and Alt+Up (`$default`); on macOS
  Ctrl+Shift+Down and Up, and Ctrl+Down and Up in its classic macOS keymap; Eclipse's
  Ctrl+Shift+Down and Up (Ctrl+Alt on macOS); Emacs's Alt+Down and Up, and Ctrl+Alt+E and A;
  NetBeans' and macOS System Shortcuts' Ctrl+Alt+Down and Up; none in Sublime Text's on macOS. VS
  Code's sheets don't list them and give Alt+Up and Down to Move Line, so its Windows and Linux
  keymaps have none (Claude's choice).
- **In the Navigate menu** since "The editor's actions as commands" (2026-11-16).
- **Scrolled as IntelliJ's** (changed 2026-11-16; it was revealed in the middle, as Go to
  Definition reveals a place): `CENTER_DOWN` for Next Method and `CENTER_UP` for Previous
  (`MethodDownHandler`, `MethodUpHandler`, and `ScrollPositionCalculatorImpl.getVerticalOffset`,
  read from its source). The place goes a third of the way down the editor where it's out of view
  with a line around it (IntelliJ's default scroll offset, 1), or below that third going down (above
  it going up); elsewhere the editor doesn't scroll. In an editor three lines high or less, it goes
  in the middle, as IntelliJ's. Its line's top is placed, as IntelliJ's: CodeMirror places the
  caret's top, a few pixels lower (measured: 3 in a 22-pixel line), so that's taken off.

## Optimize Imports (2026-11-14)

IntelliJ's Code → Optimize Imports, which WebStorm has, from Context Actions' Not yet (source
actions). Claude's choices, open to change.

- **As IntelliJ's** `OptimizeImports`: the imports of the file in the focused editor organized, as
  its language server does it (LSP's `source.organizeImports` code action, for the whole file):
  measured with TypeScript 7's server (host test), the unused import gone and the names sorted.
  One change, which undo takes back as "Undo Optimize Imports". It needs an editor that can be
  edited, with the focus.
- **Through Reformat Code's `formatIn`**, which a plugin's formatter uses too: the edits made only
  if the text hasn't changed since it asked, and a hint at the caret in IntelliJ's words
  (CodeInsightBundle, read from its source): "Imports optimized", or "No unused imports found"
  when nothing changes (TypeScript's server answers an organized file with its imports as they
  are, measured, which counts as no change). With no server, "No language server answered.", as
  Reformat Code says.
- **Its keys,** from IntelliJ's keymap files: Ctrl+Alt+O (`$default`, and on macOS; Cmd+Alt+O in
  its classic macOS keymap, which takes `$default`'s with Cmd); Eclipse's Ctrl+Alt+O and
  Ctrl+Shift+O, and Cmd+Shift+O on macOS; NetBeans' Ctrl+Shift+I; Visual Studio's Ctrl+R G,
  Ctrl+R Ctrl+G and Ctrl+Alt+O. VS Code's shortcut sheets don't list it, so its keymaps keep
  IntelliJ's.
- **In the Code menu** after Reformat Code since "The editor's actions as commands" (2026-11-16).
- **A folder or several files at once,** on save, or before a commit: see "Actions on Save".

## The Structure tool window (2026-11-14)

From Ido (2026-11-14): "structure panel isn't implemented though we already implemented the jump
to source and usages, so that's a given". As IntelliJ's (StructureViewWrapperImpl,
StructureViewComponent and StructureViewFactoryImpl, read from its source). Claude's choices, open
to change.

- **The active editor's file's symbols, as a tree:** File Structure's (`lsp.structure`), every
  symbol with members expanded, each with its kind's icon. Asked again as the file is edited, once
  typing pauses (300 ms, a claim), only the latest answer kept.
- **IntelliJ's defaults:** Autoscroll to Source is on: selecting a symbol shows it in the editor,
  the focus left in the tree. Double click or Enter goes to it, the editor focused. Autoscroll from
  Source is off: it doesn't follow the caret.
  - A position revealed in an editor can now say to leave the focus where it is (`focus: false`),
    and `openAt` takes that: until now every reveal focused the editor, or none of an editor's did
    (`revealFocus`, Find's preview).
- **Its empty texts are IntelliJ's** (LangBundle): "No structure" with no file or no language
  server, "Structure is empty" for a file with no symbols. In the browser, "The structure shows in
  the desktop app.", as the Log's.
- **Its title's buttons** (added 2026-11-16), as IntelliJ's new UI (`StructureViewWrapperImpl`:
  `getViewActions` in View Options, `getDotsActions` in the gear's menu; words from its bundles):
  - View Options (Group By's icon): a Sort heading over Alphabetically (`Sorter.ALPHA_SORTER`,
    names compared ignoring case as Java's `compareToIgnoreCase`, by the characters' codes), off to
    start with. Sorted, the tree is read again, what's expanded and selected kept.
  - Options (the gear's menu, ⋮ as the Project window's): Expand All and Collapse All, then
    Navigate with Single Click (Autoscroll to Source, on) and Always Select Opened Element
    (Autoscroll from Source, off). With it on, a second after the caret moves (IntelliJ's alarm),
    the innermost symbol holding the caret is selected, its parents opened, and not shown in the
    editor again; outside every symbol, the selection stays. As IntelliJ's, turning it on waits for
    the caret to move.
  - Kept in the browser's storage, one for every project, where IntelliJ keeps them per project
    (Claude's choice, open to change).
- **What's listed, and its colours** (added 2026-12-23, as WebStorm's documentation has them;
  Claude's choices, open to change):
  - View Options' Show heading, over Fields (on; properties too, as a class's fields are to
    TypeScript's server) and Inherited (off): each type's members from its bases after its own, in
    grey, each with its base's name, going to it in its file. The words' heading and both defaults
    are a claim. The host works them out as the gutter's markers (`lsp.inherited`): a member a type
    has itself, or has from a nearer base, by name, isn't listed again. Asked for only while it's on.
  - A symbol's name is in the colour of changed files' names if lines of it changed since the last
    commit, a type's too for its members', and in new files' if all its lines are new. A new file's
    are as they are.
  - File Structure (Ctrl+F12) has Inherited members, off each time it opens; its key again turns it
    on and off (IntelliJ's from memory, a claim), what's highlighted staying so.
  - File Structure's symbols have the same colours (added 2026-12-23).
  - View Options' Group heading, over Methods by Defining Type (added 2026-12-24; off, a claim): what
    a type inherits is under a row for each base, after its own; on only with Inherited shown. That
    row goes nowhere: the host says a member's place, not its base's.

## Scratch files (2026-11-14)

From Ido (2026-11-14): "having files which aren't part of the project like scratch files and
external files - that's missing and should be implemented as well". As IntelliJ's
(ScratchFileActions, ScratchFileCreator, ScratchTreeStructureProvider, read from its source).
Claude's choices, open to change.

- **New Scratch File** (`file.newScratch`, in the File menu after New File): a popup titled New
  Scratch File lists the languages the editor knows, Plain Text among them, narrowed as one types.
  The ones last chosen come first, the latest first, then the rest by name (IntelliJ's
  LRUPopupBuilder). They're kept in the browser's storage; without it, the list is by name.
- **The file:** empty, named as IntelliJ names them: `scratch`, or `scratch_` and the lowest number
  no file there has, whatever its extension, then the language's extension (`scratch.ts`,
  `scratch_1.py`). It opens in the editor, focused. A failure is said in a notification, "Cannot
  Create Scratch File" (a claim: IntelliJ's own wording wasn't found).
- **In the app's folder** (`scratches` in its data folder), as IntelliJ keeps them in its
  configuration's, for every project: the host is given it (`CEREBRO_SCRATCHES`) and answers
  `scratches.folder` (made if it isn't there) and `scratches.create`. In a browser there are none:
  the command is disabled.
- **In the Project view,** after the worktree's folder: Scratches and Consoles, always, and in it
  Scratches, the folder's files, once it has one (IntelliJ leaves an empty root type out). The two
  are groups, not files or folders: the actions take nothing from them. A scratch file is a file
  like the others there (open, rename, delete). Their icon is the note's: IntelliJ's is a scratch
  pad, not drawn here yet.
- **Keys:** IntelliJ's NewScratchFile, from its keymap files: Ctrl+Alt+Shift+Insert (`$default`),
  Cmd+Shift+N (macOS), Ctrl+Shift+N (IntelliJ IDEA Classic and macOS System Shortcuts). The others
  name none and take their parent's. New File (an untitled file, which IntelliJ hasn't) had these
  keys until now (decision "Ready-made keymaps"); it keeps VS Code's Ctrl+N and Cmd+N, and has none
  in IntelliJ's.
- **New Scratch File from Selection** (`file.scratchFromSelection`, after New Scratch File; added
  2026-12-24): one of the text selected in the editor with the keyboard, a read-only one or a side of
  a diff in a tab too (a diff's own window has no Find Action), in its file's language: its name's extension, `txt` for a name without one. Off with
  nothing selected. Its name and place are Claude's, open to change.
- **Language servers answer in one** (added 2026-12-24), as in WebStorm's: completion, types, usages,
  problems. Only TypeScript's was held back, for want of a `tsconfig.json`; a file outside the worktree
  is of no project, so it's asked, and takes the file alone. What it says for a file having no packages
  isn't told: a module or its types not found, Node's names (`process`). Claude's choice, open to
  change: a mistyped import isn't told of either.
- **Not yet:** Consoles, Extensions and the rest of IntelliJ's root
  types; a scratch file's language changed without renaming it.

## Several rows selected in a tree (2026-11-23)

Ido's word, 2026-11-23 ("do multiple carets and multi-select"), on the backlog's proposal: IntelliJ's
trees take several rows, and `ui-tree` took one.

- **`ui-tree`'s model keeps a lead and a set:** `selected` stays the lead (the row the keys move
  from, the last clicked), and `selection` holds every selected row, the lead among them;
  `selectedKeys` and `selectedNodes` give them in the order they show. What read `selected` before
  reads the lead, so every tree goes on as it was until its actions take the rest.
- **The input is Swing's, which IntelliJ's trees are:** Ctrl+click (Cmd+click on macOS; either is
  taken, as the Conflicts dialog's list) adds a row or takes it out, and that row is where a range
  starts; Shift+click and Shift with Up, Down, Page Up, Page Down, Home and End select from there;
  Ctrl+A (Cmd+A) selects every row that shows. A context menu on a selected row keeps the others,
  one on another row selects it alone.
- **Collapsing forgets the rows it hides**, as Swing's `JTree.removeDescendantSelectedPaths`: the
  lead among them moves to the folder. Collapse All keeps the roots that were selected.
- **The last row can't be taken out** with Ctrl+click (Claude's choice, open to change: Swing's can
  leave none), and taking out the lead leaves it to the first row still selected (Claude's choice).
- **The Commit window's actions take them all:** Show Diff goes through the files they stand for (a
  folder's or a group's with it, each once, ignored ones left out), from the first, as IntelliJ's
  `ChangesListViewDiffableSelectionUtil`; Rollback rolls back their tracked files; Shelve Changes
  starts from them; Space puts them all in the commit unless they all are, then takes them out. A
  row's checkbox stays its own. Jump to Source (added 2026-12-04) opens each of their files in
  turn, a folder's with it, not a deleted one, the last shown, a hundred at most, as IntelliJ's
  (`OpenSourceUtil.navigate` over the tree's `NAVIGATABLE_ARRAY`, `ide.source.file.navigation.limit`
  100); in Agent Changes too.
- **Enter opens every selected row** (added 2026-12-04) in the trees whose IntelliJ counterpart
  edits source on Enter over the selection (`EditSourceOnEnterKeyHandler`, read from its source;
  the trees that install it, by a search of its source): the Project view, Structure, the
  hierarchies, Problems and the Find window. Each row that opens (a file, a line; any row in a
  hierarchy) opens in turn, in the order they show, the last one shown; a folder among them isn't
  toggled, and a folder alone is, as before. `ui-tree`'s `openSelected` asks for it. The Commit
  window, Agent Changes, the shelf, the Log and Bookmarks don't install it, so Enter there stays
  on the selected row.
- **Agent Changes' Show Diff** (changed 2026-11-29) goes through the selected files of the first
  one's turn: a diff window shows one range, its chain being of paths, so another turn's files
  showed against the first's range (found 2026-11-29). Through several turns, each file against
  its own turn, needs the chain to carry each file's range: not planned (2026-12-25).
- **The Project view's Delete takes them all,** without what's inside another of them (IntelliJ's
  `PsiTreeUtil.filterAncestors`), asked in DeleteUtil's words: "Delete 2 files and 1 directory?",
  with the warning for directories ("in the selected directory(s)"), files counted first (Claude's
  choice: IntelliJ's order is a hash map's). Each goes to the trash in turn; one the trash won't
  take stops the rest, said so, and the view is read again all the same.
- **Delete in the Commit window** (added 2026-12-28, Ido's report): the same command, key and
  question as the Project view's, as IntelliJ has one action in both (`$Delete`, in its
  `ChangesViewPopupMenu`; `ChangesListView` gives it a `VirtualFileDeleteProvider` for whatever's
  selected, read from its source). It takes every file selected, unversioned, changed or ignored, a
  folder's or a group's with it, but those deleted already. In the commit message, Delete is the
  text's. Claude's choices, open to change: the Project view's words and Safe delete rather than that
  provider's own ("Are you sure you want to delete 2 selected files?"), and the Ignored Files group's
  own row, which can stand for all of `node_modules`, takes nothing.
- **The Project view's Cut, Copy and Paste take them all** (added 2026-12-04), as Delete picks
  them, read from IntelliJ's `CopyFilesOrDirectoriesDialog`, `MoveFilesOrDirectoriesDialog`,
  `CopyFilesOrDirectoriesHandler.copyImpl`, `MoveFilesOrDirectoriesUtil.doMove` and
  `SkipOverwriteChoice`:
  - The dialogs say what they are, in RefactoringBundle's words: "Copy specified files",
    "… directories", "… files and directories"; "Move specified files", "… directories", "Move
    specified elements". Copy asks no new name (each keeps its own), and Open in editor starts
    unchecked.
  - A file's name taken in the folder is asked about with Overwrite for all and Skip for all too;
    the answer holds for the rest.
  - Copy leaves out one pasted where it is; the first copy is selected, and opened if asked. Move
    is refused only when all are in the folder already ("Already in this directory"); one that is
    stays, and every file moved is opened if asked. One the host refuses stops the rest, said so.
  - What's cut shows greyed, each of them, until it's pasted or Escape lets it go; a paste that
    skipped them all keeps them cut.
- **The shelf's Unshelve and Delete take every list selected** (added 2026-12-04), or the lists of
  the files selected, each once, in turn, as IntelliJ's (`UnshelveWithDialogAction`'s
  `unshelveMultipleShelveChangeLists`, `MyShelveDeleteProvider`); one the host refuses stops the
  rest, said so. Asked first, as for one: "The changes of 2 shelved lists …" (Claude's words, open
  to change: IntelliJ's asks nothing, and its deletion can be undone). Create Patch and Copy as
  Patch want one list (Claude's choice, open to change). A stash's Pop, Apply and Drop want one
  stash selected, as IntelliJ's `GitSingleStashAction` is enabled only then.
- **The Log's commit menu with several commits** (added 2026-12-04): its actions get them all, in
  the Log's order (`commits`). Copy Revision Number copies every hash, the oldest first, with
  spaces between, as IntelliJ's `CopyRevisionNumberAction` ("to pass to native client"). The
  actions for one commit are off, as IntelliJ's `VcsLogSingleCommitAction` and
  `GitSingleCommitEditingAction` (read from their source): New Branch, Checkout Revision, New Tag,
  Reset Current Branch to Here (`GitOneCommitPerRepoLogAction`, one a repository), Undo Commit,
  Edit Commit Message, Fixup, Squash Into, Interactively Rebase from Here, Push All up to Here;
  Compare with Local and Open on GitHub too (Claude's choice, not read).
- **A commit's files' actions take them all** (added 2026-12-22), a folder's files with it, as its
  Revert and Open Repository Version did: Edit Source opens each in turn, a hundred at most, as the
  Commit window's; Get from Revision makes each as the commit left it, asking once for those with
  changes here ("2 files have been locally modified.", Overwrite Modified Files: IntelliJ's words
  for several from memory, a claim), and one that can't be got stops the rest; Create Patch is of
  them all. Show Diff, Compare with Local and Compare Before with Local go through them, from the
  first; under a merge's "Changes to …", through those of the first one's parent, as a diff window
  shows one range. History Up to Here is one file's, off with several (Claude's choice, not read).
- **The shelf's Show Diff** (added 2026-12-22) goes through the files selected, of the first one's
  list; **Problems' Jump to Source** goes to each in turn, as Enter does there.
- **Agent Sessions' menu takes every session selected** (added 2026-12-22; Cerebro's own, so Claude's
  choices, open to change): Open, a tab each; Move to Group, to any group they aren't all in; End
  Session, those running. Rename is one's.
- **Create Patch… of several commits** (added 2026-12-04; it was off with several), as IntelliJ's
  Log (`VcsLogCreatePatchActionProvider`, on for any selection, read from its source): their
  changes zipped (`VcsLogUtil.collectChanges`, `CommittedChangesTreeBrowser.zipChanges`), oldest
  first, each file from before the first commit that changed it to after the last, a rename's
  paths joined, a file made then deleted left out. The host makes two trees from them in a
  throwaway index (each file as its commit has it) and the patch is git's diff of the two, so it
  applies where the oldest commit's parent left things (tested with `git apply`). Its message is
  each commit's subject, in the Log's order, a line each (`VcsLogGraphTable`'s
  `PRESET_COMMIT_MESSAGE`, the Commit column's values; that the column's value is the subject is
  a claim), so the file's name is theirs too. With commits that aren't one after another, the
  zip is IntelliJ's too: a change between them that isn't selected is in the patch where a file's
  ends are taken across it (IntelliJ's comment says "good enough" without the commits' topology).
- **Cherry-Pick and Revert Commits take them all** (added 2026-12-04), as IntelliJ's
  `GitApplyChangesProcess` (read from its source): each in turn, picked the oldest first
  (`VcsCherryPickManager` reverses the Log's order), reverted the newest first. One already there
  is skipped; conflicts left or a failure stop the rest, and say "However, cherry-pick succeeded
  for the following commits:" with those done. Then one notification for all, in GitBundle's
  words: "Cherry-pick successful" with each commit, "Applied 2 commits from 3" with which "were
  skipped, because all changes have already been applied.", or "Nothing to cherry-pick". Revert
  is "Revert Commits" for several, off with a merge among them.
- **Drop Commits takes them all** (added 2026-12-04), as IntelliJ's `GitDropLogAction` (a
  `GitMultipleCommitEditingAction`): each checked first (`git.editCheck`), the first refused stopping
  it; asked "Do you want to drop 2 commits from the main branch?" under "Drop Commits"; then the
  host's `git.drop` takes `hashes`, replaying from the oldest every later commit but those dropped,
  as `InMemoryRebaseOperations.drop`. "Dropped 2 commits", each subject on its line, ten at most
  and then "...", as its `MAX_COMMITS_IN_NOTIFICATION`. Off with a merge among them.
- **Squash Commits** (added 2026-12-04), as IntelliJ's `GitSquashLogAction`, after Drop Commits in
  the commit menu: shown only for several, off with a merge among them. Each checked first; then
  "Squashed Commit Message", "Edit message for squashed commit" over the messages put together as
  its `GitSquashedCommitsMessage.prettySquash` (each once, two blank lines between, a `fixup!`,
  `squash!` or `amend!` one for a commit among them without that subject line); then the host's
  `git.squash` makes them one where the oldest was, with its author and dates, and the commits
  between them made again after it, as its todo model's `unite` (the in-memory rebase drop uses,
  shared). "Squashing…", "Commits Squashed" with Undo, "Could not Squash Commits", in GitBundle's
  words. The check refuses during a merge or rebase in the words "Cannot squash during merge", as
  Drop's does (Claude's choice: IntelliJ's Squash, as its Drop, doesn't prohibit that state; open
  to change). The messages are taken in the Log's order, newest first (a claim: IntelliJ's
  selection order isn't read).
- **Not yet:** the rest of the trees' actions on several rows: the Log's Create Patch for several,
  if IntelliJ's Log takes them (above), and the other trees'.

## Multiple carets (2026-11-23)

Ido (2026-11-23, approving the backlog's proposal): "do multiple carets". The editor had one caret,
each command acting at the main selection. Now it has several (CodeMirror's
`allowMultipleSelections`), as IntelliJ's, in three parts; this is the first.

- **The mouse's carets are read from the keymap**, as IntelliJ's editor reads them
  (EditorImpl's `isToggleCaretEvent` and `isCreateRectangularSelectionEvent`, read from its
  source): Add or Remove Caret, Create Rectangular Selection on Mouse Drag and Add Rectangular
  Selection on Mouse Drag are placeholders there (`EmptyAction`), and here commands never on
  (`CARET_MOUSE`), so the Keymap page lists them and changes their shortcuts. IntelliJ's
  (`$default`): Alt+Shift+click adds a caret, or removes the one clicked; Alt+drag or the middle
  button's drag selects a rectangle, a range per line; Ctrl+Alt+Shift+drag adds one (it counts as
  both, as IntelliJ's). macOS's file takes them with Ctrl as Meta. VS Code's: Alt+click and
  Shift+Alt+drag (its sheets). Sublime Text's: its files' (Ctrl+click, Ctrl+middle drag; Cmd on
  macOS). A press that's both a drag's and a click's shortcut (macOS's middle button, Go to
  Declaration) starts the drag, and the click runs at the caret if it's let go unmoved.
- **The press that adds a caret is Cerebro's own**, not CodeMirror's: CodeMirror reads Shift,
  held in Alt+Shift+click, as extending the main selection, and the new caret was lost in it
  (measured in the test). A click let go where it was pressed, on another caret, removes it.
- **Add Selection for Next Occurrence** (Alt+J; Ctrl+G on macOS), **Unselect Occurrence**
  (Alt+Shift+J; Ctrl+Shift+G) and **Select All Occurrences** (Ctrl+Alt+Shift+J; Ctrl+Cmd+G), as
  IntelliJ's (`SelectNextOccurrenceAction` and the others, read from their source): with nothing
  selected, the word at the caret (`SelectWordUtil.getWordSelectionRange`, Java's identifier
  characters), and the search then matches whole words; else the selection's text, matching case.
  Next adds a caret on the next match after the main selection, made the main one; none after it
  says IntelliJ's "Not found, try again to search from top" (FindBundle), and the next press
  searches from the top. The search is kept only while the occurrence actions follow each other
  (IntelliJ's `isRepeatedActionInvocation`). Unselect removes the main caret, else the selection.
  In the Edit menu's Find, after Replace (`FindMenuGroup`). VS Code's: Ctrl+D and Ctrl+Shift+L
  (Cmd on macOS, its source's defaults); Sublime Text's, its files'.
- **Add Carets to Ends of Selected Lines** (Alt+Shift+G; VS Code's Shift+Alt+I), as IntelliJ's
  `AddCaretPerSelectedLineAction`: a caret at the end of each line a selection's on, not a line it
  ends at the start of. In the Edit menu before Extend Selection (`EditSelectGroup`).
- **Claude's choices, open to change:** after Unselect, the main caret is the one before the one
  removed (IntelliJ's is the one added last, which Cerebro doesn't track); after Add Carets to Ends
  of Selected Lines and Select All Occurrences, the main caret is on the main one's line or match.
- **Typing, Backspace, Delete, the caret's moves and Escape** are CodeMirror's, which act on every
  caret; Escape leaves the main one alone, as IntelliJ's. So are Move Line, Delete Line, Start New
  Line, Duplicate Line or Selection, Comment with Line Comment and the Code Block moves.
- **The editor's own commands act at every caret** (added 2026-11-23, the second part), as
  IntelliJ's editor actions run for each caret (`EditorActionHandler`'s `runForAllCarets`): each
  caret in turn, alone, in the text as the carets before it left it, their changes one undo step
  (`atEachCaret`). Join Lines, Toggle Case, Comment with Block Comment, Start New Line Before
  Current, Split Line and Move Statement; Move Statement Down from the last caret back, so one
  caret's lines aren't moved into by the one above's (Claude's choice, open to change). Extend
  Selection grows each selection, and Shrink Selection takes them all back a step.
  Cyclic Expand Word (changed 2026-12-04, read from `HippieWordCompletionHandler`'s
  `insertStringForEachCaret`): the word is the main caret's, put at every caret, each replacing as
  many characters before it as the main caret's word has, across a line's start too, as IntelliJ's.
- **Clone Caret Above and Below** (added 2026-11-23, the third part), as IntelliJ's
  CloneCaretActionHandler and CaretImpl's `clone`, read from their source:
  - Each caret furthest from where the run started gets a clone a line on, at the column it started
    from (a tab counted to its stop), at a short line's end. The newest clone is the main caret.
  - A run turned back takes the furthest clones away again.
  - A selection's clone has its ends at their columns, and goes on past lines too short to hold it.
  - There's no clone past the first or last line, nor onto a caret already there.
  - The run is kept through moves with Shift, as IntelliJ's `isRepeatedActionInvocation`, and
    forgotten as anything else is done.
  - IntelliJ's keymaps give them no keys: a double Ctrl (Alt on macOS) held with Up or Down runs
    them where a keymap gives them none, as ModifierKeyDoubleClickHandler does (each step within
    300 ms). Its double Ctrl with Left, Right, Home and End isn't taken: those actions have keys in
    every keymap, which leaves them the keymap's there too.
  - VS Code's Add Cursor Above and Below are these, on its keys: Ctrl+Alt+Up and Down, Cmd+Alt on
    macOS, and Shift+Alt on Linux, where Copy Line Down takes Ctrl+Shift+Alt+Down (its source's
    `linux` keys; Cerebro's VS Code keymap had Windows' there). Sublime Text's are its file's.
- **Column Selection Mode** (added 2026-12-04), as IntelliJ's `ToggleColumnModeAction` and the
  editor actions that check `isColumnMode` (read from their source):
  - Edit → Column Selection Mode, and in the editor's menu after Paste, checked while it's on, per
    editor. `$default`'s Alt+Shift+Insert; macOS's Shift+Cmd+8 (its numpad `*` too, which a keymap
    here can't name); none in VS Code's, whose toggle has no key (`toggleColumnSelection.ts`).
  - Turned on, the selection becomes a block, a range a line at the anchor's and the head's
    columns, the other carets dropped; turned off, the carets become one selection, from the far
    caret's anchor to the main caret. IntelliJ's own test's cases (`ToggleColumnModeActionMultiCaretTest`).
  - While it's on: Shift+Up and Down clone the carets (`MoveCaretUpOrDownWithSelectionHandler`),
    Shift+Page Up and Down a page of them (`PageUpWithSelectionAction`), Ctrl+Shift+Home and End
    select a block from the far caret's anchor to the text's start or end
    (`TextStartWithSelectionAction`), Delete leaves a caret at a line's end alone rather than join
    the lines (`DeleteInColumnModeHandler`), and a plain drag selects a block, its columns past a
    short line's end counted by the characters' width. Their keys are CodeMirror's for the moves
    with Shift, as everywhere else in the editor.
  - IntelliJ's carets go past a line's end in it (virtual space); CodeMirror has none, so a short
    line's caret is at its end, and the block's columns are taken up again on longer lines.
- **Not yet:** IntelliJ's limit on carets, and its Create
  Rectangular Selection (Alt+Shift+middle click); virtual space, in Column Selection Mode.

## The app's icon (2026-11-23)

Ido's icon for Cerebro: a C between code brackets, with a network of dots and lines from its centre.
He asked for a variant for small sizes, the C with its centre dot alone, and left its tile, margins
and colours open, "to better fit any use case", and for SVG files, with ICO and PNG only where a
use needs them. Claude's choices below are open to change.

- **Three SVGs**, the source, in `packages/playground/public/icons/`: `cerebro.svg` (the full icon),
  `cerebro-small.svg` (the C and its dot, larger, for 32 px and under: at 16 px the full icon's
  brackets, dots and thin lines ran together, seen rendered) and `cerebro-macos.svg` (the full icon
  for macOS's Dock: the tile 840 of 1,024 px, the rest margin). The C, brackets, dots and lines are
  Ido's, unchanged; the tile is a blue gradient (`#5b6cff` to `#2b37c9`) with a faint light edge.
  Changed 2026-11-23 (Ido: "the icon really does look smaller" in the Dock): measured in his
  screenshot, the navy tile at 824 was 100 px wide, its neighbours 101–103, but it read smaller as
  dark on the dark Dock, where the others are bright. The tile grew to 840 and went a brighter
  blue, Ido's pick of three (two blues and a violet) pasted into his screenshot at the measured
  size: "I prefer a blue tone over the violet one".
- **The web page's favicon** is the small SVG.
- **A window's icon is a PNG or an ICO**: Electron takes a JPEG or PNG for one (its `BrowserWindow`
  typings), and an ICO on Windows. Linux gets `cerebro.png` (256 px, shown at 64); Windows
  `cerebro.ico`, the small icon at 16, 24 and 32 px and the full one at 48, 64 and 256 (read by
  Windows' Electron, measured); macOS's windows have none, and the Dock's is set at startup to
  `cerebro-macos.png` (512 px). They're in `packages/app/icons/`, made from the SVGs by
  `npm run icons -w @cerebro-ide/app`, which draws them with Playwright's Chromium (already the e2e
  tests') and writes the ICO itself (PNGs in an ICO's directory). A test fails when an SVG changes
  and they aren't made again: the script records the SVGs' hash.
- **Rejected:** a dependency to draw SVGs (resvg, sharp): one more, for files made rarely.
- **Not yet:** the installer's icons (`.icns` for macOS, the ICO for the installer itself), with
  the installer (`docs/backlog.md`). The name "Cerebro IDE" (Ido, 2026-11-23) waits for it too: in
  development macOS names the app by Electron's own bundle ("Electron"), which `app.setName` doesn't
  change (its typings: "does not affect the name that the OS uses"), and renaming the app moves its
  data folder; a release names its bundle and can move the folder once.

## ESLint and Stylelint (2026-12-24)

WebStorm parity: a project's own rules, broken by what an agent (or a person) wrote, are seen while
reading it. What WebStorm does here, and its words, are from memory, a claim. Claude's choices, open to
change.

- **The project's own ESLint, by its own configuration:** the closest `eslint.config.*` above the file,
  else the closest `.eslintrc*` or `package.json` with `eslintConfig`, and the `eslint` package found
  from there, run in that folder. Without either, nothing's said. Tried with 10.13; the ways in for 8
  and 9 are from ESLint's documentation as remembered, a claim.
- **A project's asked about first,** by a balloon, once, as a file it would be run on is opened: Run
  ESLint, or Don't Run, kept for the project (the Repository level, which is in Cerebro's storage, not
  the project's files). A configuration is code, and opening a file of a project just cloned would run
  it. Rejected: on by itself, as WebStorm's, which asks whether the whole project's trusted instead.
  Whether there's an ESLint is looked up without running it.
- **In a process of its own,** the host's entry point run as Node, one for each folder with a
  configuration: it runs the project's code, which may be slow, never end, or leave with
  `process.exit`. One question at a time; of a file, only the last asked. It's ended after 60 s on one
  question, 5 minutes unasked (guesses), and when the configuration's own file changes; one it imports
  isn't watched.
- **With the language server's problems,** in the editor, diffs, the Problems window and on the names
  of files with errors: "ESLint: Unexpected var, use let or const instead. (no-var)", in the severity
  the configuration gives. The server's show first; ESLint's stay as they were until it answers, so a
  slow rule holds nothing up. The first answer took 0.9 s, with typescript-eslint's rules (measured).
  A text it can't parse is left to the server, where that has an error there.
- **Alt+Enter** at one: "ESLint: Fix 'no-var'", what the rule suggests, and "ESLint: Fix the whole
  file". Then "ESLint: Suppress 'no-var' for current line", and "for current file" (WebStorm's words, a
  claim), by ESLint's own comments: added to the one there, before its reason, else a new line, after a
  script's `#!`; in braces among an element's children, and none for a line within a string, a template
  or a comment. Not in Vue's or HTML's files, whose comments differ by place. **Fix ESLint Problems,** in the editor's menu and Find Action, is the last by itself. Each is
  an edit undo takes back. **Run eslint --fix on save,** off to start with, comes before Prettier's.
- **Settings → Languages & Frameworks → JavaScript → ESLint:** Run ESLint (Ask for each project, On,
  Off), Run for files (WebStorm's glob, a claim), and on save.
- **Why it can't** (a configuration that throws, a plugin that isn't installed) is said once, in a
  balloon, until it has worked again.
- **Stylelint too** (added 2026-12-24), for `.css`, `.scss`, `.sass` and `.less` files, all as above:
  asked about by itself, its own page in Settings (Languages & Frameworks → Style Sheets → Stylelint),
  Fix Stylelint Problems, and its rules suppressed by its comments (`/* stylelint-disable-next-line … */`).
  The two are one piece of code, told apart by what each is given. Measured with 18.3.0; a fix for each
  problem by itself comes from 16.15, a claim, and before that only the whole file's. What's wrong
  with a rule's options in its configuration is said at the file's top. Where the settings name both for
  a file (`.vue` given to Stylelint), it's ESLint's (Claude's choice, open to change).
- **Not yet:** a folder's or
  the whole project's problems; the package or configuration named in Settings; Yarn's Plug'n'Play;
  the code style taken from ESLint's rules; both linters on one file.

## Inspect Uncommitted Files (2026-12-24)

WebStorm's Inspect Code with its Uncommitted Files scope, from memory, a claim. An agent's work is over
several files, and what's wrong in them was told one open editor at a time, or, its errors alone, once one
committed. Claude's choices, open to change.

- **In the Code menu and Find Action:** every file changed since the last commit, new ones too, is asked
  about as its editor would: its language server, and the project's ESLint or Stylelint where it's run.
  Errors and warnings are listed in the Find window by file, a line each with its message, and Rerun
  asks again. A server's hints aren't listed, as the editor draws no wave for them.
- **What isn't known is said:** "2 errors in 4 uncommitted files; 1 file can't be inspected", for one no
  server or linter answers about. With nothing found a balloon says so, and of how many files.
- Eight files at a time (a guess), the status bar showing how far it is; a click there stops it, as
  with Reformat Code on a folder, whose pass over files it shares. What was found by then is shown.
- **Inspect Code in the Project view's menu** (added 2026-12-24) does the same for the files and
  folders selected there, a folder's as Go to File lists them, without what git ignores. Not on the
  worktree itself: that's the whole project.
- **A file asked about only for this is closed again in its language server** (changed 2026-12-25):
  left open, this repository's 865 TypeScript files took its server 1.7 GB, against 0.4 GB closed
  (measured). So with the commit's checks.
- **Not here:** the scope chosen in a dialog, and the whole project, which is the Problems window's
  Project Errors tab ("Errors and warnings in the editor").

## Typos (2026-12-24)

WebStorm's Typo inspection, on by default: a misspelled word in what an agent (or a person) wrote is
seen while reading it. Claude's choices, open to change; WebStorm's words and behaviour are from
memory, a claim.

- **Chromium's spell checker, which Electron has,** asked by the page through the preload
  (`webFrame.isWordMisspelled`): no dependency, no dictionary to ship. A word took about 0.1 ms, and
  each is asked about once (measured in the sandboxed app). Rejected: a JavaScript spell checker
  with its dictionaries, a dependency for what's there already.
- **American and British English together:** a word either knows is right (measured: "color" and
  "colour" both pass). On macOS the system's checker is used, which finds the language itself.
- **The dictionaries come from Google's server** the first time, as Electron's documentation says of
  its checker, and are kept; Electron already did so for American English. Only the dictionaries are
  asked for: the words are checked on the machine. Until they're there, nothing is marked; the page
  tries for a minute, then not until its next start.
- **What's checked:** comments, strings of several words, names where they're declared, and the prose
  of Markdown and JSX. **Passed over:** words under four letters, in capitals or with capitals inside,
  what looks like code (paths, addresses, `snake_case`, what's in backticks), and the names the file
  itself has.
- **Programmers' words** (`worktree`, `stdout`) are a list of Cerebro's own in
  `playground/src/spelling.ts`, picked from what its own 850 files had marked and other common ones.
- **The mark** is a green wave, apart from errors' and warnings', and the pointer on it says "Typo: In
  word '…'". Alt+Enter offers the checker's suggestions, and Save to dictionary. In a name where
  it's declared, a suggestion renames it everywhere, as Rename does, so no use of it is left behind.
- **Settings → Editor → Proofreading:** Check spelling, and the accepted words, for every project or
  for one.
- **A project's own dictionary** (added 2026-12-24): Alt+Enter has Save to project dictionary after Save
  to dictionary, for a word that's right in this project alone. Its words are added to those of every
  project, where another setting's value would replace it; they're kept as the project's other
  settings are, shared by its worktrees, not in a file of the repository.
- **In a diff too** (added 2026-12-24), on the file's side alone: what an agent wrote is mostly read
  there, and what's gone is nothing to mend. Alt+Enter offers there what it does in the file.
- **A commit message's typos** (added 2026-12-24) are marked too, as WebStorm's commit message
  inspection's: in the Commit window, as a commit is reworded, squashed or rebased, and in a merge's and
  a tag's message. Read as Markdown, so what's in backticks isn't looked at. A text field can't mark a
  part of its text, so the same text lies over it, unseen but for the waves. Alt+Enter at one changes
  or accepts it, and the field's own undo takes it back. **Rejected:** Chromium's own marking of a
  field, which knows neither the words accepted nor a programmer's.
- **Counted in the editor's corner** (added 2026-12-24), after the errors and warnings, by a green wave
  of Cerebro's own drawing, so the tick means there are none; F2 goes to them when there's nothing
  worse, and the bulb shows at one. For this the whole file is gone through as it opens and once an
  edit has settled, 200 lines at a time, so typing doesn't wait. The marks are still made at once, for
  what's in view. The Problems window doesn't list them, nor does the error stripe mark them: what they'd
  bury there is worse than a typo.
- **In a merge's result too** (added 2026-12-24): marked, counted and gone to (see "Merge conflicts").
- **Not yet:** names in languages whose grammar doesn't tell a declaration; other
  languages.

## Actions on Save (2026-12-24)

WebStorm's Settings → Tools → Actions on Save, and the two commit options like it: what an agent
leaves untidy is tidied without asking for it. Claude's choices, open to change; what WebStorm does
is from memory, a claim.

- **Reformat code and Optimize imports,** each off to start with, on a page of their own; a project
  can have its own, as with other settings. The same two are in the commit options, and in Settings
  → Version Control → Commit, for every project: before a commit, the files in it are changed, saved,
  and then checked, so the checks see what's committed.
- **What the editor's actions do,** from the file's language server (`tidy.ts`): the imports first,
  then what that made formatted, with the file's Code Style and `.editorconfig`. One change, which
  undo takes back. A file with no server, or whose server doesn't format, is left as it is, and so is
  one typed into meanwhile.
- **On every save,** the one made when idle too, as Prettier's Run on save. Prettier's runs after
  these, so where both are on it has the last word.
- **A save waits two seconds at most** for a language server, which may be starting: then the file's
  saved as it is. The two seconds are a guess. A commit waits as long as it takes, with Skip.
- **On files and folders too** (added 2026-12-24): Reformat Code… and Optimize Imports… in the
  Project view's menu, and by their keys while the view has the focus, for all that's selected in it.
  - They're the editor's own commands, as Rename is, so a keymap gives each its keys once.
  - A dialog asks first: whether folders' folders are included, whether only what changed since the
    last commit is, and, for Reformat Code, whether imports are optimized too. A folder's files are
    those Go to File lists, without what git ignores; a file selected by itself is taken regardless.
  - Eight files are asked about at a time (a guess), the status bar says how far it is, and a click
    there stops it, what's done staying done. 300 small TypeScript files, imports and format, took
    3.6 s (measured in the app, one run).
  - What changed is saved, and Undo in one of the files offers to undo it in all, as for Rename. A
    file that stays as it is isn't kept as an open document, since those are read again every few
    seconds.
- **Only the lines changed since the last commit,** as WebStorm's "Changed lines" (added 2026-12-24),
  so a file never formatted doesn't change all over with an agent's few lines: Reformat changed lines
  only, for saves and for commits apart, in Settings, off to start with; and Only changes since the
  last commit in the Project view's dialog, which takes only the files changed too.
  - The lines are those the gutter marks. The server is asked for one part after another, the last
    first, each as the ones after it left the file.
  - A file the last commit hasn't, or a folder without git, is formatted whole. A server that can't
    format a part of a file changes nothing then. Imports are optimized in the whole file.
- **Not yet:** only some kinds of files (its file masks and scopes), Rearrange Code, and Code Cleanup.

## Files' encodings (2026-12-23)

Toward WebStorm's editor (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"), and a fix: files were read and written as UTF-8 only, so in one that isn't, each byte that
isn't UTF-8 was read as U+FFFD, and saving any edit wrote that over all of them. The choices below are
Claude's, open to change; what WebStorm does is from memory, a claim.

- **A file's bytes say what they are where it's Unicode:** a byte order mark (UTF-8, UTF-16), or valid
  UTF-8. Anything else is in the encoding chosen for the file, or in windows-1252. That has a
  character for each of the 256 bytes (measured in Electron's and Node's `TextDecoder`), so whatever the
  file really is, it's saved with the bytes it had but for what was changed. WebStorm reads such a
  file in the project's encoding, UTF-8, and warns: rejected, as its characters are lost.
- **Written in what it was read in.** Text its encoding hasn't isn't written: saving says which
  character, and to choose UTF-8.
- **The status bar says it, and its menu changes it,** as WebStorm's: three of Unicode's and nineteen
  of one byte a character. The file's converted, and saved at once. For one that isn't Unicode, whose
  encoding may be the one chosen, it's asked: Reload or Convert. One of ASCII alone is the same in each:
  what's added is written in the one chosen.
- **The encoding chosen is kept by the file's path,** in the page's storage, and follows it renamed or
  moved. An agent rewriting the file as UTF-8 is still seen: its bytes say so.
- **Everywhere its text goes through Cerebro:** diffs, versions, the merge window (written in the
  versions' encoding, or UTF-8 when a side has become that), blame, and the Local History, which keeps
  the file's bytes. Patches (Unshelve, Cherry-Pick and Revert Selected Changes, undoing a turn, Create
  Patch) go from git to git in a file, never read as text: as text, a Latin-1 line added would have
  been written with U+FFFD.
- **The encoding chosen is every version's** (added 2026-12-24): diffs, the marks of changed lines,
  blame, who wrote each line, repository versions, the file's and the selection's history, the Local
  History, and the merge window, which writes it so too. Before, those read a file that isn't Unicode
  as windows-1252, so each of its lines looked changed (seen in the app: a windows-1255 file with one
  line changed, only that one marked now). It's the one chosen for the file as it is, for an earlier
  version in another encoding too; a diff open meanwhile shows it once it's read again.
- **Not yet:** East Asian encodings (more than a byte a character, some of whose bytes
  don't come back the same); a project's or folder's encoding, and `.editorconfig`'s `charset`;
  Find in Files for a text that isn't ASCII itself, in a file that isn't Unicode: ripgrep looks for its
  UTF-8 bytes.

## Find Usages in the Find window (2026-12-23)

WebStorm parity, Claude's choices, open to change. Until now Find Usages listed file names and line
numbers in a popup, without the lines. That WebStorm has the two below, on these keys, is a claim,
from memory: its help pages couldn't be read that day.

- **Find Usages (Alt+F7) fills the Find window,** as Find in Files' Open in Find Window does: a tab
  "Usages of 'x'", the lines by folder and file with each usage bold, the line's file beside them,
  Next and Previous Occurrence. A line with several is there once.
- **Show Usages (Ctrl+Alt+F7, Cmd+Alt+F7 on macOS) is the popup,** now with each line's text. It's also
  what Go to Declaration shows on a declaration, and a click on code vision's usages.
- **None found** is said at the caret, and the Find window is left as it was.
- **Name matches still say so:** "by name" in the window's title, the popup's heading as before.
- **The lines are the files' as edited** where they're open, else read by the host in one request
  (`fs.lines`), one file after another.
- **Both are in Edit → Find,** with Highlight Usages in File.
- **Rerun,** in the Find window's header, searches the selected tab's again, in its place: usages, or
  a Find in Files. A symbol's are found from where its name is now, the nearest to where it was asked
  about, so it holds as the file is edited.
- **Recent Find Usages** (Edit → Find) lists the worktree's last 20 symbols whose usages were found, to
  find them again; until the app closes.
- **Grouped by what each does** (added 2026-12-23): Writes, Calls, Reads and references, Imports, in
  that order, over the folders and files; Usage Type in the window's Group By menu, on at first
  (IntelliJ's too, from memory, a claim; its groups are finer, these are Claude's, open to change).
  A line with several is under each. Which are writes the language server says (each file's
  highlights: 25 ms for 41 files, measured); a call is a name with a `(` after it, and an import a line
  that is one, so a name on its own line in an import of several lines counts as a read.
  By name, without a server, none is a write.
- **A file's or a folder's** (added 2026-12-24), from the Project view's menu or its key there: who
  imports it. They're the places renaming it would change (LSP's `workspace/willRenameFiles`, which
  only asks: nothing's renamed), so an import by an alias or without the extension counts. Where the
  servers know of none, or only of links in documents, pages and style sheets, the lines with the
  file's name are with them, "by name" in the title: no server knows who imports a picture or a style
  sheet from a script. Its own mentions of itself aren't usages.
- **Not yet:** Find Usages' own options.

## Every file's diff in one tab (2026-12-23)

WebStorm parity, Claude's choices, open to change. WebStorm has a combined diff (a claim, from
memory: its help pages couldn't be read that day), so its details here are Claude's. It's for reading
an agent's work, or any change, from top to bottom without opening each file.

- **Show All Diffs,** beside Show Diff: in the Commit window (the uncommitted changes), Agent Changes
  (the selected turn's, or a session's under All changes) and a commit's files in the Log. It needs no
  file selected. Not where only a diff window can open, such as the Push dialog. A merge's are all it
  changes against its first parent, or against the one a row is chosen under in Changes to ….
- **One tab, the files' diffs one under another,** under one toolbar: Next and Previous Difference go
  on to the next file at once, without the second press a diff window asks for, as it's in view. The
  viewer and the settings are every diff's. The sides' changes are always lined up, as they scroll
  with the page.
- **A file's name stays at the top** while its diff scrolls by; it folds the file, and has Jump to
  Source. A deleted file starts folded.
- **A diff is made as it's scrolled near,** so a change of many files opens at once.
- **Thousands of files scroll** (added 2026-12-24), measured in the app on 2,000 changed files, 40,000
  pixels scrolled: the page held up 56 times for 50 to 190 ms before, 18 for 55 to 101 now. Two causes:
  each editor made a theme of its own for its text's size, which had the browser style every other
  editor again (all of CodeMirror's are in one style sheet) and stayed after it, so there's one for
  each size now; and the files not made yet, which `content-visibility` has the browser skip.
- **It follows the files** where one side is as they are now; a file's diff and the caret in it stay
  as others come and go. Switching the viewer keeps the file at the top (without that it jumped three
  files on, measured).
- **A session's files can be marked as reviewed** (added 2026-12-24), by a checkbox beside each name:
  the same marks as Agent Changes'. A file marked folds, and Next and Previous Difference pass it
  over, so what's open is what's left to read; it unfolds when the mark goes, as it does when the agent
  changes the file again. A file folded while it's read to its middle stays at the top.
- **Not yet:** a window of its own.

## Full Screen, Distraction Free and Zen modes (2026-12-23)

WebStorm parity: View → Appearance's modes, by its documentation ("IDE viewing modes"); details are
Claude's, open to change.

- **Distraction Free Mode:** the editor alone, its text in the middle: no tool windows, stripes, tabs or
  status bar. The tool windows still open by their keys. Leaving it shows again those it hid, unless
  one was opened meanwhile. 120 columns wide, WebStorm's Hard wrap at by default; a split and a diff
  take the whole width. The toolbar stays: it's the window's title bar, with its buttons.
- **Full Screen,** in the app alone, as the system's own controls do it too.
- **Zen Mode** is both, the toolbar away until the pointer's at the screen's top edge.
- They're kept between runs. **Keys:** Ctrl+Cmd+F for Full Screen on macOS (a claim, from memory);
  VS Code's Ctrl+K Z for Zen Mode in its keymaps; none else, as WebStorm's documentation gives none.
- **Quick Switch Scheme…** (added 2026-12-24), in View, with IntelliJ's Ctrl+`: a "Switch" popup of
Theme, Keymap and View Mode, numbered, what's in use checked. Its words and order are from memory, a
claim; IntelliJ's code style and editor colour schemes aren't there, as Cerebro has none. Ctrl+`
  was Dark Theme's until there was this; Dark Theme keeps its keys in VS Code's keymaps.
- **Tool Window Bars and Status Bar** (added 2026-12-24), under the modes and in Settings →
  Appearance: each hidden or shown on its own, as WebStorm's (their names from memory, a claim). With
  the bars hidden the tool windows open by their keys and from the menu.
- **Presentation Mode** (added 2026-12-24), in the app alone: Zen Mode with the editors (diffs too) in
  a larger font, 24 by default, from Settings → Appearance ("Presentation mode font size"; the name and
  the 24 from memory, a claim). Increase and Decrease Font Size change that size while in it. Leaving
  Distraction Free or Zen Mode leaves it too.
- **Find Action names a command by what it would do now** (added 2026-12-24), as the menus do: Exit
  Presentation Mode in it, Undo Typing, Restore Tool Windows. It knew them by one name before, so the
  way out of a mode wasn't found.
- **Compact Mode** (added 2026-12-24), under the bars and in Settings → Appearance, off to start with,
  as WebStorm's (its place from memory, a claim): the toolbar, the tool windows' headers and bars, the
  tabs, the status bar and the rows of trees, menus and popups are lower, the text as large. Its sizes are the theme's
  (`:root.cerebro-compact` in themes.css; Claude's, not measured from WebStorm): a toolbar of 35 pixels
  for 43, headers and tabs of 32 for 40, trees' rows of 20 for 24, menus' and popups' of 22 for 26,
  26 for the status bar's 32. The
  app draws the window's controls at the toolbar's height (`setToolbarHeight`).
- **Not yet:** hiding the toolbar, which is the window's title bar.

## The editor's tabs, as Settings say (2026-12-23)

WebStorm parity: its Editor → General → Editor Tabs, by its documentation, which gives one default,
the limit's. The other defaults and what's below are Claude's, open to change.

- **A tab limit** of 10 in each split, WebStorm's default: one more opened closes the tab not used for
  longest, which Reopen Closed Tab brings back. Tabs kept open when switching aren't counted or
  closed, as WebStorm's pinned ones aren't closed; nor are agent sessions', kept or not: an agent at
  work would be out of sight. Saved tabs over the limit reopen, and go as another is opened.
- **A file's name with its folders** where another of its name is open: as many as tell them apart
  (`a/index.ts`, `b/index.ts`). On.
- **Sort tabs alphabetically,** and **Open new tabs at the end:** off. Sorted, the kept ones stay
  first; a tab dragged stays where it's put until the next is opened.
- **When the current tab is closed, activate** the one on the right (as before), on the left, or the
  most recently used.
- **Show file icon, Show file extension, Show full path on mouse hover:** on.
- **Tab placement** (added 2026-12-24): at the top, the bottom, or nowhere, where the Switcher and
  Recent Files are the ways between files. Hidden, the tab bar's own buttons (a
  Markdown file's layouts, a session's views) are too; their commands stay in Find Action.
- **Tabs that don't fit** (added 2026-12-24): one row that scrolls (as before), one row with each tab but
  the active one narrower and its name cut, down to 56 pixels, then scrolled; or several rows. Dragged among
  several rows, a tab lands in the row nearest the pointer.
- **Close button** (added 2026-12-24): on the right, on the left, or none; the middle button and
  Close still close. All three are WebStorm's (their names and choices from memory, a claim).
- **What follows a session's name** is there too ("Agent sessions").
- **Configure Editor Tabs…** in a tab's menu opens the page. Changes apply to the open tabs on Apply.
- **Not yet:** the tabs at the left or the right; the kept ones in a row of their own; a
  mark on modified files (they're saved by themselves), closing the unchanged first at the limit.

## View → Active Editor (2026-12-23)

WebStorm parity, Claude's choices, open to change. How an editor looks, for one and for all.

- **For one, View → Active Editor:** Soft-Wrap, Show Whitespaces, Show Line Numbers and Show Indent
  Guides, for the active tab's editor (a file's, or a repository version's) until the tab is closed;
  in its gutter's menu too, Soft-Wrap in the menu itself and the rest in Appearance. A log or a
  minified file wraps without every other file doing so. The names are IntelliJ's; the places in the
  menus, from memory, a claim. A file in two splits looks the same in both, where WebStorm's splits
  are each their own.
- **For all, Settings → Editor → General:** beside Soft-wrap lines, Show line numbers (on), Show
  whitespaces (off) and Show indent guides (on: new in Cerebro's editors, WebStorm's default, a claim).
- **The same pieces as the diffs' Appearance** (decision "The diff viewer, as IntelliJ's"). An
  editor's guides are its file's indent apart, as the status bar says it, and run on beside the code
  vision over a line; a diff's stay a tab size apart, broken at the room it leaves.
- **The guide of the caret's block** is in a brighter colour (added 2026-12-24), in an editor: the block
  its line opens or closes, else the innermost around it, so it's seen how far a block goes. IntelliJ
  marks one only with the caret in the guide's own column, a claim; the two colours are Claude's.
- **Not yet:** whitespace by place (leading,
  inner, trailing); the rest of WebStorm's submenu.

## Annotate in a diff (2026-12-23)

WebStorm parity, Claude's choices, open to change. As IntelliJ's `AnnotateDiffViewerAction`: who last
wrote each line of a diff, without leaving it.

- **From the gutter of either side,** right-clicked: Annotate with Git Blame, chosen again to close
  it. Each side is annotated on its own, in a tab and in a diff window, side by side and unified (one
  column there: a removed line has the left side's, another the right's, else the left's).
- **An agent's lines name their session** on the side that's the file as it is, and in a turn's
  snapshots (Agent Changes' diffs): a snapshot isn't in git's history, so its text is blamed.
- **In a diff window** what an annotation does (its turn, its session, the Log, another diff) happens
  in the project's window, which is brought to the front.
- **Not offered** on a side git has no history of: another file, an empty side, a file git hasn't
  committed, or the files as they were before a session.
- **Kept from file to file** in a diff window: a side annotated stays so in the next file, until it's
  closed. One with nothing to annotate, as an added file's left side, is passed over.

## Where a file was left (2026-12-23)

WebStorm parity, Claude's choices, open to change. A file's caret and scroll were kept while the
app ran, its folds not at all, and after a restart each open file was at its first line.

- **What's folded stays folded** when a file's tab is switched away from or closed, and opened
  again. Kept with the document (`EditorDocument.folds`), as its caret, its history and its scroll
  are; folded as the editor opens, so nothing moves under the eye.
- **Between runs, the caret, the line at the top and the folds** (`file-places.ts`), for the 200
  files moved in last, a closed file's too, in the browser's storage beside the layout, each
  window's its own. IntelliJ keeps these in its workspace file: a claim.
- **A file changed meanwhile** (an agent's work, a checkout): the caret and the top line are kept
  within the text. Its folds are dropped when the text's length differs, as they may be anywhere;
  a change that leaves the length the same isn't noticed.
- Going to a place in the file (a usage, a problem) goes there, as before.
- Seen in the app: a function folded at line 152, the window reloaded: the same caret and fold, the
  same line at the top.
- **Not yet:** the selection and several carets between runs (the caret only). A region folded and
  kept, then left again before its server answers, shows dots instead of its name.

## Tabs and splits: the rest of WebStorm's (2026-12-23)

For WebStorm parity (Ido, 2026-12-23: "where you make the decisions"). The actions and their names are
its documentation's ("Editor basics"); how each behaves where that says nothing is Claude's choice,
open to change.

- **Close Tabs to the Left, and to the Right:** those kept open when switching stay, as with Close
  Others.
- **Split and Move Right, and Down:** the tab in the new split alone; Split leaves it in both. Off for
  a group's only tab, which would stay where it is.
- **Move To Opposite Group, Open In Opposite Group:** with more than two groups, the next in reading
  order, round the end. **Unsplit** makes a group one with those it's split from, **Unsplit All**
  every group: their tabs come after its own, and its active one stays active. All four show in a
  tab's menu only while the editor is split.
- **Goto Next and Previous Splitter:** Alt+Tab and Alt+Shift+Tab on macOS, as WebStorm's; elsewhere
  those are the system's, so they have no key.
- **Hide All Tool Windows** (Ctrl+Shift+F12, "Maximize editor pane"; in View → Tool Windows), and
  again to bring back those it hid. A double click on a tab does it, as WebStorm's; on a preview's it
  makes the tab stay, as before.
- **Maximize Editor in Split,** in a tab's menu while the editor is split, and on Find Action: the
  group gets the space of every split it's in, the others left a twentieth each, still there to click;
  Normalize Splits puts the sizes back. A split made, gone or resized by hand ends it. The sizes saved
  between runs are those from before it. Its name and the double click staying Hide All Tool Windows'
  are a claim, from memory.
- **Not yet:** Stretch Editor; Detach. (A tab limit and sorting
  came the same day: "The editor's tabs, as Settings say".)

## Highlight Usages in File (2026-12-23)

For WebStorm parity (Ido, 2026-12-23: "where you make the decisions"): the usages at the caret
showed only while it stayed there. From WebStorm's documentation ("Search for usages"): Ctrl+Shift+F7
highlights "all usages of a symbol at caret within the file" and removes them, and F3 and Shift+F3
"navigate between highlighted symbols". The rest is Claude's choice, open to change.

- **Kept until let go:** run on one of them again, or Escape. Several symbols' may be kept at once.
  They move with the text; they aren't asked for again as it changes.
- **Where no server answers** (a language only coloured, as Go or SQL), the word, whole, wherever it
  is in the file. With text selected, everywhere that text is.
- **F3 is the find bar's** while it's open. Past the last usage it goes to the first.
- **In Edit → Find,** after Find in Files (its place there is a claim).
- **On `return` or `throw`, the function's exits;** on `break` or `continue`, its loop's; on `await`,
  the function's others. TypeScript's server answers so of itself, at the caret too (measured, and
  tested so a new version that stopped would show).
- **Not yet:** the same in Python, whose server says nothing of a keyword: the word is highlighted
  wherever it is in the file.

## Colours previewed in the gutter (2026-12-23)

For WebStorm parity (Ido, 2026-12-23: "where you make the decisions"). From its documentation ("CSS"):
"By default, WebStorm displays color preview as icons in the gutter", and "Click a color icon in the
gutter and pick the desired color in the popup". The rest is Claude's choice, open to change.

- **What's shown:** the colours of CSS, SCSS, Sass, Less and a page's styles, by the syntax tree: in
  hexadecimal, by name, by function (`rgb`, `hsl`, `oklch`, `color-mix`), as the browser reads them.
  Not one with a variable in it, nor the system's colours, whose names are other words too
  (`transition: background`). A line's first three, as many as the gutter has room for.
- **A click opens Chromium's own picker,** with its eyedropper: nothing to build. It has no alpha, so
  the colour's own is kept. It's light in the dark theme, though the page says it's dark (seen in the
  app; its look isn't the page's to choose, a claim).
- **Written as the one it replaces was:** `rgb` and `hsl` with their commas or spaces, hexadecimal in
  its case; any other in hexadecimal. Once, as the picker closes, so it's one step to undo.
- **Color preview** in the settings (Editor, General) turns it off.
- **Not yet:** Show CSS color preview as background; Change color on Alt+Enter; colours in scripts.

## More languages coloured in the editor (2026-12-23)

For WebStorm parity (Ido, 2026-12-23: "where you make the decisions"): WebStorm colours files it has
no support for (its TextMate bundles), and Cerebro showed all but the target languages as plain text,
SCSS and Less among them though its CSS server checks those. Choices of Claude's, open to change:

- **SCSS, Sass and Less** by `@codemirror/lang-sass` and `@codemirror/lang-less` (6.0.2 each, out
  since 2023): two new dependencies, by CodeMirror's author, as they parse as CSS's does, which the
  legacy modes' don't.
- **Vue and Svelte as HTML,** their scripts and styles in their own languages (`lang="ts"` too):
  no new dependency. What's theirs alone in a template isn't coloured as such.
- **The rest by `legacy-modes`,** which was there for Bash: C, C++, C#, Clojure, CMake, Dart, Diff,
  Dockerfile, Go, Groovy, Haskell, Java, Kotlin, Lua, Objective-C, Perl, PowerShell, Properties,
  Protocol Buffer, R, Ruby, Rust, Scala, SQL, Swift, TOML, XML. Colours and comments only: no
  servers, no folding by their syntax.
- **By name too:** `Dockerfile`, `CMakeLists.txt`, `Gemfile`, `.env`, `.editorconfig`, `.zshrc`,
  `Cargo.lock` and the like.
- **Their cost, measured:** the page's code grew by 169 KB (2.54 to 2.71 MB), read from the disk.
- **Colours in style sheets** (`#fff`) are coloured as numbers; they weren't at all. A patch's added
  and deleted lines have colours of their own.
- **Not yet:** PHP, GraphQL, Terraform and Makefile, which `legacy-modes` doesn't have.

## File nesting, and what the Project view shows (2026-12-23)

For WebStorm parity (Ido, 2026-12-23: "where you make the decisions"). From WebStorm's documentation
("File nesting rules", "Project tool window"); what it doesn't say is Claude's choice, open to change.

- **File nesting:** files of the same name in a folder, by their suffixes, one shown with an arrow
  and the others under it: `a.js` and `a.js.map` under `a.ts`. One level, as WebStorm's ("Multilevel
  nesting is not supported"): a child's own children go under its parent. Rules that lead round in a
  circle nest nothing, or none of those files would show.
- **On to start with** (the documentation doesn't say what WebStorm does), with rules for what
  compilers and minifiers write: the documentation names only `.js` and `.js.map` under `.ts`.
- **File Nesting…** in the view's Options turns it off and changes the rules, a line each
  (`.ts: .js, .js.map`), where WebStorm has a table: less to build, and quicker to change several.
- **A file with others under it opens** on a double click or Enter, as any file; its arrow shows
  them. An error in one under it underlines its name too, so a folded one isn't missed. Select Opened
  File finds a nested one.
- **Sort By:** Name, Type, Modification Time (Newest First, Oldest First). Folders are always by name,
  as WebStorm's; with Folders Always on Top off they go among the files when those are by name too,
  and stay above them otherwise, as they have no order in common.
- **File Details:** each file's time and size after its name. The host reads them only while they
  show or sort (`fs.list` with `details`), as the folders are read every two seconds.
- **Ignored Files** hides what git ignores, in the place of WebStorm's Excluded Files: Cerebro has no
  excluded folders of its own. **Scratches and Consoles** hides that node.
- **Compact Middle Directories** (its name in WebStorm is a claim, from memory), on: a folder with
  nothing but another folder in it is one row with it (`src/main/java`), named and acted on as the
  innermost. The host finds them (`fs.list` with `compact`), so a folder's still one request; links
  aren't followed.
- **A folder of thousands opens at once** (added 2026-12-24): one of 5,000 files, in a repository of
  10,000, took 1.05 s, the window frozen for 0.36 s of it; now 0.09 s, with no freeze (measured in the
  app). The time was in sorting names with `localeCompare`'s options (a collator kept instead), in
  looking for each file's nested ones among all, and in `git check-ignore`, which looks each name up in
  the whole index: the patterns are asked first, and only what they match is looked up.
- **Not yet:** Members, Customize Tree Views, scope views.

## Go to Test, and Reopen Closed Tab (2026-12-23)

WebStorm parity, where Claude decides: two of its actions Cerebro lacked. Neither's details were
found in its documentation: the words and keys are from memory, a claim, and the rest is Claude's
choice, open to change.

- **Navigate → Test** (Ctrl+Shift+T; in the editor's Go To menu too): from a file to its tests, and
  named Test Subject on a test, back. By their names: `a.test.ts`, `a.spec.ts`, `a-test.js`,
  `a_test.go`, `test_a.py`, and files in Jest's `__tests__`. A test's language is its subject's;
  JavaScript, TypeScript, Vue and Svelte count as one. One found is opened; several are listed, the
  nearest folder first; with none, a notification says so.
- **Reopen Closed Tab,** in an editor tab's menu: the last closed of the last 50, in the active
  group, where it was in its own. Each worktree's editor has its own. Not a file deleted, nor a
  session ended; a file renamed since opens under its new name. IntelliJ gives it no key; VS Code's
  keymaps and Sublime Text's have theirs, Ctrl+Shift+T, so Go to Test has none there, nor in
  Eclipse's and Visual Studio's, which use it for Go to Class and Go to File.
- **Navigate → Related Files…** (added 2026-12-24; Ctrl+Alt+Home, Ctrl+Cmd+Up on macOS; in the Go To
  menu too), WebStorm's Related Symbol: a file's tests, the files beside it with its name
  (`card.module.css` of `card.tsx`), those it names by their paths, and those that name it, listed in
  those groups; an only one is opened. A script's imports of scripts are left out, as Go to
  Declaration and Find Usages have them. Paths are read as text in quotes or brackets, so an alias
  (`@/card.css`) isn't followed.
- **Not yet:** creating a test where there's none (an agent does); closed tabs kept between runs.

## Lines changed since the last commit, marked in the gutter (2026-12-23)

WebStorm parity, where Claude decides: the editor had no change markers, the main way to see an
agent's edits while reading a file. As WebStorm's documentation has them; Claude's choices, open to
change.

- **A bar beside lines added or modified, a triangle where lines are gone,** each kind in its own
  colour, beside the text and on the error stripe. The colours are Claude's, not measured.
- **Against HEAD, not the index:** Cerebro shows no staging area, and its diffs compare with the last
  commit too. The file's text there comes from the host (`git.committed`), under its old name if it's
  been renamed. Read as the file opens and again as the repository's refs change. A file the last
  commit hasn't (new, a scratch file) or one that isn't text has no marks. Line breaks aren't
  compared: git may write CRLF where the commit has LF.
- **Compared in the editor,** with the diff's own comparison, 150 ms after the last edit (a claim);
  the marks move with their lines until then. Typing in a file of 25,000 lines with 100 changes gave
  no task over 50 ms (measured).
- **A click on a mark** shows the lines as they were, what went from them marked, under a toolbar:
  Previous Change, Next Change, Rollback Lines, Show Diff, Copy. WebStorm's documentation shows the
  popup and names Rollback and Show Diff; the rest is from memory, a claim. Show Diff opens the
  file's diff at the line, in a window or a tab as other diffs. Escape, an edit or moving the caret
  closes it.
- **Next Change, Previous Change** (Ctrl+Alt+Shift+Down and Up, in the Navigate menu) go from the
  caret and show the same popup. **Rollback Lines** (Ctrl+Alt+Z) puts back the changes the
  caret or the selection is on, as one edit, which Undo names; of a change, only the lines selected
  (added 2026-12-24), where each was added or has the one it was: a part of what an agent wrote is
  turned down so. Where the lines were more or fewer, it's all of the change, as from a caret. The
  keys are IntelliJ's from memory, a claim; VS Code's keymap on Linux and Visual Studio's have other
  uses for the first two, so none there.
- **Settings → Version Control** has WebStorm's three, in its words: Highlight modified lines in the
  gutter (on), in error stripe on the scrollbar (on), and lines with whitespace-only modifications
  in a different color (off). The defaults are a claim.
- **Not yet:** the popup's highlighting of words turned on and off;
  marks in a diff's editor.

## Icons per file type (2026-12-23)

From Ido: "one done with this round, i want us to look into doing all the file types icons". Shown
IntelliJ's icons and Material's side by side in both themes, they approved IntelliJ's.

- **IntelliJ's own icons,** its new UI's, from https://intellij-icons.jetbrains.design, as published:
  the gutter markers are already IntelliJ's, and nearly each has a light and a dark version. They
  keep their files' colours, so these aren't theme tokens.
- **Only those whose file states Apache 2.0** (the site says to check each). The licence's text is in
  `packages/playground/public/licenses/`, so it ships with the app. Without the line, and so left
  out: Go, Rust, C, C++, Sass, Stylus, PostCSS, Vue, Astro, Dart, Scala, CMake, Makefile, Vite. No
  Docker file icon was found in its index. These show as text, IntelliJ's plain file.
- **One lookup** (`file-icons.tsx`): the file's name (`package.json`), then how the name looks
  (`*.test.ts`, `eslint.config.*`), then its extension; text for any other. Which names and
  extensions have which icon is Claude's, open to change.
- **Wherever files are listed:** the Project tree, the tabs, Go to File and Search Everywhere, the
  Switcher and Recent Files, the Commit window, the Log's files, shelves, conflicts, Review,
  Problems, Bookmarks, the Find and TODO windows, and the choosers of files and paths. A diff's or a
  comparison's tab keeps the diff's icon, and an agent session's the agent's, in the Switcher too.
- **Folders:** IntelliJ's plain folder, the same for each.
- **Rejected:** `material-icon-theme` (MIT, 1,261 icons): it covers nearly everything, but in another
  style than the rest, mostly with one version for both themes. Filling the gaps from it would mix
  the two.
- **Not yet:** the types left out above; IntelliJ's icons for a test or source folder.

## Method separators (2026-12-23)

Toward WebStorm (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"). The choices are Claude's, open to change.

- **A line over each function and method,** from the language server's symbols, as the sticky lines:
  over the comments and decorators above it, and what's drawn there (usages). Not over one within
  another function, where every callback would have one, nor at the file's first line.
- **Off to start with,** as IntelliJ's (from memory, a claim): Settings → Editor → General, or Show
  Method Separators in the gutter's Appearance menu. Its colour is the gutter's line's, not measured.

## Comparing files (2026-12-23)

Toward WebStorm (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"); the commands and what they compare are from WebStorm's documentation ("Compare files,
folders, and text sources"). The choices below are Claude's, open to change.

- **In the Project view's menu:** Compare Files, for two files selected (Ctrl+D, Cmd+D on a Mac);
  Compare With…, for one, with another chosen by name among the project's files; Compare File with
  Editor, with the file in the active editor. Of two selected, the upper one is on the left. With one file selected, Ctrl+D
  is still Show Diff against its last commit: that's asked for more here.
- **A diff as any other:** a window, or a tab where diffs open so, with the same toolbar, folds, images
  and binary files. Its title is "a.ts vs b.ts" (IntelliJ's, from memory, a claim), with their folders'
  names where the files' are the same. A file's place in it is a range's `from` with `file:` before its
  path, which no ref can be named, so tabs, windows and the host needed no second kind of diff.
- **The right side is edited,** being the file's document; the left is read from the disk, so edits are
  saved before it opens. It's read again once its edits are saved, or, in a window, with the focus back.
- **Swap Sides** (added 2026-12-24), in the toolbar of two files' diff and in Find Action: the other
  way round, in the same tab or window, so the file that was read-only is the one edited. Back at its
  first change. Not for a folder's files, nor against a commit or a branch (Compare with Branch has
  Swap Branches). Its name is IntelliJ's and its place Claude's (from memory, a claim).
- **Open Blank Diff** (added 2026-12-24), in Find Action: two empty sides, both typed or pasted into,
  each change taken to the right by its arrow, as WebStorm's Open Blank Diff Window. In a tab rather
  than a window, beside the files its texts are copied from; each opened is another. Nothing of it is
  kept on disk: reopened in another run, it's blank. Unified, the right side alone is edited. (Claude's
  choices, open to change.)
- **An edited diff keeps its edits as its viewer's switched** (fixed 2026-12-24): Unified and Side by
  side started again from the text first read, so the next edit there wrote that over the ones before.
- **Compare with Clipboard** in the editor's menu: the clipboard on the left, the selection (or the file)
  on the right, in a dialog, neither edited: WebStorm's window edits the file there.
- **Compare Directories,** for two folders selected, with the same key: the files that differ, are added
  or are in the left one alone, in the Changes tool window, where Compare with Branch shows a folder's;
  each opens its diff, through the others. By their contents, ignored files left out. A list rather than
  WebStorm's window of two columns, with no copying from one side to the other: that's an agent's work.
- **Not yet:** three files; a folder outside the worktree; two files both outside the worktree (scratches); the left side
  edited; files dropped on a blank diff, and its language.

## TODO comments and their tool window (2026-12-23)

Toward WebStorm (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"); its behaviour is from WebStorm's documentation ("TODO comments", "TODO tool window").
The choices below are Claude's, open to change.

- **What a TODO is:** `TODO` or `FIXME` as a word, in either case, in a comment, to the end of the line;
  and the comment's next lines while they're indented further. Comments are told by the editor's own
  parsers. In a file of a language they don't know, it's what follows a usual comment mark on its
  line: a few too many rather than none.
- **Coloured in the editor,** diffs and merges too; the colours are from memory of IntelliJ's themes, a
  claim.
- **The TODO tool window,** at the bottom: Project, Current File and Changes, WebStorm's tabs. Changes,
  its Current Changelist, has the files changed since the last commit: what an agent left to do shows
  there. All of a changed file's TODOs, not only those on changed lines (what WebStorm's does isn't in
  its documentation).
- **The Find window's tree:** its Group By and Preview Source, one setting for both, and Next and
  Previous Occurrence step through it. The tree follows what's found, its selection and closed
  folders kept.
- **ripgrep finds the files, the UI the comments,** as the parsers are there. Read every 5 seconds while
  the window shows and as the focus comes back, a file parsed again only when its text is another.
- **Words of one's own** (added 2026-12-23): Settings → Editor → TODO has the words one starts with,
  `TODO, FIXME` to begin with, for every project, as WebStorm's. `HACK` or `XXX`, say, or what an agent
  marks its shortcuts with. Words, where WebStorm has a table of regular expressions: the host looks
  for them with ripgrep and the editor with JavaScript's, which don't read every expression alike.
- **A TODO's next lines** (added 2026-12-23) follow its first in its row, so what an agent left to do
  reads whole in the window. WebStorm puts them under it (a claim); a row here is one line.
- **Navigate with Single Click** (added 2026-12-23), in this window's header and the Find window's, one
  setting for both: the line selected opens in the editor, the focus left in the tree. Off to start
  with, as the Hierarchy window's.
- **Filter TODO Items** (added 2026-12-23), in the window's header: all, or those of one word, which the
  title then counts ("Found 2 HACK items"), and Edit Words…, to the settings' page. WebStorm's filters are
  named sets of its patterns; one word at a time does for a few words. Not kept once the app is
  closed, so that no item stays hidden by a filter chosen another day.
- **Not yet:** the Scope Based tab (Cerebro has no scopes); each word's own icon and colour.

## Who wrote each line (2026-12-23)

Phase 2's sixth piece, built as designed (`docs/design-line-authors.md`), its recommendations approved
by Ido ("do it", 2026-12-23).

- **In Annotate with Git Blame,** a line an agent's turn wrote has the session's icon and name in the
  author's place (30 characters of it), dated by the turn's end; a line changed outside a turn and not
  committed is "You". Its tooltip has the prompt, the session, when, and the commit once there is one.
  A click shows the turn in Agent Changes, its files open; Open Session in its menu opens the session's
  Chat at that prompt. A worktree with no turns is as it was, as IntelliJ's: no "You".
- **From the turns' snapshots:** `git blame -S` follows them as the file's history, in the order they
  were taken. A line first seen in the snapshot after a turn is the turn's; one first seen in the
  snapshot before a turn was changed between turns, or by another turn under way then (the last
  started); one in no snapshot is the turn's under way, if one is. Measured with 300 turns within
  seconds, the user's edits between them, on 5,000 lines: every line right, in 0.32 s; 0.05 s with 50.
- **Git's authors show first,** the turns' as they come; from then on both at once, so an edit doesn't
  bring git's back between. When the turns can't be read, git's alone, and the error in the console:
  git before `--contents` could be given with a commit can't (which version is a claim: 2.41 or so;
  measured with 2.43).
- **A line in a commit made before its turn began is git's author's:** a pull during a turn brings
  lines the turn didn't write. By the commit's date, not its author's, which an amended commit keeps.
- **The newest lines are in the latest's colour,** which was the file's last commit's: without turns
  it's the same one.
- **Not yet:** a file git hasn't committed (Annotate isn't offered on one, as IntelliJ's), and
  the code vision above functions. A turn's snapshot has its sessions (added 2026-12-23, "Annotate
  in a diff"); another commit's annotations are git's authors alone.

## Session History (2026-12-23)

Phase 2's fifth piece, built as designed (`docs/design-session-history.md`), its recommendations
approved by Ido ("do it", 2026-12-23).

- **Every Claude Code session there has been,** started in Cerebro or not, in a popup from Agent
  Sessions' header and Find Action: the last written first, each with its name, folder, branch and
  time. A popup rather than a part of the window, which stays the user's own list, in their groups.
  This project's (its worktrees') to begin with; "This project only" unchecked, all of them.
- **What was said is searched,** prompts and answers, and the names; not tools' output or thinking,
  as a session that read a file isn't about it. ripgrep finds the lines with the text in the JSON
  fields that hold what's said, and only those lines are read to tell who said it. Measured on one
  machine (2026-12-23, 43 sessions): the first listing 166 ms, then 6 ms (what's read of a transcript
  is kept while its size and time are as they were); a search 0.56 to 1.07 s. A new search stops the
  one before.
- **One chosen opens on its Chat, at the message found,** and joins its project's Agent Sessions;
  others never do by themselves. Nothing starts until its terminal shows or a prompt is sent, which
  resumes it. One of a project that isn't open opens the project first, asking where as Recent
  Projects does; one whose folder is gone opens in the active project, to be read.
- **Only read:** Cerebro changes and deletes none of the transcripts. Their format isn't documented
  (a claim), as for Chat: a new Claude Code can break it.
- **Not yet:** a session at work in a terminal outside Cerebro isn't told from one that ended, as no
  hooks of Cerebro's reach it.

## EditorConfig (2026-12-23)

Toward WebStorm's editor (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"); its behaviour is from WebStorm's documentation ("EditorConfig") and the EditorConfig
specification (0.17.2). The choices below are Claude's, open to change.

- **What a project's `.editorconfig` files say of a file goes over Settings → Code Style:** the files
  from its folder up to one with `root = true`, the closer over the farther. On by default, as
  WebStorm's; Enable EditorConfig support, there, turns it off (a worktree's or repository's own
  setting too).
- **In the editor and Reformat Code:** `indent_style`, `indent_size` and `tab_width`; the tab size in
  diffs, merges, histories and a file at a commit too, by what's said of the file as it is now. Over the indent
  detected in the file too: that WebStorm's go in that order is a claim (its documentation doesn't
  say).
- **As a file's saved:** `trim_trailing_whitespace` and `insert_final_newline`, as one change undo takes
  back. Not the line being typed in, while its editor has the keyboard: files are saved on their own
  here, and the space just typed, or a new line's indent, would go from under the caret.
  `insert_final_newline = false` takes none away.
- **`end_of_line`** is a file's that has no line break yet. One that has them keeps its own: every
  line of it changing with a one-line edit would bury the edit in its diff.
- **The status bar's indent** says (EditorConfig) in its tooltip, and its menu has WebStorm's Open
  .editorconfig, the closest that says something of the file, and Disable EditorConfig.
- **Asked for as a file's tab shows, as the window gets the focus and before each save,** not watched.
- **Read by Cerebro's host,** in one file. Rejected: the `editorconfig` package (4.0.3), which
  brings four more: a WebAssembly parser, a command line's, and two for matching.
- **Not yet:** `charset`, `max_line_length` and IntelliJ's
  `ij_` options; WebStorm's Show Files Related to Project and New →
  EditorConfig File, with its preview.

## Breadcrumbs (2026-12-23)

Toward WebStorm's editor (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"); its behaviour is from WebStorm's documentation. The choices below are Claude's, open to
change.

- **A bar under the text** with the symbols the caret is in, from the outermost (a Markdown file's
  headings too); above it by a setting (Settings → Editor → General → Breadcrumbs: Show
  breadcrumbs, Placement). A click goes to one, a place left for Back.
- **Appearance → Breadcrumbs** on the bar, as WebStorm's: Top and Bottom, and Cerebro's own Don't
  Show; on the gutter too, so it can be brought back.
- **From the same answer as the sticky lines** (`scopes.ts`): one question for both. No bar in a file
  whose language has no server; an empty one where the caret is in no symbol, so the text doesn't
  move.
- **Claims:** shown by default (the documentation says only that the bottom is the default place);
  the tooltip, the symbol's first line; the sizes and colours.
- **A symbol's text is highlighted while the pointer is on it** (added 2026-12-23), behind the text, in
  the usages' colour (a claim).
- **In diffs** (added 2026-12-23), off to start with: Show Breadcrumbs, in the diff's Settings, under
  Appearance. Under the side that's the file as it is, or the unified viewer; never above it, as
  the two sides' texts would no longer start level. The item's name and place are Cerebro's:
  WebStorm's documentation has no such item.
- **Not yet:** the languages' checkboxes.

## Sticky lines (2026-12-23)

Toward WebStorm's editor (Ido, 2026-12-23: "continue working on WebStorm parity where you make the
decisions"); its behaviour is from WebStorm's documentation. The choices below are Claude's, open to
change.

- **The first lines of the classes, functions and other symbols the text at the top is in** stay at
  the editor's top as it scrolls, with their numbers and colours: 5 at most, on by default, both in
  Settings → Editor → General → Sticky Lines. A click goes to the line, a place left for Back.
- **Menus**, as WebStorm's: Configure Sticky Lines… and Disable on the lines; Appearance → Show
  Sticky Lines on the gutter. They set the global setting, as the font size's commands do.
- **From the language server's structure** (`lsp.structure`, File Structure's): every symbol of more
  than one line, a constant's object too. A file whose language has no server has none. Rejected:
  the parser's own tree, which would need its scopes told per language.
- **Drawn inside the scroll area**, so the wheel over them scrolls it. What's scrolled into view, and
  Move Caret to Page Top, stop below them.
- **Claims:** the last one is pushed up by the end of what it's of; they take half a low editor's
  height at most; the line under them and the hover are the gutter line's and the active line's
  colours.
- **In diffs** (added 2026-12-23), as many as in the editor, by the same setting: at the top of the
  side that's the file as it is, whose symbols the language server has, or of the unified viewer,
  with both columns' numbers. WebStorm's documentation says nothing of sticky lines in its diffs:
  Cerebro has them because a change is read by what it's in. What's all inside a fold has none.
- **Not yet:** the languages' checkboxes and "Disable for <language>"; on a diff's side that's a
  commit's (decision "The diff viewer", a fold's names).

## Inlay hints (2026-12-22)

The last of what Ido (2026-11-14) found missing in the editor, "usages, type hint, and who authored
each definitions"; the other two are "Code vision".

- **What the code leaves out, shown in it,** as IntelliJ's: the types of variables, fields, parameters
  and what functions return, an argument's parameter, an enum member's value. They aren't in the
  text: the caret steps over them, and copying leaves them out.
- **From the language server** (`textDocument/inlayHint`), as WebStorm's for TypeScript (its
  documentation, "TypeScript": "inlay hints are retrieved from the TypeScript language service").
  Measured: TypeScript 7's gives none until its settings ask for each kind; basedpyright gives
  types and parameters' names unasked. Files whose server has none show none.
- **Asked for the whole file,** as the file opens and once an edit has settled, as code vision is.
  Measured with TypeScript's: `git-log.tsx`, over 3,000 lines, has 973 hints, given in 273 ms half a second after it's opened; the next file's 911 in 117 ms.
- **A parameter's name for a literal or a function only,** WebStorm's default for JavaScript (its
  documentation), in TypeScript's words `literals`; none for an argument that's named as its
  parameter. basedpyright has no such choice: every argument's.
- **Settings → Editor → Inlay Hints,** in WebStorm's groups and words: Parameter names, Types, Values.
  All are on. That WebStorm has Parameter names and Values on to start with is in its documentation;
  Types isn't said, and is on as Ido asked for them by name. Claude's choice, open to change.
- **Written as code would be,** `total: number[]`, cut at 40 characters (Claude's choice: half are
  under 12, the longest measured was 349). In code vision's colour and size; IntelliJ's have a
  background behind them too, not measured, so left out.
- **One way of asking:** gutter markers, folds and code vision each had their own copy of asking as
  the editor opens and after an edit; hints would have been the fourth, so they share `asking.ts`.
- **What a hint names is a link** (added 2026-12-23): with Ctrl held (Go to Declaration's click's
  modifiers), the type or parameter under the pointer shows as one, and a click goes to it. Where each
  is comes with TypeScript's hints (measured); basedpyright's have no places, so no links. That
  WebStorm's hints do this is a claim: its documentation doesn't say.
- **A hint's menu** (added 2026-12-23): Hide ‘Types’ Inlay Hints (its kind), Hide All Inlay Hints and
  Configure Inlay Hints…; and Toggle Inlay Hints Globally in Find Action, WebStorm's words for hiding
  a kind and for that toggle (its documentation). All of them is a setting of its own, Show inlay
  hints, so each kind is as it was once they're back. Code vision isn't one of the kinds: its own
  settings are in "Code vision".
  Claude's choices, open to change.
- **No names for one function's arguments** (added 2026-12-24): Hide Parameter Names of ‘pad’, in a
  hint's menu, or Settings' "No parameter names for", as WebStorm's Exclude list (its documentation).
  By name alone, whichever function has it, where WebStorm's are patterns with parameters: Claude's
  choice, open to change. The name's read from the editor's own parse, as no server says it.
- **Not yet:** the hints' background; which contexts of a kind show (WebStorm's checkboxes under each
  language); types in a chain of calls.

## Review notes (2026-12-22)

Phase 2's first piece: notes left on an agent's work, sent to it as one prompt. Designed in
`docs/design-review-notes.md`, with Claude's recommendations for its three questions; Orca's Annotate
AI Diff is the inspiration (its docs, not tried).

- **Cards between the lines**, folding to an icon in the gutter; the keyboard's in the field, where
  Enter adds, as in Chat. The gutter's in the room at the line numbers' right, so the text doesn't
  move for it.
- **A Review window of its own,** not a part of Agent Changes: a note can be on any code. Its notes are
  rows of a tree, each its first line and its place, not the mock-up's rows of two lines: so it has the
  other windows' keys, selection and menu. Claude's choice, open to change.
- **Notes follow their lines:** through an editor's edits; and, in a file changed with none, to where
  the lines they were on are now, the nearest. Lines rewritten in place stay the note's: that's what
  "changed since" tells. One whose lines are gone stays listed, and is back if they alone are.
- **How a prompt reaches a session** (measured on Claude Code 2.1.355): one that works queues it, for
  after its turn, or for the turn's next step when it's using tools. One that isn't running is started,
  or resumed, with the prompt as its argument: typed at its SessionStart hook, it was lost, and it could
  meet the question whether the folder's trusted. The Claude tool window's agent gets its own session's
  notes in its terminal: a tab would run that session twice (that window is gone since 2026-12-23).
- **Send asks first when the session's waiting for you:** one showing a permission's question didn't
  take the prompt (measured, once). It isn't refused: with a Claude Code before 2.1.335, whose hooks
  don't tell that a turn was interrupted, a session can say it's waiting when it isn't asking.
- **The prompt starts with the files,** "Review notes on checkout.ts: please address them.", as a
  session's named after its first prompt. It quotes 20 lines of a note's at most (a claim that it's
  enough: the agent can read the rest).
- **In diffs too,** side by side and unified, in the diff's window and its tab, and in a file's
  history. A note's lines aren't folded away with the unchanged ones. One being typed stays, with the
  keyboard, when the file changes under it (an agent at work), though the diff's made again. The
  windows tell each other of the notes through the page's storage, as they're kept there.
- **A note is on the file as it is,** wherever it's left: in a diff of a commit or of an agent's turn,
  it goes to where its line is now, so the editor shows it too. A line that isn't there any more keeps
  its words, and the note's listed as of lines removed. One on a removed line, on a diff's older side,
  is said to be ("line 12, removed"), and isn't looked for in the file: another line may say the same.
  Each diff shows the notes whose lines it has, by what they say.

## Markdown's language server (2026-12-22)

The plan had marksman; Ido (2026-12-22), of it or Microsoft's library from npm: "i go with your
recommendations", the library. The rest is Claude's choice, open to change.

- **Cerebro's own server** (`markdown.ts` in `servers`), on `vscode-markdown-languageservice` 0.5.0,
  which VS Code's own server is made of, as JSON, CSS and HTML have theirs. In a process of its
  own, started when a Markdown file is opened. Rejected: marksman, one more program to ship, its
  builds on GitHub alone (decision "Formatters with the installer").
- **Two dependencies more:** the library, and `markdown-it` 15.0.3, whose tokens it reads
  (`@lezer/markdown`, the preview's parser, has another tree). `vscode-uri`, already installed with
  others, is named as it's used directly. npm warns of `css-what` under the library's HTML
  parser: its selectors, which the library doesn't use (read in its code).
- **What it does** (measured on linked files before it was built): Ctrl+B on a link goes to its file
  or heading; Alt+F7 on a heading finds the links to it; Shift+F6 renames a heading with the links
  to it; a Markdown file moved or renamed takes the links to it and its own along; links' paths and
  headings are completed; File Structure and folding, by heading.
- **A link that goes nowhere is a warning:** a file, a heading, or a definition given twice. Not a
  reference without a definition: "Ctrl+[ and Ctrl+]" reads as one (measured in this file).
- **Elsewhere in the text, names are found by name, as before:** asked about a place that's neither
  a link nor a heading, the server fails rather than find nothing, and Cerebro asks the index. A
  function a document mentions is still a Ctrl+B away.
- **The files are git's,** so not an ignored copy of the project (an agent's worktree inside it);
  without git, all but `node_modules`' and hidden folders'. This repository's 20 were searched for
  a heading's links in 160 ms (measured).
- **A move is asked about before it's made,** and the library expects it made: the file is shown to
  it where it goes meanwhile, and its edits are given for where it is.
- **Links to a file of any kind follow it** (added 2026-12-24): a README's to a script or a picture as
  it's renamed or moved, alone or with its folder, and Find Usages of the file lists them. Markdown's
  server is asked of every rename (`links` in its spec), so it's started by one, and goes once idle as the others do.
  Before, a folder moved with a document that links to a script in it had that link changed to go to
  where the script had been.

## Keys go to the open popup (2026-12-22)

Proposed from the known gaps; Ido (2026-12-22): "yes to both, i go with your recommendations".

- **Wherever the focus is,** an open popup gets the keys, as IntelliJ's do (its `IdePopupManager`
  gives every key to the open popups first, the topmost first; read from its source, 2026-11-16).
  Ours took them only through their own search field, and an editor can take the focus in code: a
  jump's answer that comes late. Escape then left the popup open. Seen in CI on macOS (#233), and on
  Windows (#520), where a usages popup stayed open behind Search Everywhere.
- **The focus comes back to the popup with the key,** so what's typed goes in its field, the first
  letter too. Neither what had the focus nor the app's shortcuts hear the key.
- **The topmost alone,** and none while a menu or a dialog is open over it: those have the keys. A
  word being composed (an input method) is left where it is.
- **One piece for both,** the popups with a search field and the Switcher: `takeStrayKeys`, in
  `ui-popup`'s `keys.ts`. Menus already took keys so, and dialogs take them while nothing has the
  focus.

## Formatters with the installer (2026-12-22)

Ido (2026-11-04): "eventually we'll build an installer for the app, and in it we could also
automatically install binaries"; asked (2026-12-22) whether it should bring marksman, shfmt and a
formatter for Python, with Ruff suggested: "yes". The rest is Claude's choice, open to change.

- **Ruff 0.17.6 and shfmt 3.14.1,** the programs in PyPI's `ruff` and `shfmt-py` packages, which
  have each system's, each file pinned by its SHA-256 (`packages/servers/scripts/tools.mjs`), out
  for over two weeks. The npm packages of those names are other projects'. Rejected: their
  WebAssembly builds on npm, which don't read a project's Ruff or `.editorconfig` settings by
  themselves (a claim). They add 28 MB unpacked, 12 MB to the AppImage (measured), with their
  licences.
- **`npm run installer` downloads them;** in development, `npm run tools -w @cerebro-ide/servers`
  does, and without them Reformat Code is as it was.
- **Python is formatted by Ruff's own language server** (`ruff server`), whole or a selection, as the
  project's Ruff settings say, not the Code Style's indent: a server's spec can name another that
  formats its files (`formatter`), as basedpyright doesn't. It starts at the first Reformat Code.
- **Shell scripts by shfmt, through bash-language-server,** which runs the PATH's: the user's own if
  there's one, else ours, put last on it. Its edit ends past the file's last line, which the editor
  refused, so Reformat Code did nothing on a script with shfmt installed either (measured). A place
  past the end is now the end, as LSP has it, and an edit of the whole file changes only what
  differs.
- **Not marksman,** for Markdown: it's not on npm or PyPI, conda's needs .NET installed, and its own
  builds are on GitHub alone (decision "Markdown's language server").

## The installer (2026-12-22)

Phase 1's release. Ido (2026-12-22), asked whether to use electron-builder: "Yes"; and whether to pay
for code signing now: "No". The rest is Claude's choice, open to change.

- **electron-builder** (26.18.1, a development dependency of the app's): it makes every format
  needed, and finds the npm workspaces' packages by itself (measured). Rejected: Electron Forge
  (users report hoisted workspaces not found; not measured here) and `@electron/packager`, which
  makes no installers. `electron-winstaller`, which comes with it, keeps its install script off:
  it's for Squirrel's format, not used.
- **`npm run installer`** makes the one for the system it runs on, in `packages/app/release/`: a
  Windows installer for the user alone, with no administrator asked for (NSIS); a macOS disk image,
  for Apple silicon; an AppImage for Linux, which runs without installing. Each on its own system:
  npm installs the TypeScript server's and ripgrep's programs for that one alone. No `.deb`: it needs
  a maintainer's email address, published in it.
- **Unsigned:** macOS and Windows warn of it, or block it at first. Apple silicon runs nothing
  without a signature, so the Mac's app is signed ad hoc, with no certificate. That passwords kept in
  the keychain may be asked for again after an update is a claim (Electron's docs: `safeStorage` may
  behave inconsistently in an app signed so).
- **Plain files, not an asar archive:** the host, the language servers, ripgrep and the terminals'
  helpers run as programs of their own. Left out: sources, debug symbols, the grammars' C and
  Chromium's other languages. On Linux it's 151 MB, about 400 MB unpacked (measured).
- **TypeScript's library is copied apart:** electron-builder leaves every `.d.ts` out of the app's
  files, and TypeScript's server answered nothing without its own (measured).
- **Tested as packaged:** the end-to-end tests run on a packaged app when `CEREBRO_PACKAGED` names
  its program. All of them passed on Linux's (measured, 2026-12-22). The Installers workflow makes
  the three, runs the tests of what packaging can break, on Windows on the app as installed, and
  keeps the installers for 14 days. It runs by hand, and on a pull request that changes how
  they're made.
- **The version is 0.1.0,** the app's package's.
- **Not yet:** signing; updates from within the app; a Mac with an Intel processor.

## The name "Cerebro IDE" (2026-12-22)

Ido (2026-11-23): "please rename the app to Cerebro IDE - it currently says Electron"; on its data
folder (2026-12-22): "Move.".

- **The app's name** (`productName`, which Electron prefers over `name` for `app.name`: its docs),
  and where it's shown: the Welcome window's title and name, Help → About, and a dialog's "Cerebro
  IDE can shelve the changes…" (IntelliJ names itself there).
- **Its data folder moves with it, once:** Electron names it after the app (`~/.config/Cerebro
IDE` on Linux), so the earlier name's (`Cerebro`), with the projects, windows, passwords and the
  page's storage, is moved there as the app starts, before anything reads it. Only when the new
  one holds nothing: Electron makes it, empty, before the app's main script runs (measured on Linux
  and Windows, Electron 44; macOS not measured, a claim), and data there is never moved over. One
  that can't be moved stays, and the app says why in its log. Not when the app is told another
  folder (`CEREBRO_USER_DATA`, the tests'). Rejected: keeping the folder under the earlier name.
- **Not yet:** the Dock's "Electron" in development is Electron's own bundle's name, which the app
  can't change at runtime; the installer's bundle takes the app's name (decision "The
  installer").

## Agent sessions (2026-12-22)

The sessions design Ido approved (backlog, "Several Claude sessions, as tabs", points 1 to 4, and 6):
sessions belong to the project, many to it, each knowing where it's working now.

- **The host keeps them,** from the hooks of the agents it starts: each session's id, its name
  (below), the folder it's working in (the hooks' `cwd`, measured: a session that enters a worktree with Claude Code's EnterWorktree
  gives the worktree from then on), its state (working, waiting, done, as the agent's) and when it
  was last heard from. `sessions.list`, and `sessions.changed` as one changes.
- **A session's tab takes the keyboard as it's opened** (added 2026-12-23), its terminal or its
  Chat's field, as a file's editor does. New Session left it on its button, where Enter made another.
- **`/rename` in the session** (added 2026-12-23; Ido: "a rename inside a session had no effect of the
  tab name and panel data"): Claude Code writes the name to the session's transcript (a
  `custom-title` entry, measured on 2.1.357), which the host watches from the first hook that tells
  of it. It writes the same name again as the session goes on, so only a name other than the last
  one it had counts: a name given in Cerebro since stays.
- **A session's name is Claude Code's, and Rename tells it** (2026-12-23; Ido: "It should give the name
  from claude and changing it in the GUI should send a rename command"). A name the user gave, here or
  there, comes first; else the one Claude Code made (its transcript's `ai-title` entry); else the
  first prompt's first line, cut at 100 characters, as before, until Claude Code makes one. Sessions
  already kept take theirs as the project opens; one renamed here before this, and not in Claude
  Code, takes Claude Code's once, as nothing kept says it was renamed.
  - Rename changes the name here at once, and sends `/rename <name>` to the session's terminal. It's
    kept as not told until the transcript has it, through a restart too. A session that isn't running
    is told as it's next opened (`claude --resume <id> --name <name>`, which writes it at once,
    measured on 2.1.357), so `claude --resume` in another terminal shows the earlier name until then.
  - **Only into an empty prompt:** sent over a half-typed one, it was glued to it and went to Claude as
    a prompt; and Enter while Claude Code asks for a permission, or shows a list, would choose an
    answer (both measured or seen on 2.1.357). So it waits until the terminal's cursor is on a line of
    `❯` alone, its dim hint aside, and never sends while the session waits for the user; at work is
    fine, where Claude Code takes it at once. Claude's choice, open to change; rejected: stashing the
    half-typed prompt first (Ctrl+S), which brings back an earlier stash when there's nothing typed.
    That Windows' prompt has the same `❯` isn't measured: were it another, the name would be told as
    the session is next opened.
- **Kept in a file of the project's** in the app's data folder (`sessions/<hash of its path>.json`,
  named as the index cache's files), as the app keeps its projects and windows: the design's
  "session database". One host serves a project, so one writer to each file; written whole, through
  a temporary file. Claude's choice, open to change: a file, not a database (the plan's
  database doesn't exist yet), so no dependency.
- **The Agent Sessions tool window** on the left stripe: the active project's sessions, the latest
  first, not grouped (Ido: "it shouldn't be grouped by work tree"). Each row: its status's dot (the
  environment tab's), its name ("New session" before its first prompt, Claude's words, open to
  change), its worktree and branch (else its folder's name), and when it was last active (as the
  Log's dates). "No sessions yet" without one.
- **A session's tab** (point 3): a double click (or Enter) on its row opens it in an editor tab of
  its own, kept open when switching, in the active environment; closing the tab leaves the agent
  running (End Session, to come, ends it), and opening it again shows the same terminal. The tab
  runs `claude --resume <id>` in the folder the session was last in, so it's found there; named as
  the session, with where it works after the name, and the agent's icon.
  - **Where it works is said only when it's another worktree** (changed 2026-12-23, Ido: "this is
    getting long so it should be configurable with better defaults"; it was always the worktree and
    branch): its name, as a kept tab's owner is; the selected worktree's tab above says the rest.
    Settings → Editor → General → Editor Tabs changes it to the worktree, the branch, both or
    nothing. The default and the choices are Claude's, open to change.
  - **Its tooltip** is its name, with its worktree and branch under it (Ido: "it shouldn't be" the
    session's id). So are other tabs' that showed their ids: a diff's and a repository version's
    say their file's path, a comparison's its title.
    The tab is found by the session's id (`session:<id>`); its name is read as it's shown, through
    the editor area's `title` (changed 2026-12-22): it was put in a new tab of the same id at each
    rename, and the editor area made that tab's content again, so a first prompt or a rename emptied
    a half-typed reply and scrolled the Chat back to its end (measured in main-app).
- **New Session** (the window's header, +): `claude` in the active worktree, in a new tab, started
  with `--session-id` and an id of Cerebro's (`crypto.randomUUID()`; the flag read from `claude
--help`, 2.1.354), so the tab knows its session before any hook. A session the host never heard
  of (no prompt yet) starts again under the same id; once heard of, it resumes.
- **Follow Session** (point 4; the header's toggle, on by default, kept between runs, as Ido
  asked): choosing a session's tab takes the window to the worktree the session works in (the
  hooks' `cwd`), opening it if it isn't open, with the session's tab showing there; when the session
  moves to another worktree while its tab shows, the window moves with it. Turned on, it follows at
  once. Claude's choice, open to change: switching worktrees yourself doesn't follow, or a worktree
  whose tab shown is another worktree's session would send the window straight back.
- **A worktree a session makes** (Claude Code's EnterWorktree) wasn't known to the window: nothing
  read the worktrees again but a checkout. A session that moves now has its project's worktrees
  read again, and Follow Session goes there once the worktree is known.
- **A session's menu** (its row's): Open (its tab, resuming it if it isn't running), Rename (as the
  Terminal's Rename Session, "Session name:"; kept by the host, `sessions.rename`, and a later
  prompt doesn't name it again), End Session (its agent's process ended, its tab closed
  everywhere; enabled while it runs). The design's Resume is Open: a session's tab resumes it.
  Claude's choice, open to change.
- **Indicators** (point 6), Claude's choices, open to change:
  - **On a session's tab,** a dot on the agent's icon while it works or needs input, or is done and
    not yet seen; none once seen, so a dot is always something to look at. Its row keeps its state's
    dot, and its name is bold while it's done and not yet seen.
  - **Not yet seen:** done while its tab didn't show (a tab active in a group of the active
    environment); seen once it shows. Only a session running in a tab of its own: the Claude tool
    window's agent says so on its worktree's tab and the status bar, as before (seen in QA: its
    balloons and "done" counted beside the tab's own).
  - **The status bar's widget,** after the agent's: the sessions at work in every open project, "2
    working · 1 needs input · 1 done" (done: not yet seen), hidden when there are none. (Until later
    on 2026-12-22, the active project's alone, a click showing the Agent Sessions window.)
  - **A click lists them,** in a popup over it (`docs/design-needs-you.md`, approved by Ido
    2026-12-22; Find Action has it as Sessions at Work): those that need you, the longest wait first, those
    working, then those finished and not yet seen, the latest first. Each has its name, one line, and
    its project. Typing narrows the list, and Enter or a click goes to the session's tab, or to the Claude tool
    window for its agent's own.
    - The line is what it asks ("Wants to run: npm test", a question's text), what it did last or is
      running ("Bash: npm test"), or its answer's first line. The hooks tell it ("Agent status and
      resuming"), so nothing is read when the list opens.
    - **Other windows' sessions too:** each window tells the main process of its own as they change,
      which passes them on; going to one brings its window to the front.
    - The popup opens above its button and grows upwards, which the picker couldn't do before.
    - **Not yet:** a permission can't be answered from the list, as the design says. A session showing Claude
      Code's question whether to trust the folder isn't counted: no hook tells it (seen in QA).
  - **A balloon** when a session in its tab needs input or finishes while the tab doesn't show, its name and
    the list's line ("Wants to run: npm test"), with Open; a session's balloon replaces its last one.
  - **The system's notification** (2026-12-22, the design's second part) when a session needs you or
    finishes while no window of Cerebro is in use: its name, and the list's line. A click brings its project's
    window to the front, on its tab. The next of a session takes the place of its last.
    - In Settings, Notifications: "A session needs you" and "A session finished", both on, for every
      project.
    - Not told: a turn's end while its background tasks run (their end starts another turn), a
      subagent's, or one first heard of as it ends.
    - The main process shows it, as it knows whether any window's in use; a page knows only its own.
    - On Windows the installed app takes the id of its installer's shortcut. One run from the
      sources is given a shortcut named Electron by Electron itself (measured on 44.9.3).
    - **Not measured:** on macOS, Electron's documentation says a notification needs a signed app, and
      Cerebro's is signed ad hoc. When the system refuses one, Cerebro says why in a balloon, once a run.
  - **Its background tasks running,** counted in a pill after its name on its row and after its icon
    on its tab ("2 background tasks running" in words), none shown when none. The host keeps them
    from the hooks (measured on 2.1.354): one starts at a PostToolUse whose `tool_response` has its
    `backgroundTaskId`; it ends at a UserPromptSubmit whose prompt is a `<task-notification>` with
    its `<task-id>` and a `<status>` (without one it's a monitor's event, and the monitor goes on:
    2026-12-23, measured on 2.1.356), or at TaskStop's PostToolUse (`tool_response.task_id`), which tells no
    notification; all end with the session (SessionEnd), and none are read back from the file, as
    they end with the agent (a claim). An end is told at the session's next step, not as it ends
    (measured: a task ended during a 12 s foreground command was told after it). As a turn ends, the
    Stop hook lists every task still running, subagents and monitors too (`background_tasks`: Claude
    Code's hooks reference), and the count is that list (added 2026-12-22): a subagent or a monitor
    is counted from the end of the turn it started in.
  - **A subagent's hooks aren't its session's** (2026-12-22): they have an `agent_id`, and their
    model, effort and folder are the subagent's (the hooks reference, for the model). So they leave
    the session's as they are: it showed a subagent's model under Chat's field, and could have
    followed one into a worktree of its own. Nor do they make a finished session work again; they
    only end the wait for leave the subagent asked for.
- **Grouped by status** from the window's View Options, Group By Status (Ido's "an option in View
  Options, off by default"), kept in the page's storage: Needs Input, Working, Done, in that order
  (what calls for the user first: Claude's choice, open to change), each with its count, a group
  left empty not shown. Each group starts open; one closed stays closed while the window lives.
- **The user's groups** (Ido: "users should be able to create their own groups, move sessions to
  the groups, and then expand and collapse those groups"), kept by the host with the sessions, in
  their order; a session is in one at most. They come first in the window, each with its count,
  then the sessions in none; with Group By Status on, the statuses sit within each group, as
  IntelliJ's Group By within its changelists. A group's menu: New Session (in it), New Group…,
  Rename Group…, Delete Group (its sessions left in none, nothing asked: nothing is lost).
  **Dragged** (Ido: "moved by drag and drop and from a menu, both"): sessions onto a group, or a
  session in it, go into it; onto a session in none, or below the rows, out of all; a group before
  or after another moves among them. The tree marks where they'd go as a dragged tab's places are
  marked: an area for into, a line for before and after. A session's menu: Move to Group…, a
  list as IntelliJ's Move to Another Changelist: the other groups, No Group, New Group…. New Session starts in the selected group (Ido: "unless no group is
  selected then they are ungrouped"): the selected row's, a session's or a status's within a group
  counting as that group's (Claude's choice, open to change). The host has it in the group from its
  first prompt: asked before it starts. Each group starts open, and stays as the user leaves it
  while the window lives.
- **A session's prompts under it** (the design: "Expanded, a session lists its prompts"), read by
  the host from Claude Code's transcript as the session is expanded, and again as it changes. The
  transcript's path comes from the hooks (`transcript_path`, Claude Code's hooks reference): it
  moves with the session (measured: a session that entered a worktree had its transcript under the
  worktree's folder in `~/.claude/projects`, not the one it started in). A prompt, measured on
  2.1.354: a `user` entry whose content is a string or text (and image) blocks, not `isMeta` (a
  skill's text), not `isSidechain` (a subagent's); tool results are `user` entries of
  `tool_result` blocks; a background task's end comes as a `<task-notification>…` prompt (measured),
  not listed. Slash commands (`<command-name>…`) aren't listed: Claude's choice, open to
  change. What was sent while Claude works is listed too, and a compaction's summary isn't (changed
  2026-12-23, measured on 2.1.356): the one is an `attachment` entry (`queued_command`) and no
  `user` one, so 96 prompts of about 500 on the machine it was built on were missing; the other is a
  `user` entry marked `isCompactSummary`, and 154 passed as prompts. Each shows its first line and when it was sent. A double click on a session opens it
  rather than expanding it, as a file's does; on a prompt, it opens its session's Chat, scrolled to
  the prompt (the design: "A prompt clicked in the tool window opens Chat at it"); the Chat then
  stays there as the conversation grows, rather than following its end.
- **A session's Chat view** (the design: "Two views of a session"), its conversation as Claude's
  web app shows it (Ido: "EXACTLY LIKE CLAUDE'S WEB APP"), read by the host from the same
  transcript and again as the session changes and as the transcript is written: the host watches
  it once a Chat asks, and tells of each change (`sessions.transcript`) once the writes pause for
  100 ms. The hooks alone don't do: Claude Code writes the reply to the transcript after its Stop
  hook has run (measured on 2.1.354: read as the Stop hook told of it, the transcript had the
  prompt and not yet the reply). Drawn as: its prompts set apart at the right, its replies
  drawn as Markdown (as the Markdown preview draws a page), each tool call folded to a line of its
  name and what it was asked (its command, file or pattern), its input and result inside, a failed
  one in red. Measured on 2.1.354: a reply is an `assistant` entry's `text` blocks (its `thinking`
  isn't shown), a tool call its `tool_use` blocks (`id`, `name`, `input`), and its result the
  `tool_result` block of the same `tool_use_id`, with `is_error` when it failed. Two buttons at the
  tab row's end switch the tab between Terminal and Chat, as a Markdown file's Editor and Preview;
  each tab keeps its own, and a new one takes the last chosen (Terminal at first). Claude's choices,
  open to change: what a folded line names, red for a failure, the last choice kept.
  Over the field it says what the session is at (added 2026-12-23): "Working…", or, while it waits for
  you, what it asks, in the words of the sessions at work ("Wants to run: npm test"), with a link to
  its terminal, where it's answered: Chat went quiet with nothing to say why. Claude's choices, open
  to change.
  What happened to the conversation shows between its entries, muted, in Claude Code's own words
  (added 2026-12-23): a compaction ("Conversation compacted") and a turn stopped ("Request
  interrupted by user", which passed as a prompt). An answer that failed, as at a limit, is in red:
  its words are Claude Code's, not Claude's. Claude's choices, open to change.
  Its text can be selected and copied. Read again with each thing Claude does, it draws only the
  entries that changed (changed 2026-12-22): drawn whole, it folded a tool call you had opened and
  dropped the text you had selected, and took 200 ms for each new entry in a conversation of 1,500,
  now 9 ms (measured in the tests' Chromium).
  - **Long conversations** (2026-12-22, measured on two of this project's own): the host reads a
    transcript on from where it had read to, in pieces, and gives the view the last 200 entries, then
    only what changed. 200 more go in above as it's scrolled up, or as many as it takes to reach a
    prompt opened from the tool window. The transcript was read whole at each change:

    |                                           | 70 MB, 3,400 entries                      | 727 MB, 38,000 entries                                                  |
    | ----------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
    | the host's reading at each change, before | 1 s, all its other work held up for 0.7 s | failed: longer than a string can be, so Chat and the prompts were empty |
    | now                                       | 1 ms                                      | 1 ms                                                                    |
    | Chat opened, with all its entries         | 3.3 s                                     | 24 s, frozen for 9.5 s                                                  |
    | now                                       | 0.6 s                                     | 4.1 s, the first time                                                   |

    That Claude Code only adds to a transcript was seen on 2.1.356, not read in its documentation; one
    that's another file, or shorter, is read again from its start. What's read is kept while the
    project's open (100 MB of memory for the longest). 200 is Claude's choice, open to change.
    A reply's links open (added 2026-12-22): a web page in the browser, as in a Markdown preview, and
    a file in its worktree's editor, from the session's folder or the root, at its line when it names
    one (`a.ts:12`, `a.ts#L12`). A file in no open project doesn't open. In the replies kept on the
    machine it was built on, most links were to the web, pull requests among them.
    A file named in a reply's code (`src/a.ts:12`, `chat.tsx`) is a link too (added 2026-12-23), its
    path on the pointer: the file at that path, or else the one file of the worktree with that end.
    Of 1,214 such names in the replies on that machine, 237 had a folder, and 183 of those were there
    from the root; of the 977 bare names, 431 were a single file's. A name several files have isn't a
    link, nor is a file git ignores: the names are looked up in what Go to File lists. Claude's
    choices, open to change.
    A tool call unfolded shows what it was asked as what it is (changed 2026-12-22), not as the JSON it
    came in, where a command's or a file's line breaks are `\n`: a command and a written file as text,
    an edit as the lines it takes out and puts in, coloured as a diff's, questions (AskUserQuestion)
    with their choices as a list, the first being what the folded line says, and the other fields a line
    each above it. Its result is without the terminal's colours, which showed as `[32m` among the words
    (583 of 33,826 results on the machine it was built on; 2026-12-23), and one of nothing says "No
    output"; the files and web addresses in it are links once it's unfolded (a failing test's line, a
    search's results), looked up as those in a reply. The file a call was given opens in the editor, at
    the line it was read from. Claude's
    choice, open to change; that the web app shows edits as diffs is a claim. An edit's code and a written
    file's are in the editor's colours, by the file's name (added 2026-12-23), coloured once the call
    is unfolded; each side of an edit is read as a text of its own, so one that starts inside a
    comment or a string is coloured as code.
    An edit's lines have their numbers in the file as it was then, and its file opens at the first
    line changed, as a written file's does (added 2026-12-23): the call's result has the patch it made.
    An edit whose patch has several hunks has neither, as they can hold what else changed the file: of
    the 25 edits that could be checked in the transcripts on the machine this was written on, the 22
    with one hunk were all at its place, and the 3 with two weren't.
- **A prompt sent from Chat** (the design: "Chat isn't read-only: it has a prompt field as Claude's
  web app has it"): a field below the conversation, a rounded box with its send button at its end,
  growing with its lines; Enter sends, Shift+Enter breaks the line, as the web app's. It goes into
  the session's agent through its terminal, as a paste and then Enter: Claude Code turns on
  bracketed paste, takes a pasted prompt with line breaks as one prompt, and sends it at the Enter
  after it, in one write or two (measured on 2.1.354, in a terminal of its own). Its words, "Reply
  to Claude…", are the web app's as seen there (a claim). Claude's choices, open to change: its
  look, an arrow up for sending. To a session waiting for you it asks first, as review notes do
  (Claude's choice): one showing a permission's question doesn't take the prompt.
- **The model, its effort and the context's use** (the design's popup, without the breakdown:
  Ido, 2026-12-18), shown below the field, as the web app's composer shows its model: the model's
  id and the effort as words, and the context as a ring filled by its share, its tokens of the
  window's and the share in its tooltip ("26,507 of 200,000 tokens used (13%)"). From the hooks
  and the transcript alone: Ido (2026-12-22), "Don't override the users status line", which alone
  is given the limits, so they aren't shown. Measured on 2.1.353: every hook's input but the
  prompt's has `model` (its id), `effort.level` and `context_window.context_window_size`, kept on
  the session as its last hook told them; the context is the last answer's `message.usage` in the
  transcript, `input_tokens` with `cache_creation_input_tokens` and `cache_read_input_tokens`, whose
  sum was the status line's `total_input_tokens` (26,507), given there as 3% of 1,000,000. Claude's
  choices, open to change: a ring and a tooltip, not a popup (Cerebro's popups are lists: a popup
  that holds controls is a proposed reshaping), the share rounded, the model by its id (the hooks
  don't give its name).
- **The model and the effort are changed in Claude Code's own lists** (2026-12-22): clicked below
  Chat's field, each sends `/model` or `/effort` and shows the session's terminal, where the list
  is, with the keyboard; Chat is a click away again. Measured on 2.1.356: both lists open while
  Claude works too, and their footers say `s` is for this session only and Enter saves the choice
  as every new session's; chosen with `s`, the user's settings file stayed as it was. Rejected, a
  list of Cerebro's own: `/model <name>` and `/effort <level>` typed always save the user's default
  (Claude Code's model configuration page), only the lists know the models the account has, and
  driving them unseen by their screen would break with any change of it. In a conversation under
  way the model's asks again first ("Switch model?", as the whole history is read anew), which
  needs an answer there too. So the choice isn't made in
  Chat itself, as the design has it: kept so (Ido, 2026-12-25). A model
  switched is told by the PostModelSwitch hook at once (from 2.1.251 on; an earlier one isn't given
  it, as it warns of hooks it doesn't know); the effort has no hook of its own, so Chat shows a new
  one from the session's next hook that tells it.
- **The Claude tool window is gone** (2026-12-23), the panel on the right that ran one `claude` per
  worktree: Ido, "now that we're managing sessions there's absolutely no need for this duplication".
  It had been kept beside the sessions until Ido said what becomes of it. Its past sessions are in the
  list, as the host kept them, and open in tabs. Claude's choices, open to change:
  - No agent starts with the app any more: New Session starts one.
  - The dot on a worktree's tab is now for all the sessions working in it: one needs input, else one
    works, else one is done and not yet seen.
  - The status bar's item for the worktree's own agent went with it; the count of sessions at work
    stays.
- **The sessions are read as their project opens** (fixed 2026-12-23), and a session's tab waits for
  them. They were read when the Agent Sessions window first showed: with it hidden, a tab there from
  the last run started its agent with `--session-id` and an id already used, not `--resume` (seen in
  the e2e test of a restart, once it was of a session's tab).
- **Not yet** (the design's, to come): the usage limits (the status line's alone); the
  state of sessions started outside Cerebro (no hooks of its own reach them; Session History finds
  them, 2026-12-23).

## Settings in Find Action (2026-12-24)

WebStorm parity: Find Action lists options too, from memory, a claim. Claude's choices, open to change.

- **After the actions, once something's typed,** in Find Action and among All's actions: Settings' pages
  whose title has every word typed, then the settings whose title, with its pages' titles, has them.
  Whole words' letters, as Settings' own search, not the actions' looser match: a setting's title is a
  sentence, and most words' letters are found in one in order.
- **One that's on or off** says which, with a check mark when on, and choosing it turns it there and then,
  the list staying, as WebStorm's switch does. It's turned where it's set (the worktree, the repository),
  else for all projects, as the status bar's Indents Detection is.
- **Any other setting, and a page,** opens Settings there, the setting with the focus.
- **Not yet:** the choices of a list of values, in Find Action itself; what's on the Keymap and Plugins
  pages.

## Analyze Stack Trace (2026-12-24)

WebStorm parity: an error from a CI log, a browser's console or a colleague's message, read on the code
itself. What WebStorm does (its dialog, and the trace in a tab of the Run window) is from memory, a
claim. Claude's choices, open to change.

- **Code → Analyze Stack Trace…** asks for the trace, with what was copied in it already, and shows it
  in the Stack Trace tool window, which appears the first time. It has the last one alone.
- **The project's own files are links,** to the line and column. A path of another machine's is the
  file whose path is the longest end of it (`/home/runner/work/x/x/src/a.ts` is `src/a.ts`), where one
  file alone has it; one with only its name the same isn't taken. An address of a dev server or of
  webpack, TypeScript's `a.ts(12,5)` and Python's `File "a.py", line 12` are read too.
- **What's in `node_modules` stays text,** as does anything else that isn't the project's, so the links
  are where to look.
- **Resolved in the active worktree,** again as another is shown.
- **A place in a built file is where it comes from,** by its source map (2026-12-24), said after it:
  `index-1a.js:1:200 → src/a.ts:12:5`. The map is the `.js.map` in the worktree whose path is the
  longest end of the built file's, one git ignores too, as `dist` is; its source is matched as any path
  is. The map read is what was built last: one of an older build with the same name (no hash in it)
  gives wrong lines, which can't be told. Node reads the maps, so there's no dependency; it leaves
  `sourceRoot` out of what it answers (measured), so that's added. Without a map, with one that
  can't be read, or with a line and no column (a bundle's line has many sources), the place is as it's
  written.
- **Not yet:** maps written inside the built file, and maps kept elsewhere; thread dumps; several traces
  at once.

## Tests run from the gutter (2026-12-24)

WebStorm parity, after npm scripts: running one test is how a person checks what an agent says it
fixed. That WebStorm has a triangle beside each test is from memory, a claim. Claude's choices, open to
change.

- **A triangle beside each test and group** (`test`, `it`, `describe`, `suite`, and `.only`, `.each(…)`
  and the like) of a JavaScript or TypeScript test file: one named as a test, or that imports a runner.
  It runs that one. **Run Test at Caret** (Ctrl+Shift+F10; Ctrl+Shift+R on macOS; WebStorm's keys for
  Run context configuration, from memory) runs the innermost one the caret is in, and the whole file
  outside them all; **Run Tests in File,** in Find Action, runs the file. VS Code's keymap on Linux and
  Sublime Text's on macOS use those keys for something else, so it has none there.
- **Which runner:** the one the file imports from (Vitest, Playwright, Jest, `node:test`); else the
  first the nearest `package.json` that names one does, Node's by a script with `node --test`; else the
  one whose settings' file is found. It runs where its
  settings are, else in the nearest package, by the lockfile's package manager. With none found there are
  no triangles.
- **Vitest and Playwright are given the test's line** (`a.test.ts:12`), which is exact and has nothing
  for a shell to read. The line is where the runner sees the call, not always where it starts: the
  `.only` of a call over several lines, or what `each(…)` returned (measured with Vitest 5.0.5, and
  Playwright for `.only`). Vitest before version 3 takes no lines, a claim: there it finds no file.
- **Jest takes no line, so it's given the name,** its groups' before it, as a pattern: anything but
  letters, digits and `_` is any character, and what `each` fills in is anything (measured). Another test
  whose name contains the same is run with it.
- **Node's own runner** (added 2026-12-24), measured with 24.22.1. It takes no line, so it's given the
  name with its groups', whole, as a pattern; a Node older than that may match a test's own name alone,
  a claim. A folder's are its `*.test.*` and `*.spec.*` files; the package's own folder is Node's to look
  through. Where the project has `tsx`, Node is given it (`--import tsx`).
  - Results are from a reporter of Cerebro's beside `spec`, as Playwright's. What it isn't asked for it
    says nothing of, so those stay as last found. A file that can't be loaded says what it printed.
  - Its coverage counts blank lines and comments as run: those aren't marked, nor a line that only
    closes others, for any runner.
- **Run Again** (Shift+F10, WebStorm's Run, a claim; added 2026-12-24): the last script or test run in the
  worktree, named by the command; a test by its name, wherever it is by then, or the file once there's
  none of that name. No key on macOS: WebStorm's Ctrl+R would be taken from the Terminal, where the shell
  and Claude Code search their history with it.
- **What the last run found is on each triangle** (added 2026-12-24): a check once it passed; red, with a
  cross, once it failed, its first line of failure in the tooltip. A group's is red once any of its
  tests failed, and checked once all have passed, but those skipped by themselves. A test not in the run stays as it was last found, and an edit changes nothing until the
  next run; kept while the window's open. WebStorm marks them too, a claim; the drawings are Cerebro's.
  - It's from a report the runner writes beside what it prints, so what's printed stays as it is in the
    Terminal: Vitest's and Jest's JSON (the same form, measured), into a temporary file of the host's,
    read once whole and removed. The command shown has it, longer for it.
  - `--reporter=default` is given to Vitest with it, over what the project's settings name: a reporter
    asked for on the command line replaces them all.
  - Playwright's own JSON reporter takes a file only by its environment, a claim, which each shell sets
    its own way. So it's given a small reporter of Cerebro's instead, beside `list`, by its path in
    the host's temporary folder (changed 2026-12-24; its triangles didn't say before). Measured with
    1.66.1. A test run in several projects is in the tree once for each, named after it, and failed if
    it did in any; one that passed when tried again passed. An error of no file, as of a server that's
    not up, is in the Terminal alone.
- **One tab of the Terminal for a test file,** named after it: another of its tests is run there, in
  place of the last.
- **A test file whose path isn't plain** (npm scripts, below) has no triangles, as a path with `[id]`
  or a space: its path is given to the shell as it is.
- **The Tests tool window** (added 2026-12-24), after WebStorm's Run window, from memory, a claim: the
  worktree's last run as a tree of its files, groups and tests, each with whether it passed and how long
  it took, and beside it what the one selected failed with, its places links.
  - It opens as a run ends, on the first test that failed, beside the Terminal rather than in place of
    it: the Terminal is where the run prints, and may be in use. The focus stays where it was.
  - Rerun Tests, and **Rerun Failed Tests**: those alone, by their names, or the whole file for more
    than 20 of them, as a shell's line has an end (the number's a guess). Show Passed and Show Ignored
    are kept; both are on, so a run that passed says what it ran.
  - A file that couldn't be loaded says why: its runner reports no tests for it (measured).
  - **A folder's tests** (added 2026-12-24): Run Tests in the Project view's menu, on a folder or the
    worktree's own, and Run '…' on a test file. A folder is its runner's to look through, in the
    package nearest above it; every file's results are in the tree, and in its gutter. Rerun Failed
    Tests then names those of up to 20 files, or runs it all again; Jest takes one pattern for them all,
    so another file's test of the same name is run too.
  - A failure is shown without its trace's calls in `node_modules` and in Node, which were nine of
    Vitest's ten (measured). Vitest's report has no comparison of the two values; its Terminal does.
  - A test is gone to by its name in the file as it is by then, or the file is opened.
- **Run with Coverage** (added 2026-12-24), as WebStorm's, from memory, a claim: which lines an agent's
  tests ran is seen on the code itself. Rerun Tests with Coverage in the Tests tool window, Run … with
  Coverage in the Project view's menu, and Run Tests in File with Coverage in Find Action.
  - A bar beside the line numbers: green where a line ran, yellow where one of its branches wasn't
    taken, red where it didn't run. The Project view says how much of each file and folder ran ("66%
    lines covered", rounded down). Hide Coverage Data, in Find Action, takes both away; so does the
    window's end, and another run with coverage puts its own in their place.
  - **Only a line that's still as it ran is marked.** The host sends each file's text with its lines,
    and the editor compares: a line edited since, by a person or an agent, says nothing until the next
    run. Rejected: marks at the lines' numbers alone, which would be on the wrong lines after an edit.
  - **In a diff too** (added 2026-12-24), on the file's side: whether what an agent changed was run by
    its tests is a question of the review. Of any revision shown, the lines that are as they ran are
    marked. A diff's own window asks the project's window, on a `BroadcastChannel`: both are the app's
    pages, so neither the host nor the preload needs to know.
  - It's from the JSON report that Vitest and Jest both write (Istanbul's form, measured), into the
    host's temporary folder: the project's own `coverage` folder isn't touched. The project's
    reporters for coverage are replaced for that run, so its table isn't printed.
  - Vitest writes none for a run with a failure unless it's told to (measured), so it is.
  - Vitest's needs `@vitest/coverage-v8` or its like in the project; without it Vitest asks in the
    Terminal whether to install it. Playwright measures none, a claim, and a balloon says so.
  - Rerun Failed Tests runs without: the coverage of a few tests would replace that of them all.
  - **A run under way** (added 2026-12-24): the window opens as the run begins, saying "Running
    a.test.ts…" over what the last one found, with **Stop Tests** (Ctrl+F2, Cmd+F2 on macOS; WebStorm's
    Stop, from memory, a claim), which sends the Terminal Ctrl+C. Ctrl+C typed there, another command
    run in the tab, its shell's end and its closing end it too, as the runner may write no report then;
    one it writes all the same is shown. Of two at once in a worktree, it's the one begun last.
    Sublime Text's keymap has none, as those keys are its bookmarks'.
  - **It fills in as the run goes** (added 2026-12-24), so a failure is read, and the run stopped, before
    the rest has ended: at most every 300 ms, each test still to run with an empty circle, and the
    counts so far. The first failure is selected as it comes; what a person has selected, opened or
    closed since stays so, to the run's end. A run stopped keeps what it had found.
    - Vitest is given a reporter of Cerebro's too, beside its `json`, which writes only as it ends;
      Playwright's and Node's write what they have so far as well (all three seen in the app; Vitest
      takes its reporter by a Windows path too, measured).
    - Node tells of a group's tests once the group ends, and of a file's once those before it have, so
      its tree comes in larger pieces and says nothing of what's still to run (measured).
    - Jest's shows at its end: a reporter given by its command takes the place of the project's own, a
      claim. The gutter's marks change at the end, for every runner.
- **Mocha too** (added 2026-12-24), where a package declares it, has its settings (`.mocharc.*`), or a
  file imports it. Measured with Mocha 11.8.2 and 12.0.3, one file at a time and in parallel.
  - A reporter given by its command would take the place of the project's own, so it's given a file to
    load (`--require`) that listens beside it. It wraps Mocha's own `run`, which isn't an API made for
    that: a version that changes it runs its tests as before, and only the Tests window says nothing.
  - Mocha adds the files its settings name to those it's given. The listener leaves the others out, so
    Run Test runs that file alone.
  - Its projects name their tests as they like, so any script in a `test` or `tests` folder is taken
    for one. A folder is run whole there, and elsewhere by its files' names (`*.test.*`, `*.spec.*`).
  - TypeScript is loaded with the project's tsx, where it has one and no settings that say how.
  - It measures no coverage, and a balloon says so. Rejected: running it under `c8`, which the project
    may not have.
- **Not yet:** Jest's tree while its tests run; debugging; Python's and Go's; Mocha's `context` and
  `specify`, and what a package's script gives it (`-r ts-node/register`); coverage from another tool's
  report, opened; a runner known only through a file of one's own that re-exports `test`, where the
  package has two.

## npm scripts (2026-12-24)

WebStorm parity: running a project's checks and tests is how an agent's work is checked. What WebStorm
does (a triangle beside each script, an npm window, the Run window) is from memory, a claim. Claude's
choices, open to change.

- **A triangle in the gutter of a `package.json`, beside each script,** runs it; **Run npm Script…** in
  Find Action lists every package's in the project, the project's own first.
- **In the Terminal, a tab for each script,** named after it, in the package's folder, not a Run window:
  it has the shell's environment, its links and colours, and what was printed stays once it ends.
- **Run again, it's in the same tab:** Ctrl+C first, for a server still running, then the command. The
  command goes 100 ms after: at bash's prompt one sent with the Ctrl+C was lost, and one 100 ms later
  wasn't (measured, with a program running, an empty prompt and a half-typed line). After Cerebro is
  started again, the first run in a tab isn't preceded by Ctrl+C: what runs there isn't known yet.
- **The package manager is the nearest lockfile's,** from the package's folder up to the worktree's: npm,
  pnpm, Yarn or Bun; npm where there's none.
- **A script whose name isn't plain** (letters, digits and `_.:@/+-`) isn't offered: a name is given to
  the shell as it is, and quoting differs by shell.
- **Packages that aren't installed are told of** (added 2026-12-24), as a worktree is shown: one
  just made, by a session or by hand, has none, so its tests, checks and types can't work. So are
  those out of date, as after a checkout or a pull: npm's lockfile is compared with what npm wrote
  down of what it installed (`node_modules/.package-lock.json`); in this repository the two agree but
  for optional packages of other systems, which aren't counted, and reading both took 5 ms
  (measured). It's looked at again as the branch or the files change, said once, and taken back once
  they're installed. A
  notification offers `npm install`, or the lockfile's manager's, in a tab of the Terminal; **Install
  npm Packages** in Find Action does it any time. Nothing is installed unasked: an install runs the
  packages' own scripts. It isn't said where a folder above has a `node_modules`, as Node finds
  packages there, nor with Yarn's `.pnp.cjs`. Settings → Notifications → npm packages says whether it
  shows.
- **The npm tool window** (added 2026-12-24), WebStorm's: each package with its scripts and what they
  run, the project's own first. Enter or a double click runs one, as from the gutter; F4 goes to its
  line. It follows the files as they change. Show npm Scripts opens it, in Find Action and in a
  `package.json`'s menu in the Project view. It has no button at the side until then (Claude's choice;
  WebStorm shows one where there's a `package.json`), as there are many there already.
- **Not yet:** running one with arguments; debugging; test results as a tree;
  telling of packages out of date with another manager's lockfile than npm's.

## Paired brackets and quotes (2026-12-24)

WebStorm's Smart Keys, which the editor had none of. What WebStorm does here is from memory, a claim.
Claude's choices, open to change.

- **A bracket or a quote puts in the one that closes it,** the caret between them: CodeMirror's
  `closeBrackets`, by each language's own pairs. The closing one is typed over, Backspace takes both of
  an empty pair, and with a selection the pair goes around it. An apostrophe within a word stays alone.
- **Settings → Editor → General → Smart Keys:** Insert paired brackets and Insert pair quote, both on
  to start with.
- **In a diff's edited side and a merge's result too,** as in an editor.
- **Parameter Info** still shows after a call's `(`, now that its `)` comes with it.
- **Not yet:** the page's other settings (surrounding a
  selection as a choice of its own, a tag's closing one, which CodeMirror always puts in).

## Tabs kept open when switching (2026-12-22)

The first piece of the sessions design Ido approved (backlog, "Several Claude sessions, as tabs",
point 3), built on its own: Ido (2026-12-18), "We need to be able to configure tabs as sticky, and
apply it by default to agent sessions tabs", and "Every tab should be able to be sticky, not just
session tabs".

- **Keep Open When Switching** (Ido's agreed wording, 2026-12-18), a checked item in an editor
  tab's menu, after its close group, where IntelliJ's has Pin Tab: the tab shows in every open
  environment's editor area, and in those opened later. It goes first in its group, after the tabs
  kept before it, and first in the other areas' first group, without being made active there.
  Choosing the item again releases the tab: it stays in the active environment's area alone.
- **It belongs to its worktree:** its content is made for the environment it was kept from (a
  repository version, a diff, a file's settings), and in the other environments' areas its title
  is followed, dimmed, by that worktree's name. `Environments.kept` in `layout`, saved with the
  open environments.
- **Claude's choices, open to change:**
  - Closed in one area, a kept tab closes in all and is no longer kept: it's one tab.
  - It closes with the environment it belongs to.
  - Each area makes its own view of the tab (an editor's text is the same document, its scroll and
    caret its own); the design's "the same view" waits for sessions' tabs, whose terminal reattaches
    by its key.
- **Closing several leaves them** (added 2026-12-22): a session's tab is kept by default, so Close
  Others closed every session. As IntelliJ's pinned tabs (read from its source):
  - Close Others leaves kept tabs (`CloseAllEditorsButActiveAction`), and is off when only those
    are left.
  - Close All but Kept Open, IntelliJ's Close All but Pinned (`CloseAllUnpinnedEditorsAction`), is in
    a tab's menu when its group has tabs of both kinds. The name is Claude's choice, open to change.
  - Close All Tabs still closes them all. Its action leaves none out in IntelliJ; whether the window
    that closes them asks first wasn't read.
- **Not yet:** a mark on a kept tab (IntelliJ's pins show one).

## What no longer waits for Ido (2026-12-25)

Ido: "go over everything that needs a decision from me and estimate if that's still the case".
Claude's assessment of the 17 found, which Ido agreed to ("yes"). What's still theirs is in
`docs/questions.md`.

- **Claude's to build,** as WebStorm parity is ("Phase 1's end", changed 2026-12-23):
  - project errors: TypeScript's own check over the whole project, only when it's asked for (built
    2026-12-25, through its language server, not `tsc`: "Errors and warnings in the editor" says why);
  - shell scripts' problems with the machine's own `shellcheck`, where there is one. It isn't
    bundled: it's under the GPL (built 2026-12-25);
  - "external files": those opened from outside the project, as Ido's first words have it ("files which
    aren't part of the project"). Rejected: IntelliJ's External Libraries, reached by Go to Definition
    (built 2026-12-25: "The project tree");
  - the hierarchies' tests scope, by the usual test files' names (built 2026-12-25);
  - a prompt over 30,000 characters on Windows, typed in once Claude has started: a fix (built
    2026-12-25, on every system: "Agent status and resuming").
- **Kept as they are:**
  - Local History and agents' turns have no limit, so nothing of Ido's is deleted: 200 turns of 3
    files took about 10 MB (measured 2026-12-22). IntelliJ keeps 5 working days (a claim);
  - the model and the effort, clicked in Chat, open Claude Code's own lists: typed, either would
    change every new session's default, and only those lists know the account's models.
- **Not built:**
  - Group by Directory in the branches popup: it needs the popup built as a tree, and the branches
    pane has it;
  - Show Diff through files of several turns: about 15 places change, and All changes shows a
    session's files as one;
  - telling bash-language-server of scripts changed on disk, a special case for one server: 5.8.1
    doesn't take `workspace/didChangeWatchedFiles` (measured 2026-11-15), so usages miss them until
    it's restarted.
- **Until something else needs it:** a popup that holds controls, and with it the Keymap page's Find
  Actions by Shortcut and IntelliJ's own popups for a bookmark's mnemonic (`BookmarkTypeChooser`,
  `ShortcutFilteringPanel`). It reshapes the picker and the Switcher, so it's proposed first then.

## Phase 1's end (2026-12-17)

Ido asked how much work was left in phase 1: "do we need to rethink the importance of some of
these things? considering this is an inspection tool and we're working on adding lots of feature
for manual work that an agent will probably do anyhow. e.g. git tree visualisation is important,
but chrry picking modals? IDK". Claude proposed ending phase 1 at the inspection work. Ido: "I
agree with you. let's work now on what we're sure about, keep anything else until the end and
then decide about it".

- **Why:** "the important parts of WebStorm" (decision "Phase 1 is WebStorm's functionality") had
  no end. About 70 decisions still had a Not yet list, a couple of hundred items (counted roughly),
  and each feature built added more. Much of it is work done by hand, such as interactive rebase,
  cherry-picking several commits, partial commits and Paste from History, which in Cerebro's use
  an agent does.
- **The test for an item:** does it help a person see and check what an agent did (reading and
  navigating code, diffs, history, blame, the Log, conflicts), or does it do by hand what an agent
  would? (Claude's wording, which Ido agreed to.)
- **What's left in phase 1,** the work we're sure about:
  - the Log's graph laid out as IntelliJ's (the backlog's reshaping, which Ido's agreement
    approves; he named the graph as important);
  - a file's history in its own tab, with a revision's diff beside the list, and its rows' menu
    (the Not yet lists of "Git → Current File → Show History" and "… for Selection");
  - AI sessions managed in a side panel, each session a tab (below);
  - a release: the installer, the name "Cerebro IDE", and the binaries that come with it
    (backlog);
  - the known gaps that get in the way of daily use.
- **AI sessions, in phase 1** (Ido): "WebStorm recently published new features for managing AI
  sessions - a side panel decdicated for it, and sessions are now considered tab. I don't want to
  copy it 1 to 1, but I do want to have something similar in phase 1 as well." Like WebStorm's,
  not a copy, so it's designed with Ido before it's built (backlog, "Several Claude sessions, as
  tabs").
- **Everything else waits for the end of phase 1:** every other backlog item and Not yet list is
  kept, not dropped, and Ido decides about each then. (Changed 2026-12-23, Ido: "I want you to continue
  working on WebStorm parity where you make the decisions": Claude picks from the Not yet lists, by
  the test above, and decides.) Paste from History, half built and parked then, was finished on 2026-12-25, when Ido
  chose to finish parity before phase 2 (its own decision).)
- **Phase 2 takes Orca as its inspiration** (Ido): "for phase 2, orca is a great inspiration for
  the AI feature we'd like to support" (https://orca.dev/; backlog, "Features from Orca").
- **Rejected:** going on through the Not yet lists item by item, which gives no end to phase 1 and
  puts manual work ahead of inspection.

## Code vision (2026-12-03)

From Ido (2026-11-14), "intellij on editor indications, such as usages, type hint, and who authored
each definitions are missing too", and the list of what to work on (2026-12-03).

- **A line above each definition**, as IntelliJ's code vision in its default place (`Top`,
  `CodeVisionSettingsDefaults`), at the definition's indent: how many usages it has, then who wrote
  it. In IntelliJ's colour for inlays' text (`INLAY_TEXT_WITHOUT_BACKGROUND`: `#727782` in Islands
  Dark, `#7a7a7a` in Light), one size below the editor's (`HintUtil.getSize`), a link's colour under
  the pointer (`CodeVisionThemeInfoProvider`). The room between the entries is a claim.
- **Usages**, as IntelliJ's `ReferencesCodeVisionProvider`, from the language server: the host
  asks for the file's symbols, and the references (without the declaration) of each class,
  interface, enum, function and method, nested ones too (`code-vision.ts`). Which kinds is Claude's
  choice, open to change: WebStorm's JavaScript provider isn't in IntelliJ's open source.
  Constructors, properties and variables aren't shown. Worded as Java's (`usages.telescope`: "no
  usages", "1 usage", "2 usages"). Measured: TypeScript's server doesn't count an import as a usage;
  basedpyright counts each call. Not over a function with no name, a callback's (changed 2026-12-23):
  nothing can use one, and a test file had "no usages" over each of its tests.
- **Author**, as IntelliJ's `VcsCodeVisionProvider` (`getCodeAuthorInfo`): from the file's blame,
  as the editor has it (`git.blame` with its text), whoever has the most of the definition's lines
  that aren't blank, the first by name of two with as many; "+n" for the other authors, "*" when a
  line is changed since the last commit, "new *" when none is committed (`VcsBundle.properties`).
  None for a file git doesn't have. Blamed with Annotate's default options, not the ones Annotate
  shows (a claim that it matters little).
- **A click** on the usages runs Show Usages there (`ReferencesCodeVisionProvider.handleClick`); on
  the author, Annotate with Git Blame, as IntelliJ's `CodeAuthorClickHandler` (again: closed).
- **Asked as the file opens and once an edit has settled**, as the gutter markers are, moved with
  edits meanwhile. The usages are asked one request per definition, within the markers' patience.
- **The caret line's highlight is the line's text only** (changed with this): CodeMirror's block of
  a line holds the block widgets above it, so the highlight covered the code vision line too
  (measured in the app: 44 px from the code vision's top, for a 22 px line).
- **Each entry has its setting** (added 2026-12-23), Usages and Code author, both on, on Settings →
  Editor → Inlay Hints, and a right-click on one hides it (Hide ‘Usages’ Inlay Hints) or opens that
  page. That WebStorm has them on that page, and its words for the menu, are claims. One not shown isn't
  asked for: the usages are a request for each definition. Inlay hints' Hide All leaves them, as
  it's those hints' own setting. Claude's choices, open to change.
- **Not yet:** where it goes (IntelliJ's setting for it); the author's
  icon; the "More" entry and its menu. (Inlay type hints: decision "Inlay hints".)

## Mouse shortcuts in the keymaps (2026-11-16)

Ido, on Ctrl+click hard-coded in the editor: "shouldn't be hardcoded in the editor - is it
hardcoded in intellij?" It isn't: IntelliJ's keymaps give actions mouse shortcuts as well as keys.
Asked how far to go: "All, as IntelliJ's" (2026-11-16). This is the second of three PRs: the
keymaps' mouse shortcuts, run as IntelliJ's; Add Mouse Shortcut on the Keymap page is the third
(below).

- **A mouse shortcut is a chord** (`commands`' `keys.ts`): modifiers and a click, `Ctrl+Click`,
  `Alt+MiddleClick`, `Button4Click`, `DoubleClick`; in a keymap's bindings beside the keys, a
  command's `mouseShortcutsFor` apart from its `shortcutsFor`, which menus and the editor's keys
  read. Shown as IntelliJ's (KeyMapBundle's `mouse.click.shortcut.text`, read from its source):
  "Ctrl+Click", "Alt+Middle-Click", "Button 4 Click", "⌘Click" on macOS.
- **Each ready-made keymap has IntelliJ's** for the actions Cerebro has (Go to Declaration,
  Implementation and Type Declaration, Quick Documentation, Back, Forward), read from its keymaps'
  files, their parents' where they name none, Ctrl and Meta swapped where macOS's take `$default`'s
  (`MacOSDefaultKeymap`). IntelliJ's: Go to Declaration on Ctrl+click (Cmd+click and Middle-click
  on macOS), Implementation on Ctrl+Alt+click, Type Declaration on Ctrl+Shift+click, Quick
  Documentation on Alt+Middle-click (Ctrl+Middle-click on macOS), Back and Forward on the mouse's
  own buttons; Sublime Text's Go to Declaration on Middle-click and Ctrl+Shift+click, and the
  rest as each has them. Force touch is left out: no web event.
- **Run as IntelliJ's IdeMouseEventDispatcher** (read from its source; `MouseDispatcher`): the
  first three buttons' as they're let go, with the modifiers held as they were pressed; the back
  and forward buttons' as they're pressed, their release taken too (Chromium goes back on it);
  the first enabled command bound, as keys'. A release that ends a drag runs none (AWT gives it
  no click); a drag is a move of more than 4 pixels (Claude's, open to change: AWT's distance
  wasn't read).
- **On what's under the pointer** (added 2026-11-16), as IntelliJ takes the shortcut's data context
  from the component there: an editor action acts on the editor pointed at, or none, not the one
  with the keyboard. Before, a middle click on a tab, which closes it, also ran macOS's
  Middle-click Go to Declaration at the focused editor's caret (seen in CI's macOS e2e).
- **In the editor,** as IntelliJ's EditorImpl: a press that's a mouse shortcut's puts the caret
  there, a selection let go, and the shortcut runs at it: Go to Declaration, Implementation and
  the rest as their commands (decision "The editor's actions as commands"). Ctrl+click is no
  longer the editor's own. The link shows with the modifiers of one of Go to Declaration's mouse
  shortcuts held (IntelliJ's `matchActionMouseShortcutsModifiers`), not with none held: Sublime
  Text's plain Middle-click would show one wherever the pointer went (Claude's, open to change).
- **Keys put right on the way:** VS Code's Go to Implementation on Ctrl+F12 (Cmd+F12 on macOS) and
  Sublime Text's on Cmd+Alt+B on macOS, as IntelliJ's keymaps have them; they took IntelliJ's
  Ctrl+Alt+B, and its Ctrl+Alt+click, unnamed.
- **The Keymap page lists them** with each action's keys, and removes one as it does a key.
- **Add Mouse Shortcut on the Keymap page** (the third PR), after Add Keyboard Shortcut, as
  IntelliJ's: its Mouse Shortcut dialog (MouseShortcutDialog and MouseShortcutPanel, read from its
  source), a pad with its mouse icon and text ("Enter a shortcut here: single or double-click,
  scroll the wheel, modify with Ctrl, Alt and Shift"). A click counts as it's let go, with the
  modifiers it was pressed with; a double click; a turn of the wheel, up or down; a third click
  keeps what the pad had. The pad's buttons and wheel do nothing else (no Back, menu or scroll).
  The shortcut's conflicts listed, and Remove, Keep or Cancel asked, as a key's. Every command
  takes double clicks: IntelliJ allows only single ones for its caret and rectangular-selection
  actions (`ActionShortcutRestrictionsImpl`), which Cerebro hasn't. The pad's colour is
  IntelliJ's `Panel.mouseShortcutBackground`: `#f5f5f5` light (its IntelliJ theme's, which Islands
  Light inherits), `#4b4f52` dark (MouseShortcutPanel's default, which Darcula and Islands Dark
  keep); the icon in the theme's icon colour.
- **The wheel's shortcuts** (`Ctrl+WheelUp`, shown "Ctrl+Wheel up") run as the wheel turns, only
  with a modifier held, as IntelliJ's dispatcher (`MOUSE_WHEEL && 0 < getModifiersEx()`): without
  one it scrolls. A turn a shortcut takes doesn't scroll or zoom. The pad takes a bare turn, as
  IntelliJ's does, though it never runs. None is bound in a ready-made keymap. Up is a negative
  `deltaY`; Shift with the wheel on macOS, which the system may turn sideways, is untested (a
  claim).
- **Not yet:** a diff window's mouse shortcuts (its own window); a Right-click shortcut against a
  context menu (IntelliJ ignores a popup trigger; none is bound).

## The editor's actions as commands (2026-11-16)

Ido, on making mouse shortcuts the keymaps' as IntelliJ's: "Yes, commands first" (2026-11-16),
from the backlog's proposal. IntelliJ's editor actions are actions like any other; here they were
keys the keymap handed to CodeMirror, so no menu held them, Find Action didn't find them, and the
Keymap page didn't list them.

- **Each is a command** (`editor-actions.ts`), named as IntelliJ's (ActionsBundle's
  `action.{id}.text`, read from its source: "Go to Declaration or Usages", "Go to
  I_mplementation(s)", "Comment with _Line Comment", Code Completion's "_Basic" and the rest),
  Find and Replace with an ellipsis. It runs on the editor that has the keyboard, or had it before
  a menu took it, as Duplicate Line does, and is on only where that editor has it: Go to
  Declaration where the editor can go, an edit in an editable one, Next Highlighted Error where
  problems are shown (`hasEditorAction` in `ui-editor`).
- **Rename is one command,** as IntelliJ's RenameElement: the editor's at its caret when an editor
  has the keyboard, else the Project view's file, as before.
- **Their keys stay the editor's,** in CodeMirror, at each one's place among its keys, and stop
  there once run (`stopPropagation`), so the command bound to the same keys doesn't run it again;
  where the editor doesn't run it, the key goes on to the app's keymap as any other. So a key the
  editor runs no longer runs another command bound to it too, which it did (as the editor's
  actions come first in IntelliJ's, a claim): NetBeans' Ctrl+Shift+K (Push and Cyclic Expand Word)
  and Ctrl+Alt+Down and Up (Next Occurrence and Next Method), VS Code's Ctrl+Shift+K (Push and
  Delete Line) and, in a diff, Alt+Shift+Right and Left (Next File and Extend Selection), Emacs's
  Ctrl+Alt+S (Settings and Find). Found by listing each keymap's keys bound to both.
- **Rejected:** taking their keys from CodeMirror and letting the app's keymap run them: the window
  hears a key after the editor's own keymaps (its popups', its find bar's), so the order they're
  tried in would change.
- **In the menus where IntelliJ's are** (its LangActions.xml and PlatformActions.xml), with only
  what Cerebro has of each group, among Cerebro's own items:
  - **Code** (after Navigate): Code Completion → Basic; Folding → Expand, Expand All, Collapse,
    Collapse All; Comment with Line and Block Comment, Reformat Code, Optimize Imports; Move Line
    Down and Up.
  - **Refactor** (after Code): Rename.
  - **Navigate:** Next and Previous Highlighted Error; Next and Previous Method; after Select In,
    Declaration or Usages, Implementation(s), Type Declaration and Super Method, IntelliJ's texts
    for that menu (`action.{id}.MainMenu.text`), which a menu item can now give
    (`MenuItemSpec`'s `label`).
  - **Edit:** Find and Replace first in Find, Find in Files after a separator; Extend and Shrink
    Selection; Toggle Case and Join Lines before Duplicate Line or Selection.
  - **View:** Quick Definition and Quick Documentation, after Tool Windows.
  - Each group is its own, between separators, where Cerebro's Navigate menu already parts from
    IntelliJ's order (Claude's, open to change): IntelliJ has Next Highlighted Error with Last Edit
    Location, and Line/Column before it.
- **The editor's context menu** (added 2026-11-16) is IntelliJ's `EditorPopupMenu`
  (PlatformActions.xml, LangActions.xml), with only the items Cerebro has, in IntelliJ's order:
  - Show Context Actions; then Cut, Copy and Paste.
  - Find Usages, a Go To submenu (Declaration or Usages, Implementation(s), Type Declaration,
    Super Method, named as in the main menu, as IntelliJ's `override-text place="EditorPopup"`),
    and Folding.
  - Rename and the Refactor submenu; then Local History, Git and Reformat with Prettier, as
    before.
  - Cut and Copy show only when the menu is opened inside the selection, and Cut and Paste not in a
    read-only editor, as IntelliJ's `EditorCopyPastProvider` (read from its source).
  - Go to File, which had been in this menu since the playground's first menus, isn't in
    IntelliJ's, so it's out (Claude's choice, open to change).
  - **A right press in the text puts the caret there,** unless it's inside the selection, which
    stays, as IntelliJ's EditorImpl (`myKeepSelectionOnMousePress`). So the menu acts on the word
    clicked. The editor takes the press: Chromium's own let go of a selection pressed in
    (measured).
- **Not yet:** the editor's context menu's items Cerebro lacks (Column
  Selection Mode, Generate, Run, Search the Web). A diff window has few
  commands of its own (Jump to Source), so not these; its editors' keys work as before.

## Git → Current File → Show History (2026-11-12)

The Current File submenu's item after Compare with Branch or Tag, toward IntelliJ's
`Git.FileActions` (Show History, then Show History for Selection).

- **Show History,** IntelliJ's `Vcs.ShowTabbedFileHistory` (`TabbedShowHistoryAction`, read in its
  source): the editor's file's history, shown by the Log. On when Show Diff is: IntelliJ's checks
  the same (`fileInVcsByFileStatus`).
- **In a tab of its own** (changed 2026-12-21; the one Log showed it before), as IntelliJ's
  (`FileHistoryUi`, `FileHistoryPanel`, `FileHistoryTabsManager`, `VcsLogSingleFileHistoryProvider`,
  read from its source): the Git tool window shown, and in its header the tabs, the Log's then
  "History: a.ts" (the file's name, and " (hash)", short, where it's the history up to a
  revision), each closed by its X back to the Log. The file and revision's tab, if open, is shown
  again. A worktree's histories are its own. Each is its own Log: the commits of HEAD that change
  the file, as IntelliJ's starts with the other branches off (`FileHistoryUiProperties`'
  `isShowOtherBranches`, false), read again as the Log is (Refresh, the refs changing, the window
  getting the focus); its selection kept while another tab shows.
  - **Its toolbar,** IntelliJ's (`Vcs.FileHistory.Toolbar`) with what Cerebro has of it: the
    Branch filter (the Log's), Refresh and Show Diff; at the right, Show in Git Log
    (`Vcs.FileHistory.Toolbar.RightCorner`'s `Vcs.Log.SelectInLog`, "Show in {0} Log"): the
    commit selected in the Log, the file among its changes.
  - **The selected revision's diff beside the list,** as IntelliJ's diff preview
    (`FrameDiffPreview`, on to start with, the list 70% wide): the commit's change to the file
    against its first parent (`FileHistoryModel.getSelectedChange`), under the name it had then;
    "Contents are identical" where it has none (a merge's against its first parent; DiffBundle's
    words, a claim). A double click opens it in a tab, as IntelliJ's Show Diff.
  - **Its rows' menu,** IntelliJ's (`Vcs.FileHistory.ContextMenu`, and git's
    `Git.FileHistory.ContextMenu` before `VcsHistoryActionsGroup`) with what Cerebro has of it, in
    its order: Copy Revision Number, Create Patch…; Get from Revision, Open Repository Version,
    Compare with Local, Show Diff, Show in Git Log; Revert Commit, Fixup…, Squash Into…; New
    Tag…; View in browser. The file's items are the Log's for a commit's file, acting on the
    commit's change to the file; the commit's are the Log's.
- **A folder's history in the Log** (as before), as IntelliJ shows a directory's in a Log tab
  (`VcsLogDirectoryHistoryProvider`): the Branch filter HEAD, the Paths filter the folder, the Text,
  User and Date filters cleared. From the Project view's Git menu, for a folder selected, or several
  files and folders together (added 2026-12-23; a folder's had no way to it there): the Paths filter
  those selected, but the files git hasn't committed. The worktree's own folder shows every commit of
  HEAD.
- **Through the file's renames** (added 2026-11-29), as IntelliJ's file history
  (`GitFileHistory`, read from its source; not `git log --follow`, which drops merges): the
  commits that change the file; if the oldest renamed it (`git show -M --follow --name-status`),
  those before it that change its old name; and so on. The Log's filter follows its one path
  (`follow`), and Show Only Affected Changes keeps to the file's names (the host's
  `git.fileNames`). Another Paths filter, View Commits, or a folder's history isn't followed, as
  IntelliJ follows a file's history only.
- **Claims and differences:** a commit asked for that the history hasn't (Show in File History's)
  isn't selected, where IntelliJ selects its nearest ancestor the history has
  (`jumpToNearestCommit`). Refresh's key acts on the Log, not on a history with the keyboard.
- **Show All Affected Files** (added 2026-12-23), in its rows' menu and Show History for
  Selection's, as IntelliJ's (`ShowAllAffectedGenericAction`): every file the commit changed, the
  history's own selected, over the commit's details; each opens its diff over the dialog. A dialog,
  its title and its place in the menu are Claude's, open to change (IntelliJ's is a window, and its
  words weren't read).
- **Annotate** (added 2026-12-23), in its rows' menu after Get from Revision, as IntelliJ's: the
  file as the commit left it, annotated, in Annotate Revision's tab; off where the commit deleted it.
- **View Options** (added 2026-12-23), on its toolbar, as IntelliJ's: Diff Preview, on to start
  with, and Details, off: the selected commit's message, hash, author and date under the list, as the
  Log shows them. Then the Log's own options for a commit's row (Tag Names, Commit Timestamp,
  References on the Left, Columns, Highlight), which apply to both. One choice for every history,
  kept. The two items' words are claims.
- **A tab's menu** (added 2026-12-23): Close Tab, Close All Tabs and Close Other Tabs, as the Find
  window's tabs have, of the worktree's own histories; the Log's tab stays and has none.
- **Not yet:** the layout; its icon (IntelliJ's
  `Vcs.History`). (Show Diff in New Window needs nothing of its own: Show Diff opens a window, unless
  Show Diff in Editor Tab was chosen.)

## Git → Current File → Show History for Selection (2026-11-16)

After Show History, in Git → Current File and the editor's Git submenu, as IntelliJ's
`Vcs.ShowHistoryForBlock` (`SelectedBlockHistoryAction` and `VcsSelectionHistoryDialog`, read from
its source).

- **What it's for:** the lines of the editor that has the keyboard, as it has them (unsaved edits
  too): the selection's, the last one too where the selection ends at its start (IntelliJ's
  `VcsSelection`), else the caret's. There only with an editor; on when Show Diff is
  (`fileInVcsByFileStatus`).
- **The lines followed back** (`BlockLoader`, `Block.createPreviousBlock`): each commit of the
  file, the latest first, compared with the one after it by lines, white space ignored; the lines
  moved by the changes before them and grown by those they overlap (`updateRangeOnModification`).
  Where they're gone, the earlier commits aren't read. `previousBlock` in ui-editor's compare.
- **The dialog,** "History for Selection" (IntelliJ's words, as each below): the selected row's
  lines against the row's before it, each side numbered as in its version (`LINE_NUMBER_CONVERTOR`,
  the diff's `firstLines`); "Changes only", on at first and kept while the app runs
  (`SHOW_ONLY_CHANGED_IN_SELECTION_DIFF`); the status, "Loading revision {hash}… (n/total)"; the
  rows, Version, Date, Author and Commit Message, the file as it is first ("Local Changes"); and
  "Commit Message:" with the selected one's. "Cannot load revision contents: …" where something
  can't be read.
- **Claude's choices, open to change:**
  - "Changes only" isn't kept across restarts; IntelliJ keeps it in the project's settings.
  - The diff's sides aren't titled ("Revision {hash}" in IntelliJ's).
  - The unified diff numbers the lines from 1.
  - Up and Down move the selection; a row is selected alone (IntelliJ's table takes a range, and
    compares its ends).
- **Through the file's renames** (added 2026-11-29), as Show History: each commit's version read
  under the name it had then (the host's `git.fileNames`, the latest first: a name that isn't in a
  commit gives way to the one before it).
- **The rows' menu** (added 2026-12-22), IntelliJ's `VcsSelectionHistoryDialog.Popup`, what
  Cerebro has of it in its order: Compare (`MyDiffAction`: the commit's change to the file, as Show
  Diff's), Compare with Local (`MyDiffAfterWithLocalAction`), Copy Revision Number, Show in Git Log
  (the Log's `Vcs.Log.SelectInLog`, which IntelliJ adds after Copy Revision Number) and, last,
  View in browser (git's hosting group). The row right-clicked is selected first; on Local Changes
  all but View in browser are off, as IntelliJ's. Each acts on the file under its name in that
  commit. The diffs open in a window of their own, over the dialog, in the app.
  - Claude's choice, open to change: Show in Git Log closes the dialog, which is modal here;
    IntelliJ's is a frame of its own, and stays.
- **No details beside the message:** IntelliJ's git gives this dialog none
  (`GitHistoryProvider.getUICustomization` returns only columns, none, read from its source).
  Corrected 2026-12-22: this entry's Not yet said IntelliJ's git shows the commit's details.
- **Not yet:** IntelliJ's selections of a method or
  class (`VcsSelectionProvider`, which WebStorm's JavaScript doesn't give, a claim).

## Git → Current File → Compare with Revision (2026-11-12)

The Current File submenu's item between Show Diff and Compare with Branch or Tag, from that
decision's Not yet.

- **Compare with Revision…,** IntelliJ's `Compare.Selected` (`CompareWithSelectedRevisionAction`,
  read in its source): the editor's file as it is against one of its commits, in the diff Cerebro
  shows a local change in. On when Show Diff is (`AbstractShowDiffAction.updateDiffAction`).
- **Its popup,** "File Revisions" (`showListPopup`, `VcsBundle`): the file's commits, newest first,
  each its hash, date (as the Log's) and author, searchable by them; the highlighted one's commit
  message below, under "Commit message".
- **Its sides' titles,** as IntelliJ's `DiffActionExecutor`: the commit's hash (shortened, as
  Cerebro's other diffs) and "Local". IntelliJ's says "Local (hash)" when the file has no local
  changes; Cerebro's doesn't.
- **Claims and differences:** the commits are the Log's Paths filter's, the first thousand,
  through the file's renames (added 2026-11-29; decision "Git → Current File → Show History").
  A commit's side under an old name is found by git's rename detection (the host's `git.diff`
  lists the changes since the commit with `-M`, read from its code), where IntelliJ's knows the
  name from the history: a file changed past git's similarity threshold shows as added.
- **Not yet:** the popup's tree for VCSs with branches in their history (not git's).

## Git → Current File → Compare with Branch or Tag (2026-11-12)

The Current File submenu's next item after Show Diff, from that decision's Not yet ("the other
items of the submenu").

- **Compare with Branch or Tag…,** IntelliJ's `Git.CompareWithBranch` (`GitCompareWithRefAction`,
  read in its source): the editor's file as it is against a branch or a tag, in the diff Cerebro
  shows a local change in, its right side the file's document. After Show Diff in the submenu,
  after Compare with Revision… (changed 2026-11-12: it's there now).
- **Its popup,** "Select Branch to Compare" (`GitCompareWithBranchPopup`, `DvcsBundle`): the local
  branches but the current one, the remote ones (not `origin/HEAD`), and the tags, in IntelliJ's
  natural order, searchable ("Search for branches and tags", `GitBundle`). The choice is named in
  full (`refs/tags/v1`), as IntelliJ's `getFullName`.
- **Its sides' titles,** as IntelliJ's (`VcsDiffUtil.getRevisionTitle`, `diff.title.local`): the
  branch's or tag's name, and the current branch's with "(Local)". A diff window's title adds the
  branch's or tag's name (Claude's choice, open to change).
- **A file that isn't in the branch,** and not changed since (untracked), says so in IntelliJ's
  words: "File src/a.ts doesn't exist in branch 'other'" (or tag), under the diff's "Can't show the
  changes to …"; IntelliJ's shows the message alone.
- **Claims and differences:** IntelliJ's is off when there's nothing to compare with
  (`nothingToCompare`: no other branch); Cerebro's is on for any file of a repository, the popup
  then empty. IntelliJ's local title with HEAD detached is the short hash; Cerebro's says "Local".
- **Recent and favorites** (added 2026-11-13), as IntelliJ's (`GitCompareWithBranchesTreeModel`,
  read from its source): the branches popup's Recent group (decision "Branches"), but the current
  branch, before Local, which lists the others; in each group favorites first, then by name, a
  favorite with its star, which can't be clicked here (IntelliJ's `favoriteToggleOnClickSupported`
  is false for this popup).
- **A folder** (added 2026-11-16), selected in the Project view (its menu's Git submenu, or the
  main menu's Git → Current File while the view has the keyboard), as IntelliJ's (`DvcsCompareWithAction`,
  `GitCompareWithRefAction.getDiffChanges`, read from their source): after the same popup, its
  files that differ from the branch or tag, in the Changes tool window that a commit's Compare with
  Local shows in (IntelliJ's `CompareWithLocalDialog`, with its Refresh and Get). Its title is
  IntelliJ's ("Difference Between feature and main (Local) Versions in src", `VcsBundle`'s
  `history.dialog.title.difference.between.versions.in`); the worktree's own folder compares all
  its files. Get makes a file as the branch has it, after IntelliJ's "Get Revision" question
  (`GetVersionAction`): the host's `git.getVersion` takes a branch or a tag in full now, as well as
  a commit's hash. Claude's choices, open to change:
  - The documents are saved first, so git sees the edits, as for Show Diff with Working Tree. Not
    found in IntelliJ's code for this action.
  - A folder that isn't in the branch, and has no differences, shows "No differences"; IntelliJ's
    says "Directory src doesn't exist in branch 'feature'".
- **Not yet:** the popup's settings.

## Git → Current File → Show Diff (2026-11-12)

The Current File submenu's next item after Annotate, toward IntelliJ's `Git.FileActions` (Commit
File…, Add | Annotate, Compare with the Same Repository Version, Compare with Revision…, Compare
with Branch…, Show History, Show History for Selection).

- **Show Diff**, after Annotate: IntelliJ's `Compare.SameVersion`, which GitVcs names "Show Diff"
  (`getCompareWithTheSameVersionActionName`). The active editor's file against its last commit, in
  the diff Cerebro shows a local change in.
- **Off for a file git hasn't committed,** as IntelliJ's (`fileInVcsByFileStatus`: not unknown,
  added or ignored): untracked or added, as the Commit window's lists know it. **Claims:** before
  the Commit window has read the changes, and for an ignored file, it's on (those lists don't say).
- **At the editor's caret line** (added 2026-11-12), as IntelliJ's (read in its source:
  `CompareWithTheSameVersionAction` runs `DiffActionExecutor`, which puts the file's editor's caret
  line in the request as `SCROLL_TO_LINE`, on the local side): the diff's caret starts there in the
  file as it is, and on its line in the last commit's side, through the changes. In a tab, a window
  of its own, or the unified view alike. Unchanged lines folded over it are unfolded as far as
  shows it, as IntelliJ's caret unfolds the folds it moves into (`CaretImpl`, read in its source):
  seen in the app, the line was hidden in a fold before.
- **Its shortcut** (added 2026-11-12): IntelliJ's Ctrl+D (Cmd+D on macOS; `Compare.SameVersion`
  in `$default`, which no other keymap changes). In the editor, Duplicate Line or Selection takes
  it, as IntelliJ's editor action does, and the Commit window's own Show Diff there; so it's the
  Project view's, on its selected file.
- **The file, from the focus** (added 2026-11-12), for Git → Current File's items: the Project
  view's selected file while it has the focus (none for a folder); none while another tool window
  has it, so Ctrl+D in the Log doesn't show the editor's file; else the active editor's. IntelliJ
  takes the files of the view with the focus (`VcsContextUtil`, read in its source); **claim:** that
  a tool window without files gives none, from its data context, not measured.
- **Not for a folder, nor several files,** as IntelliJ's (`AbstractShowDiffAction.isEnabled`, read
  from its source: one file selected, not a directory). Corrected 2026-11-16: this said IntelliJ
  showed their changes, which its source doesn't.

## Documents saved before git actions (2026-11-12)

From the Cherry-Pick decision's Not yet ("documents saved first, as IntelliJ's does; none of
Cerebro's git actions does yet"): an edit not saved yet was left out of what git did, or was
overwritten by it.

- **Which actions:** those IntelliJ saves every modified document before
  (`FileDocumentManager.saveAllDocuments()`, read in its source, intellij-community master,
  2026-11-12):
  - checkout of a branch or a revision (`GitCheckoutOperation`), and of a new branch made from
    elsewhere, as from the Log's commit menu; a new branch made at HEAD isn't
    (`GitCheckoutNewBranchOperation` saves nothing), nor one not checked out;
  - Merge into Current (`GitMergeOperation`); Merge… and Pull (`GitMergeAction`, a
    `GitRepositoryAction`, which saves in `actionPerformed`);
  - Reset HEAD… and the Log's Reset Current Branch to Here… (`GitResetOperation`);
  - Git → New Tag… (`GitTag`, a `GitRepositoryAction`); not the Log's New Tag…
    (`GitCreateTagAction` saves nothing);
  - Stash Changes… and Unstash Changes… (`GitStash`, `GitUnstash`); not the stash list's Pop and
    Apply (`GitStashActions` saves nothing); Shelve Changes… (through its commit workflow,
    `AbstractCommitWorkflow`) and Unshelve (`UnshelveWithDialogAction`);
  - Update Project (`VcsUpdateTask`), Rollback (`RollbackDialogAction`), and New Worktree
    (`GitCreateWorkingTreeService`).
  - Not cherry-pick nor revert (`GitApplyChangesProcess`), rebase (`GitRebaseProcess`,
    `GitRebaseUtils`) nor push: IntelliJ's save nothing first. (The Cherry-Pick decision's Not
    yet had it that IntelliJ's cherry-pick saves first: its source says it doesn't.)
- **A file that can't be saved doesn't stop the action**, as IntelliJ's `saveAllDocuments` doesn't:
  it's reported as saving's other failures are (the "Couldn't Save" dialog), and stays modified
  (`saveBeforeGit` in `documents.ts`).
- **Commit isn't changed:** it saves the files put in, and stops if one can't be saved (decision
  "A file edited shows at once"). IntelliJ's saves every document and goes on. **Claude's, open to
  change:** what's committed is then never other than what was shown.
- **Not yet:** the actions Cerebro doesn't have.

## Diffs of images and other binary files (2026-11-11)

Ido: "trying to open an image diff currently is loading forever. we should have a diff for images,
similar to what intellij does, or github is also a good inspiration - ideally it'll support side by
side, swipe, onion, and even a pixel diff mode which shows which pixels have changed".

- **Why it loaded forever (measured):** between two commits (the Log's diffs), the host read both
  sides with `git show` as text, binary or not, and the diff compared them as text. Comparing an
  11 kB PNG with a 50 kB one took 19.7 s in `compare` alone; in the app, a diff window opened from
  the Log on a 1200x800 PNG still said "Loading…" after 52 s. From the Commit window, the file on
  disk was refused as binary, and the diff said so.
- **The host reads a diff's sides as bytes** (`gitBytes`, `bytesAt`). If either side is binary (a
  NUL in its first 8000 bytes, as git's `buffer_is_binary` decides, and as the editor already
  refused binary files), `git.diff` gives `{ binary: true, original, text }`, each side in base64,
  or null when the file isn't on that side. Otherwise it gives the texts as before. In the app, the
  same Log diff showed in 4 s.
- **Side by Side is IntelliJ's** (`TwosideBinaryDiffViewer`: each side in the file's own editor,
  here the image viewer, with its zoom, chessboard and image line), and is shown first. Each side
  has its name above it: the commits, shortened, or HEAD and "Your version" (that IntelliJ names a
  file as it is so is a claim, from memory). Under them is IntelliJ's status line, "Files contents
  are identical" or "Files contents are different" (`DiffBundle.properties`).
- **Swipe, Onion Skin and Difference are Ido's, from GitHub** (Swipe and Onion Skin by GitHub's
  names for them, a claim from memory). The two images are drawn one over the other from their top
  left, in the larger one's frame, on the chessboard, fitted to the area together as the image
  viewer fits one.
  - Swipe shows the later image right of a line that a slider moves.
  - Onion Skin fades the later image in over the earlier one, by a slider.
  - Difference marks every pixel whose RGBA differs (or that's in one frame alone) in
    `--cerebro-image-diff-changed`, over the later image in grey, faded three quarters of the way
    to `--cerebro-image-diff-unchanged`, and counts them ("3 of 6 pixels changed").
  - An image added or deleted is shown beside "No image", and only side by side.

  Claude's choices, open to change: the modes as buttons above the image, the Difference
  colours (not measured from anything: IntelliJ has no such mode), and the "Compare by" name.

- **Another binary file** shows IntelliJ's status line alone, without its contents.
- **The mode chosen is the next image diff's** (added 2026-11-16), while the app runs; not saved.
  An image added or deleted still shows side by side, and leaves the mode chosen as it was.
  Claude's choice, open to change: kept for the session rather than as a setting.
- **Not yet:** zooming the stacked modes by hand.

## Cherry-Pick (2026-11-11)

The Log's Cherry-Pick, next of its toolbar's "Not yet" (decision "The Git Log"). From IntelliJ's
source: `VcsCherryPickAction`, `GitCherryPickProcess`, `GitApplyChangesProcess`,
`GitCherryPickContinueProcess`, `GitApplyChangesConflictResolver`, `GitDefaultMergeDialogCustomizer`,
`GitAbortOperationAction`, their words from `GitBundle`.

- **Where:** the Log's toolbar, after Refresh (IntelliJ's `Vcs.Log.Toolbar`, between Refresh and
  the presentation settings), on the selected commit, off with none; and the commit menu, after
  Copy Revision Number and Create Patch…, as IntelliJ's. No key:
  IntelliJ's keymaps give it none (searched). Off while a pick runs in that worktree, as IntelliJ's
  is while one is started.
- **The pick:** `git cherry-pick <hash>` with no editor (`GIT_EDITOR=true`), so the commit keeps its
  message and author, as IntelliJ's (`preserveCommitMetadata`). With "(cherry picked from commit …)"
  (git's `-x`) when the commit is on a protected branch of a remote, as IntelliJ's default
  ("published", `isAddSuffixToCherryPicksOfPublishedCommits` true); the protected branches are
  Push's (main, master). Recorded in the Local History as Cherry-Pick.
- **How it went** (measured, git 2.43): picked, "Cherry-pick successful" and the commit (its first 8
  characters and subject, as IntelliJ's `commitDetails`). Its changes already here, the pick is
  empty (git stops, CHERRY_PICK_HEAD there, no file unmerged): skipped with `--skip`, as IntelliJ's
  default (`EmptyCherryPickResolutionStrategy.SKIP`), "Nothing to cherry-pick", "All changes from
  … have already been applied". Local changes or untracked files in the way: git starts nothing;
  "Cherry-pick failed" with IntelliJ's "Your local changes will be overwritten by cherry-pick…", or
  "Untracked Files Prevent Cherry-pick". Anything else: "Cherry-pick failed" and git's words.
- **At conflicts:** the Conflicts dialog, saying "Conflicts during cherry-picking commit … made by
  …" and the message; the merge window's sides "Local Changes" and "Changes from cherry-pick …",
  as IntelliJ's. Once none is left, the pick is committed (`--continue`): **Claude's, open to
  change**, as Merge… commits its merge: IntelliJ shows its commit dialog there, with the
  commit's message. Closed with some left: "Cherry-pick was performed with conflicts", with
  Resolve… (no commit after, as IntelliJ's) and Abort Cherry-pick.
- **A cherry-pick under way** is the host's third operation, beside a merge and a rebase (by
  CHERRY_PICK_HEAD). The Git menu shows Continue Cherry-Pick (once no file is in conflict, as
  IntelliJ hides it while Resolve Conflicts… shows) and Abort Cherry-Pick, last in it as IntelliJ's;
  Abort asks first ("Abort cherry-pick?"), as Abort Merge does. Update Project isn't stopped by
  one, only by its unmerged files, as IntelliJ's `isUpdateNotReady`.
- **Revert Commit** (added 2026-11-11), in the commit menu after Reset Current Branch to Here…, as
  IntelliJ's (`GitRevertAction`, `GitRevertProcess`): the same process as the pick, with
  `git revert` and IntelliJ's words for it ("Revert successful", "Nothing to revert", "All changes
  from … have already been reverted", "Revert was performed with conflicts", Abort Revert). Off for
  a merge commit, as IntelliJ's. The message is git's own (`Revert "…"`, "This reverts commit …"),
  with no editor. Measured (git 2.43): an empty revert says "nothing to commit" and leaves no
  REVERT_HEAD, which is how IntelliJ's `isEmptyCommit` tells it; one resolved to nothing at
  `--continue` leaves REVERT_HEAD, and is skipped with `--skip`. The Conflicts dialog says
  "Conflicts during revert of commit … made by …" and the subject, as IntelliJ's revert does;
  its merge window's sides are IntelliJ's defaults. A revert under way is the host's fourth
  operation (REVERT_HEAD); the Git menu then shows Abort Revert ("Abort revert?"), before
  Cherry-Pick's, as IntelliJ's, which has no Continue Revert: the Commit window finishes one.
- **Claims:** the icon (two cherries; not IntelliJ's drawing).
- **Not yet:** (corrected 2026-12-04: several commits at once are done, see "Several rows selected
  in a tree") "Stash
  Changes and Retry" and "Show Files" when local changes are in the way; Abort's notification
  without asking, as IntelliJ's; the Cherry-Pick setting for the suffix and for empty picks;
  Cherry-Pick in a file's history.

## Git → Rebase… (2026-11-11)

The last of the Git menu's actions the decision "Fetch and Pull" left. From IntelliJ's source
(`GitRebaseDialog`, `GitRebaseOption`, `GitRebaseParams`, their words in `GitBundle`, and
`Git.MainMenu`).

- **In the Git menu after Merge…, whatever's under way,** as IntelliJ's (`Git.Rebase` there); off
  only without a host.
- **The dialog, "Rebase":** `git rebase`, then the base (a branch or a hash: local branches, then
  remote ones, then tags, suggested as it's typed), the Merge dialog's field. Modify options (Add
  Rebase Options) at the buttons' left, the options chosen shown under the command, as Merge's.
  The options are IntelliJ's but --interactive: Select another branch to rebase, --onto,
  --rebase-merges, --keep-empty, --root, --update-refs, --autosquash and --no-autosquash (each of
  the last two excludes the other).
- **The fields move, as IntelliJ's:** --onto puts its new base first, the base moved there, and the
  old base under it; another branch's field follows the base, or goes under with it. --root turns
  the base off. Each field is built once and moved, the focus left where it was; the base has the
  focus at first (`getPreferredFocusedComponent`).
- **What's wrong is said under the fields, in IntelliJ's order** (`doValidateAll`) and words: the
  base (Select a new base, or Select an upstream with --onto), the new base, a rebase under way
  (Interactive rebase is already in progress for this Git root), the branch (Select a branch to
  switch to, Branch 'x' does not exist: a local one). A base git doesn't know is asked of git on
  Rebase only (`RevValidator`): There is no such branch or tag, until it's changed. Rebase is off
  while anything is wrong (Cerebro's, open to change: IntelliJ turns it off for the bases' errors
  only, and says the others when clicked).
- **Kept, as IntelliJ's settings:** the options (not --onto and the other branch, which are fields)
  and the base last chosen, per repository; the base only while git still knows it.
- **Then `git rebase --autostash`** with the options, `--onto <new base>`, the base (or `--root`)
  and the branch, as `GitRebaseParams` orders them; `--autostash` as Update Project's rebase. It's
  recorded in Local History. "Rebase successful" says "Rebased <branch> on <base>" (HEAD when
  detached); at conflicts, the Conflicts dialog, then on, as Continue Rebase. A failure is "Rebase
  failed", git's words under it.
- **--interactive** (added 2026-12-25) opens the Log's interactive rebase dialog: decision "Git →
  Reset HEAD…".
- **Not yet:** IntelliJ's checks before
  starting (Rebase is not possible during a merge or a cherry-pick: git's own words say so now);
  several repositories' Git Root field.

## Git → Manage Remotes… (2026-11-11)

The last of the Git menu's actions the decision "Fetch and Pull" left, with Rebase…. From
IntelliJ's source (`GitConfigureRemotesDialog`, `GitDefineRemoteDialog`, `ToolbarDecorator` and
`CommonActionsPanel`, their words in `GitBundle`, and `Git.MainMenu`).

- **In the Git menu, in a group of its own after Uncommitted Changes and Current File,** as
  IntelliJ's (Clone, after it there, isn't in Cerebro).
- **The dialog, "Git Remotes":** a table of Name and URL (a remote's first URL), origin first and
  the rest by name, one selected at a time; Add, Remove and Edit over it, Remove and Edit only with
  one selected; OK alone closes it, as IntelliJ's. The keys are `ToolbarDecorator`'s: Add
  Alt+Insert (⌘N on macOS), Remove Alt+Delete (⌘⌫), Edit Enter or a double-click; Up and Down
  select.
- **Add and Edit ask with Define Remote, Push's** (now shared, taking a starting name and URL, as
  IntelliJ's): Add starts at origin unless there's one, then empty, its name's field focused; Edit
  starts at the remote's own, other remotes' names taken. Edit with nothing changed does nothing,
  even with Fetch remote, as IntelliJ's. A changed one is renamed, then its URL set
  (`git remote rename`, `set-url`), then fetched if asked.
- **Remove asks** "Remove remote x 'url'?" (Remove Remote, Yes or No), then `git remote remove`,
  which drops its remote-tracking branches too (measured in the host's tests).
- **While a change runs, the dialog does nothing else** (changed 2026-11-11): IntelliJ runs each as
  a modal task (Adding Remote…, Changing Remote…, Removing Remote…), and until it's done, and the
  remotes read again, nothing in its dialog can be used. Cerebro's says the task's title under the
  table, its tools off and its keys doing nothing, rather than a window over it (open to change:
  Cerebro's dialogs can all be closed, and a progress window closed while git goes on would leave
  the list as it was). Measured in CI: Remove was pressed on the row of a remote just renamed,
  while the fetch after the rename was still running.
- **A failure** says so in a dialog, IntelliJ's words: "Cannot add remote x 'url' in <worktree>:"
  and git's (Add Remote, Change Remote, Remove Remote); the list is read again either way.
- **Name is as wide as its names, URL the rest,** as IntelliJ's `updateTableWidth`; a long URL is
  cut with an ellipsis (changed 2026-11-11: the table grew to a long URL, and its horizontal
  scrollbar lay over the only row, measured in CI on macOS and Windows). IntelliJ widens the dialog
  to the URLs first; Cerebro's keeps its width (open to change).
- **Add's and Remove's icons** are a plus and a minus drawn for Cerebro, Edit's the pencil (a
  claim: not IntelliJ's drawings).
- **Left out, open to change:** a repository's rows (Cerebro's worktree is one repository);
  the table's height following its rows (IntelliJ's shows up to 8).

## Git → Reset HEAD… (2026-11-11)

The next of the Git menu's actions left by the decision "Fetch and Pull". From IntelliJ's source
(`GitResetHead`, `GitResetDialog`, their words in `GitBundle`, and `Git.MainMenu`).

- **In the Git menu after New Tag…,** as IntelliJ's; no key, as IntelliJ's.
- **The dialog, "Reset Head":** Current Branch, Reset Type (Mixed, the default, Soft and Hard, in
  IntelliJ's order, with its tooltip) and To Commit with Validate (HEAD when empty); Reset. The
  Current Branch row and the commit's field with Validate are New Tag's, shared
  (`git-fields.tsx`).
- **While the commit is the text that failed Validate,** "The specified commit expression did not
  pass validation." and Reset off. Cerebro's, open to change: IntelliJ's `validateFields` sets
  both, then clears them on the next lines (no return after the error), so its Reset stays on and
  no error shows (read from its source, not seen running).
- **Made by** `git reset --<type> [<commit>] --`, IntelliJ's command, recorded in Local History as
  "Git reset" (IntelliJ's activity's name). "Resetting HEAD…" on the status bar while it runs;
  nothing said when it works, and git's words under "Resetting HEAD…" when it fails, as IntelliJ's.
- **Left out, open to change:** the Git Root field (a worktree is one repository here); IntelliJ's
  Validate also opens the commit's changes when it's valid.
- **The Log's Reset Current Branch to Here…** (added 2026-11-11), on a commit's menu, first in
  IntelliJ's Git group: its newer dialog (`GitResetAction`, `GitNewResetDialog`,
  `GitResetOperation`), "Git Reset": "{branch} -> {short hash} "{subject}" by {author}" (subject
  and author cut to 40 characters, the last three "...", as IntelliJ's `shortenTextWithEllipsis`
  (corrected 2026-11-12: it was 39 and an ellipsis character); HEAD with its short hash when
  detached, HEAD alone when that commit isn't loaded), IntelliJ's description, then Soft, Mixed,
  Hard and Keep, each with its comment; Reset. `git reset --<mode> <hash> --`, recorded as "Git
  reset"; "Git Reset" on the status bar while it runs; "Reset successful", or "Reset failed" with
  git's words. The mode chosen is kept for next time, per repository, in the page's storage
  (Cerebro's, open to change: IntelliJ keeps it in its project settings); Mixed to start with.
  - **Claims:** the short hash's 8 characters; the comments' layout.
  - **Smart Reset** (added 2026-12-24): where local changes are in Keep's way, git refuses and names
    the first file alone ("Entry 'a.txt' not uptodate", measured). Cerebro asks as for a checkout
    or a merge, with every file in the way: Smart Reset saves the changes as Settings' Save changes
    says and puts them back after, Hard Reset loses them, Don't Reset leaves all as it was.
    IntelliJ's has the same buttons (a claim, from memory). The other modes don't ask: Soft and Mixed
    leave files as they are, and Hard says it loses them.
- **The Log's Undo Commit…** (added 2026-11-11), in the commit menu after Revert Commit, as
  IntelliJ's Git group (`GitUncommitAction`, `GitSingleCommitEditingAction`,
  `GitCommitEditingActionBase`, `GitProtectedBranches.kt`, read from its source). It's for HEAD's
  commit alone, and not for a merge's (IntelliJ's `checkNotMergeCommit`). `git reset --soft` to the
  commit's first parent, recorded as "Git undo commit" (IntelliJ's activity's name), "Undoing Last
  Commit…" on the status bar while it runs, then "Undo commit successful", or "Undo commit failed"
  with why. The commit's message goes into the Commit window, to commit the changes again, as
  IntelliJ's. Not when a protected branch on a remote has the commit (`main` or `master`, as Push's
  and Cherry-Pick's, matched by its name there): "Cannot Undo Commit", "The commit is already pushed
  to protected branch 'origin/main'", and nothing done. The host checks HEAD is still the commit
  first, as a Log read earlier may be out of date. They go in the active changelist: there's no "Select
  Target Changelist" dialog, as IntelliJ's without them; the ellipsis stays, as IntelliJ's text.
  **Claude's, open to change:** off for the first commit, which has no parent to go back to (IntelliJ
  asks "Are you sure you want to edit the initial commit?", then takes the parent it hasn't: read
  from its source, not seen running).
- **The Log's Edit Commit Message…** (added 2026-11-13), in the commit menu after Undo Commit, as
  IntelliJ's (`GitRewordAction`, `GitCommitEditingActionBase`, `GitSingleCommitEditingAction`,
  `GitNewCommitMessageActionDialog`, `GitRewordService`, `GitInMemoryRewordOperation`,
  `GitObjectRepository`, `GitCommitMessageFormatter`, read from its source). Off for a merge but at
  HEAD (IntelliJ amends a merge there). Before the dialog the host checks, and "Could not Edit
  Commit Message" says why not, in IntelliJ's words: "The commit is not in the current branch",
  "The commit is already pushed to protected branch 'origin/main'" (Undo Commit's protected
  branches), "Cannot reword during merge" (or rebase, cherry-pick, revert; a rebase allows HEAD's
  commit). The first commit is asked about ("Editing Initial Commit", Continue). The dialog, "Edit
  Commit Message": "Edit message for commit {short hash} by {author}", the message to edit, the
  caret at its start, OK off while it's blank. "Rewording…" on the status bar while it runs, then
  "Commit message changed" and the commit made with the message selected in the Log (IntelliJ's
  `commitToFocus`), or "Failed to reword" with why.
  - **Made as IntelliJ's in-memory reword,** which it tries first: the commit made again with the
    message (`git commit-tree`, its tree, parents and author kept, the committer now), each later
    commit made again on it as it was, then HEAD moved to the last (`git update-ref`, given the
    HEAD checked before the dialog: if HEAD has moved since, "HEAD moved during the commit editing
    operation" and nothing changed). The working tree and the index aren't touched, so nothing is
    recorded in Local History. The message is cleaned up as `git commit` would by `commit.cleanup`
    (`git stripspace`), as IntelliJ's formatter does, since `commit-tree` doesn't.
  - **Cerebro's, open to change:** where a merge lies between the commit and HEAD, IntelliJ falls
    back on an interactive rebase; Cerebro says "Commit {hash} has 2 parents" (IntelliJ's in-memory
    words) and changes nothing. The reflog says "reword {hash} by Cerebro" (IntelliJ's "… by
    {product} Git plugin").
  - **Signed** (added 2026-11-13): where `commit.gpgSign` is set, the commits made again are
    signed (`commit-tree --gpg-sign`), as IntelliJ's `GitObjectRepository.commitTree`, since
    `commit-tree` doesn't read the setting (measured, git 2.43). Drop Commit's are too.
  - **After it** (added 2026-11-13), as IntelliJ's in-memory operations (`copyNotesForRewrite`,
    `runPostRewriteHook`): the notes copied to the commits made again (`git notes copy
--for-rewrite=rebase`, which git does only where `notes.rewriteRef` is set), and the
    `post-rewrite` hook run with "rebase", each commit made again from which on its input (`git hook
run --to-stdin`; none there is fine). Drop Commit's too, a later commit left with no changes
    told as the one before it, as IntelliJ's rebase does. A failure of either is logged, the edit
    done, as IntelliJ's.
  - **Not yet:** the old message replaced by the new one in IntelliJ's last commit message,
    its Commit Message History and its change lists' comments (`VcsConfiguration.replaceMessage`,
    `GitRewordService`, read from its source); Cerebro has the history since 2026-12-23. (Corrected
    2026-11-13: this said the Commit window's message; the source replaces these three.)
- **The Log's Fixup… and Squash Into…** (added 2026-11-17), in the commit menu after Edit Commit
  Message…, as IntelliJ's (`GitCommitFixupBySubjectAction`, `GitCommitSquashBySubjectAction`,
  `GitAutoSquashCommitAction`, `GitSingleCommitEditingAction`, read from its source): the Commit
  window shown with every change going in and "fixup! {subject}" or "squash! {subject}" as the
  message, which git's `rebase --autosquash` takes. Off for a merge, and where the Commit window
  has read no changes to commit (IntelliJ's "Nothing to commit"); with none once they're read
  again, IntelliJ's "Nothing to Commit": "No changes detected". First Edit Commit Message…'s
  checks, under "Cannot Create Fixup Commit" or "Cannot Create Squash Commit", but not the one for
  something under way, which IntelliJ's doesn't make (its `prohibitRebaseDuringRebasePolicy` is
  left as `Allow`); the first commit asked about.
  - **Claude's choice, open to change:** the Commit window, as Commit File… shows it, where
    IntelliJ opens its modal commit dialog (`CommitChangeListDialog`).
  - **"Commit and Rebase…"** (added 2026-12-25), IntelliJ's button in that dialog, beside Commit
    and Push… while the message is still the one Fixup… or Squash Into… began: it commits, then
    opens the interactive rebase's dialog (Interactively Rebase from Here…, below) from the commit
    it's for, the commits marked for fixup or squash put in place.
- **The Log's Drop Commit** (added 2026-11-13), in the commit menu after Squash Into…, as IntelliJ's
  (`GitDropLogAction`, `InMemoryRebaseOperations`, `GitInMemoryInteractiveRebaseProcess`,
  `GitObjectRepositoryExtensions`, read from its source). Off for a merge. Edit Commit Message…'s
  checks first, under "Could not Drop Commits" (a rebase allows none); the first commit asked about.
  Then IntelliJ's question, "Drop Commit": "Do you want to drop 1 commit from the **main** branch?"
  (or "The repository is in the detached HEAD state. Do you want to drop 1 commit?"), with "Don't
  ask again", kept whichever button is pressed, as IntelliJ's. Documents saved first; "Dropping
  commit…" on the status bar; "Dropped 1 commit" with its subject in quotes (cut to 40), or "Could
  not Drop Commits" with git's words. Recorded in Local History as "Drop Commit" (Cerebro's name).
  - **Made as IntelliJ's in-memory drop:** each later commit's changes applied on what's before it
    now, three-way (`git merge-tree --write-tree --merge-base=<its parent>`, as IntelliJ's
    `rebaseCommit` merges trees), made again with its message and author; one left with no changes
    of its own dropped too (`--empty=drop`), and an empty commit made where none is left. Then the
    branch reset to the last with `git reset --keep`, if HEAD hasn't moved since the check.
  - **Cerebro's, open to change:** a conflict changes nothing, git's words under "Could not Drop
    Commits" (IntelliJ says "In-memory rebase failed", "Falling back to regular rebase", and
    rebases, stopping at the conflict); `reset --keep` refuses where local changes would be lost,
    in git's words (IntelliJ stashes them around the reset); "Don't ask again" is kept in the
    page's storage (IntelliJ's in its application settings). After it, no commit is selected
    (the backlog's "The Log's details keep showing a commit that's gone").
  - Several commits at once: see "Several rows selected in a tree" (Drop Commits, 2026-12-04).
- **The Log's Interactively Rebase from Here…** (added 2026-11-17), in the commit menu after Drop
  Commit, as IntelliJ's (`GitInteractiveRebaseAction`, `GitInteractiveRebaseDialog`,
  `GitRebaseTodoModel`, `ChangeEntryStateActions`, `GitRebaseCommitsTableView`,
  `CommitMessageCellEditor`, `GitSquashedCommitsMessage`, GitBundle's words, read from its source).
  For any commit of the branch, a merge too (IntelliJ's checks for none). Edit Commit Message…'s
  checks first, under "Cannot Start Rebase" (a rebase allows none, IntelliJ's operation "rebase").
  - **The dialog, "Rebasing Commits"** (1000 wide): the commits from the one chosen to HEAD, oldest
    first, each picked, the first selected and the list focused. A toolbar over them: Move Up and
    Move Down (Alt+Up and Down), Pick (Alt+P), Stop to Edit (Alt+E), then Reword (Alt+R), Squash
    (Alt+S) with Fixup (Alt+F) on its arrow, as IntelliJ's option button, and Drop (Alt+D, and
    Delete); Reset at its right once the list has changed. The rows' rules are IntelliJ's model's,
    on a flat list (`rebase-todo.ts`): a kept row with the `fixup` rows after it is a "unite group",
    as IntelliJ gives git; a child given its own action leaves its group, a root moves or drops
    with it, a row moved in above a child joins its group. A drop is struck through, a reword blue
    (JBColor.BLUE), a child indented; the graph's column draws IntelliJ's nodes (a circle, a double
    one for a group's root, a pause for an edit, none for a drop or a child) in
    VersionControl.GitCommits.graphColor.
  - **Reword in its row,** as IntelliJ's: five lines, "Press Ctrl+Enter to apply changes" (⌘↩ on
    macOS) under them; the commit's own message picks it again; Escape with text typed asks
    "Cancel Reword": "Entered commit message will be lost" (Cancel Reword or Keep Editing). Start
    Rebasing is off meanwhile. Squash unites the rows (one row with the nearest kept row above it)
    and edits the root's message: the messages put together as IntelliJ's `prettySquash` (each
    once, an autosquash subject taken off where its commit is among them); onto a group already,
    its message and the new rows'. Fixup unites them only.
  - **Cancel with the list changed** asks "Cancel Rebase": "Discard changes and cancel rebase?"
    (Discard or Continue Rebasing).
  - **Then git** (the host's `git.interactiveRebase`): documents saved, "Rebasing…" on the status
    bar, `git -c rebase.updateRefs=false rebase --interactive --autostash --no-autosquash` from the
    commit's parent (`--root` for the first), with Cerebro as git's sequence editor and message
    editor (`rebase-editor` mode of the app, run as Node): it writes the list, refusing it in
    IntelliJ's words if git's list isn't the commits the dialog showed, and gives each reword's
    message where git asks for it. "Rebase successful" ("Rebased {branch}"); at conflicts, the
    Conflicts dialog, then on, as Continue Rebase; stopped at an edit, "Rebase stopped for editing"
    with Continue and Abort; a failure "Rebase failed", git's words under it. The commits are
    listed as git's rebase takes them (`git log --reverse --no-merges --topo-order`).
  - **Cerebro's, open to change:** Move Up and Move Down drawn as the diff's arrows; `update-ref`
    rows turned off (IntelliJ shows them).
  - **Added 2026-12-25** (Claude's from what's known of IntelliJ's, open to change; the words are
    WebStorm's): the files and details of the commits selected at the dialog's right, as the Log
    shows them; the rows' context menu, with the toolbar's actions and View Git Commands (the list
    as git's given it); typing in the list finds a commit, the arrows then going between those
    found; and the Rebase dialog's --interactive, which opens this list for the commits git's rebase
    takes (without those the base has by another hash). There, commits marked for fixup, squash or
    amend are put in place with --autosquash, or where git's `rebase.autoSquash` is set, as git puts
    them. With no commits to rebase, IntelliJ's question, whether to put the branch at its base.
    Not with --rebase-merges or --update-refs, whose rows the list hasn't.
- **Undo in their notifications** (added 2026-11-13), as IntelliJ's (`GitCommitEditingNotifications`,
  `GitCommitEditingOperationResult.Complete`, GitBundle's words, read from its source): "Commit
  message changed" and "Dropped 1 commit" have Undo, which puts HEAD back where it was before the
  edit (`git reset --keep`, local changes kept, or git's words where they'd be lost, under "Undo
  commit message edit failed" or "Undo drop failed"), with "Undoing reword…" or "Undoing drop…" on
  the status bar. It's refused, under "Cannot undo commit message edit" or "Cannot undo drop", once
  HEAD has moved since ("Repository has already been changed"), or where the first commit the edit
  made is on a protected branch of a remote ("Commits from current branch have already been pushed
  to protected branch {branch}"). Done or refused, the notification expires, as IntelliJ's
  `expire()`: its balloon closes and it leaves the Notifications tool window. As IntelliJ's, no
  commit is selected after (it gives the Log no commit to focus).
  - **Edit again** (added 2026-11-13), in "Commit message changed" where HEAD's commit was
    reworded, as IntelliJ's (`GitRewordService.launchRewordForHeads`): the notification goes, and
    HEAD's commit as it is then is reworded, from its checks and the dialog on.
  - **Not yet:** the notification expiring as soon as the repository changes so that Undo can't be
    done (IntelliJ listens for `GIT_REPO_CHANGE`); here Undo says so when pressed.

## Git → New Tag… (2026-11-11)

The next of the Git menu's actions left by the decision "Fetch and Pull". From IntelliJ's source
(`GitTag`, `GitTagDialog`, `GitReferenceValidator`, their words in `GitBundle`, and `Git.MainMenu`).

- **In the Git menu after New Branch…,** as IntelliJ's; also in Find Action. No key, as IntelliJ's
  keymaps give it none (its action has no shortcut, and no keymap file names it: searched).
- **The dialog, "Tag":** Current Branch (`<no active branch>` when HEAD is detached), Tag Name,
  Force, Commit with Validate, and Message, in IntelliJ's rows and with its tooltips; Create Tag.
  The worktree's tags are read before it opens, as IntelliJ's reads them first ("Getting Existing
  Tags…" says why when that fails, and no dialog opens).
  - **Force** is enabled only while the name is a tag's that exists, and goes off when it isn't;
    without it, "The tag with the same name exists." and Create Tag disabled.
  - **Validate** asks git whether the commit names something (`git rev-parse --verify`); while the
    text is the one that failed, "The commit or object name is invalid." Empty, it's HEAD.
  - **Message:** when it has more than spaces, the tag is annotated, with the message as typed.
- **Made by** `git tag [-a] [-f] [-F -] -- <name> [<commit>]`: IntelliJ's command, the message on
  standard input where IntelliJ writes it to a file (the same message, without the file; `--`
  added so a name that starts with "-" is taken as a name and refused by git, measured in the
  host's tests). "Created tag x successfully.", or "Could not create tag" with git's words.
- **Left out, open to change:** the Git Root field (a worktree is one repository here); IntelliJ's
  Validate also opens the commit's changes when it's valid, which Cerebro doesn't yet.
  (The Current Branch row and the commit's field are shared with Reset HEAD… since 2026-11-11.)
- **New Tag… from the Log's commit menu** (added 2026-11-11), as IntelliJ's `GitCreateTagAction`:
  its input dialog, "Create New Tag On {the full hash}" and "Enter the name of new tag", OK only
  while the name has no spaces (nothing said, as IntelliJ's validator says nothing); then `git tag
-- <name> <hash>`, through the same request as the dialog's. Nothing said when it's made (IntelliJ
  says nothing either); "Could not create tag {name}" with git's words when it isn't. The Log is
  read again after either.

## Windows keep their size and place (2026-11-11)

From the backlog's Polish list (and the diff viewer's Not yet): windows open as they were left, as
IntelliJ's.

- **A project's window opens as it was left,** its place, its size, maximized or full screen, as
  IntelliJ's frames (`ProjectFrameBounds`, which keeps a `FrameInfo` of bounds, extended state and
  full screen per project; IntelliJ's source). A window of several projects is kept as its first.
  The Welcome window isn't kept: it has one size.
- **A diff window opens as its project's was left,** as IntelliJ's (`DiffWindowBase` gives its
  window the dimension service key "DiffContextDialog", kept per project by `WindowStateService`;
  IntelliJ's source). The first time, 1100 by 750.
- **For the screens there are:** what's kept is kept for the layout of screens it was left on (each
  screen's bounds are part of its key, as `WindowStateServiceImpl.getAbsoluteKey`'s), and isn't used
  if none of it would be on a screen's work area (as IntelliJ's `isVisible`). A window left on a
  second screen opens on it again when that screen is there, and as it was on one screen when not.
- **Kept as it closes,** in `windows.json` in the app's data folder. Its normal bounds are kept
  (Electron's `getNormalBounds`), so a maximized window comes back maximized and goes back to its
  size when restored. Maximized or full screen is put back as it shows, which shows it.
- **Measured** under WSLg: a project window moved to 120,80 at 1000 by 700 opened there after a
  restart, and maximized after it was left maximized.
- **Rejected:** keeping only the diff window's size, a special case of what every window should do.

## The diff viewer, as IntelliJ's (2026-11-11)

Ido: "I'd expected the same git diff functionality and behaviour as intellij. new window instead of
as a tab, allow collapsing of irrelevant rows, sync scroll toggle - the entire menu that intellij
offers on webstorm". This is the first part: the viewer itself. Measured from IntelliJ's source
(`SimpleDiffViewer`, `TwosideTextDiffViewer`, `SyncScrollSupport`, `FoldingModelSupport`,
`TextDiffSettingsHolder`, `DiffDrawUtil`, `TextDiffTypeFactory`, `DiffBundle`, the keymaps).

- **Two editors and a divider,** as IntelliJ's side-by-side viewer, not CodeMirror's merge view:
  each side scrolls by itself, so scrolling can be synchronized or not. CodeMirror's merge view is
  one scroll area, with no way to scroll the sides apart. Between them, a divider joins each change
  on the left to its place on the right with curves in its colour, and each folded band to the
  other side's, as IntelliJ's.
- **IntelliJ's colours by kind** (`TextDiffType`): inserted, deleted and modified, the merge
  window's colours (the tokens are shared now, `--cerebro-diff-*`, as IntelliJ uses the same ones).
  A modified change's lines take its colour mixed 40% into the text's background, and its changed
  text the full colour, as IntelliJ's "ignored" colour (`MIDDLE_COLOR_FACTOR` 0.6); an inserted or
  deleted one is in the full colour. Each change's line numbers too, as IntelliJ paints the whole
  gutter; the numbers there in the caret line's colour (changed 2026-12-23, Claude's choice, open to
  change): the other lines' had a contrast of 1.04 to 1 on a modified line in the dark theme, 1.44 in
  the light one, where this has 3.09 and 2.93 (computed from the tokens). Where a change has no lines on a side, a line in its colour where they would be.
- **Synchronize Scrolling,** on to start with, as IntelliJ's: scrolling one side scrolls the other
  so the line a third of the way down is carried across the changes (`transferLine`) to the same
  height, in the same phase within its line (`SyncScrollSupport.syncVerticalScroll`); horizontally,
  to the same place. Turned back on, the other side catches up at once. In the Settings gear's menu
  (its `SetEditorSettingsActionGroup`).
- **Align Changes Highlighting,** off to start with, as IntelliJ's
  (`ENABLE_ALIGNING_CHANGES_MODE`), first in the gear, before Synchronize Scrolling, in the
  side-by-side viewer alone (`addTwoSideSettingsActions`). On, each change is as high on both
  sides, as IntelliJ's `AlignedDiffModel`: room below it on the side whose change is shorter, and
  above it where the lines above made one side taller (wrapped lines, or a blank line not a
  difference), measured from where the lines would be without the room. The room takes the
  change's colour at 200 of 255 where its lines are missing on a side, none for a modified change's
  (`getAlignedChangeColor`). With the sides lined up, Synchronize Scrolling scrolls them to the
  same height (Claude's choice, open to change). Kept between sessions, as the toggles are.
- **Collapse Unchanged Fragments,** a toggle on the toolbar: unchanged lines more than 4 from a
  change (`CONTEXT_RANGE` 4) fold into a band in IntelliJ's `DIFF_SEPARATORS_BACKGROUND`; at least 2
  lines, or none; the text's ends fold to its edges. A click on a band shows 4 more lines each side,
  then 8 more, then all, as IntelliJ's nested folds (`getRangeShift`). Toggled, every fold is set
  again. On to start with: IntelliJ's default for diffs from the Commit window, the Log and a file's
  history, where Cerebro's are; elsewhere it starts expanded (Claude's choice that one default fits
  every diff here, open to change). Both toggles are kept between sessions, for every diff.
  - Nothing folds where the texts are the same (2026-12-23; a file only renamed, say): every line did,
    so neither text showed, and the editor's measuring failed with no line drawn.
  - The lines of context are IntelliJ's setting, Settings → Tools → Diff & Merge → Context lines
    (2026-11-11): 1, 2, 4 (its default) or 8, a band's clicks showing as many again, then twice
    that; or Disable, which folds nothing, the toggle disabled. A list where IntelliJ has a slider
    (Claude's choice, open to change: the settings pages have no slider).
- **A fold names what it's in** (added 2026-12-23), as IntelliJ's fold descriptions, its breadcrumbs
  of the place: the classes and functions the first line after the fold goes on in (`Shape › area`),
  in the band, muted. They're the language server's symbols, as breadcrumbs' and sticky lines',
  asked for only while one of the three shows. Only the side that's the file as it is has them:
  the server keeps one text a file, so asking about an old version would replace the open one's.
  The line chosen, the separator and the colour are from memory of IntelliJ's, not measured:
  Claude's, open to change.
- **Previous and Next Difference** (Shift+F7 and F7; Visual Studio's F8 too, Eclipse's Ctrl+F7,
  macOS System's Cmd+[ and Cmd+], as IntelliJ's keymaps give them), on the toolbar too: the caret
  to the change before or after it on the side last focused, in the middle of the view; disabled
  with none to go to. A diff opens with the caret at its first change, scrolled to it, as IntelliJ's.
  macOS System's Cmd+[ is Back elsewhere: a diff's keys come first, and run only in a diff.
- **Ignore Differences and Highlighting Differences,** in the gear under their headings, each a
  choice of one, as IntelliJ's (`IgnorePolicy`, `HighlightPolicy`; its labels, `DiffBundle`):
  - Ignore: None (the default), Trim whitespaces (lines equal but for white space at their ends),
    Ignore whitespaces (anywhere), Ignore whitespaces and empty lines (blank lines alone aren't a
    change either). In a changed line, a change of white space alone isn't marked, or with
    trimming, only one at a line's end.
  - Highlighting: Lines, Words (the default), Split changes (a block split where its changed text
    is a line or more apart, as `LineFragmentSplitter`), Characters, None (no changes shown).
  - Compared as IntelliJ's `ComparisonManagerImpl`: by lines first, equal under the ignore policy,
    then each changed block's text. CodeMirror's `diff` does the comparing, lines and words each
    encoded as one character, so it finds the fewest changes of whole lines, then whole words.
  - **Large rewrites don't freeze the window** (added 2026-12-25; Ido: a limit alone "would leave
    something broken"). Finding the fewest changes took 5 to 23 s for a diff, and over 50 s for an
    open file read again, where a large file had little in common with what it was (measured on three
    in ag-charts' history: a lock file in a new format, data files written anew on one line). `diff`
    now gives up 5,000 changes deep, and what it leaves as one change is cut at the lines, or words,
    there's one of on both sides in the same order, and compared piece by piece, as git's patience
    diff (`sequences.ts`, for the diff, the merge and a file read again). The same files take under
    0.5 s, and 1.5 s at most to read again; 11,200 ordinary changed files came out as before. With
    nothing to cut at, a block stays one change: coarser, never wrong. Rejected: a worker, which
    would have kept the wait; 99 in 100 diffs take under 8 ms (measured), so it isn't needed.
  - **Any number of different lines** (2026-12-25): past 55,000 in a merge, and 63,000 in a diff,
    different lines could count as the same, so a change could be missed.
    Words are IntelliJ's `ByWord` tokens: runs of letters, digits and `_`; runs of white space;
    each other character. That they give IntelliJ's results on every text is a claim: its own
    algorithm (`ByWord`'s inner-fragment matching) isn't reproduced.
  - Kept between sessions with the toggles; a diff open is compared again as they change.
- **The errors and warnings of the file as it is** (added 2026-12-24), as its editor shows them: in
  the text, on that side's error stripe, and counted in its corner, with the arrows to the previous
  and next. An agent's change that doesn't compile shows so in its diff, without opening the file. A
  commit's side has none, for the reason its folds have no names (below). Asked again as the text
  is edited, and as other files change (in the diff's window, with the focus back).
  - F2 and Shift+F2 go to the next and previous, as in an editor. Going to one in a fold opens the
    fold, as the caret moved into one does by any other way (IntelliJ's `CaretImpl` unfolds), but
    for the pointer and selecting all.
  - Claude's, open to change. The counts don't open the Problems window; in the unified viewer, one
    over several lines is marked over the removed lines among them too.
- **The file as it is reads as in its editor** (added 2026-12-24), on its lines in either viewer:
  the usages of the symbol at the caret, documentation with the pointer resting on a word and on
  Quick Documentation's keys, Go to Declaration by its keys and its click, a link shown under the
  pointer, and Go to Implementation, Go to Type Declaration, Find Usages and Show Usages by their
  keys. In a diff window they go there in the project's window, which comes to the front,
  as Jump to Source does; in documentation there, a symbol's link isn't followed. Another revision's
  lines have none of it, for the reason their folds have no names. That IntelliJ's diffs have these is a claim.
- **Undo and Redo in a diff** (added 2026-12-24): what's typed there, or moved from the other side, is
  taken back by the Edit menu's and their keys, as in the file's editor; before, nothing was. Side by
  side it's the editor's own history. The unified viewer keeps one of the right side's text alone:
  its editor's lost its place as the lines were compared again (a test showed it stuck). A diff shown
  again as its file changed elsewhere starts a new one.
- **Show Context Actions in a diff** (Alt+Enter, added 2026-12-24): on the lines of the file as it is,
  where it can be edited: the language server's fixes, ESLint's and a typo's, as in the file's editor,
  each an edit undo takes back. From a diff window, a rename and a word saved to the dictionary are
  done by its opener. The bulb is there too, as in the editor, in a narrow gutter of its own after
  the line numbers, kept free with no bulb so the text doesn't move (Claude's choice, open to change).
- **Find in a diff** (Ctrl+F, added 2026-12-24): the editor's find bar, over the side with the
  keyboard, F3 and Shift+F3 going on; a match in a fold opens it. Replace on the side that's edited,
  side by side alone: in the unified viewer Replace All would touch the removed lines. That
  IntelliJ's finds in one side at a time is a claim.
- **The unified viewer,** IntelliJ's other (`UnifiedDiffViewer`), chosen on the toolbar as its
  chooser's two buttons, "Side-by-side viewer" and "Unified viewer", and kept with the settings:
  - one editor, built as IntelliJ's `UnifiedFragmentBuilder`: unchanged lines are the right's,
    and each change's left lines come above its right ones;
  - removed lines in the deleted colour and added ones in the inserted colour, whatever the
    change's kind; their changed text in the full colour (`createUnifiedChunkHighlighters`);
  - two columns of line numbers, the left's and the right's, with none where a line isn't on
    that side;
  - Collapse Unchanged Fragments, the policies, and Previous and Next Difference work as on the
    side-by-side viewer. No Synchronize Scrolling, with one editor;
  - Jump to Source from a removed line goes to where its change is in the file.
  - A file as it is is edited on the right's lines, as IntelliJ's (its unified viewer edits its
    master side): not its removed lines, nor the line breaks around them (an edit touching one is
    refused). Compared again after each edit, the editor takes only what changed, and the caret
    stays on its line of the right.
  - The chooser's icons are drawn for Cerebro (a claim: not IntelliJ's drawings), as is the
    border around the two (IntelliJ's is a segmented button).
- **Appearance,** last in the gear under its heading, as IntelliJ's (`SetEditorSettingsActionGroup`,
  its actions' names): Show Whitespaces, Show Line Numbers, Show Indent Guides, Soft-Wrap, kept
  with the other settings. Line numbers alone on to start with, IntelliJ's defaults
  (`TextDiffSettingsHolder`). Whitespace and indent guides in its colours (`WHITESPACES` and
  `INDENT_GUIDE`, IslandSchemeDark.xml; the light scheme's and Default's). The guides are drawn
  every tab size apart, from the line's start, on through blank lines, over a change's colour and
  on a wrapped line's first row alone: IntelliJ's follow the language's indent and its blocks, so
  that they match is a claim. Show Breadcrumbs is there too (added 2026-12-23), off as IntelliJ's
  are unless turned on elsewhere; its highlighting level isn't.
- **The toolbar** is IntelliJ's left to right: the arrows and Collapse Unchanged Fragments, then
  at the end the viewer's chooser and the gear. In the diff window and Local History; the file
  cache conflict's diff has none, as it's a merge.
- **A diff opens in a window of its own** in the app, as IntelliJ's (Ido: "new window instead of
  as a tab"): from the Commit window (Ctrl+D), Agent Changes, the Shelf, the Log and Show Diff on
  an annotation. The window has the main toolbar's look with the file's name as its title (and
  the two commits, for a diff between them), the diff's toolbar and the keymap chosen in Settings.
  - It reads through its opener's hosts: the app routes its requests to the project window's
    (`Hosts.share`), so it asks as that window would. It closes with that window.
  - Jump to Source (F4) goes back to the project window, which comes to the front, the file open
    where the caret was, if it still exists.
  - The same diff opened again brings its window to the front; another file's opens another
    window (Claude's choice, open to change; that IntelliJ opens a new one each time is a claim).
  - With the focus back, it reads the diff again, and shows it again only if it changed, so the
    caret stays where it was. A tab was read again as it showed. Since 2026-12-22 a tab does
    both while it shows, for a diff with the file as it is: its left side is read again as a commit
    is made, whoever makes it (the repository's refs, read every 2 s), and an image written over is
    seen with the focus back. Before, it kept showing what it was first read as (a test shows it).
  - Escape closes it (added 2026-11-12, Ido: "a sub window such as the diff window, pressing esc
    on the keyboard should close it"), as IntelliJ's diff window, a dialog, closes; not when
    something in it takes the key first (a popup, a shortcut, the editor). Dialogs already closed on
    Escape, from their editors too (measured: the merge window, its Result focused).
  - 1100 by 750 the first time (a claim: not measured from IntelliJ); after, as its project's was
    left (decision "Windows keep their size and place").
  - Local History's diff stays in its own dialog, as IntelliJ's; a browser, with no windows to
    open, still shows diffs as tabs.
- **Show Diff in Editor Tab and Show Diff in Separate Window,** in the gear after Synchronize
  Scrolling, each where the diff isn't, as IntelliJ's (`MoveDiffEditorAction`, in the
  `Diff.DiffModes` group that `SetEditorSettingsActionGroup` puts after the viewer's settings;
  IntelliJ's source). Chosen, diffs open there from then on, and it's kept: the diff a window
  shows (the file shown, not its list: a tab shows one file) opens as a tab of its project's
  window, in front, and the window closes; a tab's closes and opens in a window. Every diff open
  moves with it, as IntelliJ's (`reopenDiffEditorsForFiles`, 2026-11-11): the project window's
  other diff windows, and all its diff tabs, the one it's chosen in last, so it ends in front. Not in Local
  History's diff, which stays in its dialog, nor in a browser, with no windows. Kept as the diff's
  other toggles, and read as kept each time, so a choice made in a diff window holds in the
  project's window.
- **The diff window goes through the list it was opened from,** as IntelliJ's diff chain
  (`ChangesListViewDiffableSelectionUtil`, `DiffRequestProcessor.getNavigationActions`):
  - The list: a Commit window file's group (its changelist, or the unversioned files) or an agent
    turn's, in the tree's order; with several rows selected, the files they stand for, from the
    first (added 2026-11-23, as `ChangesListViewDiffableSelectionUtil`); a shelved list's or a
    stash's files; a Log commit's files. Show
    Diff on an annotation opens one file. One file alone shows none of what follows.
  - After Next Difference, in IntelliJ's order: Jump to Source (its OpenInEditorAction, which is
    EditSource's), Compare Previous File, the file's place in the list ("2/5"), and Compare Next
    File. The place opens Go to Changed File: the list's files by name and folder, filtered as
    typed, the one shown chosen.
  - Compare Previous and Next File stop at the list's ends (that IntelliJ's do too is a claim).
    Their keys are IntelliJ's for Diff.PrevChange and Diff.NextChange, from its keymap files:
    Alt+Shift+Left and Right (`$default`, Emacs; VS Code takes them, as it names none); Ctrl+Shift
    on macOS (Mac OS X 10.5+ and Mac OS X); Eclipse's Ctrl+Alt+Shift+Right for Previous and Left
    for Next, as its file has them; NetBeans' Ctrl+Alt+Page Up and Down; none in Eclipse (macOS)
    and Sublime Text.
  - The icons are drawn here (a pencil and two arrows, a claim: not IntelliJ's drawings).
  - Past a file's last difference, Next Difference (F7) says "Press again to go to the next file",
    and pressed again shows the next file at its first change; Previous Difference the same way
    back, to the previous file's last change. Going to a difference, or another file shown,
    forgets the first press; any key or scrolling hides the hint. As IntelliJ's, its Go to next
    file setting on, its default (`DiffDifferenceNavigationAction`, `DiffRequestProcessor`'s
    DiffNavigator, `DiffSettingsHolder`). The setting is IntelliJ's, in Settings → Tools → Diff &
    Merge, "Go to the next file after reaching last change", on by default (2026-11-11); off,
    Next Difference stops at the last change, and Compare Next File still goes on. The hint is centred
    40px from the diff's end the way it goes, bold, in a tooltip's colours (IntelliJ puts it by the
    change, in its information hint's colours: a simplification, open to change).
  - The diff takes the keyboard as a file shows, as IntelliJ's window gives it to its editor, and
    in the window the diff's keys act on its diff wherever the keyboard is (Jump to Source from
    the caret of the side last focused).
- **Merging into the right side** (the file cache conflict) keeps its arrow by each change, now in
  the divider, as IntelliJ's; the sides are diffed again as it's edited.
- **A diff of a file as it is edits its document** (2026-11-11), as IntelliJ's diff of local
  changes edits the file's one document: its right side is the file's text with its unsaved
  edits, edited there, in either viewer, and saved as the file's tab is (the arrows by each change
  take the left's, as in the file cache conflict).
  - In a diff window, the document is its project window's: the window asks for it and edits it
    there through the app, which tells the project window's diff windows its text as it changes.
    Its own edits, told back, aren't news; a text told while one of its edits is on its way isn't
    shown, as the edit will replace it.
  - Changed elsewhere (in the file's tab), the diff shows it, made again: the caret goes back to
    its first change (Claude's choice, open to change: keeping it is a refinement).
  - A file that can't be read (deleted) shows git's text, and isn't edited; nor is a diff between
    commits.
- **Include diffs in navigation history** (added 2026-11-15), IntelliJ's setting under Settings →
  Tools → Diff & Merge, its words (`DiffBundle`): Always, Until the diff is closed (the default,
  as IntelliJ's `IS_INCLUDED_IN_NAVIGATION_HISTORY`), Never. Back and Forward pass over a diff's
  places the setting leaves out, as IntelliJ's history drops them before it goes back or forward
  (`IdeDocumentHistoryImpl.removeInvalidFilesFrom`, asking `DiffVirtualFileBase`; read from its
  source).
- **With Always, Recent Files lists diffs too** (added 2026-11-16), as IntelliJ's
  (`DiffVirtualFileBase.isIncludedInEditorHistory`), by their file's name and folder. Diffs aren't
  kept between runs (`isPersistedInEditorHistory`): Cerebro saved them before, and an earlier run's
  are dropped as they're read. IntelliJ checks the setting as a diff is shown; Cerebro's list keeps
  every tab shown (the Switcher orders the open tabs by it), so Recent Files checks it as it
  opens. Diffs shown before the setting changed to Always are then listed too. Claude's choice,
  open to change.
- **Not yet:** the rest of Settings → Tools → Diff & Merge (the merge's import statements and
  gutter markers: decision "Merge conflicts"); a fold's names on a side that's a commit's, for which
  the host would need an outline of any text of its own (looked into 2026-12-23: the language server
  takes one text for a path, and the index keeps no text's outline); the gear's
  highlighting level; Ignore formatting and
  language-specific changes (they need the language's formatter and parser).

## Git → Merge… (2026-11-10)

Ido's "all of the above", the Git menu's rest: Merge…, stacked on Fetch and Pull, whose dialog's
parts it shares. From IntelliJ's source (`GitMerge`, `GitMergeDialog`, `GitMergeOption`,
`GitMergeAction`, their words in `GitBundle`).

- **In the Git menu** first in its second group, before Commit Merge and Abort Merge. Hidden while a
  merge is under way, off during a rebase, as IntelliJ's `GitMerge.update`.
- **The dialog,** "Merge into main" ("Merge Changes" when detached): `git merge` and the branch, its
  local branches then its remote ones suggested as it's typed, each in IntelliJ's natural order (no
  remote's HEAD). It starts at the branch merged last in the repository, else the upstream, else the
  first. Its errors in IntelliJ's words: "The merge branch should be selected.", "There is no
  matching branch.", and "Branch 'x' is already merged" once the host says which aren't (`git branch
--all --no-merged`, read alongside, as IntelliJ reads them in the background).
- **Modify options:** Add Merge Options, IntelliJ's `GitMergeOption`: --no-ff, --ff-only, --squash,
  -m, --no-commit, --no-verify, --allow-unrelated-histories, those that can't go with the ones
  chosen greyed. With -m, "Commit message:" and its field under the options; the message goes with
  -m only when one's written, as IntelliJ's. The branch and the options are kept per repository.
- **Then as Pull:** IntelliJ's `GitMergeAction` for both, shared: how it went, its failures in its
  words with Merge's name ("Git Merge Failed", "Your local changes will be overwritten by merge.",
  "Untracked Files Prevent Merge", "Git Merge failed"); at conflicts, the Conflicts dialog, then the
  merge committed, unless --no-commit. Recorded in Local History as "Merge x".
- **How it went is said once the repository's state is read again** (added 2026-11-13, for Pull
  and Merge): a read made while git merged (the state is read every 2 seconds) still said a merge
  was under way when the notification showed. Measured in the e2e run of #324 on macOS: Merge…
  chosen straight after Pull's "1 file updated in 1 commit" found only Abort Merge and Commit Merge
  in Find Action. A failed read is logged, and the merge is still said to have worked.
- **Shared with Pull** (`git-options.tsx`, `merge-action.tsx`): the branch field and its
  suggestions, the options' popup, chips and keeping, and what comes after git. The popup's width is
  each dialog's, to fit its longest row (Cerebro's: IntelliJ's popup sizes to its content).
- **Not yet:** the repository field (one repository per worktree here); --no-verify shown only when
  git supports it (Cerebro assumes it does).

## Fetch and Pull (2026-11-10)

Ido's "all of the above", its first part: the Git menu's rest, here Fetch, Pull…, Branches… and New
Branch…. From IntelliJ's source (`GitFetch`, `GitFetchSupportImpl`, `GitPull`, `GitPullDialog`,
`GitPullOption`, `GitMergeAction`, `GitOptionsPopupBuilder`, its `Git.MainMenu` and keymaps).

- **The Git menu, in IntelliJ's order:** Commit…, Push…, Update Project…, Pull…, Fetch | the merge
  and rebase actions, Resolve Conflicts… | Branches…, New Branch…, New Tag…, Reset HEAD… (added
  2026-11-11: their decisions) | Current File, Uncommitted Changes | Manage Remotes… (added
  2026-11-11).
- **Fetch:** every remote, `git fetch --prune`, as IntelliJ's `fetchAllRemotes`; a remote that fails
  doesn't stop the others. "Fetch successful", with the remote branches pruned; or "Fetch failed"
  with git's words, each remote named when several failed. "Fetching…" on the status bar while it
  runs, and Fetch disabled. Disabled too while the repository has no remote, as IntelliJ's
  (`GitFetch.hasRemotes`; added 2026-11-11): the host's repository state says whether it has any
  (`git remote`), read with the rest of it every 2 s; enabled until first read.
- **Pull…:** IntelliJ's dialog, "Pull to main": `git pull`, the remote, and the branch there, its
  branches suggested as it's typed. To start with, the upstream's; without one, origin (else the
  first remote) and its branch of the same name. Its errors in its words: "Select the remote to pull
  from", "The branch to pull from should be selected.", "There is no matching branch.".
  - **Modify options:** IntelliJ's Add Pull Options popup: --rebase, --ff-only, --no-ff, --squash,
    --no-commit, --no-verify, each with its description; those that can't go with the ones chosen
    greyed, as `GitPullOption` excludes them; the popup stays open as they're toggled. The options
    chosen show under the row, each removable, and are kept per repository, as IntelliJ keeps them
    per project (in the page's storage: Cerebro's choice, open to change).
  - **Merged:** `git pull --no-rebase --no-stat [options] -v remote branch`. `--no-rebase` is
    Cerebro's: git 2.27 on refuses to pull divergent branches until told how (measured in the host's
    tests). "N files updated in M commits", or "All files are up to date" with nothing brought, as
    `GitMergeAction`; with View commits once the merge is committed (below), as its. Failures in IntelliJ's words: "Git Pull Failed" for local changes in the way
    ("Your local changes will be overwritten by pull. Commit, stash, or revert them to proceed."),
    "Untracked Files Prevent Pull", else "Git Pull failed" with git's words. "Pulling changes from
    origin" on the status bar while it runs.
  - **Fetching from the dialog** (added 2026-11-11), as IntelliJ's `performFetch`: in the branch
    field, Ctrl+F5 (Cmd+R on macOS) fetches the remote chosen alone, then its branches are
    suggested again; the suggestions hide first, and under them "Press Ctrl+F5 to update branches".
    "Fetching…" while it runs, and the key does nothing then. Without a remote, "Cannot load remote
    branches" / "Select a local and a remote repository". What git says isn't shown, as IntelliJ's
    isn't. The key is IntelliJ's Refresh's in its keymaps (and its own fallback); that it doesn't
    follow a rebinding is Cerebro's, open to change: Cerebro has no Refresh action of its own.
  - **--rebase:** through Update Project, rebasing on the branch chosen instead of the upstream, as
    IntelliJ's `GitPull` runs its update; recorded in Local History as Pull.
  - **At conflicts:** the Conflicts dialog, then the merge committed with git's message, unless
    --no-commit; closed with some left, "There are pending unresolved conflicts." with Resolve….
- **Branches… and New Branch…:** the branches popup (decision "Branches") and its Create New Branch
  dialog, from the Git menu. Their keys are IntelliJ's: Ctrl+Shift+` for Branches… (none on macOS,
  where IntelliJ removes it) and Ctrl+Alt+N for New Branch… (Meta+Alt+N on macOS); no other keymap
  names either (measured: IntelliJ's keymap files). From the menu or its key, the popup opens at the
  window's top, as Search Everywhere does (a claim that it's close enough: IntelliJ centres it in the
  window).
- **Not yet:** for Merge…, New Tag…, Reset HEAD…, Manage Remotes… and Rebase…, see their
  decisions.

## Branches (2026-11-10)

Git → Branches… and Git → New Branch… open it too (changed 2026-11-10: decision "Fetch and
Pull").

Ido's "all of the above", for branch operations: IntelliJ's branches popup, from the toolbar's
branch selector, with "New Branch, Checkout, Merge into Current, Rebase Current onto Selected,
Rename and Delete, each branch with its submenu". From IntelliJ's source (`GitBranchesTreePopup`,
the `Git.Branch` actions, `GitNewBranchDialog`, `GitBrancher`'s operations and their words in
`GitBundle`).

- **The popup:** a search field, New Branch…, then the active worktree's branches as git lists
  them, under Local and Remote; the current one checked, one checked out in another worktree with
  that worktree's name. A branch's row has an arrow: choosing it (a click, Enter, or Right at the
  end of the field) opens its menu beside the row. Escape or Left in the menu goes back to the
  list; an action chosen closes both, as IntelliJ's.
  - The picker (`ui-popup`) takes a submenu per item; a menu (`ui-menu`) says how it closed
    (chosen, cancelled, dismissed), so the popup stays or goes with it.
- **A branch's actions, those that apply only** (IntelliJ hides the rest), in its order: Checkout,
  Open Worktree, New Branch from 'x'…, | Rebase 'current' onto 'x', Merge 'x' into 'current', |
  Rename…, Delete.
  - **Checkout:** not the current branch. A remote one is checked out as a local branch tracking
    it (`git checkout --track`). "Checked out x", or "Could not checkout x" with git's words.
    Where its local branch exists (changed 2026-11-12; before, git's "already exists"), as
    IntelliJ's (`GitRemoteBranchCheckoutUtil`, `GitBranchCheckoutOperation`, read from their
    source): one tracking another branch isn't taken over: the New Branch dialog, "Checkout
    origin/x", asks for a name. Otherwise the local branch is moved to the remote one and checked
    out (`git checkout -B x origin/x`); when it has commits the remote one hasn't (`git rev-list
--count`), IntelliJ's question first: "Local branch 'x' has commits that do not exist in
    'origin/x'. Rebase 'x' onto 'origin/x', or drop local commits?", with Rebase onto Remote (`git
rebase origin/x x`, conflicts as Rebase's, "Rebase successful" as Checkout and Rebase's,
    open to change), Drop Local Commits, and Cancel.
  - **Open Worktree:** a branch checked out in another worktree (git won't check it out twice)
    opens or shows that worktree's environment instead of checking out (Ido's choice).
  - **New Branch… and New Branch from 'x'…:** IntelliJ's Create New Branch dialog: Branch Name,
    Checkout branch (on), Overwrite existing branch (enabled when the name is a local branch's).
    Its errors, as it words them: "HEAD is a reserved keyword", "Branch name x is not valid" (git's
    `check-ref-format` rules), "… conflicts with remote branch with the same name", "… already
    exists. Change the name or overwrite existing branch".
  - **Rebase 'current' onto 'x':** not with HEAD detached (IntelliJ's). Local changes are put
    aside and back with `--autostash` (Cerebro's choice, open to change: IntelliJ saves them as
    Update Project does). "Rebase successful"; at conflicts, Continue Rebase's way: the Conflicts
    dialog, then on.
  - **Merge 'x' into 'current':** "Merged x to current", with Delete x for a local branch (IntelliJ
    proposes it), or "Already up to date". At conflicts, the Conflicts dialog, and the merge
    committed with git's message once none is left; closed with some, "x Merged with Conflicts".
  - **Rename…:** a local branch; the dialog titled "Rename Branch x", a name taken refused, its own
    included (Cerebro's, open to change: whether IntelliJ allows it wasn't checked).
  - **Delete:** a local branch, not the current one; `git branch -d`, then `-D` when it isn't fully
    merged, as IntelliJ deletes. "Deleted Branch: x" ("Unmerged commits were discarded" if so),
    with Restore, which puts it back where it was; and Delete Tracked Branch when the remote branch
    it tracked is there, no other local branch tracks it, and it isn't protected (main or master,
    as Push's), as IntelliJ's `GitDeleteBranchOperation` (added 2026-11-11).
  - **Delete, of a remote branch** (added 2026-11-11), as IntelliJ's
    `GitDeleteRemoteBranchOperation` and `confirmRemoteBranchDeletion`: asked first, "Delete Remote
    Branch", "Delete remote branch origin/x?", Delete or Cancel; with "Delete tracking local branch
    y as well" (or "Delete tracking local branches: y, z"), off to start with, when local branches
    other than the current one track it. Then a push of nothing to it (`git push origin
:refs/heads/x`, the remote commands' git); a server that says the branch isn't there ("remote
    ref does not exist", the words IntelliJ looks for) has the remote's branches pruned instead
    (git's own warns and deletes it here: measured). "Deleted remote branch origin/x", with "Also
    deleted local branch: y" when they went too; "Failed to delete remote branch origin/x" with git's
    words. No icon in the question (IntelliJ's has its question icon; open to change).
  - **Checkout Tag or Revision…** (added 2026-11-11), after New Branch… in the popup, as IntelliJ's
    `Git.Branches.List` (`GitCheckoutFromInputAction`, `GitRefDialog`): the dialog "Checkout",
    "Enter reference (branch, tag) name or commit hash:", the local and remote branches and the
    tags that hold what's typed suggested (the tags read as it opens); OK checks it out with HEAD
    detached, a branch's name too (`git checkout --detach ref`; IntelliJ's `ref^0`, for gits before
    `--detach`), "Checked out ref", or "Could not checkout ref" with git's words. OK is off while
    the field is empty (Claude's: IntelliJ's leaves it to git). A reference starting with "-" is
    refused, git taking it for an option (checkout doesn't take `--end-of-options`: measured, git
    2.43).
  - **Before the first commit** (added 2026-11-13), New Branch… and Checkout Tag or Revision… are
    greyed in the popup, and off in the Git menu and Find Action, as IntelliJ's
    (`DvcsUtil.disableActionIfAnyRepositoryIsFresh`, read from its source): there's no commit to
    start a branch at or to check out. Choosing one greyed does nothing. Where HEAD can't be read,
    they stay on, and git says why if they fail. Recent is empty then without an error: git can't
    read the reflog of a branch with no commit (measured, git 2.43: "your current branch 'main'
    does not have any commits yet"), which was logged as an error each time the popup opened.
    A tooltip says why (added 2026-12-25; "Creating new branch is not possible before the first
    commit.", IntelliJ's words).
  - **Its settings** (added 2026-11-13): a gear at the search field's end, as IntelliJ's
    (`Git.Branches.Popup.Settings`, read from its source: `AllIcons.General.Settings` in the new
    UI), opens a menu below it with Show Actions in Search Results, then Show Recent Branches and
    Show Tags, checked while on, all on by default (IntelliJ's words and order). With actions off,
    New Branch… and Checkout Tag or Revision… don't show among what's typed, and show again once
    the field is empty; with Recent off, the recent branches are listed under Local. Show Tags is
    the Log's branches pane's own setting, one for both as IntelliJ's (`GitVcsSettings`); turning
    it on with the popup open reads the tags again. The settings are kept with the pane's. The
    popup stays open while its menu is used: a click in a menu opened from it isn't outside it.
    The search field keeps the focus, so typing goes on there once the menu closes.
    The popup is resized by its right and bottom edges (added 2026-12-25), and opens at that size
    from then on, until the menu's Restore Popup Size.
    **Not yet:** the filters that apply with more than one repository. **Not planned** (2026-12-25): Group by Directory, which the branches pane has.
  - **Tags** (added 2026-11-12), a Tags group after Remote, as IntelliJ's (`GitBranchesTreeModel`),
    while the Log's branches pane's Show Tags is on (IntelliJ's one setting for both); where they
    can't be read, the branches show without them. Favorites as the branches' (decision "Branches
    in the Log", Favorites in the branches popup). A tag's menu, as IntelliJ's
    (`GitBranchesTreeActionsForSelectionTest`'s tag actions): Checkout (HEAD detached at it, as
    Checkout Tag or Revision…), Merge into Current (no deletion proposed after), and Delete (as the
    pane's: unasked, with Restore and Delete on Remote). A row that's neither checked out nor a
    favorite has a branch's icon, or a tag's, as IntelliJ's (`GitBranchesTreeIconProvider`: its
    `BranchNode` and `BranchLabel`; the drawings are the Log's branches pane's), which the muted
    star takes the place of on the row highlighted; before, such a row had no icon. **Push to**
    (added 2026-11-12), one per remote ("Push to origin"), after Merge, as IntelliJ's
    (`GitPushTagsActionGroup`, `GitPushTagAction`, read from their source): the tag alone, `git push
origin refs/tags/v1:refs/tags/v1`, asking for a login as a push does, "Pushing…" meanwhile and
    off while a push runs. How it went in IntelliJ's push words: "Pushed tag v1 to origin",
    "Everything is up to date" (the remote has it there already), "Push rejected" with "Push to
    origin was rejected" (it has it elsewhere: git's "already exists"), or "Push failed" with git's
    words. The remotes are read with the branches; where they can't be, there's no Push to.
    From six remotes on they're in a submenu, Push to, as IntelliJ's (added 2026-12-25).
  - **Checkout and Rebase onto Current** (added 2026-11-12), after New Branch from, as IntelliJ's
    (`GitCheckoutWithRebaseAction`, read from its source; its words "Checkout and Rebase onto
    'main'"): for a branch that isn't checked out here or in another worktree, not a tag. `git
rebase HEAD feature`, as IntelliJ's `rebaseOnCurrent` (measured, git 2.43: feature is checked
    out and rebased onto what HEAD was), local changes stashed as Rebase's. A remote branch's local
    branch is made first, named without its remote and tracking it (`git branch side origin/side`,
    which tracks it by git's `branch.autoSetupMerge`), as IntelliJ's
    `GitCheckoutAndRebaseRemoteBranchWorkflow`. "Rebase successful", "Checked out feature and
    rebased it on main" (IntelliJ's); stopped at conflicts, as Rebase; "Checkout and Rebase
    failed" with git's words. A local branch of that name already there (added 2026-11-12), as
    IntelliJ's (`GitCheckoutAndRebaseRemoteBranchWorkflow`, read from its source): reset to the
    remote branch (`git branch -f side origin/side`) and rebased, after asking "Local branch 'side'
    has commits that do not exist in 'origin/side'. Do you want to drop local commits?" (Drop Local
    Commits, Cancel) when it has commits of its own; one that tracks another branch isn't taken
    over, a name asked for in the New Branch dialog titled "Checkout origin/side", with Overwrite
    and without Checkout (IntelliJ's `showCheckOutOption = false`); never the current branch
    ("Cannot overwrite current branch main", IntelliJ's). Hidden where it doesn't apply, as the menu's
    other actions (IntelliJ disables it; open to change).
  - **Show Diff with Working Tree** (added 2026-11-12), after Compare with Current, for any branch
    or tag, the current one too, as IntelliJ's (`GitShowDiffWithRefAction`,
    `GitShowDiffWithBranchPanel`, `CompareBranchesDiffPanel`, read from their source): the
    documents saved first, then a Changes tool window on the left, which appears the first time and
    stays (IntelliJ's `ChangesBrowserToolWindow`), shown. In it, IntelliJ's words ("Difference
    between current working tree on main and files in feature:"), then the files that differ
    (`git diff --name-status feature`: tracked files), each opening its diff, the file in the
    branch and as it is, as the Log's commit's files do; "No differences" when none do, and git's
    words where they can't be read (IntelliJ shows an error dialog: open to change). Another
    comparison takes the place of the one before. **Claude's, open to change:** Diff's icon for
    the window (IntelliJ's new UI has a Changes icon). **Get from Branch** (added 2026-11-12), in
    the window's toolbar and a file's menu, as IntelliJ's (`GetVersionActionProvider`,
    `GitLocalCommitCompareInfo.copyChangesFromBranch`, `ReplaceFileConfirmationDialog`, read from
    their source): the selected file made as the branch has it, in the index too (`git restore
--source=feature --staged --worktree`, or `git rm` where the branch has none; a renamed one,
    the branch's path back in place of this one), recorded in the Local History as "Get from
    feature", then the list read again. A file with local changes, an
    edit not saved yet among them, asks first ("File a.ts has been locally modified.", Overwrite
    Modified File), then the documents are saved (changed 2026-11-13: an unsaved edit wasn't
    asked about, and was overwritten); git's words in IntelliJ's
    "Cannot Copy Changes" error dialog. Its icon, an arrow down onto a line, is IntelliJ's
    `AllIcons.Actions.Download` (a claim: not IntelliJ's drawing). **Swap Branches** (added
    2026-12-23, at Ido's word), the link after the window's words, as IntelliJ's
    (`CompareBranchesDiffPanel.swapSides`): the words turned round ("Difference between files in
    feature and current working tree on main:"), what was added listed as deleted, and each file's
    diff with the working tree on the left; kept for the next comparisons, as IntelliJ's
    `DvcsCompareSettings`. Get from Branch still makes the file as the branch has it. A diff's
    `Range` says so (`swapped`), its tab's id with the ref on the right (`diff@..feature:a.ts`), and
    the host swaps what it gives (`git.changes`, `git.diff`). Jump to Source goes to the left
    side's line there. A renamed file keeps its name here in the list, so that its diff and Jump to
    Source find it. **Not yet:** editing the file, or leaving review notes on it, in a swapped diff:
    the diff's editors edit and merge into their right side alone; several files at once (the list
    selects one); the window's toolbar's other actions.
  - **Update** (added 2026-11-12), after Merge, as IntelliJ's (`GitUpdateSelectedBranchAction`,
    read from its source): for a local branch, the current one too, as the Log's branches pane's
    Update Selected (the same code): the one checked out by Update Project, another fetched from
    the branch it tracks, there if it's checked out in another worktree. Hidden without remotes;
    shown but off while a fetch runs, or for a branch that tracks none, as IntelliJ's, a tooltip
    saying why ("Tracked branch is not configured for…"; added 2026-12-24). So do Pull into Current,
    the rebases, and the Log's branches pane's Update Selected and Delete, in their menus. A command
    says it by `whyDisabled`, and any menu shows it.
  - **Push…** (added 2026-11-12), after Update, as IntelliJ's (`GitPushBranchAction`,
    `GitPushSource.create(branch)`, read from their source): the Push dialog for a local branch,
    the one checked out or another. For another, the host reads what it would send and pushes it by
    its name (`refs/heads/feature:refs/heads/<target>`) where it pushes HEAD for the one checked
    out; a new branch's upstream is set as for the one checked out (measured with real git:
    `--set-upstream` with that refspec sets feature's, and the branch checked out stays as it was).
  - **Pull into Current Using Rebase** and **Using Merge** (added 2026-11-12), after Push, for a
    remote branch, as IntelliJ's (`GitPullBranchAction`, read from its source; "Pull into 'main'
    Using Rebase"): Update Project from that remote branch into the one checked out, by that
    method, whatever Update Project's own is (its fetch, saved changes, conflicts and report).
    Measured with real git: the merge makes a merge commit over both. Off with HEAD detached
    (IntelliJ's does nothing there: open to change).
  - After each, the Commit window's lists, the repository's state, the branches and the worktrees
    are read again: the branch selector, the tab and the status bar follow a checkout.
  - **Smart Checkout** (added 2026-11-12), as IntelliJ's (`GitCheckoutOperation`,
    `GitSmartOperationDialog`, `GitPreservingProcess`, read from their source): where git says
    local changes would be overwritten by a checkout (a branch's, a tag's, Checkout Tag or Revision…,
    a new branch checked out from elsewhere, and Checkout's Drop Local Commits; changed
    2026-11-12, at first a branch's only), "Git Checkout Problem" lists the
    files git names, in IntelliJ's words ("Your local changes to the following files would be
    overwritten by checkout. Cerebro can shelve the changes, checkout and unshelve them after
    that.", or stash and unstash, as Settings' Save changes says). Smart Checkout saves the local
    changes ("Uncommitted changes before Checkout at …"), checks out, and puts them back; where they
    don't go back, they stay saved, and IntelliJ's "Local changes were not restored" says so, with
    View saved changes…, as Update's. Force Checkout overwrites them (`git checkout -f`). Don't
    Checkout does nothing, and says nothing (IntelliJ's, with one repository). **Claude's, open to
    change:** Force Checkout sits beside Smart Checkout (IntelliJ's is at the dialog's left), and
    the dialog's first button has the focus (IntelliJ's Don't Checkout has it); the files are a
    list, not IntelliJ's changes tree with Rollback.
  - **Smart Merge** (added 2026-11-12), Merge into Current's, as IntelliJ's (`GitMergeOperation`,
    read from its source): where git says local changes would be overwritten by the merge, "Git
    Merge Problem", in the same words with "merge", and Smart Merge or Don't Merge (no Force, as
    IntelliJ's). The changes are saved ("Uncommitted changes before Merge at …"), and put back
    after the merge; at its conflicts, once they're resolved and the merge committed, as IntelliJ's
    (`GitPreservingProcess.execute(myConflictedRepositories::isEmpty)`). **Claude's, open to
    change:** left with conflicts, they stay saved and "Local changes were not restored" says so;
    IntelliJ says that too, then tries to put them back over the unmerged files after its Conflicts
    dialog closes.
  - **View Commits** (added 2026-11-12), on the notification after a branch not fully merged was
    deleted, as IntelliJ's (`GitDeleteBranchOperation`, `GitBranchIsNotFullyMergedDialog`, read
    from their source): "Branch Was Not Fully Merged", "The branch X was not fully merged to Y.
    Below is the list of unmerged commits.", the commits in `Y..X` beside the selected one's files,
    and Restore or Close. Y is what git names ("not yet merged to 'refs/remotes/origin/x'", its
    upstream; measured with real git), or else the current branch (HEAD when detached), as
    IntelliJ's. **Claude's, open to change:** Restore from the dialog leaves the notification up
    (the notifications have no way to expire one yet); its own Restore stays there too.
- **A branch's menu opens on a click, Enter or Right only, not on hover:** as IntelliJ's
  (`GitBranchesPopupStepBase.isAutoSelectionEnabled()` is false there, so its hover timer opens
  nothing; read from its source). It was listed below as not yet done until then (changed
  2026-11-12).
- **Recent** (added 2026-11-13), a group before Local, as IntelliJ's (GitBranchesTreeModel,
  GitRecentCheckoutBranches, read from their source; "Recent", its word): the local branches the
  reflog's last 50 checkouts moved to (`git reflog --grep-reflog checkout:`), the latest first, in
  that order rather than sorted; Local lists the others. `git switch` writes the same entries, and
  a detached checkout's "to" is `HEAD` or a hash, so only names that are branches are kept
  (measured, git 2.43). Before a first commit there's no reflog to read (git fails), so there's no
  Recent. Favourites were done on 2026-11-12, in the Log's branches pane's entry.
- **Not yet:** the
  branch IntelliJ remembers as recent for a clone's first branch, which the reflog has no checkout
  for.

## Annotate with Git Blame (2026-11-09)

Ido, 2026-11-09 ("all of the above", to: committing a merge with Abort and Continue, Blame, branch
operations): the second of the three. Words, layout and colours from IntelliJ's source
(`AnnotateToggleAction`, `AnnotationPresentation`, `AspectAnnotationFieldGutter`,
`GitFileAnnotation`, `GitAnnotationProvider`, `AnnotateActionGroup`, `ShowShortenNames`,
`ShortNameType`, `ShowAnnotationColorsAction`, `AnnotationsSettings`, `ColorGenerator`,
`EditorGutterComponentImpl`, `EditorGutterLayout`, its themes' `VCS_ANNOTATIONS_COLOR_*`).

- **Where:** "Annotate with Git Blame" (its mnemonic N), first in the menu of a right-click on the
  editor's gutter, and in Git → Current File (IntelliJ's `Git.MainMenu.FileActions`); checked
  while annotated, and run again it closes them. Only for a file in a git worktree with a host.
- **What it shows:** a column in the gutter before the line numbers, as IntelliJ's new UI, in the UI
  font: for each line, the date (Today, Yesterday, or the short date, as `formatPrettyDate`) and the
  author's last name, IntelliJ's defaults; the revision (8 characters) can be turned on. Each column
  is as wide as its widest text and 5px more (`GAP_BETWEEN_ANNOTATIONS`), and keeps its width with no
  annotated line in view. The file's last commit is in IntelliJ's latest-commit colour.
- **Backgrounds,** as IntelliJ's: its five colours per theme, with four between each two (21), by age
  (Order, the default: newest first) or by author (the palette shuffled so neighbours differ); none
  with one commit, or with Hide. Tokens `--cerebro-annotations*`, IntelliJ's values.
- **The editor's text, not the file's:** blamed as it is (`git blame --porcelain --contents -`), so
  lines changed since the last commit show nothing, and asked again 500 ms after an edit settles;
  meanwhile the annotations move with their lines. Failing (a file git doesn't track, say), they
  close, with IntelliJ's "Cannot load annotations" and git's words.
- **The tooltip** is IntelliJ's text (the commit, Author with email, Date, Path when the file was
  elsewhere, then the message), shown as the browser's tooltip, as the gutter markers' are
  (Cerebro's choice, open to change: IntelliJ's is a popup with links).
- **The menu on an annotation** (changed 2026-11-11, Ido: "I'd expected the same context menu and
  mouse functionality (open the git tree log) on mouse events"), in IntelliJ's order: the gutter's
  Close Annotations (`EditorGutterComponentImpl.getTextAnnotationPopupActions`), then
  `AnnotateToggleAction`'s: Show Diff, View (Revision, Date, Author; Colors: Author, Order, Hide;
  Names: Initials, Last Name, First Name, Full Name, Email, shortened as `ShortNameType`, its tests'
  cases kept), Copy Revision Number; a separator; then Options (git's own,
  `GitToggleAnnotationOptionsActionProvider`). The view and the options are kept in the browser's
  storage for every file (IntelliJ keeps them in its settings: Cerebro's choice, open to change).
- **Show Diff** (added 2026-11-11), as `ShowDiffFromAnnotation`: the line's commit's changes to the
  file, in a diff tab, from the commit before that changed it (`previous` in `git blame
--porcelain`), or from the empty tree where the commit added it. The file's path is the one it had
  in that commit; a rename's two paths aren't both followed yet (the diff compares one path).
- **Options** (added 2026-11-11), as `GitToggleAnnotationOptionsActionProvider` and
  `GitAnnotationProvider`: Ignore Whitespaces (`-w`, on by default as in IntelliJ, which Cerebro's
  blame hadn't been), Detect Movements Within File (`-M`), Detect Movements Across Files (`-C`;
  turning it on turns Within on, and off leaves Within on; Within off turns both off), and Show Commit
  Timestamp (the committer's date in the Date column). Measured on real git: `-C` follows lines only
  from files the same commit changed, as git's documentation says. IntelliJ's Show Commit Timestamp
  is the Log's setting too; here it's the annotations' alone (open to change).
- **A click on an annotation** (added 2026-11-11), as IntelliJ's (`LineAnnotationAspectAdapter`
  under a hand cursor, then `GitFileAnnotation.showAffectedPaths` → `jumpToRevisionAsync`): with the
  main button, it shows the Git tool window and selects the commit in the Log, loading pages until
  it's there, and then its file among the commit's changes. IntelliJ looks for the commit in its
  Log tabs, and when their filters leave it out, opens a new tab without filters
  (`IdeVcsLogManager.showCommitInLogTab`, read from its source); Cerebro has one Log, so its filters
  are cleared instead (open to change). A commit not in the log says so. A press in the gutter (an
  annotation, a line number) leaves the text focused: before, the browser focused the editor's
  scroller, which takes no keys and drew a focus ring (measured in the app, 2026-11-11).
- **Hidden for a file git hasn't committed** (added 2026-11-12), as IntelliJ's AnnotateToggleAction
  (no provider enabled: `AnnotateLocalFileAction.isEnabled`, not unknown, added or ignored):
  untracked or added, as the Commit window's lists know it, as Show Diff's (decision "Git → Current
  File → Show Diff"). **Claims:** shown before those lists are read, and for an ignored file.
- **Annotate Revision and Annotate Previous Revision** (added 2026-11-13), as IntelliJ's
  (`AnnotateCurrentRevisionAction`, `AnnotatePreviousRevisionAction`, `AnnotateRevisionActionBase`,
  read from its source), after Copy Revision Number and a separator, before Options: the file as it
  was at the line's commit, or at the commit before that changed it (`previous`), at its path there,
  in a repository version's tab (decision "The Git Log", its Open Repository Version), annotated:
  blamed at that commit (`git blame <hash> -- <path>`), so it can be annotated back again. It opens
  at the line asked on, carried into that version as IntelliJ's `Diff.translateLine` carries it
  (lines compared trimmed; one in a change goes to the change's first line). Annotate Previous
  Revision is disabled where the commit added the file, as IntelliJ's (no revision: no file). Its
  annotations close as a file's do (Close Annotations); the tab's own Annotate toggle in the gutter
  isn't there yet. The version's text is read twice, once to carry the line and once by the tab
  (open to change).
- **Asked once as an editor opens annotated** (fixed 2026-11-13): the editor read its annotations
  as it was made and again as its effect first ran, and each read is a new question, so they were
  asked twice (measured: a test counting the questions). And an answer that comes once they've
  closed is dropped: it had failed measuring a gutter no longer there (measured: the app's test
  closed them with a question in flight).
- **Closed when the file's last commit moves** (added 2026-11-13), as IntelliJ's
  (`VcsAnnotationLocalChangesListenerImpl`, `GitFileAnnotation.isBaseRevisionChanged`,
  `GitHistoryUtils.getCurrentRevision`, read from its source): each annotation keeps its base, the
  file's last commit on HEAD as it was blamed (`git log -n1 HEAD -- <path>`, `git.lastCommit`).
  When the worktree's refs change (the repository's state, read as the window gets the focus,
  every 2 seconds and after Cerebro's own git changes), the base is read again, and where it moved
  (a commit of the file, a checkout, a pull, a reset) the annotations close, as IntelliJ closes
  them rather than reading them again. A file with no commit, or whose base couldn't be read,
  isn't closed, as IntelliJ's null revision; a repository version's never moves.
- **In a repository version** (added 2026-11-13), as IntelliJ's `AnnotateVcsVirtualFileAction`:
  Annotate with Git Blame in its gutter's menu, and Git → Current File's with its tab active,
  blamed at its commit, toggled as a file's. The version's editor gets the gutter's menu, shared
  with a file's editor; a right-click in its text opens nothing yet (IntelliJ's editor menu there
  isn't read).
- **The annotation's own commands only on an annotation** (fixed 2026-11-13): Close Annotations,
  Show Diff, Copy Revision Number, Annotate Revision and Annotate Previous Revision are disabled
  with no annotation asked about, so Find Action, which asks with none, doesn't list them, as
  IntelliJ's, which take the annotation from the gutter's popup. Before, the first three were
  listed there, and running one threw (measured: a test asking with none).
- **Show in File History** (added 2026-11-16), as the Log's `ShowInFileHistoryAnnotationAction`
  (read from its source): the annotated file's history, as Git → Current File → Show History shows
  it, from the revision annotated (HEAD for the file itself), the line's commit selected once it's
  read. In the menu after Annotate Previous Revision, before Options, after a separator: IntelliJ
  puts its extensions' actions there (`addActionsFromExtensions`), and that the Log's comes before
  Git's Options (the platform's extensions before a plugin's) is a claim.
- **Show Diff On Hover** (added 2026-11-29), as IntelliJ's (`AnnotateDiffOnHoverToggleAction`,
  `InlineDiffFromAnnotation`, `DefaultLineModificationDetailsProvider`, read from its source): the
  pointer resting 100 ms on a line's annotation shows on the line how it changed in its commit,
  the line as it was then (git blame's number for it there) against the file in the commit before:
  all of it in the inserted colour where it was new (or blank, or the file was added), else in the
  lighter modified colour with its changed words in their own, as the diff viewer marks them.
  Moving off the annotation, leaving the gutter or an edit takes it off. In View, after a separator
  and Names, on by default, kept with the view. Where the line has changed since (blamed ignoring
  whitespace), IntelliJ moves the words onto it approximately; here only the line is marked
  (Claude's choice, open to change). A file that can't be read shows nothing (IntelliJ logs it).
- (The editor's context menu's Git submenu: decision "The editor's Git submenu".)

## Committing a merge, and the Git menu's merge and rebase actions (2026-11-09)

Ido, 2026-11-09 ("all of the above", to: committing a merge with Abort and Continue, Blame, branch
operations): the first of the three. Words and behaviour from IntelliJ's source
(`GitResetAddStagingAreaStateManager`, `GitMergeCommitMessageReader`, `GitMergeCommitAction`,
`GitAbortOperationAction`, `GitRebaseContinue`, `GitRebaseAbort`, `GitRebaseSkip`,
`GitRebaseProcess`, `GitAbortRebaseProcess`, `Git.MainMenu.MergeActions` and
`Git.MainMenu.RebaseActions` in its `plugin.xml`, `GitBundle`).

- **The Commit window commits a merge,** as IntelliJ's: it commits the index, since git refuses a
  partial commit during a merge ("fatal: cannot do a partial commit during a merge.", measured).
  With files still unmerged it refuses, in IntelliJ's words ("Committing is not possible because you
  have unmerged files."). What's staged besides the files ticked is unstaged first and staged again
  after, whether the commit goes through or not; the commit has both parents (measured on real git,
  `packages/host/test/git.test.ts`, and end to end).
- **The merge's message:** an empty message field gets git's (`MERGE_MSG`, its "# Conflicts:" lines
  kept, as IntelliJ's), and loses it when the merge is over if it wasn't edited.
- **The Git menu,** after Update Project…, as IntelliJ's: Commit Merge (once no file is in
  conflict) and Abort Merge while a merge is under way; the Rebase menu (Abort Rebase, Continue
  Rebase, Skip Commit) while a rebase is; then Resolve Conflicts…, only while files are in
  conflict. Each asks, says how it went, and fails in IntelliJ's words ("Abort Merge" / "Abort
  merge?", "Merge abort succeeded"; "Abort rebase in {repository}?", "Abort rebase succeeded";
  "Merge commit failed", "Continue rebase failed"). Continue Rebase and Skip Commit go through
  conflicts as Update Project does: the Conflicts dialog, then on; closed with files left, "Rebase
  stopped due to conflicts" with Resolve…, Continue and Abort; at the end "Rebase successful".
- **In the host** (`conflicts.ts`): `git.state` (the operation under way, whether files are
  unmerged, a merge's message), `git.continue` (`git commit` with git's message for a merge,
  `git rebase --continue` for a rebase, with no editor), `git.skipCommit` and `git.abort`, each
  recorded in the Local History.
- **How the page knows what's under way:** it reads the active worktree's state every 2 seconds, as
  the window gets the focus, and after Cerebro's own git actions, so a merge started in the terminal
  shows (Cerebro's choice, open to change: IntelliJ watches `.git` for changes).
- **Not yet:** editing the todo of a rebase under way. (A cherry-pick's and revert's Abort:
  decision "Cherry-Pick".)
  (Merge… and Rebase…, which start one: their decisions.)

## Merge conflicts (2026-11-09)

Ido, 2026-11-09 ("Update first, conflicts next", then "next"): IntelliJ's Conflicts dialog and its
3-way merge. Words, layout and behaviour from IntelliJ's source (`GitConflictResolver`,
`MultipleFileMergeDialog`, `GitDefaultMergeDialogCustomizer`, `TextMergeViewer`,
`GitMergeProvider`, `VcsBundle`, `GitBundle`, `DiffBundle`).

- **Where it shows:** Git → Resolve Conflicts…, after Merge and Rebase, as IntelliJ's; the Commit
  window's Merge Conflicts group, first, with Resolve on its row; and Update Project at conflicts
  (see "Updating the project"). Files in conflict (`U` on either side, `AA`, `DD`) are in that
  group, in IntelliJ's conflict red (#DE6A66 dark, #DE1B2E light, from its themes), never put in a
  commit.
- **The Conflicts dialog:** what's being merged over the list, in IntelliJ's words ("Merging branch
  origin/main into branch main", a rebase's "Rebasing branch … onto …", with the commit it stopped
  at); the files, with Yours (branch) and Theirs (branch), each Modified or Deleted. Accept Yours
  and Accept Theirs take that side for the files selected (git's stage 2 or 3, or the file deleted
  when that side deleted it); Merge…, or a double-click, opens the merge window for each in turn,
  until one is cancelled. It closes once no file is left. During a rebase, yours is the branch
  being rebased (git's stage 3), as IntelliJ swaps them.
- **The merge window,** "Merge Revisions for {path}": yours, the result and theirs, side by side,
  their titles IntelliJ's ("Changes from main", "Result", "Changes from origin/main"; a rebase's
  "Rebasing {hash} from {branch}" and "Already rebased commits and commits from {onto}"). Changes
  are found by whole lines against the base; changes from both sides that touch or overlap are one
  conflict, unless they're the same. Each change has IntelliJ's » or « to take it, and × to ignore
  it; Apply non-conflicting changes: Left, All, Right; the count of what's left ("2 changes, 1
  conflict", "All changes have been processed"). Accept Left and Accept Right take a side whole;
  Apply writes the result and marks the file resolved, asking first, in IntelliJ's words, when
  changes are left ("Apply Changes", Continue Merge). The panes are kept level with blank space
  where a side has fewer lines, and scroll together. Its colours are IntelliJ's (its default
  schemes, and the New UI's): modified #385570 / #C2D8F2, inserted #294436 / #BEE6BE, deleted
  #484A4A / #D6D6D6, conflict #45302B / #FFD5CC (dark / light).
- **In the host** (`conflicts.ts`): the files from `git ls-files -u`, their versions from the index's
  stages, Accept as `git checkout --ours/--theirs` and `git add` (or `git rm`), a merged text
  written and added. Measured on real git (`packages/host/test/conflicts.test.ts`). Each is
  recorded in the Local History ("Accept Yours", "Merge").
- **Rejected:** CodeMirror's own merge view (`@codemirror/merge`), which compares two documents,
  not three. Telling a both-added file's sides apart line by line: with no base, it's one conflict
  (Cerebro's choice, open to change).
- **Asking before the result's changes are lost** (added 2026-11-13): once the result has changed
  (a change taken, or typed), Cancel (Escape, the close button) and Accept Left or Right ask first,
  as IntelliJ's (MergeUtil.showConfirmDiscardChangesDialog, its words from DiffBundle, read from
  its source): titled with the button's name, "There are unsaved changes in the result file.
  Discard changes and cancel merge anyway?", with Discard Changes and Cancel Merge (or Accept Left,
  Right) and Continue Merge. Changed means changed since the window opened, even if back as it was,
  as IntelliJ's flag. ("Cancel File Merge", thought to be it, is IntelliJ's question when a
  conflict is outdated.)
- **Resolve Simple Conflicts** (added 2026-11-13), as IntelliJ's (`MagicResolvedConflictsAction`,
  `MergeConflictModel`, `MergeRangeUtil`, `MergeResolveUtil.tryResolve`, `ThreesideMergeHighlighters`,
  their words in ActionsBundle and DiffBundle, read from its source). A conflict can be resolved
  when the base and both sides have lines in it, and comparing them word by word, no words were
  changed by both sides differently, or inserted by both in one place (whose order can't be
  known). Each side's words are then taken where the other didn't change them. A conflict that can
  has a Resolve button in the result's gutter at its first line, as long as neither side is taken
  or ignored and its lines in the result aren't edited. The toolbar's Resolve Simple Conflicts,
  after Apply non-conflicting changes, as IntelliJ's, resolves every such conflict and takes the
  changes not in conflict; it's off when there's nothing for it.
  - **Claude's, open to change:** the words are runs of letters, digits and `_`, runs of white
    space, and each other character, as CodeMirror's diff is given them; IntelliJ's own word
    comparison (`ByWordRt`) isn't reproduced. "Edited" is the result's lines differing from the
    base's, where IntelliJ keeps a flag that edits there set. The Resolve button is a star (✦),
    where IntelliJ's is a magic wand; the toolbar's a link, as Left, All and Right are.
  - **Ignoring white space** (added 2026-11-13): where that fails, IntelliJ's second try
    (`ComparisonPolicy.IGNORE_WHITESPACES`): the words compared without the white space between
    them, which goes with the text neither changed; there, a side's changed white space is taken,
    yours if both changed it (`appendBase`), and where both changed words alike, yours.
  - **The first change left shown** (added 2026-11-13): after it, and after Apply non-conflicting
    changes, each pane's caret goes to the first change left, which is scrolled to, as IntelliJ's
    (`doScrollToChange`). Claude's, open to change: it's centred (CodeMirror's), where IntelliJ's
    `makeVisible` wasn't read.
- **The result's problems** (added 2026-12-24): its errors and warnings, from the language server and
  the project's linters, and its typos, marked in the Result as in an editor, asked again as changes
  are taken: a name both sides declared, or an import one side dropped, shows before Apply rather
  than after. The counts stay at the pane's top right as it scrolls; F2 and Shift+F2 go through them.
  Claude's, open to change:
  - Only the Result's: the two sides are what each branch already has.
  - The keys are IntelliJ's, whatever the keymap, as undo's here: a dialog's editor gets none of the
    app's keys.
  - Apply doesn't ask about errors left: a merge may need another file's to be right.
  - The server is given the file's own text back when the merge is cancelled, or it would go on
    answering for other files with a result that was dropped.
  - Enter in the Result is a new line (fixed 2026-12-24): the dialog took it as its own, and applied
    the merge.
  - Alt+Enter and the bulb list what can be done there (added 2026-12-24), as in a diff: the language
    server's fixes, the linter's and a typo's. A typo in a name is changed where it is, not renamed:
    a rename would change other files before the merge is made.
- **Group by directory** (added 2026-11-13), the Conflicts dialog's checkbox under its list, as
  IntelliJ's (`OneShotMergeFlowDelegate`, `MultipleFileMergeDialog`, VcsBundle's words, read from
  its source): off to start with, and kept (IntelliJ's `GROUP_MULTIFILE_MERGE_BY_DIRECTORY`, a
  project's setting; here the app's, in the browser's storage). Grouped, the files are a tree as
  the Commit window's (the same `directoryTree`): folders first, every one open, a file's name
  alone under its folder; a folder selected is its files, as IntelliJ's selection
  (`VcsTreeModelData.selected`) takes them, and its double click merges nothing. Turned on or off,
  the files selected stay so.
  - **A folder collapses** (added 2026-11-15), as IntelliJ's tree's: by its arrow, its double
    click, and Left and Right, which act as the trees' do (ui-tree's `left` and `right`: Right
    expands a folder, then goes to its first row; Left collapses it, or goes to the folder a row is
    in). Its arrow selects it, as ui-tree's does, so nothing selected is ever hidden. Every folder
    is open again when the files are grouped again. The arrow is ui-tree's (its classes and
    drawing).
  - **Fixed with it:** a selected file's row had lost its colour while the list hadn't the
    keyboard (a comment had split the rule's selectors, measured in a test).
- **Undo in the merge window** (added 2026-11-13), as IntelliJ's (`MergeModelBase.kt`,
  `executeMergeCommand`, read from its source): each merge action (a side taken or ignored, a
  conflict resolved, Apply non-conflicting changes, Resolve Simple Conflicts) is one step of the
  result's undo history, with what's typed there. Undone, the result's text and what had been done
  with each change come back together, as IntelliJ's `UndoableAction` restores its changes' states
  (`storeChangeState`); redone, the same. The keys are IntelliJ's (Ctrl+Z, Ctrl+Shift+Z; ⌘ on a
  Mac), the editor's own; in the app, one press undoes once (measured in the built app).
- **Automatically apply non-conflicting changes** (added 2026-11-15), IntelliJ's setting under
  Settings → Tools → Diff & Merge, its words (`DiffBundle`), off by default as IntelliJ's
  (`TextDiffSettingsHolder`'s MERGE_AUTO_APPLY_NON_CONFLICTED_CHANGES). On, the merge window takes
  the changes that aren't in conflict, from both sides, as it opens, as IntelliJ's does after its
  first rediff (`MergeThreesideViewer`: `applyNonConflictedChanges(ThreeSide.BASE)`); undone as
  any change taken. The page's two other merge options wait: resolving conflicts in import
  statements needs the language's parser, and the gutter's markers of modified lines need the
  result to show its changes since it opened.
- **A binary file's merge** (added 2026-12-24; IntelliJ merges binary files by a side chosen too, a
  claim, from memory): Merge… opens the merge window on both sides as a binary file's diff shows
  them (`BinaryDiff`: an image's compared side by side, by swipe, onion skin or difference; another's,
  each side's name and size), with Accept Left, Accept Right and Cancel. No Apply: there's no result to
  edit. It used to say only that the file is binary. `git.mergeRevisions` gives the sides' bytes in
  base64, swapped during a rebase as a text's are.
- **Changed 2026-11-09:** the Git menu's Continue Rebase, Abort Rebase and Abort Merge, Resolve
  Conflicts… shown only with conflicts, and committing a merge from the Commit window are done,
  see "Committing a merge, and the Git menu's merge and rebase actions".

## Updating the project (2026-11-09)

Ido, 2026-11-09 ("do 1-3", the third being Update Project, then "Update first, conflicts next"):
IntelliJ's Update Project, without its Conflicts dialog, which comes next. Its words and behaviour
are from its source (`GitUpdateProcess`, `GitMergeUpdater`, `GitRebaseUpdater`,
`GitPreservingProcess`, `GitUpdateOptionsPanel`, `UpdateOptionsDialog`, `PushController`,
`GitBundle.properties`, `VcsBundle.properties`, `DvcsBundle.properties`, `VcsActions.xml`).

- **Where it starts:** Git → Update Project…, after Push…, as IntelliJ's Git menu; Ctrl+T (Cmd+T
  on macOS), IntelliJ's default. The keymaps follow IntelliJ's: Visual Studio's Ctrl+Alt+W (macOS:
  Cmd+Alt+W); none in Eclipse's and Sublime Text's, which remove it. VS Code's keymap has none
  either: its Ctrl+T is Go to Symbol in Workspace (Cerebro's choice, open to change). And the Push
  dialog's banner, when the remote has diverged, has IntelliJ's Update project…, which closes the
  dialog and updates.
- **The dialog,** IntelliJ's "Update Project": Merge, Rebase or Branch Default (the setting's value to start with;
  the choice is kept), with Don't show again. After that, it updates with the setting's method
  without asking, until Version Control → "Show options before update" is ticked again (IntelliJ's
  Show options before: Update, on its Confirmation page).
- **Settings,** IntelliJ's, with its defaults: Version Control → Git's "Update method" (Merge,
  Rebase, or since 2026-12-24 Branch Default: as git pulls the branch, by its
  `branch.<name>.rebase`, else `pull.rebase`, else a merge) and "Clean working tree using" (Shelve, or
  Stash). Global, as Use credential helper is (Cerebro's choice, open to change: IntelliJ keeps
  them by project).
- **What it does,** as IntelliJ's `GitUpdateProcess`, in the host (`update.ts`):
  - it won't start during a merge or a rebase, or with files unmerged; nor in a detached HEAD; on a
    branch with no upstream it asks for one (below);
  - it fetches the upstream's remote, all of it, as IntelliJ's, with the same login as Push (see
    "Logging in to remotes"); with nothing new upstream, it stops there;
  - local changes in the way are saved first under IntelliJ's message ("Uncommitted changes before
    Update at {date}") and put back after: for a rebase, any; for a merge, when the index has
    changes, or a file changed here was changed upstream too (IntelliJ's `isSaveNeeded`). Untracked
    files stay where they are. A rebase with local changes tries a fast-forward first, which saves
    nothing (IntelliJ's `tryFastForwardMergeForRebaseUpdaters`);
  - then `git merge --no-stat -v @{upstream}`, or `git rebase @{upstream}`;
  - when git won't start it (untracked files in the way, say), what was saved is put back, and the
    error is git's.
    Measured on real git (`packages/host/test/update.test.ts`). It's recorded in the Local History, as
    other git changes are.
- **Updating…** on the status bar while it runs, as IntelliJ's; Update Project can't start another
  meanwhile.
- **How it went,** in IntelliJ's words: "2 files updated in 1 commit", with View Commits (below);
  "Nothing to update"; "Cannot update" with why ("You have unfinished merge. These
  conflicts must be resolved before update.", and its rebase's and unmerged files' words, "main has
  no tracked branch" where there's no remote branch to choose); "Cannot Update: No Current Branch"; "Update failed" with git's words. When
  saved changes didn't go back over the update: "Local changes were not restored", "Before update
  your uncommitted changes were saved to shelf." (or stash), with View saved changes…, which shows
  the Commit window's Shelf or Stash tab. Errors stay, as IntelliJ's sticky balloons.
- **Conflicts** (changed 2026-11-09: the Conflicts dialog is here, see "Merge conflicts"): as
  IntelliJ's `GitConflictResolver`, the Conflicts dialog shows, saying "Merge conflicts detected.
  Resolve them before continuing update." (or "…continuing rebase."). Once no file is left in
  conflict, the update goes on: a merge is committed with git's message, a rebase continued, to
  its next stop or its end, and what was saved is put back. Closed with files left, the merge or
  rebase stays under way and what was saved stays saved: "Cannot complete update" (a rebase's:
  "Cannot continue rebase", with IntelliJ's words on continuing or aborting it), "There are
  pending unresolved conflicts.", with Resolve…, which shows the dialog again; as IntelliJ's, the
  update doesn't go on from there. Before, this entry gave the dialog's words as the
  notification's: IntelliJ's source has them as the dialog's.
- **View Commits** (added 2026-11-11), after an update, and View commits after a pull or a merge
  committed (not --squash or --no-commit, as IntelliJ's `GitMergeAction`, which offers it only
  then): the Git tool window shown, its Log's commits those from HEAD before to HEAD after (git's
  `before..after`, IntelliJ's `HashRange` and `VcsLogRangeFilter`). In the Branch filter, the Text,
  User and Date filters cleared, the Paths filter kept, as IntelliJ's tab for it has its Log's paths
  alone. IntelliJ opens a Log tab of its own for each, by itself unless Advanced Settings say not
  (`git.update.info.auto.open.enabled`); here the one Log shows it, when asked (Claude's choice, open
  to change: a second Log is a tab beside it, not here yet).
- **Reset to the Remote Branch** (added 2026-12-24), the dialog's left button, for a branch rewritten
  on its remote: the upstream's remote is fetched and the branch put where the upstream is. When it
  has commits the upstream hasn't, they're listed first and it asks, as they'd be lost; if HEAD moves
  while it asks, it asks again. Local changes are kept, saved and put back only where they're in the
  way (`git reset --keep`, then as Smart Reset). The details are Claude's, open to change; Don't show
  again went from the dialog's foot to under the two ways to update, to make room.
- **Choose Upstream Branch** (added 2026-12-24), on a branch with no tracked branch, as IntelliJ's
  (that it asks; its look and words are Claude's): the remote branch to update from, suggested as
  it's typed, and Set as the tracked branch. It starts with the remote branch of the same name, else
  main or master. Tracking is ticked to start with only for the same name's: a side branch updated
  from main shouldn't push there from then on. It's set once the fetch has gone through. Reset to
  the Remote Branch asks it too. Claude's choices, open to change.
- **Not yet:** the warning before rebasing published commits, and several repositories at once. (Unshelving a
  hunk whose lines moved, left out before, applies since 2026-11-13: decision "The shelf and the stash".)

## Reformat Code (2026-11-04)

After File Structure, IntelliJ's Reformat Code (Ido: "do them all"). Claude's choices, open to
change.

- **The file, or the selection, as IntelliJ's:** Ctrl+Alt+L formats the whole file when nothing is
  selected, and the selected text when something is. It's one change, which undo takes back as one
  ("Reformat Code" in Local History). If the text changes before the server answers, the answer is
  dropped.
- **A hint at the caret, in IntelliJ's words** (from its source): "Formatted 3 lines"
  (`hint.text.formatted.line`), or "No lines changed: content is already properly formatted". It
  is Rename's hint, now in its own module (`hint.ts`) for both. The count is of the lines the
  changes touch, as they are after formatting. That's a claim: IntelliJ counts the lines of its
  diff.
- **From the file's language server** (`lsp.format`, LSP's `textDocument/formatting` and
  `rangeFormatting`), with the Code Style's indent (changed 2026-11-08: it was the tab size, in
  spaces; see "Code Style: the indent"). Measured:
  - TypeScript 7 formats whole files and ranges, as does YAML's server.
  - bash-language-server formats whole files only, through shfmt; with no shfmt on the PATH, it
    answers with no edits, so the hint says the file's already formatted. The installer brings one
    (2026-12-22, decision "Formatters with the installer").
  - basedpyright doesn't format: the hint says "Its language server doesn't format it." Ruff does,
    with the installer (2026-12-22).
  - A server that formats only whole files, given a selection: "Its language server formats only
    whole files: select nothing to format all of it."
  - Cerebro's own server now formats JSON, CSS (with SCSS and Less) and HTML, whole or a range,
    through Microsoft's libraries.
- **Each keymap's keys,** from IntelliJ's files (`ReformatCode`) and VS Code's documentation of
  its default keys (Format Document, Format Selection):
  - IntelliJ IDEA: Ctrl+Alt+L; on macOS, Cmd+Alt+L. Emacs: none (IntelliJ's Emacs keymap removes
    it).
  - VS Code: Shift+Alt+F on Windows and macOS, Ctrl+Shift+I on Linux, and Ctrl+K Ctrl+F (Cmd+K
    Cmd+F on macOS) for the selection.
  - Eclipse: Ctrl+Shift+F (and Ctrl+Alt+L); on macOS, Cmd+Shift+F.
  - NetBeans: Alt+Shift+F.
  - Visual Studio: Ctrl+K Ctrl+D and Ctrl+K Ctrl+F, with their one-Ctrl forms and Ctrl+Alt+Enter;
    on macOS, the same with Cmd.
- **Not yet:**
  - IntelliJ's Reformat File dialog (optimize imports, rearrange), and formatting as one types.
    Formatting on save: see "Actions on Save".
  - Prettier: a plugin, later (backlog).

## File Structure (2026-11-04)

After Rename, IntelliJ's File Structure (Ido: "do them all"). Claude's choices, open to change.

- **A popup, as IntelliJ's:** Ctrl+F12 lists the file's symbols as a tree, titled with the
  file's name, the innermost symbol holding the caret highlighted. Typing narrows it to the
  symbols whose names match and what they're in, the first match highlighted; Enter goes to the
  symbol's name. It's the popups' search field over a list (`ui-popup`), its items now indented by
  their depth (19px a level, as the Project tree, measured from WebStorm), and its `initial` item
  now chosen from the items for each query as well.
- **Each symbol's icon is its letter in a circle** (C for a class, m for a method, f for a
  function or field...), drawn in the text's colour: IntelliJ's are coloured badges (a claim: not
  measured).
- **From the file's language server** (`lsp.structure`, LSP's `textDocument/documentSymbol`, which
  the gutter markers already ask). Measured:
  - TypeScript 7 and basedpyright nest their symbols, with no detail (no signature) to show after
    a name. TypeScript's lists an imported name too, as a variable; IntelliJ's leaves imports out.
  - bash-language-server answers flat (SymbolInformation), each with the function it's in: the
    host nests them by their ranges, so a function's `local` variables are in it. The gutter
    markers get them nested too.
  - Cerebro's own server for JSON, CSS and HTML now answers it, through Microsoft's libraries: a
    JSON file's keys and an HTML file's elements, nested, and a style sheet's rules (not the
    custom properties in them).
  - With no server's answer in time, the popup says so: "No language server answered".
- **Each keymap's keys,** from IntelliJ's files (`FileStructurePopup`) and VS Code's sheets (Go to
  Symbol in Editor):
  - Ctrl+F12: IntelliJ IDEA, Emacs. Cmd+F12: IntelliJ IDEA (macOS), IntelliJ IDEA Classic.
  - VS Code: Ctrl+Shift+O; on macOS, Cmd+Shift+O.
  - Eclipse: Ctrl+F3 and Ctrl+O; on macOS, Cmd+O.
  - NetBeans: Ctrl+F12 and Ctrl+Shift+F12. Sublime Text: Ctrl+R; on macOS, Cmd+R.
  - Visual Studio (both): Alt+\.
  - macOS System Shortcuts: Cmd+Shift+7 and Cmd+F12.
- **Inherited members and changed symbols' colours** came later: decision "The Structure tool
  window". Fields shown or not, and sorting by name, are that window's alone.

## Rename (2026-11-04)

After Parameter Info, IntelliJ's Rename (Ido: "do them all", to Rename, File Structure, Reformat
Code and folding). Claude's choices, open to change.

- **In place, as IntelliJ's:** Shift+F6 boxes the name at the caret and selects it, and the new
  one is typed over it. Enter, or the caret leaving the box, renames it everywhere; Escape puts it
  back. The box is in the accent colour (a claim: IntelliJ's isn't measured). Where there's nothing
  to rename, a hint at the caret says why: IntelliJ's words ("Cannot perform refactoring. Caret
  should be positioned at the name of element to be refactored."), or the server's ("You cannot
  rename this element.", TypeScript's).
- **The file's other uses change as it's typed** (added 2026-12-24), as IntelliJ's: those the
  language server gives as the symbol's in the file (`lsp.highlights`, the usages shown at the
  caret), where they're the name as it's written. Other files' change once it's entered. All are put
  back before the server is asked to rename, so its edits are of the text as it was.
- **One change, undone as one:** the typing in the box isn't kept in the undo history. The name is
  put back, and the server's edits are made in each file's document as one edit, as Replace in
  Files does. They're saved, labelled "Rename" in the Local History.
- **Undone in every file** (added 2026-12-23; `shared-edits.tsx`): Undo in any of the files, where the
  rename is the next to undo, asks "Undo Rename in 3 files?": All Files, or This File Only, as
  it did before; Redo the same. In a file first opened since, too, which had nothing to undo. A file
  changed since keeps its text, and the dialog counts those. They're saved, "Undo Rename" in the
  Local History. Replace All's in Find in Files is undone so too. IntelliJ asks as well (from memory, a
  claim); This File Only and leaving out the changed files are Claude's, open to change. A file's
  move isn't one of these: its imports are undone a file at a time, as undo doesn't move it back.
- **The files are saved before the server is asked:** it reads the files not open in it from disk,
  so a file with unsaved edits would get edits in the wrong places.
- **From the file's language server** (`lsp.renaming` and `lsp.rename`, LSP's
  `textDocument/prepareRename` and `textDocument/rename`). Measured:
  - TypeScript 7 gives the name's range and the name. Renaming an imported function where it's
    used gave the import an alias (`tally as count`), VS Code's default; with
    `preferences.useAliasesForRenames` off, which Cerebro now gives it when it asks for its
    settings (`workspace/configuration`), it renames the function where it's defined too.
  - basedpyright gives the range alone, and its edits per version of a file (`documentChanges`),
    which the host takes as well.
  - bash-language-server renames in the scripts that source the function's, one never opened too.
  - Cerebro's own server for JSON, CSS and HTML now renames style sheets' names (custom
    properties, variables) through Microsoft's CSS library. HTML's library renames only a tag's
    pair, without saying where first, so HTML is left out.
  - An edit that makes, moves or deletes a file isn't made: none of these servers gave one.
- **Each keymap's keys,** from IntelliJ's files (`RenameElement`) and VS Code's sheets (Rename
  Symbol):
  - Shift+F6: IntelliJ IDEA and its macOS keymaps, Emacs, Sublime Text (both), Eclipse (macOS).
  - VS Code (both): F2. Eclipse: Alt+Shift+R. NetBeans: Ctrl+R.
  - Visual Studio: Ctrl+R R and Ctrl+R Ctrl+R; on macOS, Cmd+R R and Cmd+R Cmd+R.
  - macOS System Shortcuts: Cmd+Alt+R and Shift+F6.
- **Next and Previous Highlighted Error are in the keymaps now** (`GotoNextError`,
  `GotoPreviousError`). They were F2 and Shift+F2 in every keymap, which would have taken VS
  Code's F2 from Rename. VS Code's are F8 and Shift+F8 (its sheets). The others' are their files':
  - Eclipse: none, and Shift+F1. Eclipse (macOS): Cmd+. and Cmd+Shift+. (written Cmd+Shift+>).
  - Emacs: F2 and Ctrl+X `, with Shift for the previous one.
  - NetBeans: F2 and Ctrl+.; Shift+F2 and Ctrl+,.
  - Visual Studio (both): Alt+PageDown and Alt+PageUp.
  - macOS System Shortcuts: Ctrl+, and F2; Ctrl+Shift+, (written Ctrl+Shift+<) and Shift+F2.
  - Sublime Text (both): none.
- **Not yet:**
  - Renaming files, and IntelliJ's Rename dialog (Shift+F6 again), with its options for comments
    and strings.

## Gutter markers: what a member implements or overrides (2026-10-28)

From Ido, with a screenshot of IntelliJ: the icons between the line numbers and the text that go to
the interface member or super method; first put in the backlog, then asked for ("Do phase 3 now
too"), with arrows both ways (his choice).

- **Worked out from what the servers offer,** as neither TypeScript 7's server nor basedpyright
  offers the type hierarchy request (measured: neither lists `typeHierarchyProvider` in its
  `initialize` answer); both answer `documentSymbol` and `implementation` (measured). The host
  does it (`lsp.markers`, `packages/host/src/markers.ts`), for a whole file at once:
  - **Down** (is implemented, is overridden): each type's and member's implementations, from the
    server, but itself (both servers include it, measured).
  - **Up** (implements, overrides): the names in a type's header (after `extends`/`implements`, or
    in Python's parentheses), each taken to its definition; a member of the nearest base with the
    member's name is the one. By name, as both languages override. Bases are followed up to 8 deep
    (a claim), each once.
  - "Implements" when the base is an interface or the member there is abstract (`abstract`, or
    Python's `@abstractmethod`); "overrides" otherwise. Likewise down.
  - Files the bases are in are read from disk, or taken as the server has them when open.
- **Asked as a file opens, and 500 ms after an edit** (a claim: typing isn't held up); waited for
  up to 30 s (a claim: a server still loading its project). An answer for text since edited is
  dropped; what's shown moves with edits.
- **IntelliJ's own icons** (`platform/icons/src/expui/gutter`, Apache 2.0): their shapes, their
  colours as theme tokens, dark and light from its files. In the 42px WebStorm leaves after the
  numbers (measured before); where in it is a claim.
- **A click goes there;** several places offer a list to choose from. Its titles ("Implementations
  of", "Super methods of") are a claim, not measured.
- **Its tooltip names where it goes** (added 2026-11-01), after IntelliJ's "Implements method in
  Shape": "Implements area in Shape", "area is implemented in Circle, Square". The types are the
  bases' names going up, and going down the type each target is, or is a member of, from its file's
  symbols. The words are a claim, not measured.
- **Not yet:** shell scripts (bash-language-server offers neither request, measured).
- **Rejected:** matching by name across the project, as the index does: it can't tell which `run`
  is meant, which is why the servers are asked.

## Usages at the caret, and links with Ctrl held (2026-10-28)

From Ido, with screenshots of IntelliJ: the symbol at the caret highlighted wherever it is in the
file, by its references, not its text ("extraProps is only highlighted under the same function
scope"); and with Ctrl or Cmd held, a word that has a definition shown as clickable, in another
colour and underlined.

- **The language server's document highlights** (`textDocument/documentHighlight`), asked through
  the host (`lsp.highlights`) once the caret has stayed for 100 ms (a claim: unnoticed). All three
  servers offer them (measured: each one's `initialize` answer), and each tells apart two variables
  of one name in two functions (host tests against the real servers). A server's write (LSP's kind
  3: assigned, declared with a value) is drawn apart from a read, as IntelliJ's.
- **Drawn as a layer beneath the selection,** as the caret's line is, so a selection over a usage
  shows. An answer for a place the caret has left, or for text since edited, is dropped; what's
  drawn moves with edits until the next answer.
- **IntelliJ's colours,** from its schemes' `IDENTIFIER_UNDER_CARET_ATTRIBUTES` and
  `WRITE_IDENTIFIER_UNDER_CARET_ATTRIBUTES`: Islands Dark (`IslandSchemeDark.xml`) `#373b39` and
  `#402f33`; Light (`expUI_lightScheme.xml`, the Islands Light editor scheme) `#edebfc` and
  `#fce8f4`.
- **The link:** with Ctrl or Cmd held (either, as Ctrl+click and Cmd+click already go to a
  definition; since 2026-11-16, Go to Declaration's mouse shortcut's modifiers, decision "Mouse
  shortcuts in the keymaps"), the word under the pointer, when it has a definition: the language server's, or a
  name match in the index when no server answers. In `CTRL_CLICKABLE`'s colour, underlined:
  `#548af7` dark, `#006dcc` light. Only while the pointer is over the word, not beside it at its
  line's end. Pressing Ctrl with the pointer still shows it too.
- **A web address is one too** (added 2026-12-23, for WebStorm parity, Claude's choice, open to
  change): in a comment, a string or a Markdown link, the whole of it is a link with Ctrl held, and
  Go to Declaration (its click, Ctrl+B, the menu's) opens it in the system's browser. That WebStorm
  does so is a claim. The sentence's punctuation after it isn't in it, nor a bracket opened before
  it; in a template, it ends where something's put in (`https://a.dev/${page}`), and that is a word
  of its own. `http` and `https` only, as `shell.browse` opens. In a diff, on the lines of the file as it is.
- **Their marks on the scrollbar** (added 2026-11-01), as IntelliJ's error stripe: one per usage,
  over the scrollbar's band, written apart from read, always shown (not only with the thumb). From
  IntelliJ's source (`EditorMarkupModelImpl`): where the usage is in the whole text, scaled to the
  scroll area's height when the text is taller than it, else beside its line; 2px high
  (`ERROR_STRIPE_MARK_MIN_HEIGHT`'s default). Colours from the same attributes'
  `ERROR_STRIPE_COLOR`: Islands Dark `#5b786a` and `#ba6387`, Light `#d0a1ff` and `#f0a8d2`.
  IntelliJ's stripe is 14px beside its thumb. Cerebro's thumb is drawn over the content, so the
  marks sit in the thumb's band (10px, 2px from the edge), under it. That's a claim, open to
  change.
- **Clicking a mark puts the caret on its usage** (added 2026-11-01), as clicking IntelliJ's error
  stripe goes to its mark. A mark takes the click 2px above and below it too, since it's 2px high
  (a claim; IntelliJ's own reach wasn't measured). The scrollbar's track is drawn over the marks,
  so `ui-scrollbar` gives a press on a track to what's under it marked `data-scrollbar-through`;
  over the thumb, a press drags it.
- **The lines under the pointer on the scrollbar** (added 2026-11-16), as IntelliJ's "Show code
  lens on scrollbar hover", on by default. From its source (`EditorMarkupModelImpl`'s
  `showToolTipByMouseMove` and `EditorFragmentRenderer`): over a line the editor doesn't show, the
  lines from 5 above it to 5 below (`PREVIEW_LINES`), 10 at most, highlighted, with their numbers,
  left of the bar at the pointer's height. It shows 300 ms after the pointer gets there, where the
  pointer is then, and follows it at once after; gone as the pointer leaves the bar or comes over a
  line that shows, at a key, an edit or a scroll. `ui-scrollbar` tells the scroll area where the
  pointer is on its vertical bar (a `scrollbar-hover` event), since its bar is drawn over the page.
  Its frame is the tooltips' border colour, not IntelliJ's `CODE_LENS_BORDER_COLOR` (a claim, not
  measured; open to change).
- **Over a line that shows, the marks' tooltips** (added 2026-11-16), as IntelliJ's (the same
  `showToolTipByMouseMove`, read from its source): those of the marks within 4px of the pointer
  (twice a mark's least height, `getNearestHighlighters`), each text once, the worst first, then by
  text (`DaemonTooltipRendererProvider`), one a row with a line between, left of the bar at the
  nearest mark's middle, at once. A usage's is its line, trimmed, its first 140 characters and
  "..." when longer (`getLineTextErrorStripeTooltip`, which IntelliJ's identifier highlighting
  gives each usage); a problem's, its message. Gone as the pointer leaves the marks or the bar, at
  a key, an edit or a scroll. It looks as the app's tooltips; the shadow and padding are Claude's
  (open to change).
- **The problems' messages in that preview** (added 2026-11-16), at their lines' ends, as
  IntelliJ's `EditorFragmentRenderer` draws its marks' descriptions (read from its source): on one
  line, 9px after the line's text, 6px inside, the next 6px after it, in the order they start;
  rounded, the text 80% of the editor's, in the warning notification's background (Islands'
  `Notification.ToolWindow.warningBackground`: `#44321d` dark, `#fff6e9` light) with IntelliJ's
  grey border (`#c8c8c8` dark, `#808080` light). A usage says nothing there: its tooltip has no
  description in IntelliJ. The label's height and corner are a claim (IntelliJ's is the line's
  height less 2px, its arc 6px).
  (IntelliJ's gutter icons came next: "Gutter markers".)

## Scrollbars over the content (2026-10-27)

Ido: "in intellij the scrollbar are transparent over the window and don't take their own space, so
if text/code is under the scrollbar it's visible. Can we do that too?"

- **Cerebro draws its own thumbs** (`@cerebro-ide/ui-scrollbar`): the browser's scrollbars are
  hidden (`scrollbar-width: none`), and one layer over the page draws the thumbs of the scroll
  areas under the pointer, and of an area while it scrolls, fading out a second after. Thumbs can
  be dragged. It finds scroll areas itself, so no package wires anything, and it reaches shadow
  roots (the editor's) once the pointer or the focus has been in them. A shadow root hides its own
  scrollbars (the editor's theme does).
- **As IntelliJ's (its source, `intellij-community`):** on Windows and Linux a transparent bar's
  thumb is 10px and keeps its width under the pointer, only less transparent
  (`DefaultScrollBarUI`); on macOS it's rounded (`ScrollBarPainter`), and widens from 11px to 14px
  while hovered when scroll bars show only while scrolling (`MacScrollBarUI`). Cerebro's: 10px,
  rounded, 2px from the edge, the same width under the pointer (Ido saw only the colour change in
  his macOS screenshots). Colours: Islands Dark's (`ManyIslandsDark.theme.json`, `#808080` at 35%,
  55% hovered); Islands Light sets none, so IntelliJ's defaults (`#737373` at 20%, 28%). Showing on
  hover and fading after a scroll is Claude's choice, open to change.
- **Under the pointer, a thumb brightens over 125ms, and fades back over 125ms off it, without a
  pause** (2026-10-29). 125ms is IntelliJ's (`ScrollBarPainter`'s `TwoWayAnimator`: 11 frames over
  125ms each way), which also pauses first, 150ms in and 300ms out. Ido compared WebStorm 2024 on
  Windows with 2026 on macOS, tried the pauses, and dropped them: "I don't want a delay".
- **Thumbs avoid obstacles** (changed 2026-10-28; Ido, with screenshots of IntelliJ: "they don't
  take the entire available space, they avoid obstacles"). A thumb moves along a track that stops
  14px short of the other bar when the area scrolls both ways (12px for that bar, 2px between), so
  the two never meet in the corner. It also stops short of anything in the area marked
  `data-scrollbar-obstacle` that overlaps the bar, at the track's end nearer to it. The editors
  mark their gutters, so the horizontal bar starts after them. A toolbar over an area's top would
  start the vertical bar below it; the editor's find bar is above its scroll area, so it already
  does. Before, both bars ran along the whole edge and crossed in the corner. A standing rule in
  `.claude/rules/ui.md`.
- **Measured:** before, the editor and the Project tree gave 12px to their scrollbar; now 0 (e2e
  test "draws scrollbars over the content").
- **Rejected: Chromium's overlay scrollbars** (`--enable-features=OverlayScrollbar`). Measured in
  Cerebro's Electron: they take no room only without `::-webkit-scrollbar` styles, and then draw
  a track and arrow buttons and didn't fade in 3 seconds; `scrollbar-color` colours them but keeps
  the arrows and never hides them.
- **The track** (added 2026-10-28, Ido chose it from the list of what was left): pressing a bar's
  track scrolls a page (what the area shows) towards the press. The page's size is Claude's
  choice, open to change. **Changed 2026-10-29:** the track is never drawn, and over it and the
  thumb the cursor is the arrow, even over text, which shows the bar is there (Ido). It was drawn
  faintly under the pointer, in the colour `ScrollBarPainter` gives a hovered track on a
  transparent bar (`#808080` at 10%). IntelliJ shows it only on trees, not on the editor or
  previews (Ido); Cerebro shows it nowhere, to be consistent, and because it went over the
  islands' rounded corners.
- **Each area's thumbs are in a layer of their own** (2026-10-28), added to the page when the area
  gets them. Before, all were in one layer, moved to the end of the page whenever an area got
  thumbs: a thumb fading out under a popup then came over it.
- **A press held on a track goes on paging** (added 2026-11-01), as IntelliJ's `DefaultScrollBarUI`
  does (its source): after 300 ms, then every 60 ms, until the thumb reaches the pointer or the area
  its end. Moving the held pointer past the thumb again starts it again after the pause.
- **A middle-button press on a track** (added 2026-11-16) moves the thumb there, its middle at the
  pointer, and drags it from there while held, as IntelliJ's (`DefaultScrollBarUI.mousePressed`,
  `isAbsolutePositioning`, read from its source). The right button does nothing on a bar, as
  IntelliJ's. `installScrollbars` is told whether it's macOS (`mac`).
- **On macOS, a press on a track jumps or pages as the system says** (changed 2026-11-17, Ido,
  comparing IntelliJ on macOS): System Settings → Appearance, "Click in the scroll bar to": "Jump
  to the spot that's clicked" moves the thumb there and drags it, with whichever button; else it
  pages, the middle button too. As IntelliJ's `MacScrollBarUI`, which reads the system's
  `AppleScrollerPagingBehavior` (read from its source). The app reads it for the page
  (`systemPreferences.getUserDefault`), and the page asks at the start and each time the window
  gets the focus, so a change made in System Settings shows once back (Claude's choice, open to
  change: IntelliJ listens for the system's notice). Before, the page couldn't read it, and a press
  on macOS always paged.
- **Not built:** the macOS widening (2026-12-25; Claude's, open to change): Ido saw only the colour
  change in his own macOS screenshots, as Cerebro's does.

## Window buttons in full screen on macOS (2026-10-27)

Ido: "it's always visible in intellij, it's us that drop them in full screen mode, and we
shouldn't". In full screen, macOS hides the traffic lights until the pointer reaches the top of the
screen, which left the room kept for them empty.

- **Real buttons, made by AppKit, put in the window where the traffic lights were** (changed
  2026-10-27, from buttons drawn in the page), as JetBrains Runtime does for IntelliJ (`setWindowFullScreenControls` in
  `AWTWindow.m`, on in the new UI through `apple.awt.newFullScreenControls`): close, minimize and
  zoom from `[NSWindow standardWindowButton:forStyleMask:]`, in a view in the window's frame view,
  over its content (changed 2026-11-04: they were in the content view, where clicks never reached
  them; see below).
  Until the pointer is over them they're three 12px grey circles; under it, close and zoom show as
  themselves, minimize staying grey (it does nothing in full screen). The grey is the theme's
  `MainWindow.FullScreeControl.Background` (Islands: `#575A5C` dark, `#7A7B80` light), sent by the
  page with its other window colours. The copies macOS shows when the menu bar slides down are
  hidden, as JetBrains Runtime hides them, so they don't show twice.
- **Why it changed:** the first version drew the buttons in the page, and Ido: "it's very obvious
  that you're faking the buttons. they don't keep the same size, and they loose builtin os
  functionality, such as hovering the fullscreen button doesn't show the layout options". Real
  buttons are macOS's own, with its size and behaviour.
- **A native module of Cerebro's own** (`packages/app/native/fullscreen.m`, Objective-C over
  Node-API), since Electron has no option for it: it leaves the buttons to macOS in full screen
  (`native_window_mac.mm`). The main process loads it (`packages/app/src/fullscreen.ts`) and gives
  it the window's `getNativeWindowHandle()` as it enters and leaves full screen. Built on macOS by
  one `clang` call (`packages/app/scripts/native.mjs`, run by the app's build), against the running
  Node's headers: Node-API is the same in Electron. No new dependency; rejected: node-gyp (a
  dependency for one file) and an FFI such as koffi (84 MB, with an install script). Claude's
  choice, open to change.
- **Measured on CI's macOS** (the end-to-end test): the buttons are AppKit's own
  (`_NSThemeCloseWidget`, `_NSThemeWidget`, `_NSThemeZoomWidget`), 14×14, 23px apart, the first at
  (14, 13), where the traffic lights sit out of full screen. **Claims, not measured:** that the green button keeps its
  window-layout menu under the pointer (it's the same AppKit button; JetBrains Runtime relies on
  it), and how they look; Ido to check on his Mac.
- **Why they moved to the frame view (2026-11-04):** Ido: "trying to use them to get out of it or
  to close the app does nothing", with "Window move completed without beginning" in the log for
  each click. Chromium's content view answers no hit test in the page's draggable regions
  (`-[BridgedContentView hitTest:]` returns nil for them, in `bridged_content_view.mm`), and the
  toolbar under the buttons is one: the click went to the frame view, which made it a window drag
  (`cr_mouseDownOnFrameView:`), and a full-screen window can't move. The frame view asks its own
  subviews first. The e2e test now checks that a hit test at the buttons' middle, as AppKit finds
  a click's view, reaches them; the click itself is still Ido's to check on his Mac.
- **Leaving full screen** (changed 2026-11-04). Ido, once the buttons took clicks (#128): leaving
  full screen left "the transparent window, that's the app". **Measured on CI's macOS:** after
  leaving, by `setFullScreen(false)` or the green button, the window's frame view was hidden. The
  cause, from Electron's source and measured: as leaving starts, Electron hides "the window's close
  button's superview's superview", taking it for the title bar's container, and shows it again
  once leaving is done (`window_buttons_proxy.mm`, `NotifyWindowWillLeaveFullScreen`). While ours
  are in the window, AppKit gives ours as the window's close button (measured: `theWindows`), so
  Electron hid our view's superview, the frame view; by the time it showed the container again,
  ours were gone and it showed the real one's, leaving the frame view hidden. **Now** the buttons
  sit in a row inside their view, so what Electron hides is their own view: they hide as leaving
  starts, as JetBrains Runtime hides its own (`windowWillExitFullScreen:`). The module also hides
  them and gives macOS's copies back to the menu bar's window as leaving starts, as JetBrains
  Runtime does, watching for `NSWindowWillExitFullScreenNotification` itself, since Electron has no
  "will leave" event. The e2e test leaves full screen both ways and checks the window shows as
  before (visible, opaque, its content and frame views not hidden).
- **Not yet:** the Welcome window in full screen has them too, over no toolbar.

## The window's colours follow the theme (2026-10-27)

Ido: "have you already noticed that the windows min/max/close buttons don't play nicely with light
mode?"

- **The page sends its theme's frame and text colours** to the main process when the theme changes
  (`window.cerebro.setColours`, `packages/app/src/colours.ts`), which sets the window's background
  and, on Windows and Linux, the title bar overlay's colours (Electron's `setTitleBarOverlay`).
  macOS draws its own traffic lights. Only `#rrggbb` colours are taken.
- **Measured:** the e2e test "draws the window controls in the theme's colours" sees the overlay set
  to the light theme's colours, then the dark theme's.

## Tabs that don't fit (2026-10-27)

Ido's report (2026-10-26, with screenshots of IntelliJ): with more tabs than room, editor tabs were
squeezed ("pack…") and the rest couldn't be reached.

- **The strip scrolls; tabs keep their width,** as IntelliJ's single row of tabs. The active tab is
  scrolled into view whenever it changes, with a little of the next tab showing past the cut edge;
  the mouse wheel scrolls the strip sideways. Rejected: squeezing tabs (what was there), and wrapping
  them onto several rows (IntelliJ's other option, not its default).
- **A cut edge fades** (a 32-pixel `mask-image` gradient), at the start, the end, or both.
- **No scrollbar over the tabs** (Ido, 2026-10-27: "No scrollbar on the tabs! But mouse event should
  still work"): a strip is marked `data-scrollbar="none"`, which `ui-scrollbar` leaves without
  thumbs; the wheel still scrolls it. The middle button's mousedown is cancelled in a strip, so it
  closes a tab rather than starting Chromium's autoscroll on Windows (a claim, from a Windows-only
  e2e failure).
- **A chevron after the tabs, shown only while some are hidden, lists every tab:** its icon, its
  name, and a close button shown on hover, the active one highlighted; typing filters it, as every
  popup. It's the `ui-popup` picker, which gained an item close button for it, so `ui-layout` now
  depends on `ui-popup` (both Cerebro's own packages).
- **For any tab bar:** `TabOverflow`, `watchOverflow`, `overflowClasses` and `MoreTabs` in
  `ui-layout` take a strip and its tabs; the editor uses them first, the Terminal tool window's tabs
  when it holds several terminals (backlog).
- **Editor tabs show the file's icon**, as IntelliJ's: the playground passes it (a file, or a diff).
- These are Claude's choices, open to change. The fade's width and the peek (24 pixels) weren't
  measured from IntelliJ: claims, to check against it.

## Several terminals (2026-10-27)

Ido's request (2026-10-26, with a screenshot of IntelliJ's Terminal tool window): several terminals
in the Terminal tool window, as tabs, with a + button.

- **A worktree's shells are tabs in the tool window's header,** after its title, as IntelliJ's:
  "Local", "Local (2)", each numbered with the lowest number free (a claim about IntelliJ's
  numbering, not checked), each with a close button; the middle button closes one too. A + button
  opens another and gives it the keys. Tabs that don't fit scroll and are listed by the chevron
  (decision "Tabs that don't fit").
- **`ToolTabs` in `ui-layout`,** for any tool window: `ShellLayout` takes `tabs`, shown after the
  title, which then takes only its own width.
- **Each tab is its own process in the host** (key `shell:<worktree>:<n>`). The tabs are kept in
  the browser's storage by worktree, so after a reload they show the same processes; after a
  restart, new shells in the same tabs.
- **Closing the last tab hides the tool window,** as IntelliJ's; shown again, it has a new shell.
- **A shell that ends keeps its tab,** saying so, and Enter starts it again (decision "Terminals and
  the Claude tool window"). IntelliJ closes the tab instead; kept as decided until Ido says
  otherwise.
- **They look like IntelliJ's Terminal tabs** (Ido's screenshot, 2026-10-26): pills like the editor's,
  the active one outlined, a close button on every tab.
- **A tab's context menu has Rename Session and Close Tab** (added 2026-11-01). Rename Session
  asks for the name as IntelliJ's does ("Session name:", its `TerminalBundle` text), and the name
  is kept with the tabs. Closing a tab drops its name: a new tab with its number is "Local (n)"
  again. Close All Tabs and Close Other Tabs came with it on 2026-12-24, as the Find window's: runs of
  tests and scripts each leave a tab. IntelliJ's Move to Editor is left out.
- These are Claude's choices, open to change.
- **Find in a terminal** (added 2026-12-24), and a right-click menu: Copy, Paste, Find…, Clear Buffer.
  WebStorm's terminal has them, from memory, a claim. It's where tests and agents write the most, and
  its text could only be scrolled through. Claude's choices, open to change:
  - Ctrl+F (Cmd+F on macOS) opens a bar with Match Case, Words and Regex; what's found is marked, over
    lines it's wrapped on too, and in what's written since. It's the editor's Find, so a keymap gives
    both the same keys.
  - **It starts from the last match, and Enter goes back,** Shift+Enter on: the latest matters most
    there. As VS Code's terminal, from memory, a claim; the editor's goes the other way.
  - The bar is over the terminal's corner, not above it: a screen made less high would have its program
    draw it again.
  - **Outside macOS, Ctrl+F stays the program's** where a program has the whole screen (vim, less), and in
    an agent's session: Claude Code's keys are its own. Find is in the menu there. A shell loses
    Ctrl+F as one character forward, which the right arrow does too.
  - Clear Buffer forgets what's above the prompt. After the page is loaded again it's back, as the host
    keeps a process's recent output.
  - A program that takes the mouse has the right-click too, as before.
- **Not yet:** several Claude sessions (Ido: to design later); IntelliJ's dropdown for choosing a
  shell.

## Islands Dark and Islands Light (2026-10-27)

Ido's request (2026-10-26, with a screenshot of IntelliJ's Islands Light and its Settings): match
the light theme to it, name the themes as IntelliJ does, and choose them where IntelliJ does.

- **Names:** "Islands Dark" and "Islands Light" (the stored values stay `dark` and `light`).
  IntelliJ's plain Dark and Light, without islands: Ido, "MAYBE we'll do in the future".
- **Islands Light measured** from Ido's screenshot (a lossy WebP, so within a few units; sampled
  pixel by pixel in Chromium): the frame and stripes `#e8eaee`; tool windows white, as the editor
  (the light theme had them grey); dialogs `#f6f8fa`, so they have a token of their own,
  `--cerebro-dialog` (Islands Dark keeps its tool windows' colour there, not measured); a tree's
  selected row `#e8eaee`; a focused list's `#d0e0fd`; a selected stripe button `#d9d9e0`; the
  active tab `#e8eaee` outlined `#cbcdcf`; fields' borders `#d1d3d5`. Thin strokes (icons, muted
  text) can't be measured from it, antialiased at 2×: they keep IntelliJ's light palette, a claim.
  The accent stays `#3574f0`: the screenshot's buttons read `#3671e1`, likely its colour profile.
- **Chosen in Settings → Appearance → Theme, with "Sync with OS" beside it,** as IntelliJ's. Synced,
  the theme follows the system's light or dark appearance as it changes (`prefers-color-scheme`,
  which Electron takes from the system). Choosing a theme with View → Dark Theme turns syncing off.
  Settings gained `beside`: a setting shown on another's row.
- **Not in the editor's context menu any more:** it doesn't belong there, as Ido said of the theme
  outside Settings. View → Dark Theme and its shortcut stay.
- These are Claude's choices, open to change.
- **Not yet:** IntelliJ's gear beside Sync with OS (which themes to sync to), and its "Editor color
  scheme".

## Ready-made keymaps (2026-10-27)

Step 1 of the backlog's "Keymaps" (Ido: "Keymaps I want the most common in both macos and plain
(win/Linux) configuration, similar to intellij. That includes vscode and intellij own as step 1").

- **Four keymaps, chosen in Settings → Keymap,** as IntelliJ's list names them: IntelliJ IDEA,
  IntelliJ IDEA (macOS), VS Code, VS Code (macOS). The default is IntelliJ's for the system the app
  runs on, as in IntelliJ. Any of them can be chosen on any system, as in IntelliJ.
- **The keys are the sources' own,** for the commands Cerebro has (`playground/src/keymaps.ts`):
  - IntelliJ: its keymap files, `$default.xml` and `Mac OS X 10.5+.xml` (the macOS one takes
    `$default`'s keys with Ctrl and Cmd swapped, and overrides some: read in IntelliJ's source).
  - VS Code: its keyboard shortcut sheets for Windows and macOS. A command they don't name keeps
    IntelliJ's keys for the same system (Claude's choice, open to change).
  - Three keys differ from the earlier defaults, as IntelliJ's file has them: Group by Directory is
    Ctrl+Alt+P (not Ctrl+P), New File is New Scratch File's Ctrl+Alt+Shift+Insert (changed
    2026-11-14: they're New Scratch File's own now, decision "Scratch files"), and Dark Theme
    took Quick Switch Scheme's Ctrl+` (until 2026-12-24, when that one was added). The defaults stay, for commands no keymap names (a
    plugin's).
- **In `@cerebro-ide/commands`,** a keymap is a `KeymapPreset`: the keys of the commands it names,
  with explicit modifiers, and an optional parent for the rest. The bindings in effect are the
  user's, then the preset's (its own over its parent's), then the defaults of commands it doesn't
  name; the user's removals apply to all of them.
- **The editor's own actions follow the keymap:** go to definition, find usages, Find and Replace
  run in CodeMirror, which now takes their keys as a prop (`keys`), read reactively. In VS Code's
  keymaps they are F12, Shift+F12, Ctrl+F (Cmd+F) and Ctrl+H (Cmd+Alt+F).
- **VS Code's Linux keys on Linux** (added 2026-11-01): the VS Code keymap is for Windows and
  Linux, and on Linux it takes where VS Code's Linux sheet (`keyboard-shortcuts-linux.pdf`) differs
  from its Windows one, for Cerebro's commands. Go Back is Ctrl+Alt+- and Go Forward Ctrl+Shift+-,
  not Alt+Left and Alt+Right. Close Editor is Ctrl+W only, without Ctrl+F4. Save All is Ctrl+S only,
  without Ctrl+K S, which that sheet doesn't list.
- **IntelliJ's other keymaps** (added 2026-11-01, the backlog's rest of "Keymaps"): Eclipse,
  Eclipse (macOS), Emacs, IntelliJ IDEA Classic (macOS), macOS System Shortcuts, NetBeans, Sublime
  Text, Sublime Text (macOS), Visual Studio and Visual Studio (macOS), named as IntelliJ's Settings
  names them (`DefaultKeymap.kt`), all listed by name.
  - Their keys are IntelliJ's files for them (`plugins/keymaps` for Eclipse, NetBeans and Visual
    Studio, the rest beside `$default.xml`), for Cerebro's commands, converted by a script from
    each action's id (`GotoFile`, `FindInPath`…; the same ids give the IntelliJ keymaps' keys
    already here).
  - Each takes its parent's keys for the commands it doesn't name, as IntelliJ: `$default` (here
    IntelliJ IDEA) or `Mac OS X 10.5+` (IntelliJ IDEA (macOS)). IntelliJ IDEA Classic's parent is
    `$default` with Ctrl and Cmd swapped, as IntelliJ's `MacOSDefaultKeymap` does for keymaps
    named "Mac OS X…" (read in its source); `forMac` does it here.
  - Keys are all the file gives, alternates included (IntelliJ IDEA's own keep only the main
    ones: unchanged).
  - Emacs's sequences that start with Escape (`Escape X` for Find Action, `Escape .`, `Escape W`)
    are left out: Escape closes popups and dialogs here, and each of those has another key. Claude's
    choice, open to change.
- **Not yet:**
  - CodeMirror's text editing keys (moving by word, duplicating a line) follow CodeMirror, not the
    keymap;
  - punctuation with Shift is named by the character it types (Ctrl+Shift+- arrives as
    Ctrl+Shift+_), so VS Code's macOS Go Forward, and the other keymaps' keys with Shift and
    punctuation, are written for a US layout.

## Search Everywhere (2026-10-27)

From Ido, with a screenshot of IntelliJ's: "another thing I think we're missing is a global search
(in intellij double shift press) that has a top menu for various types of search". The choices
below, other than following IntelliJ, are Claude's and open to change.

- **Double Shift opens it,** as IntelliJ's. The keymap takes a modifier on its own as a chord, so
  the binding is `Shift Shift`, shown as "Double Shift" ("Double ⇧" on macOS). Both taps must come
  within 400 ms, with nothing pressed between them. The 400 ms is a guess, not measured from
  IntelliJ. VS Code's keymaps, which don't name it, keep it, as with any command they don't name.
- **Tabs along the top:** All, Classes, Files, Symbols, Actions, Text. Tab and Shift+Tab move
  between them, as in IntelliJ.
  - **Classes** are the index's classes, interfaces, enums and type aliases.
  - **Symbols** are every definition the index has; the index gained a `kinds` filter, applied
    before its limit.
  - **Files** filters the project's files by name. With nothing typed, it shows Recent Files.
  - **Actions** are the commands.
  - **Text** searches lines with ripgrep, as Find in Files does.
  - **All** lists up to 8 of each kind but Text, each under its header. Classes aren't listed
    again under Symbols. Before anything's typed, All shows Recent Files.
- **The highlighted result's file shows below,** as Find in Files' preview does, at the class, the
  symbol or the line.
- **Go to File, Go to Symbol, a new Go to Class and a new Find Action open it on their own tab,**
  as IntelliJ's do.
  - The key that ran Search Everywhere, Ctrl/Cmd+Shift+A, is IntelliJ's Find Action, and now opens
    the Actions tab.
  - Go to Class has IntelliJ's keys: Ctrl+N, Cmd+O on macOS.
  - VS Code's Command Palette keys (Ctrl/Cmd+Shift+P, F1) open the Actions tab.
  - The VS Code keymaps leave Go to Class without a key: VS Code has no such command, and
    IntelliJ's keys are VS Code's New File and Open.
  - Go to Symbol's own popup is gone. Its "Name matches" header is gone too, since everything
    here is matched by name.
- **Several at once** (added 2026-12-24): files, classes, symbols and lines of text can be selected
  together, and Enter opens them all, in the right split with Shift+Enter. The keys and clicks are
  the Switcher's; that IntelliJ's works so is a claim. Claude's choices, open to change:
  - an action can't be one of several: it runs alone;
  - results that come in later leave what's selected as it is, and a new query drops it;
  - while several are selected, the pointer moving over the list doesn't move the highlight, which
    it otherwise does.
- **"… more" in All** (added 2026-11-01), after a kind with more than it lists, as IntelliJ's
  (its source: `SearchEverywhereUI`, `SEResultsListFactory`). Choosing it lists 15 more of that kind
  (IntelliJ's `MULTIPLE_CONTRIBUTORS_ELEMENTS_LIMIT`) and keeps the popup open. A new query or
  another tab starts over. The row is small and muted, as the group headers are. The popup's items
  can now show more instead of being chosen (`PickerItem.more`).
- **The actions are those of what had the focus before it opened** (added 2026-11-13), read once
  as it opens, as IntelliJ's Find Action takes its context from the component focused before it
  (`GotoActionModel`, read in its source). Read as one typed, they were the popup's own field's,
  so the code editor's commands (Duplicate Line or Selection, Duplicate Entire Lines) weren't
  listed.
- **Include non-project items** (added 2026-12-23), in All and Files, by its checkbox or double Shift
  again, as IntelliJ's: the worktree's ignored files too, after the project's. Reading a dependency an
  agent's code calls starts there. Files alone, as the index has the project's definitions only, and
  off each time it opens. Asked of ripgrep as it's turned on: this repository's 38,000 took 0.12 s to
  list, and at most 0.11 s to match against one letter (measured). Claude's choices, open to change.
- **A file at its line** (added 2026-12-23): `a.ts:12`, `a.ts:12:5`, `a.ts(12,5)` or `a.ts#L12` typed or
  pasted finds the file, previews it there and opens it there, as WebStorm's Go to File takes
  `name:line`; its whole path, from the root, is found too. Agents, tests and compilers name places so.
  Read as the Chat's and the terminal's links are. The other kinds are searched for what's typed.
- **Open in Right Split** (added 2026-12-23), on Shift+Enter: what's chosen, a file or a definition
  or a line of text, opens in the split at the right of the active one; a line under the list says
  so (its words are Claude's). Also for the file selected in the Project view, by the same key or its
  menu, as IntelliJ's help has it ("Split screen"): the split already at the right is used, "the next
  right split" from there, and one is made where there's none. An agent's change and what it calls
  can so be read side by side. In Recent Files too, by the same key.
- **The filter** (added 2026-12-23), a button at the tabs' end, as WebStorm's: in All it leaves out
  kinds (Classes, Files, Symbols, Actions), in Files the types of file by their language. Each is
  checked or not in a list that stays open, with All, None and Invert (IntelliJ's, from memory: a
  claim). What's left out is kept, and the button is lit while something is. Claude's choices, open to
  change: each tab has its own, so Files' types don't apply in All.
- **Classes and Symbols are filtered by language** (added 2026-12-24), by the same button, each by its
  own choices: those the index has some of. The host leaves the files out before it cuts the list to
  its first 200, so a rarer language's aren't pushed out by the others'.
- **Not yet:** the classes and symbols of non-project files.

## Search (2026-10-26)

The third part of "A basic IDE before git and agent management". The choices below are Claude's,
after IntelliJ, open to change.

- **Find in Files** (Ctrl/Cmd+Shift+F; Edit → Find): IntelliJ's popup. Its title and the count ("5
  matches in 2 files", with + when the search stopped at its limit) are at the top. Match Case,
  Words and Regex sit beside the field (Alt+C, Alt+W, Alt+X, by the key's place, since Option+C
  types ç on macOS). Each line found shows with its matches bold, and its file and line at the
  right; the highlighted line's file is shown below, read-only. Enter or a click opens it there. It
  searches as the user types (after 150 ms), and only the latest answer counts. A bad pattern
  shows ripgrep's message.
- **The host searches with ripgrep** (`search.text`), as `plan-v1.md` has it. It comes from
  `@vscode/ripgrep` 1.18.0, out since 2026-05-07: it ships ripgrep 15 as a package per platform,
  with no install script, and VS Code uses it. Case is ignored unless asked, as in IntelliJ. Hidden
  files are searched, but not what .gitignore leaves out, `.git`, or files over the editor's 10 MB.
  It stops at 1000 lines; lines are sorted by path, then line. Offsets are converted from bytes
  to UTF-16, and a line that isn't UTF-8 is read as the editor reads it (changed 2026-12-23: such
  lines were left out).
- **The picker grew** a header, options beside its field, a preview below its list, and the caller's
  keys first, for Find in Files; Go to File and the rest are unchanged.
- **Find and Replace in a file** (Ctrl/Cmd+F, Ctrl/Cmd+R): IntelliJ's bar over the editor. It
  searches as it's typed, from the cursor. Its count says which match of how many ("2/5", up to
  9999+). Enter and Shift+Enter, or F3 and Shift+F3, go to the next and previous match. The same
  options and keys as Find in Files. Replace and Replace All are there only when the file can be
  edited. Escape anywhere in it closes it. It's built on `@codemirror/search` 6.7.2 (out since
  2026-08-31), which keeps the query and highlights the matches; the bar is Cerebro's, styled in the
  editor's shadow root. As CodeMirror does, going to a match selects the field's text.
- **Match colours** (`--cerebro-search-match`, `-selected`) weren't measured from IntelliJ.
- **Scopes** (changed 2026-10-27, from the polish Ido asked for): under the field, In Project or
  Directory, as IntelliJ's tabs. Directory's folder is typed relative to the project, and starts
  at the active file's folder; a folder that isn't there says so. In the header, a File mask
  (`*.ts, !*.test.ts`): comma-separated, `!` leaves files out, given to ripgrep as `--glob`, so a
  mask without `/` matches a name in any folder (tested). The scope and the mask are kept between
  searches, as IntelliJ keeps them. IntelliJ's Module and Scope aren't offered: Cerebro has no
  modules or named scopes. The picker grew a row for them, between its field and its list.
- **A new search stops the one still running** (changed 2026-10-27): the host kills ripgrep, so a
  search typed letter by letter doesn't leave several running to their limit. The preview selects
  the first match on the line, as IntelliJ's highlights it.
- **Replace in Files** (added 2026-10-27, Ido: "do those"): Edit → Find → Replace in Files
  (Ctrl/Cmd+Shift+R, IntelliJ's; Ctrl/Cmd+Shift+H in VS Code's keymaps) is the same popup with a
  Replace field under the search field. Replace takes the highlighted line's matches; Replace All
  (Mod+Alt+Enter) takes every match, up to 100,000 lines, after a dialog asks to confirm.
  - ripgrep works out each replacement (`--replace`; its JSON gives each match's replacement,
    measured), so `$1` follows the same regular expression syntax as the search. Without Regex, `$` is
    literal.
  - Lines are then given whole, not cut at 1000 bytes, so every match on them is replaced.
  - The replacements go into the files' documents: an editor showing one can undo them. A line that
    changed since the search (an unsaved edit) is left as it is, and the user is told.
  - The replaced files are saved straight away. Undo takes a Replace All back in every file it
    changed, once asked (changed 2026-12-23: decision "Rename"); a document with no editor kept no undo
    history, so there was none there, which is why Replace All asks first.
  - Replace waits for the search being typed to finish, so it never uses an earlier answer's
    replacements (a bug the e2e test caught).
- **The Find tool window** (added 2026-10-27, Ido: "do those"): Open in Find Window (a button
  under the field, or Ctrl/Cmd+Enter) runs the search again, up to 100,000 lines, and shows it in
  a Find tool window at the bottom.
  - The window is registered the first time it's used, as IntelliJ's appears.
  - Its title says what was searched and where ("Occurrences of 'shape' in Project", with the
    mask), then the count.
  - The tree has a node per folder (its whole path, flattened), then per file, then per line, each
    with how many matches it holds, all open. What a tree loads together shows together (added
    2026-12-24): a folder and a file at a time drew it all again for each, so 2,000 matches took
    4.8 s to show, 22,000 took 18.7 s and the most, 100,000, froze the app; each is under 0.2 s now
    (measured in the app).
  - Double click or Enter on a line opens it there.
  - **Its tabs** (added 2026-11-29), as IntelliJ's (`UsageViewContentManagerImpl.addContent`,
    `FindInProjectUtil.setupViewPresentation`, `FindPopupPanel`, read from their source): each
    search is a tab in the window's header, named as IntelliJ's ("Occurrences of 'shape'"), with
    a close button. A new search takes the selected tab's place, unless it's pinned (Pin Tab, on
    the tab's menu, after Close Tab: a pin by its name) or Find in Files' "Open results in new
    tab" is ticked (off at first, kept in the browser's storage for every repository); then it's
    a tab after the rest. Closing the selected tab selects the one after it, else the one before.
    Each worktree has its own. The checkbox has no mnemonic (IntelliJ's Alt+B): Claude's choice,
    open to change. The tab's menu (added 2026-12-04) is IntelliJ's tool window tab menu's
    (`ToolWindowContentUi`): Close Tab, Close All Tabs, Close Other Tabs, then Pin Tab. Close All
    Tabs and Close Other Tabs (`ToolWindowCloseAllTabsAction`, `ToolWindowCloseOtherTabsAction`)
    close pinned tabs too, since pinning leaves a tab closeable (`ContentImpl`); Close Other Tabs
    selects the tab, and is off when it's the only one.
  - **Preview Source** (added 2026-11-29), as IntelliJ's (`PreviewUsageAction`, on at first,
    `UsageViewSettings.isPreviewUsages`): the selected line's file beside the tree, half each, at
    the line, as Find in Files' preview shows it. Toggled by a button in the window's header,
    kept in the browser's storage; IntelliJ's is in the window's toolbar (Claude's choice, open to
    change).
  - **Group By** (added 2026-12-04), a menu from a button in the window's header before Preview
    Source, as IntelliJ's usage view toolbar's (`UsageViewImpl.createActions`,
    `UsageGroupingRuleProviderImpl`, `UsageViewSettings`, read from their source): under a
    "Group By" heading, Directory Structure, then Group by Directory, sorted by their text as
    IntelliJ's. Group by Directory (on at first) puts each file under its folder's path, as
    before; Directory Structure (off at first) under each folder in turn, nested. Turning one on
    turns the other off, as IntelliJ's; with neither, files alone, each named by its path in the
    worktree (Claude's choice: names alone can repeat). Kept in the browser's storage, for every
    repository. IntelliJ's Scope, Module and Flatten Modules aren't there: Cerebro has one
    module and no scopes yet.
- **Preserve case** (added 2026-11-01): a toggle inside the Replace field, in the editor's bar and
  in Replace in Files, with IntelliJ's icon and its mnemonic, Alt+E. Each replacement takes the case
  of the text it replaces, word by word: a port of IntelliJ's `PreserveCaseUtil.applyCase` (its
  default, registry `ide.find.word.based.preserve.case`), passing IntelliJ's own test cases. With
  Regex, the case applies to what the expression gave, as IntelliJ's. In the editor, CodeMirror's
  Replace still replaces, and a transaction filter changes the case of what it inserts (a
  replacement whose length the case would change, `ß` to `SS`, is left as typed).
  - Alt+E is also the Edit menu's mnemonic, and the menu bar took it first. Now an element claims
    the letters it handles with Alt (`data-alt-keys`: the editor's bar and Find in Files' popup), and
    the menu bar leaves those to it, as Swing gives the focused component its keys before the menu
    bar's mnemonics.
- **The search and replace history** (added 2026-11-13; Ido: "in intellij the search input in
  the modal has a search icon with a cheveron that when clicked shows the search history - I want
  that too"), as IntelliJ's Find in Files (`SearchTextArea`'s ShowHistoryAction,
  `FindInProjectSettingsBase`, `FindPopupPanel`, `FindUIHelper`, read from their source):
  - The search field and the Replace field each have the magnifier with an arrow at their start
    (IntelliJ's SearchWithHistory icon; ours is drawn after it, a claim). A press on it, or
    Alt+Down in the field (ShowSearchHistory), lists "Search History" or "Replace History" below
    the field, the latest first; the text chosen goes in the field and is searched, as if typed.
  - What's kept, as IntelliJ's: what was searched for, and replaced with, as the popup closes
    (its `saveSettings`) and at Replace (`updateFindSettings`); 300 of each, the same text moved
    first, texts as they were typed; one for every repository, in the browser's storage.
  - The Log's text filter shows its history through the same list, and its magnifier now has
    the arrow too (decision "The Log", its history).
  - **Claude's, open to change:** a blank text isn't kept; nothing opens with no history yet
    (IntelliJ's shows an empty list); the list has a search field and is at least 360 pixels
    wide (IntelliJ's is a plain list, as wide as its texts up to the field's width and 200 more).
  - The popup opens with the last search in its field, selected so typing replaces it, and finds
    it; Replace in Files' Replace field has the last replacement (2026-11-13). As IntelliJ's
    `FindPopupPanel.initByModel`, which takes `getMostRecentFindString` and
    `getMostRecentReplaceString` when nothing else asks for a text, and selects the field's all
    (read from its source).
  - Before the last search, the focused editor's selection, as IntelliJ's
    (`FindInProjectUtil.initStringToFindFromDataContext`, read from its source): if shorter than
    10,000 characters; without a selection, its find bar's search and replacement while the bar
    is open. **Claude's, open to change:** a selection over several lines isn't taken, since the
    search is within lines (IntelliJ's searches over several).
- **Not yet:** the Find window's Group By Scope and Module (see above), and its tabs' other menu items (Next and
  Previous Tab, Show List of Tabs); the selection escaped for Regex
  (IntelliJ's, when Regex is on as the popup opens: ours always opens with it off).

## Editing and saving (2026-10-26)

The second part of "A basic IDE before git and agent management" (Ido: "Yes, edit and save"). The
choices below are Claude's, after IntelliJ, open to change.

- **A document per open file,** as IntelliJ's: it outlives the editors showing it, so switching tabs
  keeps the edits, the selection and the undo history (CodeMirror's state, kept as JSON with its
  history field between editors). It knows the text last read or saved, so whether it's modified.
  It keeps where its last editor was scrolled too (changed 2026-11-11, a bug Ido found: after going
  to a definition, a tab chosen again showed its file's top). A tab's editor is made again each time
  it's chosen, and only the state had been kept; now CodeMirror's scroll snapshot is too, given to
  the next editor. A position to reveal is revealed once, as a focus request is taken once: the
  tab of a definition gone to, chosen again, had gone back to the definition (both measured in the
  app: line 0 and line 85, where it had been left at 40 and 74). A tab's editor is no longer made again
  each time it's chosen (changed 2026-11-18, Ido: switching tabs showed "some intermediate state of
  the editor ... a flicker/jump of content"): each open tab keeps its content, hidden (`visibility`,
  so its scroll stays) while another is active, as IntelliJ keeps a tab's editor. A new editor had
  to parse its file again and guess its lines' heights: measured frame by frame in the app, the tab
  chosen again painted line 1056 uncoloured, then jumped to line 983, where it had been left, its
  colours about 100 ms later; now its first frame is line 983, coloured. Rejected: parsing ahead
  before the first frame (it left the place wrong more often), and hiding a new editor until placed
  (a blank frame or two each switch). The snapshot still serves a tab's file opened again. A tab's
  content is made the first time it's active, as IntelliJ makes a restored tab's editor when it's
  first chosen. Made for every open tab at once, a file changed on disk and opened from the Commit
  window showed its old text until the next periodic re-read, its diff a second late (measured in
  the host e2e test: about 1,050 ms, against 30 ms on main and 30 ms made on first show; why, not
  found).
- **Saving on its own** (changed 2026-10-27; Ido: "this IDE doesn't work in a way that a user need
  to manually trigger a save action, it auto-saves", in batches, after a while or when the focus
  leaves). IntelliJ's triggers, read in its source (`SaveAndSyncHandlerImpl.kt`,
  `GeneralSettings.kt`): when the window loses the focus (on by default there), and after the IDE
  is idle, no key or mouse, for 15 seconds (its setting's default value, though the setting is off
  by default there; on here, as Ido asked for saving after a while). Ido's own: when an editor
  loses the focus, its file is saved. Still before the window closes, reloads (another project in
  this window) or the app quits: the main process has the page save (`cerebroSaveAll`) and waits
  up to 5 seconds. File → Save All (Ctrl/Cmd+S) saves at once. Before, only the window losing the
  focus and Save All saved. No save on every keystroke, and no Save for one file, as in IntelliJ.
  Modified tabs aren't marked, as IntelliJ's default (Settings → Editor Tabs → "Mark modified" off:
  a claim, not checked).
- **The file keeps its line separators:** a file with `\r\n` is saved with them (CodeMirror joins
  with `\n` unless told). And its byte order mark (2026-10-28): the host reads it
  (`TextDecoder` with `ignoreBOM`; by default it dropped it), the editor doesn't show it, and the
  file is saved with it, as IntelliJ keeps one. Before, it was dropped on save. Saving writes over the file in place, which must exist (`fs.write`), so
  its permissions stay; a new file isn't made by a save.
- **Files changed on disk** (by an agent, git, a terminal) are read again when the window gets the
  focus and every 2 seconds while it has it, as IntelliJ synchronizes on frame activation. Reading
  again isn't undoable. Polling was chosen over watching files for now: a few open files read every
  2 seconds is a claim of small cost, not measured. A jump to a place in an open file (Jump to
  Source from a diff, a usage, a declaration) reads it again first, and goes there once it's read
  (added 2026-11-13): a diff read from disk named lines the editor didn't have yet, and F4 put the
  caret in its old text (measured). A jump to a file that isn't open goes at once. The editor gets
  the focus as the jump's made, and the caret moves once the file's read (changed 2026-12-22): the
  focus came with the caret, so with reads of 150 ms, keys pressed until then were lost, and those
  after went in the file, taken from the find bar opened meanwhile (measured in the app).
  A file is also read again as its tab is shown, a diff's too (added 2026-12-22): switched to just
  after it was written, it showed its old text for up to 1.7 s, and now about 5 ms (measured in the
  app). A hidden tab's file is read every 2 s as a shown one's.
- **A file changed both in the editor and on disk is a conflict** (2026-10-27, Ido: "a popup should
  prompt the user to select between the two OR open a merge window"), found when it's read again or
  as it's saved: the save tells the host what it expects on disk (the SHA-256 of the text last read
  or saved, as the file holds it), and the host writes only over that, answering with what's there
  instead (changed 2026-11-15, from the review of that day: a save read the file, ran its
  before-save hooks, Prettier's among them, and then wrote, so what an agent wrote in between was
  written over; the host checks just before it writes, and a save no longer reads the file first).
  A save waits while the file's conflict is being asked about.
  It's asked about as IntelliJ's File Cache Conflict (`ConflictResolverDialog.java`, its words from
  `UIBundle.properties`): Load File System Changes, Keep Memory Changes (Escape too, IntelliJ's
  Cancel; saved over the disk's later), or Show Difference: the disk's text on the left and the
  edits on the right, editable, with an arrow by each change that takes the disk's, and Save Memory
  Content. Loading or merging is an edit undo takes back, on its own: typing next to it straight
  after isn't joined to it (changed 2026-11-01: CodeMirror joins an adjacent typed edit made within
  half a second to the change before it, so Undo took back both; the same holds for Replace in
  Files' edits). Before, the edits won and saving
  overwrote. IntelliJ can also merge on its own, without asking, behind a registry setting
  (`ide.merge.external.changes`) used when a client asks for it; not done here.
- **A file deleted on disk has its tabs closed** (2026-10-28), in every environment and group, its
  unsaved edits with them, as IntelliJ closes a deleted file's editors (`FileEditorManagerImpl`,
  `beforeFileDeletion`). It's found when the file is read again, or before it's saved: a read that
  fails asks the host whether the file is there (`fs.exists`; an error's details don't cross
  Electron's IPC), and a file that can't be told about stays open. Before, the tab stayed, and
  saving it failed. A restored tab whose file is gone still says it can't be opened.
- **Undo, redo, Tab to indent** in the editor (CodeMirror's history); the diff stays read-only.
  Switching tabs lost the history until 2026-10-28: a new editor took its own text, equal to the
  document's but not the same object, as a change on disk, which isn't undoable and cleared it (and
  put the caret at the top). Fixed, with a test.
- **Edit → Undo, Redo, Cut, Copy, Paste** (2026-10-27; Ido asked that they work) act on what had
  the focus before the menu opened, as IntelliJ's, and their keys are the keymap's, also in the
  editor (so a keymap's Redo, such as VS Code's Ctrl+Y, works there). Undo and Redo in an editor
  are its history's; elsewhere, and Cut, Copy and Paste everywhere, the system's, run by Electron
  (`webContents.undo()`, `.paste()`…) because a page can't paste on its own. They're enabled where
  text is typed; Copy also in a read-only editor or with a selection. Before, the menu's were
  disabled and only the editor's own keys worked.
  - In an editor, Undo and Redo say what they'd do and are disabled with nothing to do
    (2026-10-28), as IntelliJ's (`UndoManagerImpl`: "Undo {name}", only "Undo" for a change
    without one). The names are IntelliJ's for the same commands (Typing, Paste, Cut, Backspace,
    Delete, Delete Line, Replace, Indent Selection, Unindent Line or Selection), kept beside
    CodeMirror's history from each change's user event; typing joined to the change before keeps
    its name. A command's menu label can now change (`text` on a command).
  - In a terminal, Copy copies its selection (2026-10-28): the terminal answers the copy event its
    text field gets. Before, it copied the text field's, which is always empty.
  - In a terminal, Cut, Undo and Redo are disabled (2026-10-28): its text is the shell's, so
    nothing is cut from it or undone; Paste stays, as typing does. Claude's choice, open to change.
- **In a browser,** the samples can be edited, and aren't saved.
- **The idle save is a setting** (added 2026-11-01), in Settings → System Settings, as IntelliJ's
  "Save files if the IDE is idle for 15 seconds" (`GeneralSettingsConfigurable.kt`). It's on by
  default (Ido asked for saving after a while; IntelliJ's is off), with the seconds 1 to 300 and 15
  by default (`GeneralSettings.SAVE_FILES_AFTER_IDLE_SEC`). The seconds are on the checkbox's
  row, after it, as Sync with OS is on the Theme's. A change counts from the next key or move.
- **CodeMirror's own keys are its basic editing alone** (fixed 2026-11-13): the caret's moves,
  Enter, Backspace and Delete, Select All (its `standardKeymap`), and Escape dropping the
  selection, as IntelliJ's. The rest of its `defaultKeymap` is gone: its keys are IntelliJ's for
  other actions, and the editor took them before the app's keymap (measured in the app: Ctrl+Shift+K,
  Push, also deleted the line; Alt+Shift+Down copied it, where IntelliJ moves it; Alt+Left and
  Right, Ctrl+I, Ctrl+Alt+Up and Down are IntelliJ's too). What it did there (moving and copying
  lines, a blank line below, selecting a line, matching brackets) comes back as IntelliJ's actions,
  on the keymap's keys.
- **Not yet:** Undo's names in a text field (only the editor's are known).

## Opening a project (2026-10-26)

The first part of "A basic IDE before git and agent management": any folder, opened from the app.

- **Projects as tabs, each with its own host** (changed 2026-10-27, Ido: "Opening a repo/project
  on 'This window' should not close the existing project but add tabs similar to how multiple
  worktrees function - that's how intellij does it", then: "New window should open a new tab, this
  Window should replace the active tab"). Opening a project from a project's window asks where, as
  before, but neither answer makes a window: New Window adds the project to the window as tabs,
  as IntelliJ's windows merged into tabs; This Window puts it in the place of the active project,
  whose host stops, its first tab where the other's was. Its worktrees join the one strip of
  environment tabs (Ido's choice of one strip over a row of project tabs above the worktrees'),
  labelled with the project's name once the window has two. Each project keeps its own host (Ido's
  choice), so the main process routes a page's requests by window and project, and a host's
  notifications carry its project. Closing a project closes its tabs and stops its host; closing
  the window's last one closes the window. The projects open at quit reopen together, by window.
  Before, a window showed one project: This Window replaced it, reloading the page, and New Window
  made another window. One host serving many folders stays rejected: a host per folder keeps a
  project's work (index, terminals, agents) apart, and stopped with it.
- **The toolbar** (changed 2026-10-27, Ido: "in intellij the project menu opens into previous
  projects, in our in opens into the worktree menu"): Project, as IntelliJ's project widget (the
  window's projects, Open…, and the recent ones), then Worktree (Ido's choice of a dropdown of its
  own over listing worktrees in the branch popup), then Branch. The Worktree picker lists the active
  project's worktrees, the main one under its own header.
- **Recent and open projects** are kept in `projects.json` in the app's data folder: up to 20 recent
  ones, the latest first, and the ones open at quit. At start (Ido: "Reopen last project"), the
  ones open when the app quit reopen; with none, the Welcome window shows. `CEREBRO_REPO`, when set,
  opens that folder instead (for development and tests). The folder the app started in no longer
  counts: a project is chosen, not implied.
- **The Welcome window,** as IntelliJ's: recent projects with a search field (arrows and Enter
  work from it), an Open button, and × to forget a project; one that's gone says "(not found)" and
  can't be opened. Opening a project from it replaces it. Closing the last project (File → Close
  Project) shows it again; closing a window with others open forgets that it was open, closing the
  last one doesn't, so it reopens. With no window left the app quits, on macOS too (changed
  2026-11-18, Ido: on macOS closing the app "just closes the GUI without closing the process"): as
  IntelliJ's (`CloseProjectWindowHelper`, `WelcomeFrame`), closing the last project's window on
  macOS closes its project and shows the Welcome window, and closing the Welcome window quits.
  Before, macOS kept the app running with no window, as Mac apps commonly do.
- **Opening while a project is open asks where** (Ido: "Ask, as IntelliJ"): This Window or New
  Window (what each does: above), with "Remember, don't ask again", which saves the global setting "Open project in" (ask,
  new window, this window) on the System Settings page. A project already open is brought to the
  front instead. File → Open… uses the OS's folder dialog; File → Open Recent lists the recent
  projects. Dialogs got `choices`: buttons beside OK that close with their own result.
- **A folder without git opens** (Ido: "Yes, without git"): one environment, the folder, with no
  branch selector, no new worktree or branch, and the Commit window saying "Not a git repository".
- **The samples stay only in a browser:** a project's window shows its own files, with no sample
  tabs. The layout is saved per project. The e2e tests that used the samples now run on a throwaway
  repository with two worktrees.
- **Go to File and the index in a folder without git** (changed 2026-11-01; they read git's file
  list, and had nothing there): the folder's files are ripgrep's list (`rg --files
--no-require-git --hidden`, which respects `.gitignore` files and skips `.git`), and the index
  hashes them with `git hash-object`, which works outside a repository (measured). Git's list
  stays inside one: it knows what's tracked. Claude's choice, open to change.
- **The macOS menu bar with several windows** is the focused window's menu (changed 2026-12-22): the
  app has one menu and each window's page sends its own, so it was the last one sent, and its
  commands went to that window. Each window's is kept, and shown as the window is focused
  (Electron's `browser-window-focus`); a window that sends none leaves the menu as it is.

## A basic IDE before git and agent management (2026-10-26)

Ido: "I want to be able to actually use this as a basic IDE before we move to the more advance
features, like git management and claude/agents management." The commit and diff work still
wanted, after this.

- **In this stage** (Ido's choice, 2026-10-26):
  - **Opening a project:** File → Open… with the OS's folder picker, and recent projects. Today
    the repository is fixed when the app starts (`CEREBRO_REPO` or the folder it started in).
    Done: see "Opening a project".
  - **Editing and saving files:** the editor has been read-only so far.
  - **Search:** Find in Files (ripgrep, as the plan's milestone 2 has it) and Find/Replace in the
    open file.
  - **Navigation:** Ctrl/Cmd+click to a declaration, Back and Forward, Recent Files, Go to Line,
    selecting the opened file in the project tree.
  - **Language servers** (the plan's milestone 5): precise go to definition and find usages,
    instead of the index's name matches. "Jump to source" here means going from a symbol to its
    definition (Ido).
- **Order** (Claude's, open to change): opening a project, editing, search, navigation, language
  servers. Each builds on the one before: any folder first, then working in it.
- **After it:** committing from the Commit window, diffs to code (F4 from a diff line), then shelve
  and stash. (Changed 2026-11-03: the plan's "since the session started" and per-commit views are
  dropped; see "Phase 1 is WebStorm's functionality".)
- **This departs from `plan-v1.md`'s order,** where agent sessions (6) and change inspection (7)
  came after language servers but were built first, as the POC's steps.

## The Commit tool window's toolbar (2026-10-26)

Ido, from screenshots of IntelliJ's Commit tool window: "note the missing options here. these are
important. most of all, the expand collapse and group!", and "clicking a file here doesn't
automatically open the diff window, it just opens the file. to open the diff one need to press
cmd/ctrl+d - or select it from the context menu".

- **Opening a file opens the file** (Ido): a double click, Enter or Jump to Source (F4). Show Diff
  (Ctrl/Cmd+D, the toolbar or the context menu) opens its diff. This changes "Changes and diffs",
  where opening a file opened its diff. A deleted file doesn't open.
- **The toolbar, in IntelliJ's order:** Refresh, Rollback, Show Diff, View Options (the eye), Select
  Opened File, Expand All, Collapse All. Shelve and stash are later (Ido: "could be done in later
  stages").
- **View Options** is a menu with headings, as IntelliJ's: Group By → Directory (on by default, as
  IntelliJ's), Show → Ignored Files (off). Both kept in the page's local storage, for every
  worktree. Menus got headings for it (`{ heading }` items, which can't be chosen).
- **Groups, as IntelliJ's:** Changes (tracked files), Unversioned Files (untracked, only when there
  are any), Ignored Files (when shown and there are any: `git ls-files --others --ignored
--exclude-standard --directory`, so an ignored folder is one row), then the agent's turns. Grouped
  by directory, a folder holding only one folder shows as one row (`src/main`), folders first, each
  with its number of files. Groups and folders are expanded when they first show; Ignored Files
  starts closed (a claim about IntelliJ, and open to change).
- **Rollback** (Ctrl/Cmd+Alt+Z) acts on the selected file, or every file in the selected folder or
  group; untracked, ignored and turns' files aren't rolled back. A dialog lists them first, with
  "Delete local copies of added files" (off) when any were added, as IntelliJ's. The host's
  `git.rollback` runs `git restore --source=HEAD --staged --worktree` (a renamed file's old path
  too); an added file it keeps is only unstaged (`git restore --staged`), as measured in the tests.
- **Shortcuts** are IntelliJ's: Ctrl/Cmd+D, F4, Ctrl/Cmd+Alt+Z, Ctrl/Cmd+P (group by directory),
  Ctrl/Cmd+= or + (expand all), Ctrl/Cmd+- (collapse all). They act only while the Commit window has
  the keyboard (otherwise they pass through, to the editor, say); its toolbar and menus pass the
  commands a context saying they come from it.
- **Ignored files' colour** is a new theme token, `--cerebro-vcs-ignored`, not measured.
- **Not yet:** shelve and stash, selecting several files, and other View Options
  groupings (IntelliJ's module and repository groupings don't apply).

## Instructions for Claude: rules and skills (2026-10-26)

Ido: CLAUDE.md will grow out of control; split it into skills and rules files.

- **CLAUDE.md keeps what applies everywhere:** the project, the NAS, the working rules. Claude
  Code loads it in full in every session; its docs suggest under 200 lines per file.
- **`.claude/rules/`, scoped by path:** tests, the UI, the host, dependencies, docs. From Claude
  Code's docs: a rule with `paths` loads when Claude reads, writes or edits a matching file
  (Read, Write or Edit, or `cat`/`head` of one file), not on edits made through other shell
  commands; rules that must never be missed stay in CLAUDE.md.
- **Skills for procedures:** `/pr`, `/qa`, `/decision`. Only their descriptions load until one is
  used (Claude Code's docs).
- **Claude's own memory moved into the repo:** it lives on one machine, so sessions on the NAS
  never saw it.
- **This file has an index,** so a session reads it and only the entries it needs.
- **`/qa` runs `packages/e2e/scripts/qa.mjs`:** the built app on a new repository, a screenshot,
  the console's errors; scripts import its `launch` to drive the page.

## Agent turns (2026-10-26)

Milestone 7's first part (change inspection, `docs/plan-v1.md`): what each of the agent's turns
changed, in a tool window of its own (the Commit tool window's, until 2026-11-03).

- **A snapshot before and after each turn,** not only at its end as the plan said: the difference
  between the two is what the turn changed, even when the user (or another tool) changed files
  between turns. The host takes them on the `UserPromptSubmit` and `Stop` hooks.
- **A turn ends with `Stop`, `StopFailure` or `SessionEnd`, or with the next prompt** (2026-11-15,
  from the review of that day): Claude Code's hooks reference says Stop "does not run if the
  stoppage occurred due to a user interrupt. API errors fire StopFailure instead", and lists no
  hook for an interrupt, so a turn the user cut short was replaced by the next prompt's, its
  changes in no turn (measured by the review). A prompt for an agent with a turn open now keeps
  that turn first, under its own prompt, and the one snapshot is its end and the new turn's start.
  `SessionEnd` isn't waited for: its hooks have 1.5 s between them (the reference). Since
  2026-12-22 a turn ends with `Interrupt` too, which Claude Code has had since 2.1.335 ("Agent status
  and resuming").
- **A snapshot is a commit** of every file git doesn't ignore, made through a copy of the
  worktree's index (`GIT_INDEX_FILE`), so what the user staged is untouched (measured), with
  Cerebro as its author, whoever the user is. Each turn's end is kept by a ref under
  `refs/worktree/cerebro/turns/`: git keeps the commits, and other worktrees don't see them
  (measured). The prompt, cut to 200 characters, is the commit's message. Nothing removes them yet.
- **A turn a background task's end started** is called by the task's summary, as Claude Code writes
  it (`Background command "…" completed (exit code 0)`; 2026-12-23): its prompt is the task's XML, so
  the turn was called `<task-notification>`. A session is named so too, when that's its first prompt.
- **The index's copy keeps the index's time** (fixed 2026-11-03): git trusts a file's size and
  time as the index has them unless the file's time isn't before the index's own; it then reads
  the file ("racy git"). A copy made later hid that, so a file changed in the second the index was
  written, keeping its size, was snapshotted as it was before (seen as a flaky Local History test;
  a host test with the times set shows it, and fails without the fix).
- **The prompt's hook waits for the snapshot** (the hook client waits for the host's reply), so the
  agent can't change a file before it's taken; the other hooks don't wait.
- **In a tool window of its own, Agent Changes** (changed 2026-11-03, Ido: "it shouldn't be in
  the commit window, it should have it's own panel", "similar to the FS and the git panels"), on
  the left stripe after Commit: each turn, the latest first, its prompt and then when it ended (the
  time today, else the day, and both on the pointer: 2026-12-23; it was the time alone, so an old
  turn read as today's); expanded,
  the files it changed, each opening the file (double click, Enter, F4) or the diff between the two
  snapshots (Ctrl/Cmd+D; a tab id `diff@from..to:path`). The Commit window's Show Diff, Jump to
  Source, Refresh, Expand All and Collapse All act on whichever of the two has the keyboard. Its
  name and place are Claude's, open to change. It was in the Commit window, under the uncommitted
  changes, before.
- **Turns are under their session** (2026-12-22, `docs/design-agent-changes.md`, approved by Ido; asked
  for on 2026-11-03: "the changes window needs to be aware of this"): a turn's message has its
  session's id. A session's row is named as its tab is (by its first prompt when the host no longer
  knows it), the last active first; the last active one is open to start with, and one whose tab shows
  opens by itself. Turns kept before this are under Earlier turns, last.
- **All changes: a session's as one** (2026-12-22, the design's second part): the first row under a
  session, open, with every file its turns changed, each from before the first of them that did to
  the file as it is (Ido: "since the session started" dropped on 2026-11-03, asked for again in phase
  2). "Before" is a commit of its own, under `refs/worktree/cerebro/sessions/<session>`: one place for
  every file's diff to start from, so the diff window goes through them all. It's read from the
  turns' snapshots again only when there's another turn; what it's compared with, each time (every 2
  seconds while the window shows, for the sessions open in it), in an index of its own, so files git
  doesn't track count too. Its files' count is on this row, not on the session's as the design drew
  it: a closed session's isn't read.
- **Reviewed marks** (2026-12-22): a checkbox on All changes and the folders and files under it, Space
  on the selected rows, as the Commit window's. A mark is for the file's content (git's name for it),
  so it's off once the file changes and on again if it's put back. Kept in the page's storage by
  worktree, as review notes are.
- **Roll Back…** (2026-12-22, the design's third part; Ido, 2026-12-22: "yes to all", to "where a later
  change is in the way, it says so and changes nothing"), in Agent Changes' menu and on Rollback's
  key there, on a turn or on files of one: git applies the turn's patch reversed to the files as they
  are, after asking. What was changed elsewhere in them since stays. A change on the turn's own lines
  or within three of them (git's whole context: stricter than Revert Selected Changes, which makes
  do with one line) is in the way: nothing's changed in any file, and the files it's in are named.
  It's in Local History, so it can be undone there. The agent isn't told. Not offered on All changes,
  nor on several turns: rolling back a session at once was left out.
- **A turn follows its session into its worktree** (2026-12-22): turns were recorded in the folder the
  agent was started in, so a session that entered a worktree of its own (Ido: "the session should
  create the worktree, not us") had turns that changed nothing. The hook after `EnterWorktree` gives
  the new folder, before anything's written there (measured on 2.1.356), and waits while the turn is
  kept where it was, as far as it got, and starts again there. Only within the repository: a session
  that goes into another one leaves nothing there. A worktree inside another (Claude Code's are in
  `.claude/worktrees`) is left out of the outer one's snapshots, and so of Local History's.
- **A turn under way when the app quits is kept** (added 2026-11-29), as a turn cut short by an
  interrupt is: the host, stopping, snapshots each one before it ends the agents' terminals, within
  the same limit as its other work. Claude's choice, open to change. (The plan's "since the session
  started" and per-commit views were dropped on 2026-11-03: see "Phase 1 is WebStorm's
  functionality".)

## Agent status and resuming (2026-10-26)

The POC's third step: each worktree's agent shows whether it's working, waiting for the user, or
done, and its session resumes after the app restarts.

- **From Claude Code's hooks,** given to `claude` with `--settings` when the host starts it as an
  agent, so the user's own settings are untouched. Measured with `claude` 2.1.310: hooks passed
  that way run, with the session's id in their input. `UserPromptSubmit` and `PostToolUse` mean
  working, `Notification` waiting (a permission prompt, say), `Stop` done; `StopFailure` (an API
  error) and `SessionEnd` done too (2026-11-15).
- **What it asks, at once** (2026-12-22, for the sessions that need you; measured on Claude Code
  2.1.356):
  - `PermissionRequest` comes as a permission or a question is asked, with the tool and what for;
    the `Notification`, which it was known by before, six seconds later. Both mean waiting.
  - The notification still counts, as some questions have no such hook (a sandboxed command's network
    request, an MCP server's form). One that isn't a question, as `idle_prompt` a minute after a
    turn, no longer makes a finished session a waiting one; one of a type not known counts.
  - A gap: a tool that ends while another waits for leave shows the agent as working, until the
    notification.
  - `Interrupt` ends a turn the user cut short, or a permission refused with Escape. It's given only
    to a Claude Code that has it (2.1.335), as `claude --version` says (10 ms): an earlier one
    opens with a warning of a hook it doesn't know.
  - **No hook tells the answer:** a command given leave is heard of once it's done, minutes later
    perhaps. The terminal's title does: it starts with ✳ while Claude asks, and ◐ or ◑ while it
    works, back within 80 ms of the answer. The host reads it in the agent's output. Were the title
    to change, a session would say it's waiting until the command ends, as before.
  - Rejected: `PreToolUse`, a process more for each tool Claude uses.
  - A session kept from an earlier run is done, whatever it was at: its agent ended with the app.
  - So is one whose agent's process ended without a hook: killed or crashed, or its
    terminal closed on Windows, where that kills it (a claim). The host tells it as the terminal ends; before, it said it was working, or needed you,
    until the next start.
- **A hook runs the host's own entry point** (`main.js hook <name>`, as Node in Electron), which
  sends the hook's input over a local socket (a named pipe on Windows) to the host that started the
  agent, with the agent's key from its environment, and waits until the host is done with it. It
  never fails the agent: a host that's gone is ignored. The message is a line, which the host
  answers by ending the connection, as askpass's question (one `line-socket.ts` for both, changed
  2026-12-03): the client used to end its side and wait for the host's, but on Windows a named pipe
  closed for writing is closed both ways, and the client went on before the host was done (measured
  on Windows: back after 60 ms, the host's 500 ms done after; with the line, back after it, ten
  times of ten).
- **On Windows** (2026-12-22; measured with the host's node-pty and a pretend `claude`):
  - **`claude.exe` is run by its full path:** in a folder of the PATH, or in npm's package beside its
    `claude.cmd` (the package's `bin`, read in 2.1.356), or where Claude's own installer puts it.
    The bare name isn't found. Rejected: `claude.cmd`, where `cmd.exe` cuts a prompt at its first
    line's end and refuses one of 8,400 characters.
  - **Its hooks run without a shell** (`args`: Claude Code's hooks reference), as with one Claude Code
    would use Git Bash, or PowerShell where that isn't installed, and a command can't be written for
    both. `cmd.exe` runs the command, which is in the agent's environment (`CEREBRO_HOOK`), so its
    quotes pass through nothing that quotes them again.
  - **Not yet:** tried with the real Claude Code on Windows, only a pretend one that runs the hooks
    as documented.
- **A prompt over 15,000 characters is typed in** (2026-12-25), pasted once the agent's empty prompt
  shows, not given as an argument: Windows refuses a command over about 30,000 (error 206), where
  each quote is written as two, and Linux an argument of 128 KB (measured), so it's the same on every
  system. Measured with Claude Code 2.1.358 on Linux: 40,000 characters pasted as its prompt was
  first drawn were taken whole, with its SessionStart hook still running for 4 s more; so were 200,000
  a few seconds after. Its question whether the folder's trusted isn't an empty prompt, so it waits.
  Shorter ones stay an argument, which can't be lost.
- **Shown** as a dot on the environment tabs (pulsing while working) and in the status bar for the
  active worktree; clicking the status bar item opens the Claude tool window. Colours not measured.
  (Changed 2026-12-23: that window and its item are gone, and the dot is of the worktree's sessions:
  decision "Agent sessions".)
- **Resuming:** the session's id from the hooks is kept per worktree (in the page's storage), and
  the agent starts with `--resume <id>`. If the agent exits with an error (its session gone, say),
  the next start is a new session. Measured: after a restart, the conversation shows again.
- **Terminals don't inherit Claude Code's session variables** (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`
  and the like), for an app started from a Claude Code session: with them, `claude` in a terminal
  kept no transcript, so `--resume` found nothing (measured); without them, it resumed. Nor
  `ELECTRON_RUN_AS_NODE`, which the host runs with.
- **Tests:** the e2e test puts a pretend `claude` on the PATH that runs the hooks it was given.

## Changes and diffs (2026-10-26)

The POC's second step: the worktree's changed files, each opening its diff in an editor tab.

- **In the Commit tool window,** as IntelliJ lists changes there: each changed file since the
  worktree's last commit, staged or not, untracked files included (`git status --porcelain=v1 -z
--untracked-files=all`), with its name in its status's colour and its folder after. A renamed
  file shows where it came from.
- **Read every 2 seconds while it shows,** and when the window gets the focus: an agent changes
  files without telling. The list is redrawn only when it changed, so a row doesn't change under
  the pointer (an e2e double-click missed one that was redrawn).
- **The diff is side by side,** as IntelliJ's default: the last committed text on the left, the
  file as it is on the right, unchanged lines aligned, read-only. CodeMirror's merge view
  (`@codemirror/merge` 6.12.2; 6.12.3 was out for under two weeks), in the code editor's look and
  shadow root. Diff colours and the status colours are theme tokens, not measured. (Changed
  2026-11-11: two editors and a divider, in IntelliJ's colours, each side scrolling by itself, as
  IntelliJ's; see "The diff viewer, as IntelliJ's".)
- **Files' names are in their change's colour everywhere** (added 2026-12-24), as WebStorm's (from
  memory, a claim): in the Project view, on the editor's tabs, in Go to File, Recent Files and the
  Switcher, not only in the Commit window. So the active worktree's changes are read every 2 seconds
  whatever shows, once for all that ask (`keepRead`; `git status` took 20 ms on 10,000 files with
  2,000 changed), and not again while a slow read runs. Commands that go by them (Shelve Changes, Show
  Diff) know them before the Commit window has shown.
  - A folder with changed files in it is coloured too with Settings → Version Control → "Highlight
    directories that contain modified files in the Project tree", off to start with (IntelliJ's words
    and default from memory, a claim).
  - An ignored file's too (added 2026-12-24), on its tab and in the lists: what git ignores is read
    with the changes, shown in the Commit window or not (4 to 6 ms, on 10,000 files too, measured).
  - **Not yet:** the colours of other worktrees than the active one's, which are as last read.
- **A diff tab** is the file's path marked `diff:`; it reads both sides through the host when it
  shows (`git.diff`), so it's current each time it's switched to.
- **From a diff to the code** (added 2026-11-02, the next stage's second item): Jump to Source (F4,
  or Cmd+Down on macOS, as IntelliJ's) in a diff opens the file where the caret is, as IntelliJ's
  diff does (`TwosideTextDiffViewer.getNavigatable`): from the right side, at the caret; from the
  left, which is no file, at the line it corresponds to on the right, carried across the changes as
  IntelliJ's `BaseSyncScrollable.transferLine` does (a line after a change moves by the lines the
  change gained; one in a change goes as far into the right's lines, at most to their end; a line
  just after lines added goes to the first of them, as IntelliJ's). The side last focused is the
  current one, the right to start with. A deleted file's diff goes nowhere. A turn's diff goes to the
  file as it is now, at the snapshot's line: it may have changed since (a claim that this is what
  IntelliJ's history diffs do).
- **Not done:** staging, and refreshing a diff while it shows. Reverting came with the toolbar (see
  "The Commit tool window's toolbar"); committing later (see "Committing from the Commit tool
  window", 2026-11-02).
- **Changed 2026-10-26:** opening a file opens the file, not its diff, as IntelliJ's does (Ido);
  Show Diff opens the diff. See "The Commit tool window's toolbar".

## Terminals and the Claude tool window (2026-10-26)

The POC's first step (Ido: get to a POC he can QA, the steps up to Claude): real terminals per
worktree, and a Claude tool window running `claude`.

- **Own renderer on `@xterm/headless`** (Ido's decision). xterm.js's own renderer was tried first;
  Ido, who has contributed to xterm.js, dislikes how it handles rendering, and in the app it broke
  against the page's Content-Security-Policy (`style-src 'self'`): many "Applying inline style
  violates…" errors (seen in the app's console), the wrong font, and black strips. So xterm.js's
  headless terminal does the parsing and keeps the screen and scrollback, and `ui-terminal` draws
  it: one element per line in view, runs of same-looking cells as spans, styles set through the
  style object only (which the CSP allows), in the theme's font and colours. Wide characters and
  symbols get a box of exactly their cells. Keys, mouse reports (X10, normal, button and any
  motion; SGR or the original encoding), bracketed paste, focus reports, the alternate screen's
  wheel-as-arrows and synchronized output (mode 2026, for at most a second) are Cerebro's,
  following xterm's behaviour.
- **Processes run in the host,** on a pseudo-terminal with `node-pty` 1.1.0 (its N-API build loads
  under Electron's Node; measured by its test running `/bin/sh -c 'echo $TERM'`). One process per
  key (`shell:` or `claude:` and the worktree), so switching worktrees, or reloading the page,
  shows the same process with its last 256 KB of output. Output is batched every 4 ms. The shell
  is `$SHELL` (else `/bin/bash`), or `COMSPEC` on Windows. `TERM=xterm-256color`,
  `COLORTERM=truecolor`.
- **Output is numbered from the process's start** (2026-11-15, from the review of that day):
  `terminal.open` gives where its buffer ends (`end`), each `terminal.data` where its data starts
  (`at`), and a view writes only what goes past what it has written. A view opening a running
  terminal drew the output still being batched twice, once from the buffer and again as its
  notification; and an answer and a notification sent after it can reach the page the other way
  round (the main process forwards notifications as it reads them, answers through promises), so
  a view keeps what arrives while it's opening and takes its own once it knows its id. Both
  measured by the review. The buffer is kept as the chunks that came, joined and cut to 256 KB
  only when it's asked for: 25,000 chunks of 4 KB took 3.4 s of the host's event loop joined on
  every chunk, 1 ms kept (measured).
- **node-pty's macOS helper is made executable by the host** before it spawns. node-pty 1.1.0
  publishes `prebuilds/darwin-*/spawn-helper` with mode 0644 (measured: `npm pack node-pty@1.1.0
--dry-run --json`), and on macOS every spawn failed with "posix_spawnp failed" (measured: the
  macOS e2e run). A postinstall script was the alternative; the host's fix also covers installs it
  doesn't control.
- **When the process ends** the view says so; Enter starts it again. Removing a worktree ends its
  terminals.
- **Shortcuts:** keys the app binds (and chord prefixes) go to the app; others go to the process,
  except bare Ctrl+key on Windows and Linux, which always goes to the process. Copy is Ctrl+Shift+C,
  or Ctrl+C with a selection (Cmd+C on macOS); paste is the platform's.
- **The Claude tool window** was on the right, shown by default, and ran `claude` in the active
  worktree. Removed 2026-12-23, as the agent sessions' tabs do its work: decision "Agent sessions".
- **The 16 ANSI colours** are theme tokens (`--cerebro-terminal-ansi-0..15`); their values are not
  measured from WebStorm, a claim to check.
- **The environment is the user's shell's** (2026-12-22) in an app started from the desktop, whose own
  PATH is the system's alone: `claude` wasn't found in it, nor a key exported in a startup file.
  - The host asks the shell (`$SHELL -i -l -c`, as VS Code does: its `shellEnv.ts`) before it serves,
    and takes what it adds or changes, but the shell's own variables (as IntelliJ's
    `EnvironmentUtil`). What the UI asks meanwhile waits. So everything it runs has it: agents,
    terminals, git and the language servers.
  - Only without `TERM`, which a terminal sets (that no desktop does is a claim), and not on
    Windows. It took 100 to 180 ms with this machine's bash (measured, five times).
  - A shell that fails, or takes over 10 s (VS Code's limit), leaves the environment as it was, and
    the log says so. Each project's host asks for itself: hosts elsewhere (remote mode) will need to.
  - **Not yet:** shells that take other arguments (csh, Nushell, PowerShell), which fail as above; not
    tried on macOS from the Dock.
  - Claude's choices, open to change.
- **Links open with a Ctrl+click,** Cmd on macOS (2026-12-22), shown underlined, with the hand, under
  the pointer, as WebStorm's (its help page "Terminal": paths "appear as hyperlinks" on hover, "Hold
  Ctrl and click"). Claude's addition: Claude Code and the tools it runs print pull requests'
  addresses and places in files, and none could be opened.
  - A web address opens in the browser; a file at its line and column, as tools print them (`a.ts:12:5`,
    TypeScript's `a.ts(12,5)`), in its worktree's editor.
  - A path is from the folder the session works in, or the terminal was started in, or the root. It's
    a link only when the file's there (the host is asked as the pointer comes over it) and in an open
    project.
  - One wrapped by the terminal is one link. A program that takes the mouse isn't told of the click,
    and a link goes when the program writes over it.
  - A path that isn't there is the one file of the worktree whose path ends so, as in Chat (added
    2026-12-23): Vitest prints a test's from its package, and a shell may have gone elsewhere with
    `cd`. Several files' isn't a link.
  - A folder shows in its worktree's Project view, as WebStorm's (added 2026-12-24): any text with a slash
    in it may be a path, and is a link when something's there, so a file with no extension (`bin/run`)
    is one too. Not in Chat, where a file alone is looked for. Before, a folder a program marked
    opened as a file.
  - **Links a program marks itself** (OSC 8, as `ls --hyperlink` does; added 2026-12-23) open the
    address it gives, whatever their text says, so that address shows as a tooltip. They're
    underlined from the start (xterm's), and the last 1,000 are kept (Claude's choices, open to
    change). A `file:` address may name the computer; the name isn't checked against this one's.
  - **Not yet:** its "Open link" in a tooltip; one a program breaks into lines of its own, as Claude Code may (a claim).
- **Not done:** small gaps between block characters at line height 1.2, and our cursor's outline
  showing over Claude's own input while unfocused.

## The look: WebStorm's Islands theme (2026-10-26)

Ido: match a screenshot of WebStorm's Islands dark theme as closely as possible, pixel by pixel,
before he points out specifics. The dark theme's values are measured from that screenshot (1693 ×
1440 at scale 1, sampled pixel by pixel); the light theme's new values are Claude's guesses in the
same spirit, not measured. Choices of Claude's, open to change:

- **Islands:** the editor and each tool window is a panel with 8px corners on the window's frame
  colour, 5px apart. The gaps are the splitters' handles; splitters between editor groups, inside
  the editor's island, stay 1px lines.
- **Colours:** the frame (toolbar, stripes, status bar) `#25282c`, tool windows `#191a1c`, the
  editor `#1e2022`, text `#d1d3d9`, the status bar's text `#9fa2a8`, icons `#c3c5ca`.
- **Sizes:** toolbar 43px, stripes 40px (the left one 41px, as measured) with 30px buttons 10px
  apart, tool window headers and the tab strip 40px, status bar 32px, tree rows 24px with 19px per
  level, code lines 22px at 13px.
- **Editor tabs are pills,** 28px tall, the active one outlined and bold; no underline.
- **Fonts bundled:** Inter for the UI (IntelliJ's new UI uses it) and JetBrains Mono for code, both
  under the SIL Open Font License, from the `@fontsource` packages. Without them each platform drew
  its own fallback, so no screenshot could match. Code ligatures are off, as WebStorm's default.
- **Scrollbars** are a thin rounded thumb with no track or arrows, drawn over the content since
  "Scrollbars over the content".
- **Stripe buttons' tooltips show at once** (Ido), with no pause; other controls keep the pause.
  Tooltips take a `delay` option for this.
- **Not done:** the project colour's glow at the toolbar's left, and widths
  that are the user's layout (the Project tool window's, 370px in the screenshot).

## CI: quick, and few minutes (2026-10-26)

Ido: CI should be quick and use as few resources as possible, without hitting the limits that would
block future runs. The repository is private, on the free plan: 2,000 minutes a month, blocked when
they run out (no payment method); each job rounded up to a whole minute; per-minute prices of Linux
$0.006, Windows $0.010 and macOS $0.062 (GitHub's billing docs). Choices of Claude's, open to change:

- **Nothing installed:** GitHub's Ubuntu runner comes with Google Chrome and xvfb (its image's
  docs). The browser tests run in that Chrome (`CEREBRO_BROWSER_CHANNEL=chrome`, passed to
  Playwright as its channel), and Electron finds Chromium's libraries already there. Installing
  Playwright's Chromium and libraries took 11 s to 10 minutes (measured), waiting on apt.
- **Pull requests only:** a pull request's run tests its merge into main, so main isn't run again
  after merging. Markdown-only changes don't run.
- **The Linux checks in parallel jobs (changed 2026-12-22):** Ido, "Can you lower the time
  instead? Using more shards, running things in parallel?", when the one Linux job neared its
  10-minute timeout (measured: about 7.5 minutes, of which `npm ci` 50 s, format 10 s, lint 40 s,
  types 43 s, the unit and browser tests 157 s, the Linux end-to-end tests 145 s). Now `static`
  (format, lint, types), `test` in three shards, `coverage`, and `e2e-linux` in three shards, at
  once. Coverage is 100% per file over all the tests, so each shard keeps its coverage unchecked
  (`--reporter=blob`, the threshold off; beside the default one, as the blob alone says nothing in a
  failing job's log, seen on #526), and `coverage` merges them (`vitest --merge-reports
--coverage`) and checks it: measured, two shards of three fail it. Vitest splits files by a
  hash of their paths, not by time: the end-to-end tests in two shards took 125 s and 45 s, in
  three 59 to 117 s (measured). Measured on #513: the Linux stage done 133 s after it started,
  against 425 s in one job, for 15 billed Linux minutes against 8 (each job's install and
  rounded-up minute). Before: one job, one install and one rounded-up minute fewer than two.
- **macOS and Windows only after the Linux jobs pass,** so their dearer minutes aren't spent on a
  change that fails anyway. It makes a run about a minute longer when everything passes.
- **10-minute timeouts** on every job, instead of GitHub's default of 6 hours, so a hang can't
  use up the month.
- A newer push to the same pull request cancels the run in progress.

## End-to-end tests (2026-10-25)

From the test review: the assembled app had no tests, and the bugs found by hand lived there.

- **`packages/e2e`:** Vitest in Node drives the built desktop app through Playwright's Electron
  support (`_electron.launch`), already installed for the browser tests: no new dependency.
- **Isolated:** each test file launches one app with a throwaway data folder (the main process
  takes `CEREBRO_USER_DATA`), and each test starts from cleared storage and a reloaded page.
- **The flows checked by hand while building them:** the window and its title bar (measured
  against the window-controls overlay), no other windows, dialogs (validation, shortcuts kept from
  running behind one), Go to File, Search Everywhere running an action that persists, a worktree
  setting applied, saved and shown as overriding the repository, a key sequence and its timeout,
  and the tooltip over the ☰ menu. Shown to catch the Settings page bug, put back on purpose.
- **Separate from `npm run check`:** it needs a build and a display. `npm run e2e` builds and runs
  it; CI runs it on Linux under `xvfb-run`, and on macOS and Windows (2026-10-26) on the runners'
  own displays. Shortcuts bound with `Mod` are pressed as `ControlOrMeta`; the in-window menu bar's
  steps run except on macOS, whose menu is the system's.

## Desktop conventions in the UI (2026-10-25)

Ido: the UI behaves like an application, not a website.

- **No text selection by default.** It's enabled only where it makes sense: text inputs, and
  content marked `.cerebro-selectable`, such as editors, logs and terminals. Nothing is selected
  while dragging or resizing.
- **Text selected on the page is what Edit acts on** (added 2026-12-22): Copy, and Ctrl+C, copied
  from the last editor or field to have the focus, and moved the focus there, as a click on such
  text gives the focus to nothing (measured in the app, with a commit's details). A Markdown file's
  preview can be selected too, as in IntelliJ, where it's a browser's page (a claim).
- **App cursors, never the pointing hand:**
  - the arrow on buttons, tabs, stripe icons and menu items;
  - resize cursors on splitters;
  - the text cursor only where text is selectable.
- **Cerebro's own tooltips, never the browser's** (`@cerebro-ide/ui-tooltip`), at Ido's request:
  - styled like IntelliJ's;
  - the shortcut after the text, muted, when the command has one (for example, "Services Alt+8");
  - they appear after a short pause, and at once when moving from one control to the next;
  - views get shortcuts from the app through a callback, so they don't depend on the commands
    package.
- **Where it's set:**
  - `@cerebro-ide/theme/base.css` sets it for the whole page;
  - the view roots (`.cerebro-shell`, `.cerebro-editor-area`) set it too, so the views behave the
    same without it.

## CodeMirror 6, not Monaco (2026-10-25)

Monaco is overkill for Cerebro. Why:

- **Its bundled language services don't help.** They run in the UI on the files they're given, and
  don't see the worktree's tsconfig, `node_modules` or other packages, so they're wrong in a
  monorepo. Using them would also break "the UI never touches the file system".
- **Diagnostics come from the host's language servers anyway.** The editor only draws them:
  squiggles, gutter markers, hover messages, a problems panel.
- **Monaco's LSP integration buys nothing**, because the host, not the UI, talks to language
  servers.
- **Neither editor ships a 3-way merge**, so Cerebro builds its own diff and merge views either
  way.
- **CodeMirror is modular and small; Monaco brings VS Code's workers and look.**

CodeMirror's official packages cover the editor-side pieces: `@codemirror/lint` for diagnostics,
`@codemirror/autocomplete`, and `@codemirror/merge` for 2-way diffs. These were checked on npm on
2026-10-25: all three are from CodeMirror's author.

## Build tooling: the minimal, mainstream set (2026-10-25)

Ido's approach is minimal: no new tools or exotic libraries without a good reason. The
minimal-dependencies rule applies to **runtime** dependencies; development tools are chosen for
productivity, but still from the mainstream.

| need                          | choice                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| package manager               | npm workspaces (built into Node)                                                                                                |
| type checking, library output | TypeScript 6.0.3, `tsc -b` with project references                                                                              |
| bundling the app              | Vite (already required by Vitest, as its peer dependency)                                                                       |
| unit tests                    | Vitest: in Node for host packages, browser mode on Playwright's Chromium for DOM packages; coverage thresholds at 100% per file |
| lint and format               | ESLint + typescript-eslint + Prettier                                                                                           |
| task running                  | npm scripts and `tsc -b`; no Nx or Turborepo for now                                                                            |
| packaging Electron            | decided in milestone 3                                                                                                          |

Why:

- **TypeScript 6, not 7.** TypeScript 7.0 (the native Go compiler) has no API ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).
  - typescript-eslint needs that API: every release line on npm declares TypeScript
    `>=4.8.4 <6.1.0` as its peer dependency (checked 2026-10-25).
  - Microsoft's own workaround is TS 6 and TS 7 side by side through npm aliases. That's two
    compilers, which is against the minimal approach.
  - Move to 7 once typescript-eslint supports it; the 7.1 beta with an API came out on 2026-10-20.
- **Vitest over `node:test`.** DOM packages need tests in a real browser with layout, which
  `node:test` can't run. Vitest runs both environments with one runner and enforces per-file
  coverage ([coverage config](https://vitest.dev/config/coverage)).
- **Packages use each other's source inside the repo.**
  - Each package's `exports` has a `cerebro-source` condition pointing at `src/`.
  - The type-check configs (`customConditions`) and Vite turn that condition on; the build
    configs don't.
  - So tests and type-checks need no build first, while builds and published packages use
    `dist/`.
  - It's a standard export condition that Node, TypeScript and Vite all understand, so no tool is
    added.
- **Browser tests:** DOM packages run in Vitest's browser mode on Playwright's Chromium, headless.
  V8 coverage works there: measured, with every source file at 100%.
- **Rejected:**
  - **pnpm:** its stricter `node_modules` and shared store weren't worth a non-default tool. How
    to catch a package importing something it doesn't declare is open (`open-questions.md`).
  - **Biome:** newer, and its type-aware rules use its own inference rather than TypeScript.
  - **Nx and Turborepo:** they don't pay for themselves at this size; can be added later.
  - **esbuild:** Vite covers bundling, so it would be a separate tool for nothing.

## Name: Cerebro

The name Ido used for his earlier tool. Fine while private; check before publishing (see
`open-questions.md`).

**GitHub org and npm scope (2026-10-25):** `cerebro-ide` on both. Packages are named
`@cerebro-ide/<package>`.

- The npm scope `@cerebro` was taken: an npm user named `cerebro` owns a package. Checked via
  `registry.npmjs.org/-/org/<name>/package`, which answers "Scope not found" for a free name.
- Ido created the `cerebro-ide` GitHub org and npm organization.
- The repo keeps the name `cerebro` inside the org, as the product's main repo (like
  `electron/electron`).

## Where it lives and where it's developed

**Development distro (2026-10-25):** Ido's WSL distro is upgraded from Ubuntu 20.04 to a release
Playwright supports. Playwright 1.64 refused to install Chromium on 20.04 ("Playwright does not
support chromium on ubuntu20.04-x64"); its [requirements](https://playwright.dev/docs/intro) list
Ubuntu 22.04 / 24.04 / 26.04. Ido chose an in-place upgrade over a new distro just for Cerebro or
running browser tests in Docker.

Result: **Ubuntu 24.04.5**, two upgrades (20.04 → 22.04 → 24.04). Setting up a development machine:

- **systemd on in WSL** (`/etc/wsl.conf`: `[boot]` `systemd=true`). Without it, the
  22.04 → 24.04 upgrade hung on `snap list`, because `snapd` can't run.
- **Chromium's system packages installed with `apt`, not `sudo npx playwright install-deps`**
  (Ido: no npm code run as root for a package list). `npx playwright install-deps --dry-run
chromium` lists what's missing, without sudo; re-check after each Playwright upgrade. For
  Playwright 1.64 on 24.04:

  ```
  sudo apt-get install -y fonts-freefont-ttf fonts-ipafont-gothic fonts-liberation fonts-noto-color-emoji fonts-tlwg-loma-otf fonts-unifont fonts-wqy-zenhei libasound2-data libasound2t64 libxfont2 x11-xkb-utils xfonts-cyrillic xfonts-encodings xfonts-scalable xfonts-utils xserver-common xvfb
  ```

- CI uses Playwright's own `npx playwright install --with-deps chromium` on its throwaway runner.

- Private GitHub repo `cerebro-ide/cerebro` (moved from `iMoses/cerebro` on 2026-10-25; old links
  redirect); a copy on the NAS so a session there can work on it any time (the NAS is always on).
- **No tooling for this project is installed on the NAS**; it isn't a proper development
  environment. Development and the spike run on another machine. Remote mode is tested on Ido's
  development machine and Windows laptop, not the NAS (see above).

## Goal: a tool first, ideally published

Primarily a tool for Ido, ideally published so others find it useful. Ido is willing to spend time
on it and has spare Claude subscription capacity to put into it.

## Process: lean until the foundation runs (2026-10-25)

Ido works lean until there's a good foundation running: pieces land even when they aren't exactly
what he hoped for. After that comes drilling into improvements, and writing skills and
instructions for future work.
